// 随机对照：12 个人、3 个时区，从 runReminderJob 一分钟一分钟跑 2 天，
// 再拿每个人每分钟「全部日程直接调 computeReminders」的直白结果当唯一期望。
import { env } from 'cloudflare:test'
import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NOTIFY,
  type Notify,
} from '../../shared/schemas/notify.ts'
import {
  expandCalendar,
  type CalendarEventSource,
  type CalendarOverrideSource,
} from '../../shared/logic/calendarItems.ts'
import {
  computeReminders,
  reminderDateRange,
} from '../../shared/logic/reminders.ts'
import { NOTIFY_TEXT_PREFIX } from '../../shared/logic/notifyText.ts'
import type { RecurrenceRule } from '../../shared/logic/recurrence.ts'
import { shiftLocalDate } from '../../shared/logic/timezone.ts'
import { encryptText } from '../platform/crypto.ts'
import { batchRaw, createDb } from '../platform/db.ts'
import { getEncryptionKey } from '../platform/secrets.ts'
import { newUuidV7 } from '../platform/id.ts'
import {
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
} from '../platform/test-utils.ts'
import type { FetchLike } from '../services/push/http.ts'
import { localClock, runReminderJob } from './reminders.ts'

const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const SENDKEY_BASE = 'SCTFAKEKEYFORTEST0000'
const DAY_MS = 24 * 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
const TIME_ZONES = [
  'Asia/Shanghai',
  'America/Los_Angeles',
  'Europe/London',
] as const
const TIMED_REMINDS = [0, 5, 15, 30, 60, 1440] as const
const ALL_DAY_REMINDS = [-480, 0, 240, 480, 1440] as const
const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

function testEnv(): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    ENCRYPTION_KEY,
  } as Env
}

function testKey(): Uint8Array {
  const key = getEncryptionKey({ ENCRYPTION_KEY })
  if (!key) throw new Error('测试假密钥应当能解析')
  return key
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function int(random: () => number, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1))
}

function pick<T>(random: () => number, values: readonly T[]): T {
  return values[int(random, 0, values.length - 1)]
}

function timeFromMinutes(total: number): string {
  const mod = ((total % 1440) + 1440) % 1440
  return `${String(Math.floor(mod / 60)).padStart(2, '0')}:${String(
    mod % 60,
  ).padStart(2, '0')}`
}

function minutesFromTime(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
}

function makeNotify(random: () => number): Notify {
  const summaryOptions = ['07:30', '08:00', '12:30', '23:55']
  const deadlineOptions = ['09:00', '20:00', '23:30']
  return {
    ...DEFAULT_NOTIFY,
    summary: {
      enabled: true,
      time: pick(random, summaryOptions),
    },
    deadline: {
      enabled: random() < 0.8,
      daysBefore: pick(random, [1, 2, 3]),
      time: pick(random, deadlineOptions),
    },
    itemReminder: { enabled: random() < 0.95 },
    holiday: { enabled: false },
    tz: pick(random, TIME_ZONES),
  }
}

interface SeededEvent {
  source: CalendarEventSource
  overrides: CalendarOverrideSource[]
}

function makeEvent(
  id: string,
  patch: Partial<CalendarEventSource> &
    Pick<CalendarEventSource, 'date'>,
): CalendarEventSource {
  const allDay = patch.allDay ?? false
  const startTime = allDay ? null : (patch.startTime ?? '10:00')
  const endTime = allDay ? null : (patch.endTime ?? '11:00')
  return {
    id,
    kind: patch.kind ?? 'event',
    title: patch.title ?? `日程${id}`,
    note: '',
    categoryId: null,
    date: patch.date,
    allDay,
    startTime,
    endTime,
    remindMinutes: patch.remindMinutes ?? null,
    rule: patch.rule ?? { type: 'none' },
    completedAt: patch.completedAt ?? null,
  }
}

function dateDayOfWeek(date: string): string {
  return WEEKDAY_CODES[new Date(`${date}T00:00:00Z`).getUTCDay()]
}

function buildUserEvents(
  random: () => number,
  prefix: string,
  notify: Notify,
  day0: string,
  day1: string,
  daysBefore: number,
): SeededEvent[] {
  const events: SeededEvent[] = []
  let count = 0
  const nextId = (): string => {
    count += 1
    return `${prefix}-ev${count}`
  }
  const add = (
    patch: Partial<CalendarEventSource> & Pick<CalendarEventSource, 'date'>,
    overrides: CalendarOverrideSource[] = [],
  ): void => {
    const source = makeEvent(nextId(), patch)
    events.push({
      source,
      overrides: overrides.map((override) => ({
        ...override,
        eventId: source.id,
      })),
    })
  }
  const daily: RecurrenceRule = { type: 'rrule', rrule: 'FREQ=DAILY' }
  const before = shiftLocalDate(day0, -2)

  // 和每日汇总同一分钟到点的日程：多数人会和汇总合成一条。
  const summaryMinutes = minutesFromTime(notify.summary.time)
  if (summaryMinutes < 23 * 60) {
    const start = minutesFromTime(notify.summary.time) + 15
    add({
      date: before,
      startTime: timeFromMinutes(start),
      endTime: timeFromMinutes(start + 30),
      remindMinutes: 15,
      rule: daily,
    })
  } else {
    // 23:55 的汇总：00:10 的日程提前 30 分钟，正好跨零点到前一天 23:40。
    add({
      date: before,
      startTime: '00:10',
      endTime: '01:00',
      remindMinutes: 30,
      rule: daily,
    })
  }

  // 单次改时间。
  const timeEventId = nextId()
  const timeEvent = makeEvent(timeEventId, {
    date: before,
    startTime: '09:00',
    endTime: '10:00',
    remindMinutes: 15,
    rule: daily,
  })
  events.push({
    source: timeEvent,
    overrides: [
      {
        eventId: timeEventId,
        occurrenceDate: day0,
        action: 'modify',
        patch: {
          startTime: '14:00',
          endTime: '15:00',
          remindMinutes: 30,
        },
      },
    ],
  })

  // 一次取消、另一次改到别的日子。
  const moveEventId = nextId()
  const moveEvent = makeEvent(moveEventId, {
    date: before,
    startTime: '11:00',
    endTime: '12:00',
    remindMinutes: 15,
    rule: daily,
  })
  events.push({
    source: moveEvent,
    overrides: [
      {
        eventId: moveEventId,
        occurrenceDate: day0,
        action: 'cancel',
        patch: {},
      },
      {
        eventId: moveEventId,
        occurrenceDate: day1,
        action: 'modify',
        patch: { date: shiftLocalDate(day1, 1) },
      },
    ],
  })

  // 勾掉这一天，下一天照发。
  const doneEventId = nextId()
  const doneEvent = makeEvent(doneEventId, {
    date: before,
    startTime: '16:00',
    endTime: '17:00',
    remindMinutes: 15,
    rule: daily,
  })
  events.push({
    source: doneEvent,
    overrides: [
      {
        eventId: doneEventId,
        occurrenceDate: day0,
        action: 'modify',
        patch: {},
        completedAt: `${day0}T00:00:00.000Z`,
      },
    ],
  })

  // 每周一次，多数日子碰不上。
  const weeklyDate = shiftLocalDate(day0, -int(random, 1, 6))
  add({
    date: weeklyDate,
    startTime: timeFromMinutes(int(random, 6 * 60, 22 * 60)),
    endTime: timeFromMinutes(int(random, 6 * 60, 22 * 60) + 60),
    remindMinutes: pick(random, TIMED_REMINDS),
    rule: {
      type: 'rrule',
      rrule: `FREQ=WEEKLY;BYDAY=${dateDayOfWeek(weeklyDate)}`,
    },
  })

  // 单次改类别：日程这一次改成截止，截止这一次改成日程。
  const toDeadlineId = nextId()
  const toDeadline = makeEvent(toDeadlineId, {
    date: before,
    startTime: '08:00',
    endTime: '09:00',
    remindMinutes: 15,
    rule: daily,
  })
  events.push({
    source: toDeadline,
    overrides: [
      {
        eventId: toDeadlineId,
        occurrenceDate: day1,
        action: 'modify',
        patch: {
          kind: 'deadline',
          date: shiftLocalDate(day1, daysBefore),
          startTime: '23:59',
          endTime: null,
          remindMinutes: null,
        },
      },
    ],
  })
  const toEventId = nextId()
  const toEvent = makeEvent(toEventId, {
    kind: 'deadline',
    date: before,
    startTime: '23:59',
    endTime: null,
    remindMinutes: null,
    rule: daily,
  })
  events.push({
    source: toEvent,
    overrides: [
      {
        eventId: toEventId,
        occurrenceDate: day1,
        action: 'modify',
        patch: {
          kind: 'event',
          date: day1,
          startTime: '10:15',
          endTime: '11:00',
          remindMinutes: 15,
        },
      },
    ],
  })

  // 不重复的日程：两天里各有几条。
  for (const date of [day0, day1]) {
    const start = int(random, 0, 23 * 60 + 30)
    add({
      date,
      startTime: timeFromMinutes(start),
      endTime: timeFromMinutes(start + int(random, 15, 90)),
      remindMinutes: pick(random, TIMED_REMINDS),
    })
  }

  // 全天日程（提前量有正有负）。
  add({
    date: day1,
    allDay: true,
    remindMinutes: pick(random, ALL_DAY_REMINDS),
  })

  // 跨零点的定时日程：00:10 提前 30 分钟，前一天 23:40 就要提醒。
  add({
    date: day1,
    startTime: '00:10',
    endTime: '01:00',
    remindMinutes: 30,
  })

  // 截止（不重复的和每天重复的都有）。
  add({
    kind: 'deadline',
    date: shiftLocalDate(day0, daysBefore),
    startTime: '23:59',
    endTime: null,
    remindMinutes: null,
  })
  add({
    kind: 'deadline',
    date: shiftLocalDate(day1, daysBefore),
    startTime: '23:59',
    endTime: null,
    remindMinutes: null,
  })
  add({
    kind: 'deadline',
    date: shiftLocalDate(day0, -1),
    startTime: '23:59',
    endTime: null,
    remindMinutes: null,
    rule: daily,
  })

  return events
}

async function seedUserWithEvents(
  userId: string,
  notify: Notify,
  seeded: SeededEvent[],
  keyToUser: Map<string, string>,
): Promise<void> {
  await insertUser(userId, userId.replace(/-/g, '_'))
  const sendKey = `${SENDKEY_BASE}${userId.replace(/[^A-Za-z0-9]/g, '')}`.slice(
    0,
    30,
  )
  keyToUser.set(sendKey, userId)
  const secret = await encryptText(
    testKey(),
    sendKey,
    { userId, purpose: 'push:serverchan' },
  )
  if (!secret) throw new Error('测试加密失败')
  await execSql(
    `INSERT INTO push_channels (
       id, user_id, provider, secret_encrypted, enabled,
       last_success_at, last_error, session_encrypted,
       updates_cursor, last_spoke_at, state, created_at
     ) VALUES (?, ?, 'serverchan', ?, 1, NULL, NULL, NULL, NULL, NULL, 'ok', ?)`,
    [newUuidV7(), userId, secret, '2026-01-01T00:00:00.000Z'],
  )
  await execSql(
    `INSERT INTO user_prefs (user_id, notify) VALUES (?, ?)`,
    [userId, JSON.stringify(notify)],
  )
  const statements: Array<{ sql: string; params: unknown[] }> = []
  for (const entry of seeded) {
    const event = entry.source
    const ruleType = event.rule.type === 'rrule' ? 'rrule' : 'none'
    const ruleParams =
      event.rule.type === 'rrule'
        ? JSON.stringify({ rrule: event.rule.rrule })
        : null
    statements.push({
      sql: `INSERT INTO events (
              id, user_id, title, note, kind, category_id, date, all_day,
              start_time, end_time, tz, rule_type, rule_params,
              remind_minutes, completed_at, save_id, visibility,
              created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, '', ?, NULL, ?, ?, ?, ?, 'Asia/Shanghai',
                      ?, ?, ?, ?, '', 'private',
                      '2026-01-01T00:00:00.000Z',
                      '2026-01-01T00:00:00.000Z', NULL)`,
      params: [
        event.id,
        userId,
        event.title,
        event.kind,
        event.date,
        event.allDay ? 1 : 0,
        event.startTime,
        event.endTime,
        ruleType,
        ruleParams,
        event.remindMinutes,
        event.completedAt,
      ],
    })
    for (const override of entry.overrides) {
      statements.push({
        sql: `INSERT INTO event_overrides (
                id, event_id, user_id, occurrence_date, action, patch,
                completed_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [
          newUuidV7(),
          event.id,
          userId,
          override.occurrenceDate,
          override.action,
          typeof override.patch === 'string'
            ? override.patch
            : JSON.stringify(override.patch ?? {}),
          override.completedAt ?? null,
        ],
      })
    }
  }
  for (let start = 0; start < statements.length; start += 60) {
    await batchRaw(
      createDb(testEnv()),
      statements.slice(start, start + 60),
    )
  }
}

async function runSeed(seed: number): Promise<void> {
  await prepareDatabase()
  const random = mulberry32(seed * 104729 + 17)
  const start =
    seed === 1
      ? Date.parse('2027-03-13T08:00:00Z')
      : Date.parse('2026-12-14T00:00:00Z') + seed * 5 * DAY_MS
  const totalMinutes = 2 * 1440
  const end = start + totalMinutes * MINUTE_MS

  const keyToUser = new Map<string, string>()
  interface UserSpec {
    userId: string
    notify: Notify
    seeded: SeededEvent[]
    fullItems: ReturnType<typeof expandCalendar>
  }
  const users: UserSpec[] = []
  for (let i = 0; i < 12; i += 1) {
    const userId = `u-rand-${seed}-${String(i).padStart(2, '0')}`
    const notify = makeNotify(random)
    const day0 = localClock(start, notify.tz).date
    const day1 = shiftLocalDate(day0, 1)
    const seeded = buildUserEvents(
      random,
      `seed${seed}-u${i}`,
      notify,
      day0,
      day1,
      notify.deadline.daysBefore,
    )
    await seedUserWithEvents(userId, notify, seeded, keyToUser)
    // 正式代码每分钟用 reminderDateRange 展开；对照也取同一段时间范围。
    const startRange = reminderDateRange(start, notify)
    const endRange = reminderDateRange(end, notify)
    const from =
      startRange.from < endRange.from ? startRange.from : endRange.from
    const to = startRange.to > endRange.to ? startRange.to : endRange.to
    const fullItems = expandCalendar(
      seeded.map((entry) => entry.source),
      seeded.flatMap((entry) => entry.overrides),
      from,
      to,
    )
    users.push({ userId, notify, seeded, fullItems })
  }

  // 直白对照：每个人每分钟用全部日程直接调 computeReminders。
  const handled = new Map<string, Set<string>>()
  const expected = new Map<
    string,
    { key: string; userId: string; dueAt: number; text: string }
  >()
  const expectKey = (userId: string, key: string): string =>
    `${userId}\u0000${key}`
  for (const user of users) handled.set(user.userId, new Set())
  for (let minute = 0; minute < totalMinutes; minute += 1) {
    const now = start + minute * MINUTE_MS
    for (const user of users) {
      const sentKeys = handled.get(user.userId)
      if (!sentKeys) throw new Error('缺少对照状态')
      const result = computeReminders({
        now,
        notify: user.notify,
        items: user.fullItems,
        sentKeys,
      })
      for (const item of result.due) {
        const composite = expectKey(user.userId, item.key)
        if (!expected.has(composite)) {
          expected.set(composite, {
            key: item.key,
            userId: user.userId,
            dueAt: item.dueAt,
            text: item.text,
          })
        }
        sentKeys.add(item.key)
      }
      for (const key of result.skipped) sentKeys.add(key)
    }
  }
  expect(expected.size).toBeGreaterThan(30)

  // 随机挑一段连续 11 分钟让发送失败，保证至少有一条会超时。
  const windowCandidates = [...expected.values()].filter((value) => {
    const dueMinute = Math.floor((value.dueAt - start) / MINUTE_MS)
    return dueMinute >= 240 && dueMinute <= totalMinutes - 300
  })
  expect(windowCandidates.length).toBeGreaterThan(0)
  const failTarget = windowCandidates[int(random, 0, windowCandidates.length - 1)]
  const failStartMinute = Math.floor(
    (failTarget.dueAt - start) / MINUTE_MS,
  )
  const failEndMinute = failStartMinute + 11

  // 被测：同一段时间一分钟一分钟真的跑任务。
  let sends = 0
  let currentMinute = 0
  const actualMessages = new Map<
    string,
    { title: string; desp: string }
  >()
  const fetchImpl: FetchLike = async (input, init) => {
    const url = String(input)
    const match = /sctapi\.ftqq\.com\/([^/]+)\.send/.exec(url)
    if (!match) {
      throw new Error(`随机测试不该请求这个地址：${url}`)
    }
    if (
      currentMinute >= failStartMinute &&
      currentMinute < failEndMinute
    ) {
      return new Response(
        JSON.stringify({ code: 500, message: 'factory error' }),
        {
          status: 500,
          headers: { 'content-type': 'application/json' },
        },
      )
    }
    const userId = keyToUser.get(match[1] ?? '')
    if (!userId) throw new Error('随机测试收到未知的 SendKey')
    const form = new URLSearchParams(String(init?.body ?? ''))
    const title = form.get('title') ?? ''
    const desp = form.get('desp') ?? ''
    const unescape = (value: string): string =>
      value
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/\\([\\`*_{}[\]()#+\-.!|~])/g, '$1')
    const cleanTitle = unescape(title)
    const cleanDesp = unescape(desp)
    actualMessages.set(`${userId}|${currentMinute}`, {
      title: cleanTitle,
      desp: cleanDesp,
    })
    sends += 1
    return new Response(JSON.stringify({ code: 0, message: 'ok' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    for (let minute = 0; minute < totalMinutes; minute += 1) {
      const now = start + minute * MINUTE_MS
      currentMinute = minute
      await runReminderJob({
        key: testKey(),
        getDb: () => createDb(testEnv()),
        fetch: fetchImpl,
        now: () => now,
      })
    }
  } finally {
    logSpy.mockRestore()
  }

  const rows = await queryAll<{
    user_id: string
    status: string
    items: string
    created_at: string
  }>(
    `SELECT user_id, status, items, created_at FROM push_log
      WHERE status IN ('sent', 'failed')`,
  )
  const failedRows = rows.filter((row) => row.status === 'failed')
  expect(failedRows, `seed=${seed} 不该有发失败的记录`).toEqual([])
  expect(rows).toHaveLength(sends)
  const seen = new Map<string, { userId: string; sentAt: number }>()
  for (const row of rows) {
    let keys: string[] = []
    try {
      const parsed = JSON.parse(row.items) as { keys?: unknown }
      if (Array.isArray(parsed.keys)) {
        keys = parsed.keys.filter(
          (key): key is string => typeof key === 'string',
        )
      }
    } catch {
      keys = []
    }
    expect(keys.length, `seed=${seed} 发出的记录缺少 key`).toBeGreaterThan(0)
    const sentAt = Date.parse(row.created_at)
    const sentMinute = Math.round((sentAt - start) / MINUTE_MS)
    for (const key of keys) {
      const composite = expectKey(row.user_id, key)
      const target = expected.get(composite)
      expect(
        target,
        `seed=${seed} ${row.user_id} 多发了不该发的 key：${key}`,
      ).toBeDefined()
      if (!target) continue
      expect(seen.has(composite), `seed=${seed} ${key} 发了不止一次`).toBe(
        false,
      )
      seen.set(composite, { userId: row.user_id, sentAt })
      expect(
        sentAt,
        `seed=${seed} ${key} 早于到点时间`,
      ).toBeGreaterThanOrEqual(target.dueAt)
      expect(
        sentAt - target.dueAt,
        `seed=${seed} ${key} 超过 10 分钟才发`,
      ).toBeLessThanOrEqual(10 * MINUTE_MS)
    }
    const expectedTexts = keys.map(
      (key) => expected.get(expectKey(row.user_id, key))?.text ?? '',
    )
    const firstText = expectedTexts[0] ?? ''
    const firstBreak = firstText.indexOf('\n')
    const firstLine =
      firstBreak < 0 ? firstText : firstText.slice(0, firstBreak)
    const restTexts =
      firstBreak < 0
        ? expectedTexts.slice(1)
        : [firstText.slice(firstBreak + 1), ...expectedTexts.slice(1)]
    const expectedMessage =
      restTexts.length > 0
        ? `${NOTIFY_TEXT_PREFIX}${firstLine}\n${restTexts.join('\n\n')}`
        : `${NOTIFY_TEXT_PREFIX}${firstText}`
    const rawActual = actualMessages.get(
      `${row.user_id}|${sentMinute}`,
    )
    const actualMessage =
      rawActual === undefined
        ? undefined
        : rawActual.title.endsWith('…')
          ? rawActual.desp
          : rawActual.desp === rawActual.title
            ? keys.length > 1
              ? `${rawActual.title}\n${
                  rawActual.desp.startsWith(NOTIFY_TEXT_PREFIX)
                    ? rawActual.desp.slice(NOTIFY_TEXT_PREFIX.length)
                    : rawActual.desp
                }`
              : rawActual.desp
            : rawActual.title.length === 0
              ? rawActual.desp
              : `${rawActual.title}\n${
                  rawActual.desp.startsWith(NOTIFY_TEXT_PREFIX)
                    ? rawActual.desp.slice(NOTIFY_TEXT_PREFIX.length)
                    : rawActual.desp
                }`
    expect(
      actualMessage,
      `seed=${seed} ${row.user_id} 推送文字不对`,
    ).toBe(expectedMessage)
  }
  const forcedTimeout = new Set<string>()
  for (const [composite, value] of expected) {
    const minMinute = Math.max(
      0,
      Math.ceil((value.dueAt - start) / MINUTE_MS),
    )
    const maxMinute = Math.min(
      totalMinutes - 1,
      Math.floor((value.dueAt + 10 * MINUTE_MS - start) / MINUTE_MS),
    )
    let allFailed = minMinute <= maxMinute
    for (
      let minute = minMinute;
      allFailed && minute <= maxMinute;
      minute += 1
    ) {
      if (
        minute < failStartMinute ||
        minute >= failEndMinute
      ) {
        allFailed = false
      }
    }
    if (allFailed) forcedTimeout.add(composite)
  }
  expect(forcedTimeout.size).toBeGreaterThan(0)
  const unexpectedMissing = [...expected.entries()]
    .filter(
      ([composite]) =>
        !seen.has(composite) && !forcedTimeout.has(composite),
    )
    .map(([, value]) => `${value.userId}:${value.key}`)
  expect(
    unexpectedMissing,
    `seed=${seed} 没超时却漏发：${unexpectedMissing.slice(0, 5).join(', ')}`,
  ).toEqual([])
  const sentButTimedOut = [...seen.keys()].filter((composite) =>
    forcedTimeout.has(composite),
  )
  expect(
    sentButTimedOut,
    `seed=${seed} 超时了还发：${sentButTimedOut.slice(0, 5).join(', ')}`,
  ).toEqual([])
}

describe('随机对照：12 人 3 时区，跑 2 天（含洛杉矶夏令时）', () => {
  for (let seed = 1; seed <= 5; seed += 1) {
    it(
      `随机种子 ${seed}${seed === 1 ? '（跨洛杉矶夏令时 2027-03-14）' : ''}`,
      async () => {
        await runSeed(seed)
      },
      55000,
    )
  }
})
