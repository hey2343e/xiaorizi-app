// 新习惯、改习惯共用的底部弹窗（docs/02 第 9.10 节）。
// 名字校验和提示都用 shared/schemas/habit.ts；一次新建的 id 在关掉弹窗前不变。
import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, CompositionEvent } from 'react'
import {
  duplicateHabitMessage,
  normalizeHabitName,
} from '../../../shared/schemas/habit.ts'
import type {
  HabitDto,
  HabitPatchInput,
} from '../../../shared/schemas/habit.ts'
import { AlertBar } from '../../components/ui/AlertBar'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Input } from '../../components/ui/Input'
import { ListRow } from '../../components/ui/List'
import { Switch } from '../../components/ui/Switch'
import { ApiError, RequestAbortedError } from '../../lib/api'
import {
  HABIT_NAME_TOO_LONG_MESSAGE,
  clampHabitNameInput,
  habitNameError,
  isHabitDirty,
} from './habitForm'
import { habitsStore } from './useHabits'

export interface HabitSheetProps {
  habit: HabitDto | null
  habits: readonly HabitDto[]
  online: boolean
  onClose: () => void
  onDeleted: (habit: HabitDto) => void
}

function newHabitId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0'))
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex
    .slice(6, 8)
    .join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`
}

function isUnknownOutcome(error: unknown): boolean {
  if (error instanceof RequestAbortedError) return false
  if (error instanceof ApiError) return error.status >= 500
  return true
}

export function HabitSheet({
  habit,
  habits,
  online,
  onClose,
  onDeleted,
}: HabitSheetProps) {
  const editing = habit
  const [name, setName] = useState(editing?.name ?? '')
  const [paused, setPaused] = useState(editing?.status === 'paused')
  const [composing, setComposing] = useState(false)
  const [tried, setTried] = useState(false)
  const [overLimit, setOverLimit] = useState(false)
  const [serverNameError, setServerNameError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState(0)
  const [saveErrorText, setSaveErrorText] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [saving, setSaving] = useState(false)
  const [leave, setLeave] = useState(false)
  const [nameErrorFocus, setNameErrorFocus] = useState(0)

  const nameInputRef = useRef<HTMLInputElement>(null)
  const alertRef = useRef<HTMLDivElement>(null)
  const composingRef = useRef(false)
  const savingRef = useRef(false)
  const mountedRef = useRef(true)
  const goneRef = useRef(false)
  const unknownRef = useRef(false)
  const createIdRef = useRef<string | null>(null)
  const onCloseRef = useRef(onClose)

  onCloseRef.current = onClose

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!saveError) return
    const frame = requestAnimationFrame(() => {
      alertRef.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [saveError])

  useEffect(() => {
    if (!nameErrorFocus) return
    const input = nameInputRef.current
    if (!input) return
    const field = input.closest('.hd-field')
    const errorElement = field?.querySelector('.hd-field__error')
    if (errorElement instanceof HTMLElement) {
      errorElement.scrollIntoView({ block: 'nearest' })
    } else {
      field?.scrollIntoView({ block: 'nearest' })
    }
    input.focus({ preventScroll: true })
  }, [nameErrorFocus])

  const trimmedName = normalizeHabitName(name)
  const validationError = composing
    ? undefined
    : habitNameError(name, habits, editing?.id ?? null)

  let nameError: string | undefined
  if (!composing) {
    if (serverNameError) {
      nameError = serverNameError
    } else if (overLimit) {
      nameError = HABIT_NAME_TOO_LONG_MESSAGE
    } else if (validationError && (tried || trimmedName.length > 0)) {
      nameError = validationError
    }
  }

  const dirty = isHabitDirty({ habit: editing, name, paused })
  const controlsDisabled = !online || saving || gone

  const refreshIfNeeded = (): void => {
    if (!goneRef.current && !unknownRef.current) return
    goneRef.current = false
    unknownRef.current = false
    void habitsStore.refresh()
  }

  const finishClose = (): void => {
    refreshIfNeeded()
    onCloseRef.current()
  }

  const requestClose = (): void => {
    if (savingRef.current) return
    if (goneRef.current) {
      finishClose()
      return
    }
    if (dirty) setLeave(true)
    else finishClose()
  }

  const handleNameChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const raw = event.target.value
    setServerNameError(null)
    const native = event.nativeEvent as InputEvent
    const inputType =
      typeof native.inputType === 'string' ? native.inputType : ''
    const isComposing =
      composingRef.current ||
      native.isComposing === true ||
      inputType.includes('Composition')
    if (isComposing) {
      // 输入法组字期间不截断、不改字，免得打断选字。
      setName(raw)
      return
    }
    const clamped = clampHabitNameInput(raw)
    setName(clamped.value)
    setOverLimit(clamped.overLimit)
  }

  const handleCompositionStart = (): void => {
    composingRef.current = true
    setComposing(true)
  }

  const handleCompositionEnd = (
    event: CompositionEvent<HTMLInputElement>,
  ): void => {
    composingRef.current = false
    setComposing(false)
    setServerNameError(null)
    const clamped = clampHabitNameInput(event.currentTarget.value)
    setName(clamped.value)
    setOverLimit(clamped.overLimit)
  }

  const save = async (): Promise<void> => {
    if (savingRef.current || composingRef.current || goneRef.current) return
    if (!online) return
    setTried(true)
    const error = overLimit
      ? HABIT_NAME_TOO_LONG_MESSAGE
      : habitNameError(name, habits, editing?.id ?? null)
    if (error) {
      setNameErrorFocus((count) => count + 1)
      return
    }
    const nextName = normalizeHabitName(name)
    savingRef.current = true
    setSaving(true)
    setSaveError(0)
    setSaveErrorText(null)
    setServerNameError(null)
    try {
      if (editing) {
        const nextStatus = paused ? 'paused' : 'active'
        const input: HabitPatchInput = {}
        if (nextName !== editing.name) input.name = nextName
        if (nextStatus !== editing.status) input.status = nextStatus
        if (Object.keys(input).length === 0) {
          finishClose()
          return
        }
        try {
          await habitsStore.updateHabit(editing.id, input)
          if (!mountedRef.current) return
          unknownRef.current = false
          finishClose()
        } catch (caught) {
          if (caught instanceof RequestAbortedError) return
          if (!mountedRef.current) return
          if (caught instanceof ApiError && caught.status === 404) {
            goneRef.current = true
            setGone(true)
            setSaveError((count) => count + 1)
            return
          }
          if (caught instanceof ApiError && caught.status === 400) {
            setServerNameError(caught.message)
            setNameErrorFocus((count) => count + 1)
            return
          }
          if (isUnknownOutcome(caught)) unknownRef.current = true
          setSaveErrorText(
            caught instanceof ApiError ? caught.message : null,
          )
          setSaveError((count) => count + 1)
        }
        return
      }

      if (createIdRef.current === null) createIdRef.current = newHabitId()
      const createId = createIdRef.current
      try {
        await habitsStore.createHabit({ id: createId, name: nextName })
        if (!mountedRef.current) return
        unknownRef.current = false
        finishClose()
      } catch (caught) {
        if (caught instanceof RequestAbortedError) return
        if (!mountedRef.current) return
        if (
          caught instanceof ApiError &&
          caught.status === 400 &&
          caught.message === duplicateHabitMessage(nextName)
        ) {
          setServerNameError(duplicateHabitMessage(nextName))
          setNameErrorFocus((count) => count + 1)
          return
        }
        if (caught instanceof ApiError && caught.status === 400) {
          setSaveErrorText(caught.message)
          setSaveError((count) => count + 1)
          return
        }
        if (isUnknownOutcome(caught)) unknownRef.current = true
        setSaveErrorText(caught instanceof ApiError ? caught.message : null)
        setSaveError((count) => count + 1)
      }
    } finally {
      savingRef.current = false
      if (mountedRef.current) setSaving(false)
    }
  }

  const deleteHabit = (): void => {
    if (!editing || !online || savingRef.current || goneRef.current) return
    onDeleted(editing)
  }

  return (
    <>
      <BottomSheet
        open
        onOpenChange={(open) => {
          if (!open) requestClose()
        }}
        title={editing ? '改习惯' : '新习惯'}
        footer={
          <>
            <Button
              variant="secondary"
              block
              disabled={saving}
              onClick={requestClose}
            >
              取消
            </Button>
            <Button
              variant="primary"
              block
              loading={saving}
              loadingLabel="保存中"
              disabled={!online || gone}
              onClick={save}
            >
              保存
            </Button>
          </>
        }
      >
        <div className="flex min-w-0 flex-col gap-4">
          {gone || saveError ? (
            <AlertBar ref={alertRef}>
              {gone
                ? '这个习惯已经删掉了，不能再改'
                : (saveErrorText ??
                  '没存上，写的都还在，再点一次「保存」')}
            </AlertBar>
          ) : null}
          <Input
            ref={nameInputRef}
            label="名字"
            placeholder="比如 背单词 50 个"
            enterKeyHint="done"
            autoComplete="off"
            value={name}
            disabled={controlsDisabled}
            onChange={handleNameChange}
            onBlur={() => setTried(true)}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            error={nameError}
          />
          {editing ? (
            <>
              <Card list>
                <ListRow
                  setting
                  title="暂停"
                  subtitle={
                    paused
                      ? '停的日子算没打，连续天数会断'
                      : '先不打了，以前的记录都留着'
                  }
                  control={
                    <Switch
                      aria-label="暂停"
                      checked={paused}
                      disabled={controlsDisabled}
                      onCheckedChange={setPaused}
                    />
                  }
                />
              </Card>
              <Button
                variant="danger"
                block
                disabled={!online || saving || gone}
                onClick={deleteHabit}
              >
                删除
              </Button>
            </>
          ) : null}
        </div>
      </BottomSheet>

      {leave ? (
        <BottomSheet
          open
          onOpenChange={(open) => {
            if (!open) setLeave(false)
          }}
          title={editing ? '改的不要了？' : '写的不要了？'}
          footer={
            <>
              <Button
                variant="danger"
                block
                onClick={() => {
                  setLeave(false)
                  finishClose()
                }}
              >
                不要了
              </Button>
              <Button
                variant="primary"
                block
                onClick={() => setLeave(false)}
              >
                接着写
              </Button>
            </>
          }
        >
          <p className="hd-text-body" style={{ margin: 0 }}>
            还没保存，关掉就没有了。
          </p>
        </BottomSheet>
      ) : null}
    </>
  )
}
