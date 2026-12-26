/**
 * 日历列表视图的纯计算：列哪些天、每天的顺序、昨天跨半夜还没结束的、
 * 以前没做完的截止、日期小字和需要的取数月份。不读写 DOM，不依赖当前时间。
 */
import {
  addDays,
  parseDateParts,
  parseTimeParts,
} from '../../../shared/logic/dateTime'
import type { CalendarItem } from './types'
import { dateMonthSerial, monthRangeGroups, sortCalendarItems } from './calendarMath'
import type { CalendarDateRange } from './calendarMath'
import { buildAgendaDayNote, weekdayLabel } from './calendarText'

/** 列表先列多少天、每次再加多少天、最多列多少天。 */
export const AGENDA_STEP = 60
export const AGENDA_MAX_DAYS = 365
/** 「以前没做完的」往前找多少天（含第 30 天）。 */
export const AGENDA_LATE_DAYS = 30
/** 列表一天一组，每组最多几天（按日期固定分组，不看它在第几个）。 */
export const AGENDA_CHUNK_DAYS = 2

/** 列表里的一条安排。日期 = 它显示在哪一天（昨天跨半夜的这条显示在今天）。 */
export interface AgendaEntry {
  item: CalendarItem
  date: string
  /** 昨天开始、过了半夜还没结束的 */
  tail?: boolean
}

/** 同一条原始安排里的同一次（重复的每一次分开算）。 */
export function agendaOccurrenceKey(item: CalendarItem): string {
  return `${item.eventId}|${item.originalDate}`
}

/** 列表里的唯一键：同一次可能被挪过日期，也可能以昨天跨半夜的样子出现。 */
export function agendaEntryKey(entry: AgendaEntry): string {
  return `${agendaOccurrenceKey(entry.item)}|${entry.date}|${entry.tail ? 'tail' : 'day'}`
}

/** 非全天、非截止，结束时间比开始时间早（到第二天）。 */
export function isCrossMidnight(item: CalendarItem): boolean {
  if (item.kind !== 'event' || item.allDay) return false
  if (item.startTime === null || item.endTime === null) return false
  return item.endTime < item.startTime
}

/** 昨天开始、过了半夜还没结束：结束的那一刻起就不再出现。 */
export function isOngoingTail(item: CalendarItem, nowTime: string): boolean {
  if (!isCrossMidnight(item)) return false
  if (item.endTime === null) return false
  return item.endTime > nowTime
}

/**
 * 某一天的安排：昨天跨过来还没结束的放最前，然后全天，再按钟点。
 * nowTime 是北京时间的 HH:mm。
 */
export function agendaEntriesForDay(params: {
  date: string
  today: string
  itemsOnDay: readonly CalendarItem[]
  yesterdayItems?: readonly CalendarItem[]
  nowTime: string
}): AgendaEntry[] {
  const { date, today, itemsOnDay, yesterdayItems = [], nowTime } = params
  const yesterday = addDays(date, -1)
  const tail =
    date === today
      ? sortCalendarItems(
          yesterdayItems.filter(
            (item) =>
              item.date === yesterday && isOngoingTail(item, nowTime),
          ),
        ).map((item) => ({ item, date, tail: true }))
      : []
  const own = sortCalendarItems(
    itemsOnDay.filter((item) => item.date === date),
  ).map((item) => ({ item, date }))
  return [...tail, ...own]
}

function lateSortKey(entry: AgendaEntry): string {
  const time = entry.item.allDay
    ? '23:59'
    : (entry.item.startTime ?? '23:59')
  return `${entry.date} ${time}`
}

/**
 * 以前没做完的截止：今天以前、最近 30 天（含第 30 天）、没勾的；
 * 近的在前，同一天按钟点晚的在前，全天当 23:59。
 * 这次勾掉的放在 keptKeys 里的仍然留着；重复的每一次分开算。
 */
export function lateDeadlines(params: {
  items: readonly CalendarItem[]
  today: string
  keptKeys?: ReadonlySet<string>
}): AgendaEntry[] {
  const { items, today, keptKeys } = params
  const from = addDays(today, -AGENDA_LATE_DAYS)
  return items
    .filter(
      (item) =>
        item.kind === 'deadline' &&
        item.date >= from &&
        item.date < today &&
        (!item.completed ||
          (keptKeys?.has(agendaOccurrenceKey(item)) ?? false)),
    )
    .map((item) => ({ item, date: item.date }))
    .sort((first, second) =>
      lateSortKey(second).localeCompare(lateSortKey(first)),
    )
}

/** 列表视图日期旁边的小字：放假、调休上班、节日、节气。 */
export function agendaDayNote(date: string): string {
  return buildAgendaDayNote(date)
}

export interface AgendaDayHeading {
  /** 今天 / 明天，其他日子是空字符串 */
  near: string
  /** 12月24日 周四；不是今年的前面加年份 */
  date: string
  note: string
  /** 日期标题：今天 / 明天，其他日子是 date */
  title: string
  /** 标题右边的小字 */
  subtitle: string
  /** 这一段的读屏名字 */
  ariaLabel: string
}

/** 一天卡片的日期标题、小字和读屏名字。 */
export function agendaDayHeading(
  date: string,
  today: string,
): AgendaDayHeading {
  const parts = parseDateParts(date)
  const todayParts = parseDateParts(today)
  const near =
    date === today ? '今天' : date === addDays(today, 1) ? '明天' : ''
  const dateText = parts
    ? `${todayParts && parts.year !== todayParts.year ? `${parts.year}年` : ''}${parts.month}月${parts.day}日 ${weekdayLabel(date)}`
    : date
  const note = agendaDayNote(date)
  return {
    near,
    date: dateText,
    note,
    title: near || dateText,
    subtitle: [near ? dateText : '', note].filter(Boolean).join(' · '),
    ariaLabel: [near, dateText, note].filter(Boolean).join('，'),
  }
}

/** 从今天到 today + days（含两端）的日期。 */
export function agendaDates(today: string, days: number): string[] {
  const count = Math.max(0, Math.floor(days))
  return Array.from({ length: count + 1 }, (_, index) =>
    addDays(today, index),
  )
}

/**
 * 列表实际列出来的日子：今天一直在，后面的日子没有安排就跳过。
 * itemsByDate 是每天自己的安排（昨天跨半夜的只出现在今天，不另加一天）。
 */
export function agendaVisibleDays(
  today: string,
  days: number,
  itemsByDate: ReadonlyMap<string, readonly CalendarItem[]>,
  options: { skipToday?: boolean } = {},
): string[] {
  const future: string[] = []
  for (let index = 1; index <= days; index += 1) {
    const date = addDays(today, index)
    if ((itemsByDate.get(date)?.length ?? 0) > 0) future.push(date)
  }
  // 自动往后看找到了远处的安排时，从找到的那一天开始列，不再先挂一张空的今天
  if (options.skipToday === true) return future
  return [today, ...future]
}

export interface AgendaDayGroup {
  /** 按固定日期算出来的组号；别的日子插进来或删掉都不变 */
  key: string
  dates: string[]
}

/** 某一天属于哪一组：以 1970-01-01 为固定起点，每两天一组。 */
export function agendaDayGroupKey(date: string): string {
  const ms = Date.parse(`${date}T00:00:00Z`)
  if (!Number.isFinite(ms)) return date
  const dayNumber = Math.floor(ms / 86_400_000)
  return String(Math.floor(dayNumber / AGENDA_CHUNK_DAYS))
}

/** 把要列的日子按固定日期分组；中间多一天、少一天，其他组不变。 */
export function agendaDayGroups(dates: readonly string[]): AgendaDayGroup[] {
  const groups = new Map<string, string[]>()
  for (const date of dates) {
    const key = agendaDayGroupKey(date)
    const existing = groups.get(key)
    if (existing) existing.push(date)
    else groups.set(key, [date])
  }
  return [...groups].map(([key, list]) => ({ key, dates: list }))
}

/** 列表要取数的月份：从（今天 − 30 天）那个月到（今天 + 正在列的天数）那个月。 */
export function agendaMonths(today: string, days: number): number[] {
  const first = dateMonthSerial(addDays(today, -AGENDA_LATE_DAYS))
  const last = dateMonthSerial(addDays(today, days))
  const result: number[] = []
  for (let serial = first; serial <= last; serial += 1) result.push(serial)
  return result
}

/**
 * 列表要取的范围：连着的月份分组，每一段不超过 100 天。
 */
export function agendaRanges(
  today: string,
  days: number,
): CalendarDateRange[] {
  return monthRangeGroups(agendaMonths(today, days))
}

/** 保存后的日子在列表里看不看得到（今天以前或一年以后都看不到）。 */
export function isAgendaListDate(date: string, today: string): boolean {
  return date >= today && date <= addDays(today, AGENDA_MAX_DAYS)
}

/** 下一条昨天跨半夜的安排结束的时刻（UTC 毫秒），没有就返回 null。 */
export function nextTailEnd(
  yesterdayItems: readonly CalendarItem[],
  today: string,
  nowMs: number,
): number | null {
  const dateParts = parseDateParts(today)
  if (!dateParts) return null
  let next: number | null = null
  for (const item of yesterdayItems) {
    if (!isCrossMidnight(item) || item.endTime === null) continue
    const time = parseTimeParts(item.endTime)
    if (!time) continue
    const endMs =
      Date.UTC(
        dateParts.year,
        dateParts.month - 1,
        dateParts.day,
        time.hour,
        time.minute,
      ) -
      8 * 60 * 60 * 1000
    if (endMs <= nowMs) continue
    if (next === null || endMs < next) next = endMs
  }
  return next
}
