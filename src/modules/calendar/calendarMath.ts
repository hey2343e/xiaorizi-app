/**
 * 月视图用的纯函数：月份格子、行高、色条数量、范围、排序、荧光笔分段。
 * 不读写 DOM，也不依赖当前时间。
 */

import {
  addDays,
  daysInMonth,
  formatDate,
  parseDateParts,
  weekdayIndexMonday,
} from '../../../shared/logic/dateTime'
import { getHoliday, isMakeupWorkday } from '../../../shared/logic/holidays'
import type { HolidayInfo } from '../../../shared/logic/holidays'
import type { CalendarItem } from './types'
import { calendarPerf } from './calendarPerf'

/** 放假信息只跟日期有关，算过的存下来，不重复解析日期和查找范围。 */
const holidayCache = new Map<string, HolidayInfo | null>()
const makeupCache = new Map<string, boolean>()

export function holidayAt(date: string): HolidayInfo | null {
  if (holidayCache.has(date)) return holidayCache.get(date) ?? null
  calendarPerf.holiday()
  const value = getHoliday(date)
  holidayCache.set(date, value)
  return value
}

export function makeupWorkdayAt(date: string): boolean {
  const cached = makeupCache.get(date)
  if (cached !== undefined) return cached
  const value = isMakeupWorkday(date)
  makeupCache.set(date, value)
  return value
}

/** 日历能翻到的月份范围：1900 年 1 月到 2100 年 12 月。 */
export const MIN_MONTH_SERIAL = 1900 * 12
export const MAX_MONTH_SERIAL = 2100 * 12 + 11

export interface YearMonth {
  year: number
  month: number
}

export function monthSerial(year: number, month: number): number {
  return year * 12 + (month - 1)
}

export function dateMonthSerial(date: string): number {
  const parts = parseDateParts(date)
  if (!parts) return MIN_MONTH_SERIAL
  return monthSerial(parts.year, parts.month)
}

export function yearMonthOf(serial: number): YearMonth {
  const year = Math.floor(serial / 12)
  const month = ((serial % 12) + 12) % 12 + 1
  return { year, month }
}

export function firstDateOfMonth(serial: number): string {
  const { year, month } = yearMonthOf(serial)
  return formatDate(year, month, 1)
}

export function lastDateOfMonth(serial: number): string {
  const { year, month } = yearMonthOf(serial)
  return formatDate(year, month, daysInMonth(year, month))
}

export function clampMonthSerial(serial: number): number {
  return Math.max(MIN_MONTH_SERIAL, Math.min(MAX_MONTH_SERIAL, serial))
}

export function isMonthSerialInRange(serial: number): boolean {
  return serial >= MIN_MONTH_SERIAL && serial <= MAX_MONTH_SERIAL
}

/**
 * 一个月一个月的格子：周一开头，只保留有日子的周（4 到 6 行）。
 * 不属于这个月的格子是 null。
 */
export function buildMonthWeeks(
  year: number,
  month: number,
): Array<Array<string | null>> {
  const total = daysInMonth(year, month)
  const leading = weekdayIndexMonday(formatDate(year, month, 1))
  const rows = Math.ceil((leading + total) / 7)
  const weeks: Array<Array<string | null>> = []
  for (let row = 0; row < rows; row += 1) {
    const week: Array<string | null> = []
    for (let column = 0; column < 7; column += 1) {
      const day = row * 7 + column - leading + 1
      week.push(
        day >= 1 && day <= total ? formatDate(year, month, day) : null,
      )
    }
    weeks.push(week)
  }
  return weeks
}

/** 每行多高：按剩下的高度平分，最矮 3.4rem，最高 8rem。 */
export function calcRowHeight(
  availableHeightPx: number,
  rowCount: number,
  remPx: number,
): number {
  if (rowCount <= 0) return 0
  const height = Number.isFinite(availableHeightPx)
    ? Math.max(0, availableHeightPx)
    : 0
  const rem = Number.isFinite(remPx) && remPx > 0 ? remPx : 16
  return Math.max(3.4 * rem, Math.min(8 * rem, height / rowCount))
}

/**
 * 这一格放得下几条色条：最多 2 条，放不下就少放，多的写「+N」。
 * 返回值是 0、1 或 2。
 */
export function fitBarCount(
  itemCount: number,
  rowHeightPx: number,
  remPx: number,
): number {
  if (itemCount <= 0) return 0
  const rem = Number.isFinite(remPx) && remPx > 0 ? remPx : 16
  const row = Number.isFinite(rowHeightPx) ? rowHeightPx : 0
  const top = 6 + 2.375 * rem
  const bar = 0.9375 * rem + 2
  const more = 0.8125 * rem + 1
  for (const max of [2, 1]) {
    if (max <= itemCount || max === 1) {
      const show = Math.min(max, itemCount)
      if (
        top + show * bar + (itemCount > show ? more : 0) <=
        row
      ) {
        return show
      }
    }
  }
  return 0
}


/**
 * 从会话里恢复日视图原来那天：日期要对、要在月历能翻到的范围里；
 * 过了零点也照样回到原来那天，坏了或太远才回到今天。
 */
export function restoreDayDate(
  saved: string | null | undefined,
  today: string,
): string {
  if (typeof saved !== 'string') return today
  if (parseDateParts(saved) === null) return today
  if (!isMonthSerialInRange(dateMonthSerial(saved))) return today
  return saved
}

export interface CalendarDateRange {
  from: string
  to: string
}

/** 一段日期包含首尾两天，共多少天。 */
function rangeDays(minSerial: number, maxSerial: number): number {
  const from = parseDateParts(firstDateOfMonth(minSerial))
  const to = parseDateParts(lastDateOfMonth(maxSerial))
  if (!from || !to) return Number.POSITIVE_INFINITY
  return (
    (Date.UTC(to.year, to.month - 1, to.day) -
      Date.UTC(from.year, from.month - 1, from.day)) /
      86_400_000 +
    1
  )
}

/**
 * 把一些月份按顺序分组：连着的月份合进同一段（任何一段不超过 100 天），
 * 连不上的单独一段。日历的月视图和列表视图都用它。
 */
export function monthRangeGroups(
  months: readonly number[],
): CalendarDateRange[] {
  const sorted = [
    ...new Set(months.filter((value) => Number.isFinite(value))),
  ].sort((first, second) => first - second)
  const groups: Array<{ min: number; max: number }> = []
  for (const month of sorted) {
    const last = groups[groups.length - 1]
    if (
      last &&
      month === last.max + 1 &&
      rangeDays(last.min, month) <= 100
    ) {
      last.max = month
    } else {
      groups.push({ min: month, max: month })
    }
  }
  return groups.map((group) => ({
    from: firstDateOfMonth(group.min),
    to: lastDateOfMonth(group.max),
  }))
}

/**
 * 需要哪些日子的安排：当前月前后各一个月是一段；额外指定的月份和目标月
 * 连得上的合进同一段，连不上的单独一段，每段不超过 100 天。
 */
export function calendarRanges(
  serial: number,
  extraMonths: readonly number[] = [],
): CalendarDateRange[] {
  return monthRangeGroups([serial - 1, serial, serial + 1, ...extraMonths])
}

export function itemKey(item: CalendarItem): string {
  return `${item.eventId}|${item.originalDate}|${item.date}`
}

/** 长按拖动时写在行上的标识：同一个安排同一天有两条时靠原始日期分清是哪一次。 */
export function dragEventKey(
  item: Pick<CalendarItem, 'eventId' | 'originalDate'>,
): string {
  return `${item.eventId}|${item.originalDate}`
}

export function parseDragEventKey(
  key: string,
): { eventId: string; originalDate: string } | null {
  const index = key.lastIndexOf('|')
  if (index <= 0 || index === key.length - 1) return null
  return { eventId: key.slice(0, index), originalDate: key.slice(index + 1) }
}

/** 排序：全天在最前，然后按开始时间；一样时按标题，再按 eventId。 */
export function sortCalendarItems(
  items: readonly CalendarItem[],
): CalendarItem[] {
  return [...items].sort((first, second) => {
    if (first.allDay !== second.allDay) return first.allDay ? -1 : 1
    const firstTime = first.startTime ?? ''
    const secondTime = second.startTime ?? ''
    if (firstTime !== secondTime) return firstTime < secondTime ? -1 : 1
    const title = first.title.localeCompare(second.title, 'zh-Hans-CN')
    if (title !== 0) return title
    if (first.eventId !== second.eventId) {
      return first.eventId < second.eventId ? -1 : 1
    }
    return 0
  })
}

export function groupItemsByDate(
  items: readonly CalendarItem[],
): Map<string, CalendarItem[]> {
  const map = new Map<string, CalendarItem[]>()
  for (const item of items) {
    const list = map.get(item.date) ?? []
    list.push(item)
    map.set(item.date, list)
  }
  for (const [date, list] of map) {
    map.set(date, sortCalendarItems(list))
  }
  return map
}

export interface HolidaySegment {
  /** 这一段从本周第几列开始（周一是 0） */
  startIndex: number
  /** 这一段占几天 */
  days: number
  /** 这一段在本行第一天的日期数字，保证每次画出来一样 */
  seed: number
  /** 前一天也是假期（在上一行或上个月） */
  fromPrevious: boolean
  /** 后一天也是假期（在下一行或下个月） */
  toNext: boolean
}

/** 把一周里连续放假的日子合成一段一段，跨周的写 fromPrevious / toNext。 */
export function holidaySegments(
  weekDates: readonly (string | null)[],
): HolidaySegment[] {
  const segments: HolidaySegment[] = []
  let index = 0
  while (index < weekDates.length) {
    const date = weekDates[index]
    if (!date || !holidayAt(date)) {
      index += 1
      continue
    }
    const start = index
    let end = index
    while (end + 1 < weekDates.length) {
      const next = weekDates[end + 1]
      if (!next || !holidayAt(next)) break
      end += 1
    }
    const firstDate = weekDates[start] ?? ''
    const lastDate = weekDates[end] ?? ''
    segments.push({
      startIndex: start,
      days: end - start + 1,
      seed: Number(firstDate.replaceAll('-', '')),
      fromPrevious: holidayAt(addDays(firstDate, -1)) !== null,
      toNext: holidayAt(addDays(lastDate, 1)) !== null,
    })
    index = end + 1
  }
  return segments
}
