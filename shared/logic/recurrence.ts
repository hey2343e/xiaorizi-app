/**
 * 「小日子」重复规则的纯函数（公历部分）。
 *
 * 约定：
 * - 日期一律是 YYYY-MM-DD 字符串，只看日历，不受设备时区影响；
 * - 不读当前时间、不碰数据库；
 * - 内部用 rrule 时，Date 只当作「UTC 零点的某一天」；
 * - 规则类型和 docs/04 的 rule_type / rule_params 对得上：
 *   { type: 'none' } 或 { type: 'rrule', rrule: 'FREQ=...' }。
 */

import * as rruleNamespace from 'rrule'
import type { Frequency, Options } from 'rrule'
import {
  addDays,
  daysInMonth,
  formatDate,
  isValidDateString,
  parseDateParts,
  weekdayIndexMonday,
} from './dateTime.ts'

export const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const
export type Weekday = (typeof WEEKDAYS)[number]

const WEEKDAY_TEXT = [
  '周一',
  '周二',
  '周三',
  '周四',
  '周五',
  '周六',
  '周日',
] as const

const WEEKDAY_TO_INDEX: Record<Weekday, number> = {
  MO: 0,
  TU: 1,
  WE: 2,
  TH: 3,
  FR: 4,
  SA: 5,
  SU: 6,
}

export type CustomUnit = 'day' | 'week' | 'month' | 'year'

export type RecurrenceEnd =
  | { type: 'never' }
  | { type: 'until'; date: string }
  | { type: 'count'; count: number }

export type RecurrenceOption =
  | { type: 'none' }
  | { type: 'daily' }
  | { type: 'workday' }
  | { type: 'weekly' }
  | { type: 'monthly'; monthday?: number }
  | { type: 'yearly'; monthday?: number }
  | {
      type: 'custom'
      n: number
      unit: CustomUnit
      weekdays?: readonly Weekday[]
      monthday?: number
      end: RecurrenceEnd
    }

export const UNSUPPORTED_RULE_TYPES = [
  'lunar_monthly',
  'lunar_yearly',
  'workday_cn',
  'review',
] as const
export type UnsupportedRuleType = (typeof UNSUPPORTED_RULE_TYPES)[number]

/** 和 docs/04 一致：目前只实现 none 和 rrule 两种。 */
export type RecurrenceRule =
  | { type: 'none' }
  | { type: 'rrule'; rrule: string }

export type RuleInput =
  | RecurrenceRule
  | { type: UnsupportedRuleType; [key: string]: unknown }

export interface OverridePatch {
  date?: string
  [key: string]: unknown
}

export interface OccurrenceOverride {
  /** 被修改的那一次的原始日期。 */
  occurrenceDate: string
  action: 'cancel' | 'modify'
  /** action 为 modify 时原样带出，不丢字段。 */
  patch?: OverridePatch
}

export interface Occurrence {
  /** 原来的日期。 */
  originalDate: string
  /** 实际的日期（没改日期时与原日期相同）。 */
  date: string
  /** 单次修改（modify）的内容，原样带出。 */
  patch?: OverridePatch
}

export interface SplitSegment {
  firstDate: string
  rule: RecurrenceRule
}

export interface SplitResult {
  /** 从第一次就拆时为 null。 */
  before: SplitSegment | null
  after: SplitSegment
}

type FrequencyName = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'

interface RuleSpec {
  freq: FrequencyName
  interval: number
  /** 自定义规则固定写 INTERVAL；预设规则不写。拆分时保持原样。 */
  intervalExplicit: boolean
  /** 周一为 0，周日为 6；只有 WEEKLY 使用，按星期顺序排好。 */
  weekdays: number[]
  month: number | null
  monthday: number | null
  until: string | null
  count: number | null
}

type ParsedRule =
  | { kind: 'none' }
  | { kind: 'rrule'; spec: RuleSpec }

// ---------- rrule 引用 ----------
// rrule 2.8.1 的 package.json 同时有 main（CommonJS）和 module（ESM），没有 exports。
// Node/Vitest/Worker 测试读到 CJS：命名空间里实际内容挂在 default 上；
// Vite 打包读到 ESM：命名空间里直接有 RRule，没有 default。
// 这里两种都兼容，且不用 any。

type RRuleCtor = typeof rruleNamespace.RRule

function resolveRRuleCtor(): RRuleCtor {
  const module = rruleNamespace as typeof rruleNamespace & {
    default?: { RRule?: RRuleCtor }
  }
  const direct = module.RRule as RRuleCtor | undefined
  const fromDefault = module.default?.RRule
  const ctor = direct ?? fromDefault
  if (!ctor) throw new Error('无法加载 rrule 库')
  return ctor
}

const RRule = resolveRRuleCtor()

// ---------- 日期小工具（只走 UTC 日历） ----------

const DAY_MS = 86_400_000

function requireParts(date: string): {
  year: number
  month: number
  day: number
} {
  const parts = parseDateParts(date)
  if (!parts) throw new RangeError(`日期不合法：${date}`)
  return parts
}

function makeUtcDate(year: number, month: number, day: number): Date {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(0, 0, 0, 0)
  return date
}

function dateToUtcDate(date: string): Date {
  const parts = requireParts(date)
  return makeUtcDate(parts.year, parts.month, parts.day)
}

function utcDateToDate(date: Date): string {
  return formatDate(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
  )
}

function dateToDayNumber(date: string): number {
  return Math.round(dateToUtcDate(date).getTime() / DAY_MS)
}

function dayNumberToDate(dayNumber: number): string {
  const date = new Date(dayNumber * DAY_MS)
  return formatDate(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
  )
}

// ---------- 规则字符串的解析与生成 ----------

const ALLOWED_RULE_KEYS = new Set([
  'FREQ',
  'INTERVAL',
  'BYDAY',
  'BYMONTH',
  'BYMONTHDAY',
  'BYSETPOS',
  'WKST',
  'UNTIL',
  'COUNT',
])

const FREQUENCY_NAMES: readonly FrequencyName[] = [
  'DAILY',
  'WEEKLY',
  'MONTHLY',
  'YEARLY',
]

function isFrequencyName(value: string): value is FrequencyName {
  return (FREQUENCY_NAMES as readonly string[]).includes(value)
}

function parseMonthValue(raw: string): number {
  if (!/^(?:[1-9]|1[0-2])$/.test(raw)) {
    throw new RangeError(`月份必须是 1 到 12：${raw}`)
  }
  return Number(raw)
}

function parseMonthdayValue(raw: string): number {
  if (!/^(?:[1-9]|[12]\d|3[01])$/.test(raw)) {
    throw new RangeError(`日期必须是 1 到 31：${raw}`)
  }
  return Number(raw)
}

function parseRuleString(input: string): RuleSpec {
  if (typeof input !== 'string' || input.length === 0) {
    throw new RangeError('重复规则不能为空')
  }
  const values = new Map<string, string>()
  for (const token of input.split(';')) {
    if (token.length === 0) {
      throw new RangeError(`重复规则格式不正确：${input}`)
    }
    const eq = token.indexOf('=')
    if (eq <= 0 || eq === token.length - 1) {
      throw new RangeError(`重复规则格式不正确：${input}`)
    }
    const key = token.slice(0, eq)
    const value = token.slice(eq + 1)
    if (!ALLOWED_RULE_KEYS.has(key)) {
      throw new RangeError(`不支持的重复规则字段：${key}`)
    }
    if (values.has(key)) {
      throw new RangeError(`重复规则字段重复：${key}`)
    }
    values.set(key, value)
  }

  const freqRaw = values.get('FREQ')
  if (freqRaw === undefined) {
    throw new RangeError('重复规则缺少 FREQ')
  }
  if (!isFrequencyName(freqRaw)) {
    throw new RangeError(
      `不支持的重复频率：${freqRaw}（只支持每天、每周、每月、每年）`,
    )
  }

  let interval = 1
  let intervalExplicit = false
  const intervalRaw = values.get('INTERVAL')
  if (intervalRaw !== undefined) {
    if (!/^[1-9]\d?$/.test(intervalRaw)) {
      throw new RangeError('重复间隔必须是 1 到 99 的整数')
    }
    interval = Number(intervalRaw)
    if (interval < 1 || interval > 99) {
      throw new RangeError('重复间隔必须是 1 到 99 的整数')
    }
    intervalExplicit = true
  }

  const untilRaw = values.get('UNTIL')
  const countRaw = values.get('COUNT')
  if (untilRaw !== undefined && countRaw !== undefined) {
    throw new RangeError('不能同时设置结束日期和重复次数')
  }
  let until: string | null = null
  let count: number | null = null
  if (untilRaw !== undefined) {
    if (!/^\d{8}$/.test(untilRaw)) {
      throw new RangeError('结束日期必须是 YYYYMMDD，不支持带时间')
    }
    const year = Number(untilRaw.slice(0, 4))
    const month = Number(untilRaw.slice(4, 6))
    const day = Number(untilRaw.slice(6, 8))
    const date = formatDate(year, month, day)
    if (!isValidDateString(date)) {
      throw new RangeError(`结束日期不合法：${untilRaw}`)
    }
    until = date
  }
  if (countRaw !== undefined) {
    if (!/^[1-9]\d{0,2}$/.test(countRaw)) {
      throw new RangeError('重复次数必须是 1 到 999 的整数')
    }
    count = Number(countRaw)
    if (count < 1 || count > 999) {
      throw new RangeError('重复次数必须是 1 到 999 的整数')
    }
  }

  const wkst = values.get('WKST')
  if (wkst !== undefined) {
    if (freqRaw !== 'WEEKLY') {
      throw new RangeError('只有按周的重复规则才能设置 WKST')
    }
    if (wkst !== 'MO') {
      throw new RangeError('只支持 WKST=MO（一周从周一开始）')
    }
  }

  const bydayRaw = values.get('BYDAY')
  const bymonthRaw = values.get('BYMONTH')
  const bymonthdayRaw = values.get('BYMONTHDAY')
  const bysetposRaw = values.get('BYSETPOS')
  let weekdays: number[] = []
  let month: number | null = null
  let monthday: number | null = null

  if (freqRaw === 'DAILY') {
    if (
      bydayRaw !== undefined ||
      bymonthRaw !== undefined ||
      bymonthdayRaw !== undefined ||
      bysetposRaw !== undefined
    ) {
      throw new RangeError(
        '每天规则不支持 BYDAY、BYMONTH、BYMONTHDAY 或 BYSETPOS',
      )
    }
  } else if (freqRaw === 'WEEKLY') {
    if (
      bymonthRaw !== undefined ||
      bymonthdayRaw !== undefined ||
      bysetposRaw !== undefined
    ) {
      throw new RangeError('按周规则不支持 BYMONTH、BYMONTHDAY 或 BYSETPOS')
    }
    if (bydayRaw === undefined) {
      throw new RangeError('按周规则缺少 BYDAY')
    }
    const seen = new Set<number>()
    for (const code of bydayRaw.split(',')) {
      if (!(WEEKDAYS as readonly string[]).includes(code)) {
        throw new RangeError(`不支持的星期：${code}`)
      }
      const index = WEEKDAY_TO_INDEX[code as Weekday]
      if (seen.has(index)) {
        throw new RangeError('BYDAY 中星期不能重复')
      }
      seen.add(index)
      weekdays.push(index)
    }
    weekdays = weekdays.sort((a, b) => a - b)
  } else if (freqRaw === 'MONTHLY') {
    if (bydayRaw !== undefined || bymonthRaw !== undefined) {
      throw new RangeError('每月规则不支持 BYDAY 或 BYMONTH')
    }
    if (bymonthdayRaw === undefined) {
      throw new RangeError('每月规则缺少 BYMONTHDAY')
    }
    if (bysetposRaw !== undefined) {
      if (bysetposRaw !== '-1') {
        throw new RangeError(`不支持的 BYSETPOS：${bysetposRaw}（只支持 -1）`)
      }
      const clampedDays: Record<string, number> = {
        '28,29': 29,
        '28,29,30': 30,
        '28,29,30,31': 31,
      }
      const parsedDay = clampedDays[bymonthdayRaw]
      if (parsedDay === undefined) {
        throw new RangeError(
          `每月规则不支持这种 BYMONTHDAY 写法：${bymonthdayRaw}`,
        )
      }
      monthday = parsedDay
    } else {
      if (bymonthdayRaw.includes(',')) {
        throw new RangeError(`每月规则不支持多个几号：${bymonthdayRaw}`)
      }
      monthday = parseMonthdayValue(bymonthdayRaw)
      if (monthday >= 29) {
        throw new RangeError(
          `每月 ${monthday} 日必须写成 BYMONTHDAY=28,...,${monthday};BYSETPOS=-1`,
        )
      }
    }
  } else {
    if (bydayRaw !== undefined) {
      throw new RangeError('每年规则不支持 BYDAY')
    }
    if (bymonthRaw === undefined) {
      throw new RangeError('每年规则缺少 BYMONTH')
    }
    if (bymonthdayRaw === undefined) {
      throw new RangeError('每年规则缺少 BYMONTHDAY')
    }
    month = parseMonthValue(bymonthRaw)
    if (bysetposRaw !== undefined) {
      if (bysetposRaw !== '-1') {
        throw new RangeError(`不支持的 BYSETPOS：${bysetposRaw}（只支持 -1）`)
      }
      if (month !== 2 || bymonthdayRaw !== '28,29') {
        throw new RangeError(
          `每年规则不支持这种 BYMONTHDAY 与 BYSETPOS 的写法：${bymonthdayRaw}`,
        )
      }
      monthday = 29
    } else {
      if (bymonthdayRaw.includes(',')) {
        throw new RangeError(`每年规则不支持多个几号：${bymonthdayRaw}`)
      }
      monthday = parseMonthdayValue(bymonthdayRaw)
      if (month === 2 && monthday === 29) {
        throw new RangeError(
          '每年 2 月 29 日必须写成 BYMONTHDAY=28,29;BYSETPOS=-1',
        )
      }
      if (monthday > daysInMonth(2025, month)) {
        throw new RangeError(`每年 ${month} 月没有 ${monthday} 日`)
      }
    }
  }

  return {
    freq: freqRaw,
    interval,
    intervalExplicit,
    weekdays,
    month,
    monthday,
    until,
    count,
  }
}

function usesClampedWriting(spec: RuleSpec): boolean {
  if (spec.monthday === null) return false
  if (spec.freq === 'MONTHLY') return spec.monthday >= 29
  if (spec.freq === 'YEARLY') {
    return spec.month === 2 && spec.monthday === 29
  }
  return false
}

function clampedMonthdays(monthday: number): number[] {
  const days: number[] = []
  for (let day = 28; day <= monthday; day += 1) days.push(day)
  return days
}

function serializeSpec(spec: RuleSpec): string {
  const parts: string[] = [`FREQ=${spec.freq}`]
  if (spec.intervalExplicit) parts.push(`INTERVAL=${spec.interval}`)
  if (spec.freq === 'WEEKLY') {
    parts.push(
      `BYDAY=${spec.weekdays.map((index) => WEEKDAYS[index]).join(',')}`,
    )
  }
  if (spec.freq === 'YEARLY') parts.push(`BYMONTH=${spec.month}`)
  if (spec.freq === 'MONTHLY' || spec.freq === 'YEARLY') {
    if (usesClampedWriting(spec) && spec.monthday !== null) {
      parts.push(`BYMONTHDAY=${clampedMonthdays(spec.monthday).join(',')}`)
      parts.push('BYSETPOS=-1')
    } else {
      parts.push(`BYMONTHDAY=${spec.monthday}`)
    }
  }
  if (spec.freq === 'WEEKLY') parts.push('WKST=MO')
  if (spec.count !== null) {
    parts.push(`COUNT=${spec.count}`)
  } else if (spec.until !== null) {
    parts.push(`UNTIL=${spec.until.replaceAll('-', '')}`)
  }
  return parts.join(';')
}

function specToOption(
  spec: RuleSpec,
  firstDate: string,
  first: { year: number; month: number; day: number },
): RecurrenceOption {
  const customMarker =
    spec.intervalExplicit || spec.until !== null || spec.count !== null
  if (!customMarker) {
    if (spec.freq === 'DAILY') return { type: 'daily' }
    if (spec.freq === 'WEEKLY') {
      const isWorkday =
        spec.weekdays.length === 5 &&
        spec.weekdays.every((weekday, index) => weekday === index)
      if (isWorkday) return { type: 'workday' }
      if (
        spec.weekdays.length === 1 &&
        spec.weekdays[0] === weekdayIndexMonday(firstDate)
      ) {
        return { type: 'weekly' }
      }
      return {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: spec.weekdays.map((index) => WEEKDAYS[index]),
        end: { type: 'never' },
      }
    }
    if (spec.freq === 'MONTHLY') {
      if (spec.monthday !== null && spec.monthday !== first.day) {
        return { type: 'monthly', monthday: spec.monthday }
      }
      return { type: 'monthly' }
    }
    if (spec.monthday !== null && spec.monthday !== first.day) {
      return { type: 'yearly', monthday: spec.monthday }
    }
    return { type: 'yearly' }
  }

  const unit: CustomUnit =
    spec.freq === 'DAILY'
      ? 'day'
      : spec.freq === 'WEEKLY'
        ? 'week'
        : spec.freq === 'MONTHLY'
          ? 'month'
          : 'year'
  const end: RecurrenceEnd =
    spec.count !== null
      ? { type: 'count', count: spec.count }
      : spec.until !== null
        ? { type: 'until', date: spec.until }
        : { type: 'never' }
  if (spec.freq === 'WEEKLY') {
    return {
      type: 'custom',
      n: spec.interval,
      unit,
      weekdays: spec.weekdays.map((index) => WEEKDAYS[index]),
      end,
    }
  }
  if (
    (spec.freq === 'MONTHLY' || spec.freq === 'YEARLY') &&
    spec.monthday !== null &&
    spec.monthday !== first.day
  ) {
    return { type: 'custom', n: spec.interval, unit, monthday: spec.monthday, end }
  }
  return { type: 'custom', n: spec.interval, unit, end }
}

function parseRuleInput(rule: RuleInput): ParsedRule {
  if (typeof rule !== 'object' || rule === null) {
    throw new RangeError('重复规则格式不正确')
  }
  const rawType: unknown = (rule as { type?: unknown }).type
  if (rawType === 'none') return { kind: 'none' }
  if (rawType === 'rrule') {
    const rawRule: unknown = (rule as { rrule?: unknown }).rrule
    if (typeof rawRule !== 'string') {
      throw new RangeError('重复规则缺少 rrule 字符串')
    }
    return { kind: 'rrule', spec: parseRuleString(rawRule) }
  }
  if (
    typeof rawType === 'string' &&
    (UNSUPPORTED_RULE_TYPES as readonly string[]).includes(rawType)
  ) {
    throw new RangeError(
      `暂不支持重复类型「${rawType}」，目前只支持不重复和公历重复规则`,
    )
  }
  throw new RangeError(`未知的重复类型：${String(rawType)}`)
}

// ---------- 对外：选项生成规则 / 读回选项 / 选项文字 ----------

function resolveOptionMonthday(
  firstDate: string,
  first: { year: number; month: number; day: number },
  mode: 'month' | 'year',
  raw: unknown,
): number {
  if (raw === undefined) return first.day
  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    raw < 1 ||
    raw > 31
  ) {
    throw new RangeError('几号必须是 1 到 31 的整数')
  }
  if (mode === 'month') {
    if (first.day !== daysInMonth(first.year, first.month) || raw <= first.day) {
      throw new RangeError(
        `指定的几号不合法：只有首次日期（${firstDate}）是当月最后一天且几号比它大时才能指定`,
      )
    }
    return raw
  }
  const nonLeapFeb28 =
    first.month === 2 &&
    first.day === 28 &&
    daysInMonth(first.year, 2) === 28
  if (!nonLeapFeb28 || raw !== 29) {
    throw new RangeError(
      `指定的几号不合法：按年重复只有首次日期（${firstDate}）是平年 2 月 28 日且几号为 29 时才能指定`,
    )
  }
  return raw
}

/**
 * 从选项生成规则。每周、每月、每年的星期几、几号、几月几日取自首次日期。
 * 不合格时抛出带中文说明的错误。
 */
export function buildRule(
  firstDate: string,
  option: RecurrenceOption,
): RecurrenceRule {
  requireParts(firstDate)
  const type: unknown = (option as { type?: unknown }).type
  if (type === 'none') return { type: 'none' }
  if (type === 'daily') return { type: 'rrule', rrule: 'FREQ=DAILY' }
  if (type === 'workday') {
    return {
      type: 'rrule',
      rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;WKST=MO',
    }
  }
  if (type === 'weekly') {
    return {
      type: 'rrule',
      rrule: serializeSpec({
        freq: 'WEEKLY',
        interval: 1,
        intervalExplicit: false,
        weekdays: [weekdayIndexMonday(firstDate)],
        month: null,
        monthday: null,
        until: null,
        count: null,
      }),
    }
  }
  const parts = requireParts(firstDate)
  if (type === 'monthly') {
    const monthday = resolveOptionMonthday(
      firstDate,
      parts,
      'month',
      (option as { monthday?: unknown }).monthday,
    )
    return {
      type: 'rrule',
      rrule: serializeSpec({
        freq: 'MONTHLY',
        interval: 1,
        intervalExplicit: false,
        weekdays: [],
        month: null,
        monthday,
        until: null,
        count: null,
      }),
    }
  }
  if (type === 'yearly') {
    const monthday = resolveOptionMonthday(
      firstDate,
      parts,
      'year',
      (option as { monthday?: unknown }).monthday,
    )
    return {
      type: 'rrule',
      rrule: serializeSpec({
        freq: 'YEARLY',
        interval: 1,
        intervalExplicit: false,
        weekdays: [],
        month: parts.month,
        monthday,
        until: null,
        count: null,
      }),
    }
  }
  if (type !== 'custom') {
    throw new RangeError(`不支持的重复选项：${String(type)}`)
  }
  return buildCustomRule(firstDate, parts, option)
}

function buildCustomRule(
  firstDate: string,
  firstParts: { year: number; month: number; day: number },
  option: RecurrenceOption,
): RecurrenceRule {
  if (option.type !== 'custom') {
    throw new RangeError('不支持的重复选项')
  }
  const n = option.n
  if (
    typeof n !== 'number' ||
    !Number.isInteger(n) ||
    n < 1 ||
    n > 99
  ) {
    throw new RangeError('重复间隔必须是 1 到 99 的整数')
  }
  const unit = option.unit
  if (
    unit !== 'day' &&
    unit !== 'week' &&
    unit !== 'month' &&
    unit !== 'year'
  ) {
    throw new RangeError(`不支持的重复单位：${String(unit)}`)
  }

  let weekdays: number[] = []
  if (unit === 'week') {
    if (!Array.isArray(option.weekdays) || option.weekdays.length === 0) {
      throw new RangeError('按周重复至少选择一个星期')
    }
    const seen = new Set<number>()
    for (const code of option.weekdays) {
      if (!(WEEKDAYS as readonly string[]).includes(code)) {
        throw new RangeError(`不支持的星期：${String(code)}`)
      }
      const index = WEEKDAY_TO_INDEX[code as Weekday]
      if (seen.has(index)) {
        throw new RangeError('按周重复的星期不能重复')
      }
      seen.add(index)
      weekdays.push(index)
    }
    weekdays = weekdays.sort((a, b) => a - b)
  } else if (
    option.weekdays !== undefined &&
    option.weekdays.length > 0
  ) {
    throw new RangeError('只有按周重复才能选择星期')
  }

  const rawEnd: unknown = (option as { end?: unknown }).end
  if (typeof rawEnd !== 'object' || rawEnd === null) {
    throw new RangeError('自定义重复缺少结束条件')
  }
  const endType: unknown = (rawEnd as { type?: unknown }).type
  let until: string | null = null
  let count: number | null = null
  if (endType === 'never') {
    // 永不结束
  } else if (endType === 'until') {
    const rawDate: unknown = (rawEnd as { date?: unknown }).date
    if (typeof rawDate !== 'string') {
      throw new RangeError('结束日期必须是 YYYY-MM-DD 字符串')
    }
    requireParts(rawDate)
    if (rawDate < firstDate) {
      throw new RangeError('结束日期不能早于首次日期')
    }
    until = rawDate
  } else if (endType === 'count') {
    const rawCount: unknown = (rawEnd as { count?: unknown }).count
    if (
      typeof rawCount !== 'number' ||
      !Number.isInteger(rawCount) ||
      rawCount < 1 ||
      rawCount > 999
    ) {
      throw new RangeError('重复次数必须是 1 到 999 的整数')
    }
    count = rawCount
  } else {
    throw new RangeError(`不支持的结束条件：${String(endType)}`)
  }

  let freq: FrequencyName
  let month: number | null = null
  let monthday: number | null = null
  const rawMonthday = (option as { monthday?: unknown }).monthday
  if (unit === 'day') {
    if (rawMonthday !== undefined) {
      throw new RangeError('只有按月或按年重复才能指定几号')
    }
    freq = 'DAILY'
  } else if (unit === 'week') {
    if (rawMonthday !== undefined) {
      throw new RangeError('只有按月或按年重复才能指定几号')
    }
    freq = 'WEEKLY'
  } else if (unit === 'month') {
    freq = 'MONTHLY'
    monthday = resolveOptionMonthday(firstDate, firstParts, 'month', rawMonthday)
  } else {
    freq = 'YEARLY'
    month = firstParts.month
    monthday = resolveOptionMonthday(firstDate, firstParts, 'year', rawMonthday)
  }

  return {
    type: 'rrule',
    rrule: serializeSpec({
      freq,
      interval: n,
      intervalExplicit: true,
      weekdays,
      month,
      monthday,
      until,
      count,
    }),
  }
}

/**
 * 把规则字符串读回选项。只认会生成的那几种字段，其他字段直接报错。
 * 首次日期用来校验规则与首次日期是否对得上，并判断星期/几号是否和首次日期一样。
 */
export function parseRule(firstDate: string, rrule: string): RecurrenceOption {
  const first = requireParts(firstDate)
  const spec = parseRuleString(rrule)
  if (spec.freq === 'MONTHLY') {
    if (spec.monthday === null) {
      throw new RangeError('每月规则缺少 BYMONTHDAY')
    }
    const actualDay = effectiveMonthday(
      spec.monthday,
      first.year,
      first.month,
    )
    if (actualDay !== first.day) {
      throw new RangeError(
        `规则和首次日期对不上：规则在 ${firstDate} 落在 ${first.month} 月 ${actualDay} 日`,
      )
    }
  } else if (spec.freq === 'YEARLY') {
    if (spec.month === null || spec.monthday === null) {
      throw new RangeError('每年规则缺少 BYMONTH 或 BYMONTHDAY')
    }
    const actualDay = effectiveMonthday(
      spec.monthday,
      first.year,
      spec.month,
    )
    if (first.month !== spec.month || actualDay !== first.day) {
      throw new RangeError(
        `规则和首次日期对不上：规则在 ${firstDate} 落在 ${spec.month} 月 ${actualDay} 日`,
      )
    }
  }
  return specToOption(spec, firstDate, first)
}

/**
 * 给前端显示用的选项：每月、每年的选项总是带上 monthday（原来的几号），
 * 这样在 2 月 28 日点开「每月 31 日」也能显示对。其余行为和 parseRule 一样。
 */
export function parseRuleWithMonthday(
  firstDate: string,
  rrule: string,
): RecurrenceOption {
  const option = parseRule(firstDate, rrule)
  const spec = parseRuleString(rrule)
  if (spec.monthday === null) return option
  if (
    option.type === 'monthly' ||
    option.type === 'yearly' ||
    (option.type === 'custom' &&
      (option.unit === 'month' || option.unit === 'year'))
  ) {
    if (option.monthday === undefined) {
      return { ...option, monthday: spec.monthday }
    }
  }
  return option
}

/** 选项文字，和 docs/07 第 2 节一字不差；自定义只显示「自定义」。 */
export function describeRule(
  firstDate: string,
  option: RecurrenceOption,
): string {
  const first = requireParts(firstDate)
  const type: unknown = (option as { type?: unknown }).type
  if (type === 'none') return '无'
  if (type === 'daily') return '每天'
  if (type === 'workday') return '每个工作日（周一到周五）'
  if (type === 'weekly') {
    return `每周（${WEEKDAY_TEXT[weekdayIndexMonday(firstDate)]}）`
  }
  if (type === 'monthly') {
    const monthday = resolveOptionMonthday(
      firstDate,
      first,
      'month',
      (option as { monthday?: unknown }).monthday,
    )
    return `每月（${monthday}日）`
  }
  if (type === 'yearly') {
    const monthday = resolveOptionMonthday(
      firstDate,
      first,
      'year',
      (option as { monthday?: unknown }).monthday,
    )
    return `每年（${first.month}月${monthday}日）`
  }
  if (type === 'custom') return '自定义'
  throw new RangeError(`不支持的重复选项：${String(type)}`)
}

// ---------- 规则匹配与第一次发生日期 ----------

function effectiveMonthday(
  monthday: number,
  year: number,
  month: number,
): number {
  return Math.min(monthday, daysInMonth(year, month))
}

function matchesBase(
  spec: RuleSpec,
  firstDate: string,
  date: string,
): boolean {
  if (date < firstDate) return false
  const first = requireParts(firstDate)
  const parts = requireParts(date)
  if (spec.freq === 'DAILY') {
    const diff = dateToDayNumber(date) - dateToDayNumber(firstDate)
    return diff >= 0 && diff % spec.interval === 0
  }
  if (spec.freq === 'WEEKLY') {
    const firstDay = dateToDayNumber(firstDate)
    const weekStart = firstDay - weekdayIndexMonday(firstDate)
    const offset = dateToDayNumber(date) - weekStart
    if (offset < 0) return false
    const weekIndex = Math.floor(offset / 7)
    if (weekIndex % spec.interval !== 0) return false
    return spec.weekdays.includes(weekdayIndexMonday(date))
  }
  if (spec.freq === 'MONTHLY') {
    if (spec.monthday === null) return false
    const monthDiff =
      (parts.year - first.year) * 12 + (parts.month - first.month)
    return (
      monthDiff >= 0 &&
      monthDiff % spec.interval === 0 &&
      parts.day === effectiveMonthday(spec.monthday, parts.year, parts.month)
    )
  }
  if (spec.month === null || spec.monthday === null) return false
  const yearDiff = parts.year - first.year
  return (
    yearDiff >= 0 &&
    yearDiff % spec.interval === 0 &&
    parts.month === spec.month &&
    parts.day === effectiveMonthday(spec.monthday, parts.year, spec.month)
  )
}

/** 第几次真的发生（从 1 开始）。调用前应已确认它是真的会发生的一天。 */
function occurrenceOrdinal(
  spec: RuleSpec,
  firstDate: string,
  date: string,
): number {
  const first = requireParts(firstDate)
  const parts = requireParts(date)
  if (spec.freq === 'DAILY') {
    return (
      (dateToDayNumber(date) - dateToDayNumber(firstDate)) / spec.interval + 1
    )
  }
  if (spec.freq === 'WEEKLY') {
    const firstDay = dateToDayNumber(firstDate)
    const weekStart = firstDay - weekdayIndexMonday(firstDate)
    const dateDay = dateToDayNumber(date)
    const week = Math.floor((dateDay - weekStart) / 7)
    const alignedWeeks = week / spec.interval
    if (alignedWeeks === 0) {
      let count = 0
      for (const weekday of spec.weekdays) {
        const candidateDay = weekStart + weekday
        if (candidateDay >= firstDay && candidateDay <= dateDay) count += 1
      }
      return count
    }
    let total = 0
    for (const weekday of spec.weekdays) {
      if (weekStart + weekday >= firstDay) total += 1
    }
    total += (alignedWeeks - 1) * spec.weekdays.length
    const currentWeekStart = weekStart + week * 7
    for (const weekday of spec.weekdays) {
      const candidateDay = currentWeekStart + weekday
      if (candidateDay >= firstDay && candidateDay <= dateDay) total += 1
    }
    return total
  }
  if (spec.freq === 'MONTHLY') {
    if (spec.monthday === null) {
      throw new RangeError('每月规则缺少 BYMONTHDAY')
    }
    const firstCandidate = formatDate(
      first.year,
      first.month,
      effectiveMonthday(spec.monthday, first.year, first.month),
    )
    const firstStep = firstCandidate < firstDate ? 1 : 0
    const monthDiff =
      (parts.year - first.year) * 12 + (parts.month - first.month)
    return monthDiff / spec.interval - firstStep + 1
  }
  if (spec.month === null || spec.monthday === null) {
    throw new RangeError('每年规则缺少 BYMONTH 或 BYMONTHDAY')
  }
  const firstCandidate = formatDate(
    first.year,
    spec.month,
    effectiveMonthday(spec.monthday, first.year, spec.month),
  )
  const firstStep = firstCandidate < firstDate ? 1 : 0
  const yearDiff = parts.year - first.year
  return yearDiff / spec.interval - firstStep + 1
}

function isActualOccurrence(
  spec: RuleSpec,
  firstDate: string,
  date: string,
): boolean {
  if (date < firstDate) return false
  if (spec.until !== null && date > spec.until) return false
  if (!matchesBase(spec, firstDate, date)) return false
  if (spec.count !== null) {
    const ordinal = occurrenceOrdinal(spec, firstDate, date)
    if (ordinal > spec.count) return false
  }
  return true
}

/** 从 fromDate 起（含当天）第一个符合规则的日子。只算规则本身，不看结束条件。 */
function firstOccurrenceOnOrAfter(
  spec: RuleSpec,
  firstDate: string,
  fromDate: string,
): string | null {
  const first = requireParts(firstDate)
  const from = fromDate < firstDate ? firstDate : fromDate
  if (spec.freq === 'DAILY') {
    const diff = dateToDayNumber(from) - dateToDayNumber(firstDate)
    const steps = Math.max(0, Math.ceil(diff / spec.interval))
    return addDays(firstDate, steps * spec.interval)
  }
  if (spec.freq === 'WEEKLY') {
    const firstDay = dateToDayNumber(firstDate)
    const fromDay = dateToDayNumber(from)
    const weekStart = firstDay - weekdayIndexMonday(firstDate)
    let week = Math.max(0, Math.floor((fromDay - weekStart) / 7))
    if (week % spec.interval !== 0) {
      week += spec.interval - (week % spec.interval)
    }
    for (let guard = 0; guard < 100_000; guard += 1) {
      for (const weekday of spec.weekdays) {
        const candidateDay = weekStart + week * 7 + weekday
        if (candidateDay >= firstDay && candidateDay >= fromDay) {
          return dayNumberToDate(candidateDay)
        }
      }
      week += spec.interval
    }
    return null
  }
  if (spec.freq === 'MONTHLY') {
    if (spec.monthday === null) return null
    const firstMonthIndex = first.year * 12 + (first.month - 1)
    const fromParts = requireParts(from)
    let monthOffset = Math.max(
      0,
      fromParts.year * 12 + (fromParts.month - 1) - firstMonthIndex,
    )
    if (monthOffset % spec.interval !== 0) {
      monthOffset += spec.interval - (monthOffset % spec.interval)
    }
    for (let guard = 0; guard < 20_000; guard += 1) {
      const totalMonth = firstMonthIndex + monthOffset
      const year = Math.floor(totalMonth / 12)
      const month = (totalMonth % 12) + 1
      if (year > 9999) return null
      const day = effectiveMonthday(spec.monthday, year, month)
      const candidate = formatDate(year, month, day)
      if (candidate >= firstDate && candidate >= from) return candidate
      monthOffset += spec.interval
    }
    return null
  }
  if (spec.month === null || spec.monthday === null) return null
  const fromParts = requireParts(from)
  let yearOffset = Math.max(0, fromParts.year - first.year)
  if (yearOffset % spec.interval !== 0) {
    yearOffset += spec.interval - (yearOffset % spec.interval)
  }
  for (let guard = 0; guard < 10_000; guard += 1) {
    const year = first.year + yearOffset
    if (year > 9999) return null
    const day = effectiveMonthday(spec.monthday, year, spec.month)
    const candidate = formatDate(year, spec.month, day)
    if (candidate >= firstDate && candidate >= from) return candidate
    yearOffset += spec.interval
  }
  return null
}

/** 第一次真正发生在哪天；永不结束/没有发生日期时返回 null。 */
export function firstOccurrence(
  firstDate: string,
  rule: RuleInput,
): string | null {
  requireParts(firstDate)
  const parsed = parseRuleInput(rule)
  if (parsed.kind === 'none') return firstDate
  const spec = parsed.spec
  if (spec.until !== null && spec.until < firstDate) return null
  const candidate = firstOccurrenceOnOrAfter(spec, firstDate, firstDate)
  if (candidate === null) return null
  if (spec.until !== null && candidate > spec.until) return null
  return candidate
}

// ---------- 展开 ----------

function toRRuleFrequency(name: FrequencyName): Frequency {
  if (name === 'DAILY') return RRule.DAILY
  if (name === 'WEEKLY') return RRule.WEEKLY
  if (name === 'MONTHLY') return RRule.MONTHLY
  return RRule.YEARLY
}

function createRRule(spec: RuleSpec, dtstart: string): InstanceType<RRuleCtor> {
  const options: Partial<Options> = {
    freq: toRRuleFrequency(spec.freq),
    dtstart: dateToUtcDate(dtstart),
    interval: spec.interval,
    count: spec.count,
    until: spec.until !== null ? dateToUtcDate(spec.until) : null,
    wkst: RRule.MO,
  }
  if (spec.freq === 'WEEKLY') options.byweekday = spec.weekdays
  if (spec.freq === 'MONTHLY') {
    if (usesClampedWriting(spec) && spec.monthday !== null) {
      options.bymonthday = clampedMonthdays(spec.monthday)
      options.bysetpos = -1
    } else {
      options.bymonthday = spec.monthday
    }
  }
  if (spec.freq === 'YEARLY') {
    options.bymonth = spec.month
    if (usesClampedWriting(spec) && spec.monthday !== null) {
      options.bymonthday = clampedMonthdays(spec.monthday)
      options.bysetpos = -1
    } else {
      options.bymonthday = spec.monthday
    }
  }
  return new RRule(options)
}

function expandRuleDates(
  spec: RuleSpec,
  firstDate: string,
  rangeStart: string,
  rangeEnd: string,
): string[] {
  if (rangeEnd < firstDate) return []
  if (spec.until !== null && rangeStart > spec.until) return []

  // 有次数时先跳到查询范围附近，扣掉已经发生过的次数再展开。
  if (spec.count !== null) {
    const count = spec.count
    const startDate = firstOccurrenceOnOrAfter(spec, firstDate, rangeStart)
    if (startDate === null || startDate > rangeEnd) return []
    if (spec.until !== null && startDate > spec.until) return []
    const ordinal = occurrenceOrdinal(spec, firstDate, startDate)
    if (ordinal > count) return []
    const shifted: RuleSpec = { ...spec, count: count - (ordinal - 1) }
    const rule = createRRule(shifted, startDate)
    return rule
      .between(dateToUtcDate(rangeStart), dateToUtcDate(rangeEnd), true)
      .map(utcDateToDate)
  }

  // 没有次数限制时先跳到查询范围附近再展开，节奏保持不变。
  const startDate = firstOccurrenceOnOrAfter(spec, firstDate, rangeStart)
  if (startDate === null || startDate > rangeEnd) return []
  if (spec.until !== null && startDate > spec.until) return []
  const rule = createRRule(spec, startDate)
  return rule
    .between(dateToUtcDate(rangeStart), dateToUtcDate(rangeEnd), true)
    .map(utcDateToDate)
}

function validateOverrides(
  overrides: readonly OccurrenceOverride[],
): OccurrenceOverride[] {
  const seen = new Set<string>()
  const checked: OccurrenceOverride[] = []
  for (const override of overrides) {
    if (typeof override !== 'object' || override === null) {
      throw new RangeError('单次修改格式不正确')
    }
    requireParts(override.occurrenceDate)
    if (seen.has(override.occurrenceDate)) {
      throw new RangeError(
        `同一天（${override.occurrenceDate}）有两条单次修改`,
      )
    }
    seen.add(override.occurrenceDate)
    const action: unknown = override.action
    if (action !== 'cancel' && action !== 'modify') {
      throw new RangeError('单次修改的操作只能是 cancel 或 modify')
    }
    if (action === 'modify') {
      const rawPatch: unknown = override.patch
      if (
        typeof rawPatch !== 'object' ||
        rawPatch === null ||
        Array.isArray(rawPatch)
      ) {
        throw new RangeError('修改这一次时缺少修改内容')
      }
      const patchDate: unknown = (rawPatch as { date?: unknown }).date
      if (patchDate !== undefined) {
        if (typeof patchDate !== 'string') {
          throw new RangeError('修改后的日期必须是 YYYY-MM-DD 日期字符串')
        }
        requireParts(patchDate)
      }
    }
    checked.push(override)
  }
  return checked
}

/**
 * 展开给定日期范围（含首尾）内的每一次，带原始日期和实际日期。
 * 单次修改：cancel 去掉那一次；modify 原样带出修改内容，并按改后的日期判断是否在范围内。
 */
export function expandOccurrences(
  firstDate: string,
  rule: RuleInput,
  overrides: readonly OccurrenceOverride[],
  rangeStart: string,
  rangeEnd: string,
): Occurrence[] {
  requireParts(firstDate)
  requireParts(rangeStart)
  requireParts(rangeEnd)
  const parsed = parseRuleInput(rule)
  const checkedOverrides = validateOverrides(overrides)
  if (rangeStart > rangeEnd) return []

  let baseDates: string[] = []
  if (parsed.kind === 'none') {
    if (firstDate >= rangeStart && firstDate <= rangeEnd) {
      baseDates = [firstDate]
    }
  } else {
    baseDates = expandRuleDates(parsed.spec, firstDate, rangeStart, rangeEnd)
  }

  const overrideByDate = new Map<string, OccurrenceOverride>()
  for (const override of checkedOverrides) {
    overrideByDate.set(override.occurrenceDate, override)
  }

  const result: Occurrence[] = []
  for (const originalDate of baseDates) {
    const override = overrideByDate.get(originalDate)
    if (!override) {
      result.push({ originalDate, date: originalDate })
    } else if (override.action === 'modify') {
      // modify 的统一在下面按实际日期处理，避免重复。
      continue
    }
  }

  for (const override of checkedOverrides) {
    if (override.action !== 'modify') continue
    const isReal =
      parsed.kind === 'none'
        ? override.occurrenceDate === firstDate
        : isActualOccurrence(parsed.spec, firstDate, override.occurrenceDate)
    if (!isReal) continue
    const actualDate = override.patch?.date ?? override.occurrenceDate
    if (actualDate < rangeStart || actualDate > rangeEnd) continue
    result.push({
      originalDate: override.occurrenceDate,
      date: actualDate,
      patch: override.patch,
    })
  }

  result.sort((first, second) => {
    if (first.date !== second.date) return first.date < second.date ? -1 : 1
    if (first.originalDate !== second.originalDate) {
      return first.originalDate < second.originalDate ? -1 : 1
    }
    return 0
  })
  return result
}

// ---------- 此次及以后拆成两段 ----------

/**
 * 从某一次开始拆成两段：前一段结束在前一天，后一段从拆的那天开始。
 * 从第一次就拆时 before 为 null；拆的那天不是真会发生的日子时抛错。
 */
export function splitRecurrence(
  firstDate: string,
  rule: RuleInput,
  splitDate: string,
): SplitResult {
  requireParts(firstDate)
  requireParts(splitDate)
  const parsed = parseRuleInput(rule)
  if (parsed.kind === 'none') {
    if (splitDate !== firstDate) {
      throw new RangeError('拆分日期不是该重复规则会发生的那一天')
    }
    return {
      before: null,
      after: { firstDate, rule: { type: 'none' } },
    }
  }

  const spec = parsed.spec
  if (!isActualOccurrence(spec, firstDate, splitDate)) {
    throw new RangeError('拆分日期不是该重复规则会发生的那一天')
  }
  const ordinal = occurrenceOrdinal(spec, firstDate, splitDate)
  if (ordinal === 1) {
    return {
      before: null,
      after: {
        firstDate: splitDate,
        rule: { type: 'rrule', rrule: serializeSpec(spec) },
      },
    }
  }

  const beforeSpec: RuleSpec = {
    ...spec,
    until: addDays(splitDate, -1),
    count: null,
  }
  const beforeRule: RecurrenceRule = {
    type: 'rrule',
    rrule: serializeSpec(beforeSpec),
  }

  let afterSpec: RuleSpec
  if (spec.count !== null) {
    afterSpec = {
      ...spec,
      count: spec.count - (ordinal - 1),
      until: null,
    }
  } else {
    afterSpec = { ...spec, count: null, until: spec.until }
  }
  const afterRule: RecurrenceRule = {
    type: 'rrule',
    rrule: serializeSpec(afterSpec),
  }

  return {
    before: { firstDate, rule: beforeRule },
    after: { firstDate: splitDate, rule: afterRule },
  }
}

// ---------- 第几次 / 第 n 次发生在哪天（给改重复时挪单次改动用） ----------

/** date 是真的会发生的那一天时返回第几次（从 1 开始），否则返回 null。 */
export function occurrenceNumber(
  firstDate: string,
  rule: RuleInput,
  date: string,
): number | null {
  requireParts(firstDate)
  if (!isValidDateString(date)) return null
  const parsed = parseRuleInput(rule)
  if (parsed.kind === 'none') return date === firstDate ? 1 : null
  if (!isActualOccurrence(parsed.spec, firstDate, date)) return null
  return occurrenceOrdinal(parsed.spec, firstDate, date)
}

/** 第 n 次（从 1 开始）真正发生的日期；超出次数、结束日期或不存在返回 null。 */
export function occurrenceAt(
  firstDate: string,
  rule: RuleInput,
  ordinal: number,
): string | null {
  const first = requireParts(firstDate)
  if (!Number.isInteger(ordinal) || ordinal < 1) return null
  const parsed = parseRuleInput(rule)
  if (parsed.kind === 'none') return ordinal === 1 ? firstDate : null
  const spec = parsed.spec
  if (spec.count !== null && ordinal > spec.count) return null

  let candidate: string | null = null
  if (spec.freq === 'DAILY') {
    candidate = addDays(firstDate, (ordinal - 1) * spec.interval)
  } else if (spec.freq === 'WEEKLY') {
    const firstDay = dateToDayNumber(firstDate)
    const weekStartDay = firstDay - weekdayIndexMonday(firstDate)
    const firstWeekCandidates: string[] = []
    for (const weekday of spec.weekdays) {
      const day = weekStartDay + weekday
      if (day >= firstDay) firstWeekCandidates.push(dayNumberToDate(day))
    }
    if (ordinal <= firstWeekCandidates.length) {
      candidate = firstWeekCandidates[ordinal - 1]
    } else {
      const remaining = ordinal - firstWeekCandidates.length
      const perPeriod = spec.weekdays.length
      const periodNumber = Math.floor((remaining - 1) / perPeriod) + 1
      const within = (remaining - 1) % perPeriod
      const targetWeekStart =
        weekStartDay + periodNumber * spec.interval * 7
      candidate = dayNumberToDate(targetWeekStart + spec.weekdays[within])
    }
  } else if (spec.freq === 'MONTHLY') {
    if (spec.monthday === null) return null
    const firstMonthIndex = first.year * 12 + (first.month - 1)
    const firstCandidate = formatDate(
      first.year,
      first.month,
      effectiveMonthday(spec.monthday, first.year, first.month),
    )
    const startOffset = firstCandidate < firstDate ? spec.interval : 0
    const totalMonth =
      firstMonthIndex +
      startOffset +
      (ordinal - 1) * spec.interval
    const year = Math.floor(totalMonth / 12)
    const month = (totalMonth % 12) + 1
    if (year > 9999) return null
    candidate = formatDate(
      year,
      month,
      effectiveMonthday(spec.monthday, year, month),
    )
  } else {
    if (spec.month === null || spec.monthday === null) return null
    const firstCandidate = formatDate(
      first.year,
      spec.month,
      effectiveMonthday(spec.monthday, first.year, spec.month),
    )
    const startOffset = firstCandidate < firstDate ? spec.interval : 0
    const year =
      first.year + startOffset + (ordinal - 1) * spec.interval
    if (year > 9999) return null
    candidate = formatDate(
      year,
      spec.month,
      effectiveMonthday(spec.monthday, year, spec.month),
    )
  }
  if (candidate === null || candidate < firstDate) return null
  if (spec.until !== null && candidate > spec.until) return null
  return candidate
}
