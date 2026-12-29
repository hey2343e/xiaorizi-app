// 打卡提醒和每日汇总里的「N 个习惯待打卡」：走真实的定时入口。
import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NOTIFY,
  type Notify,
} from '../../shared/schemas/notify.ts'
import { DEFAULT_TIME_ZONE } from '../../shared/logic/timezone.ts'
import { findBannedWord } from '../../shared/logic/notifyText.ts'
import { encryptText } from '../platform/crypto.ts'
import { createDb } from '../platform/db.ts'
import { getEncryptionKey } from '../platform/secrets.ts'
import { newUuidV7 } from '../platform/id.ts'
import {
  createCountingDb,
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
  type DbOperationCounter,
} from '../platform/test-utils.ts'
import type { FetchLike } from '../services/push/http.ts'
import cron from '../cron.ts'
import { runReminderJob } from './reminders.ts'

const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const ILINK_BASE = 'https://ilinkai.weixin.qq.com'
const SENDKEY_BASE = 'SCTFAKEKEYHABIT0000'
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const
const MINUTE_MS = 60 * 1000

let output: string[] = []

beforeEach(async () => {
  await prepareDatabase()
  output = []
  for (const method of CONSOLE_METHODS) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push(args.map((arg) => String(arg)).join(' '))
    })
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function testEnv(overrides: Record<string, unknown> = {}): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    ENCRYPTION_KEY,
    ...overrides,
  } as Env
}

function testKey(): Uint8Array {
  const key = getEncryptionKey({ ENCRYPTION_KEY })
  if (!key) throw new Error('测试假密钥应当能解析')
  return key
}

function controller(scheduledTime: number): ScheduledController {
  return {
    scheduledTime,
    cron: '* * * * *',
    noRetry() {},
  } as ScheduledController
}

function makeNotify(
  patch: {
    master?: boolean
    summary?: Partial<Notify['summary']>
    deadline?: Partial<Notify['deadline']>
    itemReminder?: Partial<Notify['itemReminder']>
    habit?: Partial<Notify['habit']>
    tz?: string
  } = {},
): Notify {
  return {
    ...DEFAULT_NOTIFY,
    master: patch.master ?? DEFAULT_NOTIFY.master,
    summary: { ...DEFAULT_NOTIFY.summary, ...patch.summary },
    deadline: { ...DEFAULT_NOTIFY.deadline, ...patch.deadline },
    itemReminder: {
      ...DEFAULT_NOTIFY.itemReminder,
      ...patch.itemReminder,
    },
    habit: { ...DEFAULT_NOTIFY.habit, ...patch.habit },
    tz: patch.tz ?? DEFAULT_TIME_ZONE,
  }
}

async function setNotify(
  userId: string,
  notify: Notify = makeNotify(),
): Promise<void> {
  await execSql(
    `INSERT INTO user_prefs (user_id, notify) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET notify = excluded.notify`,
    [userId, JSON.stringify(notify)],
  )
}

async function seedClawbot(
  userId: string,
  nowMs: number,
): Promise<void> {
  await insertUser(userId, userId.replace(/[^a-z0-9]/gi, '_'))
  const secret = await encryptText(
    testKey(),
    JSON.stringify({
      token: `FAKETOKEN-${userId}`,
      userId: `fake-wx-${userId}`,
      botId: 'fake-bot-id',
      base: ILINK_BASE,
    }),
    { userId, purpose: 'push:clawbot' },
  )
  const session = await encryptText(
    testKey(),
    `FAKECONTEXT-${userId}`,
    { userId, purpose: 'push:clawbot-session' },
  )
  if (!secret || !session) throw new Error('测试加密失败')
  await execSql(
    `INSERT INTO push_channels (
       id, user_id, provider, secret_encrypted, enabled,
       last_success_at, last_error, session_encrypted,
       updates_cursor, last_spoke_at, state, created_at
     ) VALUES (?, ?, 'clawbot', ?, 1, NULL, NULL, ?, ?, ?, 'ok', ?)`,
    [
      newUuidV7(),
      userId,
      secret,
      session,
      `cursor-${userId}`,
      new Date(nowMs - 30_000).toISOString(),
      new Date(nowMs - 60 * 60_000).toISOString(),
    ],
  )
}

async function seedServerchan(
  userId: string,
  nowMs: number,
): Promise<void> {
  await insertUser(userId, userId.replace(/[^a-z0-9]/gi, '_'))
  const sendKey = `${SENDKEY_BASE}${userId
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 8)}`.slice(0, 30)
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
    [newUuidV7(), userId, secret, new Date(nowMs - 60 * 60_000).toISOString()],
  )
}

async function seedHabit(input: {
  id?: string
  userId: string
  name: string
  sort?: number
  status?: 'active' | 'paused'
  deletedAt?: string | null
  createdAt?: string
}): Promise<string> {
  const id = input.id ?? newUuidV7()
  const createdAt = input.createdAt ?? '2026-12-01T00:00:00.000Z'
  await execSql(
    `INSERT INTO habits (
       id, user_id, name, sort, status, created_at, updated_at, deleted_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.userId,
      input.name,
      input.sort ?? 0,
      input.status ?? 'active',
      createdAt,
      createdAt,
      input.deletedAt ?? null,
    ],
  )
  return id
}

async function seedCheckin(
  userId: string,
  habitId: string,
  date: string,
): Promise<void> {
  await execSql(
    `INSERT INTO habit_checkins (id, habit_id, user_id, date)
     VALUES (?, ?, ?, ?)`,
    [newUuidV7(), habitId, userId, date],
  )
}

async function seedEvent(input: {
  id?: string
  userId: string
  kind?: 'event' | 'deadline'
  title: string
  date: string
  startTime?: string | null
  endTime?: string | null
  remindMinutes?: number | null
  completedAt?: string | null
}): Promise<void> {
  const allDay = input.startTime === null
  await execSql(
    `INSERT INTO events (
       id, user_id, title, note, kind, category_id, date, all_day,
       start_time, end_time, tz, rule_type, rule_params, remind_minutes,
       completed_at, save_id, visibility, created_at, updated_at, deleted_at
     ) VALUES (?, ?, ?, '', ?, NULL, ?, ?, ?, ?, ?, 'none', NULL, ?, ?, '', 'private', ?, ?, NULL)`,
    [
      input.id ?? newUuidV7(),
      input.userId,
      input.title,
      input.kind ?? 'event',
      input.date,
      allDay ? 1 : 0,
      input.startTime === undefined ? '10:00' : input.startTime,
      input.endTime === undefined ? '11:00' : input.endTime,
      DEFAULT_TIME_ZONE,
      input.remindMinutes ?? null,
      input.completedAt ?? null,
      '2026-12-01T00:00:00.000Z',
      '2026-12-01T00:00:00.000Z',
    ],
  )
}

interface RecordedSend {
  kind: 'clawbot' | 'serverchan'
  userId: string
  text: string
  title: string
  desp: string
}

class FakePush {
  sends: RecordedSend[] = []
  calls = 0
  failClawbotUsers = new Set<string>()
  serverchanStatus = 200
  serverchanBody: unknown = { code: 0, message: 'ok' }
  userIdBySendKey = new Map<string, string>()

  registerServerchan(userId: string): string {
    const key = `${SENDKEY_BASE}${userId
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 8)}`.slice(0, 30)
    this.userIdBySendKey.set(key, userId)
    return key
  }

  fetch: FetchLike = async (input, init) => {
    this.calls += 1
    const url = String(input)
    const headers = (init?.headers ?? {}) as Record<string, string>
    if (url.includes('/ilink/bot/getupdates')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        get_updates_buf?: string
      }
      return new Response(
        JSON.stringify({
          ret: 0,
          msgs: [],
          get_updates_buf: body.get_updates_buf ?? '',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (url.includes('/ilink/bot/sendmessage')) {
      const auth = headers.Authorization ?? headers.authorization ?? ''
      const userId = auth.replace(/^Bearer FAKETOKEN-/, '')
      if (this.failClawbotUsers.has(userId)) {
        return new Response(JSON.stringify({ ret: -1 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        msg?: { item_list?: Array<{ text_item?: { text?: string } }> }
      }
      const text = body.msg?.item_list?.[0]?.text_item?.text ?? ''
      this.sends.push({
        kind: 'clawbot',
        userId,
        text,
        title: text,
        desp: text,
      })
      return new Response(
        JSON.stringify({ ret: 0, message_id: 'fake-message-id' }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (url.includes('sctapi.ftqq.com')) {
      const match = /sctapi\.ftqq\.com\/([^/]+)\.send/.exec(url)
      const sendKey = match?.[1] ?? ''
      const userId = this.userIdBySendKey.get(sendKey) ?? ''
      const form = new URLSearchParams(String(init?.body ?? ''))
      const title = form.get('title') ?? ''
      const desp = form.get('desp') ?? ''
      if (this.serverchanStatus === 200) {
        const body = this.serverchanBody as { code?: number }
        if (body.code === 0) {
          this.sends.push({
            kind: 'serverchan',
            userId,
            text: desp,
            title,
            desp,
          })
        }
      }
      return new Response(JSON.stringify(this.serverchanBody), {
        status: this.serverchanStatus,
        headers: { 'content-type': 'application/json' },
      })
    }
    throw new Error(`测试不该请求这个地址：${url}`)
  }

  textsFor(userId: string): string[] {
    return this.sends
      .filter((send) => send.userId === userId)
      .map((send) => (send.kind === 'clawbot' ? send.text : send.desp))
  }
}

async function runScheduled(
  now: number,
  fake: FakePush,
  envOverrides: Record<string, unknown> = {},
): Promise<void> {
  await execSql(
    `UPDATE push_channels
        SET created_at = ?, last_spoke_at = ?
      WHERE provider = 'clawbot'`,
    [
      new Date(now - 60 * 60_000).toISOString(),
      new Date(now - 30_000).toISOString(),
    ],
  )
  vi.stubGlobal('fetch', fake.fetch)
  await cron.scheduled(
    controller(now),
    testEnv(envOverrides),
    {} as ExecutionContext,
  )
}

async function runJob(
  now: number,
  fake: FakePush,
  envOverrides: Record<string, unknown> = {},
): Promise<void> {
  await runReminderJob({
    key: testKey(),
    getDb: () => createDb(testEnv(envOverrides)),
    fetch: fake.fetch,
    now: () => now,
  })
}

async function logsFor(userId: string): Promise<
  Array<{
    kind: string
    dedupe_key: string
    status: string
    items: string
    error: string | null
  }>
> {
  return queryAll(
    `SELECT kind, dedupe_key, status, items, error FROM push_log
      WHERE user_id = ? ORDER BY created_at ASC`,
    [userId],
  )
}

function missingHabitTablesDb(): Env['DB'] {
  const raw = Reflect.get(env, 'DB') as Env['DB']
  return new Proxy(raw, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (prop === 'prepare') {
        return (sql: string) => {
          if (/\b(?:habits|habit_checkins)\b/i.test(sql)) {
            throw new Error('no such table: habits')
          }
          return (
            value as (
              query: string,
            ) => ReturnType<Env['DB']['prepare']>
          ).call(target, sql)
        }
      }
      return (...args: unknown[]) =>
        (value as (...a: unknown[]) => unknown).apply(target, args)
    },
  }) as Env['DB']
}

/** 第一次查打卡表时抛别的数据库错误，之后恢复正常。 */
function failFirstHabitQueryDb(errorMessage: string): Env['DB'] {
  const raw = Reflect.get(env, 'DB') as Env['DB']
  let failed = false
  return new Proxy(raw, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (prop === 'prepare') {
        return (sql: string) => {
          if (
            !failed &&
            /\b(?:habits|habit_checkins)\b/i.test(sql)
          ) {
            failed = true
            throw new Error(errorMessage)
          }
          return (
            value as (
              query: string,
            ) => ReturnType<Env['DB']['prepare']>
          ).call(target, sql)
        }
      }
      return (...args: unknown[]) =>
        (value as (...a: unknown[]) => unknown).apply(target, args)
    },
  }) as Env['DB']
}

describe('打卡提醒从真的定时入口（N8、N9）', () => {
  it('N8 北京 21:00 有 2 个习惯没打，发打卡提醒', async () => {
    const userId = 'u-n8-habit'
    const now = Date.parse('2026-12-15T13:00:00Z')
    await seedClawbot(userId, now)
    await setNotify(userId)
    // 故意先插排在后面的，确认按 sort 排。
    await seedHabit({ userId, name: '刷题', sort: 2 })
    await seedHabit({ userId, name: '背单词', sort: 0 })
    const fake = new FakePush()
    await runScheduled(now, fake)
    expect(fake.textsFor(userId)).toEqual([
      '【小日子】🌙 还有 2 个习惯未打卡：背单词、刷题',
    ])
    const logs = await logsFor(userId)
    expect(logs).toHaveLength(1)
    expect(logs[0].kind).toBe('habit')
    expect(logs[0].dedupe_key).toBe('habit:2026-12-15')
    expect(logs[0].status).toBe('sent')
    expect(JSON.parse(logs[0].items).keys).toEqual(['habit:2026-12-15'])
  })

  it('N9 同 N8 全部已打卡：不发，也不记 skipped', async () => {
    const userId = 'u-n9-habit'
    const now = Date.parse('2026-12-15T13:00:00Z')
    await seedClawbot(userId, now)
    await setNotify(userId)
    const first = await seedHabit({ userId, name: '背单词', sort: 0 })
    const second = await seedHabit({ userId, name: '刷题', sort: 1 })
    await seedCheckin(userId, first, '2026-12-15')
    await seedCheckin(userId, second, '2026-12-15')
    const fake = new FakePush()
    await runScheduled(now, fake)
    expect(fake.sends).toEqual([])
    expect(await logsFor(userId)).toEqual([])
  })

  it('只有一个或零个、全暂停都不发；进行中的才数，名字按排序', async () => {
    const now = Date.parse('2026-12-15T13:00:00Z')
    const filterUser = 'u-habit-filter'
    await seedClawbot(filterUser, now)
    await setNotify(filterUser)
    await seedHabit({
      userId: filterUser,
      name: '暂停的',
      sort: 0,
      status: 'paused',
    })
    await seedHabit({
      userId: filterUser,
      name: '删掉的',
      sort: 0,
      deletedAt: '2026-12-01T00:00:00.000Z',
    })
    const checked = await seedHabit({
      userId: filterUser,
      name: '打过的',
      sort: 0,
    })
    await seedCheckin(filterUser, checked, '2026-12-15')
    await seedHabit({
      userId: filterUser,
      name: '打卡甲',
      sort: 0,
      createdAt: '2026-12-01T00:00:01.000Z',
    })
    await seedHabit({ userId: filterUser, name: '背单词', sort: 0 })
    await seedHabit({ userId: filterUser, name: '刷题', sort: 1 })

    const pausedUser = 'u-habit-all-paused'
    await seedClawbot(pausedUser, now)
    await setNotify(pausedUser)
    await seedHabit({
      userId: pausedUser,
      name: '全暂停',
      status: 'paused',
    })
    const emptyUser = 'u-habit-empty'
    await seedClawbot(emptyUser, now)
    await setNotify(emptyUser)

    const fake = new FakePush()
    await runScheduled(now, fake)
    expect(fake.textsFor(filterUser)).toEqual([
      '【小日子】🌙 还有 3 个习惯未打卡：背单词、打卡甲、刷题',
    ])
    expect(fake.textsFor(pausedUser)).toEqual([])
    expect(fake.textsFor(emptyUser)).toEqual([])
    expect(await logsFor(pausedUser)).toEqual([])
    expect(await logsFor(emptyUser)).toEqual([])
  })

  it('自己写的打卡文字和开关：关掉打卡提醒不发；关了全部提醒不发', async () => {
    const now = Date.parse('2026-12-15T13:00:00Z')
    const customUser = 'u-habit-custom'
    await seedClawbot(customUser, now)
    await setNotify(
      customUser,
      makeNotify({ habit: { text: '还差{几个}个：{习惯}' } }),
    )
    await seedHabit({ userId: customUser, name: '背单词', sort: 0 })
    await seedHabit({ userId: customUser, name: '刷题', sort: 1 })

    const offUser = 'u-habit-off'
    await seedClawbot(offUser, now)
    await setNotify(offUser, makeNotify({ habit: { enabled: false } }))
    await seedHabit({ userId: offUser, name: '不该发' })

    const masterOffUser = 'u-habit-master-off'
    await seedClawbot(masterOffUser, now)
    await setNotify(masterOffUser, makeNotify({ master: false }))
    await seedHabit({ userId: masterOffUser, name: '也不该发' })

    const fake = new FakePush()
    await runScheduled(now, fake)
    expect(fake.textsFor(customUser)).toEqual([
      '【小日子】还差2个：背单词、刷题',
    ])
    expect(fake.textsFor(offUser)).toEqual([])
    expect(fake.textsFor(masterOffUser)).toEqual([])
    expect(await logsFor(offUser)).toEqual([])
    expect(await logsFor(masterOffUser)).toEqual([])
  })
})

describe('每日汇总里的习惯待打卡（N13、N14）', () => {
  it('N13 汇总有 3 个习惯待打卡，0 个不写（课程 1e 未做，用已有项目验证）', async () => {
    const now = Date.parse('2026-12-14T23:30:00Z')
    const withHabits = 'u-n13-habits'
    await seedClawbot(withHabits, now)
    await setNotify(withHabits)
    await seedEvent({
      userId: withHabits,
      kind: 'deadline',
      title: '今天截止',
      date: '2026-12-15',
      startTime: null,
      endTime: null,
    })
    await seedHabit({ userId: withHabits, name: '背单词', sort: 0 })
    await seedHabit({ userId: withHabits, name: '刷题', sort: 1 })
    await seedHabit({ userId: withHabits, name: '跑步', sort: 2 })

    const zeroHabits = 'u-n13-zero-habits'
    await seedClawbot(zeroHabits, now)
    await setNotify(zeroHabits)
    await seedEvent({
      userId: zeroHabits,
      kind: 'deadline',
      title: '今天截止',
      date: '2026-12-15',
      startTime: null,
      endTime: null,
    })
    const done = await seedHabit({ userId: zeroHabits, name: '已打' })
    await seedCheckin(zeroHabits, done, '2026-12-15')

    const fake = new FakePush()
    await runScheduled(now, fake)
    expect(fake.textsFor(withHabits)).toEqual([
      '【小日子】今天：1 个截止 · 3 个习惯待打卡',
    ])
    expect(fake.textsFor(zeroHabits)).toEqual([
      '【小日子】今天：1 个截止',
    ])
    expect((await logsFor(withHabits))[0].dedupe_key).toBe(
      'summary:2026-12-15',
    )
  })

  it('N14 五项顺序：日程、截止、过期没做、习惯待打卡（课程 1e 未做）', async () => {
    const now = Date.parse('2026-12-14T23:30:00Z')
    const userId = 'u-n14-habits'
    await seedClawbot(userId, now)
    await setNotify(userId)
    for (let i = 0; i < 3; i += 1) {
      await seedEvent({
        userId,
        title: `日程${i}`,
        date: '2026-12-15',
        startTime: `${String(9 + i).padStart(2, '0')}:00`,
      })
    }
    await seedEvent({
      userId,
      kind: 'deadline',
      title: '今天的截止',
      date: '2026-12-15',
      startTime: null,
      endTime: null,
    })
    await seedEvent({
      userId,
      kind: 'deadline',
      title: '昨天没勾',
      date: '2026-12-14',
      startTime: null,
      endTime: null,
    })
    await seedHabit({ userId, name: '背单词', sort: 0 })
    await seedHabit({ userId, name: '刷题', sort: 1 })
    await seedHabit({ userId, name: '跑步', sort: 2 })
    const fake = new FakePush()
    await runScheduled(now, fake)
    expect(fake.textsFor(userId)).toEqual([
      '【小日子】今天：3 个日程 · 1 个截止 · 1 个过期没做 · 3 个习惯待打卡',
    ])
  })

  it('打卡提醒关着，汇总照样数；暂停、删除和打过的不算', async () => {
    const userId = 'u-summary-habit-off'
    const now = Date.parse('2026-12-14T23:30:00Z')
    await seedClawbot(userId, now)
    await setNotify(
      userId,
      makeNotify({ habit: { enabled: false } }),
    )
    await seedHabit({ userId, name: '背单词', sort: 0 })
    await seedHabit({ userId, name: '刷题', sort: 1 })
    await seedHabit({ userId, name: '跑步', sort: 2 })
    await seedHabit({
      userId,
      name: '暂停的',
      status: 'paused',
    })
    await seedHabit({
      userId,
      name: '删掉的',
      deletedAt: '2026-12-01T00:00:00.000Z',
    })
    const checked = await seedHabit({ userId, name: '打过的' })
    await seedCheckin(userId, checked, '2026-12-15')
    const fake = new FakePush()
    await runScheduled(now, fake)
    expect(fake.textsFor(userId)).toEqual([
      '【小日子】今天：3 个习惯待打卡',
    ])
    // 到了晚上打卡时间也不发，因为打卡提醒关着。
    const later = Date.parse('2026-12-15T13:00:00Z')
    await runScheduled(later, fake)
    expect(fake.textsFor(userId)).toHaveLength(1)
  })
})

describe('时间点的变化：先打完了、发过又取消、改到更晚', () => {
  it('时间到了但还没真的发出去前打完了：不发，或少写那一个', async () => {
    const now = Date.parse('2026-12-15T13:00:00Z')
    const oneLeft = 'u-habit-race-one'
    await seedClawbot(oneLeft, now)
    await setNotify(oneLeft)
    const firstHabit = await seedHabit({
      userId: oneLeft,
      name: '背单词',
      sort: 0,
    })
    await seedHabit({ userId: oneLeft, name: '刷题', sort: 1 })

    const allDone = 'u-habit-race-all'
    await seedClawbot(allDone, now)
    await setNotify(allDone)
    const doneFirst = await seedHabit({
      userId: allDone,
      name: '背单词',
      sort: 0,
    })
    const doneSecond = await seedHabit({
      userId: allDone,
      name: '刷题',
      sort: 1,
    })

    const failing = new FakePush()
    failing.failClawbotUsers.add(oneLeft)
    failing.failClawbotUsers.add(allDone)
    await runScheduled(now, failing)
    expect(failing.sends).toEqual([])
    expect((await logsFor(oneLeft))[0].status).toBe('failed')
    expect((await logsFor(allDone))[0].status).toBe('failed')

    await seedCheckin(oneLeft, firstHabit, '2026-12-15')
    await seedCheckin(allDone, doneFirst, '2026-12-15')
    await seedCheckin(allDone, doneSecond, '2026-12-15')
    const retry = new FakePush()
    await runScheduled(now + MINUTE_MS, retry)
    expect(retry.textsFor(oneLeft)).toEqual([
      '【小日子】🌙 还有 1 个习惯未打卡：刷题',
    ])
    expect(retry.textsFor(allDone)).toEqual([])
    expect((await logsFor(oneLeft))[0].status).toBe('sent')
    expect((await logsFor(allDone))[0].status).toBe('failed')
  })

  it('发过以后又打卡又取消：不再发第二条', async () => {
    const now = Date.parse('2026-12-15T13:00:00Z')
    const userId = 'u-habit-after-sent'
    await seedClawbot(userId, now)
    await setNotify(userId)
    const habitId = await seedHabit({ userId, name: '背单词' })
    const first = new FakePush()
    await runScheduled(now, first)
    expect(first.textsFor(userId)).toEqual([
      '【小日子】🌙 还有 1 个习惯未打卡：背单词',
    ])
    await seedCheckin(userId, habitId, '2026-12-15')
    await execSql(
      `DELETE FROM habit_checkins
        WHERE user_id = ? AND habit_id = ? AND date = ?`,
      [userId, habitId, '2026-12-15'],
    )
    const second = new FakePush()
    await runScheduled(now + MINUTE_MS, second)
    await runScheduled(now + 5 * MINUTE_MS, second)
    expect(second.textsFor(userId)).toEqual([])
    expect(await logsFor(userId)).toHaveLength(1)
  })

  it('改了提醒时间到更晚：到新时间才提醒，已经发过的改晚不重发', async () => {
    const sentAt = Date.parse('2026-12-15T13:00:00Z') // 北京 21:00
    const alreadySent = 'u-habit-time-sent'
    await seedClawbot(alreadySent, sentAt)
    await setNotify(alreadySent)
    await seedHabit({ userId: alreadySent, name: '背单词' })
    const first = new FakePush()
    await runScheduled(sentAt, first)
    expect(first.textsFor(alreadySent)).toEqual([
      '【小日子】🌙 还有 1 个习惯未打卡：背单词',
    ])
    await setNotify(
      alreadySent,
      makeNotify({ habit: { time: '22:00' } }),
    )

    const notSentYet = 'u-habit-time-later'
    await seedClawbot(notSentYet, sentAt)
    await setNotify(notSentYet)
    await seedHabit({ userId: notSentYet, name: '刷题' })
    await setNotify(
      notSentYet,
      makeNotify({ habit: { time: '22:00' } }),
    )
    const moved = new FakePush()
    await runScheduled(sentAt + 5 * MINUTE_MS, moved) // 21:05，新时间还没到
    expect(moved.textsFor(notSentYet)).toEqual([])
    expect(moved.textsFor(alreadySent)).toEqual([])

    const later = new FakePush()
    await runScheduled(Date.parse('2026-12-15T14:00:00Z'), later) // 22:00
    expect(later.textsFor(notSentYet)).toEqual([
      '【小日子】🌙 还有 1 个习惯未打卡：刷题',
    ])
    expect(later.textsFor(alreadySent)).toEqual([])
    expect(await logsFor(alreadySent)).toHaveLength(1)
    expect(await logsFor(notSentYet)).toHaveLength(1)
  })
})

describe('按那个人的时区、夏令时、0 点和 23:59 算今天', () => {
  it('别的时区：按当地日期算今天，北京的 21:00 不会误发', async () => {
    const userId = 'u-habit-la'
    const beijingNine = Date.parse('2026-12-15T13:00:00Z')
    await seedClawbot(userId, beijingNine)
    await setNotify(userId, makeNotify({ tz: 'America/Los_Angeles' }))
    const todayDone = await seedHabit({
      userId,
      name: '背单词',
      sort: 0,
    })
    await seedCheckin(userId, todayDone, '2026-12-15')
    await seedHabit({ userId, name: '刷题', sort: 1 })
    const bjFake = new FakePush()
    await runScheduled(beijingNine, bjFake)
    expect(bjFake.textsFor(userId)).toEqual([])

    const laNine = Date.parse('2026-12-16T05:00:00Z')
    const laFake = new FakePush()
    await runScheduled(laNine, laFake)
    expect(laFake.textsFor(userId)).toEqual([
      '【小日子】🌙 还有 1 个习惯未打卡：刷题',
    ])
    const logs = await logsFor(userId)
    expect(logs).toHaveLength(1)
    expect(logs[0].dedupe_key).toBe('habit:2026-12-15')
  })

  it('夏令时那天按当地钟点；重复的那一小时只发一次', async () => {
    const tz = 'America/Los_Angeles'
    const springNow = Date.parse('2027-03-14T10:30:00Z')
    const springUser = 'u-habit-dst-spring'
    await seedClawbot(springUser, springNow)
    await setNotify(
      springUser,
      makeNotify({
        tz,
        summary: { enabled: false },
        habit: { time: '02:30' },
      }),
    )
    const pending = await seedHabit({
      userId: springUser,
      name: '早起',
    })
    await seedCheckin(springUser, pending, '2027-03-13')
    const springDoneUser = 'u-habit-dst-spring-done'
    await seedClawbot(springDoneUser, springNow)
    await setNotify(
      springDoneUser,
      makeNotify({
        tz,
        summary: { enabled: false },
        habit: { time: '02:30' },
      }),
    )
    const doneHabit = await seedHabit({
      userId: springDoneUser,
      name: '早起',
    })
    await seedCheckin(springDoneUser, doneHabit, '2027-03-14')
    const springFake = new FakePush()
    await runScheduled(springNow, springFake)
    expect(springFake.textsFor(springUser)).toEqual([
      '【小日子】🌙 还有 1 个习惯未打卡：早起',
    ])
    expect(springFake.textsFor(springDoneUser)).toEqual([])
    expect((await logsFor(springUser))[0].dedupe_key).toBe(
      'habit:2027-03-14',
    )

    const fallNow = Date.parse('2027-11-07T08:30:00Z')
    const fallUser = 'u-habit-dst-fall'
    await seedClawbot(fallUser, fallNow)
    await setNotify(
      fallUser,
      makeNotify({
        tz,
        summary: { enabled: false },
        habit: { time: '01:30' },
      }),
    )
    await seedHabit({ userId: fallUser, name: '背单词' })
    const fallFake = new FakePush()
    await runScheduled(fallNow, fallFake)
    expect(fallFake.textsFor(fallUser)).toEqual([
      '【小日子】🌙 还有 1 个习惯未打卡：背单词',
    ])
    await runScheduled(Date.parse('2027-11-07T09:30:00Z'), fallFake)
    expect(fallFake.textsFor(fallUser)).toHaveLength(1)
  })

  it('半夜 0 点和 23:59 设的提醒都按那个人的今天；补打昨天不影响今天', async () => {
    const midnightNow = Date.parse('2026-12-14T16:00:00Z') // 北京 12-15 00:00
    const midnightUser = 'u-habit-midnight'
    await seedClawbot(midnightUser, midnightNow)
    await setNotify(midnightUser, makeNotify({ habit: { time: '00:00' } }))
    const midnightHabit = await seedHabit({
      userId: midnightUser,
      name: '背单词',
    })
    await seedCheckin(midnightUser, midnightHabit, '2026-12-14')
    const midnightDone = 'u-habit-midnight-done'
    await seedClawbot(midnightDone, midnightNow)
    await setNotify(midnightDone, makeNotify({ habit: { time: '00:00' } }))
    const midnightDoneHabit = await seedHabit({
      userId: midnightDone,
      name: '背单词',
    })
    await seedCheckin(midnightDone, midnightDoneHabit, '2026-12-15')
    const midnightFake = new FakePush()
    await runScheduled(midnightNow, midnightFake)
    expect(midnightFake.textsFor(midnightUser)).toEqual([
      '【小日子】🌙 还有 1 个习惯未打卡：背单词',
    ])
    expect(midnightFake.textsFor(midnightDone)).toEqual([])
    expect((await logsFor(midnightUser))[0].dedupe_key).toBe(
      'habit:2026-12-15',
    )

    const lateNow = Date.parse('2026-12-15T15:59:00Z') // 北京 12-15 23:59
    const lateUser = 'u-habit-2359'
    await seedClawbot(lateUser, lateNow)
    await setNotify(lateUser, makeNotify({ habit: { time: '23:59' } }))
    const lateHabit = await seedHabit({
      userId: lateUser,
      name: '刷题',
    })
    await seedCheckin(lateUser, lateHabit, '2026-12-14')
    const lateDone = 'u-habit-2359-done'
    await seedClawbot(lateDone, lateNow)
    await setNotify(lateDone, makeNotify({ habit: { time: '23:59' } }))
    const lateDoneHabit = await seedHabit({
      userId: lateDone,
      name: '刷题',
    })
    await seedCheckin(lateDone, lateDoneHabit, '2026-12-15')
    const lateFake = new FakePush()
    await runScheduled(lateNow, lateFake)
    expect(lateFake.textsFor(lateUser)).toEqual([
      '【小日子】🌙 还有 1 个习惯未打卡：刷题',
    ])
    expect(lateFake.textsFor(lateDone)).toEqual([])
    expect((await logsFor(lateUser))[0].dedupe_key).toBe(
      'habit:2026-12-15',
    )
  })
})

describe('两个人、拦词、日志和缺表', () => {
  it('两个人同一分钟各发各的，互不串', async () => {
    const now = Date.parse('2026-12-15T13:00:00Z')
    const firstUser = 'u-habit-pair-a'
    const secondUser = 'u-habit-pair-b'
    await seedClawbot(firstUser, now)
    await setNotify(firstUser)
    await seedHabit({ userId: firstUser, name: '甲的背单词', sort: 0 })
    await seedHabit({ userId: firstUser, name: '甲的刷题', sort: 1 })
    await seedClawbot(secondUser, now)
    await setNotify(secondUser)
    await seedHabit({ userId: secondUser, name: '乙的跑步', sort: 0 })
    const fake = new FakePush()
    await runScheduled(now, fake)
    expect(fake.textsFor(firstUser)).toEqual([
      '【小日子】🌙 还有 2 个习惯未打卡：甲的背单词、甲的刷题',
    ])
    expect(fake.textsFor(secondUser)).toEqual([
      '【小日子】🌙 还有 1 个习惯未打卡：乙的跑步',
    ])
    expect((await logsFor(firstUser))[0].dedupe_key).toBe(
      'habit:2026-12-15',
    )
    expect((await logsFor(secondUser))[0].dedupe_key).toBe(
      'habit:2026-12-15',
    )
  })

  it('名字里有拦词照日程做法换掉，别的名字和整条照样发', async () => {
    const userId = 'u-habit-banned'
    const now = Date.parse('2026-12-15T13:00:00Z')
    await seedClawbot(userId, now)
    await setNotify(userId)
    await seedHabit({ userId, name: '背单词', sort: 0 })
    await seedHabit({ userId, name: '月经记录', sort: 1 })
    const fake = new FakePush()
    await runScheduled(now, fake)
    const text = fake.textsFor(userId)[0] ?? ''
    expect(text).toBe(
      '【小日子】🌙 还有 2 个习惯未打卡：背单词、打开小日子看',
    )
    expect(findBannedWord(text)).toBeNull()
    const allOutput = output.join('\n')
    expect(allOutput).not.toContain('月经记录')
    expect(allOutput).not.toContain('背单词')
    const logs = await logsFor(userId)
    expect(logs).toHaveLength(1)
    expect(logs[0].error).toBeNull()
  })

  it('习惯名字不进日志和报错', async () => {
    const now = Date.parse('2026-12-15T13:00:00Z')
    const okUser = 'u-habit-log-ok'
    const secretOk = '秘密习惯甲'
    await seedClawbot(okUser, now)
    await setNotify(okUser)
    await seedHabit({ userId: okUser, name: secretOk })
    const okFake = new FakePush()
    await runScheduled(now, okFake)
    expect(okFake.textsFor(okUser)).toEqual([
      `【小日子】🌙 还有 1 个习惯未打卡：${secretOk}`,
    ])
    const okLogs = await logsFor(okUser)
    expect(okLogs).toHaveLength(1)
    expect(okLogs[0].error).toBeNull()
    expect(okLogs[0].items).not.toContain(secretOk)

    const failUser = 'u-habit-log-fail'
    const secretFail = '秘密习惯乙'
    await seedClawbot(failUser, now)
    await setNotify(failUser)
    await seedHabit({ userId: failUser, name: secretFail })
    const failFake = new FakePush()
    failFake.failClawbotUsers.add(failUser)
    await runScheduled(now, failFake)
    const failLogs = await logsFor(failUser)
    expect(failLogs).toHaveLength(1)
    expect(failLogs[0].status).toBe('failed')
    expect(failLogs[0].error ?? '').not.toContain(secretFail)
    expect(failLogs[0].items).not.toContain(secretFail)

    const allOutput = output.join('\n')
    expect(allOutput).not.toContain(secretOk)
    expect(allOutput).not.toContain(secretFail)
  })

  it('数据库还没加打卡两张表：别的提醒照常发，只是没有打卡', async () => {
    const userId = 'u-habit-missing-tables'
    const now = Date.parse('2026-12-14T23:30:00Z')
    await seedClawbot(userId, now)
    await setNotify(userId, makeNotify({ habit: { time: '07:30' } }))
    await seedHabit({ userId, name: '背单词', sort: 0 })
    await seedEvent({
      userId,
      title: '英语',
      date: '2026-12-15',
      startTime: '07:45',
      endTime: '08:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    await runJob(now, fake, { DB: missingHabitTablesDb() })
    expect(fake.textsFor(userId)).toEqual([
      '【小日子】今天：1 个日程\n⏰ 15 分钟后：英语',
    ])
    const logs = await logsFor(userId)
    expect(logs).toHaveLength(1)
    expect(logs[0].status).toBe('sent')
    expect(logs[0].dedupe_key).toBe('summary:2026-12-15')
    const keys = JSON.parse(logs[0].items).keys as string[]
    expect(keys).toEqual([
      'summary:2026-12-15',
      expect.stringMatching(/^event:/),
    ])
    expect(keys.some((key) => key.startsWith('habit:'))).toBe(false)
    expect(output.join('\n')).not.toContain('cron habit error')
  })

  it('查打卡时别的数据库错误要记下来（不写名字），别的提醒照常发，下一分钟打卡还能再试', async () => {
    const userId = 'u-habit-db-error'
    const now = Date.parse('2026-12-15T13:00:00Z')
    const secretError = '打卡库坏了-秘密错误乙'
    const secretHabit = '秘密习惯丙'
    await seedClawbot(userId, now)
    await setNotify(userId)
    await seedHabit({ userId, name: secretHabit, sort: 0 })
    await seedEvent({
      userId,
      title: '英语',
      date: '2026-12-15',
      startTime: '21:15',
      endTime: '21:30',
      remindMinutes: 15,
    })
    const flakyDb = failFirstHabitQueryDb(secretError)
    const fake = new FakePush()
    await runScheduled(now, fake, { DB: flakyDb })

    expect(fake.textsFor(userId)).toEqual([
      '【小日子】⏰ 15 分钟后：英语',
    ])
    const firstLogs = await logsFor(userId)
    expect(firstLogs).toHaveLength(1)
    expect(firstLogs[0].status).toBe('sent')
    expect(firstLogs[0].dedupe_key.startsWith('event:')).toBe(true)
    expect(
      output.some((line) => line === 'cron habit error count=1'),
    ).toBe(true)
    const firstOutput = output.join('\n')
    expect(firstOutput).not.toContain(secretHabit)
    expect(firstOutput).not.toContain(secretError)
    expect(firstOutput).not.toContain(userId)

    // 下一分钟数据库恢复：上一条日程不重复发，打卡提醒还能发出来。
    await runScheduled(now + MINUTE_MS, fake, { DB: flakyDb })
    expect(fake.textsFor(userId)).toEqual([
      '【小日子】⏰ 15 分钟后：英语',
      `【小日子】🌙 还有 1 个习惯未打卡：${secretHabit}`,
    ])
    const secondLogs = await logsFor(userId)
    expect(secondLogs).toHaveLength(2)
    expect(secondLogs[1].kind).toBe('habit')
    expect(secondLogs[1].status).toBe('sent')
    expect(secondLogs[1].dedupe_key).toBe('habit:2026-12-15')
    expect(
      output.filter((line) => line === 'cron habit error count=1'),
    ).toHaveLength(1)
  })

  it('每分钟空跑查询次数和原来一样（3 条），没到时间的人不为习惯多查', async () => {
    const now = Date.parse('2026-12-15T12:59:00Z') // 北京 20:59
    for (let i = 0; i < 30; i += 1) {
      const userId = `u-habit-quiet-${String(i).padStart(2, '0')}`
      await seedServerchan(userId, now)
      await setNotify(userId)
      await seedHabit({ userId, name: `习惯${i}` })
    }
    const counter: DbOperationCounter = {
      prepare: 0,
      bind: 0,
      exec: 0,
      batch: 0,
    }
    const fake = new FakePush()
    await runJob(now, fake, { DB: createCountingDb(counter) })
    expect(fake.sends).toEqual([])
    expect(counter.prepare).toBe(3)
  })
})
