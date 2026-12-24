import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ChangeEvent, KeyboardEvent } from 'react'
import type { Notify, NotifyWish } from '../../../shared/schemas/index.ts'
import {
  NOTIFY_TEXT_MAX_LENGTH,
  NOTIFY_TEXT_META,
  NOTIFY_TEXT_PREFIX,
  notifyTextSample,
  resolveNotifyText,
  validateNotifyText,
} from '../../../shared/logic/notifyText.ts'
import type { NotifyTextKey } from '../../../shared/logic/notifyText.ts'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Icon } from '../../components/ui/Icon'
import { ListRow } from '../../components/ui/List'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { Switch } from '../../components/ui/Switch'
import { TimePanel } from '../../components/ui/TimePanel'
import type { TimePanelHandle } from '../../components/ui/TimePanel'
import { ToggleOptions } from '../../components/ui/ToggleOptions'
import {
  EDIT_DEFS,
  WISH_KIND_OPTIONS,
  WISH_SAMPLES,
  defaultNotifyTime,
  draftFromNotify,
  textKeyOf,
} from './notifyConfig'
import type { EditableKey, EditDef, NotifyDraft } from './notifyConfig'

export type EditableValue =
  | Notify['summary']
  | Notify['habit']
  | Notify['deadline']
  | Notify['itemReminder']
  | Notify['period']
  | NotifyWish

function textFromDraft(def: EditDef, draft: NotifyDraft): { text?: string } {
  const key = def.textKey
  if (!key || draft.text === undefined) return {}
  const cleaned = resolveNotifyText(key, draft.text)
  return cleaned === undefined ? {} : { text: cleaned }
}

function valueFromDraft(def: EditDef, draft: NotifyDraft): EditableValue {
  const text = textFromDraft(def, draft)
  switch (def.key) {
    case 'summary':
      return {
        enabled: draft.enabled,
        time: draft.time || defaultNotifyTime(def.key),
        ...text,
      }
    case 'habit':
      return {
        enabled: draft.enabled,
        time: draft.time || defaultNotifyTime(def.key),
        ...text,
      }
    case 'deadline':
      return {
        enabled: draft.enabled,
        daysBefore: draft.daysBefore,
        time: draft.time || defaultNotifyTime(def.key),
        ...text,
      }
    case 'itemReminder':
      return { enabled: draft.enabled, ...text }
    case 'period':
      return { enabled: draft.enabled, daysBefore: draft.daysBefore, ...text }
    case 'wish':
      return {
        enabled: draft.enabled,
        kinds: draft.kinds.length > 0 ? draft.kinds : ['traditional', 'modern'],
      }
  }
}

function sampleFor(
  def: EditDef,
  draft: NotifyDraft,
  text: string | undefined,
): string {
  const key = textKeyOf(def)
  if (!key) return WISH_SAMPLES[0]
  return notifyTextSample(key, {
    deadlineDays: draft.daysBefore,
    periodDays: draft.daysBefore,
    text,
  })
}

function isWishKind(value: string): value is NotifyWish['kinds'][number] {
  return value === 'traditional' || value === 'modern'
}

export interface NotifyEditSheetProps {
  kind: EditableKey
  notify: Notify
  online: boolean
  customTimes: readonly string[]
  onCustomTimesChange: (times: string[]) => void
  onClose: () => void
  onSave: (kind: EditableKey, value: EditableValue) => void
}

export function NotifyEditSheet({
  kind,
  notify,
  online,
  customTimes,
  onCustomTimesChange,
  onClose,
  onSave,
}: NotifyEditSheetProps) {
  const def = EDIT_DEFS[kind]
  const textKey: NotifyTextKey | null = textKeyOf(def)
  const [draft, setDraft] = useState<NotifyDraft>(() =>
    draftFromNotify(kind, notify),
  )
  const [write, setWrite] = useState<string | null>(null)
  const [sampleIndex, setSampleIndex] = useState(0)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const panelRef = useRef<TimePanelHandle>(null)
  const pendingCaretRef = useRef<number | null>(null)
  const composingRef = useRef(false)
  const errorId = useId()
  const noteId = useId()
  const textareaId = useId()

  useLayoutEffect(() => {
    const caret = pendingCaretRef.current
    if (caret === null) return
    const textarea = textareaRef.current
    if (!textarea) return
    pendingCaretRef.current = null
    textarea.setSelectionRange(caret, caret)
    textarea.focus({ preventScroll: true })
  }, [write])

  const flushTime = (): void => {
    if (!panelRef.current) return
    const time = panelRef.current.flush()
    setDraft((previous) => ({ ...previous, time }))
  }

  const openWrite = (): void => {
    if (!textKey) return
    flushTime()
    const defaultText = NOTIFY_TEXT_META[textKey].defaultText
    setWrite(draft.text ?? defaultText)
  }

  const handleWriteChange = (event: ChangeEvent<HTMLTextAreaElement>): void => {
    setWrite(event.target.value.replace(/[\r\n]+/g, ''))
  }

  const handleWriteKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
  ): void => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
    }
  }

  const insertField = (name: string): void => {
    if (write === null) return
    const textarea = textareaRef.current
    const start = textarea?.selectionStart ?? write.length
    const end = textarea?.selectionEnd ?? start
    const token = `{${name}}`
    const next = `${write.slice(0, start)}${token}${write.slice(end)}`
    if (next.length > NOTIFY_TEXT_MAX_LENGTH) return
    pendingCaretRef.current = start + token.length
    setWrite(next)
  }

  const resetToDefault = (): void => {
    if (!textKey) return
    const defaultText = NOTIFY_TEXT_META[textKey].defaultText
    pendingCaretRef.current = defaultText.length
    setWrite(defaultText)
  }

  const saveWrite = (): void => {
    if (write === null || !textKey) return
    const error = validateNotifyText(write)
    if (error) return
    const cleaned = resolveNotifyText(textKey, write)
    setDraft((previous) => ({ ...previous, text: cleaned }))
    setWrite(null)
  }

  const confirm = (): void => {
    let nextDraft = draft
    if (panelRef.current) {
      const time = panelRef.current.flush()
      nextDraft = { ...draft, time }
    }
    onSave(kind, valueFromDraft(def, nextDraft))
  }

  if (write !== null && textKey) {
    const error = validateNotifyText(write)
    const defaultText = NOTIFY_TEXT_META[textKey].defaultText
    const previewText = sampleFor(def, draft, write)
    return (
      <BottomSheet
        open
        onOpenChange={(open) => {
          if (!open) onClose()
        }}
        title="自己写"
        footer={
          <>
            <Button variant="secondary" block onClick={() => setWrite(null)}>
              取消
            </Button>
            <Button variant="primary" block onClick={saveWrite}>
              写好了
            </Button>
          </>
        }
      >
        <div className="flex min-w-0 flex-col gap-4">
          <div className="hd-field">
            <label className="hd-field__label" htmlFor={textareaId}>
              {def.title}发什么
            </label>
            <textarea
              ref={textareaRef}
              id={textareaId}
              className="hd-input"
              maxLength={NOTIFY_TEXT_MAX_LENGTH}
              value={write}
              placeholder={defaultText}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : noteId}
              onChange={handleWriteChange}
              onKeyDown={handleWriteKeyDown}
              onCompositionStart={() => {
                composingRef.current = true
              }}
              onCompositionEnd={() => {
                composingRef.current = false
              }}
            />
            {error ? (
              <div id={errorId} className="hd-field__error" role="alert">
                <Icon name="alert" />
                {error}
              </div>
            ) : (
              <div id={noteId} className="hd-field__note">
                大括号里的会自动换成真的内容
              </div>
            )}
          </div>
          <div
            className="flex min-w-0 flex-wrap items-center gap-2"
            role="group"
            aria-label="插入会变的内容"
          >
            {NOTIFY_TEXT_META[textKey].fields.map((name) => (
              <button
                key={name}
                type="button"
                className="hd-chip"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => insertField(name)}
              >
                ＋ {name}
              </button>
            ))}
          </div>
          {write !== defaultText ? (
            <div>
              <Button variant="text" onClick={resetToDefault}>
                用回原来的
              </Button>
            </div>
          ) : null}
          <Card>
            <p className="hd-text-sub">微信里会看到</p>
            <p className="hd-text-body wrap-anywhere">
              {NOTIFY_TEXT_PREFIX}
              {previewText}
            </p>
          </Card>
        </div>
      </BottomSheet>
    )
  }

  const previewText =
    def.key === 'wish'
      ? WISH_SAMPLES[sampleIndex % WISH_SAMPLES.length]
      : sampleFor(def, draft, draft.text)

  return (
    <BottomSheet
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={def.title}
      footer={
        <>
          <Button variant="secondary" block onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" block onClick={confirm}>
            确定
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <ListRow
          title={def.key === 'wish' ? '给我发' : '提醒我'}
          control={
            <Switch
              aria-label={def.key === 'wish' ? '给我发' : '提醒我'}
              disabled={!online}
              checked={draft.enabled}
              onCheckedChange={(enabled) =>
                setDraft((previous) => ({
                  ...previous,
                  enabled: enabled === true,
                }))
              }
            />
          }
        />
        {!draft.enabled ? null : (
          <>
            {def.daysOptions ? (
              <div className="flex min-w-0 flex-col gap-2">
                <p className="hd-text-strong">提前几天</p>
                <RadioOptions
                  label="提前几天"
                  value={String(draft.daysBefore)}
                  disabled={!online}
                  options={def.daysOptions.map((days) => ({
                    value: String(days),
                    label: `${days} 天`,
                  }))}
                  onValueChange={(value) => {
                    const days = Number(value)
                    if (Number.isInteger(days)) {
                      setDraft((previous) => ({
                        ...previous,
                        daysBefore: days,
                      }))
                    }
                  }}
                />
              </div>
            ) : null}
            {def.key === 'wish' ? (
              <div className="flex min-w-0 flex-col gap-2">
                <p className="hd-text-strong">哪些节日</p>
                <ToggleOptions
                  label="哪些节日"
                  value={draft.kinds}
                  disabled={!online}
                  options={WISH_KIND_OPTIONS.map((option) => ({
                    value: option.value,
                    label: option.label,
                  }))}
                  onValueChange={(kinds) => {
                    const valid = kinds.filter(isWishKind)
                    if (valid.length > 0) {
                      setDraft((previous) => ({
                        ...previous,
                        kinds: valid,
                      }))
                    }
                  }}
                />
                <p className="hd-text-sub">过节那天和每日汇总一起发</p>
              </div>
            ) : null}
            {def.hasTime ? (
              <TimePanel
                ref={panelRef}
                value={draft.time || defaultNotifyTime(def.key)}
                onValueChange={(time) =>
                  setDraft((previous) => ({ ...previous, time }))
                }
                customTimes={customTimes}
                onCustomTimesChange={onCustomTimesChange}
                showQuick={def.quickTimes}
              />
            ) : null}
            <Card>
              <div className="flex min-w-0 items-center justify-between gap-2">
                <p className="hd-text-sub">微信里会看到</p>
                {def.key === 'wish' ? (
                  <Button
                    variant="text"
                    onClick={() =>
                      setSampleIndex((index) => (index + 1) % WISH_SAMPLES.length)
                    }
                  >
                    换一句
                  </Button>
                ) : (
                  <Button variant="text" onClick={openWrite}>
                    自己写
                  </Button>
                )}
              </div>
              <p className="hd-text-body wrap-anywhere">
                {NOTIFY_TEXT_PREFIX}
                {previewText}
              </p>
            </Card>
          </>
        )}
      </div>
    </BottomSheet>
  )
}
