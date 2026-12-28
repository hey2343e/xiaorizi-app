import { useId } from 'react'
import type { InputHTMLAttributes, KeyboardEvent, Ref } from 'react'
import { Icon } from './Icon'

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'ref'> {
  id?: string
  label: string
  error?: string
  note?: string
  ref?: Ref<HTMLInputElement>
}

export function Input({
  ref,
  id,
  label,
  error,
  note,
  className,
  disabled,
  enterKeyHint,
  onKeyDown,
  'aria-describedby': ariaDescribedBy,
  ...rest
}: InputProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const errorId = `${inputId}-error`
  const noteId = `${inputId}-note`
  const descriptionId = error ? errorId : note ? noteId : undefined
  const describedBy =
    [descriptionId, ariaDescribedBy].filter(Boolean).join(' ') || undefined
  const inputClass = ['hd-input', className].filter(Boolean).join(' ')
  const handleKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
  ): void => {
    // 手机上输入法的「完成」只收键盘：不保存、不关弹窗、不改内容。
    // 拼音还没选字时按回车是选字（isComposing 或安卓的 keyCode 229），不能收。
    if (
      enterKeyHint === 'done' &&
      event.key === 'Enter' &&
      !event.nativeEvent.isComposing &&
      event.nativeEvent.keyCode !== 229 &&
      event.keyCode !== 229
    ) {
      event.preventDefault()
      event.currentTarget.blur()
      return
    }
    onKeyDown?.(event)
  }

  return (
    <div className="hd-field">
      <label className="hd-field__label" htmlFor={inputId}>
        {label}
      </label>
      <input
        {...rest}
        ref={ref}
        id={inputId}
        className={inputClass}
        disabled={disabled}
        enterKeyHint={enterKeyHint}
        onKeyDown={handleKeyDown}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      />
      {error ? (
        <div id={errorId} className="hd-field__error">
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
