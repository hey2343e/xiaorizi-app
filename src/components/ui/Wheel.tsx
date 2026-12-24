import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent, Ref } from 'react'

const FALLBACK_ITEM_HEIGHT = 44
const SETTLE_DELAY = 90
const DRAG_START_DISTANCE = 4
const DRAG_CLEANUP_DELAY = 350
const MAX_TARGET_RETRIES = 3

export interface WheelHandle {
  /** 立刻返回滚轮当前最近的一格（含惯性滑动中的位置）。 */
  flush: () => number
  /** 强制滚到指定格；即使当前值没变也要滚过去。 */
  rollTo: (value: number) => void
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

export interface WheelProps {
  count: number
  value: number
  min?: number
  formatValue?: (value: number) => string
  onValueChange: (value: number) => void
  label: string
  ref?: Ref<WheelHandle>
}

export function Wheel({
  count,
  value,
  min = 0,
  formatValue,
  onValueChange,
  label,
  ref,
}: WheelProps) {
  const wheelRef = useRef<HTMLDivElement>(null)
  const valueRef = useRef(value)
  const onValueChangeRef = useRef(onValueChange)
  const appliedValueRef = useRef(value)
  const firstLayoutRef = useRef(true)
  const programmaticRef = useRef<number | null>(null)
  const targetRetriesRef = useRef(0)
  const lastCheckTopRef = useRef<number | null>(null)
  const scrollTimerRef = useRef(0)
  const dragCleanupTimerRef = useRef(0)
  const suppressClickUntilRef = useRef(0)
  const dragRef = useRef<{
    pointerId: number
    startY: number
    startTop: number
    far: boolean
  } | null>(null)
  const toIndex = useCallback(
    (itemValue: number): number => clamp(itemValue - min, 0, Math.max(0, count - 1)),
    [count, min],
  )
  const [activeIndex, setActiveIndex] = useState(() => toIndex(value))

  valueRef.current = value
  onValueChangeRef.current = onValueChange

  const displayValue = (itemValue: number): string =>
    formatValue ? formatValue(itemValue) : String(itemValue)

  const getItemHeight = useCallback((element: HTMLDivElement): number => {
    const first = element.firstElementChild
    const measured =
      first instanceof HTMLElement ? first.getBoundingClientRect().height : 0
    return measured > 0 ? measured : FALLBACK_ITEM_HEIGHT
  }, [])

  const nearestFromScroll = useCallback(
    (element: HTMLDivElement): number => {
      const height = getItemHeight(element)
      return clamp(
        Math.round(element.scrollTop / height),
        0,
        Math.max(0, count - 1),
      )
    },
    [count, getItemHeight],
  )

  const clearScrollTimer = useCallback((): void => {
    if (scrollTimerRef.current) {
      window.clearTimeout(scrollTimerRef.current)
      scrollTimerRef.current = 0
    }
  }, [])

  const scheduleSettle = useCallback((): void => {
    function scheduleCheck(): void {
      clearScrollTimer()
      scrollTimerRef.current = window.setTimeout(() => {
        scrollTimerRef.current = 0
        check()
      }, SETTLE_DELAY)
    }
    function check(): void {
      const element = wheelRef.current
      if (!element) return
      const nearest = nearestFromScroll(element)
      setActiveIndex(nearest)
      if (programmaticRef.current !== null) {
        const target = programmaticRef.current
        const height = getItemHeight(element)
        const targetTop = target * height
        const currentTop = element.scrollTop
        const atTarget = Math.abs(currentTop - targetTop) <= 1
        const unchanged =
          lastCheckTopRef.current !== null &&
          Math.abs(currentTop - lastCheckTopRef.current) <= 1
        if (!unchanged) {
          lastCheckTopRef.current = currentTop
          scheduleCheck()
          return
        }
        // 两次检查位置没变：已经停稳。停在目标格才算完成，防止残余惯性改值。
        if (atTarget) {
          programmaticRef.current = null
          targetRetriesRef.current = 0
          lastCheckTopRef.current = null
          setActiveIndex(target)
          return
        }
        if (targetRetriesRef.current < MAX_TARGET_RETRIES) {
          targetRetriesRef.current += 1
          lastCheckTopRef.current = null
          element.scrollTo({ top: element.scrollTop, behavior: 'auto' })
          element.scrollTo({
            top: targetTop,
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          })
          scheduleCheck()
          return
        }
        // 重试 3 次还停不到目标格：直接跳到位，定时器停止。
        programmaticRef.current = null
        targetRetriesRef.current = 0
        lastCheckTopRef.current = null
        element.scrollTo({ top: targetTop, behavior: 'auto' })
        setActiveIndex(target)
        return
      }
      lastCheckTopRef.current = null
      const nextValue = nearest + min
      if (nextValue !== appliedValueRef.current) {
        appliedValueRef.current = nextValue
        onValueChangeRef.current(nextValue)
      }
    }
    scheduleCheck()
  }, [clearScrollTimer, getItemHeight, min, nearestFromScroll])

  const scrollToIndex = useCallback(
    (target: number, animate: boolean): void => {
      const element = wheelRef.current
      if (!element) return
      const clamped = clamp(target, 0, Math.max(0, count - 1))
      const height = getItemHeight(element)
      const top = clamped * height
      clearScrollTimer()
      targetRetriesRef.current = 0
      lastCheckTopRef.current = null
      setActiveIndex(clamped)
      programmaticRef.current = clamped
      if (animate && !prefersReducedMotion()) {
        // 先中止上一次还没走完的平滑滚动，再从当前位置滚向新目标。
        element.scrollTo({ top: element.scrollTop, behavior: 'auto' })
        element.scrollTo({ top, behavior: 'smooth' })
      } else {
        element.scrollTo({ top, behavior: 'auto' })
      }
      scheduleSettle()
    },
    [clearScrollTimer, count, getItemHeight, scheduleSettle],
  )

  const cancelProgrammatic = useCallback((): boolean => {
    if (programmaticRef.current === null) return false
    programmaticRef.current = null
    targetRetriesRef.current = 0
    lastCheckTopRef.current = null
    clearScrollTimer()
    const element = wheelRef.current
    if (element) {
      // 中止浏览器还在进行的平滑滚动，把当前位置交给用户。
      element.scrollTo({ top: element.scrollTop, behavior: 'auto' })
    }
    return true
  }, [clearScrollTimer])

  const rollTo = useCallback(
    (target: number): void => {
      const clampedValue = clamp(
        target,
        min,
        min + Math.max(0, count - 1),
      )
      appliedValueRef.current = clampedValue
      scrollToIndex(clampedValue - min, true)
    },
    [count, min, scrollToIndex],
  )

  const flush = useCallback((): number => {
    const element = wheelRef.current
    if (!element) return valueRef.current
    clearScrollTimer()
    targetRetriesRef.current = 0
    lastCheckTopRef.current = null
    if (programmaticRef.current !== null) {
      const targetIndex = programmaticRef.current
      programmaticRef.current = null
      const height = getItemHeight(element)
      // 让画面中间那一格和最终存下的值保持一致。
      element.scrollTo({ top: targetIndex * height, behavior: 'auto' })
      setActiveIndex(targetIndex)
      const targetValue = targetIndex + min
      appliedValueRef.current = targetValue
      return targetValue
    }
    const nearest = nearestFromScroll(element)
    setActiveIndex(nearest)
    const nextValue = nearest + min
    if (nextValue !== appliedValueRef.current) {
      appliedValueRef.current = nextValue
      onValueChangeRef.current(nextValue)
    }
    return nextValue
  }, [clearScrollTimer, getItemHeight, min, nearestFromScroll])

  useImperativeHandle(ref, () => ({ flush, rollTo }), [flush, rollTo])

  useLayoutEffect(() => {
    const element = wheelRef.current
    if (!element) return
    if (firstLayoutRef.current) {
      firstLayoutRef.current = false
      const height = getItemHeight(element)
      const index = toIndex(value)
      element.scrollTop = index * height
      appliedValueRef.current = value
      setActiveIndex(index)
      return
    }
    if (value === appliedValueRef.current) return
    appliedValueRef.current = value
    scrollToIndex(toIndex(value), true)
  }, [count, getItemHeight, scrollToIndex, toIndex, value])

  useEffect(() => {
    const element = wheelRef.current
    return () => {
      clearScrollTimer()
      if (dragCleanupTimerRef.current) {
        window.clearTimeout(dragCleanupTimerRef.current)
        dragCleanupTimerRef.current = 0
      }
      if (element) {
        element.removeAttribute('data-dragging')
        try {
          const drag = dragRef.current
          if (drag && element.hasPointerCapture(drag.pointerId)) {
            element.releasePointerCapture(drag.pointerId)
          }
        } catch {
          // 元素已经卸载或浏览器不支持指针捕获时忽略
        }
      }
      dragRef.current = null
    }
  }, [clearScrollTimer])

  const handleScroll = (): void => {
    const element = wheelRef.current
    if (!element) return
    const nearest = nearestFromScroll(element)
    setActiveIndex(nearest)
    scheduleSettle()
  }

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    const element = wheelRef.current
    if (!element) return
    const stopped = cancelProgrammatic()
    if (stopped) scheduleSettle()
    if (event.pointerType === 'mouse' && event.button === 0) {
      element.focus({ preventScroll: true })
      dragRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        startTop: element.scrollTop,
        far: false,
      }
    }
  }

  const finishMouseDrag = (pointerId: number): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== pointerId) return
    dragRef.current = null
    const element = wheelRef.current
    if (!element) return
    if (!drag.far) return
    suppressClickUntilRef.current = performance.now() + 250
    try {
      if (element.hasPointerCapture(drag.pointerId)) {
        element.releasePointerCapture(drag.pointerId)
      }
    } catch {
      // 忽略
    }
    const nearest = nearestFromScroll(element)
    clearScrollTimer()
    targetRetriesRef.current = 0
    lastCheckTopRef.current = null
    setActiveIndex(nearest)
    const nextValue = nearest + min
    if (nextValue !== appliedValueRef.current) {
      appliedValueRef.current = nextValue
      onValueChangeRef.current(nextValue)
    }
    const height = getItemHeight(element)
    const targetTop = nearest * height
    if (Math.abs(element.scrollTop - targetTop) < 0.5) {
      programmaticRef.current = null
      element.removeAttribute('data-dragging')
      return
    }
    scrollToIndex(nearest, true)
    if (dragCleanupTimerRef.current) {
      window.clearTimeout(dragCleanupTimerRef.current)
    }
    dragCleanupTimerRef.current = window.setTimeout(() => {
      dragCleanupTimerRef.current = 0
      element.removeAttribute('data-dragging')
    }, DRAG_CLEANUP_DELAY)
  }

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      // 鼠标在滚轮外松开后回来、没有按键：不能继续拖动。
      finishMouseDrag(event.pointerId)
      return
    }
    const element = wheelRef.current
    if (!element) return
    const delta = event.clientY - drag.startY
    if (!drag.far) {
      if (Math.abs(delta) < DRAG_START_DISTANCE) return
      drag.far = true
      clearScrollTimer()
      element.dataset.dragging = ''
      try {
        element.setPointerCapture(event.pointerId)
      } catch {
        // 忽略
      }
    }
    element.scrollTop = drag.startTop - delta
  }

  const handleWheel = (): void => {
    if (cancelProgrammatic()) scheduleSettle()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const steps: Record<string, number> = {
      ArrowUp: -1,
      ArrowDown: 1,
      PageUp: -5,
      PageDown: 5,
    }
    const step = steps[event.key]
    if (step === undefined) return
    event.preventDefault()
    const element = wheelRef.current
    if (!element) return
    const base =
      programmaticRef.current !== null
        ? programmaticRef.current
        : nearestFromScroll(element)
    const nextIndex = (((base + step) % count) + count) % count
    const nextValue = nextIndex + min
    if (nextValue !== valueRef.current) {
      onValueChangeRef.current(nextValue)
    } else {
      scrollToIndex(nextIndex, true)
    }
  }

  const handleCellClick = (index: number): void => {
    if (performance.now() < suppressClickUntilRef.current) return
    const cellValue = index + min
    if (cellValue === valueRef.current) {
      scrollToIndex(index, true)
      return
    }
    onValueChangeRef.current(cellValue)
  }

  return (
    <div
      ref={wheelRef}
      className="hd-wheel"
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={min + count - 1}
      aria-valuenow={value}
      aria-valuetext={displayValue(value)}
      onScroll={handleScroll}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => finishMouseDrag(event.pointerId)}
      onPointerCancel={(event) => finishMouseDrag(event.pointerId)}
      onWheel={handleWheel}
      onKeyDown={handleKeyDown}
    >
      {Array.from({ length: count }, (_, index) => {
        const cellValue = index + min
        return (
          <div
            key={index}
            data-on={index === activeIndex ? '' : undefined}
            aria-hidden="true"
            onClick={() => handleCellClick(index)}
          >
            {displayValue(cellValue)}
          </div>
        )
      })}
    </div>
  )
}
