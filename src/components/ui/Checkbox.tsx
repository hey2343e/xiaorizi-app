import * as CheckboxPrimitive from '@radix-ui/react-checkbox'
import type { ComponentPropsWithRef } from 'react'
import { Icon } from './Icon'

export type CheckboxProps = Omit<
  ComponentPropsWithRef<typeof CheckboxPrimitive.Root>,
  'children'
>

export function Checkbox({ className, ...rest }: CheckboxProps) {
  const classes = ['hd-check', className].filter(Boolean).join(' ')
  return (
    <CheckboxPrimitive.Root {...rest} className={classes}>
      <Icon name="checkbox-on" />
    </CheckboxPrimitive.Root>
  )
}

