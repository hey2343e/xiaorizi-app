// 备注输入框：自动变高；停下来 600 毫秒、离开、切后台或关页面时告诉外面；
// 没存上时留下草稿并写「没存上」，联网后再存；卸载时交出去。
// 花期真正的页面里，草稿由 periodStore 按日期管，这里只负责把输入同步过去。

import {
  useEffect,
  useId,
  useRef,
  useSyncExternalStore,
} from 'react'
import { bindNoteFlush, createNoteController } from './noteController'
import type { NoteChangeResult, NoteController } from './noteController'
import { clampNoteChars, normalizeNote } from './logLogic'
import { NOTE_MAX_CHARS } from './logTypes'

export interface NoteFieldProps {
  value: string | null
  onChange: (value: string | null) => NoteChangeResult
  disabled?: boolean
  /** 读屏名字的前缀，区分同页两份表单。 */
  prefix?: string
  /** 由 periodStore 管的草稿；不传时由输入框自己留草稿。 */
  draft?: string
  /** periodStore 里这一天上次没存上。 */
  failed?: boolean
  /** 每次输入马上把草稿交给 periodStore。 */
  onDraftChange?: (raw: string) => void
  /** 自动重存前由 periodStore 先看一眼服务器。 */
  onRetryNote?: () => void
}

function LocalNoteField({
  value,
  onChange,
  disabled,
  prefix,
}: Required<Pick<NoteFieldProps, 'onChange' | 'disabled'>> &
  Pick<NoteFieldProps, 'value' | 'prefix'>) {
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const controllerRef = useRef<NoteController | null>(null)
  if (controllerRef.current === null) {
    controllerRef.current = createNoteController({
      value,
      onChange: (next) => onChangeRef.current(next),
    })
  }
  const controller = controllerRef.current
  const draft = useSyncExternalStore(
    controller.subscribe,
    controller.getDraft,
    controller.getDraft,
  )
  const status = useSyncExternalStore(
    controller.subscribe,
    controller.getStatus,
    controller.getStatus,
  )
  const autoId = useId()

  useEffect(() => {
    controller.syncValue(value)
  }, [controller, value])

  useEffect(() => {
    return () => controller.destroy()
  }, [controller])

  useEffect(() => {
    return bindNoteFlush(controller)
  }, [controller])

  // 联网后把没存上的草稿再交一次。网络刚回来时外面的联网状态可能还没更新，
  // 所以没成功就隔一小会儿再试几次。
  useEffect(() => {
    let stopped = false
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let attempts = 0
    const clearRetry = (): void => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
    }
    const retry = (): void => {
      if (stopped || controller.getStatus() !== 'error') return
      controller.flush()
      attempts += 1
      if (attempts >= 6) return
      clearRetry()
      retryTimer = setTimeout(() => {
        retryTimer = null
        if (controller.getStatus() === 'error') retry()
        else attempts = 0
      }, 120)
    }
    const onOnline = (): void => {
      attempts = 0
      retry()
    }
    window.addEventListener('online', onOnline)
    return () => {
      stopped = true
      clearRetry()
      window.removeEventListener('online', onOnline)
    }
  }, [controller])

  return (
    <div className="min-w-0">
      <div className="hd-grow" data-v={draft}>
        <textarea
          id={autoId}
          className="hd-input"
          rows={1}
          aria-label={prefix ? `${prefix}备注` : '备注'}
          placeholder="想写就写一句"
          disabled={disabled}
          value={draft}
          onFocus={() => controller.focus()}
          onBlur={() => {
            if (!disabled) controller.blur()
          }}
          onChange={(event) => {
            if (!disabled) controller.input(event.target.value)
          }}
        />
      </div>
      {status === 'error' ? (
        <p className="hd-text-sub hd-log__tip" role="status">
          没存上
        </p>
      ) : null}
    </div>
  )
}

function StoreNoteField({
  value,
  onChange,
  disabled,
  prefix,
  draft,
  failed,
  onDraftChange,
  onRetryNote,
}: Required<Pick<NoteFieldProps, 'onChange' | 'disabled' | 'onDraftChange'>> &
  Pick<NoteFieldProps, 'value' | 'prefix' | 'draft' | 'failed' | 'onRetryNote'>) {
  const autoId = useId()
  const display = draft ?? value ?? ''
  const onChangeRef = useRef(onChange)
  const onDraftChangeRef = useRef(onDraftChange)
  const onRetryNoteRef = useRef(onRetryNote)
  const valueRef = useRef(value)
  const displayRef = useRef(display)
  const disabledRef = useRef(disabled)
  const failedRef = useRef(failed)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastSentRef = useRef<string | null>(value)
  /** 本框里最后一次亲手打的字；别处传来的草稿不算。 */
  const localEditRef = useRef<string | null>(null)
  onChangeRef.current = onChange
  onDraftChangeRef.current = onDraftChange
  onRetryNoteRef.current = onRetryNote
  valueRef.current = value
  displayRef.current = display
  disabledRef.current = disabled
  failedRef.current = failed
  // 同一天两处显示同一份没存上的草稿：没亲手改过的那一处不能在切后台或卸载时重发。
  if (failed && draft !== undefined && localEditRef.current !== display) {
    lastSentRef.current = normalizeNote(display)
  }

  const clearTimer = (): void => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }
  const commit = (): void => {
    clearTimer()
    const text = normalizeNote(displayRef.current)
    if (text === (valueRef.current ?? null)) return
    if (text === lastSentRef.current) return
    lastSentRef.current = text
    onChangeRef.current(text)
  }
  const commitRef = useRef(commit)
  commitRef.current = commit
  // 没存上时同一份字再交一次：文字没变、结果只是服务器已经存着这份字，重存没有副作用。
  const retry = (): void => {
    if (disabledRef.current || !failedRef.current) return
    const text = normalizeNote(displayRef.current)
    if (text === (valueRef.current ?? null)) return
    lastSentRef.current = text
    if (onRetryNoteRef.current) {
      onRetryNoteRef.current()
      return
    }
    onChangeRef.current(text)
  }
  const retryRef = useRef(retry)
  retryRef.current = retry

  useEffect(() => {
    // 切到这一天、重新点开这一天时，如果上次没存上，先把草稿再存一次。
    retryRef.current()
    return () => {
      commitRef.current()
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    const doc =
      document as unknown as { visibilityState: string; addEventListener: EventTarget['addEventListener']; removeEventListener: EventTarget['removeEventListener'] }
    const win = window
    const onVisibility = (): void => {
      if (doc.visibilityState === 'hidden') commitRef.current()
      else retryRef.current()
    }
    const onPageHide = (): void => commitRef.current()
    doc.addEventListener('visibilitychange', onVisibility)
    win.addEventListener('pagehide', onPageHide)
    return () => {
      doc.removeEventListener('visibilitychange', onVisibility)
      win.removeEventListener('pagehide', onPageHide)
    }
  }, [])

  const input = (raw: string): void => {
    const next = clampNoteChars(raw, NOTE_MAX_CHARS)
    displayRef.current = next
    localEditRef.current = next
    onDraftChangeRef.current(next)
    clearTimer()
    if (disabledRef.current) return
    if (normalizeNote(next) === (valueRef.current ?? null)) {
      lastSentRef.current = normalizeNote(next)
      return
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      commitRef.current()
    }, 600)
  }

  return (
    <div className="min-w-0">
      <div className="hd-grow" data-v={display}>
        <textarea
          id={autoId}
          className="hd-input"
          rows={1}
          aria-label={prefix ? `${prefix}备注` : '备注'}
          placeholder="想写就写一句"
          disabled={disabled}
          value={display}
          onFocus={() => retryRef.current()}
          onBlur={() => {
            if (!disabled) commit()
          }}
          onChange={(event) => {
            if (!disabled) input(event.target.value)
          }}
        />
      </div>
      {failed ? (
        <p className="hd-text-sub hd-log__tip" role="status">
          没存上
        </p>
      ) : null}
    </div>
  )
}

export function NoteField(props: NoteFieldProps) {
  const { onChange, disabled = false, prefix } = props
  if (props.onDraftChange !== undefined) {
    return (
      <StoreNoteField
        {...props}
        onChange={onChange}
        disabled={disabled}
        prefix={prefix}
        onDraftChange={props.onDraftChange}
      />
    )
  }
  return (
    <LocalNoteField
      value={props.value}
      onChange={onChange}
      disabled={disabled}
      prefix={prefix}
    />
  )
}
