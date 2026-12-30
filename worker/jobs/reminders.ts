// 定时任务：每分钟按每个人的设置算一次该发哪些提醒，合并后走现有推送通道发出。
// 先用便宜的预筛挑出真的到点的人：只展开碰上的日程/截止；
// 汇总一次最多全算 2 人，单独提醒或截止一次最多 10 人；查询尽量合并、批量做。
import {
  DEFAULT_NOTIFY,
  parseNotify,
  type Notify,
} from '../../shared/schemas/notify.ts'
import {
  parsePeriodItems,
  type PeriodItems,
} from '../../shared/schemas/period-items.ts'
import { parseJsonValue } from '../../shared/schemas/parse.ts'
import { parseEffects } from '../../shared/schemas/effects.ts'
import {
  ALL_DAY_REMINDER_MAX,
  ALL_DAY_REMINDER_MIN,
  type EventKind,
} from '../../shared/schemas/event.ts'
import type { PushLogKind } from '../../shared/schemas/push.ts'
import {
  expandCalendar,
  type CalendarItem,
  type CalendarEventSource,
  type CalendarOverrideSource,
} from '../../shared/logic/calendarItems.ts'
import {
  computeReminders,
  deadlineReminderKey,
  eventReminderKey,
  reminderDateRange,
  type ReminderInput,
  type ReminderSentKey,
} from '../../shared/logic/reminders.ts'
import type { PeriodCycle } from '../../shared/logic/period.ts'
import {
  isValidDailyReminderValue,
  parseDailyReminderKey,
} from '../../shared/logic/dailyReminder.ts'
import { hasWishFestival } from '../../shared/logic/wish.ts'
import type { RecurrenceRule } from '../../shared/logic/recurrence.ts'
import {
  DEFAULT_TIME_ZONE,
  shiftLocalDate,
  zonedDateTimeToInstant,
  zonedLocalDateTime,
} from '../../shared/logic/timezone.ts'
import {
  findBannedWord,
  NOTIFY_TEXT_PREFIX,
} from '../../shared/logic/notifyText.ts'
import {
  batchRaw,
  queryRaw,
  type Database,
} from '../platform/db.ts'
import {
  importEncryptionKey,
  type PreparedEncryptionKey,
} from '../platform/crypto.ts'
import { newUuidV7 } from '../platform/id.ts'
import type { AssistantPushConfig } from '../platform/secrets.ts'
import {
  deliver,
  parsePushLogItems,
  pushLogFailedCanRetry,
  type PushServiceDeps,
} from '../services/push/service.ts'
import type { FetchLike } from '../services/push/http.ts'
import { RequestBudget } from './requestBudget.ts'

export const MAX_SUMMARY_USERS = 2
export const MAX_OTHER_USERS = 10
/** 一个人的提醒最多会用到 4 个对外请求，额度不够就整分钟先不碰他。 */
export const MAX_REQUESTS_PER_USER = 4
// 特殊日子要按上一条发出时间判 3 天内不再发；原来的查询一并看 72 小时，不多查一次。
const LOG_LOOKBACK_MS = 72 * 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
const GRACE_MINUTES = 10
const LATE_SKIP_MINUTES = 60
const LATE_SKIP_MS = LATE_SKIP_MINUTES * MINUTE_MS
const PERIOD_RECENT_CYCLES = 13
const DEFAULT_SUMMARY_MINUTES = 7 * 60 + 30
const DEFAULT_DEADLINE_MINUTES = 20 * 60
const DEFAULT_HABIT_MINUTES = 21 * 60
const BANNED_TITLE_REPLACEMENT = '打开小日子看'

export interface ReminderJobDeps {
  key: Uint8Array | null
  assistant?: AssistantPushConfig | null
  /** 定时程序可选的 ASSISTANT 服务绑定：只用于发微信助理。 */
  assistantFetch?: FetchLike
  getDb: () => Database
  fetch: FetchLike
  now: () => number
  random?: () => number
  budget?: RequestBudget
  /** 测试用：回传同步计算耗时（不含数据库和网络等待）。 */
  onCpu?: (ms: number) => void
}

export interface ReminderRunStats {
  selected: number
  due: number
  sent: number
  failed: number
  skipped: number
}

interface UserRow {
  user_id: string
  role: string | null
  notify: string | null
  effects: string | null
  period_items: string | null
  has_channel: number
}

interface FullCalendarRow {
  row_type: string
  user_id: string
  id: string | null
  title: string | null
  note: string | null
  kind: string | null
  category_id: string | null
  date: string | null
  all_day: number | null
  start_time: string | null
  end_time: string | null
  remind_minutes: number | null
  completed_at: string | null
  rule_type: string | null
  rule_params: string | null
  event_id: string | null
  occurrence_date: string | null
  action: string | null
  patch: string | null
  override_completed_at: string | null
}

interface ReminderLogRow {
  user_id: string
  id: string
  kind: string
  dedupe_key: string
  status: string
  items: string
  error: string | null
  created_at: string
}

interface HabitPendingRow {
  user_id: string
  name: string
}

interface LocalClock {
  date: string
  nowMin: number
}

interface UserLogState {
  /** 算发过（sent/pending/skipped/分不清/暂时不能重试）的 key */
  settled: Set<string>
  /** 每个 settled key 对应记录的创建时刻，旧 key 判断用 */
  settledCreatedAt: Map<string, number>
  /** 确定没送到、还能重试的 failed 对应的 key */
  retryable: Set<string>
  /** 可重试 failed 记录的创建时刻，旧 key 判断用 */
  retryableCreatedAt: Map<string, number>
}

interface CandidateUser {
  userId: string
  role: string
  notify: Notify
  tz: string
  clock: LocalClock
  dstAround: boolean
  festivalSolo: boolean
  settledKeys: Set<string>
  sentEntries: ReminderSentKey[]
  priorityLag: number
  needsSummary: boolean
  retry: boolean
  dueKeys: string[]
}

function parseStoredNotify(raw: unknown): Notify {
  if (typeof raw !== 'string') return parseNotify(DEFAULT_NOTIFY)
  try {
    return parseNotify(JSON.parse(raw))
  } catch {
    return parseNotify(DEFAULT_NOTIFY)
  }
}

function parseStoredPeriodItems(raw: unknown): PeriodItems {
  if (typeof raw !== 'string') return parsePeriodItems(null)
  try {
    return parsePeriodItems(JSON.parse(raw))
  } catch {
    return parsePeriodItems(null)
  }
}

/** 只需要 effects.festivalSolo；坏数据当作默认（保护计划关）。 */
function parseStoredSolo(raw: unknown): boolean {
  if (typeof raw !== 'string') return false
  try {
    return parseEffects(JSON.parse(raw)).festivalSolo === true
  } catch {
    return false
  }
}

function parseMinutes(raw: unknown): number | null {
  if (typeof raw !== 'string' || raw.length !== 5) return null
  if (raw.charCodeAt(2) !== 58) return null
  const hour = Number(raw.slice(0, 2))
  const minute = Number(raw.slice(3, 5))
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return hour * 60 + minute
}

function modDay(minutes: number): number {
  return ((minutes % 1440) + 1440) % 1440
}

export function clockDiff(nowMin: number, dueClock: number): number {
  return modDay(nowMin - dueClock)
}

function utcOffsetMs(instant: number, timeZone: string): number {
  const local = zonedLocalDateTime(instant, timeZone)
  const parts = local.date.split('-').map(Number)
  const utc = Date.UTC(
    parts[0] ?? 1970,
    (parts[1] ?? 1) - 1,
    parts[2] ?? 1,
    local.hour,
    local.minute,
  )
  const truncated = Math.floor(instant / MINUTE_MS) * MINUTE_MS
  return utc - truncated
}

/** 换钟点前后两天宁可多算，不能漏。 */
export function isDstAround(instant: number, timeZone: string): boolean {
  const base = utcOffsetMs(instant, timeZone)
  for (const deltaHours of [-24, -12, 12, 24]) {
    if (utcOffsetMs(instant + deltaHours * 60 * MINUTE_MS, timeZone) !== base) {
      return true
    }
  }
  return false
}

export function localClock(instant: number, timeZone: string): LocalClock {
  const local = zonedLocalDateTime(instant, timeZone)
  return {
    date: local.date,
    nowMin: local.hour * 60 + local.minute,
  }
}

export function summaryCandidateKeys(
  notify: Notify,
  clock: LocalClock,
  dstAround: boolean,
): string[] {
  if (!notify.summary.enabled) return []
  const today = clock.date
  const yesterday = shiftLocalDate(today, -1)
  if (dstAround) {
    return [`summary:${today}`, `summary:${yesterday}`]
  }
  const minutes =
    parseMinutes(notify.summary.time) ?? DEFAULT_SUMMARY_MINUTES
  if (clockDiff(clock.nowMin, minutes) > LATE_SKIP_MINUTES) return []
  return [
    clock.nowMin >= minutes
      ? `summary:${today}`
      : `summary:${yesterday}`,
  ]
}

/** 打卡提醒这一分钟可能要发哪些 key；只按钟点预筛，不碰习惯表。 */
export function habitCandidateKeys(
  notify: Notify,
  clock: LocalClock,
  dstAround: boolean,
): string[] {
  if (!notify.habit.enabled) return []
  const today = clock.date
  const yesterday = shiftLocalDate(today, -1)
  if (dstAround) {
    return [`habit:${today}`, `habit:${yesterday}`]
  }
  const minutes =
    parseMinutes(notify.habit.time) ?? DEFAULT_HABIT_MINUTES
  if (clockDiff(clock.nowMin, minutes) > LATE_SKIP_MINUTES) return []
  return [
    clock.nowMin >= minutes ? `habit:${today}` : `habit:${yesterday}`,
  ]
}

export function holidayCandidateKeys(
  notify: Notify,
  clock: LocalClock,
): string[] {
  if (!notify.holiday.enabled) return []
  const today = clock.date
  const yesterday = shiftLocalDate(today, -1)
  const keys: string[] = []
  for (const date of [today, yesterday]) {
    if (date.slice(5) === '12-01') {
      const key = `holiday-data:${date.slice(0, 4)}`
      if (!keys.includes(key)) keys.push(key)
    }
  }
  return keys
}

export function wishCandidateKeys(
  notify: Notify,
  clock: LocalClock,
  dstAround: boolean,
  solo: boolean,
): string[] {
  if (!notify.wish || !notify.wish.enabled) return []
  const today = clock.date
  const yesterday = shiftLocalDate(today, -1)
  const options = { kinds: notify.wish.kinds, solo }
  const dates: string[] = []
  if (dstAround) {
    dates.push(today, yesterday)
  } else {
    const minutes =
      parseMinutes(notify.summary.time) ?? DEFAULT_SUMMARY_MINUTES
    if (clockDiff(clock.nowMin, minutes) > LATE_SKIP_MINUTES) return []
    dates.push(clock.nowMin >= minutes ? today : yesterday)
  }
  const keys: string[] = []
  for (const date of dates) {
    if (hasWishFestival(date, options)) {
      keys.push(`wish:${date}`)
    }
  }
  return keys
}

function timeFromMinutes(total: number): string {
  const mod = ((total % 1440) + 1440) % 1440
  return `${String(Math.floor(mod / 60)).padStart(2, '0')}:${String(
    mod % 60,
  ).padStart(2, '0')}`
}

/** 现在是不是这个人每日汇总的时间（含 10 分钟补发窗口和跨零点）。 */
function isSummaryWindow(
  notify: Notify,
  now: number,
  clock: LocalClock,
  timeZone: string,
): boolean {
  const minutes =
    parseMinutes(notify.summary.time) ?? DEFAULT_SUMMARY_MINUTES
  const time = timeFromMinutes(minutes)
  for (const date of [clock.date, shiftLocalDate(clock.date, -1)]) {
    const dueAt = zonedDateTimeToInstant(date, time, timeZone)
    if (!Number.isFinite(dueAt)) continue
    const lag = now - dueAt
    if (lag >= 0 && lag <= GRACE_MINUTES * MINUTE_MS) return true
  }
  return false
}

function dueAtForSkippedKey(
  key: string,
  notify: Notify,
  itemsByKey: ReadonlyMap<string, CalendarItem>,
  timeZone: string,
): number | null {
  if (key.startsWith('summary:')) {
    const date = key.slice('summary:'.length)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
    const minutes =
      parseMinutes(notify.summary.time) ?? DEFAULT_SUMMARY_MINUTES
    return zonedDateTimeToInstant(date, timeFromMinutes(minutes), timeZone)
  }
  if (key.startsWith('wish:')) {
    const date = key.slice('wish:'.length)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
    const minutes =
      parseMinutes(notify.summary.time) ?? DEFAULT_SUMMARY_MINUTES
    return zonedDateTimeToInstant(date, timeFromMinutes(minutes), timeZone)
  }
  if (key.startsWith('holiday-data:')) {
    const year = key.slice('holiday-data:'.length)
    if (!/^\d{4}$/.test(year)) return null
    const minutes =
      parseMinutes(notify.summary.time) ?? DEFAULT_SUMMARY_MINUTES
    return zonedDateTimeToInstant(
      `${year}-12-01`,
      timeFromMinutes(minutes),
      timeZone,
    )
  }
  if (key.startsWith('period:')) {
    const date = key.slice('period:'.length)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
    const rawDays = notify.period.daysBefore
    const daysBefore =
      typeof rawDays === 'number' &&
      Number.isInteger(rawDays) &&
      rawDays >= 1 &&
      rawDays <= 30
        ? rawDays
        : 2
    const minutes =
      parseMinutes(notify.summary.time) ?? DEFAULT_SUMMARY_MINUTES
    return zonedDateTimeToInstant(
      shiftLocalDate(date, -daysBefore),
      timeFromMinutes(minutes),
      timeZone,
    )
  }
  if (key.startsWith('daily:')) {
    const parsed = parseDailyReminderKey(key)
    if (parsed === null) return null
    return zonedDateTimeToInstant(
      parsed.sendDate,
      parsed.time,
      timeZone,
    )
  }
  const item = itemsByKey.get(key)
  if (!item) return null
  if (key.startsWith('deadline:')) {
    const rawDays = notify.deadline.daysBefore
    const daysBefore =
      typeof rawDays === 'number' &&
      Number.isInteger(rawDays) &&
      rawDays >= 1 &&
      rawDays <= 30
        ? rawDays
        : 1
    const minutes =
      parseMinutes(notify.deadline.time) ?? DEFAULT_DEADLINE_MINUTES
    return zonedDateTimeToInstant(
      shiftLocalDate(item.date, -daysBefore),
      timeFromMinutes(minutes),
      timeZone,
    )
  }
  const remind = item.remindMinutes
  if (typeof remind !== 'number' || !Number.isInteger(remind)) return null
  if (item.allDay === true) {
    if (
      remind < ALL_DAY_REMINDER_MIN ||
      remind > ALL_DAY_REMINDER_MAX
    ) {
      return null
    }
    if (remind > 0) {
      return zonedDateTimeToInstant(
        shiftLocalDate(item.date, -1),
        timeFromMinutes(1440 - remind),
        timeZone,
      )
    }
    return zonedDateTimeToInstant(
      item.date,
      timeFromMinutes(-remind),
      timeZone,
    )
  }
  if (remind < 0 || remind > ALL_DAY_REMINDER_MAX || item.startTime === null) {
    return null
  }
  if (remind === 1440) {
    return zonedDateTimeToInstant(
      shiftLocalDate(item.date, -1),
      item.startTime,
      timeZone,
    )
  }
  const startAt = zonedDateTimeToInstant(
    item.date,
    item.startTime,
    timeZone,
  )
  return startAt - remind * MINUTE_MS
}

/** 只记晚了 10 到 60 分钟的 skipped；超过 60 分钟不发也不记。 */
function keepLateSkippedKeys(
  keys: readonly string[],
  notify: Notify,
  items: readonly CalendarItem[],
  timeZone: string,
  now: number,
): string[] {
  if (keys.length === 0) return []
  const itemsByKey = new Map<string, CalendarItem>()
  for (const item of items) {
    let key: string | null
    if (item.kind === 'deadline') {
      key = deadlineReminderKey(item.eventId, item.originalDate, item.date)
    } else {
      if (
        typeof item.remindMinutes !== 'number' ||
        !Number.isInteger(item.remindMinutes)
      ) {
        continue
      }
      key = eventReminderKey(
        item.eventId,
        item.originalDate,
        item.date,
        item.allDay,
        item.startTime,
        item.remindMinutes,
      )
    }
    if (key !== null) itemsByKey.set(key, item)
  }
  const kept: string[] = []
  for (const key of keys) {
    const dueAt = dueAtForSkippedKey(key, notify, itemsByKey, timeZone)
    if (dueAt === null) continue
    const lag = now - dueAt
    if (lag > GRACE_MINUTES * MINUTE_MS && lag <= LATE_SKIP_MS) {
      kept.push(key)
    }
  }
  return kept
}

function setMaxTime(map: Map<string, number>, key: string, time: number): void {
  const previous = map.get(key)
  if (previous === undefined || time > previous) map.set(key, time)
}

function buildLogState(
  rowsByUser: Map<string, ReminderLogRow[]>,
  userId: string,
  now: number,
): UserLogState {
  const settled = new Set<string>()
  const settledCreatedAt = new Map<string, number>()
  const retryable = new Set<string>()
  const retryableCreatedAt = new Map<string, number>()
  for (const row of rowsByUser.get(userId) ?? []) {
    const items = parsePushLogItems(row.items)
    const rowKeys = new Set<string>()
    if (typeof row.dedupe_key === 'string' && row.dedupe_key.length > 0) {
      rowKeys.add(row.dedupe_key)
    }
    for (const key of items.keys) rowKeys.add(key)
    const createdMs = Date.parse(row.created_at)
    const createdAt = Number.isFinite(createdMs) ? createdMs : null
    if (row.status === 'failed' && pushLogFailedCanRetry(row, now)) {
      for (const key of rowKeys) {
        retryable.add(key)
        if (createdAt !== null) {
          setMaxTime(retryableCreatedAt, key, createdAt)
        }
      }
      continue
    }
    for (const key of rowKeys) {
      settled.add(key)
      if (createdAt !== null) {
        setMaxTime(settledCreatedAt, key, createdAt)
      }
    }
  }
  for (const key of settled) retryable.delete(key)
  return { settled, settledCreatedAt, retryable, retryableCreatedAt }
}

/** 交给 computeReminders 的发过记录：旧 key 带记录创建时刻，可重试的单独标出来。 */
function sentKeyEntriesFor(state: UserLogState): ReminderSentKey[] {
  const entries: ReminderSentKey[] = []
  for (const key of state.settled) {
    const createdAt = state.settledCreatedAt.get(key)
    entries.push(createdAt === undefined ? key : { key, createdAt })
  }
  for (const key of state.retryable) {
    if (state.settled.has(key)) continue
    const createdAt = state.retryableCreatedAt.get(key)
    entries.push({
      key,
      ...(createdAt === undefined ? {} : { createdAt }),
      retryable: true,
    })
  }
  return entries
}

function emptyLogState(): UserLogState {
  return {
    settled: new Set<string>(),
    settledCreatedAt: new Map<string, number>(),
    retryable: new Set<string>(),
    retryableCreatedAt: new Map<string, number>(),
  }
}

interface CandidateTarget {
  userId: string
  clock: LocalClock
  dstAround: boolean
  item: boolean
  deadline: boolean
  daily: boolean
}

/**
 * 一次查出所有可能要算的人的候选日程和它们的单次改动。
 * 只取钟点碰得上（或换夏令时）的日程、要截止的那一类；
 * 重复日程的日期、单次改动、是否发过都由后面的展开和 key 判断。
 */
async function loadCandidateRows(
  db: Database,
  users: readonly CandidateTarget[],
): Promise<FullCalendarRow[]> {
  if (users.length === 0) return []
  const targetJson = JSON.stringify(
    users.map((user) => ({
      uid: user.userId,
      nowMin: user.clock.nowMin,
      dst: user.dstAround ? 1 : 0,
      today: user.clock.date,
      yesterday: shiftLocalDate(user.clock.date, -1),
      tomorrow: shiftLocalDate(user.clock.date, 1),
      item: user.item ? 1 : 0,
      deadline: user.deadline ? 1 : 0,
      daily: user.daily ? 1 : 0,
    })),
  )
  const startMin = (alias: string): string =>
    `(CAST(substr(${alias}.start_time, 1, 2) AS INTEGER) * 60 + CAST(substr(${alias}.start_time, 4, 2) AS INTEGER))`
  const startMinExpr = (column: string): string =>
    `(CAST(substr(${column}, 1, 2) AS INTEGER) * 60 + CAST(substr(${column}, 4, 2) AS INTEGER))`
  const modDiff = (nowColumn: string, dueColumn: string): string =>
    `(((((${nowColumn}) - (${dueColumn})) % 1440) + 1440) % 1440)`
  const dailyValue = (column: string): string =>
    `(${column} IS NOT NULL AND ${column} = CAST(${column} AS INTEGER) AND ${column} BETWEEN 4320 AND 528479 AND CAST(${column} / 1440 AS INTEGER) IN (3, 7, 30, 366))`
  return queryRaw<FullCalendarRow>(
    db,
    `WITH target AS (
       SELECT json_extract(value, '$.uid') AS uid,
              CAST(json_extract(value, '$.nowMin') AS INTEGER) AS now_min,
              CAST(json_extract(value, '$.dst') AS INTEGER) AS dst,
              json_extract(value, '$.today') AS today,
              json_extract(value, '$.yesterday') AS yesterday,
              json_extract(value, '$.tomorrow') AS tomorrow,
              CAST(json_extract(value, '$.item') AS INTEGER) AS item_flag,
              CAST(json_extract(value, '$.deadline') AS INTEGER) AS deadline_flag,
              CAST(json_extract(value, '$.daily') AS INTEGER) AS daily_flag
         FROM json_each(?)
     ),
     base AS (
       SELECT e.user_id, e.id, e.kind, e.date, e.all_day,
              e.start_time, e.remind_minutes, e.rule_type, e.completed_at,
              t.now_min AS now_min, t.dst AS dst,
              t.today AS today, t.yesterday AS yesterday,
              t.tomorrow AS tomorrow, t.item_flag, t.deadline_flag, t.daily_flag,
              (CASE
                WHEN e.all_day = 1 THEN
                  CASE WHEN e.remind_minutes BETWEEN -1439 AND 1440
                    THEN (((0 - e.remind_minutes) % 1440) + 1440) % 1440
                    ELSE NULL END
                WHEN e.remind_minutes >= 0
                  AND e.start_time IS NOT NULL
                  AND length(e.start_time) = 5
                  THEN ((((${startMin('e')} - e.remind_minutes) % 1440) + 1440) % 1440)
                ELSE NULL END) AS due_clock
         FROM events e
         JOIN target t ON t.uid = e.user_id
        WHERE e.deleted_at IS NULL
     ),
     mods_raw AS (
       SELECT om.user_id, om.event_id,
              CASE WHEN json_valid(om.patch) THEN
                CASE json_type(om.patch, '$.kind')
                  WHEN 'text' THEN json_extract(om.patch, '$.kind')
                  ELSE e.kind
                END
              ELSE e.kind END AS p_kind,
              CASE WHEN json_valid(om.patch) THEN
                CASE json_type(om.patch, '$.remindMinutes')
                  WHEN 'integer' THEN CAST(json_extract(om.patch, '$.remindMinutes') AS INTEGER)
                  WHEN 'real' THEN CAST(json_extract(om.patch, '$.remindMinutes') AS INTEGER)
                  WHEN 'null' THEN NULL
                  ELSE e.remind_minutes
                END
              ELSE e.remind_minutes END AS p_remind,
              CASE WHEN json_valid(om.patch) THEN
                CASE json_type(om.patch, '$.allDay')
                  WHEN 'true' THEN 1
                  WHEN 'false' THEN 0
                  ELSE e.all_day
                END
              ELSE e.all_day END AS p_all_day,
              CASE WHEN json_valid(om.patch) THEN
                CASE json_type(om.patch, '$.startTime')
                  WHEN 'text' THEN json_extract(om.patch, '$.startTime')
                  WHEN 'null' THEN NULL
                  ELSE e.start_time
                END
              ELSE e.start_time END AS p_start_time
         FROM event_overrides om
         JOIN events e ON e.id = om.event_id AND e.user_id = om.user_id
         JOIN target t ON t.uid = om.user_id
        WHERE om.action = 'modify' AND e.deleted_at IS NULL
     ),
     mods AS (
       SELECT user_id, event_id, p_kind, p_remind, p_all_day,
               (CASE
                 WHEN p_all_day = 1 THEN
                  CASE WHEN p_remind BETWEEN -1439 AND 1440
                    THEN (((0 - p_remind) % 1440) + 1440) % 1440
                    ELSE NULL END
                WHEN p_remind >= 0
                  AND p_start_time IS NOT NULL
                  AND length(p_start_time) = 5
                  THEN ((((${startMinExpr('p_start_time')} - p_remind) % 1440) + 1440) % 1440)
                ELSE NULL END) AS p_due_clock
         FROM mods_raw
     ),
     included AS (
       SELECT b.user_id, b.id
         FROM base b
         WHERE
           (
             b.item_flag = 1
             AND (
               b.kind = 'event'
               OR EXISTS (
                 SELECT 1 FROM mods m
                  WHERE m.event_id = b.id AND m.user_id = b.user_id
                    AND m.p_kind = 'event'
               )
             )
             AND (
               (
                 b.kind = 'event'
                 AND b.dst = 1
                 AND b.remind_minutes IS NOT NULL
               )
               OR (
                 b.kind = 'event'
                 AND b.due_clock IS NOT NULL
                 AND ${modDiff('b.now_min', 'b.due_clock')} <= ${LATE_SKIP_MINUTES}
               )
               OR EXISTS (
                 SELECT 1 FROM mods m
                  WHERE m.event_id = b.id AND m.user_id = b.user_id
                    AND m.p_kind = 'event'
                    AND (
                      (b.dst = 1 AND m.p_remind IS NOT NULL)
                      OR (
                        m.p_due_clock IS NOT NULL
                        AND ${modDiff('b.now_min', 'm.p_due_clock')} <= ${LATE_SKIP_MINUTES}
                      )
                    )
               )
             )
             AND NOT (
               COALESCE(b.rule_type, 'none') <> 'rrule'
               AND (
                 b.completed_at IS NOT NULL
                 OR (
                   b.date IS NOT NULL
                   AND EXISTS (
                     SELECT 1 FROM push_log pl
                      WHERE pl.user_id = b.user_id
                        AND pl.status IN ('sent', 'pending', 'skipped')
                        AND pl.dedupe_key =
                          'event:' || b.id || ':' || b.date || '@' || b.date
                          || 'T'
                          || CASE WHEN b.all_day = 1 THEN 'day' ELSE b.start_time END
                          || '-' || b.remind_minutes
                   )
                 )
               )
             )
           )
           OR (
             b.deadline_flag = 1
             AND (
               b.kind = 'deadline'
               OR EXISTS (
                 SELECT 1 FROM mods m
                  WHERE m.event_id = b.id AND m.user_id = b.user_id
                    AND m.p_kind = 'deadline'
               )
             )
             AND NOT (
               COALESCE(b.rule_type, 'none') <> 'rrule'
               AND (
                 b.completed_at IS NOT NULL
                 OR (
                   b.date IS NOT NULL
                   AND EXISTS (
                     SELECT 1 FROM push_log pl
                      WHERE pl.user_id = b.user_id
                        AND pl.status IN ('sent', 'pending', 'skipped')
                        AND pl.dedupe_key =
                          (CASE WHEN b.kind = 'deadline'
                            THEN 'deadline:' ELSE 'event:' END)
                          || b.id || ':' || b.date
                   )
                 )
               )
             )
           )
           OR (
             b.daily_flag = 1
             AND (
               (
                 b.kind = 'deadline'
                 AND ${dailyValue('b.remind_minutes')}
                 AND (
                   b.dst = 1
                   OR ${modDiff('b.now_min', '(b.remind_minutes % 1440)')} <= ${LATE_SKIP_MINUTES}
                 )
               )
               OR EXISTS (
                 SELECT 1 FROM mods m
                  WHERE m.event_id = b.id AND m.user_id = b.user_id
                    AND m.p_kind = 'deadline'
                    AND ${dailyValue('m.p_remind')}
                    AND (
                      b.dst = 1
                      OR ${modDiff('b.now_min', '(m.p_remind % 1440)')} <= ${LATE_SKIP_MINUTES}
                    )
               )
             )
           )
       )
     SELECT 'e' AS row_type, inc.user_id, e.id, e.title, e.note, e.kind,
            e.category_id, e.date, e.all_day, e.start_time, e.end_time,
            e.remind_minutes, e.completed_at, e.rule_type, e.rule_params,
            NULL AS event_id, NULL AS occurrence_date, NULL AS action,
            NULL AS patch, NULL AS override_completed_at
       FROM included inc
       JOIN events e ON e.id = inc.id AND e.user_id = inc.user_id
     UNION ALL
     SELECT 'o' AS row_type, o.user_id, NULL, NULL, NULL, NULL,
            NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
            o.event_id, o.occurrence_date, o.action, o.patch, o.completed_at
       FROM included inc
       JOIN event_overrides o
         ON o.event_id = inc.id AND o.user_id = inc.user_id`,
    [targetJson],
  )
}

async function loadRecentLogs(
  db: Database,
  userIds: readonly string[],
  now: number,
): Promise<Map<string, ReminderLogRow[]>> {
  if (userIds.length === 0) return new Map()
  const since = new Date(now - LOG_LOOKBACK_MS).toISOString()
  const map = new Map<string, ReminderLogRow[]>()
  const rows = await queryRaw<ReminderLogRow>(
    db,
    `SELECT user_id, id, kind, dedupe_key, status, items, error, created_at
       FROM push_log
      WHERE user_id IN (SELECT value FROM json_each(?))
        AND created_at >= ?`,
    [JSON.stringify(userIds), since],
  )
  for (const row of rows) {
    const list = map.get(row.user_id) ?? []
    list.push(row)
    map.set(row.user_id, list)
  }
  return map
}

interface PeriodCycleRow {
  user_id: string
  id: string
  start_date: string | null
  end_date: string | null
}

/**
 * 一次查出这些人的周期记录，每人只要算得到的最近 13 次。
 * 只查没删除的；坏记录由 predictPeriod 忽略，不影响别人。
 */
async function loadRecentPeriodCycles(
  db: Database,
  userIds: readonly string[],
): Promise<Map<string, PeriodCycle[]>> {
  const map = new Map<string, PeriodCycle[]>()
  if (userIds.length === 0) return map
  const rows = await queryRaw<PeriodCycleRow>(
    db,
    `WITH target AS (
       SELECT value AS uid FROM json_each(?)
     ),
     ranked AS (
       SELECT c.owner_user_id AS user_id,
              c.id AS id,
              c.start_date AS start_date,
              c.end_date AS end_date,
              ROW_NUMBER() OVER (
                PARTITION BY c.owner_user_id
                ORDER BY c.start_date DESC, c.id DESC
              ) AS rn
         FROM period_cycles c
         JOIN target t ON t.uid = c.owner_user_id
        WHERE c.deleted_at IS NULL
     )
     SELECT user_id, id, start_date, end_date
       FROM ranked
      WHERE rn <= ?
      ORDER BY user_id ASC, start_date ASC, id ASC`,
    [JSON.stringify([...new Set(userIds)]), PERIOD_RECENT_CYCLES],
  )
  for (const row of rows) {
    if (typeof row.user_id !== 'string') continue
    if (typeof row.start_date !== 'string') continue
    const endDate =
      typeof row.end_date === 'string' ? row.end_date : null
    const list = map.get(row.user_id) ?? []
    list.push({ startDate: row.start_date, endDate })
    map.set(row.user_id, list)
  }
  return map
}

interface HabitTarget {
  userId: string
  today: string
}

/** 只有缺少打卡这两张表（发布顺序反了）才算「没有习惯」。 */
function isMissingHabitTableError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : ''
  return /\bno such table:\s*(?:habits|habit_checkins)\b/i.test(message)
}

/**
 * 一次查出这批人当地今天还没打卡的进行中习惯，按每个人自己的排序排好。
 * 还没加习惯两张表（发布顺序反了）时当作没有习惯，不能拖累别的提醒。
 */
async function loadPendingHabits(
  db: Database,
  targets: readonly HabitTarget[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>()
  if (targets.length === 0) return map
  const unique = new Map<string, string>()
  for (const target of targets) {
    if (!unique.has(target.userId)) {
      unique.set(target.userId, target.today)
    }
  }
  const targetJson = JSON.stringify(
    [...unique].map(([uid, today]) => ({ uid, today })),
  )
  let rows: HabitPendingRow[]
  try {
    rows = await queryRaw<HabitPendingRow>(
      db,
      `WITH target AS (
         SELECT json_extract(value, '$.uid') AS uid,
                json_extract(value, '$.today') AS today
           FROM json_each(?)
       )
       SELECT h.user_id AS user_id, h.name AS name
         FROM habits h
         JOIN target t ON t.uid = h.user_id
        WHERE h.deleted_at IS NULL
          AND h.status = 'active'
          AND NOT EXISTS (
            SELECT 1 FROM habit_checkins c
             WHERE c.habit_id = h.id
               AND c.user_id = h.user_id
               AND c.date = t.today
          )
        ORDER BY h.user_id ASC, h.sort ASC, h.created_at ASC, h.id ASC`,
      [targetJson],
    )
  } catch (error) {
    if (!isMissingHabitTableError(error)) {
      // 和记 skipped 失败一样：只写受影响的条数，不写用户、习惯名或错误原文。
      console.log(`cron habit error count=${unique.size}`)
    }
    return map
  }
  for (const row of rows) {
    const list = map.get(row.user_id) ?? []
    list.push(row.name)
    map.set(row.user_id, list)
  }
  return map
}

/** 习惯名里有拦词时照日程标题的做法换掉，别的名字和这一条提醒照常发。 */
function safeHabitNames(names: readonly string[]): string[] {
  return names.map((name) =>
    findBannedWord(name) !== null ? BANNED_TITLE_REPLACEMENT : name,
  )
}

async function loadFullCalendarRows(
  db: Database,
  userIds: readonly string[],
): Promise<FullCalendarRow[]> {
  if (userIds.length === 0) return []
  return queryRaw<FullCalendarRow>(
    db,
    `WITH target AS (
       SELECT value AS uid FROM json_each(?)
     )
     SELECT 'e' AS row_type, e.user_id, e.id, e.title, e.note, e.kind,
            e.category_id, e.date, e.all_day, e.start_time, e.end_time,
            e.remind_minutes, e.completed_at, e.rule_type, e.rule_params,
            NULL AS event_id, NULL AS occurrence_date, NULL AS action,
            NULL AS patch, NULL AS override_completed_at
       FROM events e
       JOIN target t ON t.uid = e.user_id
      WHERE e.deleted_at IS NULL
     UNION ALL
     SELECT 'o' AS row_type, o.user_id, NULL, NULL, NULL, NULL,
            NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
            o.event_id, o.occurrence_date, o.action, o.patch, o.completed_at
       FROM event_overrides o
       JOIN events e ON e.id = o.event_id AND e.user_id = o.user_id
       JOIN target t ON t.uid = o.user_id
      WHERE e.deleted_at IS NULL`,
    [JSON.stringify(userIds)],
  )
}

function buildRule(row: FullCalendarRow): RecurrenceRule {
  if (row.rule_type !== 'rrule') return { type: 'none' }
  const raw = parseJsonValue(row.rule_params)
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { type: 'none' }
  }
  const rrule = (raw as Record<string, unknown>).rrule
  return typeof rrule === 'string'
    ? { type: 'rrule', rrule }
    : { type: 'none' }
}

function buildCalendar(
  rows: readonly FullCalendarRow[],
): {
  events: CalendarEventSource[]
  overrides: CalendarOverrideSource[]
} {
  const events: CalendarEventSource[] = []
  const overrides: CalendarOverrideSource[] = []
  for (const row of rows) {
    if (row.row_type === 'e') {
      if (row.id === null || row.date === null) continue
      events.push({
        id: row.id,
        kind: row.kind === 'deadline' ? 'deadline' : ('event' as EventKind),
        title: row.title ?? '',
        note: row.note ?? '',
        categoryId: row.category_id,
        date: row.date,
        allDay: row.all_day === 1,
        startTime: row.start_time,
        endTime: row.end_time,
        remindMinutes: row.remind_minutes,
        rule: buildRule(row),
        completedAt: row.completed_at,
      })
    } else if (
      row.row_type === 'o' &&
      row.event_id !== null &&
      row.occurrence_date !== null
    ) {
      overrides.push({
        eventId: row.event_id,
        occurrenceDate: row.occurrence_date,
        action: row.action === 'cancel' ? 'cancel' : 'modify',
        patch: row.patch ?? '{}',
        completedAt: row.override_completed_at,
      })
    }
  }
  return { events, overrides }
}

function kindForKey(key: string): PushLogKind {
  if (key.startsWith('summary:')) return 'summary'
  if (key.startsWith('event:')) return 'event'
  if (key.startsWith('daily:')) return 'deadline'
  if (key.startsWith('deadline:')) return 'deadline'
  if (key.startsWith('habit:')) return 'habit'
  if (key.startsWith('period:')) return 'period'
  if (key.startsWith('holiday-data:')) return 'holiday'
  if (key.startsWith('wish:')) return 'holiday'
  if (key.startsWith('backup:')) return 'backup'
  return 'alert'
}

const MAX_SKIPPED_PER_RUN = 50
const MAX_BATCH_STATEMENTS = 50

interface PendingSkipped {
  userId: string
  key: string
}

interface TaggedStatement {
  sql: string
  params: unknown[]
  /** 这条语句是为了记下哪些 key，出错时只报数量。 */
  tag: string
}

/**
 * 把这一分钟超时的 key 记成 skipped。
 * - 一次运行最多 50 条，剩下的留到下一分钟；
 * - 每批最多 50 条语句；
 * - 合并的一行里还有没超时的，只把超时的 key 拆出来，那一行留给没超时的重试；
 * - 出错只写数量日志，不影响已经发出去的推送。
 */
async function recordSkippedAfterSends(
  db: Database,
  entries: readonly PendingSkipped[],
  logsByUser: ReadonlyMap<string, ReminderLogRow[]>,
  nowIso: string,
): Promise<number> {
  const unique: PendingSkipped[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const composite = `${entry.userId}\u0000${entry.key}`
    if (seen.has(composite)) continue
    seen.add(composite)
    unique.push(entry)
    if (unique.length >= MAX_SKIPPED_PER_RUN) break
  }
  if (unique.length === 0) return 0

  const failedRowByComposite = new Map<string, ReminderLogRow>()
  for (const [userId, rows] of logsByUser) {
    for (const row of rows) {
      if (row.status !== 'failed') continue
      const rowKeys = new Set<string>()
      if (row.dedupe_key.length > 0) rowKeys.add(row.dedupe_key)
      for (const key of parsePushLogItems(row.items).keys) rowKeys.add(key)
      for (const key of rowKeys) {
        failedRowByComposite.set(`${userId}\u0000${key}`, row)
      }
    }
  }

  const byRow = new Map<string, PendingSkipped[]>()
  const noRow: PendingSkipped[] = []
  for (const entry of unique) {
    const composite = `${entry.userId}\u0000${entry.key}`
    const row = failedRowByComposite.get(composite)
    if (!row) {
      noRow.push(entry)
      continue
    }
    const list = byRow.get(row.id) ?? []
    list.push(entry)
    byRow.set(row.id, list)
  }

  const statements: TaggedStatement[] = []
  const skippedInsert = (
    userId: string,
    key: string,
  ): TaggedStatement => ({
    sql: `INSERT INTO push_log (
            id, user_id, kind, dedupe_key, status, items, error, created_at
          ) VALUES (?, ?, ?, ?, 'skipped', ?, NULL, ?)
          ON CONFLICT(user_id, dedupe_key) DO UPDATE SET
            status = 'skipped',
            error = NULL
          WHERE push_log.status = 'failed'`,
    params: [
      newUuidV7(),
      userId,
      kindForKey(key),
      key,
      JSON.stringify({ keys: [key], tried: [] }),
      nowIso,
    ],
    tag: `${userId}\u0000${key}`,
  })

  const rowById = new Map<string, ReminderLogRow>()
  for (const rows of logsByUser.values()) {
    for (const row of rows) rowById.set(row.id, row)
  }
  for (const [rowId, rowEntries] of byRow) {
    const row = rowById.get(rowId)
    if (!row) continue
    const first = rowEntries[0]
    if (!first) continue
    const parsed = parsePushLogItems(row.items)
    const rowKeys: string[] = []
    const pushKey = (key: string): void => {
      if (key.length > 0 && !rowKeys.includes(key)) rowKeys.push(key)
    }
    pushKey(row.dedupe_key)
    for (const key of parsed.keys) pushKey(key)
    const skippedComposites = new Set(
      rowEntries.map((entry) => `${entry.userId}\u0000${entry.key}`),
    )
    const remaining = rowKeys.filter(
      (key) => !skippedComposites.has(`${row.user_id}\u0000${key}`),
    )
    if (remaining.length === 0) {
      // 整行都超时了：整行改成 skipped，保留原来的 keys。
      statements.push({
        sql: `UPDATE push_log
                 SET status = 'skipped', error = NULL
               WHERE id = ? AND user_id = ? AND status = 'failed'`,
        params: [row.id, row.user_id],
        tag: `${row.user_id}\u0000${rowEntries
          .map((entry) => entry.key)
          .join(',')}`,
      })
      continue
    }
    // 还有没超时的 key：把超时的拆出去，失败行留给剩下的继续重试。
    const nextItems = JSON.stringify({ ...parsed, keys: remaining })
    statements.push({
      sql: `UPDATE push_log
               SET dedupe_key = ?, items = ?
             WHERE id = ? AND user_id = ? AND status = 'failed' AND items = ?`,
      params: [
        remaining[0],
        nextItems,
        row.id,
        row.user_id,
        row.items,
      ],
      tag: `${row.user_id}\u0000${rowEntries
        .map((entry) => entry.key)
        .join(',')}`,
    })
    for (const entry of rowEntries) {
      statements.push(skippedInsert(entry.userId, entry.key))
    }
  }
  for (const entry of noRow) {
    statements.push(skippedInsert(entry.userId, entry.key))
  }

  const failedTags = new Set<string>()
  for (
    let start = 0;
    start < statements.length;
    start += MAX_BATCH_STATEMENTS
  ) {
    const chunk = statements.slice(start, start + MAX_BATCH_STATEMENTS)
    try {
      await batchRaw(
        db,
        chunk.map((statement) => ({
          sql: statement.sql,
          params: statement.params,
        })),
      )
    } catch {
      for (const statement of chunk) failedTags.add(statement.tag)
    }
  }
  if (failedTags.size > 0) {
    // 不写用户、key 或错误原文，只写没记成的数量。
    const failedCount = unique.filter((entry) =>
      failedTags.has(`${entry.userId}\u0000${entry.key}`),
    ).length
    const count = failedCount > 0 ? failedCount : failedTags.size
    console.log(`cron skipped error count=${count}`)
    const failedComposites = new Set(
      unique
        .map((entry) => `${entry.userId}\u0000${entry.key}`)
        .filter((composite) =>
          [...failedTags].some((tag) => tag.includes(composite)),
        ),
    )
    return unique.length - failedComposites.size
  }
  return unique.length
}

function narrowNotify(
  notify: Notify,
  keep: {
    summary?: boolean
    deadline?: boolean
    itemReminder?: boolean
    holiday?: boolean
    wish?: boolean
    habit?: boolean
    period?: boolean
  },
): Notify {
  return {
    ...notify,
    summary: {
      ...notify.summary,
      enabled: keep.summary === true && notify.summary.enabled,
    },
    deadline: {
      ...notify.deadline,
      enabled: keep.deadline === true && notify.deadline.enabled,
    },
    itemReminder: {
      ...notify.itemReminder,
      enabled: keep.itemReminder === true && notify.itemReminder.enabled,
    },
    holiday: {
      ...notify.holiday,
      enabled: keep.holiday === true && notify.holiday.enabled,
    },
    wish: {
      ...notify.wish,
      enabled: keep.wish === true && notify.wish.enabled,
    },
    habit: {
      ...notify.habit,
      enabled: keep.habit === true && notify.habit.enabled,
    },
    period: {
      ...notify.period,
      enabled: keep.period === true && notify.period.enabled,
    },
    backup: { ...notify.backup, enabled: false },
  }
}

function safeItemsFor(expanded: ReturnType<typeof expandCalendar>) {
  return expanded.map((item) =>
    findBannedWord(item.title) !== null
      ? { ...item, title: BANNED_TITLE_REPLACEMENT, note: '' }
      : item,
  )
}

/** 哪些日程可能开着每天提醒（系列本身，或某一次单独改动）。 */
function collectDailyEventIds(
  rows: readonly FullCalendarRow[],
): Set<string> {
  const baseById = new Map<string, FullCalendarRow>()
  for (const row of rows) {
    if (row.row_type === 'e' && row.id !== null) {
      baseById.set(row.id, row)
    }
  }
  const ids = new Set<string>()
  for (const base of baseById.values()) {
    if (
      base.id !== null &&
      base.kind === 'deadline' &&
      isValidDailyReminderValue(base.remind_minutes)
    ) {
      ids.add(base.id)
    }
  }
  for (const row of rows) {
    if (
      row.row_type !== 'o' ||
      row.event_id === null ||
      row.action !== 'modify'
    ) {
      continue
    }
    const base = baseById.get(row.event_id)
    if (!base) continue
    const value = parseJsonValue(row.patch)
    if (
      typeof value !== 'object' ||
      value === null ||
      Array.isArray(value)
    ) {
      continue
    }
    const patch = value as Record<string, unknown>
    const kind =
      patch.kind === 'event' || patch.kind === 'deadline'
        ? patch.kind
        : base.kind
    let remind = base.remind_minutes
    if (Object.prototype.hasOwnProperty.call(patch, 'remindMinutes')) {
      if (patch.remindMinutes === null) {
        remind = null
      } else if (typeof patch.remindMinutes === 'number') {
        remind = patch.remindMinutes
      }
    }
    if (kind === 'deadline' && isValidDailyReminderValue(remind)) {
      ids.add(row.event_id)
    }
  }
  return ids
}

function hasDailyRows(
  rows: readonly FullCalendarRow[],
  dailyIds: ReadonlySet<string>,
): boolean {
  if (dailyIds.size === 0) return false
  for (const row of rows) {
    const id = row.row_type === 'e' ? row.id : row.event_id
    if (id !== null && dailyIds.has(id)) return true
  }
  return false
}

function partitionRowsByDaily(
  rows: readonly FullCalendarRow[],
  dailyIds: ReadonlySet<string>,
): {
  dailyRows: FullCalendarRow[]
  normalRows: FullCalendarRow[]
} {
  const dailyRows: FullCalendarRow[] = []
  const normalRows: FullCalendarRow[] = []
  for (const row of rows) {
    const id = row.row_type === 'e' ? row.id : row.event_id
    if (id !== null && dailyIds.has(id)) {
      dailyRows.push(row)
    } else {
      normalRows.push(row)
    }
  }
  return { dailyRows, normalRows }
}

function expandRows(
  rows: readonly FullCalendarRow[],
  from: string,
  to: string,
): CalendarItem[] {
  if (rows.length === 0) return []
  const cal = buildCalendar(rows)
  return expandCalendar(cal.events, cal.overrides, from, to)
}

const DAILY_EXPAND_DAYS = 366

/** 已经发过或勾掉的不重复日程，不必再交给展开计算。 */
function pruneCandidateRows(
  rows: readonly FullCalendarRow[],
  settled: ReadonlySet<string>,
): FullCalendarRow[] {
  const dailyIds = collectDailyEventIds(rows)
  const keptIds = new Set<string>()
  const kept: FullCalendarRow[] = []
  for (const row of rows) {
    if (row.row_type !== 'e' || row.id === null || row.date === null) continue
    const ruleType = row.rule_type ?? 'none'
    if (ruleType !== 'rrule') {
      if (row.completed_at !== null) continue
      let key: string | null = null
      if (row.kind === 'deadline') {
        key = deadlineReminderKey(row.id, row.date, row.date)
      } else if (
        typeof row.remind_minutes === 'number' &&
        Number.isInteger(row.remind_minutes)
      ) {
        key = eventReminderKey(
          row.id,
          row.date,
          row.date,
          row.all_day === 1,
          row.start_time,
          row.remind_minutes,
        )
      }
      if (
        key !== null &&
        !dailyIds.has(row.id) &&
        settled.has(key)
      ) {
        continue
      }
    }
    keptIds.add(row.id)
    kept.push(row)
  }
  for (const row of rows) {
    if (
      row.row_type === 'o' &&
      row.event_id !== null &&
      keptIds.has(row.event_id)
    ) {
      kept.push(row)
    }
  }
  return kept
}

interface EvaluatedUser {
  dueKeys: string[]
  skippedKeys: string[]
  needsSummary: boolean
  maxLagMs: number
}

function rotateEqualPriority(
  candidates: CandidateUser[],
  now: number,
): CandidateUser[] {
  const rotated: CandidateUser[] = []
  let index = 0
  const minute = Math.floor(now / MINUTE_MS)
  while (index < candidates.length) {
    let end = index + 1
    while (
      end < candidates.length &&
      candidates[end].retry === candidates[index].retry &&
      candidates[end].priorityLag === candidates[index].priorityLag
    ) {
      end += 1
    }
    const group = candidates.slice(index, end)
    const offset = group.length > 1 ? (minute * 5) % group.length : 0
    rotated.push(...group.slice(offset), ...group.slice(0, offset))
    index = end
  }
  return rotated
}

function defaultRandom(): number {
  return Math.floor(Math.random() * 0x1_0000_0000)
}

/**
 * 跑一次提醒。提醒阶段自己的错误不往外抛，交给调用方继续收消息。
 * 只输出一行人数和条数，不写用户、标题、内容或密钥。
 */
export async function runReminderJob(
  deps: ReminderJobDeps,
): Promise<ReminderRunStats> {
  const stats: ReminderRunStats = {
    selected: 0,
    due: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
  }
  if (!deps.key) return stats
  const now = deps.now()
  const nowIso = new Date(now).toISOString()
  const db = deps.getDb()
  const assistant = deps.assistant ?? null
  const assistantActive = assistant !== null
  const budget = deps.budget ?? new RequestBudget()
  const fetchImpl = budget.wrap(deps.fetch)
  const assistantFetchImpl = deps.assistantFetch
    ? budget.wrap(deps.assistantFetch)
    : undefined
  let cpuMs = 0
  let cpuMark = performance.now()
  const cpuPause = (): void => {
    cpuMs += performance.now() - cpuMark
  }
  const cpuResume = (): void => {
    cpuMark = performance.now()
  }

  const userRows = await queryRaw<UserRow>(
    db,
    `SELECT u.id AS user_id, u.role AS role, up.notify AS notify,
            up.effects AS effects, up.period_items AS period_items,
            CASE
              WHEN ? = 1 AND u.role = 'admin' THEN 1
              WHEN EXISTS (
                SELECT 1 FROM push_channels p
                 WHERE p.user_id = u.id AND p.enabled = 1
                   AND p.provider IN ('clawbot', 'serverchan')
                   AND COALESCE(p.state, 'ok') <> 'broken'
              ) THEN 1
              ELSE 0
            END AS has_channel
       FROM users u
       LEFT JOIN user_prefs up ON up.user_id = u.id`,
    [assistantActive ? 1 : 0],
  )
  cpuResume()

  const clockCache = new Map<
    string,
    { clock: LocalClock; dstAround: boolean }
  >()
  const preUsers: Array<{
    userId: string
    role: string
    notify: Notify
    tz: string
    clock: LocalClock
    dstAround: boolean
    summaryKeys: string[]
    holidayKeys: string[]
    wishKeys: string[]
    habitKeys: string[]
    festivalSolo: boolean
    periodItemsRaw: string | null
    deadlinePossible: boolean
    itemReminderEnabled: boolean
  }> = []

  for (const row of userRows) {
    if (row.has_channel !== 1) continue
    const notify = parseStoredNotify(row.notify)
    if (!notify.master) continue
    const tz = notify.tz || DEFAULT_TIME_ZONE
    let zone = clockCache.get(tz)
    if (zone === undefined) {
      const dstAround = isDstAround(now, tz)
      zone = { clock: localClock(now, tz), dstAround }
      clockCache.set(tz, zone)
    }
    const clock = zone.clock
    const dstAround = zone.dstAround
    const summaryKeys = summaryCandidateKeys(notify, clock, dstAround)
    const habitKeys = habitCandidateKeys(notify, clock, dstAround)
    const holidayKeys = holidayCandidateKeys(notify, clock)
    const festivalSolo =
      notify.wish && notify.wish.enabled ? parseStoredSolo(row.effects) : false
    const wishKeys = wishCandidateKeys(notify, clock, dstAround, festivalSolo)
    const deadlineMinutes =
      parseMinutes(notify.deadline.time) ?? DEFAULT_DEADLINE_MINUTES
    const deadlinePossible =
      notify.deadline.enabled &&
      (dstAround ||
        clockDiff(clock.nowMin, deadlineMinutes) <= LATE_SKIP_MINUTES)
    const itemReminderEnabled = notify.itemReminder.enabled
    preUsers.push({
      userId: row.user_id,
      role: row.role ?? 'user',
      notify,
      tz,
      clock,
      dstAround,
      summaryKeys,
      habitKeys,
      holidayKeys,
      wishKeys,
      festivalSolo,
      periodItemsRaw: row.period_items ?? null,
      deadlinePossible,
      itemReminderEnabled,
    })
  }
  if (preUsers.length === 0) {
    cpuPause()
    deps.onCpu?.(cpuMs)
    return stats
  }

  // 特殊日子：只有「用花期」和「特殊日子」都开着、现在正好是每日汇总那个时间
  // （含 10 分钟补发窗口和跨零点）的人才查周期；要查的人合成一次查询，不按一人一次。
  const periodItemsByUser = new Map<string, PeriodItems>()
  for (const user of preUsers) {
    if (!user.notify.period.enabled) continue
    if (!isSummaryWindow(user.notify, now, user.clock, user.tz)) continue
    const items = parseStoredPeriodItems(user.periodItemsRaw)
    if (!items.enabled) continue
    periodItemsByUser.set(user.userId, items)
  }
  let periodCyclesByUser = new Map<string, PeriodCycle[]>()
  if (periodItemsByUser.size > 0) {
    cpuPause()
    try {
      periodCyclesByUser = await loadRecentPeriodCycles(
        db,
        [...periodItemsByUser.keys()],
      )
    } catch {
      // 查询坏了不影响别的提醒；只写通用一句，不写日期、人数或记录内容。
      console.log('cron special-day error')
    } finally {
      cpuResume()
    }
  }
  const periodDataFor = (
    userId: string,
  ): Pick<
    ReminderInput,
    'periodEnabled' | 'periodCycles' | 'periodPreferences'
  > => {
    const items = periodItemsByUser.get(userId)
    if (items === undefined) return {}
    return {
      periodEnabled: items.enabled,
      periodCycles: periodCyclesByUser.get(userId) ?? [],
      periodPreferences: {
        cycleDays: items.usualCycleDays,
        periodDays: items.usualPeriodDays,
      },
    }
  }

  // 单独提醒：只查钟点碰得上的那几条日程和它们的单次改动；
  // 截止：只查截止那一类；每日汇总才在选中后读全部日程。
  const candidateTargets = preUsers.map((user) => ({
    userId: user.userId,
    clock: user.clock,
    dstAround: user.dstAround,
    item: user.itemReminderEnabled,
    deadline: user.deadlinePossible,
    daily: true,
  }))
  let candidateRows: FullCalendarRow[] = []
  if (candidateTargets.length > 0) {
    cpuPause()
    candidateRows = await loadCandidateRows(db, candidateTargets)
    cpuResume()
  }
  const candidateRowsByUser = new Map<string, FullCalendarRow[]>()
  for (const row of candidateRows) {
    const list = candidateRowsByUser.get(row.user_id) ?? []
    list.push(row)
    candidateRowsByUser.set(row.user_id, list)
  }

  // 查最近 72 小时发过没有：看 dedupe_key 和 items.keys 两处。
  const logUserIds = preUsers.map((user) => user.userId)
  cpuPause()
  const logsByUser = await loadRecentLogs(db, logUserIds, now)
  cpuResume()
  const logStates = new Map<string, UserLogState>()
  for (const user of preUsers) {
    logStates.set(
      user.userId,
      buildLogState(logsByUser, user.userId, now),
    )
  }
  // 只有汇总或打卡快到点、而且今天的 key 还没记过的人，才为习惯多查一次；
  // 所有要查的人合在一条 SQL 里，不按人头查。没到时间的人一次都不查。
  const habitTargets: HabitTarget[] = []
  for (const user of preUsers) {
    const state = logStates.get(user.userId) ?? emptyLogState()
    const needsHabitData = [...user.summaryKeys, ...user.habitKeys].some(
      (key) => !state.settled.has(key),
    )
    if (needsHabitData) {
      habitTargets.push({ userId: user.userId, today: user.clock.date })
    }
  }
  const habitsByUser = new Map<string, string[]>()
  if (habitTargets.length > 0) {
    cpuPause()
    const rawHabits = await loadPendingHabits(db, habitTargets)
    cpuResume()
    for (const [userId, names] of rawHabits) {
      habitsByUser.set(userId, safeHabitNames(names))
    }
  }
  const pendingSkipped: PendingSkipped[] = []
  const flushSkipped = async (): Promise<void> => {
    if (pendingSkipped.length === 0) return
    cpuPause()
    stats.skipped += await recordSkippedAfterSends(
      db,
      pendingSkipped,
      logsByUser,
      nowIso,
    )
    cpuResume()
  }

  // 便宜判断每个人这一分钟到底有没有要发的 key：
  // 汇总/节假日只算固定钟点；单独提醒只展开碰上的那几条；截止只展开截止那一类。
  const evaluated = new Map<string, EvaluatedUser>()
  for (const user of preUsers) {
    const logState = logStates.get(user.userId) ?? emptyLogState()
    const settled = logState.settled
    const sentEntries = sentKeyEntriesFor(logState)
    const habitsPending = habitsByUser.get(user.userId) ?? []
    const dueKeys: string[] = []
    const skippedKeys: string[] = []
    let needsSummary = false
    let maxLagMs = -1
    const addResult = (
      result: ReturnType<typeof computeReminders>,
      fixedKinds: boolean,
      resultNotify: Notify,
      resultItems: readonly CalendarItem[],
    ): void => {
      for (const item of result.due) {
        dueKeys.push(item.key)
        const lag = now - item.dueAt
        if (lag > maxLagMs) maxLagMs = lag
        if (
          fixedKinds &&
          (item.kind === 'summary' || item.key.startsWith('holiday-data:'))
        ) {
          needsSummary = true
        }
      }
      for (const key of keepLateSkippedKeys(
        result.skipped,
        resultNotify,
        resultItems,
        user.tz,
        now,
      )) {
        skippedKeys.push(key)
      }
    }

    const roughFixedKeys = [
      ...user.summaryKeys,
      ...user.holidayKeys,
      ...user.wishKeys,
      ...user.habitKeys,
    ]
    const periodData = periodDataFor(user.userId)
    const hasPeriodCycles = (periodData.periodCycles?.length ?? 0) > 0
    if (
      hasPeriodCycles ||
      roughFixedKeys.some((key) => !settled.has(key))
    ) {
      const fixedNotify = narrowNotify(user.notify, {
        summary: true,
        holiday: true,
        wish: true,
        habit: true,
        period: true,
      })
      const result = computeReminders({
        now,
        notify: fixedNotify,
        items: [],
        sentKeys: sentEntries,
        userId: user.userId,
        festivalSolo: user.festivalSolo,
        habitsPending,
        ...periodData,
      })
      addResult(result, true, fixedNotify, [])
    }

    const rawRows = candidateRowsByUser.get(user.userId) ?? []
    const rows =
      rawRows.length > 0 ? pruneCandidateRows(rawRows, settled) : []
    const wantsItem = rows.length > 0 && user.itemReminderEnabled
    const wantsDeadline =
      rows.length > 0 &&
      user.deadlinePossible &&
      user.notify.deadline.enabled
    const dailyIds = collectDailyEventIds(rows)
    const hasDaily = hasDailyRows(rows, dailyIds)
    if (wantsItem || wantsDeadline || hasDaily) {
      const from = shiftLocalDate(user.clock.date, -1)
      let normalTo = shiftLocalDate(user.clock.date, 1)
      if (wantsDeadline) {
        const deadlineRange = reminderDateRange(
          now,
          narrowNotify(user.notify, { deadline: true }),
        )
        if (deadlineRange.to > normalTo) normalTo = deadlineRange.to
      }
      let expandedRaw: CalendarItem[] = []
      if (hasDaily) {
        const parts = partitionRowsByDaily(rows, dailyIds)
        const dailyToRaw = shiftLocalDate(
          user.clock.date,
          DAILY_EXPAND_DAYS,
        )
        const dailyTo =
          dailyToRaw > normalTo ? dailyToRaw : normalTo
        expandedRaw.push(
          ...expandRows(parts.dailyRows, from, dailyTo),
          ...expandRows(parts.normalRows, from, normalTo),
        )
      } else {
        expandedRaw = expandRows(rows, from, normalTo)
      }
      const expanded = safeItemsFor(expandedRaw)
      if (wantsItem) {
        const itemNotify = narrowNotify(user.notify, {
          itemReminder: true,
        })
        const itemItems = expanded.filter((item) => item.kind === 'event')
        const result = computeReminders({
          now,
          notify: itemNotify,
          items: itemItems,
          sentKeys: sentEntries,
          userId: user.userId,
          festivalSolo: user.festivalSolo,
        })
        addResult(result, false, itemNotify, itemItems)
      }
      if (wantsDeadline || hasDaily) {
        const deadlineNotify = narrowNotify(user.notify, {
          deadline: true,
        })
        const deadlineItems = expanded.filter(
          (item) => item.kind === 'deadline',
        )
        const result = computeReminders({
          now,
          notify: deadlineNotify,
          items: deadlineItems,
          sentKeys: sentEntries,
          userId: user.userId,
          festivalSolo: user.festivalSolo,
        })
        addResult(result, false, deadlineNotify, deadlineItems)
      }
    }

    const dueUnique = [...new Set(dueKeys)]
    const skippedUnique = [...new Set(skippedKeys)].filter(
      (key) => !settled.has(key) && !dueUnique.includes(key),
    )
    for (const key of skippedUnique) {
      pendingSkipped.push({ userId: user.userId, key })
    }
    evaluated.set(user.userId, {
      dueKeys: dueUnique,
      skippedKeys: skippedUnique,
      needsSummary,
      maxLagMs,
    })
  }

  const candidates: CandidateUser[] = []
  for (const user of preUsers) {
    const state = evaluated.get(user.userId)
    if (!state) continue
    const logState = logStates.get(user.userId) ?? emptyLogState()
    const dueKeys = state.dueKeys.filter(
      (key) => !logState.settled.has(key),
    )
    if (dueKeys.length === 0) continue
    const retry = dueKeys.every((key) => logState.retryable.has(key))
    candidates.push({
      userId: user.userId,
      role: user.role,
      notify: user.notify,
      tz: user.tz,
      clock: user.clock,
      dstAround: user.dstAround,
      festivalSolo: user.festivalSolo,
      settledKeys: logState.settled,
      sentEntries: sentKeyEntriesFor(logState),
      priorityLag: state.maxLagMs < 0 ? 0 : state.maxLagMs,
      needsSummary: state.needsSummary,
      retry,
      dueKeys,
    })
  }
  if (candidates.length === 0) {
    await flushSkipped()
    cpuPause()
    deps.onCpu?.(cpuMs)
    return stats
  }

  candidates.sort((a, b) => {
    if (a.retry !== b.retry) return a.retry ? 1 : -1
    if (a.priorityLag !== b.priorityLag) {
      return b.priorityLag - a.priorityLag
    }
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0
  })
  const ordered = rotateEqualPriority(candidates, now)
  const maxByBudget = Math.floor(
    budget.remaining / MAX_REQUESTS_PER_USER,
  )
  const selected: CandidateUser[] = []
  let summaryCount = 0
  let otherCount = 0
  for (const candidate of ordered) {
    if (selected.length >= maxByBudget) break
    if (candidate.needsSummary) {
      if (summaryCount >= MAX_SUMMARY_USERS) continue
      summaryCount += 1
    } else {
      if (otherCount >= MAX_OTHER_USERS) continue
      otherCount += 1
    }
    selected.push(candidate)
  }
  stats.selected = selected.length
  if (selected.length === 0) {
    await flushSkipped()
    cpuPause()
    deps.onCpu?.(cpuMs)
    return stats
  }

  // 要全算汇总的人才查全部日程；单独提醒/截止只用刚才查到的几条。
  const summarySelected = selected.filter(
    (user) => user.needsSummary,
  )
  const fullRowsByUser = new Map<string, FullCalendarRow[]>()
  if (summarySelected.length > 0) {
    cpuPause()
    const calendarRows = await loadFullCalendarRows(
      db,
      summarySelected.map((user) => user.userId),
    )
    cpuResume()
    for (const row of calendarRows) {
      const list = fullRowsByUser.get(row.user_id) ?? []
      list.push(row)
      fullRowsByUser.set(row.user_id, list)
    }
  }

  let cryptoKey: PreparedEncryptionKey | null = null
  const baseServiceDeps: PushServiceDeps = {
    key: deps.key,
    cryptoKey,
    assistant,
    fetch: fetchImpl,
    assistantFetch: assistantFetchImpl,
    now: deps.now,
    random: deps.random ?? defaultRandom,
  }

  for (const user of selected) {
    try {
      const rows = user.needsSummary
        ? (fullRowsByUser.get(user.userId) ?? [])
        : pruneCandidateRows(
            candidateRowsByUser.get(user.userId) ?? [],
            user.settledKeys,
          )
      let range: { from: string; to: string }
      if (user.needsSummary) {
        range = reminderDateRange(now, user.notify)
      } else {
        let toShift = 0
        if (user.notify.deadline.enabled) {
          toShift = Math.max(
            toShift,
            user.notify.deadline.daysBefore,
          )
        }
        if (user.notify.itemReminder.enabled) {
          toShift = Math.max(toShift, 1)
        }
        range = {
          from: shiftLocalDate(user.clock.date, -1),
          to: shiftLocalDate(user.clock.date, toShift),
        }
      }
      const dailyIds = collectDailyEventIds(rows)
      const hasDaily = hasDailyRows(rows, dailyIds)
      let expandedRaw: CalendarItem[] = []
      if (hasDaily) {
        const parts = partitionRowsByDaily(rows, dailyIds)
        const dailyToRaw = shiftLocalDate(
          user.clock.date,
          DAILY_EXPAND_DAYS,
        )
        const dailyTo = dailyToRaw > range.to ? dailyToRaw : range.to
        expandedRaw = [
          ...expandRows(parts.dailyRows, range.from, dailyTo),
          ...expandRows(parts.normalRows, range.from, range.to),
        ]
      } else {
        expandedRaw = expandRows(rows, range.from, range.to)
      }
      const expanded = safeItemsFor(expandedRaw)
      const safeItems = expanded
      const result = computeReminders({
        now,
        notify: user.notify,
        items: safeItems,
        sentKeys: user.sentEntries,
        userId: user.userId,
        festivalSolo: user.festivalSolo,
        habitsPending: habitsByUser.get(user.userId) ?? [],
        ...periodDataFor(user.userId),
      })
      const lateSkipped = keepLateSkippedKeys(
        result.skipped,
        user.notify,
        safeItems,
        user.tz,
        now,
      )
      if (lateSkipped.length > 0) {
        for (const key of lateSkipped) {
          pendingSkipped.push({ userId: user.userId, key })
          user.settledKeys.add(key)
        }
      }
      if (result.due.length === 0) continue
      stats.due += result.due.length
      if (cryptoKey === null) {
        cpuPause()
        cryptoKey = await importEncryptionKey(deps.key)
        baseServiceDeps.cryptoKey = cryptoKey
        cpuResume()
      }
      const keys = result.due.map((item) => item.key)
      const items = result.due.map((item) => item.text)
      const firstText = items[0] ?? ''
      const firstBreak = firstText.indexOf('\n')
      const firstLine =
        firstBreak < 0 ? firstText : firstText.slice(0, firstBreak)
      const firstRest =
        firstBreak < 0 ? '' : firstText.slice(firstBreak + 1)
      // 标题还是第一行的非空文字（开头由内容自己带）；Server酱 正文从第一行下面开始。
      // 「还有 N 条」靠 items（一条提醒一项）来数，不会把一行算成一条。
      const title = firstLine || NOTIFY_TEXT_PREFIX
      const lines =
        firstRest.length > 0 ? [firstRest, ...items.slice(1)] : items.slice(1)
      const userDeps: PushServiceDeps = {
        ...baseServiceDeps,
        role: user.role === 'admin' ? 'admin' : 'user',
      }
      cpuPause()
      const outcome = await deliver(
        db,
        {
          userId: user.userId,
          title,
          lines,
          items,
          ownPrefix: true,
          kind: result.due[0].kind as PushLogKind,
          dedupeKey: keys[0],
          dedupeKeys: keys,
          via: 'auto',
        },
        userDeps,
      )
      cpuResume()
      if (outcome.status === 'sent') {
        stats.sent += 1
      } else if (outcome.status === 'failed' || outcome.status === 'quota') {
        stats.failed += 1
      }
    } catch {
      stats.failed += 1
    }
  }

  // 这一分钟该发的都发完以后再记 skipped；记不进去只写数量，不影响发送和收消息。
  await flushSkipped()

  cpuPause()
  deps.onCpu?.(cpuMs)
  if (stats.due > 0 || stats.failed > 0 || stats.skipped > 0) {
    console.log(
      `cron remind users=${stats.selected} due=${stats.due} sent=${stats.sent} failed=${stats.failed} skipped=${stats.skipped}`,
    )
  }
  return stats
}

export { findBannedWord, BANNED_TITLE_REPLACEMENT }
