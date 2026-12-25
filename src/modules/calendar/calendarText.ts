/**
 * 月视图和一天的卡片上的文字（纯函数）：星期、格内小字、aria-label、一天的小字。
 * 超出 lunar.ts 支持范围（1900-01-31 之前、2100-12-31 之后）时不给农历小字，不报错。
 */

import {
  addDays,
  parseDateParts,
  parseTimeParts,
  weekdayIndexMonday,
} from '../../../shared/logic/dateTime'
import { getHoliday, isMakeupWorkday } from '../../../shared/logic/holidays'
import {
  getCalendarCellNote,
  getFestivals,
  getIsoWeek,
  getLunarDay,
  getSolarTerm,
} from '../../../shared/logic/lunar'
import type { CalendarCellNote } from '../../../shared/logic/lunar'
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

function isRangeError(error: unknown): boolean {
  return error instanceof RangeError
}

/** 格子里的小字；超出农历支持范围的日期返回空文字。 */
export function safeCellNote(date: string): CalendarCellNote {
  try {
    return getCalendarCellNote(date)
  } catch (error) {
    if (isRangeError(error)) return { text: '', kind: 'lunar' }
    throw error
  }
}

/** 这一行是第几周（ISO 8601，周一开始）；超出 lunar.ts 范围时按同样规则自己算。 */
export function safeIsoWeekNumber(date: string): number {
  try {
    return getIsoWeek(date).week
  } catch (error) {
    if (!isRangeError(error)) throw error
    const parts = parseDateParts(date)
    if (!parts) return 0
    const utc = Date.UTC(parts.year, parts.month - 1, parts.day)
    const weekday = new Date(utc).getUTCDay()
    const mondayOffset = (weekday + 6) % 7
    const thursdayUtc = utc + (3 - mondayOffset) * 86_400_000
    const year = new Date(thursdayUtc).getUTCFullYear()
    return (
      Math.floor((thursdayUtc - Date.UTC(year, 0, 1)) / 86_400_000 / 7) +
      1
    )
  }
}

function safeLunarText(date: string): string {
  try {
    const lunar = getLunarDay(date)
    return `${lunar.monthText}${lunar.dayText}`
  } catch (error) {
    if (isRangeError(error)) return ''
    throw error
  }
}

function safeFestivalNames(date: string): string[] {
  try {
    return getFestivals(date).map((festival) => festival.name)
  } catch (error) {
    if (isRangeError(error)) return []
    throw error
  }
}

function safeSolarTerm(date: string): string {
  try {
    return getSolarTerm(date)
  } catch (error) {
    if (isRangeError(error)) return ''
    throw error
  }
}

/** 假期的文字：国庆放假 第 3 天，共 7 天；只放一天的不写第几天。 */
export function holidayDayLabel(date: string): string {
  const holiday = getHoliday(date)
  if (!holiday) return ''
  if (holiday.total === 1) return `${holiday.name}放假`
  return `${holiday.name}放假 第 ${holiday.day} 天，共 ${holiday.total} 天`
}

/**
 * 点开一天时标题下的小字，按顺序：今天、放假/调休上班、农历、节日、节气，
 * 中间用「·」隔开。
 */
export function buildDayNote(date: string, today: string): string {
  const lunar = safeLunarText(date)
  const festivals = safeFestivalNames(date)
  const term = safeSolarTerm(date)
  const holiday = holidayDayLabel(date)
  const work = holiday ? '' : isMakeupWorkday(date) ? '调休上班' : ''
  return [
    date === today ? '今天' : '',
    holiday || work,
    lunar,
    ...festivals,
    term,
  ]
    .filter((part) => part !== '')
    .join(' · ')
}

/**
 * 列表视图里日期旁边的小字：放假「元旦放假 第 1 天」、调休上班、节日、节气，
 * 平常的日子不写。放假当天不重复写一遍节日名。
 */
export function buildAgendaDayNote(date: string): string {
  const holiday = getHoliday(date)
  const holidayText = holiday
    ? `${holiday.name}放假${holiday.total === 1 ? '' : ` 第 ${holiday.day} 天`}`
    : isMakeupWorkday(date)
      ? '调休上班'
      : ''
  const parts = [
    holidayText,
    ...safeFestivalNames(date),
    safeSolarTerm(date),
  ]
  return parts
    .filter(
      (part, index, list) =>
        part !== '' &&
        part !== holiday?.name &&
        list.indexOf(part) === index,
    )
    .join(' · ')
}

export interface CellAriaLabelInput {
  date: string
  today: string
  items: readonly CalendarItem[]
  /** 不传时按农历/节气/节日算 */
  note?: string
}

/** 日期按钮的完整 aria-label。 */
export function buildCellAriaLabel({
  date,
  today,
  items,
  note,
}: CellAriaLabelInput): string {
  const parts = parseDateParts(date)
  if (!parts) return ''
  const noteText = note ?? safeCellNote(date).text
  const holiday = getHoliday(date)
  const makeup = isMakeupWorkday(date)
  const completed = items.filter((item) => item.completed).length
  const countText =
    items.length > 0
      ? `${items.length} 项安排${completed > 0 ? `，完成 ${completed} 项` : ''}`
      : '没有安排'
  return [
    `${parts.month}月${parts.day}日 ${weekdayLabel(date)}`,
    date === today ? '今天' : '',
    noteText,
    holiday ? '放假' : makeup ? '调休上班' : '',
    countText,
  ]
    .filter((part) => part !== '')
    .join('，')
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
