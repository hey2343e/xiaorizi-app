import * as SwitchPrimitive from '@radix-ui/react-switch'
import type { ComponentPropsWithRef } from 'react'
import { Icon } from './Icon'

export type SwitchProps = Omit<
  ComponentPropsWithRef<typeof SwitchPrimitive.Root>,
  'children'
>

export function Switch({ className, ...rest }: SwitchProps) {
  const classes = ['hd-switch', className].filter(Boolean).join(' ')
  return (
    <SwitchPrimitive.Root {...rest} className={classes}>
      <SwitchPrimitive.Thumb className="hd-switch__thumb">
        <Icon name="check-small" className="hd-switch__on" />
        <Icon name="x-small" className="hd-switch__off" />
      </SwitchPrimitive.Thumb>
    </SwitchPrimitive.Root>
  )
}

