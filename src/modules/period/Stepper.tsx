// 加减数字：点一下差 1，按住连着变；到头停住、按钮变灰；松手、移开、失去焦点、切到后台都停。

import { useEffect, useRef } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { IconButton } from '../../components/ui/IconButton'
import { createStepperHold } from './stepperHold'
import type { StepperHold } from './stepperHold'

export interface StepperProps {
  /** 读屏和按钮名字，例如「一般多久来一次」。 */
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
  /** 数值后面的单位，默认「天」。 */
  unit?: string
  disabled?: boolean
}

export function Stepper({
  label,
  value,
  min,
  max,
  onChange,
  unit = '天',
  disabled = false,
}: StepperProps) {
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const holdRef = useRef<StepperHold | null>(null)
  if (holdRef.current === null) {
    holdRef.current = createStepperHold({
      value,
      min,
      max,
      onChange: (next) => onChangeRef.current(next),
    })
  }
  const hold = holdRef.current

  useEffect(() => {
    hold.syncValue(value)
  }, [hold, value])

  useEffect(() => {
    const onVisibility = (): void => {
      if (document.hidden || document.visibilityState === 'hidden') hold.hide()
    }
    const onWindowBlur = (): void => hold.blur()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', onWindowBlur)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', onWindowBlur)
      hold.destroy()
    }
  }, [hold])

  const atMin = value <= min
  const atMax = value >= max
  const minusDisabled = disabled || atMin
  const plusDisabled = disabled || atMax

  const pointerDown =
    (direction: -1 | 1) =>
    (event: ReactMouseEvent<HTMLButtonElement>): void => {
      if (disabled || event.button !== 0) return
      if (direction < 0 ? atMin : atMax) return
      hold.start(direction)
    }

  const click =
    (direction: -1 | 1) =>
    (event: ReactMouseEvent<HTMLButtonElement>): void => {
      if (disabled || event.detail !== 0) return
      if (direction < 0 ? atMin : atMax) return
      hold.click(direction)
    }

  const side = (direction: -1 | 1, icon: 'minus' | 'plus') => (
    <IconButton
      icon={icon}
      variant="sketch"
      aria-label={`${label}，${direction < 0 ? '少一天' : '多一天'}`}
      disabled={direction < 0 ? minusDisabled : plusDisabled}
      onClick={click(direction)}
      onPointerDown={pointerDown(direction)}
      onPointerUp={() => hold.release()}
      onPointerLeave={() => hold.leave()}
      onPointerCancel={() => hold.release()}
      onBlur={() => hold.blur()}
      onContextMenu={(event) => event.preventDefault()}
    />
  )

  return (
    <div className="hd-stepper" role="group" aria-label={label}>
      {side(-1, 'minus')}
      <output className="hd-num" aria-live="polite">
        <b>{value}</b>
        {unit ? ` ${unit}` : ''}
      </output>
      {side(1, 'plus')}
    </div>
  )
}
