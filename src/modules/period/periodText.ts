// 花期界面用到的日期文字和相差天数；日期规则本身以 shared/logic 为准。
import { parseDateParts, weekdayIndexMonday } from '../../../shared/logic/dateTime.ts'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const

export function daysBetween(later: string, earlier: string): number {
  const laterParts = parseDateParts(later)
  const earlierParts = parseDateParts(earlier)
  if (!laterParts || !earlierParts) return 0
  const laterUtc = Date.UTC(
    laterParts.year,
    laterParts.month - 1,
    laterParts.day,
  )
  const earlierUtc = Date.UTC(
    earlierParts.year,
    earlierParts.month - 1,
    earlierParts.day,
  )
  return Math.round((laterUtc - earlierUtc) / 86_400_000)
}

export function inclusiveDays(start: string, end: string): number {
  return daysBetween(end, start) + 1
}

/** 和原型一样：和「今天」同一年不写年份。 */
export function monthDayLabel(date: string, today: string): string {
  const parts = parseDateParts(date)
  const todayParts = parseDateParts(today)
  if (!parts) return date
  const year =
    todayParts && parts.year === todayParts.year ? '' : `${parts.year}年`
  return `${year}${parts.month}月${parts.day}日`
}

export function weekdayLabel(date: string): string {
  const parts = parseDateParts(date)
  if (!parts) return ''
  return `周${WEEKDAYS[weekdayIndexMonday(date)]}`
}
