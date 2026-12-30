/**
 * 需要农历的文字（纯函数）：格内小字、aria-label、一天的小字、列表日期小字。
 * 不用农历的星期、截止、钟点在 calendarPlainText.ts；这里重新导出以保持原来的引用不变。
 * 超出 lunar.ts 支持范围（1900-01-31 之前、2100-12-31 之后）时不给农历小字，不报错。
 */

import {
  addDays,
  parseDateParts,
  weekdayIndexMonday,
} from '../../../shared/logic/dateTime'
import { getHoliday, isMakeupWorkday } from '../../../shared/logic/holidays'
import { holidayDayLabel, weekdayLabel } from './calendarPlainText'
import {
  getCalendarCellNote,
  getFestivals,
  getIsoWeek,
  getLunarDay,
  getSolarTerm,
} from '../../../shared/logic/lunar'
import type { CalendarCellNote } from '../../../shared/logic/lunar'
import type { CalendarItem } from './types'
import type { CategoryDto } from './calendarApi'
import { calendarPerf } from './calendarPerf'

export {
  WEEKDAY_LABELS,
  formatItemTime,
  holidayDayLabel,
  isNextDayItem,
  isOverdueDeadline,
  nextDeadlineUpdate,
  weekdayLabel,
} from './calendarPlainText'
export type { DeadlineClock, ItemTimeLines } from './calendarPlainText'

function isRangeError(error: unknown): boolean {
  return error instanceof RangeError
}

/** 格子小字只跟日期有关，算过的直接存下来，月历来回翻不重复算农历和节气。 */
const cellNoteCache = new Map<string, CalendarCellNote>()

/** 格子里的小字；超出农历支持范围的日期返回空文字。 */
export function safeCellNote(date: string): CalendarCellNote {
  const cached = cellNoteCache.get(date)
  if (cached) return cached
  calendarPerf.note()
  let note: CalendarCellNote
  try {
    note = getCalendarCellNote(date)
  } catch (error) {
    if (!isRangeError(error)) throw error
    note = { text: '', kind: 'lunar' }
  }
  cellNoteCache.set(date, note)
  return note
}

const isoWeekCache = new Map<string, number>()

/** 这一行是第几周（ISO 8601，周一开始）；超出 lunar.ts 范围时按同样规则自己算。 */
export function safeIsoWeekNumber(date: string): number {
  const cached = isoWeekCache.get(date)
  if (cached !== undefined) return cached
  let week: number
  try {
    week = getIsoWeek(date).week
  } catch (error) {
    if (!isRangeError(error)) throw error
    const parts = parseDateParts(date)
    if (!parts) {
      week = 0
    } else {
      const utc = Date.UTC(parts.year, parts.month - 1, parts.day)
      const weekday = new Date(utc).getUTCDay()
      const mondayOffset = (weekday + 6) % 7
      const thursdayUtc = utc + (3 - mondayOffset) * 86_400_000
      const year = new Date(thursdayUtc).getUTCFullYear()
      week =
        Math.floor(
          (thursdayUtc - Date.UTC(year, 0, 1)) / 86_400_000 / 7,
        ) + 1
    }
  }
  isoWeekCache.set(date, week)
  return week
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



/** 周视图标题：这周星期四所在的月份，例如 12月。 */
export function buildWeekViewTitle(date: string): string {
  const thursday = addDays(date, -weekdayIndexMonday(date) + 3)
  const parts = parseDateParts(thursday)
  return parts ? `${parts.month}月` : date
}

/**
 * 周视图标题下面的小字：周一开头那一周的日期范围。
 * 同月写「12月21日 – 27日」；跨月写「11月30日 – 12月6日」；
 * 跨年两边都写年份，例如「2026年12月28日 – 2027年1月3日」。
 */
export function buildWeekViewSubtitle(date: string, today: string): string {
  const monday = addDays(date, -weekdayIndexMonday(date))
  const sunday = addDays(monday, 6)
  const first = parseDateParts(monday)
  const last = parseDateParts(sunday)
  if (!first || !last) return ''
  const todayParts = parseDateParts(today)
  const crossYear = first.year !== last.year
  const showStartYear =
    crossYear || (todayParts !== null && first.year !== todayParts.year)
  return [
    `${showStartYear ? `${first.year}年` : ''}${first.month}月${first.day}日`,
    '–',
    `${crossYear ? `${last.year}年` : ''}${
      first.month !== last.month ? `${last.month}月` : ''
    }${last.day}日`,
  ].join(' ')
}

/** 日视图标题：12月24日 */
export function buildDayViewTitle(date: string): string {
  const parts = parseDateParts(date)
  return parts ? `${parts.month}月${parts.day}日` : date
}

/**
 * 日视图标题下面的小字：周几，后面只加一样最要紧的，
 * 按放假、调休上班、节日或节气的顺序取；不是今年时前面加年份。
 */
export function buildDayViewSubtitle(date: string, today: string): string {
  const parts = parseDateParts(date)
  const todayParts = parseDateParts(today)
  const holiday = getHoliday(date)
  const note = safeCellNote(date)
  const extra = holiday
    ? `${holiday.name}放假${holiday.total === 1 ? '' : ` 第 ${holiday.day} 天`}`
    : isMakeupWorkday(date)
      ? '调休上班'
      : note.kind !== 'lunar'
        ? note.text
        : ''
  return [
    parts && todayParts && parts.year !== todayParts.year
      ? `${parts.year}年`
      : '',
    weekdayLabel(date),
    extra,
  ]
    .filter((part) => part !== '')
    .join(' · ')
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


/** 一条安排的分类名：按 categoryId 找，找不到或没选就用默认分类（「其他」）。 */
export function categoryNameFor(
  categories: readonly Pick<CategoryDto, 'id' | 'name' | 'isDefault'>[],
  categoryId: string | null | undefined,
): string {
  const found =
    (categoryId !== null && categoryId !== undefined
      ? categories.find((category) => category.id === categoryId)
      : undefined) ??
    categories.find((category) => category.isDefault) ??
    categories[0]
  return found?.name ?? ''
}

/** 色块第三行最多写多少个字，再多就截断（换行先变成空格）。 */
export const BLOCK_DETAIL_MAX = 30

/**
 * 色块第三行「分类 · 备注」：没备注时只写分类，备注里的换行变成空格，
 * 太长截断。分类名是空的时候只写备注。
 */
export function buildBlockDetail(categoryName: string, note: string): string {
  const flat = note.replace(/\r\n|\r|\n/g, ' ').trim()
  const clipped =
    flat.length > BLOCK_DETAIL_MAX
      ? `${flat.slice(0, BLOCK_DETAIL_MAX)}…`
      : flat
  return [categoryName, clipped].filter((part) => part !== '').join(' · ')
}
