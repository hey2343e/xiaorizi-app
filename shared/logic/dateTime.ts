/**
 * 「小日子」日期、时间选择用的纯函数。
 *
 * 规则：
 * - 日期一律是 YYYY-MM-DD 字符串，按调用方传入的时区理解；
 * - 时间一律是 HH:mm 字符串；
 * - 「今天」「当前整点」必须由外部传入当前时刻（毫秒时间戳或 Date），
 *   时区换算统一复用 timezone.ts，不在这里另写一份；
 * - 日期加减只使用 UTC 日历计算，不受夏令时影响。
 */
import {
  DEFAULT_TIME_ZONE,
  deviceTimeZone,
  zonedDateTimeToInstant,
  zonedLocalDateTime,
} from './timezone.ts'

export const DEFAULT_COMMON_TIMES = ['08:00', '12:00', '18:00', '23:59'] as const
export const MAX_CUSTOM_TIMES = 8
export const MAX_CUSTOM_DATES = 8
export const CALENDAR_CELL_COUNT = 42

export const CUSTOM_DATE_UNITS = ['day', 'week', 'month'] as const
export type CustomDateUnit = (typeof CUSTOM_DATE_UNITS)[number]

export interface CustomDate {
  n: number
  unit: CustomDateUnit
}

const TOMORROW_CUSTOM_DATE: CustomDate = { n: 1, unit: 'day' }
const CUSTOM_DATE_UNIT_TEXT: Record<CustomDateUnit, string> = {
  day: '天',
  week: '周',
  month: '个月',
}
const CUSTOM_DATE_UNIT_SUFFIX: Record<CustomDateUnit, string> = {
  day: '天后',
  week: '周后',
  month: '个月后',
}

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const

export interface DateParts {
  year: number
  month: number
  day: number
}

export interface TimeParts {
  hour: number
  minute: number
}

export interface LocalClock extends TimeParts {
  date: string
  time: string
}

export interface CalendarCell {
  date: string
  day: number
  weekend: boolean
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30
  return 31
}

export function isValidDateString(value: string): boolean {
  return parseDateParts(value) !== null
}

export function parseDateParts(value: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12) return null
  if (day < 1 || day > daysInMonth(year, month)) return null
  return { year, month, day }
}

function requireDateParts(value: string): DateParts {
  const parts = parseDateParts(value)
  if (!parts) throw new RangeError(`Invalid date string: ${value}`)
  return parts
}

export function formatDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`
}

/** 用 UTC 日历做日期加减，任何时区和夏令时都不影响结果。 */
export function addDays(date: string, delta: number): string {
  const { year, month, day } = requireDateParts(date)
  const utc = new Date(Date.UTC(year, month - 1, day + delta))
  return formatDate(
    utc.getUTCFullYear(),
    utc.getUTCMonth() + 1,
    utc.getUTCDate(),
  )
}

/** 加月份时如果目标月没有这一天，落到目标月最后一天（如 1 月 31 日 → 2 月 28/29 日）。 */
export function addMonths(date: string, delta: number): string {
  const { year, month, day } = requireDateParts(date)
  const totalMonths = year * 12 + (month - 1) + delta
  const targetYear = Math.floor(totalMonths / 12)
  const targetMonth = ((totalMonths % 12) + 12) % 12 + 1
  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth))
  return formatDate(targetYear, targetMonth, targetDay)
}

/** 周一为 0，周日为 6。 */
export function weekdayIndexMonday(date: string): number {
  const { year, month, day } = requireDateParts(date)
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7
}

/**
 * 月历格子：周一开头，固定 6 行 42 格；不属于本月的格子为 null。
 */
export function monthCalendar(
  year: number,
  month: number,
): Array<CalendarCell | null> {
  const leading = weekdayIndexMonday(formatDate(year, month, 1))
  const totalDays = daysInMonth(year, month)
  const cells: Array<CalendarCell | null> = []
  for (let index = 0; index < CALENDAR_CELL_COUNT; index += 1) {
    const day = index - leading + 1
    if (day < 1 || day > totalDays) {
      cells.push(null)
      continue
    }
    cells.push({
      date: formatDate(year, month, day),
      day,
      weekend: index % 7 >= 5,
    })
  }
  return cells
}

/** 例：「12月24日 周四」；不是今年时前面加年份。 */
export function formatDateLabel(date: string, today: string): string {
  const parts = requireDateParts(date)
  const todayParts = parseDateParts(today)
  const prefix =
    todayParts && todayParts.year === parts.year ? '' : `${parts.year}年`
  const weekday = WEEKDAY_LABELS[weekdayIndexMonday(date)]
  return `${prefix}${parts.month}月${parts.day}日 周${weekday}`
}

/** 当前设备（手机）的时区；拿不到或不认识时按默认时区。 */
export function currentTimeZone(): string {
  return deviceTimeZone() ?? DEFAULT_TIME_ZONE
}

/** 解析当前时刻在指定时区的当地日期、钟点。 */
export function localClock(
  instant: number | Date,
  timeZone: string,
): LocalClock {
  const timestamp = instant instanceof Date ? instant.getTime() : instant
  const clock = zonedLocalDateTime(timestamp, timeZone)
  return {
    date: clock.date,
    time: clock.time,
    hour: clock.hour,
    minute: clock.minute,
  }
}

/** 指定时区的今天（YYYY-MM-DD）。 */
export function localToday(
  instant: number | Date,
  timeZone: string,
): string {
  return localClock(instant, timeZone).date
}

/** 今天页副标题：按指定时区写成「12月24日 周四」。 */
export function formatTodayLabel(
  instant: number | Date,
  timeZone: string = currentTimeZone(),
): string {
  const today = localToday(instant, timeZone)
  return formatDateLabel(today, today)
}

/** 指定时区当前整点（HH:00），用于空的时间输入框打开时的初始值。 */
export function currentHourTime(
  instant: number | Date,
  timeZone: string,
): string {
  return `${pad2(localClock(instant, timeZone).hour)}:00`
}

/** 指定时区「下一个零点」的时刻；夏令时当天可能是 23 或 25 小时。 */
export function nextLocalMidnight(
  instant: number | Date,
  timeZone: string,
): number {
  const timestamp = instant instanceof Date ? instant.getTime() : instant
  const today = localToday(timestamp, timeZone)
  return zonedDateTimeToInstant(addDays(today, 1), '00:00', timeZone)
}

/**
 * 兼容不能改的调用方（展示页、通用输入组件）：按设备当前时区取今天。
 * 服务器和定时任务请直接用 localToday / timezone.ts 并显式传时区。
 */
export function todayShanghai(instant: number | Date): string {
  return localToday(instant, currentTimeZone())
}

/** 兼容不能改的时间输入组件：按设备当前时区取整点。 */
export function currentHourTimeShanghai(instant: number | Date): string {
  return currentHourTime(instant, currentTimeZone())
}

export function isValidTimeString(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

export function parseTimeParts(value: string): TimeParts | null {
  if (!isValidTimeString(value)) return null
  return {
    hour: Number(value.slice(0, 2)),
    minute: Number(value.slice(3, 5)),
  }
}

export function formatTime(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`
}

function normalizeTimes(times: readonly string[]): string[] {
  return [...new Set(times.filter(isValidTimeString))].sort()
}

/**
 * 合并默认常用时间和自定义常用时间，按时间先后排列、去重。
 * 自定义时间最多 8 个的限制在 addCustomTime/canAddCustomTime 里处理。
 */
export function mergeCommonTimes(
  customTimes: readonly string[],
  defaultTimes: readonly string[] = DEFAULT_COMMON_TIMES,
): string[] {
  return normalizeTimes([...defaultTimes, ...customTimes])
}

export function normalizeCustomTimes(
  customTimes: readonly string[],
): string[] {
  return normalizeTimes(customTimes).slice(0, MAX_CUSTOM_TIMES)
}

export function canAddCustomTime(
  customTimes: readonly string[],
  time: string,
  reservedTimes: readonly string[] = DEFAULT_COMMON_TIMES,
): boolean {
  if (!isValidTimeString(time)) return false
  const normalized = normalizeCustomTimes(customTimes)
  if (normalized.length >= MAX_CUSTOM_TIMES) return false
  if (normalized.includes(time)) return false
  return !reservedTimes.includes(time)
}

export function addCustomTime(
  customTimes: readonly string[],
  time: string,
  reservedTimes: readonly string[] = DEFAULT_COMMON_TIMES,
): string[] {
  if (!canAddCustomTime(customTimes, time, reservedTimes)) {
    return normalizeCustomTimes(customTimes)
  }
  return normalizeCustomTimes([...customTimes, time])
}

export function removeCustomTime(
  customTimes: readonly string[],
  time: string,
): string[] {
  return normalizeCustomTimes(
    customTimes.filter((item) => item !== time),
  )
}

export function isValidCustomDate(rule: CustomDate): boolean {
  return (
    rule !== null &&
    typeof rule === 'object' &&
    Number.isInteger(rule.n) &&
    rule.n >= 1 &&
    rule.n <= 30 &&
    (CUSTOM_DATE_UNITS as readonly string[]).includes(rule.unit)
  )
}

export function customDateUnitSuffix(unit: CustomDateUnit): string {
  return CUSTOM_DATE_UNIT_SUFFIX[unit]
}

/** 例：「3 天后」「1 周后」「2 个月后」。 */
export function customDateLabel(rule: CustomDate): string {
  return `${rule.n} ${CUSTOM_DATE_UNIT_TEXT[rule.unit]}后`
}

/** 从今天往后数；「个月后」遇到目标月没有这一天时落到最后一天。 */
export function customDateToDate(rule: CustomDate, today: string): string {
  if (!isValidCustomDate(rule)) {
    throw new RangeError(`Invalid custom date: ${JSON.stringify(rule)}`)
  }
  if (rule.unit === 'day') return addDays(today, rule.n)
  if (rule.unit === 'week') return addDays(today, rule.n * 7)
  return addMonths(today, rule.n)
}

function customDateDaySpan(rule: CustomDate): number | null {
  if (rule.unit === 'day') return rule.n
  if (rule.unit === 'week') return rule.n * 7
  return null
}

/**
 * 只有「始终是同一天」才算重复：1 天后 = 明天、7 天后 = 1 周后、14 天后 = 2 周后。
 * 「1 个月后」和「30 天后」只是可能碰巧同一天，换一天就不同，不算重复。
 */
export function areCustomDatesAlwaysEqual(
  first: CustomDate,
  second: CustomDate,
): boolean {
  if (!isValidCustomDate(first) || !isValidCustomDate(second)) return false
  if (first.unit === 'month' || second.unit === 'month') {
    return (
      first.unit === 'month' &&
      second.unit === 'month' &&
      first.n === second.n
    )
  }
  return customDateDaySpan(first) === customDateDaySpan(second)
}

/** 已经有这个日期：和明天或已存的自定义日期始终是同一天。 */
export function hasCustomDate(
  customDates: readonly CustomDate[],
  rule: CustomDate,
): boolean {
  if (!isValidCustomDate(rule)) return false
  if (areCustomDatesAlwaysEqual(rule, TOMORROW_CUSTOM_DATE)) return true
  return customDates.some(
    (item) =>
      isValidCustomDate(item) && areCustomDatesAlwaysEqual(item, rule),
  )
}

/** 按算出来的日期从近到远排，同一天时保持原来的先后顺序。 */
export function sortCustomDates(
  customDates: readonly CustomDate[],
  today: string,
): CustomDate[] {
  return customDates
    .map((rule, index) => ({
      rule,
      index,
      date: customDateToDate(rule, today),
    }))
    .sort((first, second) =>
      first.date === second.date
        ? first.index - second.index
        : first.date < second.date
          ? -1
          : 1,
    )
    .map((item) => item.rule)
}

/** 过滤非法值、按「始终同一天」去重、按日期排序，最多 8 个。 */
export function normalizeCustomDates(
  customDates: readonly CustomDate[],
  today: string,
): CustomDate[] {
  const unique: CustomDate[] = []
  for (const rule of customDates) {
    if (!isValidCustomDate(rule)) continue
    if (areCustomDatesAlwaysEqual(rule, TOMORROW_CUSTOM_DATE)) continue
    if (unique.some((item) => areCustomDatesAlwaysEqual(item, rule))) continue
    unique.push(rule)
  }
  return sortCustomDates(unique, today).slice(0, MAX_CUSTOM_DATES)
}

export function canAddCustomDate(
  customDates: readonly CustomDate[],
  rule: CustomDate,
  today: string,
): boolean {
  if (!isValidCustomDate(rule)) return false
  const normalized = normalizeCustomDates(customDates, today)
  if (normalized.length >= MAX_CUSTOM_DATES) return false
  return !hasCustomDate(normalized, rule)
}

export function addCustomDate(
  customDates: readonly CustomDate[],
  rule: CustomDate,
  today: string,
): CustomDate[] {
  const normalized = normalizeCustomDates(customDates, today)
  if (!canAddCustomDate(normalized, rule, today)) return normalized
  return normalizeCustomDates([...normalized, rule], today)
}

export function removeCustomDate(
  customDates: readonly CustomDate[],
  rule: CustomDate,
): CustomDate[] {
  const result: CustomDate[] = []
  for (const item of customDates) {
    if (!isValidCustomDate(item)) continue
    if (areCustomDatesAlwaysEqual(item, rule)) continue
    if (result.some((kept) => areCustomDatesAlwaysEqual(kept, item))) continue
    result.push(item)
  }
  return result
}
