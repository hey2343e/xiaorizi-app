import { useEffect, useMemo, useState } from 'react'
import {
  currentTimeZone,
  localClock,
} from '../../../shared/logic/dateTime'
import type { LocalClock } from '../../../shared/logic/dateTime'
import { nextDeadlineUpdate } from './calendarPlainText'
import type { CalendarItem } from './types'

const MAX_TIMEOUT_MS = 2_147_000_000

/**
 * 当前的北京时间。不按秒重画，只在下一次截止状态会变化时更新；
 * 从后台切回前台、窗口重新获得焦点时也立刻更新。
 */
export function useDeadlineClock(
  items: readonly CalendarItem[],
): LocalClock {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let timer: number | undefined
    const timeZone = currentTimeZone()
    const update = (): void => {
      if (timer !== undefined) window.clearTimeout(timer)
      const instant = Date.now()
      // 同一分钟里换页不算新的钟点，不用把整个日历重画一遍
      setNow((previous) => {
        const before = localClock(previous, timeZone)
        const after = localClock(instant, timeZone)
        return before.hour === after.hour && before.minute === after.minute
          ? previous
          : instant
      })
      const next = nextDeadlineUpdate(items, instant, timeZone)
      if (next !== null) {
        const delay = Math.min(
          Math.max(0, next - instant) + 50,
          MAX_TIMEOUT_MS,
        )
        timer = window.setTimeout(update, delay)
      }
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') update()
    }
    const onWake = (): void => {
      if (document.visibilityState !== 'hidden') update()
    }
    update()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onWake)
    window.addEventListener('pageshow', onWake)
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onWake)
      window.removeEventListener('pageshow', onWake)
    }
  }, [items])

  const clock = localClock(now, currentTimeZone())
  const { date, hour, minute, time } = clock
  return useMemo(
    () => ({ date, hour, minute, time }),
    [date, hour, minute, time],
  )
}
