import { useEffect, useState } from 'react'
import {
  parseDateParts,
  shanghaiClock,
  todayShanghai,
} from '../../../shared/logic/dateTime'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { usePrefs } from '../prefs/prefs-context'
import { MonthCalendar } from './MonthView'
import type { CalendarItem } from './types'

const EMPTY_ITEMS: readonly CalendarItem[] = []

/** 按北京时间算的今天；过了半夜或从后台切回来都会更新。 */
function useShanghaiToday(): string {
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

/** 日历页路由：从设置和浏览器拿换月效果、打卡横线、联网状态。 */
export function CalendarPage() {
  const { effects } = usePrefs()
  const online = useBrowserOnline()
  const today = useShanghaiToday()

  // 1a-04 会接上日程数据，这里先固定传空的。
  return (
    <MonthCalendar
      items={EMPTY_ITEMS}
      status="ready"
      onRetry={() => undefined}
      onRangesChange={() => undefined}
      onToggle={() => undefined}
      online={online}
      today={today}
      monthTurn={effects.monthTurn}
      strike={effects.strike}
    />
  )
}
