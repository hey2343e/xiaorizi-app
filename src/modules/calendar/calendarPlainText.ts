/**
 * 不用农历的文字和判断（纯函数）：星期、放假文字、截止过期、钟点。
 * 安排行和截止时钟只引用这个文件，农历那块代码没下载到也不影响行。
 */

import {
  addDays,
  parseDateParts,
  parseTimeParts,
  weekdayIndexMonday,
} from '../../../shared/logic/dateTime'
import { getHoliday } from '../../../shared/logic/holidays'
import type { CalendarItem } from './types'

export const WEEKDAY_LABELS = [
  '一',
  '二',
  '三',
  '四',
  '五',
  '六',
  '日',
] as const

export function weekdayLabel(date: string): string {
  const parts = parseDateParts(date)
  if (!parts) return ''
  return `周${WEEKDAY_LABELS[weekdayIndexMonday(date)] ?? ''}`
}

/** 假期的文字：国庆放假 第 3 天，共 7 天；只放一天的不写第几天。 */
export function holidayDayLabel(date: string): string {
  const holiday = getHoliday(date)
  if (!holiday) return ''
  if (holiday.total === 1) return `${holiday.name}放假`
  return `${holiday.name}放假 第 ${holiday.day} 天，共 ${holiday.total} 天`
}

export interface DeadlineClock {
  date: string
  time: string
}

/**
 * 截止没勾才算过期：全天的到第二天才算；有钟点的过了北京时间那个钟点就算，
 * 正好在截止那一分钟不算。
 */
export function isOverdueDeadline(
  item: CalendarItem,
  clock: DeadlineClock,
): boolean {
  if (item.kind !== 'deadline' || item.completed) return false
  if (item.date < clock.date) return true
  if (item.date > clock.date) return false
  if (item.allDay || item.startTime === null) return false
  const deadline = parseTimeParts(item.startTime)
  const now = parseTimeParts(clock.time)
  if (!deadline || !now) return false
  return now.hour * 60 + now.minute > deadline.hour * 60 + deadline.minute
}

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000

/** 截止变成过期的那一刻（UTC 毫秒）：有钟点的是下一分钟，全天的是第二天零点。 */
function deadlineOverdueAt(item: CalendarItem): number | null {
  if (item.kind !== 'deadline' || item.completed) return null
  if (item.allDay || item.startTime === null) {
    const next = parseDateParts(addDays(item.date, 1))
    if (!next) return null
    return Date.UTC(next.year, next.month - 1, next.day) - SHANGHAI_OFFSET_MS
  }
  const date = parseDateParts(item.date)
  const time = parseTimeParts(item.startTime)
  if (!date || !time) return null
  return (
    Date.UTC(
      date.year,
      date.month - 1,
      date.day,
      time.hour,
      time.minute,
    ) -
    SHANGHAI_OFFSET_MS +
    60 * 1000
  )
}

/** 下一次截止状态会变化的时间；没有就返回 null。 */
export function nextDeadlineUpdate(
  items: readonly CalendarItem[],
  now: number,
): number | null {
  let next: number | null = null
  for (const item of items) {
    const boundary = deadlineOverdueAt(item)
    if (boundary === null || boundary <= now) continue
    if (next === null || boundary < next) next = boundary
  }
  return next
}

/** 非全天、非截止，结束时间比开始时间早 = 到第二天。 */
export function isNextDayItem(item: CalendarItem): boolean {
  if (item.allDay || item.kind === 'deadline') return false
  if (item.startTime === null || item.endTime === null) return false
  return item.endTime < item.startTime
}

export interface ItemTimeLines {
  first: string
  second?: string
}

/** 卡片里左边的时间：全天写「全天」，跨半夜的只写开始时间（下面写「到第二天」）。 */
export function formatItemTime(item: CalendarItem): ItemTimeLines {
  if (item.allDay) return { first: '全天' }
  const first = item.startTime ?? ''
  if (
    item.kind === 'deadline' ||
    isNextDayItem(item) ||
    item.endTime === null
  ) {
    return { first }
  }
  return { first, second: item.endTime }
}
