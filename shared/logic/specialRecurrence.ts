/**
 * 「小日子」补充重复规则的纯函数：农历每月、农历每年、法定工作日。
 *
 * 约定和 recurrence.ts 一样：
 * - 日期一律是 YYYY-MM-DD 字符串，只看日历，不受设备时区影响；
 * - 不读当前时间、不碰数据库；
 * - 规则对象和 docs/04 的 rule_type / rule_params 一致：
 *   lunar_monthly: { type, lunarDay }
 *   lunar_yearly:  { type, lunarMonth, lunarDay, leap }
 *   workday_cn:    { type }
 *   三种规则都可以带 until（到哪天，含当天）或 count（共几次），不能两个都有；
 * - 只计算 1900-01-31 至 2100-12-31 内的发生日期；范围外不报错，当作没有；
 * - 农历规则首次日期一定算第一次，且首次日期必须是这条规则会发生的日子；
 *   法定工作日新建时首次日期必须是工作日，但读存下来的规则不因放假数据更新而否定首次日期：
 *   如果首次日期现在放假，就当那天不发生，从后面第一个工作日算第一次。
 */

import { LunarYear } from 'lunar-javascript'
import holidaysJson from '../data/holidays-cn.json'
import {
  addDays,
  formatDate,
  formatDateLabel,
  isValidDateString,
  parseDateParts,
  weekdayIndexMonday,
} from './dateTime.ts'

const SUPPORTED_START = '1900-01-31'
const SUPPORTED_END = '2100-12-31'
const DAY_MS = 86_400_000
/** 1970-01-01 的儒略日整数序号，和 lunar.ts 对齐到同一个整数日序。 */
const JULIAN_EPOCH = 2_440_588

const MONTH_TEXT = [
  '',
  '正月',
  '二月',
  '三月',
  '四月',
  '五月',
  '六月',
  '七月',
  '八月',
  '九月',
  '十月',
  '冬月',
  '腊月',
] as const

const DAY_TEXT = [
  '',
  '初一',
  '初二',
  '初三',
  '初四',
  '初五',
  '初六',
  '初七',
  '初八',
  '初九',
  '初十',
  '十一',
  '十二',
  '十三',
  '十四',
  '十五',
  '十六',
  '十七',
  '十八',
  '十九',
  '二十',
  '廿一',
  '廿二',
  '廿三',
  '廿四',
  '廿五',
  '廿六',
  '廿七',
  '廿八',
  '廿九',
  '三十',
] as const

export type SpecialRuleType = 'lunar_monthly' | 'lunar_yearly' | 'workday_cn'

export type SpecialRecurrenceRule =
  | { type: 'lunar_monthly'; lunarDay: number; until?: string; count?: number }
  | {
      type: 'lunar_yearly'
      lunarMonth: number
      lunarDay: number
      leap: boolean
      until?: string
      count?: number
    }
  | { type: 'workday_cn'; until?: string; count?: number }

/** 生成、描述规则时用的选项：农历的月、日、闰月可以不写，由首次日期补上。 */
export type SpecialRecurrenceOption =
  | { type: 'lunar_monthly'; lunarDay?: number; until?: string; count?: number }
  | {
      type: 'lunar_yearly'
      lunarMonth?: number
      lunarDay?: number
      leap?: boolean
      until?: string
      count?: number
    }
  | { type: 'workday_cn'; until?: string; count?: number }

type SpecialRuleBase =
  | { type: 'lunar_monthly'; lunarDay: number }
  | {
      type: 'lunar_yearly'
      lunarMonth: number
      lunarDay: number
      leap: boolean
    }
  | { type: 'workday_cn' }

export interface SpecialSplitSegment {
  firstDate: string
  rule: SpecialRecurrenceRule
}

export interface SpecialSplitResult {
  /** 从第一次就拆时为 null。 */
  before: SpecialSplitSegment | null
  after: SpecialSplitSegment
}

export interface SpecialDescribeOptions {
  long?: boolean
  /** 用来判断是否要写年份；不传时用首次日期。 */
  today?: string
}

export interface SpecialHolidayRange {
  name?: string
  from: string
  to: string
}

export interface SpecialHolidayYear {
  off: readonly SpecialHolidayRange[]
  work: readonly string[]
}

/** 和 shared/data/holidays-cn.json 同样的结构；测试可以传自己的数据。 */
export type SpecialHolidayData = Readonly<
  Record<string, SpecialHolidayYear | undefined>
>

const DEFAULT_HOLIDAYS = holidaysJson as unknown as SpecialHolidayData

// ---------- 日期小工具 ----------

function requireDateParts(date: string): {
  year: number
  month: number
  day: number
} {
  const parts = parseDateParts(date)
  if (!parts) {
    throw new RangeError(
      `日期不合法：${String(date)}，应为 YYYY-MM-DD 格式的真实日期`,
    )
  }
  return parts
}

function isSupportedDate(date: string): boolean {
  return date >= SUPPORTED_START && date <= SUPPORTED_END
}

function dateToDayNumber(date: string): number {
  const parts = requireDateParts(date)
  return Date.UTC(parts.year, parts.month - 1, parts.day) / DAY_MS
}

function dayNumberToDate(dayNumber: number): string {
  const date = new Date(dayNumber * DAY_MS)
  return formatDate(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
  )
}

function dateToJulian(date: string): number {
  return dateToDayNumber(date) + JULIAN_EPOCH
}

function julianToDate(julianDay: number): string {
  return dayNumberToDate(julianDay - JULIAN_EPOCH)
}

// ---------- 农历年份表（自己缓存，不动 lunar.ts 的缓存上限） ----------

interface LunarMonthInfo {
  /** 农历月份 1–12；闰月为负数，和 lunar-javascript 的写法一样。 */
  month: number
  dayCount: number
  firstJulianDay: number
}

interface LunarYearInfo {
  /** 这个农历年自己的 12 或 13 个月，从正月开始，含闰月。 */
  months: readonly LunarMonthInfo[]
  /** 库给整张表（前后会多带上相邻年份的月份），用来按公历日期反查。 */
  rawMonths: readonly LunarMonthInfo[]
}

const lunarYearCache = new Map<number, LunarYearInfo>()

function buildLunarYearInfo(year: number): LunarYearInfo {
  const rawMonths: LunarMonthInfo[] = LunarYear.fromYear(year)
    .getMonths()
    .map((item) => ({
      month: item.getMonth(),
      dayCount: item.getDayCount(),
      firstJulianDay: item.getFirstJulianDay(),
    }))

  // 库里这张表从上一个农历年的冬月开始，到下一年的正月前后结束；
  // 找到这一年的正月，取到下一个正月前为止，就是这个农历年的月份。
  const startIndex = rawMonths.findIndex((item) => item.month === 1)
  if (startIndex < 0) {
    throw new RangeError(`无法计算农历月份表：${String(year)} 年`)
  }
  const months: LunarMonthInfo[] = []
  for (let index = startIndex; index < rawMonths.length; index += 1) {
    const item = rawMonths[index]
    if (index > startIndex && item.month === 1) break
    months.push(item)
  }
  return { months, rawMonths }
}

function getLunarYearInfo(year: number): LunarYearInfo {
  const cached = lunarYearCache.get(year)
  if (cached) return cached
  const info = buildLunarYearInfo(year)
  lunarYearCache.set(year, info)
  return info
}

interface LunarDatePosition {
  lunarYear: number
  /** 在当年农历月份表里的下标（从 0 起，含闰月）。 */
  monthIndex: number
  /** 带符号的月份：闰月是负数，和月份表里的 month 一致。 */
  signedMonth: number
  month: number
  day: number
  isLeapMonth: boolean
  dayCount: number
}

function findPositionInLunarYear(
  lunarYear: number,
  julianDay: number,
): Omit<LunarDatePosition, 'lunarYear'> | null {
  const info = getLunarYearInfo(lunarYear)
  for (let index = 0; index < info.months.length; index += 1) {
    const month = info.months[index]
    if (
      julianDay >= month.firstJulianDay &&
      julianDay < month.firstJulianDay + month.dayCount
    ) {
      const isLeapMonth = month.month < 0
      return {
        monthIndex: index,
        signedMonth: month.month,
        month: Math.abs(month.month),
        day: julianDay - month.firstJulianDay + 1,
        isLeapMonth,
        dayCount: month.dayCount,
      }
    }
  }
  return null
}

function locateLunarDate(date: string): LunarDatePosition {
  const parts = requireDateParts(date)
  const julianDay = dateToJulian(date)
  const sameYear = findPositionInLunarYear(parts.year, julianDay)
  if (sameYear) return { lunarYear: parts.year, ...sameYear }
  const previousYear = findPositionInLunarYear(parts.year - 1, julianDay)
  if (previousYear) return { lunarYear: parts.year - 1, ...previousYear }
  throw new RangeError(`无法计算农历日期：${date}`)
}

function formatLunarPosition(position: LunarDatePosition): string {
  const monthText = `${position.isLeapMonth ? '闰' : ''}${MONTH_TEXT[position.month]}`
  return `农历${monthText}${DAY_TEXT[position.day]}`
}

function monthOccurrenceDate(
  month: LunarMonthInfo,
  lunarDay: number,
): string {
  const effectiveDay = Math.min(lunarDay, month.dayCount)
  return julianToDate(month.firstJulianDay + effectiveDay - 1)
}

function selectYearlyMonth(
  info: LunarYearInfo,
  lunarMonth: number,
  leap: boolean,
): LunarMonthInfo | null {
  if (leap) {
    const leapMonth = info.months.find((item) => item.month === -lunarMonth)
    if (leapMonth) return leapMonth
  }
  return info.months.find((item) => item.month === lunarMonth) ?? null
}

function matchesLunarMonthly(
  position: LunarDatePosition,
  rule: { lunarDay: number },
): boolean {
  return position.day === Math.min(rule.lunarDay, position.dayCount)
}

function matchesLunarYearly(
  position: LunarDatePosition,
  rule: { lunarMonth: number; lunarDay: number; leap: boolean },
): boolean {
  if (position.month !== rule.lunarMonth) return false
  const info = getLunarYearInfo(position.lunarYear)
  const selected = selectYearlyMonth(info, rule.lunarMonth, rule.leap)
  if (!selected || selected.month !== position.signedMonth) return false
  return position.day === Math.min(rule.lunarDay, position.dayCount)
}

/** 从首次日期所在的农历月到目标农历月一共有多少个月（含首尾）。 */
function lunarMonthOrdinal(
  first: LunarDatePosition,
  currentYear: number,
  currentMonthIndex: number,
): number {
  if (currentYear === first.lunarYear) {
    return currentMonthIndex - first.monthIndex + 1
  }
  let total =
    getLunarYearInfo(first.lunarYear).months.length - first.monthIndex
  for (let year = first.lunarYear + 1; year < currentYear; year += 1) {
    total += getLunarYearInfo(year).months.length
  }
  return total + currentMonthIndex + 1
}

// ---------- 法定工作日的数据与计数 ----------

function isWorkday(date: string, holidays: SpecialHolidayData): boolean {
  const parts = requireDateParts(date)
  const data = holidays[String(parts.year)]
  if (data) {
    if (data.work.includes(date)) return true
    for (const range of data.off) {
      if (date >= range.from && date <= range.to) return false
    }
  }
  return weekdayIndexMonday(date) < 5
}

/** 周一至周五的天数（不看节假日），只按整周公式算，不逐天数。 */
function countWeekdaysBetween(start: string, end: string): number {
  if (start > end) return 0
  const startDay = dateToDayNumber(start)
  const endDay = dateToDayNumber(end)
  const totalDays = endDay - startDay + 1
  const fullWeeks = Math.floor(totalDays / 7)
  const remaining = totalDays % 7
  let count = fullWeeks * 5
  // 1970-01-01 是周四，按周一为 0 算是 3。
  const startWeekday = (((startDay + 3) % 7) + 7) % 7
  for (let offset = 0; offset < remaining; offset += 1) {
    if ((startWeekday + offset) % 7 < 5) count += 1
  }
  return count
}

/** 含首尾的法定工作日天数：先算周一到周五，再按有数据的年份扣放假、加调休。 */
function countWorkdaysBetween(
  start: string,
  end: string,
  holidays: SpecialHolidayData,
): number {
  if (start > end) return 0
  let count = countWeekdaysBetween(start, end)
  for (const data of Object.values(holidays)) {
    if (!data) continue
    for (const range of data.off) {
      if (range.from > range.to) continue
      const from = range.from > start ? range.from : start
      const to = range.to < end ? range.to : end
      if (from > to) continue
      count -= countWeekdaysBetween(from, to)
    }
    for (const date of data.work) {
      if (date < start || date > end) continue
      const weekday = weekdayIndexMonday(date)
      if (weekday >= 5) {
        // 周末本来不算，调休上班要加回来。
        count += 1
      } else if (data.off.some((range) => date >= range.from && date <= range.to)) {
        // 放假区间里的工作日被扣过一次，调休上班要加回来。
        count += 1
      }
    }
  }
  return count
}

/** 从 start 起（含当天）第 n 个法定工作日；超出支持范围返回 null。 */
function nthWorkdayOnOrAfter(
  start: string,
  n: number,
  holidays: SpecialHolidayData,
): string | null {
  if (n < 1) return null
  if (!isSupportedDate(start)) return null
  const total = countWorkdaysBetween(start, SUPPORTED_END, holidays)
  if (total < n) return null
  let low = dateToDayNumber(start)
  let high = dateToDayNumber(SUPPORTED_END)
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    const midDate = dayNumberToDate(mid)
    if (countWorkdaysBetween(start, midDate, holidays) >= n) {
      high = mid
    } else {
      low = mid + 1
    }
  }
  return dayNumberToDate(low)
}

// ---------- 规则校验与生成 ----------

function readRuleObject(input: unknown, message: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new RangeError(message)
  }
  return input as Record<string, unknown>
}

function validateRuleType(raw: Record<string, unknown>): SpecialRuleType {
  const type = raw.type
  if (type === undefined) throw new RangeError('重复规则缺少类型')
  if (
    type !== 'lunar_monthly' &&
    type !== 'lunar_yearly' &&
    type !== 'workday_cn'
  ) {
    throw new RangeError(`未知的重复类型：${String(type)}`)
  }
  return type
}

const ALLOWED_KEYS: Record<SpecialRuleType, readonly string[]> = {
  lunar_monthly: ['type', 'lunarDay', 'until', 'count'],
  lunar_yearly: ['type', 'lunarMonth', 'lunarDay', 'leap', 'until', 'count'],
  workday_cn: ['type', 'until', 'count'],
}

function rejectUnknownFields(
  raw: Record<string, unknown>,
  type: SpecialRuleType,
): void {
  const allowed = new Set(ALLOWED_KEYS[type])
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      throw new RangeError(`重复规则不支持的字段：${key}`)
    }
  }
}

function validateLunarDay(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > 30
  ) {
    throw new RangeError('农历日必须是 1 到 30 的整数')
  }
  return value
}

function validateLunarMonth(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > 12
  ) {
    throw new RangeError('农历月必须是 1 到 12 的整数')
  }
  return value
}

function validateLeap(value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new RangeError('leap 必须是 true 或 false')
  }
  return value
}

function parseEndFields(
  raw: Record<string, unknown>,
  firstDate: string,
): { until: string | null; count: number | null } {
  const hasUntil = raw.until !== undefined
  const hasCount = raw.count !== undefined
  if (hasUntil && hasCount) {
    throw new RangeError('不能同时设置结束日期和重复次数')
  }
  let until: string | null = null
  let count: number | null = null
  if (hasUntil) {
    if (typeof raw.until !== 'string') {
      throw new RangeError('结束日期必须是 YYYY-MM-DD 字符串')
    }
    if (!isValidDateString(raw.until)) {
      throw new RangeError(`结束日期不合法：${raw.until}`)
    }
    if (raw.until < firstDate) {
      throw new RangeError('结束日期不能早于首次日期')
    }
    until = raw.until
  }
  if (hasCount) {
    const value = raw.count
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > 999
    ) {
      throw new RangeError('重复次数必须是 1 到 999 的整数')
    }
    count = value
  }
  return { until, count }
}

function attachEnd(
  base: SpecialRuleBase,
  until: string | null,
  count: number | null,
): SpecialRecurrenceRule {
  const end: { until?: string; count?: number } = {}
  if (until !== null) end.until = until
  else if (count !== null) end.count = count
  if (base.type === 'lunar_monthly') {
    return { type: 'lunar_monthly', lunarDay: base.lunarDay, ...end }
  }
  if (base.type === 'lunar_yearly') {
    return {
      type: 'lunar_yearly',
      lunarMonth: base.lunarMonth,
      lunarDay: base.lunarDay,
      leap: base.leap,
      ...end,
    }
  }
  return { type: 'workday_cn', ...end }
}

function baseOfRule(rule: SpecialRecurrenceRule): SpecialRuleBase {
  if (rule.type === 'lunar_monthly') {
    return { type: 'lunar_monthly', lunarDay: rule.lunarDay }
  }
  if (rule.type === 'lunar_yearly') {
    return {
      type: 'lunar_yearly',
      lunarMonth: rule.lunarMonth,
      lunarDay: rule.lunarDay,
      leap: rule.leap,
    }
  }
  return { type: 'workday_cn' }
}

function throwMismatch(firstDate: string, position?: LunarDatePosition): never {
  if (position) {
    throw new RangeError(
      `规则和首次日期对不上：${firstDate} 是${formatLunarPosition(position)}，不是这条规则会发生的那一天`,
    )
  }
  throw new RangeError(
    `规则和首次日期对不上：${firstDate} 不是这条规则会发生的那一天`,
  )
}

function validateFirstDate(
  firstDate: string,
  rule: SpecialRecurrenceRule,
): void {
  if (rule.type === 'lunar_monthly') {
    const position = locateLunarDate(firstDate)
    if (!matchesLunarMonthly(position, rule)) {
      throwMismatch(firstDate, position)
    }
    return
  }
  if (rule.type === 'lunar_yearly') {
    const position = locateLunarDate(firstDate)
    if (!matchesLunarYearly(position, rule)) {
      throwMismatch(firstDate, position)
    }
    return
  }
  // 法定工作日读已存规则时不按当前放假数据校验首次日期：
  // 放假数据可能后来补上，让原本的首次日期变成了放假，那条规则仍然有效。
}

function parseRuleStrict(firstDate: string, input: unknown): SpecialRecurrenceRule {
  const raw = readRuleObject(input, '重复规则格式不正确')
  const type = validateRuleType(raw)
  rejectUnknownFields(raw, type)
  const end = parseEndFields(raw, firstDate)

  if (type === 'lunar_monthly') {
    if (raw.lunarDay === undefined) {
      throw new RangeError('农历每月规则缺少农历日（lunarDay）')
    }
    const lunarDay = validateLunarDay(raw.lunarDay)
    return attachEnd({ type: 'lunar_monthly', lunarDay }, end.until, end.count)
  }
  if (type === 'lunar_yearly') {
    if (raw.lunarMonth === undefined) {
      throw new RangeError('农历每年规则缺少农历月（lunarMonth）')
    }
    if (raw.lunarDay === undefined) {
      throw new RangeError('农历每年规则缺少农历日（lunarDay）')
    }
    if (raw.leap === undefined) {
      throw new RangeError('农历每年规则缺少是否闰月（leap）')
    }
    const lunarMonth = validateLunarMonth(raw.lunarMonth)
    const lunarDay = validateLunarDay(raw.lunarDay)
    const leap = validateLeap(raw.leap)
    return attachEnd(
      { type: 'lunar_yearly', lunarMonth, lunarDay, leap },
      end.until,
      end.count,
    )
  }
  return attachEnd({ type: 'workday_cn' }, end.until, end.count)
}

/**
 * 从选项生成规则。农历的月、日、闰月不写时取自首次日期。
 * 首次日期不是这条规则会发生的日子、或规则不合格时抛出中文 RangeError。
 */
export function buildSpecialRule(
  firstDate: string,
  option: SpecialRecurrenceOption,
  holidays: SpecialHolidayData = DEFAULT_HOLIDAYS,
): SpecialRecurrenceRule {
  requireDateParts(firstDate)
  const raw = readRuleObject(option, '重复选项格式不正确')
  const type = validateRuleType(raw)
  rejectUnknownFields(raw, type)
  const end = parseEndFields(raw, firstDate)

  if (type === 'lunar_monthly') {
    const position = locateLunarDate(firstDate)
    let lunarDay = position.day
    if (raw.lunarDay !== undefined) {
      lunarDay = validateLunarDay(raw.lunarDay)
      if (
        isSupportedDate(firstDate) &&
        !matchesLunarMonthly(position, { lunarDay })
      ) {
        throwMismatch(firstDate, position)
      }
    }
    return attachEnd({ type: 'lunar_monthly', lunarDay }, end.until, end.count)
  }
  if (type === 'lunar_yearly') {
    const position = locateLunarDate(firstDate)
    const lunarMonth =
      raw.lunarMonth === undefined
        ? position.month
        : validateLunarMonth(raw.lunarMonth)
    const lunarDay =
      raw.lunarDay === undefined
        ? position.day
        : validateLunarDay(raw.lunarDay)
    const leap =
      raw.leap === undefined ? position.isLeapMonth : validateLeap(raw.leap)
    const base: SpecialRuleBase = {
      type: 'lunar_yearly',
      lunarMonth,
      lunarDay,
      leap,
    }
    if (isSupportedDate(firstDate) && !matchesLunarYearly(position, base)) {
      throwMismatch(firstDate, position)
    }
    return attachEnd(base, end.until, end.count)
  }
  if (isSupportedDate(firstDate) && !isWorkday(firstDate, holidays)) {
    throw new RangeError(
      `规则和首次日期对不上：${firstDate} 不是法定工作日`,
    )
  }
  return attachEnd({ type: 'workday_cn' }, end.until, end.count)
}

/**
 * 把存起来的规则读回来并校验；农历规则的首次日期必须是规则会发生的那一天，
 * 法定工作日规则不因放假数据更新而否定首次日期。
 * 不合格时抛出带中文说明的 RangeError。
 */
export function parseSpecialRule(
  firstDate: string,
  rule: unknown,
  holidays: SpecialHolidayData = DEFAULT_HOLIDAYS,
): SpecialRecurrenceRule {
  // 第三个参数保留给调用方传当前放假数据；读规则时不再用它否定首次日期。
  void holidays
  requireDateParts(firstDate)
  const parsed = parseRuleStrict(firstDate, rule)
  // 支持范围外当作没有，不因为首次日期和规则对不上而报错。
  if (isSupportedDate(firstDate)) {
    validateFirstDate(firstDate, parsed)
  }
  return parsed
}

// ---------- 展开某段日子里的每一次 ----------

function expandLunarMonthly(
  firstDate: string,
  rule: Extract<SpecialRecurrenceRule, { type: 'lunar_monthly' }>,
  effectiveStart: string,
  effectiveEnd: string,
): string[] {
  const firstPosition = locateLunarDate(firstDate)
  const startPosition = locateLunarDate(effectiveStart)
  let year = startPosition.lunarYear
  let monthIndex = startPosition.monthIndex
  const results: string[] = []
  for (let guard = 0; guard < 20_000; guard += 1) {
    if (year > 2100) break
    const info = getLunarYearInfo(year)
    if (monthIndex >= info.months.length) {
      year += 1
      monthIndex = 0
      continue
    }
    const month = info.months[monthIndex]
    const date = monthOccurrenceDate(month, rule.lunarDay)
    if (date > effectiveEnd) break
    if (date >= effectiveStart && date >= firstDate) {
      if (rule.count !== undefined) {
        const ordinal = lunarMonthOrdinal(firstPosition, year, monthIndex)
        if (ordinal > rule.count) break
      }
      if (date <= SUPPORTED_END) results.push(date)
    }
    monthIndex += 1
    if (monthIndex >= info.months.length) {
      year += 1
      monthIndex = 0
    }
  }
  return results
}

function expandLunarYearly(
  firstDate: string,
  rule: Extract<SpecialRecurrenceRule, { type: 'lunar_yearly' }>,
  effectiveStart: string,
  effectiveEnd: string,
): string[] {
  const firstPosition = locateLunarDate(firstDate)
  const startPosition = locateLunarDate(effectiveStart)
  const results: string[] = []
  for (let year = startPosition.lunarYear; year <= 2100; year += 1) {
    const info = getLunarYearInfo(year)
    const month = selectYearlyMonth(info, rule.lunarMonth, rule.leap)
    if (!month) continue
    const date = monthOccurrenceDate(month, rule.lunarDay)
    if (date > effectiveEnd) break
    if (date < effectiveStart || date < firstDate) continue
    if (date > SUPPORTED_END) break
    if (rule.count !== undefined) {
      const ordinal = year - firstPosition.lunarYear + 1
      if (ordinal > rule.count) break
    }
    results.push(date)
  }
  return results
}

function expandWorkday(
  firstDate: string,
  rule: Extract<SpecialRecurrenceRule, { type: 'workday_cn' }>,
  effectiveStart: string,
  effectiveEnd: string,
  holidays: SpecialHolidayData,
): string[] {
  let end = effectiveEnd
  if (rule.count !== undefined) {
    const before =
      effectiveStart <= firstDate
        ? 0
        : countWorkdaysBetween(
            firstDate,
            addDays(effectiveStart, -1),
            holidays,
          )
    if (before >= rule.count) return []
    const remaining = rule.count - before
    const last = nthWorkdayOnOrAfter(effectiveStart, remaining, holidays)
    if (last !== null && last < end) end = last
  }
  const results: string[] = []
  for (
    let date = effectiveStart;
    date <= end;
    date = addDays(date, 1)
  ) {
    if (isWorkday(date, holidays)) results.push(date)
  }
  return results
}

/** 给定日期范围（含首尾）内的每一次发生日期。 */
export function specialDatesBetween(
  firstDate: string,
  rule: SpecialRecurrenceRule,
  rangeStart: string,
  rangeEnd: string,
  holidays: SpecialHolidayData = DEFAULT_HOLIDAYS,
): string[] {
  requireDateParts(firstDate)
  requireDateParts(rangeStart)
  requireDateParts(rangeEnd)
  const parsed = parseSpecialRule(firstDate, rule, holidays)
  if (rangeStart > rangeEnd) return []
  if (!isSupportedDate(firstDate)) return []
  if (rangeEnd < SUPPORTED_START || rangeStart > SUPPORTED_END) return []

  const clippedStart =
    rangeStart < SUPPORTED_START ? SUPPORTED_START : rangeStart
  let effectiveEnd = rangeEnd > SUPPORTED_END ? SUPPORTED_END : rangeEnd
  if (parsed.until !== undefined && parsed.until < effectiveEnd) {
    effectiveEnd = parsed.until
  }
  const effectiveStart =
    clippedStart < firstDate ? firstDate : clippedStart
  if (effectiveStart > effectiveEnd) return []

  if (parsed.type === 'lunar_monthly') {
    return expandLunarMonthly(firstDate, parsed, effectiveStart, effectiveEnd)
  }
  if (parsed.type === 'lunar_yearly') {
    return expandLunarYearly(firstDate, parsed, effectiveStart, effectiveEnd)
  }
  return expandWorkday(
    firstDate,
    parsed,
    effectiveStart,
    effectiveEnd,
    holidays,
  )
}

// ---------- 第几次 / 第 n 次发生在哪天 ----------

/** date 是真的会发生的那一天时返回第几次（从 1 开始），否则返回 null。 */
export function specialOccurrenceNumber(
  firstDate: string,
  rule: SpecialRecurrenceRule,
  date: string,
  holidays: SpecialHolidayData = DEFAULT_HOLIDAYS,
): number | null {
  requireDateParts(firstDate)
  if (!isValidDateString(date)) return null
  const parsed = parseSpecialRule(firstDate, rule, holidays)
  if (!isSupportedDate(firstDate) || !isSupportedDate(date)) return null
  if (date < firstDate) return null
  if (parsed.until !== undefined && date > parsed.until) return null

  if (parsed.type === 'lunar_monthly') {
    const firstPosition = locateLunarDate(firstDate)
    const position = locateLunarDate(date)
    if (!matchesLunarMonthly(position, parsed)) return null
    const ordinal = lunarMonthOrdinal(
      firstPosition,
      position.lunarYear,
      position.monthIndex,
    )
    if (ordinal < 1) return null
    if (parsed.count !== undefined && ordinal > parsed.count) return null
    return ordinal
  }
  if (parsed.type === 'lunar_yearly') {
    const firstPosition = locateLunarDate(firstDate)
    const position = locateLunarDate(date)
    if (!matchesLunarYearly(position, parsed)) return null
    const ordinal = position.lunarYear - firstPosition.lunarYear + 1
    if (ordinal < 1) return null
    if (parsed.count !== undefined && ordinal > parsed.count) return null
    return ordinal
  }
  if (!isWorkday(date, holidays)) return null
  const ordinal = countWorkdaysBetween(firstDate, date, holidays)
  if (ordinal < 1) return null
  if (parsed.count !== undefined && ordinal > parsed.count) return null
  return ordinal
}

/** 第 n 次（从 1 开始）真正发生的日期；超出次数、结束日期或不存在返回 null。 */
export function specialOccurrenceAt(
  firstDate: string,
  rule: SpecialRecurrenceRule,
  ordinal: number,
  holidays: SpecialHolidayData = DEFAULT_HOLIDAYS,
): string | null {
  requireDateParts(firstDate)
  if (!Number.isInteger(ordinal) || ordinal < 1) return null
  const parsed = parseSpecialRule(firstDate, rule, holidays)
  if (!isSupportedDate(firstDate)) return null
  if (parsed.count !== undefined && ordinal > parsed.count) return null

  let candidate: string | null
  if (parsed.type === 'lunar_monthly') {
    const firstPosition = locateLunarDate(firstDate)
    let year = firstPosition.lunarYear
    let monthIndex = firstPosition.monthIndex
    let remaining = ordinal - 1
    while (remaining > 0) {
      const info = getLunarYearInfo(year)
      const stepsToNextYear = info.months.length - monthIndex
      if (remaining < stepsToNextYear) {
        monthIndex += remaining
        remaining = 0
      } else {
        remaining -= stepsToNextYear
        year += 1
        monthIndex = 0
        if (year > 2100) return null
      }
    }
    if (year > 2100) return null
    const info = getLunarYearInfo(year)
    const month = info.months[monthIndex]
    if (!month) return null
    candidate = monthOccurrenceDate(month, parsed.lunarDay)
  } else if (parsed.type === 'lunar_yearly') {
    const firstPosition = locateLunarDate(firstDate)
    const targetYear = firstPosition.lunarYear + ordinal - 1
    if (targetYear > 2100) return null
    const info = getLunarYearInfo(targetYear)
    const month = selectYearlyMonth(info, parsed.lunarMonth, parsed.leap)
    if (!month) return null
    candidate = monthOccurrenceDate(month, parsed.lunarDay)
  } else {
    candidate = nthWorkdayOnOrAfter(firstDate, ordinal, holidays)
  }

  if (candidate === null) return null
  if (!isSupportedDate(candidate)) return null
  if (parsed.until !== undefined && candidate > parsed.until) return null
  return candidate
}

// ---------- 此次及以后拆成两段 ----------

/**
 * 从某一次开始拆成两段：前一段结束在前一天，后一段从拆的那天开始。
 * 从第一次就拆时 before 为 null；拆的那天不是真会发生的日子时抛错。
 */
export function splitSpecialRule(
  firstDate: string,
  rule: SpecialRecurrenceRule,
  splitDate: string,
  holidays: SpecialHolidayData = DEFAULT_HOLIDAYS,
): SpecialSplitResult {
  requireDateParts(firstDate)
  requireDateParts(splitDate)
  const parsed = parseSpecialRule(firstDate, rule, holidays)
  const ordinal = specialOccurrenceNumber(
    firstDate,
    parsed,
    splitDate,
    holidays,
  )
  if (ordinal === null) {
    throw new RangeError('拆分日期不是该重复规则会发生的那一天')
  }
  const base = baseOfRule(parsed)
  if (ordinal === 1) {
    return {
      before: null,
      after: {
        firstDate: splitDate,
        rule: attachEnd(base, parsed.until ?? null, parsed.count ?? null),
      },
    }
  }
  const before: SpecialSplitSegment = {
    firstDate,
    rule: attachEnd(base, addDays(splitDate, -1), null),
  }
  const afterRule =
    parsed.count !== undefined
      ? attachEnd(base, null, parsed.count - (ordinal - 1))
      : attachEnd(base, parsed.until ?? null, null)
  return {
    before,
    after: { firstDate: splitDate, rule: afterRule },
  }
}

// ---------- 规则文字 ----------

/** 规则文字：「农历每月初七」「农历每年冬月初七」「法定工作日」，长文字按 recurrenceText 的写法带结束。 */
export function describeSpecialRule(
  firstDate: string,
  option: SpecialRecurrenceOption,
  options: SpecialDescribeOptions = {},
): string {
  requireDateParts(firstDate)
  const raw = readRuleObject(option, '重复选项格式不正确')
  const type = validateRuleType(raw)
  rejectUnknownFields(raw, type)
  const end = parseEndFields(raw, firstDate)

  let head: string
  if (type === 'lunar_monthly') {
    const lunarDay =
      raw.lunarDay === undefined
        ? locateLunarDate(firstDate).day
        : validateLunarDay(raw.lunarDay)
    head = `农历每月${DAY_TEXT[lunarDay]}`
  } else if (type === 'lunar_yearly') {
    const position = locateLunarDate(firstDate)
    const lunarMonth =
      raw.lunarMonth === undefined
        ? position.month
        : validateLunarMonth(raw.lunarMonth)
    const lunarDay =
      raw.lunarDay === undefined
        ? position.day
        : validateLunarDay(raw.lunarDay)
    const leap =
      raw.leap === undefined
        ? position.isLeapMonth
        : validateLeap(raw.leap)
    head = `农历每年${leap ? '闰' : ''}${MONTH_TEXT[lunarMonth]}${DAY_TEXT[lunarDay]}`
  } else {
    head = '法定工作日'
  }

  if (!options.long) return head
  if (end.until !== null) {
    return `${head}，到 ${formatDateLabel(end.until, options.today ?? firstDate)}`
  }
  if (end.count !== null) {
    return `${head}，一共 ${end.count} 次`
  }
  return head
}
