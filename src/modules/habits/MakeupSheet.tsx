// 补打卡设置弹窗（docs/02 第 9.10 节）：开关、做完一件事领卡、连着打几天送卡、能补多久。
// 整个 effects.makeup 一起存；没存上弹窗不关，写的都还在。
import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, CompositionEvent, ReactNode } from 'react'
import type { MakeupSettings } from '../../../shared/schemas/makeup.ts'
import {
  MAKEUP_TASK_OPEN,
  MAKEUP_MINUTES,
  MAKEUP_EVERY,
  MAKEUP_REACH,
  effectiveMakeupEvery,
  normalizeMakeupTask,
} from '../../../shared/schemas/makeup.ts'
import { AlertBar } from '../../components/ui/AlertBar'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Icon } from '../../components/ui/Icon'
import { Input } from '../../components/ui/Input'
import { ListRow } from '../../components/ui/List'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { Switch } from '../../components/ui/Switch'
import { usePrefs } from '../prefs/prefs-context'
import { prefsStore } from '../prefs/prefsStore'
import {
  MAKEUP_TASK_TOO_LONG_MESSAGE,
  clampMakeupTaskInput,
  isMakeupDirty,
  makeupHasNothing,
} from './makeupLogic'

export interface MakeupSheetProps {
  initial: MakeupSettings
  online: boolean
  onClose: () => void
}

function sameMakeup(left: MakeupSettings, right: MakeupSettings): boolean {
  return (
    left.on === right.on &&
    left.task === right.task &&
    left.minutes === right.minutes &&
    left.every === right.every &&
    left.reach === right.reach
  )
}

/**
 * 用偏好状态自己的队列存 effects.makeup：只发一次 PATCH。
 * 先改界面的那一次 emit 里效果对象还是我们传进去的同一个引用；
 * 服务器回答回来（成功或失败）后会被换成响应里/回退后的对象，这时才知道结果。
 */
function saveMakeup(
  updateEffects: (patch: Partial<{ makeup: MakeupSettings }>) => void,
  next: MakeupSettings,
): Promise<boolean> {
  return new Promise((resolve) => {
    let started = false
    let done = false
    let unsub: () => void = () => undefined
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (ok: boolean): void => {
      if (done) return
      done = true
      unsub()
      if (timer !== null) clearTimeout(timer)
      if (!ok) prefsStore.dismissToast()
      resolve(ok)
    }
    unsub = prefsStore.subscribe(() => {
      if (!started || done) return
      const current = prefsStore.getSnapshot().effects.makeup
      if (current === next) return
      finish(sameMakeup(current, next))
    })
    updateEffects({ makeup: next })
    started = true
    timer = setTimeout(() => finish(false), 16000)
  })
}

export function MakeupSheet({
  initial,
  online,
  onClose,
}: MakeupSheetProps) {
  const { updateEffects } = usePrefs()
  const initialSettings: MakeupSettings = {
    ...initial,
    every: effectiveMakeupEvery(initial.every, MAKEUP_TASK_OPEN),
  }
  const [draft, setDraft] = useState<MakeupSettings>(() => ({
    ...initialSettings,
  }))
  const [composing, setComposing] = useState(false)
  const [overLimit, setOverLimit] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [leave, setLeave] = useState(false)
  const [alertKey, setAlertKey] = useState(0)

  const composingRef = useRef(false)
  const savingRef = useRef(false)
  const mountedRef = useRef(true)
  const alertRef = useRef<HTMLDivElement>(null)
  const initialRef = useRef(initialSettings)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    mountedRef.current = true
    prefsStore.setToastBlocked(true)
    return () => {
      mountedRef.current = false
      prefsStore.setToastBlocked(false)
    }
  }, [])

  useEffect(() => {
    if (!saveError) return
    const frame = requestAnimationFrame(() => {
      alertRef.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [saveError, alertKey])

  const put = (patch: Partial<MakeupSettings>): void => {
    setDraft((current) => ({ ...current, ...patch }))
    if (saveError) setSaveError(false)
  }

  const none = makeupHasNothing(draft, MAKEUP_TASK_OPEN)
  const invalid = MAKEUP_TASK_OPEN && draft.on && none
  const dirty = isMakeupDirty(initialRef.current, draft)
  const controlsDisabled = !online || saving

  const finishClose = (): void => {
    onCloseRef.current()
  }

  const requestClose = (): void => {
    if (savingRef.current) return
    if (dirty) setLeave(true)
    else finishClose()
  }

  const handleTaskChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const raw = event.target.value
    const native = event.nativeEvent as InputEvent
    const inputType =
      typeof native.inputType === 'string' ? native.inputType : ''
    const isComposing =
      composingRef.current ||
      native.isComposing === true ||
      inputType.includes('Composition')
    if (isComposing) {
      setDraft((current) => ({ ...current, task: raw }))
      return
    }
    const clamped = clampMakeupTaskInput(raw)
    setDraft((current) => ({ ...current, task: clamped.value }))
    setOverLimit(clamped.overLimit)
    if (saveError) setSaveError(false)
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
    const clamped = clampMakeupTaskInput(event.currentTarget.value)
    setDraft((current) => ({ ...current, task: clamped.value }))
    setOverLimit(clamped.overLimit)
  }

  const save = async (): Promise<void> => {
    if (savingRef.current || composingRef.current || !online) return
    if (invalid) return
    const next: MakeupSettings = {
      ...draft,
      task: normalizeMakeupTask(draft.task),
    }
    if (!isMakeupDirty(initialRef.current, next)) {
      finishClose()
      return
    }
    savingRef.current = true
    setSaving(true)
    setSaveError(false)
    setAlertKey((value) => value + 1)
    try {
      const ok = await saveMakeup(updateEffects, next)
      if (!mountedRef.current) return
      if (ok) {
        initialRef.current = next
        finishClose()
      } else {
        setSaveError(true)
      }
    } finally {
      savingRef.current = false
      if (mountedRef.current) setSaving(false)
    }
  }

  const Part = ({
    title,
    children,
  }: {
    title: string
    children: ReactNode
  }) => (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="hd-text-strong">{title}</p>
      {children}
    </div>
  )

  const minutesOptions = MAKEUP_MINUTES.map((value) => ({
    value: String(value),
    label: `${value} 分钟`,
  }))
  const everyOptions = [
    ...MAKEUP_EVERY.filter((value) => value !== 0)
      .map((value) => ({ value: String(value), label: `${value} 天` })),
    ...(MAKEUP_TASK_OPEN ? [{ value: '0', label: '不送' }] : []),
  ]
  const reachOptions = MAKEUP_REACH.map((value) => ({
    value: String(value),
    label: `最近 ${value} 天`,
  }))


  return (
    <>
      <BottomSheet
        open
        onOpenChange={(open) => {
          if (!open) requestClose()
        }}
        title="补打卡"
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
              disabled={!online || invalid || composing}
              onClick={() => {
                void save()
              }}
            >
              保存
            </Button>
          </>
        }
      >
        <div className="flex min-w-0 flex-col gap-5">
          {saveError ? (
            <AlertBar ref={alertRef} key={alertKey}>
              没存上，写的都还在，再点一次「保存」
            </AlertBar>
          ) : null}
          <Card list>
            <ListRow
              setting
              title="补打要用卡"
              subtitle={
                draft.on
                  ? '补一天用 1 张，更早的也能补'
                  : '现在只能补昨天，随便补'
              }
              control={
                <Switch
                  aria-label="补打要用卡"
                  checked={draft.on}
                  disabled={controlsDisabled}
                  onCheckedChange={(checked) => put({ on: checked })}
                />
              }
            />
          </Card>
          {draft.on ? (
            <>
              {MAKEUP_TASK_OPEN ? (
                <Part title="做完一件事，领 1 张">
                  <Input
                    label="什么事"
                    aria-label="什么事"
                    placeholder="比如 跑步，空着就不用"
                    enterKeyHint="done"
                    autoComplete="off"
                    value={draft.task}
                    disabled={controlsDisabled}
                    onChange={handleTaskChange}
                    onCompositionStart={handleCompositionStart}
                    onCompositionEnd={handleCompositionEnd}
                    error={
                      !composing && overLimit
                        ? MAKEUP_TASK_TOO_LONG_MESSAGE
                        : undefined
                    }
                  />
                  {draft.task.trim() ? (
                    <RadioOptions
                      label="做多久"
                      value={String(draft.minutes)}
                      disabled={controlsDisabled}
                      onValueChange={(value) =>
                        put({ minutes: Number(value) as MakeupSettings['minutes'] })
                      }
                      options={minutesOptions}
                    />
                  ) : null}
                </Part>
              ) : null}
              <Part title="同一个习惯每连着打几天，送 1 张">
                <RadioOptions
                  label="每连着打几天"
                  value={String(draft.every)}
                  disabled={controlsDisabled}
                  onValueChange={(value) =>
                    put({ every: Number(value) as MakeupSettings['every'] })
                  }
                  options={everyOptions}
                />
              </Part>
              <Part title="能补多久以前的">
                <RadioOptions
                  label="能补多久以前的"
                  value={String(draft.reach)}
                  disabled={controlsDisabled}
                  onValueChange={(value) =>
                    put({ reach: Number(value) as MakeupSettings['reach'] })
                  }
                  options={reachOptions}
                />
              </Part>
              {MAKEUP_TASK_OPEN && none ? (
                <div className="hd-field__error" role="alert">
                  <Icon name="alert" />
                  两样都没有，就领不到补打卡了
                </div>
              ) : null}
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
          title="改的不要了？"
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
