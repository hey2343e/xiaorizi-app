/**
 * 日历列表视图的纯计算：列哪些天、每天的顺序、昨天跨半夜还没结束的、
 * 以前没做完的截止和需要的取数月份。不读写 DOM，不依赖当前时间。
 * 日期小字（要农历）分在 calendarText.ts，这里不引用农历。
 */
import {
  addDays,
  parseDateParts,
  parseTimeParts,
} from '../../../shared/logic/dateTime'
import {
  DEFAULT_TIME_ZONE,
  zonedDateTimeToInstant,
} from '../../../shared/logic/timezone'
import {
  dailyReminderSchedule,
  isValidDailyReminderValue,
  pickDailyReminderOccurrence,
} from '../../../shared/logic/dailyReminder'
import type { CalendarItem } from './types'
import { dateMonthSerial, sortCalendarItems } from './calendarMath'
import type { CalendarDateRange } from './calendarMath'
import {
  AGENDA_LATE_DAYS,
  agendaRangeForDays,
} from './calendarView'

/** 列表先列多少天、每次再加多少天、最多列多少天。 */
export const AGENDA_STEP = 60
export { AGENDA_LATE_DAYS, AGENDA_MAX_DAYS, isAgendaListDate } from './calendarView'
/** 列表一天一组，每组最多几天（按日期固定分组，不看它在第几个）。 */
export const AGENDA_CHUNK_DAYS = 2

/** 列表里的一条安排。日期 = 它显示在哪一天（昨天跨半夜的这条显示在今天）。 */
export interface AgendaEntry {
  item: CalendarItem
  date: string
  /** 昨天开始、过了半夜还没结束的 */
  tail?: boolean
  /** 今天页排在今天后面的「每天提醒」截止 */
  upcoming?: boolean
}

/** 同一条原始安排里的同一次（重复的每一次分开算）。 */
export function agendaOccurrenceKey(item: CalendarItem): string {
  return `${item.eventId}|${item.originalDate}`
}

/** 列表里的唯一键：同一次可能被挪过日期，也可能以昨天跨半夜的样子出现。 */
export function agendaEntryKey(entry: AgendaEntry): string {
  return `${agendaOccurrenceKey(entry.item)}|${entry.date}|${entry.tail ? 'tail' : 'day'}`
}

/** 「日期在左」里安排下面那一行时间，和卡片里的意思一样：14:00–15:30、到第二天、昨天到今天、全天、截止。 */
export function agendaSideTimeText(
  item: CalendarItem,
  options: { late?: boolean; tail?: boolean } = {},
): string {
  const start = item.startTime ?? ''
  const end = item.endTime ?? ''
  if (options.late) {
    const parts = parseDateParts(item.date)
    const date = parts ? `${parts.month}月${parts.day}日` : item.date
    return `${date} ${item.allDay ? '23:59' : (item.startTime ?? '23:59')}`
  }
  if (options.tail) return `昨天 ${start} 到今天 ${end}`
  if (item.allDay) return '全天'
  if (item.kind === 'deadline') return start
  if (end !== '' && end < start) return `${start} 到第二天 ${end}`
  if (end !== '') return `${start}–${end}`
  return start
}

/** 「日期在左」换月时中间那一行：今年的只写月份，不是今年的写年份。 */
export function agendaMonthHeading(date: string, today: string): string {
  const parts = parseDateParts(date)
  const todayParts = parseDateParts(today)
  if (!parts) return date
  const year = todayParts && parts.year !== todayParts.year ? `${parts.year}年` : ''
  return `${year}${parts.month}月`
}

/** 「日期在左」：哪些日子是换月后的第一天（第一个列出来的日子不写月份行）。 */
export function agendaMonthStartDates(dates: readonly string[]): string[] {
  const starts: string[] = []
  for (let index = 1; index < dates.length; index += 1) {
    const current = parseDateParts(dates[index] ?? '')
    const previous = parseDateParts(dates[index - 1] ?? '')
    if (
      current &&
      previous &&
      (current.year !== previous.year || current.month !== previous.month)
    ) {
      starts.push(dates[index]!)
    }
  }
  return starts
}

/**
 * 「日期在左」换月那一行用的 Set：内容没变时给回上一次的同一个，
 * 勾一条时列表分块不会因为新 Set 全部重算。
 */
export function agreeMonthStarts(
  previous: Set<string> | null,
  dates: readonly string[],
): Set<string> {
  const starts = agendaMonthStartDates(dates)
  if (
    previous !== null &&
    previous.size === starts.length &&
    starts.every((date) => previous.has(date))
  ) {
    return previous
  }
  return new Set(starts)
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
): string[] {
  const future: string[] = []
  for (let index = 1; index <= days; index += 1) {
    const date = addDays(today, index)
    if ((itemsByDate.get(date)?.length ?? 0) > 0) future.push(date)
  }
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
  return agendaRangeForDays(today, days)
}

/** 下一条昨天跨半夜的安排结束的时刻（UTC 毫秒），没有就返回 null。 */
export function nextTailEnd(
  yesterdayItems: readonly CalendarItem[],
  today: string,
  nowMs: number,
  timeZone: string = DEFAULT_TIME_ZONE,
): number | null {
  if (!parseDateParts(today)) return null
  let next: number | null = null
  for (const item of yesterdayItems) {
    if (!isCrossMidnight(item) || item.endTime === null) continue
    const time = parseTimeParts(item.endTime)
    if (!time) continue
    const endMs = zonedDateTimeToInstant(today, item.endTime, timeZone)
    if (endMs <= nowMs) continue
    if (next === null || endMs < next) next = endMs
  }
  return next
}

function dayNumberUtc(date: string): number {
  const parts = parseDateParts(date)
  if (!parts) return Number.NaN
  return Math.round(
    Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000,
  )
}

/** 今天页那个还没到期的截止左边写什么：明天、或者 N 天后。 */
export function upcomingDailyTimeLabel(date: string, today: string): string {
  const days = dayNumberUtc(date) - dayNumberUtc(today)
  if (!Number.isFinite(days)) return ''
  if (days === 1) return '明天'
  if (days > 1) return `${days} 天后`
  return '今天'
}

/**
 * 今天页排在今天后面的、开了「每天提醒，直到截止」的截止：
 * - 从开始提醒那天起（schedule.startDate <= today）才出现；
 * - 截止当天不在这里（和平常的截止一样放在今天）；
 * - 重复的只取今天起最近的那一次，勾了就停、不跳到下一次；
 * - 今天到期的不会和今天那一块重复；
 * - 勾过的先留在原处（keptKeys），离开或点刷新就不再传 keptKeys，自然收走。
 */
export function upcomingDailyDeadlines(params: {
  items: readonly CalendarItem[]
  today: string
  now: number
  timeZone: string
  keptKeys?: ReadonlySet<string>
}): CalendarItem[] {
  const { items, today, now, timeZone, keptKeys } = params
  const groups = new Map<string, CalendarItem[]>()
  for (const item of items) {
    if (item.kind !== 'deadline') continue
    if (!isValidDailyReminderValue(item.remindMinutes)) continue
    if (item.date < today) continue
    const bucket = groups.get(item.eventId)
    if (bucket) bucket.push(item)
    else groups.set(item.eventId, [item])
  }
  const result: CalendarItem[] = []
  for (const list of groups.values()) {
    // 先不用「勾过就返回 null」的过滤，拿到最近那一次；勾了但还没离开页面时还要留在原处划掉，
    // 而勾了之后也不跳到下一次（等到它的日子过了，下一次才会成为最近那一次）。
    const picked = pickDailyReminderOccurrence(
      list.map((item) => ({
        item,
        kind: item.kind,
        eventId: item.eventId,
        originalDate: item.originalDate,
        date: item.date,
        startTime: item.startTime,
        remindMinutes: item.remindMinutes ?? null,
        completed: false,
      })),
      today,
    )
    if (!picked) continue
    const item = picked.item
    if (item.date <= today) continue
    const schedule = dailyReminderSchedule({
      deadlineDate: item.date,
      deadlineTime: item.startTime,
      value: item.remindMinutes,
      now,
      timeZone,
    })
    if (!schedule.startDate || schedule.startDate > today) continue
    if (item.completed && !(keptKeys?.has(agendaOccurrenceKey(item)) ?? false)) {
      continue
    }
    result.push(item)
  }
  return result.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1
    const aTime = a.startTime ?? ''
    const bTime = b.startTime ?? ''
    if (aTime !== bTime) return aTime < bTime ? -1 : 1
    if (a.title !== b.title) return a.title < b.title ? -1 : 1
    if (a.eventId !== b.eventId) return a.eventId < b.eventId ? -1 : 1
    return 0
  })
}
