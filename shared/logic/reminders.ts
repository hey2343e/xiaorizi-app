/**
 * 提醒的计算（纯函数，不碰网络、数据库和系统时间）。
 *
 * 规则见 docs/01 第 0.6 节、docs/02 第 8.3 节、docs/04 的 events / push_log、
 * docs/05 第 7、8 节、docs/07 第 5、5.5 节，以及任务 1a-09 的说明。
 * 提醒时间按这个人设置里存着的时区算；没有或认不出来时用默认时区。
 * 日期加减只看日历，具体时刻统一交给 timezone.ts（含夏令时规则）。
 */

import type { CalendarItem } from './calendarItems.ts'
import {
  NOTIFY_TEXT_META,
  NOTIFY_TEXT_PREFIX,
  ensureNotifyTextPrefix,
  findBannedWord,
  mergeNotifyLines,
  parseNotifyTextEntry,
  renderNotifyText,
  renderNotifyTextWithNote,
  stripUnsupportedNotifyTokens,
} from './notifyText.ts'
import type { NotifyTextKey } from './notifyText.ts'
import type { Notify } from '../schemas/notify.ts'
import { pickWishForDate } from './wish.ts'
import type { WishKind } from './wishTexts.ts'
import {
  ALL_DAY_REMINDER_MAX,
  ALL_DAY_REMINDER_MIN,
} from '../schemas/event.ts'
import {
  DEFAULT_TIME_ZONE,
  isValidTimeZone,
  zonedDateTimeToInstant,
  zonedLocalDate,
} from './timezone.ts'
import {
  dailyReminderKey,
  dailyReminderSchedule,
  decodeDailyReminder,
  parseDailyReminderKey,
  pickDailyReminderOccurrence,
  renderDailyReminderText,
} from './dailyReminder.ts'
import {
  periodStatus,
  predictPeriod,
  type PeriodCycle,
  type PeriodPreferences,
} from './period.ts'

export { dailyReminderKey } from './dailyReminder.ts'

export type ReminderKind =
  | 'summary'
  | 'deadline'
  | 'event'
  | 'habit'
  | 'period'
  | 'holiday'
  | 'backup'

export interface ReminderDueItem {
  key: string
  kind: ReminderKind
  /** 应发时刻（毫秒时间戳） */
  dueAt: number
  /** 正文（能自己写的文字由内容自己带「【小日子】」，系统文字也带在默认文字里） */
  text: string
}

export interface ReminderResult {
  due: ReminderDueItem[]
  /** 过了补发时间、不再发的 dedupe_key */
  skipped: string[]
  /** 把 due 合成的一条推送正文；没有要发的就是 null */
  message: string | null
}

/** 发过、跳过或正在发的一条记录。 */
export interface ReminderSentKeyEntry {
  key: string
  /** 推送记录的创建时刻（毫秒）；用来比较改时间后的新提醒时刻是否更晚。 */
  createdAt?: number
  /** 失败还能重试的记录：不按「已经发过」挡住重试，只参与旧 key 的历史判断。 */
  retryable?: boolean
}

export type ReminderSentKey = string | ReminderSentKeyEntry

export interface ReminderInput {
  /** 现在（毫秒时间戳） */
  now: number
  /** 这个人的提醒设置 */
  notify: Notify
  /** 调用方用 expandCalendar 展开好的日程与截止 */
  items: readonly CalendarItem[]
  /** 今天有几节课；不传当 0 */
  courseCount?: number
  /** 没打卡的习惯名字；不传当没有 */
  habitsPending?: readonly string[]
  /** 已经发过或跳过的 dedupe_key；旧 key 可带 createdAt */
  sentKeys?: Iterable<ReminderSentKey>
  /** 备份功能做好之前默认 false，false 时备份提醒不发 */
  backupReady?: boolean
  /** 这个人的 id；挑节日祝福的句子要用，不传时不算节日祝福。 */
  userId?: string
  /** 单身狗保护计划（effects.festivalSolo）：开着时七夕和情人节当作没有。 */
  festivalSolo?: boolean
  /** 「用花期」总开关（period_items.enabled）；不传时按开着算。 */
  periodEnabled?: boolean
  /** 特殊日子的周期记录；不传或空当作一次都没记过。 */
  periodCycles?: readonly PeriodCycle[]
  /** 用户自己填的「多久来一次」「一次来几天」。 */
  periodPreferences?: PeriodPreferences | null
  /** 也接受成组传进来的特殊日子数据。 */
  period?: {
    enabled?: boolean
    cycles?: readonly PeriodCycle[]
    preferences?: PeriodPreferences | null
  } | null
  /** 也接受直接传 period_items，用里面的开关和填的天数。 */
  periodItems?: {
    enabled?: boolean
    usualCycleDays?: number | null
    usualPeriodDays?: number | null
  } | null
}

export interface ReminderDateRange {
  from: string
  to: string
}

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
/** 补发窗口：应发时刻到现在正好 10 分钟也发，超过才算晚。 */
const GRACE_MS = 10 * MINUTE_MS
/** 只看最近 24 小时，再早的不管。 */
const LOOKBACK_MS = 24 * HOUR_MS
const OVERDUE_DAYS = 30

const DEFAULT_SUMMARY_MINUTES = 7 * 60 + 30
const DEFAULT_DEADLINE_MINUTES = 20 * 60
const DEFAULT_HABIT_MINUTES = 21 * 60

const PRIORITY_SUMMARY = 0
const PRIORITY_WISH = 1
const PRIORITY_EVENT = 2
const PRIORITY_DEADLINE = 3
const PRIORITY_HABIT = 4
const PRIORITY_PERIOD = 5
const PRIORITY_HOLIDAY = 6
const PRIORITY_BACKUP = 7

const HOLIDAY_TEXT = `${NOTIFY_TEXT_PREFIX}📅 明年的放假安排该更新了`
const BACKUP_TEXT = `${NOTIFY_TEXT_PREFIX}💾 本月该导出一次备份了`
/** 特殊日子：上一条发出后不到 3 天，不因为改了记录预计日子变了就再发一条。 */
const PERIOD_COOLDOWN_MS = 3 * 24 * HOUR_MS

const MAX_CACHE_SIZE = 20000
const dateToDayCache = new Map<string, number | null>()
const dayToDateCache = new Map<number, string>()
const localDayCache = new Map<string, number | null>()
const wallInstantCache = new Map<string, number>()

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30
  return 31
}

/** 公历日期 → 1970-01-01 起的天数（Howard Hinnant 的算法）。 */
function daysFromCivil(year: number, month: number, day: number): number {
  const adjustedYear = year - (month <= 2 ? 1 : 0)
  const era = Math.floor(adjustedYear / 400)
  const yearOfEra = adjustedYear - era * 400
  const adjustedMonth = month + (month > 2 ? -3 : 9)
  const dayOfYear =
    Math.floor((153 * adjustedMonth + 2) / 5) + day - 1
  const dayOfEra =
    yearOfEra * 365 +
    Math.floor(yearOfEra / 4) -
    Math.floor(yearOfEra / 100) +
    dayOfYear
  return era * 146097 + dayOfEra - 719468
}

function civilFromDays(dayNumber: number): {
  year: number
  month: number
  day: number
} {
  const shifted = dayNumber + 719468
  const era = Math.floor(shifted / 146097)
  const dayOfEra = shifted - era * 146097
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36524) -
      Math.floor(dayOfEra / 146096)) /
      365,
  )
  const year = yearOfEra + era * 400
  const dayOfYear =
    dayOfEra -
    (365 * yearOfEra +
      Math.floor(yearOfEra / 4) -
      Math.floor(yearOfEra / 100))
  const monthPrime = Math.floor((5 * dayOfYear + 2) / 153)
  const day = dayOfYear - Math.floor((153 * monthPrime + 2) / 5) + 1
  const month = monthPrime + (monthPrime < 10 ? 3 : -9)
  return {
    year: year + (month <= 2 ? 1 : 0),
    month,
    day,
  }
}

function twoDigits(value: string, start: number): number | null {
  const first = value.charCodeAt(start) - 48
  const second = value.charCodeAt(start + 1) - 48
  if (first < 0 || first > 9 || second < 0 || second > 9) return null
  return first * 10 + second
}

function fourDigits(value: string, start: number): number | null {
  const first = value.charCodeAt(start) - 48
  const second = value.charCodeAt(start + 1) - 48
  const third = value.charCodeAt(start + 2) - 48
  const fourth = value.charCodeAt(start + 3) - 48
  if (
    first < 0 ||
    first > 9 ||
    second < 0 ||
    second > 9 ||
    third < 0 ||
    third > 9 ||
    fourth < 0 ||
    fourth > 9
  ) {
    return null
  }
  return first * 1000 + second * 100 + third * 10 + fourth
}

/** YYYY-MM-DD → 天数；不合格返回 null。缓存不可变字符串的解析结果。 */
function parseDayNumber(raw: unknown): number | null {
  if (typeof raw !== 'string') return null
  const cached = dateToDayCache.get(raw)
  if (cached !== undefined) return cached
  let result: number | null = null
  if (
    raw.length === 10 &&
    raw.charCodeAt(4) === 45 &&
    raw.charCodeAt(7) === 45
  ) {
    const year = fourDigits(raw, 0)
    const month = twoDigits(raw, 5)
    const day = twoDigits(raw, 8)
    if (
      year !== null &&
      month !== null &&
      day !== null &&
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= daysInMonth(year, month)
    ) {
      result = daysFromCivil(year, month, day)
    }
  }
  if (dateToDayCache.size < MAX_CACHE_SIZE) {
    dateToDayCache.set(raw, result)
  }
  return result
}

function formatDay(dayNumber: number): string {
  const cached = dayToDateCache.get(dayNumber)
  if (cached !== undefined) return cached
  const parts = civilFromDays(dayNumber)
  const text = `${String(parts.year).padStart(4, '0')}-${pad2(parts.month)}-${pad2(parts.day)}`
  if (dayToDateCache.size < MAX_CACHE_SIZE) {
    dayToDateCache.set(dayNumber, text)
  }
  return text
}

function resolveTimeZone(raw: unknown): string {
  return typeof raw === 'string' && isValidTimeZone(raw)
    ? raw
    : DEFAULT_TIME_ZONE
}

function localDayNumber(instant: number, timeZone: string): number | null {
  const key = `${timeZone}|${instant}`
  const cached = localDayCache.get(key)
  if (cached !== undefined) return cached
  const result = parseDayNumber(zonedLocalDate(instant, timeZone))
  if (localDayCache.size < MAX_CACHE_SIZE) {
    localDayCache.set(key, result)
  }
  return result
}

/**
 * 当地墙上时间「第几天的第几分钟」对应的 UTC 时刻（毫秒）。
 * 传进来的总分钟数可以跨天（比如全天提醒往前数 240 分钟）。
 */
function epochAtWallMinutes(
  totalMinutes: number,
  timeZone: string,
): number {
  const key = `${timeZone}|${totalMinutes}`
  const cached = wallInstantCache.get(key)
  if (cached !== undefined) return cached
  const dayNumber = Math.floor(totalMinutes / 1440)
  const minutesOfDay = totalMinutes - dayNumber * 1440
  const date = formatDay(dayNumber)
  const time = `${pad2(Math.floor(minutesOfDay / 60))}:${pad2(minutesOfDay % 60)}`
  const result = zonedDateTimeToInstant(date, time, timeZone)
  if (wallInstantCache.size < MAX_CACHE_SIZE) {
    wallInstantCache.set(key, result)
  }
  return result
}

/** 某种当地日期的某个钟点对应的 UTC 时刻（毫秒）。 */
function epochAt(
  dayNumber: number,
  minutesOfDay: number,
  timeZone: string,
): number {
  return epochAtWallMinutes(dayNumber * 1440 + minutesOfDay, timeZone)
}

/** 当地某天某个钟点再往前或往后挪几分钟（按墙上时间算，跨天也照算）。 */
function epochAtWithOffset(
  dayNumber: number,
  minutesOfDay: number,
  deltaMinutes: number,
  timeZone: string,
): number {
  return epochAtWallMinutes(
    dayNumber * 1440 + minutesOfDay + deltaMinutes,
    timeZone,
  )
}

/** HH:mm → 当天第几分钟；不合格返回 null。 */
function parseMinutes(raw: unknown): number | null {
  if (typeof raw !== 'string' || raw.length !== 5) return null
  if (raw.charCodeAt(2) !== 58) return null
  const hour = twoDigits(raw, 0)
  const minute = twoDigits(raw, 3)
  if (
    hour === null ||
    minute === null ||
    hour > 23 ||
    minute > 59
  ) {
    return null
  }
  return hour * 60 + minute
}

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null
  }
  return value as UnknownRecord
}

function isSectionEnabled(section: unknown): boolean {
  const record = asRecord(section)
  return record !== null && record.enabled === true
}

function readTimeMinutes(section: unknown, fallback: number): number {
  const record = asRecord(section)
  if (record === null) return fallback
  const parsed = parseMinutes(record.time)
  return parsed === null ? fallback : parsed
}

function readDaysBefore(section: unknown, fallback: number): number {
  const record = asRecord(section)
  if (record === null) return fallback
  const value = record.daysBefore
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 30
  ) {
    return value
  }
  return fallback
}

function readWishKinds(section: unknown): WishKind[] {
  const record = asRecord(section)
  if (record === null || !Array.isArray(record.kinds)) {
    return ['traditional', 'modern']
  }
  const kinds: WishKind[] = []
  for (const raw of record.kinds) {
    if (
      (raw === 'traditional' || raw === 'modern') &&
      !kinds.includes(raw)
    ) {
      kinds.push(raw)
    }
  }
  return kinds.length > 0 ? kinds : ['traditional', 'modern']
}

function readText(key: NotifyTextKey, section: unknown): string | undefined {
  const record = asRecord(section)
  if (record === null) return undefined
  return parseNotifyTextEntry(
    key,
    record.text,
    record.noNote,
    record.full === true ? true : undefined,
    { validate: false },
  ).text
}

/** 用户文字里带了「【小日子】」时，换成通用那句也带；用户删掉了就不带。 */
function prefixIfTemplateHas(
  template: string,
  text: string,
): string {
  return template.includes(NOTIFY_TEXT_PREFIX)
    ? ensureNotifyTextPrefix(text)
    : text
}

function countPendingHabits(raw: unknown): number {
  if (!Array.isArray(raw)) return 0
  let count = 0
  for (const name of raw) {
    if (typeof name === 'string' && name.length > 0) count += 1
  }
  return count
}

function collectPendingHabits(raw: unknown): string[] {
  const names: string[] = []
  if (!Array.isArray(raw)) return names
  for (const name of raw) {
    if (typeof name === 'string' && name.length > 0) names.push(name)
  }
  return names
}

interface BaseSentHistory {
  /** 这个日程这一次的每个 key 对应的最近一条记录创建时刻（毫秒） */
  keyCreatedAt: Map<string, number>
  /** 没有 createdAt 又算不出时刻的旧 key，无法判断，按已经发过处理 */
  unknown: boolean
}

interface SentState {
  /** 完全相同的 key 直接算发过（汇总、习惯、节日等照旧） */
  exact: Set<string>
  /** 按「日程 id + 原日期」整理好的发过历史，每条日程只查一次 */
  eventHistory: Map<string, BaseSentHistory>
  /** 按「截止 id + 原日期」整理好的发过历史 */
  deadlineHistory: Map<string, BaseSentHistory>
  /** 每天提醒按截止 id 整理，日期挪了同钟点也不重发 */
  dailyHistory: Map<string, BaseSentHistory>
}

/** 日程 key：带这一次实际的日期、开始时间（全天写 day）和提前量。 */
export function eventReminderKey(
  eventId: string,
  originalDate: string,
  date: string,
  allDay: boolean,
  startTime: string | null,
  remindMinutes: number,
): string | null {
  const startToken = allDay ? 'day' : startTime
  if (startToken === null || startToken.length === 0) return null
  return `event:${eventId}:${originalDate}@${date}T${startToken}-${remindMinutes}`
}

/** 截止 key：日期等于原日期时照旧，挪过日期时带上实际日期。 */
export function deadlineReminderKey(
  eventId: string,
  originalDate: string,
  date: string,
): string {
  return date === originalDate
    ? `deadline:${eventId}:${originalDate}`
    : `deadline:${eventId}:${originalDate}@${date}`
}

interface ParsedEventKey {
  base: string
  old: boolean
  wallMinutes: number | null
}

function parseEventKeyParts(key: string): ParsedEventKey | null {
  if (!key.startsWith('event:')) return null
  const body = key.slice(6)
  const colon = body.indexOf(':')
  if (colon <= 0) return null
  const eventId = body.slice(0, colon)
  const rest = body.slice(colon + 1)
  const at = rest.indexOf('@')
  if (at === -1) {
    if (rest.length === 0) return null
    return { base: `${eventId}:${rest}`, old: true, wallMinutes: null }
  }
  if (at === 0) return null
  const originalDate = rest.slice(0, at)
  const scheduled = rest.slice(at + 1)
  const tIndex = scheduled.indexOf('T')
  if (tIndex <= 0) return null
  const date = scheduled.slice(0, tIndex)
  const tail = scheduled.slice(tIndex + 1)
  let startMinutes: number | null
  let remindRaw: string
  if (tail.startsWith('day-')) {
    startMinutes = 0
    remindRaw = tail.slice(4)
  } else {
    if (
      tail.length < 7 ||
      tail.charCodeAt(2) !== 58 ||
      tail.charCodeAt(5) !== 45
    ) {
      return null
    }
    startMinutes = parseMinutes(tail.slice(0, 5))
    if (startMinutes === null) return null
    remindRaw = tail.slice(6)
  }
  if (!/^-?\d+$/.test(remindRaw)) return null
  const remind = Number(remindRaw)
  if (!Number.isInteger(remind)) return null
  const day = parseDayNumber(date)
  if (day === null) return null
  return {
    base: `${eventId}:${originalDate}`,
    old: false,
    wallMinutes: day * 1440 + startMinutes - remind,
  }
}

interface ParsedDeadlineKey {
  base: string
  hasAt: boolean
  date: string
}

function parseDeadlineKeyParts(key: string): ParsedDeadlineKey | null {
  if (!key.startsWith('deadline:')) return null
  const body = key.slice(9)
  const colon = body.indexOf(':')
  if (colon <= 0) return null
  const eventId = body.slice(0, colon)
  const rest = body.slice(colon + 1)
  const at = rest.indexOf('@')
  if (at === -1) {
    if (rest.length === 0) return null
    return { base: `${eventId}:${rest}`, hasAt: false, date: rest }
  }
  if (at === 0) return null
  const originalDate = rest.slice(0, at)
  const date = rest.slice(at + 1)
  if (date.length === 0) return null
  return { base: `${eventId}:${originalDate}`, hasAt: true, date }
}

function baseHistoryFor(
  map: Map<string, BaseSentHistory>,
  base: string,
): BaseSentHistory {
  let history = map.get(base)
  if (history === undefined) {
    history = { keyCreatedAt: new Map(), unknown: false }
    map.set(base, history)
  }
  return history
}

function recordCreatedAt(
  history: BaseSentHistory,
  key: string,
  createdAt: number,
): void {
  const previous = history.keyCreatedAt.get(key)
  if (previous === undefined || createdAt > previous) {
    history.keyCreatedAt.set(key, createdAt)
  }
}

/** 和候选 key 不一样的记录里最近一条的创建时刻；同 key 重试不拿自己挡自己。 */
function latestOtherCreatedAt(
  history: BaseSentHistory,
  candidateKey: string,
): number | null {
  let latest: number | null = null
  for (const [key, createdAt] of history.keyCreatedAt) {
    if (key === candidateKey) continue
    if (latest === null || createdAt > latest) latest = createdAt
  }
  return latest
}

interface HistoryFallbacks {
  /** 纯字符串的新 key 没带 createdAt 时，用 key 里的钟点算提醒时刻 */
  eventWallInstant(wallMinutes: number): number
  /** 纯字符串的截止 key 没带 createdAt 时，用 key 里的日期算提醒时刻 */
  deadlineDateInstant(date: string): number | null
  /** 每天提醒 key 没带 createdAt 时，用 key 里那天的钟点算 */
  dailyWallInstant(date: string, time: string): number | null
}

function toSentState(
  raw: Iterable<ReminderSentKey> | undefined,
  fallbacks: HistoryFallbacks,
): SentState | null {
  if (raw === undefined || raw === null) return null
  if (
    typeof raw !== 'object' ||
    typeof (raw as { [Symbol.iterator]?: unknown })[Symbol.iterator] !==
      'function'
  ) {
    return null
  }
  const exact = new Set<string>()
  const eventHistory = new Map<string, BaseSentHistory>()
  const deadlineHistory = new Map<string, BaseSentHistory>()
  const dailyHistory = new Map<string, BaseSentHistory>()
  for (const item of raw as Iterable<unknown>) {
    let key: string | null = null
    let createdAt: number | null = null
    let retryable = false
    if (typeof item === 'string') {
      key = item
    } else if (typeof item === 'object' && item !== null) {
      const record = item as Record<string, unknown>
      if (typeof record.key === 'string') key = record.key
      if (
        typeof record.createdAt === 'number' &&
        Number.isFinite(record.createdAt)
      ) {
        createdAt = record.createdAt
      }
      if (record.retryable === true) retryable = true
    }
    if (key === null || key.length === 0) continue
    if (!retryable) exact.add(key)

    if (key.startsWith('daily:')) {
      const parsed = parseDailyReminderKey(key)
      if (parsed === null) continue
      const effective =
        createdAt !== null
          ? createdAt
          : fallbacks.dailyWallInstant(parsed.sendDate, parsed.time)
      if (effective !== null) {
        recordCreatedAt(
          baseHistoryFor(dailyHistory, parsed.eventId),
          key,
          effective,
        )
      } else if (!retryable) {
        baseHistoryFor(dailyHistory, parsed.eventId).unknown = true
      }
    } else if (key.startsWith('event:')) {
      const parsed = parseEventKeyParts(key)
      if (parsed === null) continue
      if (parsed.old) {
        if (createdAt !== null) {
          recordCreatedAt(
            baseHistoryFor(eventHistory, parsed.base),
            key,
            createdAt,
          )
        } else if (!retryable) {
          baseHistoryFor(eventHistory, parsed.base).unknown = true
        }
      } else {
        const effective =
          createdAt !== null
            ? createdAt
            : parsed.wallMinutes !== null
              ? fallbacks.eventWallInstant(parsed.wallMinutes)
              : null
        if (effective !== null) {
          recordCreatedAt(
            baseHistoryFor(eventHistory, parsed.base),
            key,
            effective,
          )
        } else if (!retryable) {
          baseHistoryFor(eventHistory, parsed.base).unknown = true
        }
      }
    } else if (key.startsWith('deadline:')) {
      const parsed = parseDeadlineKeyParts(key)
      if (parsed === null) continue
      const effective =
        createdAt !== null
          ? createdAt
          : fallbacks.deadlineDateInstant(parsed.date)
      if (effective !== null) {
        recordCreatedAt(
          baseHistoryFor(deadlineHistory, parsed.base),
          key,
          effective,
        )
      } else if (!retryable) {
        baseHistoryFor(deadlineHistory, parsed.base).unknown = true
      }
    }
  }
  return { exact, eventHistory, deadlineHistory, dailyHistory }
}

function formatDuration(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440} 天`
  if (minutes % 60 === 0) return `${minutes / 60} 小时`
  return `${minutes} 分钟`
}

function cleanSpaces(text: string): string {
  return text.replace(/[ \t]{2,}/g, ' ').trim()
}

function renderDeadlineText(
  title: string,
  daysBefore: number,
  customText: string | undefined,
  rawNote: unknown,
): string {
  const when = daysBefore === 1 ? '明天' : `${daysBefore} 天后`
  const template = customText ?? NOTIFY_TEXT_META.deadline.defaultText
  const vars = { 几天后: when, 名字: title }
  let rendered = renderNotifyTextWithNote(template, vars, rawNote)
  if (rendered.text.trim() === '') {
    rendered = renderNotifyTextWithNote(
      NOTIFY_TEXT_META.deadline.defaultText,
      vars,
      rawNote,
    )
  }
  if (findBannedWord(rendered.base) !== null) {
    return prefixIfTemplateHas(template, `📌 ${when}有一个截止`)
  }
  return rendered.text
}

function renderItemReminderText(
  title: string,
  labelBase: string,
  labelAfter: string,
  customText: string | undefined,
  rawNote: unknown,
): string {
  const template = customText ?? NOTIFY_TEXT_META.itemReminder.defaultText
  // 「{多久}后」先整个换掉，0 分钟、全天分别换成「现在」「明天」「今天」。
  const prepared = template.split('{多久}后').join(labelAfter)
  const vars = { 多久: labelBase, 名字: title }
  let rendered = renderNotifyTextWithNote(prepared, vars, rawNote)
  if (cleanSpaces(rendered.text) === '') {
    rendered = renderNotifyTextWithNote(
      NOTIFY_TEXT_META.itemReminder.defaultText.split('{多久}后').join(labelAfter),
      vars,
      rawNote,
    )
  }
  if (findBannedWord(cleanSpaces(rendered.base)) !== null) {
    return prefixIfTemplateHas(template, `⏰ ${labelAfter}有一个日程`)
  }
  return cleanSpaces(rendered.text)
}

/** 渲染课程提醒文字（课程没有备注，地点由课程带进来）。 */
export function renderCourseReminderText(
  title: string,
  location: string,
  labelBase: string,
  labelAfter: string,
  customText: string | undefined,
): string {
  const template = stripUnsupportedNotifyTokens(
    'course',
    customText ?? NOTIFY_TEXT_META.course.defaultText,
  )
  const prepared = template.split('{多久}后').join(labelAfter)
  const vars = { 多久: labelBase, 名字: title, 地点: location }
  let rendered = renderNotifyText(prepared, vars)
  if (rendered.trim() === '') {
    rendered = renderNotifyText(
      NOTIFY_TEXT_META.course.defaultText.split('{多久}后').join(labelAfter),
      vars,
    )
  }
  const text = cleanSpaces(rendered)
  if (findBannedWord(text) !== null) {
    return prefixIfTemplateHas(template, `⏰ ${labelAfter}有一节课`)
  }
  return text
}

function renderHabitText(
  names: readonly string[],
  customText: string | undefined,
): string {
  const count = names.length
  const template = customText ?? NOTIFY_TEXT_META.habit.defaultText
  const vars = { 几个: String(count), 习惯: names.join('、') }
  let text = renderNotifyText(template, vars)
  if (text.trim() === '') {
    text = renderNotifyText(NOTIFY_TEXT_META.habit.defaultText, vars)
  }
  if (findBannedWord(text) !== null) {
    text = prefixIfTemplateHas(
      template,
      `🌙 还有 ${count} 个习惯未打卡`,
    )
  }
  return text
}

function renderSummaryText(
  targetDay: number,
  items: readonly unknown[],
  courseCountRaw: unknown,
  habitsCount: number,
  summarySection: unknown,
): string {
  const courseCount =
    typeof courseCountRaw === 'number' &&
    Number.isFinite(courseCountRaw) &&
    courseCountRaw > 0
      ? Math.floor(courseCountRaw)
      : 0
  let events = 0
  let deadlinesToday = 0
  let overdue = 0
  for (const rawItem of items) {
    try {
      if (typeof rawItem !== 'object' || rawItem === null) continue
      const item = rawItem as Partial<CalendarItem>
      if (item.completed === true) continue
      if (item.kind !== 'event' && item.kind !== 'deadline') continue
      const itemDay = parseDayNumber(item.date)
      if (itemDay === null) continue
      if (item.kind === 'event') {
        if (itemDay === targetDay) {
          events += 1
        } else if (itemDay === targetDay - 1 && item.allDay === false) {
          const start = parseMinutes(item.startTime)
          const end = parseMinutes(item.endTime)
          // 结束时间 00:00 表示到零点就结束了，不算跨到第二天。
          if (start !== null && end !== null && end > 0 && end < start) {
            events += 1
          }
        }
      } else if (itemDay === targetDay) {
        deadlinesToday += 1
      } else if (
        itemDay < targetDay &&
        targetDay - itemDay <= OVERDUE_DAYS
      ) {
        overdue += 1
      }
    } catch {
      // 一条坏数据不影响整条汇总。
    }
  }

  const parts: string[] = []
  if (courseCount > 0) parts.push(`${courseCount} 节课`)
  if (events > 0) parts.push(`${events} 个日程`)
  if (deadlinesToday > 0) parts.push(`${deadlinesToday} 个截止`)
  if (overdue > 0) parts.push(`${overdue} 个过期没做`)
  if (habitsCount > 0) parts.push(`${habitsCount} 个习惯待打卡`)
  const joined = parts.join(' · ')
  const allZero = parts.length === 0
  const customText = readText('summary', summarySection)
  const template = customText ?? NOTIFY_TEXT_META.summary.defaultText
  const vars = { 今天的安排: allZero ? '没有安排' : joined }
  let text: string
  if (allZero && customText === undefined) {
    text = `${NOTIFY_TEXT_PREFIX}今天没有安排`
  } else {
    text = renderNotifyText(template, vars)
    if (text.trim() === '') {
      text = renderNotifyText(NOTIFY_TEXT_META.summary.defaultText, vars)
      if (allZero) text = `${NOTIFY_TEXT_PREFIX}今天没有安排`
    }
  }
  if (findBannedWord(text) !== null) {
    text = prefixIfTemplateHas(
      template,
      allZero ? '今天没有安排' : `今天：${joined}`,
    )
  }
  return text
}

function renderPeriodText(
  daysBefore: number,
  customText: string | undefined,
): string {
  const template = customText ?? NOTIFY_TEXT_META.period.defaultText
  const vars = { 几天: `${daysBefore} 天` }
  let text = renderNotifyText(template, vars)
  if (text.trim() === '') {
    text = renderNotifyText(NOTIFY_TEXT_META.period.defaultText, vars)
  }
  if (findBannedWord(text) !== null) {
    return prefixIfTemplateHas(
      template,
      `🌸 特殊日子预计 ${daysBefore} 天后到来`,
    )
  }
  return text
}

interface PeriodInput {
  enabled: boolean
  cycles: readonly PeriodCycle[]
  preferences: PeriodPreferences | null
}

/** 兼容分开传和成组传的写法，统一成一条特殊日子数据。 */
function readPeriodInput(input: ReminderInput): PeriodInput {
  const grouped =
    input.period !== null && typeof input.period === 'object'
      ? input.period
      : null
  const items =
    input.periodItems !== null && typeof input.periodItems === 'object'
      ? input.periodItems
      : null
  const enabled =
    typeof input.periodEnabled === 'boolean'
      ? input.periodEnabled
      : typeof grouped?.enabled === 'boolean'
        ? grouped.enabled
        : typeof items?.enabled === 'boolean'
          ? items.enabled
          : true
  const cycles = Array.isArray(input.periodCycles)
    ? input.periodCycles
    : Array.isArray(grouped?.cycles)
      ? grouped.cycles
      : []
  let preferences: PeriodPreferences | null = null
  if (input.periodPreferences !== undefined) {
    preferences = input.periodPreferences
  } else if (grouped?.preferences !== undefined) {
    preferences = grouped.preferences
  } else if (items !== null) {
    preferences = {
      cycleDays:
        typeof items.usualCycleDays === 'number'
          ? items.usualCycleDays
          : null,
      periodDays:
        typeof items.usualPeriodDays === 'number'
          ? items.usualPeriodDays
          : null,
    }
  }
  return { enabled, cycles, preferences }
}

/** 最近一条真的发出去（不是可重试失败）的特殊日子是什么时候发的。 */
function latestPeriodSentAt(
  raw: Iterable<ReminderSentKey> | undefined,
): number | null {
  if (
    raw === undefined ||
    raw === null ||
    typeof raw !== 'object' ||
    typeof (raw as { [Symbol.iterator]?: unknown })[Symbol.iterator] !==
      'function'
  ) {
    return null
  }
  let latest: number | null = null
  for (const item of raw as Iterable<unknown>) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as Record<string, unknown>
    if (typeof record.key !== 'string') continue
    if (!record.key.startsWith('period:')) continue
    if (record.retryable === true) continue
    if (typeof record.createdAt !== 'number') continue
    if (!Number.isFinite(record.createdAt)) continue
    if (latest === null || record.createdAt > latest) {
      latest = record.createdAt
    }
  }
  return latest
}

function sortDueBucket(bucket: ReminderDueItem[]): void {
  if (bucket.length <= 1) return
  bucket.sort((first, second) => {
    if (first.dueAt !== second.dueAt) return first.dueAt - second.dueAt
    if (first.key < second.key) return -1
    if (first.key > second.key) return 1
    return 0
  })
}

interface SkippedEntry {
  key: string
  priority: number
  dueAt: number
}

function emptyResult(): ReminderResult {
  return { due: [], skipped: [], message: null }
}

/**
 * 算出「现在」这一刻该给这个人发什么。
 *
 * 纯函数，不读系统时间，不抛错：坏的一条设置或一条日程只影响它自己。
 */
export function computeReminders(input: ReminderInput): ReminderResult {
  if (input === null || typeof input !== 'object') return emptyResult()
  const now = input.now
  if (typeof now !== 'number' || !Number.isFinite(now)) return emptyResult()
  const notifyRecord = asRecord(input.notify)
  if (notifyRecord === null || notifyRecord.master === false) return emptyResult()

  const rawItems: readonly unknown[] = Array.isArray(input.items)
    ? input.items
    : []
  const timeZone = resolveTimeZone(notifyRecord.tz)
  const deadlineSection = notifyRecord.deadline
  const fallbackDaysBefore = readDaysBefore(deadlineSection, 1)
  const fallbackDeadlineMinutes = readTimeMinutes(
    deadlineSection,
    DEFAULT_DEADLINE_MINUTES,
  )
  const sent = toSentState(input.sentKeys, {
    eventWallInstant: (wallMinutes) => epochAtWallMinutes(wallMinutes, timeZone),
    deadlineDateInstant: (date) => {
      const day = parseDayNumber(date)
      if (day === null) return null
      return epochAt(
        day - fallbackDaysBefore,
        fallbackDeadlineMinutes,
        timeZone,
      )
    },
    dailyWallInstant: (date, time) => {
      const day = parseDayNumber(date)
      const minutes = parseMinutes(time)
      if (day === null || minutes === null) return null
      return epochAt(day, minutes, timeZone)
    },
  })
  const todayDay = localDayNumber(now, timeZone)
  if (todayDay === null) return emptyResult()
  const yesterdayDay = todayDay - 1
  const todayDate = formatDay(todayDay)
  const yesterdayDate = formatDay(yesterdayDay)
  const lastPeriodSentAt = latestPeriodSentAt(input.sentKeys)

  const summaryDue: ReminderDueItem[] = []
  const wishDue: ReminderDueItem[] = []
  const eventDue: ReminderDueItem[] = []
  const deadlineDue: ReminderDueItem[] = []
  const habitDue: ReminderDueItem[] = []
  const periodDue: ReminderDueItem[] = []
  const holidayDue: ReminderDueItem[] = []
  const backupDue: ReminderDueItem[] = []
  const skippedEntries: SkippedEntry[] = []
  let emitted: Set<string> | null = null

  const summarySection = notifyRecord.summary
  const itemReminderSection = notifyRecord.itemReminder
  const habitSection = notifyRecord.habit
  const holidaySection = notifyRecord.holiday
  const backupSection = notifyRecord.backup
  const periodSection = notifyRecord.period
  const wishSection = notifyRecord.wish
  const sharedSummaryMinutes = readTimeMinutes(
    summarySection,
    DEFAULT_SUMMARY_MINUTES,
  )
  const wishUserId =
    typeof input.userId === 'string' && input.userId.length > 0
      ? input.userId
      : null

  // 每日汇总
  if (isSectionEnabled(summarySection)) {
    const minutes = sharedSummaryMinutes
    for (let offset = -1; offset <= 0; offset += 1) {
      const dateText = offset === -1 ? yesterdayDate : todayDate
      const key = `summary:${dateText}`
      if (sent !== null && sent.exact.has(key)) continue
      if (emitted !== null && emitted.has(key)) continue
      const dayNumber = todayDay + offset
      const dueAt = epochAt(dayNumber, minutes, timeZone)
      const lag = now - dueAt
      if (lag < 0 || lag >= LOOKBACK_MS) continue
      if (lag <= GRACE_MS) {
        const text = renderSummaryText(
          dayNumber,
          rawItems,
          input.courseCount,
          countPendingHabits(input.habitsPending),
          summarySection,
        )
        summaryDue.push({ key, kind: 'summary', dueAt, text })
        if (emitted === null) emitted = new Set<string>()
        emitted.add(key)
      } else {
        skippedEntries.push({
          key,
          priority: PRIORITY_SUMMARY,
          dueAt,
        })
        if (emitted === null) emitted = new Set<string>()
        emitted.add(key)
      }
    }
  }

  // 节日祝福：按当地日期和每日汇总的时间发；汇总关着也照样在这个时间单独发。
  if (wishUserId !== null && isSectionEnabled(wishSection)) {
    const kinds = readWishKinds(wishSection)
    const solo = input.festivalSolo === true
    for (let offset = -1; offset <= 0; offset += 1) {
      const dateText = offset === -1 ? yesterdayDate : todayDate
      const key = `wish:${dateText}`
      if (sent !== null && sent.exact.has(key)) continue
      if (emitted !== null && emitted.has(key)) continue
      const wish = pickWishForDate(wishUserId, dateText, { kinds, solo })
      if (wish === null) continue
      const dayNumber = todayDay + offset
      const dueAt = epochAt(dayNumber, sharedSummaryMinutes, timeZone)
      const lag = now - dueAt
      if (lag < 0 || lag >= LOOKBACK_MS) continue
      if (lag <= GRACE_MS) {
        wishDue.push({
          key,
          kind: 'holiday',
          dueAt,
          // 跟在每日汇总下面时不带开头；单独发时带开头。
          text:
            summaryDue.length > 0 ? wish.text : `${NOTIFY_TEXT_PREFIX}${wish.text}`,
        })
        if (emitted === null) emitted = new Set<string>()
        emitted.add(key)
      } else {
        skippedEntries.push({
          key,
          priority: PRIORITY_WISH,
          dueAt,
        })
        if (emitted === null) emitted = new Set<string>()
        emitted.add(key)
      }
    }
  }

  // 单独提醒（只有日程）
  if (isSectionEnabled(itemReminderSection)) {
    for (const rawItem of rawItems) {
      try {
        if (typeof rawItem !== 'object' || rawItem === null) continue
        const item = rawItem as Partial<CalendarItem>
        if (item.kind !== 'event' || item.completed === true) continue
        if (
          typeof item.eventId !== 'string' ||
          item.eventId.length === 0 ||
          typeof item.originalDate !== 'string' ||
          item.originalDate.length === 0 ||
          typeof item.date !== 'string' ||
          item.date.length === 0 ||
          typeof item.title !== 'string'
        ) {
          continue
        }
        const remind = item.remindMinutes
        if (typeof remind !== 'number' || !Number.isInteger(remind)) {
          continue
        }
        const itemDay = parseDayNumber(item.date)
        if (itemDay === null) continue

        let dueAt: number
        let labelBase: string
        let labelAfter: string
        let startMinutes = 0
        if (item.allDay === true) {
          if (remind < ALL_DAY_REMINDER_MIN || remind > ALL_DAY_REMINDER_MAX) {
            continue
          }
          dueAt = epochAtWithOffset(itemDay, 0, -remind, timeZone)
          if (remind > 0) {
            labelBase = '明天'
            labelAfter = '明天'
          } else {
            labelBase = '今天'
            labelAfter = '今天'
          }
        } else {
          if (remind < 0 || remind > ALL_DAY_REMINDER_MAX) continue
          const parsedStart = parseMinutes(item.startTime)
          if (parsedStart === null) continue
          startMinutes = parsedStart
          if (remind === 1440) {
            // 「1 天前」是前一天同一个钟点，按墙上时间减。
            dueAt = epochAtWithOffset(
              itemDay,
              startMinutes,
              -remind,
              timeZone,
            )
          } else {
            // 其余提前量从开始那一刻按真实经过的秒数往前减（夏令时换钟点也对）。
            const startAt = epochAt(itemDay, startMinutes, timeZone)
            dueAt = startAt - remind * MINUTE_MS
          }
          if (remind === 0) {
            labelBase = '现在'
            labelAfter = '现在'
          } else {
            labelBase = formatDuration(remind)
            labelAfter = `${labelBase}后`
          }
        }

        const key = eventReminderKey(
          item.eventId,
          item.originalDate,
          item.date,
          item.allDay === true,
          item.allDay === true ? null : (item.startTime ?? null),
          remind,
        )
        if (key === null) continue
        if (sent !== null) {
          if (sent.exact.has(key)) continue
          const history = sent.eventHistory.get(
            `${item.eventId}:${item.originalDate}`,
          )
          if (history !== undefined) {
            if (history.unknown) continue
            const latest = latestOtherCreatedAt(history, key)
            if (latest !== null && dueAt <= latest) continue
          }
        }
        if (emitted !== null && emitted.has(key)) continue

        const lag = now - dueAt
        if (lag < 0 || lag >= LOOKBACK_MS) continue
        if (lag <= GRACE_MS) {
          const text = renderItemReminderText(
            item.title,
            labelBase,
            labelAfter,
            readText('itemReminder', itemReminderSection),
            item.note,
          )
          eventDue.push({ key, kind: 'event', dueAt, text })
          if (emitted === null) emitted = new Set<string>()
          emitted.add(key)
        } else {
          skippedEntries.push({
            key,
            priority: PRIORITY_EVENT,
            dueAt,
          })
          if (emitted === null) emitted = new Set<string>()
          emitted.add(key)
        }
      } catch {
        // 坏的一条日程只影响它自己。
      }
    }
  }

  // 每天提醒，直到截止：只看「全部提醒」总开关，不受统一「截止日期」开关影响。
  const dailyGroups = new Map<string, CalendarItem[]>()
  for (const rawItem of rawItems) {
    try {
      if (typeof rawItem !== 'object' || rawItem === null) continue
      const item = rawItem as Partial<CalendarItem>
      if (item.kind !== 'deadline') continue
      if (
        typeof item.eventId !== 'string' ||
        item.eventId.length === 0 ||
        typeof item.originalDate !== 'string' ||
        item.originalDate.length === 0 ||
        typeof item.date !== 'string' ||
        item.date.length === 0 ||
        typeof item.title !== 'string'
      ) {
        continue
      }
      if (decodeDailyReminder(item.remindMinutes) === null) continue
      if (parseDayNumber(item.date) === null) continue
      const list = dailyGroups.get(item.eventId) ?? []
      list.push(item as CalendarItem)
      dailyGroups.set(item.eventId, list)
    } catch {
      // 坏的一条截止只影响它自己。
    }
  }
  for (const [eventId, group] of dailyGroups) {
    try {
      const selected = pickDailyReminderOccurrence(group, todayDate)
      if (selected === null) continue
      const decoded = decodeDailyReminder(selected.remindMinutes)
      if (decoded === null) continue
      if (
        typeof selected.eventId !== 'string' ||
        typeof selected.originalDate !== 'string' ||
        typeof selected.date !== 'string' ||
        typeof selected.title !== 'string'
      ) {
        continue
      }
      const schedule = dailyReminderSchedule({
        deadlineDate: selected.date,
        deadlineTime: selected.startTime,
        value: selected.remindMinutes,
        now,
        timeZone,
      })
      const sendDates = [...schedule.dates]
      if (
        schedule.scheduledToday &&
        !sendDates.includes(todayDate)
      ) {
        sendDates.unshift(todayDate)
      }
      for (const sendDate of sendDates) {
        const sendDay = parseDayNumber(sendDate)
        if (sendDay === null) continue
        const dueAt = epochAt(sendDay, decoded.minuteOfDay, timeZone)
        const key = dailyReminderKey(
          selected.eventId,
          selected.originalDate,
          sendDate,
          decoded.time,
        )
        if (sent !== null) {
          if (sent.exact.has(key)) continue
          const history = sent.dailyHistory.get(eventId)
          if (history !== undefined) {
            if (history.unknown) continue
            const latest = latestOtherCreatedAt(history, key)
            if (latest !== null && dueAt <= latest) continue
          }
        }
        if (emitted !== null && emitted.has(key)) continue
        const lag = now - dueAt
        if (lag < 0 || lag >= LOOKBACK_MS) continue
        // 截止过了就不再发：补发只到「提醒时刻后 10 分钟」和「截止时刻」里早的那个。
        const deadlineMinutes = parseMinutes(selected.startTime) ?? (23 * 60 + 59)
        const deadlineDay = parseDayNumber(selected.date)
        const deadlineAt =
          deadlineDay === null
            ? dueAt + GRACE_MS
            : epochAt(deadlineDay, deadlineMinutes, timeZone)
        const catchupEnd =
          sendDate === selected.date
            ? Math.min(dueAt + GRACE_MS, deadlineAt)
            : dueAt + GRACE_MS
        if (now <= catchupEnd) {
          const text = renderDailyReminderText({
            title: selected.title,
            note: selected.note,
            sendDate,
            deadlineDate: selected.date,
            deadlineTime: selected.startTime,
            customText: readText('deadline', deadlineSection),
          })
          deadlineDue.push({ key, kind: 'deadline', dueAt, text })
          if (emitted === null) emitted = new Set<string>()
          emitted.add(key)
        } else {
          skippedEntries.push({
            key,
            priority: PRIORITY_DEADLINE,
            dueAt,
          })
          if (emitted === null) emitted = new Set<string>()
          emitted.add(key)
        }
      }
    } catch {
      // 坏的一条截止只影响它自己。
    }
  }

  // 截止日期（统一那次）
  if (isSectionEnabled(deadlineSection)) {
    const daysBefore = readDaysBefore(deadlineSection, 1)
    const minutes = readTimeMinutes(deadlineSection, DEFAULT_DEADLINE_MINUTES)
    for (const rawItem of rawItems) {
      try {
        if (typeof rawItem !== 'object' || rawItem === null) continue
        const item = rawItem as Partial<CalendarItem>
        if (item.kind !== 'deadline' || item.completed === true) continue
        if (
          typeof item.eventId !== 'string' ||
          item.eventId.length === 0 ||
          typeof item.originalDate !== 'string' ||
          item.originalDate.length === 0 ||
          typeof item.date !== 'string' ||
          item.date.length === 0 ||
          typeof item.title !== 'string'
        ) {
          continue
        }
        // 这一条开了每天提醒，就不再发统一的那次。
        if (decodeDailyReminder(item.remindMinutes) !== null) continue
        const itemDay = parseDayNumber(item.date)
        if (itemDay === null) continue
        const key = deadlineReminderKey(
          item.eventId,
          item.originalDate,
          item.date,
        )
        const dueAt = epochAt(itemDay - daysBefore, minutes, timeZone)
        if (sent !== null) {
          if (sent.exact.has(key)) continue
          const history = sent.deadlineHistory.get(
            `${item.eventId}:${item.originalDate}`,
          )
          if (history !== undefined) {
            if (history.unknown) continue
            const latest = latestOtherCreatedAt(history, key)
            if (latest !== null && dueAt <= latest) continue
          }
        }
        if (emitted !== null && emitted.has(key)) continue
        const lag = now - dueAt
        if (lag < 0 || lag >= LOOKBACK_MS) continue
        if (lag <= GRACE_MS) {
          const text = renderDeadlineText(
            item.title,
            daysBefore,
            readText('deadline', deadlineSection),
            item.note,
          )
          deadlineDue.push({ key, kind: 'deadline', dueAt, text })
          if (emitted === null) emitted = new Set<string>()
          emitted.add(key)
        } else {
          skippedEntries.push({
            key,
            priority: PRIORITY_DEADLINE,
            dueAt,
          })
          if (emitted === null) emitted = new Set<string>()
          emitted.add(key)
        }
      } catch {
        // 坏的一条截止只影响它自己。
      }
    }
  }

  // 打卡
  if (isSectionEnabled(habitSection)) {
    const minutes = readTimeMinutes(habitSection, DEFAULT_HABIT_MINUTES)
    for (let offset = -1; offset <= 0; offset += 1) {
      const dateText = offset === -1 ? yesterdayDate : todayDate
      const key = `habit:${dateText}`
      if (sent !== null && sent.exact.has(key)) continue
      if (emitted !== null && emitted.has(key)) continue
      const dayNumber = todayDay + offset
      const dueAt = epochAt(dayNumber, minutes, timeZone)
      const lag = now - dueAt
      if (lag < 0 || lag >= LOOKBACK_MS) continue
      const pendingCount = countPendingHabits(input.habitsPending)
      if (pendingCount === 0) continue
      if (lag <= GRACE_MS) {
        const names = collectPendingHabits(input.habitsPending)
        const text = renderHabitText(names, readText('habit', habitSection))
        habitDue.push({ key, kind: 'habit', dueAt, text })
        if (emitted === null) emitted = new Set<string>()
        emitted.add(key)
      } else {
        skippedEntries.push({
          key,
          priority: PRIORITY_HABIT,
          dueAt,
        })
        if (emitted === null) emitted = new Set<string>()
        emitted.add(key)
      }
    }
  }

  // 特殊日子：预计下次来的日子前 N 天，和每日汇总同一时间发；汇总关着也照样发。
  // 预测只走 predictPeriod（带上用户填的天数），今天按这个人的时区算。
  if (isSectionEnabled(periodSection)) {
    try {
      const periodInput = readPeriodInput(input)
      if (periodInput.enabled && periodInput.cycles.length > 0) {
        const status = periodStatus(
          periodInput.cycles,
          todayDate,
          periodInput.preferences,
        )
        const prediction = predictPeriod(
          periodInput.cycles,
          todayDate,
          periodInput.preferences,
        )
        // 已经来了还没走、一次都没记过、超过 60 天先不预测、预计日子已经过了都不发。
        if (
          status.kind !== 'during' &&
          prediction !== null &&
          prediction.nextStart >= todayDate
        ) {
          const daysBefore = readDaysBefore(periodSection, 2)
          const key = `period:${prediction.nextStart}`
          const targetDay = parseDayNumber(prediction.nextStart)
          if (
            targetDay !== null &&
            !(sent !== null && sent.exact.has(key)) &&
            !(emitted !== null && emitted.has(key))
          ) {
            const dueAt = epochAt(
              targetDay - daysBefore,
              sharedSummaryMinutes,
              timeZone,
            )
            const lag = now - dueAt
            if (lag >= 0 && lag < LOOKBACK_MS) {
              // 改了记录、预计日子变了：离上一条真的发出去的特殊日子不到 3 天先不再发。
              const coolingDown =
                lastPeriodSentAt !== null &&
                now - lastPeriodSentAt < PERIOD_COOLDOWN_MS
              if (!coolingDown) {
                if (lag <= GRACE_MS) {
                  const text = renderPeriodText(
                    daysBefore,
                    readText('period', periodSection),
                  )
                  periodDue.push({ key, kind: 'period', dueAt, text })
                  if (emitted === null) emitted = new Set<string>()
                  emitted.add(key)
                } else {
                  skippedEntries.push({
                    key,
                    priority: PRIORITY_PERIOD,
                    dueAt,
                  })
                  if (emitted === null) emitted = new Set<string>()
                  emitted.add(key)
                }
              }
            }
          }
        }
      }
    } catch {
      // 坏的一条周期记录只影响它自己。
    }
  }

  // 更新放假安排：每年 12 月 1 日，时间跟每日汇总一样；汇总关着也照样发。
  if (isSectionEnabled(holidaySection)) {
    for (let offset = -1; offset <= 0; offset += 1) {
      const dateText = offset === -1 ? yesterdayDate : todayDate
      if (dateText.slice(5) !== '12-01') continue
      const key = `holiday-data:${dateText.slice(0, 4)}`
      if (sent !== null && sent.exact.has(key)) continue
      if (emitted !== null && emitted.has(key)) continue
      const dayNumber = todayDay + offset
      const dueAt = epochAt(dayNumber, sharedSummaryMinutes, timeZone)
      const lag = now - dueAt
      if (lag < 0 || lag >= LOOKBACK_MS) continue
      if (lag <= GRACE_MS) {
        holidayDue.push({
          key,
          kind: 'holiday',
          dueAt,
          text: HOLIDAY_TEXT,
        })
        if (emitted === null) emitted = new Set<string>()
        emitted.add(key)
      } else {
        skippedEntries.push({
          key,
          priority: PRIORITY_HOLIDAY,
          dueAt,
        })
        if (emitted === null) emitted = new Set<string>()
        emitted.add(key)
      }
    }
  }

  // 备份：每月 1 日；备份功能还没做，backupReady 为 false 时不发。
  if (input.backupReady === true && isSectionEnabled(backupSection)) {
    for (let offset = -1; offset <= 0; offset += 1) {
      const dateText = offset === -1 ? yesterdayDate : todayDate
      if (dateText.slice(8) !== '01') continue
      const key = `backup:${dateText.slice(0, 7)}`
      if (sent !== null && sent.exact.has(key)) continue
      if (emitted !== null && emitted.has(key)) continue
      const dayNumber = todayDay + offset
      const dueAt = epochAt(dayNumber, sharedSummaryMinutes, timeZone)
      const lag = now - dueAt
      if (lag < 0 || lag >= LOOKBACK_MS) continue
      if (lag <= GRACE_MS) {
        backupDue.push({
          key,
          kind: 'backup',
          dueAt,
          text: BACKUP_TEXT,
        })
        if (emitted === null) emitted = new Set<string>()
        emitted.add(key)
      } else {
        skippedEntries.push({
          key,
          priority: PRIORITY_BACKUP,
          dueAt,
        })
        if (emitted === null) emitted = new Set<string>()
        emitted.add(key)
      }
    }
  }

  sortDueBucket(summaryDue)
  sortDueBucket(wishDue)
  sortDueBucket(eventDue)
  sortDueBucket(deadlineDue)
  sortDueBucket(habitDue)
  sortDueBucket(periodDue)
  sortDueBucket(holidayDue)
  sortDueBucket(backupDue)
  const due: ReminderDueItem[] = [
    ...summaryDue,
    ...wishDue,
    ...eventDue,
    ...deadlineDue,
    ...habitDue,
    ...periodDue,
    ...holidayDue,
    ...backupDue,
  ]

  skippedEntries.sort((first, second) => {
    if (first.priority !== second.priority) {
      return first.priority - second.priority
    }
    if (first.dueAt !== second.dueAt) return first.dueAt - second.dueAt
    if (first.key < second.key) return -1
    if (first.key > second.key) return 1
    return 0
  })
  const skipped = skippedEntries.map((entry) => entry.key)
  const message =
    due.length === 0
      ? null
      : mergeNotifyLines(due.map((item) => item.text)).join('\n')
  return { due, skipped, message }
}

/**
 * 告诉调用方用 expandCalendar 展开哪几天才够用（含首尾）。
 *
 * - 最早：补发窗口会看昨天，所以至少昨天；每日汇总开着时，补发昨天的汇总
 *   还要数昨天以前最近 30 天的过期截止，最早是今天往前 31 天。
 * - 最晚：今天；截止提醒往前数 N 天，最晚要展开到「今天 + N」；
 *   日程单独提醒最多提前 1 天（全天前一天、定时提前 1440 分钟），要展开到明天。
 */
export function reminderDateRange(
  now: number,
  notify: Notify,
): ReminderDateRange {
  const safeNow =
    typeof now === 'number' && Number.isFinite(now) ? now : 0
  const notifyRecord = asRecord(notify)
  const timeZone = resolveTimeZone(notifyRecord?.tz)
  const todayDay =
    localDayNumber(safeNow, timeZone) ?? parseDayNumber('1970-01-01') ?? 0
  if (notifyRecord === null || notifyRecord.master === false) {
    const dateText = formatDay(todayDay)
    return { from: dateText, to: dateText }
  }

  let fromDay = todayDay - 1
  let toDay = todayDay
  if (isSectionEnabled(notifyRecord.summary)) {
    fromDay = Math.min(fromDay, todayDay - (OVERDUE_DAYS + 1))
  }
  if (isSectionEnabled(notifyRecord.deadline)) {
    const daysBefore = readDaysBefore(notifyRecord.deadline, 1)
    toDay = Math.max(toDay, todayDay + daysBefore)
  }
  if (isSectionEnabled(notifyRecord.itemReminder)) {
    toDay = Math.max(toDay, todayDay + 1)
  }
  return { from: formatDay(fromDay), to: formatDay(toDay) }
}
