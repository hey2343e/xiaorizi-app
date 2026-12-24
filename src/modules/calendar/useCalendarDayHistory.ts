import { useCallback, useEffect, useRef } from 'react'
import type { DayOpen } from '../../design/assets/dayOpen'

const DAY_HISTORY_KEY = '__xiaoriziCalendarDay'

interface BoolRef {
  current: boolean
}

interface DayOpenRef {
  current: DayOpen | null
}

/**
 * 点开一天时的系统返回和 Esc：展开时往历史里加一条，返回只收起不离开日历页；
 * 自己收起时把那一条退掉，不越积越多。有底部弹窗开着时 Esc 先归弹窗。
 */
export function useCalendarDayHistory(
  openRef: BoolRef,
  dayRef: DayOpenRef,
): (nextOpen: boolean) => void {
  const markRef = useRef<string | null>(null)
  const ignorePopRef = useRef(0)
  const seqRef = useRef(0)

  const pushHistoryMarker = useCallback(() => {
    seqRef.current += 1
    const token = `${Date.now()}-${seqRef.current}`
    const current: unknown = window.history.state
    const base =
      current !== null && typeof current === 'object'
        ? (current as Record<string, unknown>)
        : {}
    window.history.pushState({ ...base, [DAY_HISTORY_KEY]: token }, '')
    markRef.current = token
  }, [])

  const removeHistoryMarker = useCallback(() => {
    const token = markRef.current
    markRef.current = null
    if (token === null) return
    const current = window.history.state as Record<string, unknown> | null
    if (current !== null && current[DAY_HISTORY_KEY] === token) {
      ignorePopRef.current += 1
      window.history.back()
    }
  }, [])

  const handleDayChange = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        openRef.current = true
        pushHistoryMarker()
      } else {
        openRef.current = false
        removeHistoryMarker()
      }
    },
    [openRef, pushHistoryMarker, removeHistoryMarker],
  )

  useEffect(() => {
    const onPopState = (): void => {
      if (ignorePopRef.current > 0) {
        ignorePopRef.current -= 1
        return
      }
      if (!openRef.current) return
      markRef.current = null
      dayRef.current?.close()
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [openRef, dayRef])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector('.hd-sheet')) return
      if (openRef.current) dayRef.current?.close()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [openRef, dayRef])

  return handleDayChange
}
