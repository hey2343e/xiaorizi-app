/**
 * 截止的「每天提醒，直到截止」纯函数（界面和定时任务共用）。
 *
 * 存法：沿用 events.remind_minutes。空 = 关着；开着 =
 * 提前天数 × 1440 + 当天第几分钟。提前天数只能是 3、7、30、366
 * （366 表示「现在就开始」）。例：现在就开始、20:00 = 366 * 1440 + 1200。
 * 日程自己的提醒范围（−1439 到 1440）和这四段不重叠。
 */

import {
  addDays,
  formatTime,
  isValidDateString,
  parseDateParts,
  parseTimeParts,
} from './dateTime.ts'
import {
  NOTIFY_TEXT_META,
  NOTIFY_TEXT_PREFIX,
  ensureNotifyTextPrefix,
  findBannedWord,
  renderNotifyTextWithNote,
} from './notifyText.ts'
import {
  DEFAULT_TIME_ZONE,
  isValidTimeZone,
  zonedDateTimeToInstant,
  zonedLocalDateTime,
} from './timezone.ts'

export const DAILY_REMINDER_START_DAYS = [3, 7, 30, 366] as const
export type DailyReminderStartDays =
  (typeof DAILY_REMINDER_START_DAYS)[number]
/** 366 天表示「现在就开始」。 */
export const DAILY_REMINDER_START_NOW = 366
export const DAILY_REMINDER_MIN_MINUTES = 0
export const DAILY_REMINDER_MAX_MINUTES = 1439

const MINUTES_PER_DAY = 1440
const DAILY_REMINDER_MAX_LEAD_DAYS = 366
const MS_PER_MINUTE = 60 * 1000
const GRACE_MS = 10 * MS_PER_MINUTE
const LOOKBACK_MS = 24 * 60 * MS_PER_MINUTE

export interface DecodedDailyReminder {
  /** 提前天数；366 表示现在就开始 */
  startDays: DailyReminderStartDays
  /** 当天第几分钟（0–1439） */
  minuteOfDay: number
  /** HH:mm */
  time: string
}

function isStartDays(value: number): value is DailyReminderStartDays {
  return (DAILY_REMINDER_START_DAYS as readonly number[]).includes(value)
}

/** 分钟数是不是合法的「每天提醒」取值。 */
export function isValidDailyReminderValue(value: unknown): boolean {
  if (typeof value !== 'number' || !Number.isInteger(value)) return false
  if (value < DAILY_REMINDER_START_DAYS[0] * MINUTES_PER_DAY) return false
  const startDays = Math.floor(value / MINUTES_PER_DAY)
  if (!isStartDays(startDays)) return false
  const minuteOfDay = value - startDays * MINUTES_PER_DAY
  return (
    minuteOfDay >= DAILY_REMINDER_MIN_MINUTES &&
    minuteOfDay <= DAILY_REMINDER_MAX_MINUTES
  )
}

/** 编码：提前天数（3/7/30/366）+ 当天第几分钟 → remind_minutes。 */
export function encodeDailyReminderFromMinutes(
  startDays: number,
  minuteOfDay: number,
): number {
  if (!isStartDays(startDays)) {
    throw new RangeError('提前天数只能是 3、7、30 或 366')
  }
  if (
    !Number.isInteger(minuteOfDay) ||
    minuteOfDay < DAILY_REMINDER_MIN_MINUTES ||
    minuteOfDay > DAILY_REMINDER_MAX_MINUTES
  ) {
    throw new RangeError('提醒钟点不在可选范围里')
  }
  return startDays * MINUTES_PER_DAY + minuteOfDay
}

/** 编码：提前天数（3/7/30/366）+ 时间 HH:mm → remind_minutes。 */
export function encodeDailyReminder(
  startDays: number,
  time: string,
): number {
  const parts = parseTimeParts(time)
  if (!parts) throw new RangeError('时间格式应为 HH:mm')
  return encodeDailyReminderFromMinutes(
    startDays,
    parts.hour * 60 + parts.minute,
  )
}

/** 解码；空、不是整数、不在四段里都当关着（返回 null，不抛错）。 */
export function decodeDailyReminder(
  value: unknown,
): DecodedDailyReminder | null {
  if (!isValidDailyReminderValue(value)) return null
  const numeric = value as number
  const startDays = Math.floor(numeric / MINUTES_PER_DAY)
  if (!isStartDays(startDays)) return null
  const minuteOfDay = numeric - startDays * MINUTES_PER_DAY
  return {
    startDays,
    minuteOfDay,
    time: formatTime(
      Math.floor(minuteOfDay / 60),
      minuteOfDay % 60,
    ),
  }
}

export interface DailyReminderSchedule {
  /** 解码结果；关着或取值不对时是 null */
  decoded: DecodedDailyReminder | null
  /** 当地今天 */
  todayDate: string
  /** 按设置算的第一天（可能早于今天，也可能在今天以后） */
  startDate: string | null
  /** 从今天起（含今天，若今天的钟点还没过）还会发的日子，按日期升序 */
  dates: string[]
  /** 还会发的第一天；一条都没有时 null */
  firstDate: string | null
  /** 从今天起还会发几条 */
  count: number
  /** 今天发不发 */
  sendsToday: boolean
  /** 按日期和钟点规则今天本来有没有这一条（不管现在是不是已经过了钟点）；发送时补发/跳过要用 */
  scheduledToday: boolean
  /** 截止当天发不发（发钟点早于截止钟点才发） */
  sendsOnDeadlineDay: boolean
}

function dayNumber(date: string): number | null {
  const parts = parseDateParts(date)
  if (!parts) return null
  return Math.round(
    Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000,
  )
}

function diffDays(first: string, second: string): number | null {
  const a = dayNumber(first)
  const b = dayNumber(second)
  if (a === null || b === null) return null
  return a - b
}

function laterDate(first: string, second: string): string {
  return first >= second ? first : second
}

function safeTimeZone(timeZone: unknown): string {
  return typeof timeZone === 'string' && isValidTimeZone(timeZone)
    ? timeZone
    : DEFAULT_TIME_ZONE
}

function normalizeDeadlineTime(value: unknown): string {
  if (typeof value === 'string') {
    const parts = parseTimeParts(value)
    if (parts) {
      return formatTime(parts.hour, parts.minute)
    }
  }
  return '23:59'
}

function emptySchedule(
  todayDate: string,
  decoded: DecodedDailyReminder | null,
): DailyReminderSchedule {
  return {
    decoded,
    todayDate,
    startDate: null,
    dates: [],
    firstDate: null,
    count: 0,
    sendsToday: false,
    scheduledToday: false,
    sendsOnDeadlineDay: false,
  }
}

/**
 * 算出「还会发的那几天」。
 *
 * - 从开始那天到截止那天每天到点一条，截止当天也发；
 * - 发的钟点等于或晚于截止的钟点，截止当天不发；
 * - 「现在就开始」没有起点，但离截止超过 366 天的从提前 366 天开始；
 * - 今天的钟点已经过了，从明天开始数；
 * - 过了截止不再发。
 */
export function dailyReminderSchedule(params: {
  deadlineDate: string
  deadlineTime: string | null | undefined
  value: number | null | undefined
  now: number
  timeZone: string
}): DailyReminderSchedule {
  const timeZone = safeTimeZone(params.timeZone)
  const now =
    typeof params.now === 'number' && Number.isFinite(params.now)
      ? params.now
      : 0
  const todayClock = zonedLocalDateTime(now, timeZone)
  const todayDate = todayClock.date
  const decoded = decodeDailyReminder(params.value)
  if (decoded === null) return emptySchedule(todayDate, null)
  if (!isValidDateString(params.deadlineDate)) {
    return emptySchedule(todayDate, decoded)
  }

  const deadlineDate = params.deadlineDate
  const deadlineTime = normalizeDeadlineTime(params.deadlineTime)
  const deadlineClock = parseTimeParts(deadlineTime)
  if (!deadlineClock) return emptySchedule(todayDate, decoded)
  const deadlineMinutes = deadlineClock.hour * 60 + deadlineClock.minute

  let startDate: string
  if (decoded.startDays === DAILY_REMINDER_START_NOW) {
    const earliest = addDays(
      deadlineDate,
      -DAILY_REMINDER_MAX_LEAD_DAYS,
    )
    startDate = laterDate(todayDate, earliest)
  } else {
    startDate = addDays(deadlineDate, -decoded.startDays)
  }

  if (startDate > deadlineDate) {
    return emptySchedule(todayDate, decoded)
  }

  const deadlineEligible = decoded.minuteOfDay < deadlineMinutes
  const sendsOnDeadlineDay =
    deadlineEligible && deadlineDate >= todayDate
  const todayInRange =
    todayDate >= startDate && todayDate <= deadlineDate
  const scheduledToday =
    todayInRange && (todayDate !== deadlineDate || deadlineEligible)
  let todayDueAt: number | null = null
  if (scheduledToday) {
    todayDueAt = zonedDateTimeToInstant(
      todayDate,
      decoded.time,
      timeZone,
    )
  }
  // 弹窗和定时任务用同一个判断：刚过提醒钟点 10 分钟以内的今天还算；
  // 截止时刻过了就不算。
  const deadlineAtToday =
    todayDate === deadlineDate
      ? zonedDateTimeToInstant(todayDate, deadlineTime, timeZone)
      : Number.POSITIVE_INFINITY
  const todaySkipped =
    scheduledToday &&
    todayDueAt !== null &&
    now > Math.min(todayDueAt + GRACE_MS, deadlineAtToday)

  const dates: string[] = []
  let cursor = laterDate(startDate, todayDate)
  while (cursor <= deadlineDate) {
    if (cursor === deadlineDate && !deadlineEligible) break
    if (cursor === todayDate && todaySkipped) {
      cursor = addDays(cursor, 1)
      continue
    }
    dates.push(cursor)
    cursor = addDays(cursor, 1)
  }
  return {
    decoded,
    todayDate,
    startDate,
    dates,
    firstDate: dates[0] ?? null,
    count: dates.length,
    sendsToday: dates[0] === todayDate,
    scheduledToday,
    sendsOnDeadlineDay,
  }
}

export interface DailyReminderOccurrenceLike {
  kind?: string
  eventId?: string
  originalDate?: string
  date: string
  startTime?: string | null
  remindMinutes: number | null
  completed?: boolean
}

/**
 * 从一个系列的一串截止里挑出现在该提醒的那一次：
 * 只看今天起、开着每天提醒、最近的那一次。那一次勾了就停，不跳过它找下一次；
 * 等它的日子过了（第二天起），它不在「今天起」里，才轮到下一次。
 * 删掉的那一次本来就不在展开结果里，自然跳过。
 */
export function pickDailyReminderOccurrence<T extends DailyReminderOccurrenceLike>(
  occurrences: readonly T[],
  todayDate: string,
): T | null {
  if (!isValidDateString(todayDate)) return null
  let picked: T | null = null
  for (const item of occurrences) {
    if (typeof item !== 'object' || item === null) continue
    if (item.kind !== undefined && item.kind !== 'deadline') continue
    if (typeof item.date !== 'string' || !isValidDateString(item.date)) {
      continue
    }
    if (item.date < todayDate) continue
    if (!isValidDailyReminderValue(item.remindMinutes)) continue
    if (
      picked === null ||
      item.date < picked.date ||
      (item.date === picked.date &&
        (item.originalDate ?? '') < (picked.originalDate ?? ''))
    ) {
      picked = item
    }
  }
  if (picked === null) return null
  if (picked.completed === true) return null
  return picked
}

/** 每天提醒的去重 key：daily:{日程id}:{原日期}@{发的那天}T{HH:mm} */
export function dailyReminderKey(
  eventId: string,
  originalDate: string,
  sendDate: string,
  time: string,
): string {
  return `daily:${eventId}:${originalDate}@${sendDate}T${time}`
}

export interface ParsedDailyReminderKey {
  eventId: string
  originalDate: string
  sendDate: string
  time: string
}

export function parseDailyReminderKey(
  key: string,
): ParsedDailyReminderKey | null {
  if (typeof key !== 'string' || !key.startsWith('daily:')) return null
  const body = key.slice(6)
  const colon = body.indexOf(':')
  if (colon <= 0) return null
  const eventId = body.slice(0, colon)
  const rest = body.slice(colon + 1)
  const at = rest.indexOf('@')
  if (at <= 0) return null
  const originalDate = rest.slice(0, at)
  const tail = rest.slice(at + 1)
  const tIndex = tail.indexOf('T')
  if (tIndex <= 0) return null
  const sendDate = tail.slice(0, tIndex)
  const time = tail.slice(tIndex + 1)
  if (!isValidDateString(originalDate) || !isValidDateString(sendDate)) {
    return null
  }
  if (parseTimeParts(time) === null) return null
  return { eventId, originalDate, sendDate, time }
}

/** 某一天发的文字里 {几天后} 换成什么。 */
export function dailyReminderWhenLabel(
  sendDate: string,
  deadlineDate: string,
  deadlineTime: string | null | undefined,
): string {
  const days = diffDays(deadlineDate, sendDate)
  if (days === null) return ''
  if (days > 1) return `${days} 天后`
  if (days === 1) return '明天'
  return `今天 ${normalizeDeadlineTime(deadlineTime)} `
}

/** 某一天发的文字；用「截止日期」那条的文字（自己写过的也一样），备注照旧。 */
export function renderDailyReminderText(params: {
  title: string
  note?: unknown
  sendDate: string
  deadlineDate: string
  deadlineTime: string | null | undefined
  /** 自己写的「截止日期」文字；不传用默认 */
  customText?: string
}): string {
  const when = dailyReminderWhenLabel(
    params.sendDate,
    params.deadlineDate,
    params.deadlineTime,
  )
  const template =
    params.customText ?? NOTIFY_TEXT_META.deadline.defaultText
  const vars = { 几天后: when, 名字: params.title }
  let rendered = renderNotifyTextWithNote(template, vars, params.note)
  if (rendered.text.trim() === '') {
    rendered = renderNotifyTextWithNote(
      NOTIFY_TEXT_META.deadline.defaultText,
      vars,
      params.note,
    )
  }
  if (findBannedWord(rendered.base) !== null) {
    const fallback = `📌 ${when}有一个截止`
    return template.includes(NOTIFY_TEXT_PREFIX)
      ? ensureNotifyTextPrefix(fallback)
      : fallback
  }
  return rendered.text
}

/** 给定时时刻算某天发提醒的时刻；界面和定时任务都可以用。 */
export function dailyReminderDueAt(
  sendDate: string,
  time: string,
  timeZone: string,
): number {
  return zonedDateTimeToInstant(
    sendDate,
    time,
    safeTimeZone(timeZone),
  )
}

/** 还在 10 分钟补发窗口内、超过 10 分钟到 24 小时算迟到。 */
export function isDailyReminderLate(dueAt: number, now: number): boolean {
  const lag = now - dueAt
  return lag > GRACE_MS && lag < LOOKBACK_MS
}
