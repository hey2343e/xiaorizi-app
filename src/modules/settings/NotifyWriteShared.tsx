/* eslint-disable react-refresh/only-export-components */
// 「消息提醒」的「自己写」和微信推送「省条数」共用的几块：
// 多行输入框、插入按钮（插到光标处）、拦词错误、「微信里会看到」卡片。
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type {
  ClipboardEvent,
  FormEvent,
  KeyboardEvent,
  ReactNode,
  RefObject,
} from 'react'
import {
  NOTIFY_TEXT_PREFIX,
  clampNotifyTextEdit,
  deleteNotifyTokenAt,
  normalizeNewlines,
  notifyTextLineCount,
  notifyTokenDeletionRange,
  resolveNotifyTokenSelection,
} from '../../../shared/logic/notifyText.ts'
import type { NotifySelectionRange } from '../../../shared/logic/notifyText.ts'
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
  tokens: readonly string[] = [],
): InsertResult | null {
  const selection = resolveNotifyTokenSelection(value, start, end, tokens)
  const next = `${value.slice(0, selection.start)}${token}${value.slice(selection.end)}`
  if (lengthOf(next) > maxLength) return null
  return { value: next, caret: selection.start + token.length }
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
  tokens,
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
  /** 这个输入框认得的记号（带大括号）；只有这些记号当整块，别的大括号当普通字。 */
  tokens?: readonly string[]
  onChange: (value: string) => void
}) {
  const autoId = useId()
  const textareaId = id ?? autoId
  const errorId = `${textareaId}-error`
  const noteId = `${textareaId}-note`
  const pendingCaretRef = useRef<number | null>(null)
  const composingRef = useRef(false)
  const preCompositionRef = useRef<string | null>(null)
  const preCompositionSelectionRef = useRef<NotifySelectionRange | null>(null)
  const preEditRef = useRef<{ selection: NotifySelectionRange } | null>(null)
  const pendingStaleInputRef = useRef<string | null>(null)
  const lastSelectionRef = useRef<NotifySelectionRange | null>(null)
  const latestValueRef = useRef(value)
  const [caretTick, setCaretTick] = useState(0)
  latestValueRef.current = value
  const tokenList = tokens ?? []

  const normalizeInput = (raw: string): string =>
    allowNewline
      ? normalizeNewlines(raw)
      : raw.replace(/[\r\n\u2028\u2029]+/g, '')

  const readSelection = (element: HTMLTextAreaElement): NotifySelectionRange => {
    const start = element.selectionStart ?? element.value.length
    const end = element.selectionEnd ?? start
    return { start, end }
  }

  useEffect(() => {
    const onSelectionChange = (): void => {
      const element = textareaRef.current
      if (!element || document.activeElement !== element) return
      if (composingRef.current) return
      lastSelectionRef.current = readSelection(element)
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => document.removeEventListener('selectionchange', onSelectionChange)
  }, [textareaRef])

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

  const applyEdit = (
    previous: string,
    rawNext: string,
    selectionBefore?: NotifySelectionRange,
    repairDiff = true,
  ): string => {
    const result = clampNotifyTextEdit(previous, rawNext, {
      maxLength,
      lengthOf,
      maxLines,
      normalize: normalizeInput,
      tokens: tokenList,
      ...(selectionBefore === undefined ? {} : { selectionBefore }),
      repairDiff,
    })
    latestValueRef.current = result.value
    const textarea = textareaRef.current
    const currentStart = textarea?.selectionStart ?? null
    const currentEnd = textarea?.selectionEnd ?? null
    if (
      result.value !== rawNext ||
      currentStart !== result.caret ||
      currentEnd !== result.caret
    ) {
      pendingCaretRef.current = result.caret
      setCaretTick((tick) => tick + 1)
    }
    onChange(result.value)
    return result.value
  }

  const commitExact = (nextValue: string, caret: number): void => {
    latestValueRef.current = nextValue
    pendingCaretRef.current = caret
    setCaretTick((tick) => tick + 1)
    onChange(nextValue)
  }

  const handleKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
  ): void => {
    const native = event.nativeEvent as KeyboardEvent<HTMLTextAreaElement>['nativeEvent'] & {
      keyCode?: number
    }
    // 中文输入法组字、选字期间全部交给输入法，不抢着改文字或选中范围。
    if (composingRef.current || native.isComposing || native.keyCode === 229) {
      return
    }
    const element = event.currentTarget
    const synthetic = event.key === 'Enter'
    const modifier = event.ctrlKey || event.metaKey || event.altKey
    const selection = readSelection(element)
    lastSelectionRef.current = selection
    if (
      !modifier &&
      tokenList.length > 0 &&
      (event.key === 'Backspace' || event.key === 'Delete')
    ) {
      const direction = event.key === 'Backspace' ? 'backward' : 'forward'
      if (selection.start === selection.end) {
        const range = notifyTokenDeletionRange(
          element.value,
          selection.start,
          direction,
          tokenList,
        )
        if (range !== null) {
          // 先选中整个记号，再让浏览器自己删，这样撤销也记的是一整块。
          element.setSelectionRange(range.start, range.end)
          return
        }
      } else {
        const resolved = resolveNotifyTokenSelection(
          element.value,
          selection.start,
          selection.end,
          tokenList,
        )
        if (resolved.start !== selection.start || resolved.end !== selection.end) {
          element.setSelectionRange(resolved.start, resolved.end)
        }
      }
      return
    }
    if (synthetic) {
      if (!allowNewline) {
        event.preventDefault()
        return
      }
      const resolved = resolveNotifyTokenSelection(
        element.value,
        selection.start,
        selection.end,
        tokenList,
      )
      if (resolved.start !== selection.start || resolved.end !== selection.end) {
        element.setSelectionRange(resolved.start, resolved.end)
      }
      if (maxLines !== undefined) {
        const candidate = `${element.value.slice(0, resolved.start)}\n${element.value.slice(resolved.end)}`
        if (notifyTextLineCount(candidate) > maxLines) {
          event.preventDefault()
        }
      }
      return
    }
    // 手机上没有 keydown 时由 beforeinput 处理；这里先挡住桌面端直接打字。
    if (!modifier && tokenList.length > 0 && event.key.length === 1) {
      const resolved = resolveNotifyTokenSelection(
        element.value,
        selection.start,
        selection.end,
        tokenList,
      )
      if (resolved.start !== selection.start || resolved.end !== selection.end) {
        element.setSelectionRange(resolved.start, resolved.end)
      }
    }
  }

  const handleBeforeInput = (event: FormEvent<HTMLTextAreaElement>): void => {
    const native = event.nativeEvent as InputEvent
    const inputType = typeof native.inputType === 'string' ? native.inputType : ''
    if (
      composingRef.current ||
      native.isComposing === true ||
      inputType.includes('Composition')
    ) {
      return
    }
    if (inputType === 'historyUndo' || inputType === 'historyRedo') {
      preEditRef.current = null
      pendingStaleInputRef.current = null
      return
    }
    const element = event.currentTarget
    const selection = readSelection(element)
    lastSelectionRef.current = selection
    preEditRef.current = { selection }
    if (inputType.startsWith('delete')) {
      if (selection.start === selection.end) {
        const direction = inputType.includes('Forward') ? 'forward' : 'backward'
        const deleted = deleteNotifyTokenAt(
          element.value,
          selection.start,
          direction,
          tokenList,
        )
        if (deleted !== null) {
          event.preventDefault()
          preEditRef.current = null
          commitExact(deleted.value, deleted.caret)
          return
        }
      } else {
        const resolved = resolveNotifyTokenSelection(
          element.value,
          selection.start,
          selection.end,
          tokenList,
        )
        if (resolved.start !== selection.start || resolved.end !== selection.end) {
          element.setSelectionRange(resolved.start, resolved.end)
        }
      }
      return
    }
    const resolved = resolveNotifyTokenSelection(
      element.value,
      selection.start,
      selection.end,
      tokenList,
    )
    if (resolved.start !== selection.start || resolved.end !== selection.end) {
      element.setSelectionRange(resolved.start, resolved.end)
    }
  }

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    if (composingRef.current) return
    const element = event.currentTarget
    const selection = readSelection(element)
    const resolved = resolveNotifyTokenSelection(
      element.value,
      selection.start,
      selection.end,
      tokenList,
    )
    if (resolved.start !== selection.start || resolved.end !== selection.end) {
      element.setSelectionRange(resolved.start, resolved.end)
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
        onSelect={(event) => {
          if (!composingRef.current) {
            lastSelectionRef.current = readSelection(event.currentTarget)
          }
        }}
        onCompositionStart={(event) => {
          composingRef.current = true
          preCompositionRef.current = latestValueRef.current
          preCompositionSelectionRef.current = readSelection(event.currentTarget)
          preEditRef.current = null
        }}
        onCompositionEnd={(event) => {
          composingRef.current = false
          const previous =
            preCompositionRef.current ?? latestValueRef.current
          const selection = preCompositionSelectionRef.current ?? undefined
          preCompositionRef.current = null
          preCompositionSelectionRef.current = null
          const raw = event.currentTarget.value
          const applied = applyEdit(previous, raw, selection, true)
          pendingStaleInputRef.current = applied !== raw ? raw : null
        }}
        onChange={(event) => {
          const raw = event.target.value
          const native = event.nativeEvent as InputEvent
          const inputType =
            typeof native.inputType === 'string' ? native.inputType : ''
          const composing =
            composingRef.current ||
            native.isComposing === true ||
            inputType.includes('Composition')
          if (composing) {
            if (preCompositionRef.current === null) {
              preCompositionRef.current = latestValueRef.current
              const element = event.currentTarget
              preCompositionSelectionRef.current =
                preEditRef.current?.selection ??
                lastSelectionRef.current ?? {
                  start: element.selectionStart ?? element.value.length,
                  end: element.selectionEnd ?? element.selectionStart ?? element.value.length,
                }
            }
            preEditRef.current = null
            // 组字期间一个字都不截、也不改值，免得打断输入法；等选好字再整理。
            latestValueRef.current = raw
            onChange(raw)
            return
          }
          if (pendingStaleInputRef.current !== null) {
            const stale = pendingStaleInputRef.current
            pendingStaleInputRef.current = null
            if (raw === stale && raw !== latestValueRef.current) return
          }
          const trusted = (event.nativeEvent as Event).isTrusted !== false
          const selectionBefore =
            preEditRef.current?.selection ??
            (trusted ? lastSelectionRef.current ?? undefined : undefined)
          preEditRef.current = null
          applyEdit(latestValueRef.current, raw, selectionBefore, trusted)
        }}
        onBeforeInput={handleBeforeInput}
        onPaste={handlePaste}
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
  withPrefix = true,
}: {
  children: ReactNode
  action?: ReactNode
  /** 能自己写开头的六条内容自己带开头，不再由卡片补。 */
  withPrefix?: boolean
}) {
  return (
    <Card>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <p className="hd-text-sub">微信里会看到</p>
        {action}
      </div>
      <p className="hd-text-body whitespace-pre-line wrap-anywhere">
        {withPrefix ? NOTIFY_TEXT_PREFIX : null}
        {children}
      </p>
    </Card>
  )
}
