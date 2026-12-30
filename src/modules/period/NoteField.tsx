// 备注输入框：自动变高；停下来 600 毫秒、离开、切后台或关页面时告诉外面；
// 没存上时留下草稿并写「没存上」，联网后再存；卸载时交出去。

import { useEffect, useId, useRef, useSyncExternalStore } from 'react'
import { bindNoteFlush, createNoteController } from './noteController'
import type { NoteChangeResult, NoteController } from './noteController'

export interface NoteFieldProps {
  value: string | null
  onChange: (value: string | null) => NoteChangeResult
  disabled?: boolean
  /** 读屏名字的前缀，区分同页两份表单。 */
  prefix?: string
}

export function NoteField({
  value,
  onChange,
  disabled = false,
  prefix = '',
}: NoteFieldProps) {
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
