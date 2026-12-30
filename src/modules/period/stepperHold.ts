// 加减数字的按住连变：
// 点一下差 1，按住先等一会儿再连着变；到头停住。
// 松手、移开、失去焦点、切到后台都用各自的 stop 方法停，方便单独测试。

export interface StepperHoldOptions {
  value: number
  min: number
  max: number
  onChange: (value: number) => void
  /** 按下以后等多久开始连着变 */
  holdDelayMs?: number
  /** 连着变时每两下之间隔多久 */
  repeatMs?: number
}

export interface StepperHold {
  start: (direction: -1 | 1) => void
  click: (direction: -1 | 1) => void
  release: () => void
  leave: () => void
  blur: () => void
  hide: () => void
  syncValue: (value: number) => void
  isHolding: () => boolean
  destroy: () => void
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

export function createStepperHold(options: StepperHoldOptions): StepperHold {
  const holdDelayMs = options.holdDelayMs ?? 420
  const repeatMs = options.repeatMs ?? 90
  const min = options.min
  const max = options.max
  let current = clamp(options.value, min, max)
  let timer: ReturnType<typeof setTimeout> | null = null
  let holding = false

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
  const stop = (): void => {
    clearTimer()
    holding = false
  }
  const step = (direction: -1 | 1): boolean => {
    const next = clamp(current + direction, min, max)
    if (next === current) return false
    current = next
    options.onChange(current)
    return true
  }
  const later = (delay: number, direction: -1 | 1): void => {
    clearTimer()
    timer = setTimeout(() => {
      timer = null
      if (!holding) return
      if (!step(direction)) {
        stop()
        return
      }
      later(repeatMs, direction)
    }, delay)
  }

  return {
    start: (direction) => {
      stop()
      if (!step(direction)) return
      holding = true
      later(holdDelayMs, direction)
    },
    click: (direction) => {
      stop()
      step(direction)
    },
    release: stop,
    leave: stop,
    blur: stop,
    hide: stop,
    syncValue: (value) => {
      current = clamp(value, min, max)
    },
    isHolding: () => holding,
    destroy: () => {
      stop()
    },
  }
}
