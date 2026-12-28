/* eslint-disable react-refresh/only-export-components */
// 「消息提醒」的「自己写」和微信推送「省条数」共用的几块：
// 多行输入框（不能换行）、插入按钮（插到光标处）、拦词错误、「微信里会看到」卡片。
import { useId, useLayoutEffect, useRef } from 'react'
import type { KeyboardEvent, ReactNode, RefObject } from 'react'
import { NOTIFY_TEXT_PREFIX } from '../../../shared/logic/notifyText.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Icon } from '../../components/ui/Icon'

export interface InsertResult {
  value: string
  caret: number
}

/** 在光标处插入 `{名字}`；会超过上限时返回 null（不插入）。 */
export function insertWriteToken(
  value: string,
  start: number,
  end: number,
  token: string,
  maxLength: number,
  lengthOf: (value: string) => number = (text) => text.length,
): InsertResult | null {
  const next = `${value.slice(0, start)}${token}${value.slice(end)}`
  if (lengthOf(next) > maxLength) return null
  return { value: next, caret: start + token.length }
}

/** 把焦点和光标放回输入框；没请求光标时什么都不做。 */
export function usePendingCaret(
  ref: RefObject<HTMLTextAreaElement | null>,
  pendingCaretRef: RefObject<number | null>,
  value: string,
): void {
  useLayoutEffect(() => {
    const caret = pendingCaretRef.current
    if (caret === null) return
    const textarea = ref.current
    if (!textarea) return
    pendingCaretRef.current = null
    textarea.setSelectionRange(caret, caret)
    textarea.focus({ preventScroll: true })
  }, [ref, pendingCaretRef, value])
}

export function useCaretTarget(): RefObject<number | null> {
  return useRef<number | null>(null)
}

export function NotifyWriteTextarea({
  textareaRef,
  label,
  id,
  value,
  placeholder,
  maxLength,
  error,
  note,
  lengthOf,
  clampLength,
  onChange,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>
  label: string
  id?: string
  value: string
  placeholder?: string
  maxLength: number
  error?: string
  note?: string
  /** 字数算法（不传按原始字数算，和原来的 maxLength 一样）。 */
  lengthOf?: (value: string) => number
  /** 超过上限时怎么截短（传了就不用浏览器自带的 maxLength）。 */
  clampLength?: (value: string, maxLength: number) => string
  onChange: (value: string) => void
}) {
  const autoId = useId()
  const textareaId = id ?? autoId
  const errorId = `${textareaId}-error`
  const noteId = `${textareaId}-note`

  const handleKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
  ): void => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
    }
  }

  return (
    <div className="hd-field">
      <label className="hd-field__label" htmlFor={textareaId}>
        {label}
      </label>
      <textarea
        ref={textareaRef}
        id={textareaId}
        className="hd-input"
        maxLength={lengthOf ? undefined : maxLength}
        value={value}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : noteId}
        onChange={(event) => {
          const cleaned = event.target.value.replace(/[\r\n]+/g, '')
          if (!lengthOf) {
            onChange(cleaned)
            return
          }
          const next = clampLength
            ? clampLength(cleaned, maxLength)
            : lengthOf(cleaned) <= maxLength
              ? cleaned
              : value
          onChange(next)
        }}
        onKeyDown={handleKeyDown}
      />
      {error ? (
        <div id={errorId} className="hd-field__error" role="alert">
          <Icon name="alert" />
          {error}
        </div>
      ) : note ? (
        <div id={noteId} className="hd-field__note">
          {note}
        </div>
      ) : null}
    </div>
  )
}

export function NotifyWriteChips({
  fields,
  value,
  defaultText,
  onInsert,
  onReset,
  groupLabel = '插入会变的内容',
}: {
  fields: readonly string[]
  value: string
  defaultText: string
  onInsert: (name: string) => void
  onReset: () => void
  groupLabel?: string
}) {
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-2"
      role="group"
      aria-label={groupLabel}
    >
      {fields.map((name) => (
        <button
          key={name}
          type="button"
          className="hd-chip"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onInsert(name)}
        >
          ＋ {name}
        </button>
      ))}
      {value !== defaultText ? (
        <Button variant="text" onClick={onReset}>
          用回原来的
        </Button>
      ) : null}
    </div>
  )
}

export function WechatPreviewCard({
  children,
  action,
}: {
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <Card>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <p className="hd-text-sub">微信里会看到</p>
        {action}
      </div>
      <p className="hd-text-body whitespace-pre-line wrap-anywhere">
        {NOTIFY_TEXT_PREFIX}
        {children}
      </p>
    </Card>
  )
}
