import type { ButtonHTMLAttributes, Ref } from 'react'
import { Icon } from './Icon'
import type { IconName } from './Icon'

export type IconButtonVariant = 'normal' | 'ink' | 'sketch'

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'ref'> {
  'aria-label': string
  icon: IconName
  variant?: IconButtonVariant
  ref?: Ref<HTMLButtonElement>
}

export function IconButton({
  ref,
  icon,
  variant = 'normal',
  className,
  type = 'button',
  'aria-label': ariaLabel,
  ...rest
}: IconButtonProps) {
  const variantClass =
    variant === 'ink'
      ? 'hd-icon-btn--ink'
      : variant === 'sketch'
        ? 'hd-icon-btn--sketch'
        : ''
  const classes = ['hd-icon-btn', variantClass, className].filter(Boolean).join(' ')

  return (
    <button
      ref={ref}
      type={type}
      className={classes}
      aria-label={ariaLabel}
      {...rest}
    >
      <Icon name={icon} />
    </button>
  )
}

