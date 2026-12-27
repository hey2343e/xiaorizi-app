// 定时任务：每分钟按每个人的设置算一次该发哪些提醒，合并后走现有推送通道发出。
// 先用便宜的办法挑人，再只对最多 5 个人展开日程；查询尽量合并、批量做。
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

export const MAX_FULL_COMPUTE_USERS = 5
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
  /** 测试可注入：只有出现农历重复时才调用。 */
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
}

interface CandidateUser {
  userId: string
  role: string
  notify: Notify
  tz: string
  clock: LocalClock
  dstAround: boolean
  summaryKeys: string[]
  holidayKeys: string[]
  deadlinePossible: boolean
  itemPossible: boolean
  itemLag: number
  settledKeys: Set<string>
  priorityLag: number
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
  for (const row of rowsByUser.get(userId) ?? []) {
    const items = parsePushLogItems(row.items)
    const rowKeys = new Set<string>()
    if (typeof row.dedupe_key === 'string' && row.dedupe_key.length > 0) {
      rowKeys.add(row.dedupe_key)
    }
    for (const key of items.keys) rowKeys.add(key)
    if (row.status === 'failed' && pushLogFailedCanRetry(row, now)) {
      continue
    }
    for (const key of rowKeys) settled.add(key)
  }
  return { settled }
}

async function loadPrefilterRows(
  db: Database,
  users: ReadonlyArray<{
    userId: string
    clock: LocalClock
    dstAround: boolean
  }>,
): Promise<PrefilterEventRow[]> {
  if (users.length === 0) return []
  const targetJson = JSON.stringify(
    users.map((user) => ({
      uid: user.userId,
      nowMin: user.clock.nowMin,
      dst: user.dstAround ? 1 : 0,
      today: user.clock.date,
      yesterday: shiftLocalDate(user.clock.date, -1),
      tomorrow: shiftLocalDate(user.clock.date, 1),
    })),
  )
  const startMin = (alias: string): string =>
    `(CAST(substr(${alias}.start_time, 1, 2) AS INTEGER) * 60 + CAST(substr(${alias}.start_time, 4, 2) AS INTEGER))`
  const baseDueClock = `(CASE
    WHEN e.all_day = 1 THEN
      CASE WHEN e.remind_minutes BETWEEN -1439 AND 1440
        THEN (((0 - e.remind_minutes) % 1440) + 1440) % 1440
        ELSE NULL END
    WHEN e.remind_minutes >= 0
      AND e.start_time IS NOT NULL
      AND length(e.start_time) = 5
      THEN ((((${startMin('e')} - e.remind_minutes) % 1440) + 1440) % 1440)
    ELSE NULL END)`
  const hasReminderOverride = (alias: string): string => `EXISTS (
    SELECT 1 FROM event_overrides om
     WHERE om.event_id = ${alias}.id AND om.user_id = ${alias}.user_id
       AND om.action = 'modify'
       AND json_valid(om.patch)
       AND (
         json_extract(om.patch, '$.remindMinutes') IS NOT NULL
         OR ${alias}.remind_minutes IS NOT NULL
       )
  )`
  return queryRaw<PrefilterEventRow>(
    db,
    `WITH target AS (
       SELECT json_extract(value, '$.uid') AS uid,
              CAST(json_extract(value, '$.nowMin') AS INTEGER) AS now_min,
              CAST(json_extract(value, '$.dst') AS INTEGER) AS dst,
              json_extract(value, '$.today') AS today,
              json_extract(value, '$.yesterday') AS yesterday,
              json_extract(value, '$.tomorrow') AS tomorrow
         FROM json_each(?)
     ),
     base AS (
       SELECT e.user_id, e.id, e.kind, e.date, e.all_day,
              e.start_time, e.remind_minutes, e.rule_type,
              t.now_min AS now_min, t.dst AS dst,
              t.today AS today, t.yesterday AS yesterday,
              t.tomorrow AS tomorrow,
              ${baseDueClock} AS due_clock
         FROM events e
         JOIN target t ON t.uid = e.user_id
        WHERE e.deleted_at IS NULL
     ),
     included AS (
       SELECT b.*
         FROM base b
        WHERE
          (b.dst = 1 AND (b.remind_minutes IS NOT NULL OR ${hasReminderOverride('b')}))
          OR (
            b.due_clock IS NOT NULL AND (
              ((((b.now_min - b.due_clock) % 1440) + 1440) % 1440) <= ${GRACE_MINUTES}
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
          OR ${hasReminderOverride('b')}
     )
     SELECT 'e' AS row_type, inc.user_id, inc.id, inc.kind, inc.date,
            inc.all_day, inc.start_time, inc.remind_minutes, inc.rule_type,
            NULL AS event_id, NULL AS occurrence_date,
            NULL AS action, NULL AS patch
       FROM included inc
     UNION ALL
     SELECT 'o' AS row_type, inc.user_id, NULL, NULL, NULL,
            NULL, NULL, NULL, NULL,
            o.event_id, o.occurrence_date, o.action, o.patch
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
      WHERE e.deleted_at IS NULL AND e.rule_type <> 'none'`,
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
  hasLunar: boolean
} {
  const events: CalendarEventSource[] = []
  const overrides: CalendarOverrideSource[] = []
  let hasLunar = false
  for (const row of rows) {
    if (row.row_type === 'e') {
      if (row.id === null || row.date === null) continue
      const ruleType = row.rule_type ?? 'none'
      if (ruleType === 'lunar_monthly' || ruleType === 'lunar_yearly') {
        hasLunar = true
      }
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
  return { events, overrides, hasLunar }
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

async function recordSkippedRows(
  db: Database,
  userId: string,
  keys: readonly string[],
  nowIso: string,
): Promise<void> {
  if (keys.length === 0) return
  const statements = keys.map((key) => ({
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
  }))
  await batchRaw(db, statements)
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
    itemPossible: boolean
    itemLag: number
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
      itemPossible: false,
      itemLag: 0,
    })
  }
  if (preUsers.length === 0) {
    cpuPause()
    deps.onCpu?.(cpuMs)
    return stats
  }

  // 单独提醒：只查设了提醒的日程和它们的单次改动，先用钟点做便宜筛选。
  const itemUsers = preUsers
    .filter((user) => user.itemReminderEnabled)
  if (itemUsers.length > 0) {
    cpuPause()
    const rows = await loadPrefilterRows(
      db,
      itemUsers.map((user) => ({
        userId: user.userId,
        clock: user.clock,
        dstAround: user.dstAround,
      })),
    )
    cpuResume()
    const rowsByUser = new Map<string, PrefilterEventRow[]>()
    for (const row of rows) {
      const list = rowsByUser.get(row.user_id) ?? []
      list.push(row)
      rowsByUser.set(row.user_id, list)
    }
    for (const user of preUsers) {
      if (!user.itemReminderEnabled) continue
      const result = evaluateItemPrefilter(
        rowsByUser.get(user.userId) ?? [],
        user.clock,
        user.dstAround,
      )
      user.itemPossible = result.possible
      user.itemLag = result.lag
    }
  }
  cpuPause()
  cpuResume()

  // 查最近 48 小时发过没有：看 dedupe_key 和 items.keys 两处。
  const logUserIds = preUsers.map((user) => user.userId)
  const logsByUser = await loadRecentLogs(db, logUserIds, now)
  cpuResume()
  const logStates = new Map<string, UserLogState>()
  for (const user of preUsers) {
    logStates.set(
      user.userId,
      buildLogState(logsByUser, user.userId, now),
    )
  }

  const candidates: CandidateUser[] = []
  for (const user of preUsers) {
    const settled = logStates.get(user.userId)?.settled ?? new Set<string>()
    const summaryCandidate = user.summaryKeys.some(
      (key) => !settled.has(key),
    )
    const holidayCandidate = user.holidayKeys.some(
      (key) => !settled.has(key),
    )
    if (
      !summaryCandidate &&
      !holidayCandidate &&
      !user.deadlinePossible &&
      !user.itemPossible
    ) {
      continue
    }
    let priorityLag = 0
    const summaryMinutes =
      parseMinutes(user.notify.summary.time) ?? DEFAULT_SUMMARY_MINUTES
    if (summaryCandidate) {
      priorityLag = Math.max(
        priorityLag,
        clockDiff(user.clock.nowMin, summaryMinutes),
      )
    }
    if (holidayCandidate) {
      priorityLag = Math.max(
        priorityLag,
        clockDiff(user.clock.nowMin, summaryMinutes),
      )
    }
    if (user.deadlinePossible) {
      const deadlineMinutes =
        parseMinutes(user.notify.deadline.time) ?? DEFAULT_DEADLINE_MINUTES
      const diff = clockDiff(user.clock.nowMin, deadlineMinutes)
      priorityLag = Math.max(
        priorityLag,
        diff <= GRACE_MINUTES ? diff : GRACE_MINUTES,
      )
    }
    if (user.itemPossible) {
      priorityLag = Math.max(priorityLag, user.itemLag)
    }
    candidates.push({
      userId: user.userId,
      role: user.role,
      notify: user.notify,
      tz: user.tz,
      clock: user.clock,
      dstAround: user.dstAround,
      summaryKeys: user.summaryKeys,
      holidayKeys: user.holidayKeys,
      deadlinePossible: user.deadlinePossible,
      itemPossible: user.itemPossible,
      itemLag: user.itemLag,
      settledKeys: settled,
      priorityLag,
    })
  }
  if (candidates.length === 0) {
    cpuPause()
    deps.onCpu?.(cpuMs)
    return stats
  }

  candidates.sort((a, b) => {
    if (a.priorityLag !== b.priorityLag) {
      return b.priorityLag - a.priorityLag
    }
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0
  })
  const ordered = rotateEqualPriority(candidates, now)
  const selected = ordered.slice(0, MAX_FULL_COMPUTE_USERS)
  stats.selected = selected.length
  cpuPause()

  // 一次把所有选中的人的日程和单次改动查出来，不一个人一条。
  const calendarRows = await loadFullCalendarRows(
    db,
    selected.map((user) => user.userId),
  )
  cpuResume()
  const rowsByUser = new Map<string, FullCalendarRow[]>()
  for (const row of calendarRows) {
    const list = rowsByUser.get(row.user_id) ?? []
    list.push(row)
    rowsByUser.set(row.user_id, list)
  }
  const fullByUser = new Map<
    string,
    ReturnType<typeof buildCalendar>
  >()
  let lunarNeeded = false
  for (const user of selected) {
    const data = buildCalendar(rowsByUser.get(user.userId) ?? [])
    fullByUser.set(user.userId, data)
    if (data.hasLunar) lunarNeeded = true
  }
  // 只有出现农历重复时才加载农历库。
  if (lunarNeeded) {
    if (deps.loadLunar) {
      await deps.loadLunar()
    } else {
      await import('../../shared/logic/lunar.ts')
    }
  }

  let cryptoKey: PreparedEncryptionKey | null = null
  const nowIso = new Date(now).toISOString()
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
      const data = fullByUser.get(user.userId)
      if (!data) continue
      const range = reminderDateRange(now, user.notify)
      const expanded = expandCalendar(
        data.events,
        data.overrides,
        range.from,
        range.to,
      )
      const safeItems = expanded.map((item) =>
        findBannedWord(item.title) !== null
          ? {
              ...item,
              title: BANNED_TITLE_REPLACEMENT,
            }
          : item,
      )
      const result = computeReminders({
        now,
        notify: user.notify,
        items: safeItems,
        sentKeys: user.settledKeys,
      })
      if (result.skipped.length > 0) {
        cpuPause()
        await recordSkippedRows(
          db,
          user.userId,
          result.skipped,
          nowIso,
        )
        cpuResume()
        stats.skipped += result.skipped.length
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

  cpuPause()
  deps.onCpu?.(cpuMs)
  if (stats.due > 0 || stats.failed > 0) {
    console.log(
      `cron remind users=${stats.selected} due=${stats.due} sent=${stats.sent} failed=${stats.failed} skipped=${stats.skipped}`,
    )
  }
  return stats
}

export { findBannedWord, BANNED_TITLE_REPLACEMENT }
