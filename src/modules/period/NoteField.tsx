// 备注输入框：自动变高；停下来 600 毫秒或离开时告诉外面；卸载时交出去。

import { useEffect, useId, useRef, useSyncExternalStore } from 'react'
import { createNoteController } from './noteController'
import type { NoteController } from './noteController'

export interface NoteFieldProps {
  value: string | null
  onChange: (value: string | null) => void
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
  const autoId = useId()

  useEffect(() => {
    controller.syncValue(value)
  }, [controller, value])

  useEffect(() => {
    return () => controller.destroy()
  }, [controller])

  return (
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
  )
}
