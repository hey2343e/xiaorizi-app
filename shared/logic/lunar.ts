/**
 * 「小日子」农历、节气、节日、年周数纯函数。
 *
 * 规则：
 * - 日期一律是 YYYY-MM-DD 字符串，按公历日历理解，不读取当前时间，不受设备时区影响；
 * - 只支持 1900-01-31 至 2100-12-31，范围外和不合法日期抛出带中文说明的错误；
 * - 农历、节气使用 lunar-javascript 1.7.9 计算；节日只按 docs/01「农历与节假日」清单自己计算；
 * - 按公历年缓存该年的农历月份表和节气表（最多留几年），避免月历 42 天逐日调用库。
 */

import './lunar-javascript.d.ts'
import { Lunar, LunarYear, Solar } from 'lunar-javascript'
import {
  addDays,
  formatDate,
  parseDateParts,
  weekdayIndexMonday,
} from './dateTime.ts'

const SUPPORTED_START = '1900-01-31'
const SUPPORTED_END = '2100-12-31'

/** 模块内最多保留几个公历年的农历月份表和节气表。 */
export const LUNAR_CACHE_LIMIT = 4

export type FestivalKind = 'traditional' | 'modern'

export interface Festival {
  name: string
  kind: FestivalKind
}

export interface LunarDay {
  /** 农历月份 1–12（闰月时也是 1–12，是否闰月看 isLeapMonth）。 */
  month: number
  /** 农历日 1–30。 */
  day: number
  /** 是否闰月。 */
  isLeapMonth: boolean
  /** 中文月名：正月、二月……十月、冬月、腊月；闰月前加「闰」。 */
  monthText: string
  /** 中文日名：初一……三十。 */
  dayText: string
}

export type CalendarCellNoteKind = 'festival' | 'term' | 'lunar'

export interface CalendarCellNote {
  text: string
  kind: CalendarCellNoteKind
}

export interface IsoWeek {
  /** 这一周按 ISO 8601 属于哪一年（周四在哪一年就算哪一年）。 */
  year: number
  /** ISO 8601 周数 1–53。 */
  week: number
}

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

/** 库里节气表的后半段会用大写拼音做键名，这里换成中文节气名。 */
const TERM_ALIASES: Record<string, string> = {
  DONG_ZHI: '冬至',
  DA_HAN: '大寒',
  XIAO_HAN: '小寒',
  LI_CHUN: '立春',
  DA_XUE: '大雪',
  YU_SHUI: '雨水',
  JING_ZHE: '惊蛰',
}

const FIXED_MODERN_FESTIVALS: Record<string, string> = {
  '01-01': '元旦',
  '02-14': '情人节',
  '03-08': '妇女节',
  '05-01': '劳动节',
  '05-04': '青年节',
  '06-01': '儿童节',
  '09-10': '教师节',
  '10-01': '国庆',
  '10-31': '万圣夜',
  '12-24': '平安夜',
  '12-25': '圣诞节',
}

interface CachedLunarMonth {
  month: number
  dayCount: number
  firstJulianDay: number
}

interface YearTables {
  months: readonly CachedLunarMonth[]
  terms: ReadonlyMap<string, string>
}

const yearTablesCache = new Map<number, YearTables>()

/** 供测试检查缓存上限用。 */
export function lunarCacheSize(): number {
  return yearTablesCache.size
}

function requireSupportedDate(value: string): {
  year: number
  month: number
  day: number
} {
  const parts = parseDateParts(value)
  if (!parts) {
    throw new RangeError(
      `日期不合法：${value}，应为 YYYY-MM-DD 格式的真实日期`,
    )
  }
  if (value < SUPPORTED_START || value > SUPPORTED_END) {
    throw new RangeError(
      `日期超出支持范围：${value}，仅支持 ${SUPPORTED_START} 至 ${SUPPORTED_END}`,
    )
  }
  return parts
}

function buildYearTables(year: number): YearTables {
  const months = LunarYear.fromYear(year)
    .getMonths()
    .map((item) => ({
      month: item.getMonth(),
      dayCount: item.getDayCount(),
      firstJulianDay: item.getFirstJulianDay(),
    }))

  const rawTerms = Lunar.fromYmd(year, 1, 1).getJieQiTable()
  const terms = new Map<string, string>()
  const prefix = `${year}-`
  for (const [key, solar] of Object.entries(rawTerms)) {
    const date = solar.toYmd()
    if (!date.startsWith(prefix)) continue
    terms.set(date, TERM_ALIASES[key] ?? key)
  }
  return { months, terms }
}

function getYearTables(year: number): YearTables {
  const cached = yearTablesCache.get(year)
  if (cached) {
    // 命中后移到队尾，超过上限时淘汰最久没用的年份。
    yearTablesCache.delete(year)
    yearTablesCache.set(year, cached)
    return cached
  }

  const tables = buildYearTables(year)
  yearTablesCache.set(year, tables)
  if (yearTablesCache.size > LUNAR_CACHE_LIMIT) {
    const oldest = yearTablesCache.keys().next().value
    if (oldest !== undefined) yearTablesCache.delete(oldest)
  }
  return tables
}

function julianDayNumber(
  year: number,
  month: number,
  day: number,
): number {
  // 库的 Solar.getJulianDay() 在零点返回 .5，月份首日以整数记录，这里对齐到同一整数日序。
  return Math.floor(
    Solar.fromYmd(year, month, day).getJulianDay() + 0.5,
  )
}

interface LunarMonthPosition {
  month: number
  day: number
  dayCount: number
}

function findLunarMonthPosition(
  date: string,
  parts: { year: number; month: number; day: number },
): LunarMonthPosition {
  const tables = getYearTables(parts.year)
  const dayNumber = julianDayNumber(parts.year, parts.month, parts.day)
  for (const item of tables.months) {
    if (
      dayNumber >= item.firstJulianDay &&
      dayNumber < item.firstJulianDay + item.dayCount
    ) {
      return {
        month: item.month,
        day: dayNumber - item.firstJulianDay + 1,
        dayCount: item.dayCount,
      }
    }
  }
  throw new RangeError(`无法计算农历日期：${date}`)
}

function nthWeekdayOfMonth(
  year: number,
  month: number,
  targetWeekdayMonday: number,
  nth: number,
): number {
  const firstWeekday = weekdayIndexMonday(formatDate(year, month, 1))
  const offset = (targetWeekdayMonday - firstWeekday + 7) % 7
  return 1 + offset + 7 * (nth - 1)
}

export function getLunarDay(date: string): LunarDay {
  const parts = requireSupportedDate(date)
  const position = findLunarMonthPosition(date, parts)
  const isLeapMonth = position.month < 0
  const month = Math.abs(position.month)
  return {
    month,
    day: position.day,
    isLeapMonth,
    monthText: `${isLeapMonth ? '闰' : ''}${MONTH_TEXT[month]}`,
    dayText: DAY_TEXT[position.day],
  }
}

export function getSolarTerm(date: string): string {
  const parts = requireSupportedDate(date)
  return getYearTables(parts.year).terms.get(date) ?? ''
}

function isNewYearEve(
  date: string,
  lunar: LunarDay,
): boolean {
  // 除夕只可能出现在农历月 12 的最后两天（腊月 29 或 30 天）。
  if (lunar.month !== 12 || lunar.day < 29) return false
  const nextDate = addDays(date, 1)
  const nextParts = parseDateParts(nextDate)
  if (!nextParts) return false
  const nextPosition = findLunarMonthPosition(nextDate, nextParts)
  return nextPosition.month === 1 && nextPosition.day === 1
}

export function getFestivals(date: string): Festival[] {
  const parts = requireSupportedDate(date)
  const lunar = getLunarDay(date)
  const traditional: string[] = []

  if (isNewYearEve(date, lunar)) traditional.push('除夕')
  if (!lunar.isLeapMonth) {
    if (lunar.month === 1 && lunar.day === 1) traditional.push('春节')
    if (lunar.month === 1 && lunar.day === 15) traditional.push('元宵')
    if (lunar.month === 5 && lunar.day === 5) traditional.push('端午')
    if (lunar.month === 7 && lunar.day === 7) traditional.push('七夕')
    if (lunar.month === 8 && lunar.day === 15) traditional.push('中秋')
    if (lunar.month === 9 && lunar.day === 9) traditional.push('重阳')
    if (lunar.month === 12 && lunar.day === 8) traditional.push('腊八')
  }

  const modern: string[] = []
  const monthDay = `${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
  const fixedName = FIXED_MODERN_FESTIVALS[monthDay]
  if (fixedName) modern.push(fixedName)

  if (
    parts.month === 5 &&
    parts.day === nthWeekdayOfMonth(parts.year, 5, 6, 2)
  ) {
    modern.push('母亲节')
  }
  if (
    parts.month === 6 &&
    parts.day === nthWeekdayOfMonth(parts.year, 6, 6, 3)
  ) {
    modern.push('父亲节')
  }
  if (
    parts.month === 11 &&
    parts.day === nthWeekdayOfMonth(parts.year, 11, 3, 4)
  ) {
    modern.push('感恩节')
  }

  return [
    ...traditional.map(
      (name): Festival => ({ name, kind: 'traditional' }),
    ),
    ...modern.map((name): Festival => ({ name, kind: 'modern' })),
  ]
}

export function getCalendarCellNote(date: string): CalendarCellNote {
  requireSupportedDate(date)
  const festivals = getFestivals(date)
  if (festivals.length > 0) {
    return { text: festivals[0].name, kind: 'festival' }
  }
  const term = getSolarTerm(date)
  if (term !== '') return { text: term, kind: 'term' }
  const lunar = getLunarDay(date)
  return {
    text: lunar.day === 1 ? lunar.monthText : lunar.dayText,
    kind: 'lunar',
  }
}

export function getIsoWeek(date: string): IsoWeek {
  const parts = requireSupportedDate(date)
  const utc = Date.UTC(parts.year, parts.month - 1, parts.day)
  const weekday = new Date(utc).getUTCDay()
  const mondayOffset = (weekday + 6) % 7
  const thursdayUtc = utc + (3 - mondayOffset) * 86_400_000
  const year = new Date(thursdayUtc).getUTCFullYear()
  const startOfYear = Date.UTC(year, 0, 1)
  const week =
    Math.floor((thursdayUtc - startOfYear) / 86_400_000 / 7) + 1
  return { year, week }
}
