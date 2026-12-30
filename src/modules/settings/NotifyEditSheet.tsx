import { useId, useRef, useState } from 'react'
import type { Notify, NotifyWish } from '../../../shared/schemas/index.ts'
import {
  NOTIFY_TEXT_MAX_LENGTH,
  NOTIFY_TEXT_MAX_LINES,
  NOTIFY_TEXT_META,
  notifyTextLength,
  notifyTextSample,
  resolveNotifyText,
  resolveNotifyTextEntry,
  supportsNotifyNote,
  validateNotifyText,
} from '../../../shared/logic/notifyText.ts'
import type { NotifyTextKey } from '../../../shared/logic/notifyText.ts'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { ListRow } from '../../components/ui/List'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { Switch } from '../../components/ui/Switch'
import { TimePanel } from '../../components/ui/TimePanel'
import type { TimePanelHandle } from '../../components/ui/TimePanel'
import { ToggleOptions } from '../../components/ui/ToggleOptions'
import {
  NotifyWriteChips,
  NotifyWriteTextarea,
  WechatPreviewCard,
  insertWriteToken,
  useCaretTarget,
  usePendingCaret,
} from './NotifyWriteShared'
import { wishSampleSentences } from '../../../shared/logic/wishTexts.ts'
import {
  EDIT_DEFS,
  WISH_KIND_OPTIONS,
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

function textFromDraft(def: EditDef, draft: NotifyDraft): {
  text?: string
  noNote?: true
  full?: true
} {
  const key = def.textKey
  if (!key || draft.text === undefined) return {}
  // 点过「用回原来的」或把框清空：明确带一个空文字，告诉服务器清掉旧文字。
  if (draft.text === '') return { text: '' }
  return resolveNotifyTextEntry(key, draft.text, {
    writeNoNote: supportsNotifyNote(key),
    writeFull: true,
  })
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
    case 'course':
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
  if (!key) return ''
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
  customTimesError?: boolean
  onCustomTimesChange: (times: string[]) => void
  onClose: () => void
  onSave: (kind: EditableKey, value: EditableValue) => void
}

export function NotifyEditSheet({
  kind,
  notify,
  online,
  customTimes,
  customTimesError = false,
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
  const pendingCaretRef = useCaretTarget()
  const textareaId = useId()

  usePendingCaret(textareaRef, pendingCaretRef, write ?? '')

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

  const handleWriteChange = (value: string): void => {
    setWrite(value)
  }

  const insertField = (name: string): void => {
    if (write === null || !textKey) return
    const textarea = textareaRef.current
    const start = textarea?.selectionStart ?? write.length
    const end = textarea?.selectionEnd ?? start
    const tokens = NOTIFY_TEXT_META[textKey].fields.map((field) => `{${field}}`)
    const token = `{${name}}`
    const result = insertWriteToken(
      write,
      start,
      end,
      token,
      NOTIFY_TEXT_MAX_LENGTH,
      notifyTextLength,
      tokens,
    )
    if (!result) return
    pendingCaretRef.current = result.caret
    setWrite(result.value)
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
    setDraft((previous) => ({ ...previous, text: cleaned ?? '' }))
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
          <NotifyWriteTextarea
            textareaRef={textareaRef}
            label={`${def.title}发什么`}
            id={textareaId}
            value={write}
            placeholder={defaultText}
            maxLength={NOTIFY_TEXT_MAX_LENGTH}
            lengthOf={notifyTextLength}
            maxLines={NOTIFY_TEXT_MAX_LINES}
            allowNewline
            tokens={NOTIFY_TEXT_META[textKey].fields.map((field) => `{${field}}`)}
            error={error ?? undefined}
            note="大括号里的会自动换成真的内容"
            onChange={handleWriteChange}
          />
          <NotifyWriteChips
            fields={NOTIFY_TEXT_META[textKey].fields}
            value={write}
            defaultText={defaultText}
            onInsert={insertField}
            onReset={resetToDefault}
          />
          <WechatPreviewCard withPrefix={false}>{previewText}</WechatPreviewCard>
        </div>
      </BottomSheet>
    )
  }

  const wishPool =
    def.key === 'wish' ? wishSampleSentences(draft.kinds) : []
  const previewText =
    def.key === 'wish'
      ? wishPool.length > 0
        ? (wishPool[sampleIndex % wishPool.length] ?? '')
        : ''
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
                      setSampleIndex(0)
                    }
                  }}
                />
                <p className="hd-text-sub">过节那天和每日汇总一起发</p>
              </div>
            ) : null}
            {def.hasTime ? (
              <div>
                <TimePanel
                  ref={panelRef}
                  value={draft.time || defaultNotifyTime(def.key)}
                  onValueChange={(time) =>
                    setDraft((previous) => ({ ...previous, time }))
                  }
                  customTimes={customTimes}
                  onCustomTimesChange={onCustomTimesChange}
                  showQuick={def.quickTimes}
                  quickError={
                    customTimesError ? '没存上，已经改回来了' : undefined
                  }
                />
              </div>
            ) : null}
            <WechatPreviewCard
              withPrefix={def.key === 'wish'}
              action={
                def.key === 'wish' ? (
                  <Button
                    variant="text"
                    onClick={() =>
                      setSampleIndex((index) =>
                        wishPool.length > 0
                          ? (index + 1) % wishPool.length
                          : 0,
                      )
                    }
                  >
                    换一句
                  </Button>
                ) : (
                  <Button variant="text" onClick={openWrite}>
                    自己写
                  </Button>
                )
              }
            >
              {previewText}
            </WechatPreviewCard>
          </>
        )}
      </div>
    </BottomSheet>
  )
}
