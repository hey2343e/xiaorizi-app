import { useId } from 'react'
import type { InputHTMLAttributes, Ref } from 'react'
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

