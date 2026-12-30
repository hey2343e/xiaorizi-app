// 截止的「每天提醒，直到截止」：走真的定时程序（固定期望值）。
import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NOTIFY,
  type Notify,
} from '../../shared/schemas/notify.ts'
import { DEFAULT_TIME_ZONE } from '../../shared/logic/timezone.ts'
import {
  dailyReminderSchedule,
  encodeDailyReminder,
} from '../../shared/logic/dailyReminder.ts'
import { encryptText } from '../platform/crypto.ts'
import { createDb } from '../platform/db.ts'
import { getEncryptionKey } from '../platform/secrets.ts'
import { newUuidV7 } from '../platform/id.ts'
import {
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
} from '../platform/test-utils.ts'
import type { FetchLike } from '../services/push/http.ts'
import { runReminderJob } from './reminders.ts'

const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const SENDKEY_BASE = 'SCTFAKEKEYDAILY0000'
const MINUTE_MS = 60 * 1000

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

function bj(date: string, time: string): number {
  return Date.parse(`${date}T${time}:00+08:00`)
}

function makeNotify(
  patch: {
    master?: boolean
    summary?: Partial<Notify['summary']>
    deadline?: Partial<Notify['deadline']>
    itemReminder?: Partial<Notify['itemReminder']>
    habit?: Partial<Notify['habit']>
    backup?: Partial<Notify['backup']>
    holiday?: Partial<Notify['holiday']>
    wish?: Partial<Notify['wish']>
    tz?: string
  } = {},
): Notify {
  return {
    ...DEFAULT_NOTIFY,
    master: patch.master ?? DEFAULT_NOTIFY.master,
    summary: {
      ...DEFAULT_NOTIFY.summary,
      enabled: false,
      ...patch.summary,
    },
    deadline: {
      enabled: true,
      daysBefore: 1,
      time: '20:00',
      ...patch.deadline,
    },
    itemReminder: {
      ...DEFAULT_NOTIFY.itemReminder,
      ...patch.itemReminder,
    },
    habit: {
      ...DEFAULT_NOTIFY.habit,
      enabled: false,
      ...patch.habit,
    },
    backup: {
      ...DEFAULT_NOTIFY.backup,
      enabled: false,
      ...patch.backup,
    },
    holiday: {
      ...DEFAULT_NOTIFY.holiday,
      enabled: false,
      ...patch.holiday,
    },
    wish: {
      ...DEFAULT_NOTIFY.wish,
      enabled: false,
      ...patch.wish,
    },
    tz: patch.tz ?? DEFAULT_TIME_ZONE,
  }
}

interface SeededUser {
  userId: string
  sendKey: string
  sends: string[]
  status: { code: number }
  fetch: FetchLike
}

async function seedUser(
  userId: string,
  notify: Notify,
): Promise<SeededUser> {
  await insertUser(userId, userId.replace(/[^a-z0-9]/gi, '_'))
  const sendKey = `${SENDKEY_BASE}${userId.replace(/[^A-Za-z0-9]/g, '')}`.slice(
    0,
    32,
  )
  const secret = await encryptText(testKey(), sendKey, {
    userId,
    purpose: 'push:serverchan',
  })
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
  const sends: string[] = []
  const status = { code: 200 }
  const fetchImpl: FetchLike = async (input, init) => {
    const url = String(input)
    if (!url.includes(`sctapi.ftqq.com/${sendKey}.send`)) {
      throw new Error(`测试不该请求这个地址：${url}`)
    }
    if (status.code !== 200) {
      return new Response(
        JSON.stringify({ code: status.code, message: 'factory error' }),
        {
          status: status.code,
          headers: { 'content-type': 'application/json' },
        },
      )
    }
    const form = new URLSearchParams(String(init?.body ?? ''))
    const title = form.get('title') ?? ''
    const desp = form.get('desp') ?? ''
    const prefix = '【小日子】'
    if (desp === title || title.length === 0) {
      sends.push(desp)
    } else {
      sends.push(
        `${title}\n${desp.startsWith(prefix) ? desp.slice(prefix.length) : desp}`,
      )
    }
    return new Response(JSON.stringify({ code: 0, message: 'ok' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { userId, sendKey, sends, status, fetch: fetchImpl }
}

async function seedEvent(options: {
  id: string
  userId: string
  kind?: 'event' | 'deadline'
  title: string
  date: string
  allDay?: boolean
  startTime?: string | null
  endTime?: string | null
  remindMinutes?: number | null
  ruleType?: string
  ruleParams?: string | null
  completedAt?: string | null
}): Promise<void> {
  const allDay = options.allDay ?? false
  await execSql(
    `INSERT INTO events (
       id, user_id, title, note, kind, category_id, date, all_day,
       start_time, end_time, tz, rule_type, rule_params, remind_minutes,
       completed_at, save_id, visibility, created_at, updated_at, deleted_at
     ) VALUES (?, ?, ?, '', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'private', ?, ?, NULL)`,
    [
      options.id,
      options.userId,
      options.title,
      options.kind ?? 'event',
      options.date,
      allDay ? 1 : 0,
      options.startTime === undefined
        ? allDay
          ? null
          : '10:00'
        : options.startTime,
      options.endTime === undefined
        ? allDay
          ? null
          : '11:00'
        : options.endTime,
      DEFAULT_TIME_ZONE,
      options.ruleType ?? 'none',
      options.ruleParams ?? null,
      options.remindMinutes ?? null,
      options.completedAt ?? null,
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
    ],
  )
}

async function seedOverride(options: {
  eventId: string
  userId: string
  occurrenceDate: string
  action?: 'cancel' | 'modify'
  patch?: Record<string, unknown>
  completedAt?: string | null
}): Promise<void> {
  await execSql(
    `INSERT INTO event_overrides (
       id, event_id, user_id, occurrence_date, action, patch, completed_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      newUuidV7(),
      options.eventId,
      options.userId,
      options.occurrenceDate,
      options.action ?? 'modify',
      JSON.stringify(options.patch ?? {}),
      options.completedAt ?? null,
    ],
  )
}

async function runAt(
  user: Pick<SeededUser, 'fetch'>,
  now: number,
): Promise<{
  selected: number
  due: number
  sent: number
  failed: number
  skipped: number
}> {
  const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    return await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: user.fetch,
      now: () => now,
    })
  } finally {
    logSpy.mockRestore()
  }
}

async function logs(userId: string): Promise<
  Array<{ dedupe_key: string; status: string; kind: string; items: string }>
> {
  return queryAll(
    `SELECT dedupe_key, status, kind, items FROM push_log
      WHERE user_id = ? ORDER BY rowid`,
    [userId],
  )
}

const DAILY_20 = encodeDailyReminder(366, '20:00')

beforeEach(async () => {
  await prepareDatabase()
})

describe('每天提醒表（走真的定时程序）', () => {
  it('现在就开始、20:00：12-28 到 1-01 每天一条，文字依次变化，统一那次不重复', async () => {
    const user = await seedUser(
      'u-daily-now',
      makeNotify({ deadline: { enabled: true, daysBefore: 1, time: '20:00' } }),
    )
    await seedEvent({
      id: 'dl-now',
      userId: user.userId,
      kind: 'deadline',
      title: '高数作业',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    const expected: Array<[string, string, string]> = [
      [
        '2026-12-28',
        'daily:dl-now:2027-01-01@2026-12-28T20:00',
        '【小日子】📌 4 天后截止：高数作业',
      ],
      [
        '2026-12-29',
        'daily:dl-now:2027-01-01@2026-12-29T20:00',
        '【小日子】📌 3 天后截止：高数作业',
      ],
      [
        '2026-12-30',
        'daily:dl-now:2027-01-01@2026-12-30T20:00',
        '【小日子】📌 2 天后截止：高数作业',
      ],
      [
        '2026-12-31',
        'daily:dl-now:2027-01-01@2026-12-31T20:00',
        '【小日子】📌 明天截止：高数作业',
      ],
      [
        '2027-01-01',
        'daily:dl-now:2027-01-01@2027-01-01T20:00',
        '【小日子】📌 今天 23:59 截止：高数作业',
      ],
    ]
    for (const [date, key, text] of expected) {
      const before = user.sends.length
      await runAt(user, bj(date, '20:00'))
      expect(user.sends.slice(before), date).toEqual([text])
      const rows = await logs(user.userId)
      expect(rows.filter((row) => row.dedupe_key === key)).toMatchObject([
        { status: 'sent', kind: 'deadline' },
      ])
    }
  })

  it('现在就开始、08:00：14:00 时今天的已过，从 12-29 起共 4 条', async () => {
    const user = await seedUser('u-daily-0800', makeNotify())
    await seedEvent({
      id: 'dl-0800',
      userId: user.userId,
      kind: 'deadline',
      title: '早提醒',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: encodeDailyReminder(366, '08:00'),
    })
    await runAt(user, bj('2026-12-28', '14:00'))
    expect(user.sends).toEqual([])
    for (const date of ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01']) {
      await runAt(user, bj(date, '08:00'))
    }
    expect(user.sends).toHaveLength(4)
    expect(user.sends[0]).toContain('3 天后截止：早提醒')
    expect(user.sends[3]).toContain('今天 23:59 截止：早提醒')
  })

  it('提前 3 天、20:00：12-28 不发，12-29 起共 4 条', async () => {
    const user = await seedUser('u-daily-3days', makeNotify())
    await seedEvent({
      id: 'dl-3',
      userId: user.userId,
      kind: 'deadline',
      title: '三天前',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: encodeDailyReminder(3, '20:00'),
    })
    await runAt(user, bj('2026-12-28', '20:00'))
    expect(user.sends).toEqual([])
    for (const date of ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01']) {
      await runAt(user, bj(date, '20:00'))
    }
    expect(user.sends).toHaveLength(4)
    expect(user.sends[0]).toContain('3 天后截止：三天前')
  })

  it('截止改成 1月1日 12:00、20:00 发：共 4 条，截止当天不发', async () => {
    const user = await seedUser('u-daily-noon', makeNotify())
    await seedEvent({
      id: 'dl-noon',
      userId: user.userId,
      kind: 'deadline',
      title: '中午截止',
      date: '2027-01-01',
      startTime: '12:00',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    for (const date of ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']) {
      await runAt(user, bj(date, '20:00'))
    }
    await runAt(user, bj('2027-01-01', '20:00'))
    expect(user.sends).toHaveLength(4)
    expect(user.sends[3]).toContain('明天截止：中午截止')
    expect(
      (await logs(user.userId)).some(
        (row) => row.dedupe_key === 'daily:dl-noon:2027-01-01@2027-01-01T20:00',
      ),
    ).toBe(false)
  })

  it('发的钟点和截止的钟点一样：当天不发', async () => {
    const user = await seedUser('u-daily-same', makeNotify())
    await seedEvent({
      id: 'dl-same',
      userId: user.userId,
      kind: 'deadline',
      title: '同钟点',
      date: '2027-01-01',
      startTime: '20:00',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    for (const date of ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']) {
      await runAt(user, bj(date, '20:00'))
    }
    await runAt(user, bj('2027-01-01', '20:00'))
    expect(user.sends).toHaveLength(4)
  })

  it('12-30 上午勾了：30 日起不发；取消勾选，后面的照常', async () => {
    const user = await seedUser('u-daily-check', makeNotify())
    await seedEvent({
      id: 'dl-check',
      userId: user.userId,
      kind: 'deadline',
      title: '改作业',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    await runAt(user, bj('2026-12-28', '20:00'))
    await runAt(user, bj('2026-12-29', '20:00'))
    await execSql(
      `UPDATE events SET completed_at = ? WHERE id = 'dl-check'`,
      ['2026-12-30T02:00:00.000Z'],
    )
    await runAt(user, bj('2026-12-30', '20:00'))
    await runAt(user, bj('2026-12-31', '20:00'))
    expect(user.sends).toHaveLength(2)
    await execSql(`UPDATE events SET completed_at = NULL WHERE id = 'dl-check'`)
    await runAt(user, bj('2026-12-31', '20:00'))
    await runAt(user, bj('2027-01-01', '20:00'))
    expect(user.sends).toHaveLength(4)
    expect(user.sends[2]).toContain('明天截止：改作业')
    expect(user.sends[3]).toContain('今天 23:59 截止：改作业')
  })

  it('统一的「截止日期」关着照发；「全部提醒」关着才不发', async () => {
    const deadlineOff = await seedUser(
      'u-daily-deadline-off',
      makeNotify({ deadline: { enabled: false } }),
    )
    await seedEvent({
      id: 'dl-off',
      userId: deadlineOff.userId,
      kind: 'deadline',
      title: '统一关也发',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    await runAt(deadlineOff, bj('2026-12-28', '20:00'))
    expect(deadlineOff.sends).toEqual([
      '【小日子】📌 4 天后截止：统一关也发',
    ])

    const masterOff = await seedUser(
      'u-daily-master-off',
      makeNotify({ master: false, deadline: { enabled: false } }),
    )
    await seedEvent({
      id: 'dl-master-off',
      userId: masterOff.userId,
      kind: 'deadline',
      title: '全关不发',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    await runAt(masterOff, bj('2026-12-28', '20:00'))
    expect(masterOff.sends).toEqual([])
    expect(await logs(masterOff.userId)).toEqual([])
  })

  it('每周五截止、现在就开始：只提醒最近那次；勾了就停，等周五过了，周六开始下一次', async () => {
    const user = await seedUser('u-daily-weekly', makeNotify())
    await seedEvent({
      id: 'dl-weekly',
      userId: user.userId,
      kind: 'deadline',
      title: '周五交',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=FR;WKST=MO' }),
    })
    await runAt(user, bj('2026-12-28', '20:00'))
    expect(user.sends).toEqual(['【小日子】📌 4 天后截止：周五交'])

    await seedOverride({
      eventId: 'dl-weekly',
      userId: user.userId,
      occurrenceDate: '2027-01-01',
      action: 'modify',
      patch: {},
      completedAt: '2026-12-30T02:00:00.000Z',
    })
    await runAt(user, bj('2026-12-30', '20:00'))
    await runAt(user, bj('2027-01-01', '20:00'))
    expect(user.sends).toHaveLength(1)
    await runAt(user, bj('2027-01-02', '20:00'))
    expect(user.sends).toHaveLength(2)
    expect(user.sends[1]).toBe('【小日子】📌 6 天后截止：周五交')
    const rows = await logs(user.userId)
    expect(rows.map((row) => row.dedupe_key)).toContain(
      'daily:dl-weekly:2027-01-08@2027-01-02T20:00',
    )
  })

  it('每天截止 + 每天提醒：每天一条，写当天那一次', async () => {
    const user = await seedUser('u-daily-recurring', makeNotify())
    await seedEvent({
      id: 'dl-everyday',
      userId: user.userId,
      kind: 'deadline',
      title: '每天截止',
      date: '2026-12-28',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    for (const date of ['2026-12-28', '2026-12-29', '2026-12-30']) {
      await runAt(user, bj(date, '20:00'))
    }
    expect(user.sends).toEqual([
      '【小日子】📌 今天 23:59 截止：每天截止',
      '【小日子】📌 今天 23:59 截止：每天截止',
      '【小日子】📌 今天 23:59 截止：每天截止',
    ])
    const keys = (await logs(user.userId)).map((row) => row.dedupe_key)
    expect(keys).toEqual([
      'daily:dl-everyday:2026-12-28@2026-12-28T20:00',
      'daily:dl-everyday:2026-12-29@2026-12-29T20:00',
      'daily:dl-everyday:2026-12-30@2026-12-30T20:00',
    ])
  })

  it('和每日汇总同一个时间：合成一条发', async () => {
    const user = await seedUser(
      'u-daily-merge',
      makeNotify({
        summary: { enabled: true, time: '20:00' },
        deadline: { enabled: false },
      }),
    )
    await seedEvent({
      id: 'dl-merge',
      userId: user.userId,
      kind: 'deadline',
      title: '合并发',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    await runAt(user, bj('2026-12-28', '20:00'))
    expect(user.sends).toHaveLength(1)
    expect(user.sends[0]).toBe(
      '【小日子】今天没有安排\n📌 4 天后截止：合并发',
    )
    const rows = await logs(user.userId)
    expect(rows).toHaveLength(1)
    expect(JSON.parse(rows[0]?.items ?? '{}').keys).toEqual([
      'summary:2026-12-28',
      'daily:dl-merge:2027-01-01@2026-12-28T20:00',
    ])
  })

  it('单独把日程的某一次改成截止：原来的「15 分钟前」不会被当成每天提醒', async () => {
    const user = await seedUser(
      'u-daily-switch-kind',
      makeNotify({ deadline: { enabled: false } }),
    )
    await seedEvent({
      id: 'ev-switch',
      userId: user.userId,
      title: '改类别',
      date: '2026-12-10',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-switch',
      userId: user.userId,
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: { kind: 'deadline', date: '2026-12-15' },
    })
    await runAt(user, bj('2026-12-15', '09:45'))
    await runAt(user, bj('2026-12-15', '20:00'))
    expect(user.sends).toEqual([])
    expect(await logs(user.userId)).toEqual([])
  })
})

describe('每天提醒的补充场景', () => {
  it('只给重复里的某一次开、关', async () => {
    const userOn = await seedUser('u-daily-one-on', makeNotify())
    await seedEvent({
      id: 'dl-one-on',
      userId: userOn.userId,
      kind: 'deadline',
      title: '只这一次开',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=FR;WKST=MO' }),
    })
    await seedOverride({
      eventId: 'dl-one-on',
      userId: userOn.userId,
      occurrenceDate: '2027-01-01',
      action: 'modify',
      patch: { remindMinutes: DAILY_20 },
    })
    await runAt(userOn, bj('2026-12-28', '20:00'))
    expect(userOn.sends).toEqual(['【小日子】📌 4 天后截止：只这一次开'])
    await runAt(userOn, bj('2027-01-09', '20:00'))
    expect(userOn.sends).toHaveLength(1)

    const userOff = await seedUser('u-daily-one-off', makeNotify())
    await seedEvent({
      id: 'dl-one-off',
      userId: userOff.userId,
      kind: 'deadline',
      title: '只这一次关',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=FR;WKST=MO' }),
    })
    await seedOverride({
      eventId: 'dl-one-off',
      userId: userOff.userId,
      occurrenceDate: '2027-01-01',
      action: 'modify',
      patch: { remindMinutes: null },
    })
    await runAt(userOff, bj('2026-12-28', '20:00'))
    expect(userOff.sends).toEqual(['【小日子】📌 11 天后截止：只这一次关'])
    const keys = (await logs(userOff.userId)).map((row) => row.dedupe_key)
    expect(keys).toEqual([
      'daily:dl-one-off:2027-01-08@2026-12-28T20:00',
    ])
  })

  it('截止那次的日期往前挪、往后挪，按挪过以后的日期提醒', async () => {
    const later = await seedUser('u-daily-move-later', makeNotify())
    await seedEvent({
      id: 'dl-move-later',
      userId: later.userId,
      kind: 'deadline',
      title: '往后挪',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=FR;WKST=MO' }),
    })
    await seedOverride({
      eventId: 'dl-move-later',
      userId: later.userId,
      occurrenceDate: '2027-01-01',
      action: 'modify',
      patch: { date: '2027-01-05' },
    })
    await runAt(later, bj('2026-12-28', '20:00'))
    expect(later.sends).toEqual(['【小日子】📌 8 天后截止：往后挪'])

    const earlier = await seedUser('u-daily-move-earlier', makeNotify())
    await seedEvent({
      id: 'dl-move-earlier',
      userId: earlier.userId,
      kind: 'deadline',
      title: '往前挪',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=FR;WKST=MO' }),
    })
    await seedOverride({
      eventId: 'dl-move-earlier',
      userId: earlier.userId,
      occurrenceDate: '2027-01-01',
      action: 'modify',
      patch: { date: '2026-12-30' },
    })
    await runAt(earlier, bj('2026-12-28', '20:00'))
    expect(earlier.sends).toEqual(['【小日子】📌 2 天后截止：往前挪'])
    const keys = (await logs(earlier.userId)).map((row) => row.dedupe_key)
    expect(keys).toEqual([
      'daily:dl-move-earlier:2027-01-01@2026-12-28T20:00',
    ])
  })

  it('到截止前一条都发不了：不发送也不记 skipped', async () => {
    const user = await seedUser('u-daily-none', makeNotify())
    await seedEvent({
      id: 'dl-none',
      userId: user.userId,
      kind: 'deadline',
      title: '来不及',
      date: '2026-12-28',
      startTime: '12:00',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    await runAt(user, bj('2026-12-28', '20:00'))
    expect(user.sends).toEqual([])
    expect(await logs(user.userId)).toEqual([])
  })

  it('洛杉矶夏令时换的那两天：按当地钟点发', async () => {
    const user = await seedUser(
      'u-daily-la-dst',
      makeNotify({ tz: 'America/Los_Angeles' }),
    )
    await seedEvent({
      id: 'dl-dst',
      userId: user.userId,
      kind: 'deadline',
      title: '夏令时',
      date: '2027-03-16',
      startTime: '23:59',
      endTime: null,
      remindMinutes: encodeDailyReminder(366, '02:30'),
    })
    // 3-13 02:30 PST = 10:30Z；3-14 02:30 不存在，03:30 PDT = 10:30Z；
    // 3-15 02:30 PDT = 09:30Z。
    await runAt(user, Date.parse('2027-03-13T10:30:00Z'))
    await runAt(user, Date.parse('2027-03-14T09:30:00Z')) // 当地 01:30，早了一小时
    await runAt(user, Date.parse('2027-03-14T10:30:00Z'))
    await runAt(user, Date.parse('2027-03-15T09:30:00Z'))
    expect(user.sends).toHaveLength(3)
    const keys = (await logs(user.userId)).map((row) => row.dedupe_key)
    expect(keys).toEqual([
      'daily:dl-dst:2027-03-16@2027-03-13T02:30',
      'daily:dl-dst:2027-03-16@2027-03-14T02:30',
      'daily:dl-dst:2027-03-16@2027-03-15T02:30',
    ])
  })

  it('当天发过再改到更晚的钟点会再发一次；改回更早的不发', async () => {
    const user = await seedUser('u-daily-clock', makeNotify())
    await seedEvent({
      id: 'dl-clock',
      userId: user.userId,
      kind: 'deadline',
      title: '改钟点',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    await runAt(user, bj('2026-12-28', '20:00'))
    expect(user.sends).toHaveLength(1)
    await execSql(
      `UPDATE events SET remind_minutes = ? WHERE id = 'dl-clock'`,
      [encodeDailyReminder(366, '21:00')],
    )
    await runAt(user, bj('2026-12-28', '20:30'))
    expect(user.sends).toHaveLength(1)
    await runAt(user, bj('2026-12-28', '21:00'))
    expect(user.sends).toHaveLength(2)
    expect(user.sends[1]).toContain('4 天后截止：改钟点')
    await execSql(
      `UPDATE events SET remind_minutes = ? WHERE id = 'dl-clock'`,
      [encodeDailyReminder(366, '19:00')],
    )
    await runAt(user, bj('2026-12-28', '21:05'))
    expect(user.sends).toHaveLength(2)
    const rows = await logs(user.userId)
    expect(rows.map((row) => row.dedupe_key)).toEqual([
      'daily:dl-clock:2027-01-01@2026-12-28T20:00',
      'daily:dl-clock:2027-01-01@2026-12-28T21:00',
    ])
  })

  it('截止挪了日期，今天已经按同一个钟点发过的不再发', async () => {
    const user = await seedUser('u-daily-move-after-sent', makeNotify())
    await seedEvent({
      id: 'dl-move-sent',
      userId: user.userId,
      kind: 'deadline',
      title: '今天忘挪日期',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    await runAt(user, bj('2026-12-28', '20:00'))
    expect(user.sends).toHaveLength(1)
    await execSql(
      `UPDATE events SET date = '2027-01-02' WHERE id = 'dl-move-sent'`,
    )
    await runAt(user, bj('2026-12-28', '20:05'))
    expect(user.sends).toHaveLength(1)
    expect(await logs(user.userId)).toHaveLength(1)
  })

  it('晚到 5 分钟补发，晚到 20 分钟记 skipped 不再发', async () => {
    const grace = await seedUser('u-daily-late-5', makeNotify())
    await seedEvent({
      id: 'dl-late-5',
      userId: grace.userId,
      kind: 'deadline',
      title: '晚到 5 分钟',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    await runAt(grace, bj('2026-12-28', '20:00') + 5 * MINUTE_MS)
    expect(grace.sends).toHaveLength(1)
    expect(await logs(grace.userId)).toMatchObject([
      { status: 'sent', dedupe_key: 'daily:dl-late-5:2027-01-01@2026-12-28T20:00' },
    ])

    const late = await seedUser('u-daily-late-20', makeNotify())
    await seedEvent({
      id: 'dl-late-20',
      userId: late.userId,
      kind: 'deadline',
      title: '晚到 20 分钟',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    await runAt(late, bj('2026-12-28', '20:00') + 20 * MINUTE_MS)
    expect(late.sends).toEqual([])
    expect(await logs(late.userId)).toMatchObject([
      {
        status: 'skipped',
        kind: 'deadline',
        dedupe_key: 'daily:dl-late-20:2027-01-01@2026-12-28T20:00',
      },
    ])
  })

  it('发失败再试：下一分钟重试发出去', async () => {
    const user = await seedUser('u-daily-retry', makeNotify())
    await seedEvent({
      id: 'dl-retry',
      userId: user.userId,
      kind: 'deadline',
      title: '失败再试',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    user.status.code = 500
    await runAt(user, bj('2026-12-28', '20:00'))
    expect(user.sends).toEqual([])
    expect(await logs(user.userId)).toMatchObject([
      { status: 'failed', dedupe_key: 'daily:dl-retry:2027-01-01@2026-12-28T20:00' },
    ])
    user.status.code = 200
    await runAt(user, bj('2026-12-28', '20:01'))
    expect(user.sends).toEqual(['【小日子】📌 4 天后截止：失败再试'])
  })

  it('两个人各一条；同一个人同一分钟并发跑两次只发一遍', async () => {
    const first = await seedUser('u-daily-two-a', makeNotify())
    const second = await seedUser('u-daily-two-b', makeNotify())
    for (const [id, user] of [
      ['dl-two-a', first],
      ['dl-two-b', second],
    ] as const) {
      await seedEvent({
        id,
        userId: user.userId,
        kind: 'deadline',
        title: '各一条',
        date: '2027-01-01',
        startTime: '23:59',
        endTime: null,
        remindMinutes: DAILY_20,
      })
    }
    await runAt(
      { fetch: async (input, init) => {
        return String(input).includes(first.sendKey)
          ? first.fetch(input, init)
          : second.fetch(input, init)
      } },
      bj('2026-12-28', '20:00'),
    )
    expect(first.sends).toHaveLength(1)
    expect(second.sends).toHaveLength(1)

    const solo = await seedUser('u-daily-concurrent', makeNotify())
    await seedEvent({
      id: 'dl-concurrent',
      userId: solo.userId,
      kind: 'deadline',
      title: '并发',
      date: '2027-01-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: DAILY_20,
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await Promise.all([
        runReminderJob({
          key: testKey(),
          getDb: () => createDb(testEnv()),
          fetch: solo.fetch,
          now: () => bj('2026-12-28', '20:00'),
        }),
        runReminderJob({
          key: testKey(),
          getDb: () => createDb(testEnv()),
          fetch: solo.fetch,
          now: () => bj('2026-12-28', '20:00'),
        }),
      ])
    } finally {
      logSpy.mockRestore()
    }
    expect(solo.sends).toHaveLength(1)
  })
})


describe('截止过了不补发、弹窗条数和定时任务一致（真的 runReminderJob 逐分钟）', () => {
  it('截止当天 12:00、每天 11:55：11:55 发；12:00 到 12:10 逐分钟跑都不再发', async () => {
    const onTime = await seedUser('u-dl-ontime', makeNotify())
    await seedEvent({
      id: 'dl-ontime',
      userId: onTime.userId,
      kind: 'deadline',
      title: '过了不补',
      date: '2026-12-28',
      startTime: '12:00',
      endTime: null,
      remindMinutes: encodeDailyReminder(366, '11:55'),
    })
    await runAt(onTime, bj('2026-12-28', '11:55'))
    expect(onTime.sends).toHaveLength(1)

    const late = await seedUser('u-dl-late', makeNotify())
    await seedEvent({
      id: 'dl-late-deadline',
      userId: late.userId,
      kind: 'deadline',
      title: '过了不补',
      date: '2026-12-28',
      startTime: '12:00',
      endTime: null,
      remindMinutes: encodeDailyReminder(366, '11:55'),
    })
    // 12:01（截止钟点过了）到 12:10 逐分钟走一遍：一条都不发。
    for (let minute = 1; minute <= 10; minute += 1) {
      await runAt(late, bj('2026-12-28', `12:${String(minute).padStart(2, '0')}`))
    }
    expect(late.sends).toEqual([])
  })

  it('20:05 新加、每天 20:00、现在就开始：弹窗从今天起共 3 条，逐分钟跑也只发 3 条', async () => {
    const user = await seedUser('u-dl-popup', makeNotify())
    const value = encodeDailyReminder(366, '20:00')
    const deadlineDate = '2026-12-30'
    const deadlineTime = '23:59'
    await seedEvent({
      id: 'dl-popup-job-match',
      userId: user.userId,
      kind: 'deadline',
      title: '弹窗和发送一致',
      date: deadlineDate,
      startTime: deadlineTime,
      endTime: null,
      remindMinutes: value,
    })
    const now = bj('2026-12-28', '20:05')
    const schedule = dailyReminderSchedule({
      deadlineDate,
      deadlineTime,
      value,
      now,
      timeZone: DEFAULT_TIME_ZONE,
    })
    expect(schedule.firstDate).toBe('2026-12-28')
    expect(schedule.count).toBe(3)

    const dates = ['2026-12-28', '2026-12-29', '2026-12-30']
    for (const date of dates) {
      const startMinute = date === '2026-12-28' ? 5 : 0
      for (let offset = 0; offset <= 10; offset += 1) {
        const minute = startMinute + offset
        if (minute > 59) break
        await runAt(
          user,
          bj(date, `20:${String(minute).padStart(2, '0')}`),
        )
      }
    }
    expect(user.sends).toHaveLength(schedule.count)
    expect(user.sends).toEqual([
      '【小日子】📌 2 天后截止：弹窗和发送一致',
      '【小日子】📌 明天截止：弹窗和发送一致',
      '【小日子】📌 今天 23:59 截止：弹窗和发送一致',
    ])
  })
})
