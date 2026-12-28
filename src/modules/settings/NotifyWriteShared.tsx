/* eslint-disable react-refresh/only-export-components */
// 「消息提醒」的「自己写」和微信推送「省条数」共用的几块：
// 多行输入框、插入按钮（插到光标处）、拦词错误、「微信里会看到」卡片。
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode, RefObject } from 'react'
import {
  NOTIFY_TEXT_PREFIX,
  clampNotifyTextEdit,
  normalizeNewlines,
  notifyTextLineCount,
} from '../../../shared/logic/notifyText.ts'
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
  maxLines,
  allowNewline = false,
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
  /** 最多几行（空行也算）。 */
  maxLines?: number
  /** 五条提醒可以换行；省条数的输入框照旧不能换行。 */
  allowNewline?: boolean
  onChange: (value: string) => void
}) {
  const autoId = useId()
  const textareaId = id ?? autoId
  const errorId = `${textareaId}-error`
  const noteId = `${textareaId}-note`
  const pendingCaretRef = useRef<number | null>(null)
  const composingRef = useRef(false)
  const preCompositionRef = useRef<string | null>(null)
  const latestValueRef = useRef(value)
  const [caretTick, setCaretTick] = useState(0)
  latestValueRef.current = value

  const normalizeInput = (raw: string): string =>
    allowNewline
      ? normalizeNewlines(raw)
      : raw.replace(/[\r\n\u2028\u2029]+/g, '')

  useLayoutEffect(() => {
    if (caretTick === 0) return
    const caret = pendingCaretRef.current
    if (caret === null) return
    const textarea = textareaRef.current
    if (!textarea) return
    pendingCaretRef.current = null
    if (textarea.value !== value) textarea.value = value
    textarea.setSelectionRange(caret, caret)
  }, [textareaRef, value, caretTick])

  const applyEdit = (previous: string, rawNext: string): void => {
    const result = clampNotifyTextEdit(previous, rawNext, {
      maxLength,
      lengthOf,
      maxLines,
      normalize: normalizeInput,
    })
    latestValueRef.current = result.value
    if (result.value !== rawNext) {
      pendingCaretRef.current = result.caret
      setCaretTick((tick) => tick + 1)
    }
    onChange(result.value)
  }

  const handleKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
  ): void => {
    if (event.key !== 'Enter') return
    const native = event.nativeEvent as KeyboardEvent<HTMLTextAreaElement>['nativeEvent'] & {
      keyCode?: number
    }
    // 中文输入法选字时的回车交给输入法，不能拦、也不能多出一行。
    if (composingRef.current || native.isComposing || native.keyCode === 229) {
      return
    }
    if (!allowNewline) {
      event.preventDefault()
      return
    }
    if (maxLines !== undefined) {
      const element = event.currentTarget
      const start = element.selectionStart ?? value.length
      const end = element.selectionEnd ?? start
      const candidate = `${element.value.slice(0, start)}\n${element.value.slice(end)}`
      if (notifyTextLineCount(candidate) > maxLines) {
        event.preventDefault()
      }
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
        maxLength={lengthOf || allowNewline ? undefined : maxLength}
        value={value}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : noteId}
        onCompositionStart={() => {
          composingRef.current = true
          preCompositionRef.current = latestValueRef.current
        }}
        onCompositionEnd={(event) => {
          composingRef.current = false
          const previous =
            preCompositionRef.current ?? latestValueRef.current
          preCompositionRef.current = null
          applyEdit(previous, event.currentTarget.value)
        }}
        onChange={(event) => {
          const raw = event.target.value
          const native = event.nativeEvent as InputEvent
          if (composingRef.current || native.isComposing === true) {
            if (preCompositionRef.current === null) {
              preCompositionRef.current = latestValueRef.current
            }
            // 组字期间一个字都不截，也不改值，免得打断输入法。
            latestValueRef.current = raw
            onChange(raw)
            return
          }
          applyEdit(latestValueRef.current, raw)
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
