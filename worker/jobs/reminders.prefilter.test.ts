// 直接跑定时任务，把原先只是预筛对照的各类场景都走一遍真实数据库，
// 期望写成固定的 key 和文字。
import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NOTIFY,
  type Notify,
} from '../../shared/schemas/notify.ts'
import { DEFAULT_TIME_ZONE } from '../../shared/logic/timezone.ts'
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
const SENDKEY_BASE = 'SCTFAKEKEYFORTEST0000'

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

function makeNotify(
  patch: {
    summary?: Partial<Notify['summary']>
    deadline?: Partial<Notify['deadline']>
    itemReminder?: Partial<Notify['itemReminder']>
    holiday?: Partial<Notify['holiday']>
    tz?: string
  } = {},
): Notify {
  return {
    ...DEFAULT_NOTIFY,
    summary: { ...DEFAULT_NOTIFY.summary, ...patch.summary },
    deadline: { ...DEFAULT_NOTIFY.deadline, ...patch.deadline },
    itemReminder: {
      ...DEFAULT_NOTIFY.itemReminder,
      ...patch.itemReminder,
    },
    holiday: { ...DEFAULT_NOTIFY.holiday, ...patch.holiday },
    tz: patch.tz ?? DEFAULT_TIME_ZONE,
  }
}

interface SeededUser {
  userId: string
  sendKey: string
  sends: string[]
  fetch: FetchLike
}

async function seedUser(
  userId: string,
  notify: Notify,
): Promise<SeededUser> {
  await insertUser(userId, userId.replace(/[^a-z0-9]/gi, '_'))
  const sendKey = `${SENDKEY_BASE}${userId.replace(/[^A-Za-z0-9]/g, '')}`.slice(
    0,
    30,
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
  const fetchImpl: FetchLike = async (input, init) => {
    const url = String(input)
    if (!url.includes(`sctapi.ftqq.com/${sendKey}.send`)) {
      throw new Error(`测试不该请求这个地址：${url}`)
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
  return { userId, sendKey, sends, fetch: fetchImpl }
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
  user: SeededUser,
  nowIso: string,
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
      now: () => Date.parse(nowIso),
    })
  } finally {
    logSpy.mockRestore()
  }
}

async function sentLogs(
  userId: string,
): Promise<Array<{ dedupe_key: string; items: string }>> {
  return queryAll<{ dedupe_key: string; items: string }>(
    `SELECT dedupe_key, items FROM push_log
      WHERE user_id = ? AND status = 'sent' ORDER BY rowid`,
    [userId],
  )
}

beforeEach(async () => {
  await prepareDatabase()
})

describe('直接跑 runReminderJob 的固定场景（期望写死）', () => {
  it('上海 09:45：到点日程和单次改时间合并发；删、勾掉、不对日、改提前量、改日期都不在当前发', async () => {
    const user = await seedUser(
      'u-pref-shanghai',
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    await seedEvent({
      id: 'ev-pref-due',
      userId: user.userId,
      title: '到点日程',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '10:30',
      remindMinutes: 15,
    })
    await seedEvent({
      id: 'ev-pref-time',
      userId: user.userId,
      title: '改时间日程',
      date: '2026-12-10',
      startTime: '09:00',
      endTime: '09:30',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-pref-time',
      userId: user.userId,
      occurrenceDate: '2026-12-15',
      patch: { startTime: '10:00', endTime: '10:30' },
    })
    await seedEvent({
      id: 'ev-pref-cancel',
      userId: user.userId,
      title: '删了一次',
      date: '2026-12-10',
      startTime: '10:00',
      endTime: '10:30',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-pref-cancel',
      userId: user.userId,
      occurrenceDate: '2026-12-15',
      action: 'cancel',
      patch: {},
    })
    await seedEvent({
      id: 'ev-pref-done',
      userId: user.userId,
      title: '勾掉了一次',
      date: '2026-12-10',
      startTime: '10:00',
      endTime: '10:30',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-pref-done',
      userId: user.userId,
      occurrenceDate: '2026-12-15',
      patch: {},
      completedAt: '2026-12-15T00:00:00Z',
    })
    await seedEvent({
      id: 'ev-pref-weekly',
      userId: user.userId,
      title: '每周一',
      date: '2026-12-14',
      startTime: '10:00',
      endTime: '10:30',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=MO' }),
    })
    await seedEvent({
      id: 'ev-pref-remind',
      userId: user.userId,
      title: '改提前量',
      date: '2026-12-10',
      startTime: '11:00',
      endTime: '11:30',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-pref-remind',
      userId: user.userId,
      occurrenceDate: '2026-12-15',
      patch: { remindMinutes: 60 },
    })
    await seedEvent({
      id: 'ev-pref-moved',
      userId: user.userId,
      title: '挪到明天',
      date: '2026-12-10',
      startTime: '11:00',
      endTime: '11:30',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-pref-moved',
      userId: user.userId,
      occurrenceDate: '2026-12-15',
      patch: { date: '2026-12-16', startTime: '10:00', endTime: '10:30' },
    })

    const first = await runAt(user, '2026-12-15T01:45:00Z')
    expect(first).toMatchObject({ sent: 1, failed: 0, skipped: 0 })
    expect(user.sends).toEqual([
      '【小日子】⏰ 15 分钟后：到点日程\n⏰ 15 分钟后：改时间日程',
    ])
    expect(await sentLogs(user.userId)).toEqual([
      {
        dedupe_key: 'event:ev-pref-due:2026-12-15@2026-12-15T10:00-15',
        items: JSON.stringify({
          keys: [
            'event:ev-pref-due:2026-12-15@2026-12-15T10:00-15',
            'event:ev-pref-time:2026-12-15@2026-12-15T10:00-15',
          ],
          tried: [{ via: 'serverchan', result: 'sent' }],
        }),
      },
    ])

    const second = await runAt(user, '2026-12-16T01:46:00Z')
    expect(second).toMatchObject({ sent: 1, failed: 0, skipped: 0 })
    expect(user.sends[1]).toBe(
      '【小日子】⏰ 15 分钟后：删了一次\n⏰ 15 分钟后：勾掉了一次\n\n⏰ 15 分钟后：挪到明天',
    )
  })

  it('上海 08:00 和 16:00：全天提醒（当天和前一天）与单次改全天按改后的算', async () => {
    const user = await seedUser(
      'u-pref-allday',
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    await seedEvent({
      id: 'ev-pref-ad1',
      userId: user.userId,
      title: '当天全天',
      date: '2026-12-15',
      allDay: true,
      remindMinutes: -480,
    })
    await seedEvent({
      id: 'ev-pref-ad2',
      userId: user.userId,
      title: '前一天全天',
      date: '2026-12-16',
      allDay: true,
      remindMinutes: 480,
    })
    await seedEvent({
      id: 'ev-pref-ad3',
      userId: user.userId,
      title: '改成的全天',
      date: '2026-12-10',
      startTime: '10:00',
      endTime: '10:30',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-pref-ad3',
      userId: user.userId,
      occurrenceDate: '2026-12-15',
      patch: { allDay: true, remindMinutes: -480 },
    })
    await seedEvent({
      id: 'ev-pref-ad4',
      userId: user.userId,
      title: '改早提醒',
      date: '2026-12-10',
      startTime: '10:00',
      endTime: '10:30',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-pref-ad4',
      userId: user.userId,
      occurrenceDate: '2026-12-15',
      patch: { remindMinutes: 60 },
    })
    await runAt(user, '2026-12-15T00:00:00Z')
    expect(user.sends).toEqual([
      '【小日子】⏰ 今天：当天全天\n⏰ 今天：改成的全天',
    ])
    await runAt(user, '2026-12-15T08:00:00Z')
    expect(user.sends).toEqual([
      '【小日子】⏰ 今天：当天全天\n⏰ 今天：改成的全天',
      '【小日子】⏰ 明天：前一天全天',
    ])
  })

  it('上海 20:00：不重复和重复的截止都发', async () => {
    const user = await seedUser(
      'u-pref-deadline',
      makeNotify({
        summary: { enabled: false },
        itemReminder: { enabled: false },
        deadline: { enabled: true, time: '20:00', daysBefore: 1 },
      }),
    )
    await seedEvent({
      id: 'ev-pref-deadline',
      userId: user.userId,
      kind: 'deadline',
      title: '截止作业',
      date: '2026-12-16',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
    })
    await seedEvent({
      id: 'ev-pref-deadline-repeat',
      userId: user.userId,
      kind: 'deadline',
      title: '每天截止',
      date: '2026-12-10',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    const result = await runAt(user, '2026-12-15T12:00:00Z')
    expect(result).toMatchObject({ sent: 1, failed: 0, skipped: 0 })
    expect(user.sends).toEqual([
      '【小日子】📌 明天截止：每天截止\n📌 明天截止：截止作业',
    ])
    expect((await sentLogs(user.userId))[0]?.dedupe_key).toBe(
      'deadline:ev-pref-deadline-repeat:2026-12-16',
    )
  })

  it('上海 07:30：汇总按今天的日程和截止计数', async () => {
    const user = await seedUser(
      'u-pref-summary',
      makeNotify({
        summary: { enabled: true, time: '07:30' },
        deadline: { enabled: true, time: '20:00', daysBefore: 1 },
      }),
    )
    await seedEvent({
      id: 'ev-pref-s1',
      userId: user.userId,
      title: '今天的日程',
      date: '2026-12-15',
      startTime: '09:00',
      endTime: '09:30',
      remindMinutes: 15,
    })
    await seedEvent({
      id: 'ev-pref-s2',
      userId: user.userId,
      kind: 'deadline',
      title: '今天的截止',
      date: '2026-12-15',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
    })
    const result = await runAt(user, '2026-12-14T23:30:00Z')
    expect(result).toMatchObject({ sent: 1, failed: 0, skipped: 0 })
    expect(user.sends).toEqual([
      '【小日子】今天：1 个日程 · 1 个截止',
    ])
    expect((await sentLogs(user.userId))[0]?.dedupe_key).toBe(
      'summary:2026-12-15',
    )
  })

  it('洛杉矶夏令时 2027-03-14：07:30 汇总、09:45 日程都按当地时间', async () => {
    const user = await seedUser(
      'u-pref-la',
      makeNotify({
        tz: 'America/Los_Angeles',
        summary: { enabled: true, time: '07:30' },
        deadline: { enabled: false },
      }),
    )
    await seedEvent({
      id: 'ev-pref-la',
      userId: user.userId,
      title: '洛杉矶日程',
      date: '2027-03-14',
      startTime: '10:00',
      endTime: '10:30',
      remindMinutes: 15,
    })
    const summary = await runAt(user, '2027-03-14T14:30:00Z')
    expect(summary).toMatchObject({ sent: 1, failed: 0, skipped: 0 })
    expect(user.sends).toEqual(['【小日子】今天：1 个日程'])
    expect((await sentLogs(user.userId))[0]?.dedupe_key).toBe(
      'summary:2027-03-14',
    )
    const event = await runAt(user, '2027-03-14T16:45:00Z')
    expect(event).toMatchObject({ sent: 1, failed: 0, skipped: 0 })
    expect(user.sends[1]).toBe('【小日子】⏰ 15 分钟后：洛杉矶日程')
  })

  it('奥克兰时区 2026-12-15 07:30 发汇总', async () => {
    const user = await seedUser(
      'u-pref-auckland',
      makeNotify({
        tz: 'Pacific/Auckland',
        summary: { enabled: true, time: '07:30' },
        deadline: { enabled: false },
        itemReminder: { enabled: false },
      }),
    )
    const result = await runAt(user, '2026-12-14T18:30:00Z')
    expect(result).toMatchObject({ sent: 1, failed: 0, skipped: 0 })
    expect(user.sends).toEqual(['【小日子】今天没有安排'])
    expect((await sentLogs(user.userId))[0]?.dedupe_key).toBe(
      'summary:2026-12-15',
    )
  })

  it('上海 12 月 1 日 07:30：放假安排更新开着发一条，关着不发', async () => {
    const onUser = await seedUser(
      'u-pref-holiday-on',
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        itemReminder: { enabled: false },
      }),
    )
    const offUser = await seedUser(
      'u-pref-holiday-off',
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        itemReminder: { enabled: false },
        holiday: { enabled: false },
      }),
    )
    const onResult = await runAt(onUser, '2026-11-30T23:30:00Z')
    expect(onResult).toMatchObject({
      selected: 1,
      due: 1,
      sent: 1,
      failed: 0,
      skipped: 0,
    })
    expect(onUser.sends).toEqual(['【小日子】📅 明年的放假安排该更新了'])
    expect(await sentLogs(onUser.userId)).toEqual([
      {
        dedupe_key: 'holiday-data:2026',
        items: JSON.stringify({
          keys: ['holiday-data:2026'],
          tried: [{ via: 'serverchan', result: 'sent' }],
        }),
      },
    ])
    const offResult = await runAt(offUser, '2026-11-30T23:30:00Z')
    expect(offResult).toMatchObject({
      selected: 0,
      due: 0,
      sent: 0,
      failed: 0,
      skipped: 0,
    })
    expect(offUser.sends).toEqual([])
    expect(await sentLogs(offUser.userId)).toEqual([])
  })

  it('洛杉矶 2027-11-07 拨回钟点：01:30 两遍只发第一遍（汇总和到点日程都不重发）', async () => {
    const user = await seedUser(
      'u-pref-la-fall',
      makeNotify({
        tz: 'America/Los_Angeles',
        summary: { enabled: true, time: '01:30' },
        deadline: { enabled: false },
        holiday: { enabled: false },
        itemReminder: { enabled: true },
      }),
    )
    await seedEvent({
      id: 'ev-pref-la-fall',
      userId: user.userId,
      title: '洛杉矶重复钟点',
      date: '2027-11-07',
      startTime: '01:30',
      endTime: '02:30',
      remindMinutes: 0,
    })
    const first = await runAt(user, '2027-11-07T08:30:00Z')
    expect(first).toMatchObject({
      selected: 1,
      due: 2,
      sent: 1,
      failed: 0,
      skipped: 0,
    })
    expect(user.sends).toEqual([
      '【小日子】今天：1 个日程\n⏰ 现在：洛杉矶重复钟点',
    ])
    expect(await sentLogs(user.userId)).toEqual([
      {
        dedupe_key: 'summary:2027-11-07',
        items: JSON.stringify({
          keys: [
            'summary:2027-11-07',
            'event:ev-pref-la-fall:2027-11-07@2027-11-07T01:30-0',
          ],
          tried: [{ via: 'serverchan', result: 'sent' }],
        }),
      },
    ])
    const second = await runAt(user, '2027-11-07T09:30:00Z')
    expect(second).toMatchObject({
      selected: 0,
      due: 0,
      sent: 0,
      failed: 0,
      skipped: 0,
    })
    expect(user.sends).toHaveLength(1)
  })

  it('上海：单独提醒提前 0 分钟、1440 分钟，全天 -1439 分钟都按时发', async () => {
    const user = await seedUser(
      'u-pref-offsets',
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        itemReminder: { enabled: true },
      }),
    )
    await seedEvent({
      id: 'ev-pref-zero',
      userId: user.userId,
      title: '零分钟',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '10:30',
      remindMinutes: 0,
    })
    await seedEvent({
      id: 'ev-pref-1440',
      userId: user.userId,
      title: '提前一天',
      date: '2026-12-16',
      startTime: '11:00',
      endTime: '11:30',
      remindMinutes: 1440,
    })
    await seedEvent({
      id: 'ev-pref-allday',
      userId: user.userId,
      title: '全天最后',
      date: '2026-12-15',
      allDay: true,
      remindMinutes: -1439,
    })
    const zero = await runAt(user, '2026-12-15T02:00:00Z')
    expect(zero).toMatchObject({
      selected: 1,
      due: 1,
      sent: 1,
      failed: 0,
      skipped: 0,
    })
    expect(user.sends).toEqual(['【小日子】⏰ 现在：零分钟'])
    const dayBefore = await runAt(user, '2026-12-15T03:00:00Z')
    expect(dayBefore).toMatchObject({
      selected: 1,
      due: 1,
      sent: 1,
      failed: 0,
      skipped: 0,
    })
    expect(user.sends).toEqual([
      '【小日子】⏰ 现在：零分钟',
      '【小日子】⏰ 1 天后：提前一天',
    ])
    const allDay = await runAt(user, '2026-12-15T15:59:00Z')
    expect(allDay).toMatchObject({
      selected: 1,
      due: 1,
      sent: 1,
      failed: 0,
      skipped: 0,
    })
    expect(user.sends).toEqual([
      '【小日子】⏰ 现在：零分钟',
      '【小日子】⏰ 1 天后：提前一天',
      '【小日子】⏰ 今天：全天最后',
    ])
    expect((await sentLogs(user.userId)).map((row) => row.dedupe_key)).toEqual([
      'event:ev-pref-zero:2026-12-15@2026-12-15T10:00-0',
      'event:ev-pref-1440:2026-12-16@2026-12-16T11:00-1440',
      'event:ev-pref-allday:2026-12-15@2026-12-15Tday--1439',
    ])
  })

  for (const daysBefore of [2, 3, 7] as const) {
    it(`上海 20:00：截止提前 ${daysBefore} 天发`, async () => {
      const date = `2026-12-${15 + daysBefore}`
      const user = await seedUser(
        `u-pref-deadline-${daysBefore}`,
        makeNotify({
          summary: { enabled: false },
          itemReminder: { enabled: false },
          deadline: {
            enabled: true,
            time: '20:00',
            daysBefore,
          },
        }),
      )
      await seedEvent({
        id: `ev-pref-deadline-${daysBefore}`,
        userId: user.userId,
        kind: 'deadline',
        title: `提前 ${daysBefore} 天`,
        date,
        startTime: '23:59',
        endTime: null,
        remindMinutes: null,
      })
      const result = await runAt(user, '2026-12-15T12:00:00Z')
      expect(result).toMatchObject({
        selected: 1,
        due: 1,
        sent: 1,
        failed: 0,
        skipped: 0,
      })
      expect(user.sends).toEqual([
        `【小日子】📌 ${daysBefore} 天后截止：提前 ${daysBefore} 天`,
      ])
      expect((await sentLogs(user.userId)).map((row) => row.dedupe_key)).toEqual([
        `deadline:ev-pref-deadline-${daysBefore}:${date}`,
      ])
    })
  }
})
