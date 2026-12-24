import { useCallback, useEffect, useId, useRef } from 'react'
import type { ReactNode, Ref } from 'react'
import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group'
import { attachPop } from '../../design/assets/optionMotion'
import { Icon } from './Icon'

export interface ToggleOption {
  value: string
  label: ReactNode
  disabled?: boolean
}

export interface ToggleOptionsProps {
  label: string
  options: readonly ToggleOption[]
  value?: string[]
  defaultValue?: string[]
  onValueChange?: (value: string[]) => void
  disabled?: boolean
  error?: string
  className?: string
  ref?: Ref<HTMLDivElement>
}

export function ToggleOptions({
  ref,
  label,
  options,
  value,
  defaultValue,
  onValueChange,
  disabled = false,
  error,
  className,
}: ToggleOptionsProps) {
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
    if (!group) return
    return attachPop(group)
  }, [])

  const classes = ['hd-options', className].filter(Boolean).join(' ')

  return (
    <div className="hd-field">
      <ToggleGroupPrimitive.Root
        ref={setGroupRef}
        type="multiple"
        role="group"
        className={classes}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        value={value}
        defaultValue={defaultValue}
        onValueChange={onValueChange}
        disabled={disabled}
      >
        {options.map((option) => (
          <ToggleGroupPrimitive.Item
            key={option.value}
            value={option.value}
            className="hd-chip"
            disabled={option.disabled}
            data-value={option.value}
          >
            {option.label}
          </ToggleGroupPrimitive.Item>
        ))}
      </ToggleGroupPrimitive.Root>
      {error ? (
        <div id={errorId} className="hd-field__error">
          <Icon name="alert" />
          {error}
        </div>
      ) : null}
    </div>
  )
}

