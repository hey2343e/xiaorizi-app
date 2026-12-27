// 定时任务：每分钟按每个人的设置算一次该发哪些提醒，合并后走现有推送通道发出。
// 先用便宜的预筛挑出真的到点的人：只展开碰上的日程/截止；
// 汇总一次最多全算 2 人，单独提醒或截止一次最多 10 人；查询尽量合并、批量做。
import {
  DEFAULT_NOTIFY,
  parseNotify,
  type Notify,
} from '../../shared/schemas/notify.ts'
import { parseJsonValue } from '../../shared/schemas/parse.ts'
import {
  ALL_DAY_REMINDER_MAX,
  ALL_DAY_REMINDER_MIN,
  type EventKind,
} from '../../shared/schemas/event.ts'
import type { PushLogKind } from '../../shared/schemas/push.ts'
import {
  expandCalendar,
  type CalendarEventSource,
  type CalendarOverrideSource,
} from '../../shared/logic/calendarItems.ts'
import {
  computeReminders,
  reminderDateRange,
} from '../../shared/logic/reminders.ts'
import type { RecurrenceRule } from '../../shared/logic/recurrence.ts'
import {
  DEFAULT_TIME_ZONE,
  shiftLocalDate,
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
const LOG_LOOKBACK_MS = 48 * 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
const GRACE_MINUTES = 10
const DEFAULT_SUMMARY_MINUTES = 7 * 60 + 30
const DEFAULT_DEADLINE_MINUTES = 20 * 60
const BANNED_TITLE_REPLACEMENT = '打开小日子看'

export interface ReminderJobDeps {
  key: Uint8Array | null
  assistant?: AssistantPushConfig | null
  getDb: () => Database
  fetch: FetchLike
  now: () => number
  random?: () => number
  budget?: RequestBudget
  /** 旧测试注入用；农历重复现在按不重复算，不再加载农历库。 */
  loadLunar?: () => Promise<unknown>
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
  has_channel: number
}

export interface PrefilterEventRow {
  row_type: string
  user_id: string
  id: string | null
  kind: string | null
  date: string | null
  all_day: number | null
  start_time: string | null
  remind_minutes: number | null
  rule_type: string | null
  event_id: string | null
  occurrence_date: string | null
  action: string | null
  patch: string | null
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

interface LocalClock {
  date: string
  nowMin: number
}

interface UserLogState {
  /** 算发过（sent/pending/skipped/分不清/暂时不能重试）的 key */
  settled: Set<string>
  /** 确定没送到、还能重试的 failed 对应的 key */
  retryable: Set<string>
}

interface CandidateUser {
  userId: string
  role: string
  notify: Notify
  tz: string
  clock: LocalClock
  dstAround: boolean
  settledKeys: Set<string>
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
  return [
    clock.nowMin >= minutes
      ? `summary:${today}`
      : `summary:${yesterday}`,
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

function dueClockFor(
  remindRaw: unknown,
  allDay: boolean,
  startRaw: unknown,
): number | null {
  if (
    typeof remindRaw !== 'number' ||
    !Number.isInteger(remindRaw)
  ) {
    return null
  }
  const remind = remindRaw
  if (allDay) {
    if (
      remind < ALL_DAY_REMINDER_MIN ||
      remind > ALL_DAY_REMINDER_MAX
    ) {
      return null
    }
    return modDay(-remind)
  }
  if (remind < 0) return null
  const start = parseMinutes(startRaw)
  if (start === null) return null
  return modDay(start - remind)
}

function patchRecord(raw: unknown): Record<string, unknown> {
  const value = typeof raw === 'string' ? parseJsonValue(raw) : raw
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {}
  }
  return value as Record<string, unknown>
}

function hasPatchValue(patch: Record<string, unknown>, key: string): boolean {
  return (
    Object.prototype.hasOwnProperty.call(patch, key) &&
    patch[key] !== undefined
  )
}

function patchedValue(
  patch: Record<string, unknown>,
  key: string,
  fallback: unknown,
): unknown {
  return hasPatchValue(patch, key) ? patch[key] : fallback
}

function nonRecurringDueDate(
  eventDate: string,
  allDay: boolean,
  startRaw: unknown,
  remindRaw: unknown,
): string | null {
  if (typeof remindRaw !== 'number' || !Number.isInteger(remindRaw)) {
    return null
  }
  const remind = remindRaw
  if (allDay) {
    if (
      remind < ALL_DAY_REMINDER_MIN ||
      remind > ALL_DAY_REMINDER_MAX
    ) {
      return null
    }
    return remind > 0 ? shiftLocalDate(eventDate, -1) : eventDate
  }
  if (remind < 0) return null
  if (remind === 1440) return shiftLocalDate(eventDate, -1)
  const start = parseMinutes(startRaw)
  if (start === null) return null
  const shiftDays = Math.floor((start - remind) / 1440)
  return shiftLocalDate(eventDate, shiftDays)
}

export function deadlineCandidatePossible(
  notify: Notify,
  clock: LocalClock,
  dstAround: boolean,
): boolean {
  if (!notify.deadline.enabled) return false
  const minutes =
    parseMinutes(notify.deadline.time) ?? DEFAULT_DEADLINE_MINUTES
  return (
    dstAround ||
    clockDiff(clock.nowMin, minutes) <= GRACE_MINUTES
  )
}

export interface ItemPrefilterResult {
  possible: boolean
  lag: number
}

export function evaluateItemPrefilter(
  rows: readonly PrefilterEventRow[],
  clock: LocalClock,
  dstAround: boolean,
): ItemPrefilterResult {
  const events = rows.filter((row) => row.row_type === 'e')
  const overridesByEvent = new Map<string, PrefilterEventRow[]>()
  for (const row of rows) {
    if (row.row_type !== 'o' || row.event_id === null) continue
    const list = overridesByEvent.get(row.event_id) ?? []
    list.push(row)
    overridesByEvent.set(row.event_id, list)
  }

  let possible = false
  let lag = -1
  const consider = (dueClock: number | null): void => {
    if (dueClock === null) return
    const diff = clockDiff(clock.nowMin, dueClock)
    if (diff <= GRACE_MINUTES) {
      possible = true
      if (diff > lag) lag = diff
    }
  }
  const considerOverdue = (
    dueClock: number | null,
    dueDate: string | null,
  ): void => {
    if (dueClock === null || dueDate === null) return
    if (dueDate === clock.date) {
      const sameDayLag = clock.nowMin - dueClock
      if (sameDayLag > GRACE_MINUTES && sameDayLag < 1440) {
        possible = true
        if (sameDayLag > lag) lag = sameDayLag
      }
      return
    }
    const yesterday = shiftLocalDate(clock.date, -1)
    if (dueDate === yesterday) {
      const lateLag = 1440 + clock.nowMin - dueClock
      if (lateLag > GRACE_MINUTES && lateLag < 1440) {
        possible = true
        if (lateLag > lag) lag = lateLag
      }
    }
  }

  for (const event of events) {
    const allDay = event.all_day === 1
    const ruleType = event.rule_type ?? 'none'
    const baseClock = dueClockFor(
      event.remind_minutes,
      allDay,
      event.start_time,
    )
    if (baseClock !== null) {
      consider(baseClock)
      if (dstAround) {
        possible = true
        if (lag < GRACE_MINUTES) lag = GRACE_MINUTES
      }
      if (ruleType === 'none' && event.date !== null) {
        const dueDate = nonRecurringDueDate(
          event.date,
          allDay,
          event.start_time,
          event.remind_minutes,
        )
        considerOverdue(baseClock, dueDate)
      }
    }

    if (ruleType === 'none' || event.id === null) continue
    const overrides = overridesByEvent.get(event.id) ?? []
    for (const override of overrides) {
      if (override.action !== 'modify') continue
      const patch = patchRecord(override.patch)
      const remind = patchedValue(
        patch,
        'remindMinutes',
        event.remind_minutes,
      )
      const patchedAllDay = patchedValue(patch, 'allDay', allDay)
      const patchedStart = patchedValue(
        patch,
        'startTime',
        event.start_time,
      )
      const mergedAllDay = patchedAllDay === true
      const mergedClock = dueClockFor(remind, mergedAllDay, patchedStart)
      consider(mergedClock)
      if (dstAround && mergedClock !== null) {
        possible = true
        if (lag < GRACE_MINUTES) lag = GRACE_MINUTES
      }
    }
  }
  return { possible, lag: lag < 0 ? 0 : lag }
}

function buildLogState(
  rowsByUser: Map<string, ReminderLogRow[]>,
  userId: string,
  now: number,
): UserLogState {
  const settled = new Set<string>()
  const retryable = new Set<string>()
  for (const row of rowsByUser.get(userId) ?? []) {
    const items = parsePushLogItems(row.items)
    const rowKeys = new Set<string>()
    if (typeof row.dedupe_key === 'string' && row.dedupe_key.length > 0) {
      rowKeys.add(row.dedupe_key)
    }
    for (const key of items.keys) rowKeys.add(key)
    if (row.status === 'failed' && pushLogFailedCanRetry(row, now)) {
      for (const key of rowKeys) retryable.add(key)
      continue
    }
    for (const key of rowKeys) settled.add(key)
  }
  for (const key of settled) retryable.delete(key)
  return { settled, retryable }
}

interface CandidateTarget {
  userId: string
  clock: LocalClock
  dstAround: boolean
  item: boolean
  deadline: boolean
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
    })),
  )
  const startMin = (alias: string): string =>
    `(CAST(substr(${alias}.start_time, 1, 2) AS INTEGER) * 60 + CAST(substr(${alias}.start_time, 4, 2) AS INTEGER))`
  const startMinExpr = (column: string): string =>
    `(CAST(substr(${column}, 1, 2) AS INTEGER) * 60 + CAST(substr(${column}, 4, 2) AS INTEGER))`
  const modDiff = (nowColumn: string, dueColumn: string): string =>
    `(((((${nowColumn}) - (${dueColumn})) % 1440) + 1440) % 1440)`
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
              CAST(json_extract(value, '$.deadline') AS INTEGER) AS deadline_flag
         FROM json_each(?)
     ),
     base AS (
       SELECT e.user_id, e.id, e.kind, e.date, e.all_day,
              e.start_time, e.remind_minutes, e.rule_type,
              t.now_min AS now_min, t.dst AS dst,
              t.today AS today, t.yesterday AS yesterday,
              t.tomorrow AS tomorrow, t.item_flag, t.deadline_flag,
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
             b.item_flag = 1 AND (
               b.kind = 'event'
               OR EXISTS (
                 SELECT 1 FROM mods m
                  WHERE m.event_id = b.id AND m.user_id = b.user_id
                    AND m.p_kind = 'event'
               )
             ) AND (
               (b.dst = 1 AND b.remind_minutes IS NOT NULL)
               OR (
                b.due_clock IS NOT NULL AND (
                  ${modDiff('b.now_min', 'b.due_clock')} <= ${GRACE_MINUTES}
                  OR (
                    b.rule_type = 'none' AND b.date IS NOT NULL AND (
                      CASE
                        WHEN b.all_day = 1 THEN
                          CASE WHEN b.remind_minutes > 0 THEN 1 ELSE 0 END
                        ELSE
                          CASE WHEN (${startMin('b')} - b.remind_minutes) < 0
                            THEN 1 ELSE 0 END
                      END = 1
                      AND (
                        (
                          (b.now_min - b.due_clock) > ${GRACE_MINUTES}
                          AND (b.now_min - b.due_clock) < 1440
                          AND b.date = b.tomorrow
                        )
                        OR (
                          b.due_clock > b.now_min
                          AND (1440 + b.now_min - b.due_clock) > ${GRACE_MINUTES}
                          AND (1440 + b.now_min - b.due_clock) < 1440
                          AND b.date = b.today
                        )
                      )
                      OR (
                        (
                          b.all_day = 1 AND b.remind_minutes <= 0
                          OR b.all_day = 0 AND (${startMin('b')} - b.remind_minutes) >= 0
                        )
                        AND (
                          (
                            (b.now_min - b.due_clock) > ${GRACE_MINUTES}
                            AND (b.now_min - b.due_clock) < 1440
                            AND b.date = b.today
                          )
                          OR (
                            b.due_clock > b.now_min
                            AND (1440 + b.now_min - b.due_clock) > ${GRACE_MINUTES}
                            AND (1440 + b.now_min - b.due_clock) < 1440
                            AND b.date = b.yesterday
                          )
                        )
                      )
                    )
                  )
                )
              )
              OR EXISTS (
                SELECT 1 FROM mods m
                 WHERE m.event_id = b.id AND m.user_id = b.user_id
                   AND (
                     (
                       m.p_due_clock IS NOT NULL
                       AND ${modDiff('b.now_min', 'm.p_due_clock')} <= ${GRACE_MINUTES}
                     )
                     OR (b.dst = 1 AND m.p_remind IS NOT NULL)
                     OR (
                       b.rule_type = 'none'
                       AND m.p_remind IS NOT NULL
                       AND b.date IS NOT NULL
                       AND b.date BETWEEN b.yesterday AND b.tomorrow
                     )
                   )
              )
             )
           )
           OR (
             b.deadline_flag = 1 AND (
               b.kind = 'deadline'
               OR EXISTS (
                 SELECT 1 FROM mods m
                  WHERE m.event_id = b.id AND m.user_id = b.user_id
                    AND m.p_kind = 'deadline'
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
  if (key.startsWith('deadline:')) return 'deadline'
  if (key.startsWith('habit:')) return 'habit'
  if (key.startsWith('holiday-data:')) return 'holiday'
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

  let failedTags = new Set<string>()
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
    habit: { ...notify.habit, enabled: false },
    backup: { ...notify.backup, enabled: false },
  }
}

function safeItemsFor(expanded: ReturnType<typeof expandCalendar>) {
  return expanded.map((item) =>
    findBannedWord(item.title) !== null
      ? { ...item, title: BANNED_TITLE_REPLACEMENT }
      : item,
  )
}

/** 已经发过或勾掉的不重复日程，不必再交给展开计算。 */
function pruneCandidateRows(
  rows: readonly FullCalendarRow[],
  settled: ReadonlySet<string>,
): FullCalendarRow[] {
  const keptIds = new Set<string>()
  const kept: FullCalendarRow[] = []
  for (const row of rows) {
    if (row.row_type !== 'e' || row.id === null || row.date === null) continue
    const ruleType = row.rule_type ?? 'none'
    if (ruleType !== 'rrule') {
      if (row.completed_at !== null) continue
      const prefix = row.kind === 'deadline' ? 'deadline:' : 'event:'
      if (settled.has(`${prefix}${row.id}:${row.date}`)) continue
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

function rowsOfKind(
  rows: readonly FullCalendarRow[],
  kind: 'event' | 'deadline',
): FullCalendarRow[] {
  const ids = new Set<string>()
  for (const row of rows) {
    if (
      row.row_type === 'e' &&
      row.id !== null &&
      (row.kind === 'deadline' ? 'deadline' : 'event') === kind
    ) {
      ids.add(row.id)
    }
  }
  return rows.filter((row) =>
    row.row_type === 'e'
      ? row.id !== null && ids.has(row.id)
      : row.event_id !== null && ids.has(row.event_id),
  )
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
            CASE
              WHEN ? = 1 AND u.role = 'admin' THEN 1
              WHEN EXISTS (
                SELECT 1 FROM push_channels p
                 WHERE p.user_id = u.id AND p.enabled = 1
                   AND p.provider IN ('clawbot', 'serverchan')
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
    const holidayKeys = holidayCandidateKeys(notify, clock)
    const deadlineMinutes =
      parseMinutes(notify.deadline.time) ?? DEFAULT_DEADLINE_MINUTES
    const deadlinePossible =
      notify.deadline.enabled &&
      (dstAround ||
        clockDiff(clock.nowMin, deadlineMinutes) <= GRACE_MINUTES)
    const itemReminderEnabled = notify.itemReminder.enabled
    if (
      summaryKeys.length === 0 &&
      holidayKeys.length === 0 &&
      !deadlinePossible &&
      !itemReminderEnabled
    ) {
      continue
    }
    preUsers.push({
      userId: row.user_id,
      role: row.role ?? 'user',
      notify,
      tz,
      clock,
      dstAround,
      summaryKeys,
      holidayKeys,
      deadlinePossible,
      itemReminderEnabled,
    })
  }
  if (preUsers.length === 0) {
    cpuPause()
    deps.onCpu?.(cpuMs)
    return stats
  }

  // 单独提醒：只查钟点碰得上的那几条日程和它们的单次改动；
  // 截止：只查截止那一类；每日汇总才在选中后读全部日程。
  const candidateTargets = preUsers
    .filter((user) => user.itemReminderEnabled || user.deadlinePossible)
    .map((user) => ({
      userId: user.userId,
      clock: user.clock,
      dstAround: user.dstAround,
      item: user.itemReminderEnabled,
      deadline: user.deadlinePossible,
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

  // 查最近 48 小时发过没有：看 dedupe_key 和 items.keys 两处。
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
    const logState =
      logStates.get(user.userId) ??
      { settled: new Set<string>(), retryable: new Set<string>() }
    const settled = logState.settled
    const dueKeys: string[] = []
    const skippedKeys: string[] = []
    let needsSummary = false
    let maxLagMs = -1
    const addResult = (
      result: ReturnType<typeof computeReminders>,
      fixedKinds: boolean,
    ): void => {
      for (const item of result.due) {
        dueKeys.push(item.key)
        const lag = now - item.dueAt
        if (lag > maxLagMs) maxLagMs = lag
        if (
          fixedKinds &&
          (item.kind === 'summary' || item.kind === 'holiday')
        ) {
          needsSummary = true
        }
      }
      for (const key of result.skipped) skippedKeys.push(key)
    }

    const roughFixedKeys = [...user.summaryKeys, ...user.holidayKeys]
    if (roughFixedKeys.some((key) => !settled.has(key))) {
      const result = computeReminders({
        now,
        notify: narrowNotify(user.notify, {
          summary: true,
          holiday: true,
        }),
        items: [],
        sentKeys: settled,
      })
      addResult(result, true)
    }

    const rawRows = candidateRowsByUser.get(user.userId) ?? []
    const rows =
      rawRows.length > 0 ? pruneCandidateRows(rawRows, settled) : []
    const wantsItem = rows.length > 0 && user.itemReminderEnabled
    const wantsDeadline =
      rows.length > 0 &&
      user.deadlinePossible &&
      user.notify.deadline.enabled
    if (wantsItem || wantsDeadline) {
      const from = shiftLocalDate(user.clock.date, -1)
      let to = shiftLocalDate(user.clock.date, 1)
      if (wantsDeadline) {
        const deadlineRange = reminderDateRange(
          now,
          narrowNotify(user.notify, { deadline: true }),
        )
        if (deadlineRange.to > to) to = deadlineRange.to
      }
      const cal = buildCalendar(rows)
      const expanded = safeItemsFor(
        expandCalendar(cal.events, cal.overrides, from, to),
      )
      if (wantsItem) {
        const itemNotify = narrowNotify(user.notify, {
          itemReminder: true,
        })
        const result = computeReminders({
          now,
          notify: itemNotify,
          items: expanded.filter((item) => item.kind === 'event'),
          sentKeys: settled,
        })
        addResult(result, false)
      }
      if (wantsDeadline) {
        const deadlineNotify = narrowNotify(user.notify, {
          deadline: true,
        })
        const result = computeReminders({
          now,
          notify: deadlineNotify,
          items: expanded.filter((item) => item.kind === 'deadline'),
          sentKeys: settled,
        })
        addResult(result, false)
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
    const logState =
      logStates.get(user.userId) ??
      { settled: new Set<string>(), retryable: new Set<string>() }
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
      settledKeys: logState.settled,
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
      const cal = buildCalendar(rows)
      const expanded = expandCalendar(
        cal.events,
        cal.overrides,
        range.from,
        range.to,
      )
      const result = computeReminders({
        now,
        notify: user.notify,
        items: safeItemsFor(expanded),
        sentKeys: user.settledKeys,
      })
      if (result.skipped.length > 0) {
        for (const key of result.skipped) {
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
      const message =
        result.message ??
        `${NOTIFY_TEXT_PREFIX}${result.due.map((item) => item.text).join('\n')}`
      const [title, ...lines] = message.split('\n')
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
