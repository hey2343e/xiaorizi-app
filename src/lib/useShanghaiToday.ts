import { useEffect, useState } from 'react'
import {
  parseDateParts,
  shanghaiClock,
  todayShanghai,
} from '../../shared/logic/dateTime'

/**
 * 按北京时间算的「今天」：开着页面过了半夜会自己变，从后台切回来也会更新。
 * 不看设备时区；定时器按北京时间下一个零点安排。
 */
export function useShanghaiToday(): string {
  const [today, setToday] = useState(() => todayShanghai(Date.now()))

  useEffect(() => {
    let timer: number | undefined
    const schedule = (): void => {
      if (timer !== undefined) window.clearTimeout(timer)
      const now = Date.now()
      setToday(todayShanghai(now))
      const parts = parseDateParts(shanghaiClock(now).date)
      const nextMidnight = parts
        ? Date.UTC(parts.year, parts.month - 1, parts.day + 1) -
          8 * 60 * 60 * 1000
        : now + 60 * 1000
      timer = window.setTimeout(
        schedule,
        Math.max(1000, nextMidnight - now + 50),
      )
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') schedule()
    }
    schedule()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', schedule)
    window.addEventListener('pageshow', schedule)
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', schedule)
      window.removeEventListener('pageshow', schedule)
    }
  }, [])

  return today
}
