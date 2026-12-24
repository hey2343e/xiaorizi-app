import { useId, useState } from 'react'
import type { InputHTMLAttributes, Ref } from 'react'
import { Icon } from './Icon'

export interface SecretInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'ref' | 'type'> {
  id?: string
  label: string
  error?: string
  note?: string
  ref?: Ref<HTMLInputElement>
}

/** 密码框：右边眼睛点开能看，按住不动不会收起键盘。 */
export function SecretInput({
  ref,
  id,
  label,
  error,
  note,
  className,
  disabled,
  'aria-describedby': ariaDescribedBy,
  ...rest
}: SecretInputProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const [show, setShow] = useState(false)
  const errorId = `${inputId}-error`
  const noteId = `${inputId}-note`
  const descriptionId = error ? errorId : note ? noteId : undefined
  const describedBy =
    [descriptionId, ariaDescribedBy].filter(Boolean).join(' ') || undefined
  const inputClass = ['hd-input', className].filter(Boolean).join(' ')

  return (
    <div className="hd-field">
      <label className="hd-field__label" htmlFor={inputId}>
        {label}
      </label>
      <div className="hd-secret">
        <input
          {...rest}
          ref={ref}
          id={inputId}
          className={inputClass}
          type={show ? 'text' : 'password'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
        <button
          type="button"
          className="hd-icon-btn"
          aria-label="显示密码"
          aria-pressed={show}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => setShow((value) => !value)}
        >
          <Icon name={show ? 'eye' : 'eye-off'} />
        </button>
      </div>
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
