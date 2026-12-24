import { useCallback, useEffect, useId, useRef } from 'react'
import type { KeyboardEvent, ReactNode, Ref } from 'react'
import * as RadioGroupPrimitive from '@radix-ui/react-radio-group'
import { attachInkDrop } from '../../design/assets/optionMotion'
import { Icon } from './Icon'

export interface RadioOption {
  value: string
  label: ReactNode
  disabled?: boolean
}

export interface RadioOptionsProps {
  label: string
  options: readonly RadioOption[]
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  disabled?: boolean
  error?: string
  className?: string
  name?: string
  motion?: boolean
  ref?: Ref<HTMLDivElement>
}

export function RadioOptions({
  ref,
  label,
  options,
  value,
  defaultValue,
  onValueChange,
  disabled = false,
  error,
  className,
  name,
  motion = true,
}: RadioOptionsProps) {
  const errorId = useId()
  const groupRef = useRef<HTMLDivElement>(null)

  const setGroupRef = useCallback(
    (node: HTMLDivElement | null) => {
      groupRef.current = node
      if (typeof ref === 'function') {
        ref(node)
      } else if (ref) {
        ref.current = node
      }
    },
    [ref],
  )

  useEffect(() => {
    const group = groupRef.current
    if (!group || !motion) return
    return attachInkDrop(group)
  }, [motion])

  const classes = ['hd-options', className].filter(Boolean).join(' ')

  const handleKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>): void => {
    const { key } = event
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (
      key !== 'ArrowRight' &&
      key !== 'ArrowLeft' &&
      key !== 'ArrowDown' &&
      key !== 'ArrowUp'
    ) {
      return
    }
    const group = groupRef.current
    if (!group) return
    const items = [
      ...group.querySelectorAll<HTMLButtonElement>(
        '[role="radio"]:not([data-disabled])',
      ),
    ]
    if (items.length === 0) return
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const forward = key === 'ArrowRight' || key === 'ArrowDown'
    let nextIndex: number
    if (current === -1) {
      nextIndex = forward ? 0 : items.length - 1
    } else {
      nextIndex = (current + (forward ? 1 : -1) + items.length) % items.length
    }
    event.preventDefault()
    event.stopPropagation()
    const next = items[nextIndex]
    next.focus({ preventScroll: true })
    next.click()
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  return (
    <div className="hd-field">
      <RadioGroupPrimitive.Root
        ref={setGroupRef}
        className={classes}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        value={value}
        defaultValue={defaultValue}
        onValueChange={onValueChange}
        disabled={disabled}
        name={name}
        onKeyDownCapture={handleKeyDownCapture}
      >
        {options.map((option) => (
          <RadioGroupPrimitive.Item
            key={option.value}
            value={option.value}
            className="hd-chip"
            disabled={option.disabled}
            data-value={option.value}
          >
            {option.label}
          </RadioGroupPrimitive.Item>
        ))}
      </RadioGroupPrimitive.Root>
      {error ? (
        <div id={errorId} className="hd-field__error">
          <Icon name="alert" />
          {error}
        </div>
      ) : null}
    </div>
  )
}

