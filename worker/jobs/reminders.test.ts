import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encryptText } from '../platform/crypto.ts'
import { getEncryptionKey } from '../platform/secrets.ts'
import { newUuidV7 } from '../platform/id.ts'
import {
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
} from '../platform/test-utils.ts'
import { DEFAULT_NOTIFY, type Notify } from '../../shared/schemas/notify.ts'
import { DEFAULT_PERIOD_ITEMS } from '../../shared/schemas/period-items.ts'
import {
  DEFAULT_TIME_ZONE,
} from '../../shared/logic/timezone.ts'
import type { FetchLike } from '../services/push/http.ts'
import cron from '../cron.ts'
import { batchRaw, createDb } from '../platform/db.ts'
import {
  createCountingDb,
  type DbOperationCounter,
} from '../platform/test-utils.ts'
import { runReminderJob } from './reminders.ts'
import { RequestBudget } from './requestBudget.ts'

const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const ILINK_BASE = 'https://ilinkai.weixin.qq.com'
const SENDKEY_BASE = 'SCTFAKEKEYFORTEST0000'
const ASSISTANT_URL = 'https://assistant.example.test/send'
const ASSISTANT_KEY = 'FAKEASSISTANTKEY00000001'
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const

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

function makeNotify(patch: {
  master?: boolean
  summary?: Partial<Notify['summary']>
  deadline?: Partial<Notify['deadline']>
  itemReminder?: Partial<Notify['itemReminder']>
  holiday?: Partial<Notify['holiday']>
  period?: Partial<Notify['period']>
  tz?: string
}): Notify {
  return {
    ...DEFAULT_NOTIFY,
    master: patch.master ?? DEFAULT_NOTIFY.master,
    summary: { ...DEFAULT_NOTIFY.summary, ...patch.summary },
    deadline: { ...DEFAULT_NOTIFY.deadline, ...patch.deadline },
    itemReminder: {
      ...DEFAULT_NOTIFY.itemReminder,
      ...patch.itemReminder,
    },
    holiday: { ...DEFAULT_NOTIFY.holiday, ...patch.holiday },
    period: { ...DEFAULT_NOTIFY.period, ...patch.period },
    tz: patch.tz ?? DEFAULT_TIME_ZONE,
  }
}

async function setNotify(
  userId: string,
  notify: Notify = makeNotify({}),
): Promise<void> {
  await execSql(
    `INSERT INTO user_prefs (user_id, notify) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET notify = excluded.notify`,
    [userId, JSON.stringify(notify)],
  )
}

async function setPeriodItems(
  userId: string,
  patch: Partial<typeof DEFAULT_PERIOD_ITEMS> = {},
): Promise<void> {
  await execSql(
    `INSERT INTO user_prefs (user_id, period_items) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET period_items = excluded.period_items`,
    [userId, JSON.stringify({ ...DEFAULT_PERIOD_ITEMS, ...patch })],
  )
}

async function seedPeriodCycles(
  userId: string,
  cycles: ReadonlyArray<{ startDate: string; endDate: string | null }>,
): Promise<void> {
  for (const cycle of cycles) {
    await execSql(
      `INSERT INTO period_cycles (
         id, owner_user_id, start_date, end_date, updated_by,
         created_at, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
      [
        newUuidV7(),
        userId,
        cycle.startDate,
        cycle.endDate,
        userId,
        '2026-12-01T00:00:00.000Z',
        '2026-12-01T00:00:00.000Z',
      ],
    )
  }
}

function createSqlSpyDb(sqls: string[]): Env['DB'] {
  const raw = Reflect.get(env, 'DB') as Env['DB']
  return new Proxy(raw, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (prop === 'prepare') {
        return (sql: string) => {
          sqls.push(sql)
          return (
            value as (query: string) => ReturnType<Env['DB']['prepare']>
          ).call(target, sql)
        }
      }
      return (...args: unknown[]) =>
        (value as (...a: unknown[]) => unknown).apply(target, args)
    },
  }) as Env['DB']
}

interface SeedChannelOptions {
  state?: string
  lastSpokeAt?: string | null
  enabled?: number
}

async function seedClawbot(
  userId: string,
  options: SeedChannelOptions = {},
): Promise<void> {
  await insertUser(userId, userId.toLowerCase().replace(/[^a-z0-9_]/g, '_'))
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
     ) VALUES (?, ?, 'clawbot', ?, ?, NULL, NULL, ?, ?, ?, ?, ?)`,
    [
      newUuidV7(),
      userId,
      secret,
      options.enabled ?? 1,
      session,
      `cursor-${userId}`,
      options.lastSpokeAt === undefined
        ? new Date().toISOString()
        : options.lastSpokeAt,
      options.state ?? 'ok',
      new Date(Date.now() - 60 * 60_000).toISOString(),
    ],
  )
}

async function seedServerchan(userId: string): Promise<void> {
  const secret = await encryptText(
    testKey(),
    `${SENDKEY_BASE}${userId.replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 30),
    { userId, purpose: 'push:serverchan' },
  )
  if (!secret) throw new Error('测试加密失败')
  await execSql(
    `INSERT INTO push_channels (
       id, user_id, provider, secret_encrypted, enabled,
       last_success_at, last_error, session_encrypted,
       updates_cursor, last_spoke_at, state, created_at
     ) VALUES (?, ?, 'serverchan', ?, 1, NULL, NULL, NULL, NULL, NULL, 'ok', ?)`,
    [newUuidV7(), userId, secret, new Date().toISOString()],
  )
}

interface SeedEventOptions {
  id?: string
  userId: string
  kind?: 'event' | 'deadline'
  title?: string
  note?: string
  date: string
  allDay?: boolean
  startTime?: string | null
  endTime?: string | null
  remindMinutes?: number | null
  ruleType?: string
  ruleParams?: string | null
  completedAt?: string | null
  deletedAt?: string | null
}

async function seedEvent(options: SeedEventOptions): Promise<string> {
  const id = options.id ?? newUuidV7()
  await execSql(
    `INSERT INTO events (
       id, user_id, title, note, kind, category_id, date, all_day,
       start_time, end_time, tz, rule_type, rule_params, remind_minutes,
       completed_at, save_id, visibility, created_at, updated_at, deleted_at
     ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'private', ?, ?, ?)`,
    [
      id,
      options.userId,
      options.title ?? '日程',
      options.note ?? '',
      options.kind ?? 'event',
      options.date,
      options.allDay ? 1 : 0,
      options.startTime === undefined ? '10:00' : options.startTime,
      options.endTime === undefined ? '11:00' : options.endTime,
      DEFAULT_TIME_ZONE,
      options.ruleType ?? 'none',
      options.ruleParams ?? null,
      options.remindMinutes ?? null,
      options.completedAt ?? null,
      new Date().toISOString(),
      new Date().toISOString(),
      options.deletedAt ?? null,
    ],
  )
  return id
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

async function seedSentLog(options: {
  userId: string
  key: string
  kind?: string
  createdAt?: string
}): Promise<void> {
  await execSql(
    `INSERT INTO push_log (
       id, user_id, kind, dedupe_key, status, items, error, created_at
     ) VALUES (?, ?, ?, ?, 'sent', ?, NULL, ?)`,
    [
      newUuidV7(),
      options.userId,
      options.kind ?? 'summary',
      options.key,
      JSON.stringify({ keys: [options.key], tried: [] }),
      options.createdAt ?? new Date().toISOString(),
    ],
  )
}

type RecordedSend =
  | { kind: 'clawbot'; userId: string; text: string }
  | { kind: 'serverchan'; userId: string; title: string; desp: string }
  | { kind: 'assistant'; text: string }

class FakePush {
  sends: RecordedSend[] = []
  calls = 0
  getUpdatesCalls = 0
  failClawbotUsers = new Set<string>()
  serverchanStatus = 200
  serverchanBody: unknown = { code: 0, message: 'ok' }
  assistantBody: unknown = { ok: true }
  clawbotSendResult: (userId: string) => unknown = () => ({
    ret: 0,
    message_id: 'fake-message-id',
  })
  userIdBySendKey = new Map<string, string>()

  registerServerchan(userId: string): string {
    const key = `${SENDKEY_BASE}${userId.replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 30)
    this.userIdBySendKey.set(key, userId)
    return key
  }

  fetch: FetchLike = async (input, init) => {
    this.calls += 1
    const url = String(input)
    const headers = (init?.headers ?? {}) as Record<string, string>
    if (url.includes('/ilink/bot/getupdates')) {
      this.getUpdatesCalls += 1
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
      this.sends.push({ kind: 'clawbot', userId, text })
      return new Response(JSON.stringify(this.clawbotSendResult(userId)), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.includes('sctapi.ftqq.com')) {
      const match = /sctapi\.ftqq\.com\/([^/]+)\.send/.exec(url)
      const key = match?.[1] ?? ''
      const userId = this.userIdBySendKey.get(key) ?? ''
      const form = new URLSearchParams(String(init?.body ?? ''))
      if (this.serverchanStatus === 200 && this.serverchanBody) {
        const body = this.serverchanBody as { code?: number }
        if (body.code === 0) {
          this.sends.push({
            kind: 'serverchan',
            userId,
            title: form.get('title') ?? '',
            desp: form.get('desp') ?? '',
          })
        }
      }
      return new Response(JSON.stringify(this.serverchanBody), {
        status: this.serverchanStatus,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url === ASSISTANT_URL) {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        text?: string
      }
      this.sends.push({ kind: 'assistant', text: body.text ?? '' })
      return new Response(JSON.stringify(this.assistantBody), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    throw new Error(`测试不该请求这个地址：${url}`)
  }

  texts(): string[] {
    return this.sends.map((send) =>
      send.kind === 'clawbot'
        ? send.text
        : send.kind === 'serverchan'
          ? send.desp
          : send.text,
    )
  }
}

function makeAssistantBinding(
  respond: (input: string, init?: RequestInit) => Response | Promise<Response>,
): {
  fetcher: Fetcher
  calls: Array<{ url: string; init?: RequestInit }>
} {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const fetcher = {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return respond(String(input), init)
    },
  } as unknown as Fetcher
  return { fetcher, calls }
}

async function runScheduled(
  now: number,
  fake: FakePush,
  envOverrides: Record<string, unknown> = {},
): Promise<void> {
  // 测试里的频道都是刚绑定、刚说过话的，按假定的“现在”对齐时间。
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
  await cron.scheduled(controller(now), testEnv(envOverrides), {} as ExecutionContext)
}

async function logsFor(userId: string): Promise<
  Array<{
    kind: string
    dedupe_key: string
    status: string
    items: string
  }>
> {
  return queryAll(
    `SELECT kind, dedupe_key, status, items FROM push_log
      WHERE user_id = ? ORDER BY created_at ASC`,
    [userId],
  )
}

function createInspectDb(options: {
  failSkipped?: boolean
  onSkippedBatch?: () => void
  onBatch?: (count: number) => void
} = {}): Env['DB'] {
  type PreparedStatement = ReturnType<Env['DB']['prepare']>
  const raw = Reflect.get(env, 'DB') as Env['DB']
  const sqlByStatement = new WeakMap<object, string>()
  const wrapStatement = (
    statement: PreparedStatement,
    sql: string,
  ): PreparedStatement => {
    const wrapped = new Proxy(statement, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target)
        if (typeof value !== 'function') return value
        if (prop === 'bind') {
          return (...args: unknown[]) =>
            wrapStatement(
              (
                value as (...a: unknown[]) => PreparedStatement
              ).apply(target, args),
              sql,
            )
        }
        return (...args: unknown[]) =>
          (value as (...a: unknown[]) => unknown).apply(target, args)
      },
    }) as PreparedStatement
    sqlByStatement.set(statement as unknown as object, sql)
    sqlByStatement.set(wrapped as unknown as object, sql)
    return wrapped
  }
  return new Proxy(raw, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (prop === 'prepare') {
        return (sql: string) =>
          wrapStatement(
            (value as (q: string) => PreparedStatement).call(target, sql),
            sql,
          )
      }
      if (prop === 'batch') {
        return (statements: PreparedStatement[]) => {
          options.onBatch?.(statements.length)
          const sqls = statements.map(
            (statement) =>
              sqlByStatement.get(statement as unknown as object) ?? '',
          )
          if (sqls.some((sql) => sql.includes('skipped'))) {
            options.onSkippedBatch?.()
            if (options.failSkipped) {
              return Promise.reject(new Error('模拟写 skipped 失败'))
            }
          }
          return (
            value as (s: PreparedStatement[]) => Promise<unknown>
          ).call(target, statements)
        }
      }
      return (...args: unknown[]) =>
        (value as (...a: unknown[]) => unknown).apply(target, args)
    },
  }) as unknown as Env['DB']
}

describe('从定时入口发提醒（docs/07 N1–N7、N10、N11、N14、N15、N16）', () => {
  it('N1 北京时间 07:30 发每日汇总，记录 push_log', async () => {
    const userId = 'u-n1'
    await seedClawbot(userId)
    await setNotify(userId)
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】今天没有安排'])
    const logs = await logsFor(userId)
    expect(logs).toHaveLength(1)
    expect(logs[0].status).toBe('sent')
    expect(logs[0].dedupe_key).toBe('summary:2026-12-15')
    expect(logs[0].kind).toBe('summary')
    expect(JSON.parse(logs[0].items).keys).toEqual(['summary:2026-12-15'])
  })

  it('N2 07:29 不发送汇总', async () => {
    const userId = 'u-n2'
    await seedClawbot(userId)
    await setNotify(userId)
    await seedSentLog({ userId, key: 'summary:2026-12-14' })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:29:00Z'), fake)
    expect(fake.sends).toEqual([])
  })

  it('N3 同一分钟再运行一次不重复发送', async () => {
    const userId = 'u-n3'
    await seedClawbot(userId)
    await setNotify(userId)
    const now = Date.parse('2026-12-14T23:30:00Z')
    const first = new FakePush()
    await runScheduled(now, first)
    expect(first.texts()).toEqual(['【小日子】今天没有安排'])
    const second = new FakePush()
    await runScheduled(now, second)
    expect(second.sends).toEqual([])
    expect(await logsFor(userId)).toHaveLength(1)
  })

  it('N4 07:30 漏跑，07:34 补发', async () => {
    const userId = 'u-n4'
    await seedClawbot(userId)
    await setNotify(userId)
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:34:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】今天没有安排'])
    const logs = await logsFor(userId)
    expect(logs[0].dedupe_key).toBe('summary:2026-12-15')
  })

  it('N5 07:41 不再补发，push_log 记 skipped', async () => {
    const userId = 'u-n5'
    await seedClawbot(userId)
    await setNotify(userId)
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:41:00Z'), fake)
    expect(fake.sends).toEqual([])
    const logs = await logsFor(userId)
    expect(logs).toHaveLength(1)
    expect(logs[0].status).toBe('skipped')
    expect(logs[0].dedupe_key).toBe('summary:2026-12-15')
  })

  it('N6 20:00 发明天截止', async () => {
    const userId = 'u-n6'
    await seedClawbot(userId)
    await setNotify(userId)
    await seedSentLog({ userId, key: 'summary:2026-12-15' })
    await seedEvent({
      userId,
      kind: 'deadline',
      title: '高数作业',
      date: '2026-12-16',
      startTime: '23:59',
      endTime: null,
    })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T12:00:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】📌 明天截止：高数作业'])
  })

  it('N7 提前 15 分钟发日程提醒', async () => {
    const userId = 'u-n7'
    await seedClawbot(userId)
    await setNotify(userId)
    await seedSentLog({ userId, key: 'summary:2026-12-15' })
    await seedEvent({
      userId,
      title: '大学英语',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 15 分钟后：大学英语'])
  })

  it('N10 总开关关闭：不发任何推送，也不记 skipped、不查日程', async () => {
    const userId = 'u-n10'
    await seedClawbot(userId)
    await setNotify(userId, makeNotify({ master: false }))
    await seedEvent({
      userId,
      title: '不该发',
      date: '2026-12-15',
      startTime: '10:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    const counter: DbOperationCounter = {
      prepare: 0,
      bind: 0,
      exec: 0,
      batch: 0,
    }
    await runScheduled(
      Date.parse('2026-12-15T01:45:00Z'),
      fake,
      { DB: createCountingDb(counter) },
    )
    expect(fake.sends).toEqual([])
    expect(await logsFor(userId)).toEqual([])
    // master 关着时只查候选用户，不查日程、不查发送记录。
    expect(counter.prepare).toBeLessThanOrEqual(2)
  })

  it('N11 同一分钟汇总和日程合并成一条，items.keys 记两条、kind/dedupe_key 用第一条', async () => {
    const userId = 'u-n11'
    await seedClawbot(userId)
    await setNotify(userId)
    await seedEvent({
      userId,
      title: '大学英语',
      date: '2026-12-15',
      startTime: '07:45',
      endTime: '08:30',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】今天：1 个日程\n⏰ 15 分钟后：大学英语',
    ])
    const logs = await logsFor(userId)
    expect(logs).toHaveLength(1)
    expect(logs[0].kind).toBe('summary')
    expect(logs[0].dedupe_key).toBe('summary:2026-12-15')
    const items = JSON.parse(logs[0].items)
    expect(items.keys).toEqual([
      'summary:2026-12-15',
      expect.stringMatching(/^event:.*:2026-12-15@2026-12-15T07:45-15$/),
    ])
    // 再看一次最近 48 小时的 items.keys：同一条日程不能再发一遍。
    const counter: DbOperationCounter = {
      prepare: 0,
      bind: 0,
      exec: 0,
      batch: 0,
    }
    const again = new FakePush()
    await runScheduled(
      Date.parse('2026-12-14T23:30:00Z'),
      again,
      { DB: createCountingDb(counter) },
    )
    expect(again.sends).toEqual([])
    expect(counter.prepare).toBeLessThanOrEqual(5)
    expect(await logsFor(userId)).toHaveLength(1)
  })

  it('N14 汇总按今天日程、截止和过期没做计数（课和打卡还没做，不传）', async () => {
    const userId = 'u-n14'
    await seedClawbot(userId)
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
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】今天：3 个日程 · 1 个截止 · 1 个过期没做',
    ])
  })

  it('跨过零点补发单独提醒，便宜预筛不能漏掉', async () => {
    const userId = 'u-midnight-event'
    await seedClawbot(userId)
    await setNotify(userId)
    await seedSentLog({ userId, key: 'summary:2026-12-15' })
    await seedEvent({
      id: 'ev-midnight',
      userId,
      title: '夜间日程',
      date: '2026-12-15',
      startTime: '23:55',
      endTime: '23:59',
      remindMinutes: 0,
    })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T16:02:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 现在：夜间日程'])
    const logs = await logsFor(userId)
    expect(
      logs.filter(
        (row) =>
          row.dedupe_key === 'event:ev-midnight:2026-12-15@2026-12-15T23:55-0' &&
          row.status === 'sent',
      ),
    ).toHaveLength(1)
  })

  it('N15 只有 3 个日程时写「今天：3 个日程」，不是今天没有安排', async () => {
    const userId = 'u-n15'
    await seedClawbot(userId)
    await setNotify(userId)
    for (let i = 0; i < 3; i += 1) {
      await seedEvent({
        userId,
        title: `日程${i}`,
        date: '2026-12-15',
        startTime: `${String(9 + i).padStart(2, '0')}:00`,
      })
    }
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】今天：3 个日程'])
  })

  it('N16 跨过零点补发，dedupe_key 还是原来那天', async () => {
    const userId = 'u-n16'
    await seedClawbot(userId)
    await setNotify(
      userId,
      makeNotify({ summary: { time: '23:55' } }),
    )
    await seedEvent({
      userId,
      kind: 'deadline',
      title: '昨天截止',
      date: '2026-12-15',
      startTime: null,
      endTime: null,
    })
    await seedEvent({
      userId,
      kind: 'deadline',
      title: '今天截止',
      date: '2026-12-16',
      startTime: null,
      endTime: null,
    })
    await seedEvent({
      userId,
      title: '今天日程',
      date: '2026-12-16',
    })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T16:02:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】今天：1 个截止'])
    const logs = await logsFor(userId)
    const sentSummary = logs.filter(
      (row) =>
        row.dedupe_key === 'summary:2026-12-15' &&
        row.status === 'sent',
    )
    expect(sentSummary).toHaveLength(1)
  })
})

describe('改了时间按真的时刻比（固定场景，走真的定时程序）', () => {
  async function makeClawUser(userId: string, tz = DEFAULT_TIME_ZONE) {
    await seedClawbot(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        tz,
      }),
    )
    return new FakePush()
  }

  it('上海 14:00 提醒过，飞到洛杉矶改到当地同一天 10:00，10:00 收到', async () => {
    const userId = 'u-compare-tz-change'
    const fake = await makeClawUser(userId, 'Asia/Shanghai')
    await seedEvent({
      id: 'ev-compare-tz',
      userId,
      title: '拿快递',
      date: '2026-12-15',
      startTime: '14:00',
      endTime: '15:00',
      remindMinutes: 0,
    })
    await runScheduled(Date.parse('2026-12-15T06:00:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 现在：拿快递'])

    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        tz: 'America/Los_Angeles',
      }),
    )
    await execSql(
      `UPDATE events SET start_time = '10:00', end_time = '11:00'
        WHERE id = 'ev-compare-tz' AND user_id = ?`,
      [userId],
    )
    await runScheduled(Date.parse('2026-12-15T17:59:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    await runScheduled(Date.parse('2026-12-15T18:00:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】⏰ 现在：拿快递',
      '【小日子】⏰ 现在：拿快递',
    ])
    expect(
      (await logsFor(userId)).map((row) => row.dedupe_key),
    ).toEqual([
      'event:ev-compare-tz:2026-12-15@2026-12-15T14:00-0',
      'event:ev-compare-tz:2026-12-15@2026-12-15T10:00-0',
    ])
  })

  it('只换时区没改时间的不重发', async () => {
    const userId = 'u-compare-tz-same'
    const fake = await makeClawUser(userId, 'Asia/Shanghai')
    await seedEvent({
      id: 'ev-compare-tz-same',
      userId,
      title: '只换时区',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        tz: 'America/Los_Angeles',
      }),
    )
    await runScheduled(Date.parse('2026-12-15T17:45:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    expect((await logsFor(userId)).map((row) => row.dedupe_key)).toEqual([
      'event:ev-compare-tz-same:2026-12-15@2026-12-15T10:00-15',
    ])
  })

  it('提前 10 分钟发过后改成提前 15 分钟不发', async () => {
    const userId = 'u-compare-lead'
    const fake = await makeClawUser(userId)
    await seedEvent({
      id: 'ev-compare-lead',
      userId,
      title: '改提前量',
      date: '2026-12-15',
      startTime: '14:56',
      endTime: '15:56',
      remindMinutes: 10,
    })
    await runScheduled(Date.parse('2026-12-15T06:46:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 10 分钟后：改提前量'])
    await execSql(
      `UPDATE events SET remind_minutes = 15
        WHERE id = 'ev-compare-lead' AND user_id = ?`,
      [userId],
    )
    await runScheduled(Date.parse('2026-12-15T06:47:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    expect((await logsFor(userId)).map((row) => row.dedupe_key)).toEqual([
      'event:ev-compare-lead:2026-12-15@2026-12-15T14:56-10',
    ])
  })

  it('改到更晚发；改回原来不发', async () => {
    const laterUser = 'u-compare-later'
    const laterFake = await makeClawUser(laterUser)
    await seedEvent({
      id: 'ev-compare-later',
      userId: laterUser,
      title: '改到更晚',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 0,
    })
    await runScheduled(Date.parse('2026-12-15T02:00:00Z'), laterFake)
    await execSql(
      `UPDATE events SET start_time = '11:00', end_time = '12:00'
        WHERE id = 'ev-compare-later' AND user_id = ?`,
      [laterUser],
    )
    await runScheduled(Date.parse('2026-12-15T03:00:00Z'), laterFake)
    expect(laterFake.texts()).toEqual([
      '【小日子】⏰ 现在：改到更晚',
      '【小日子】⏰ 现在：改到更晚',
    ])
    expect(
      (await logsFor(laterUser)).map((row) => row.dedupe_key),
    ).toEqual([
      'event:ev-compare-later:2026-12-15@2026-12-15T10:00-0',
      'event:ev-compare-later:2026-12-15@2026-12-15T11:00-0',
    ])

    const backUser = 'u-compare-back'
    const backFake = await makeClawUser(backUser)
    await seedEvent({
      id: 'ev-compare-back',
      userId: backUser,
      title: '改回原来',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 0,
    })
    await runScheduled(Date.parse('2026-12-15T02:00:00Z'), backFake)
    await execSql(
      `UPDATE events SET start_time = '11:00', end_time = '12:00'
        WHERE id = 'ev-compare-back' AND user_id = ?`,
      [backUser],
    )
    await runScheduled(Date.parse('2026-12-15T03:00:00Z'), backFake)
    expect(backFake.sends).toHaveLength(2)
    await execSql(
      `UPDATE events SET start_time = '10:00', end_time = '11:00'
        WHERE id = 'ev-compare-back' AND user_id = ?`,
      [backUser],
    )
    await runScheduled(Date.parse('2026-12-15T04:01:00Z'), backFake)
    expect(backFake.sends).toHaveLength(2)
    expect((await logsFor(backUser)).map((row) => row.dedupe_key)).toEqual([
      'event:ev-compare-back:2026-12-15@2026-12-15T10:00-0',
      'event:ev-compare-back:2026-12-15@2026-12-15T11:00-0',
    ])
  })
})

describe('从定时入口按当地时间（docs/07 Z1–Z7）', () => {
  const TZ = 'America/Los_Angeles'

  it('Z1 洛杉矶 12-15 07:30 发汇总', async () => {
    const userId = 'u-z1'
    await seedClawbot(userId)
    await setNotify(userId, makeNotify({ tz: TZ }))
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T15:30:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】今天没有安排'])
    expect((await logsFor(userId))[0].dedupe_key).toBe('summary:2026-12-15')
  })

  it('Z2 洛杉矶 12-14 15:30 不发', async () => {
    const userId = 'u-z2'
    await seedClawbot(userId)
    await setNotify(userId, makeNotify({ tz: TZ }))
    await seedSentLog({ userId, key: 'summary:2026-12-13' })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.sends).toEqual([])
  })

  it('Z3 洛杉矶夏令时 2027-07-15 07:30 发汇总', async () => {
    const userId = 'u-z3'
    await seedClawbot(userId)
    await setNotify(userId, makeNotify({ tz: TZ }))
    const fake = new FakePush()
    await runScheduled(Date.parse('2027-07-15T14:30:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】今天没有安排'])
    expect((await logsFor(userId))[0].dedupe_key).toBe('summary:2027-07-15')
  })

  it('Z4 洛杉矶 08:45，09:00 的日程提前 15 分钟', async () => {
    const userId = 'u-z4'
    await seedClawbot(userId)
    await setNotify(userId, makeNotify({ tz: TZ }))
    await seedSentLog({ userId, key: 'summary:2026-12-16' })
    await seedEvent({
      userId,
      title: '洛杉矶日程',
      date: '2026-12-16',
      startTime: '09:00',
      endTime: '09:30',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-16T16:45:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 15 分钟后：洛杉矶日程'])
  })

  it('Z5 洛杉矶 02:30 不存在，03:30 发', async () => {
    const userId = 'u-z5'
    await seedClawbot(userId)
    await setNotify(
      userId,
      makeNotify({ tz: TZ, summary: { time: '02:30' } }),
    )
    const fake = new FakePush()
    await runScheduled(Date.parse('2027-03-14T10:30:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】今天没有安排'])
    expect((await logsFor(userId))[0].dedupe_key).toBe('summary:2027-03-14')
  })

  it('Z6 洛杉矶 01:30 有两遍：第一遍发，第二遍不发', async () => {
    const userId = 'u-z6'
    await seedClawbot(userId)
    await setNotify(
      userId,
      makeNotify({ tz: TZ, summary: { time: '01:30' } }),
    )
    const first = new FakePush()
    await runScheduled(Date.parse('2027-11-07T08:30:00Z'), first)
    expect(first.texts()).toEqual(['【小日子】今天没有安排'])
    const second = new FakePush()
    await runScheduled(Date.parse('2027-11-07T09:30:00Z'), second)
    expect(second.sends).toEqual([])
  })

  it('Z7 换时区后按新时区发新一天，不重发旧一天', async () => {
    const userId = 'u-z7'
    await seedClawbot(userId)
    await setNotify(userId, makeNotify({ tz: TZ }))
    const first = new FakePush()
    await runScheduled(Date.parse('2026-12-15T15:30:00Z'), first)
    expect(first.texts()).toEqual(['【小日子】今天没有安排'])
    await setNotify(userId, makeNotify({ tz: 'Asia/Shanghai' }))
    const second = new FakePush()
    await runScheduled(Date.parse('2026-12-15T23:30:00Z'), second)
    expect(second.texts()).toEqual(['【小日子】今天没有安排'])
    const keys = (await logsFor(userId))
      .filter((row) => row.status === 'sent')
      .map((row) => row.dedupe_key)
    expect(keys).toEqual(['summary:2026-12-15', 'summary:2026-12-16'])
  })
})

describe('开关、时间、文字与推送方式', () => {
  it('每日汇总关掉不发；改时间和文字后按新的来', async () => {
    const offUser = 'u-switch-off'
    await seedClawbot(offUser)
    await setNotify(
      offUser,
      makeNotify({ summary: { enabled: false } }),
    )
    const fakeOff = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fakeOff)
    expect(fakeOff.sends).toEqual([])

    const customUser = 'u-switch-time'
    await seedClawbot(customUser)
    await setNotify(
      customUser,
      makeNotify({
        summary: { time: '08:15', text: '早上好：{今天的安排}' },
      }),
    )
    await seedSentLog({
      userId: customUser,
      key: 'summary:2026-12-14',
    })
    await seedEvent({
      userId: customUser,
      title: '早饭',
      date: '2026-12-15',
      startTime: '09:00',
    })
    const early = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), early)
    expect(early.sends).toEqual([])
    const onTime = new FakePush()
    await runScheduled(Date.parse('2026-12-15T00:15:00Z'), onTime)
    expect(onTime.texts()).toEqual([
      '【小日子】早上好：1 个日程',
    ])
  })

  it('截止提醒改时间、改天数、改文字后按新的来', async () => {
    const userId = 'u-deadline-custom'
    await seedClawbot(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: {
          time: '18:00',
          daysBefore: 3,
          text: '{几天后}要交：{名字}',
        },
      }),
    )
    await seedEvent({
      userId,
      kind: 'deadline',
      title: '实验报告',
      date: '2026-12-18',
      startTime: null,
      endTime: null,
    })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T10:00:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】3 天后要交：实验报告',
    ])
  })

  it('单独提醒关掉不发；改文字按新的来', async () => {
    const offUser = 'u-item-off'
    await seedClawbot(offUser)
    await setSentLogSafe(offUser, 'summary:2026-12-15')
    await setNotify(
      offUser,
      makeNotify({ itemReminder: { enabled: false } }),
    )
    await seedEvent({
      userId: offUser,
      title: '英语',
      date: '2026-12-15',
      startTime: '10:00',
      remindMinutes: 15,
    })
    const offFake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), offFake)
    expect(offFake.sends).toEqual([])

    const customUser = 'u-item-text'
    await seedClawbot(customUser)
    await setSentLogSafe(customUser, 'summary:2026-12-15')
    await setNotify(
      customUser,
      makeNotify({
        itemReminder: { text: '别忘了：{名字} {地点}' },
      }),
    )
    await seedEvent({
      userId: customUser,
      title: '英语',
      date: '2026-12-15',
      startTime: '10:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】别忘了：英语'])
  })

  it('只绑 Server酱 时用 Server酱 发：标题用第一行，太长照旧截，正文开头只加一次', async () => {
    const userId = 'u-only-sc'
    await insertUser(userId, 'u_only_sc')
    await seedServerchan(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: {
          text: '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二：{今天的安排}',
        },
      }),
    )
    const fake = new FakePush()
    fake.registerServerchan(userId)
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    const send = fake.sends[0]
    expect(send.kind).toBe('serverchan')
    if (send.kind !== 'serverchan') return
    const firstLine =
      '【小日子】一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二：没有安排'
    expect(send.title).toBe(`${firstLine.slice(0, 31)}…`)
    expect(send.desp).toBe(firstLine)
    expect(send.desp.split('【小日子】').length - 1).toBe(1)
  })

  it('ClawBot 发不出去改用 Server酱，正文最后多一句提醒', async () => {
    const userId = 'u-fallback'
    await seedClawbot(userId)
    await seedServerchan(userId)
    await setNotify(userId)
    const fake = new FakePush()
    fake.registerServerchan(userId)
    fake.failClawbotUsers.add(userId)
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    const send = fake.sends[0]
    expect(send.kind).toBe('serverchan')
    if (send.kind !== 'serverchan') return
    expect(send.desp).toBe(
      '【小日子】今天没有安排\n\n微信 ClawBot 发不出去了，去跟它说一句话就能恢复。',
    )
    const logs = await logsFor(userId)
    expect(logs[0].status).toBe('sent')
  })

  it('都没绑：不发、不发请求、不记 push_log', async () => {
    const userId = 'u-unbound'
    await insertUser(userId, 'u_unbound')
    await setNotify(userId)
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.calls).toBe(0)
    expect(await logsFor(userId)).toEqual([])
  })

  it('管理员配好微信助理时走微信助理，不碰旧 ClawBot 行', async () => {
    const userId = 'u-admin-assistant'
    await insertUser(userId, 'u_admin_assistant', 'admin')
    await execSql(
      `UPDATE users SET role = 'admin' WHERE id = ?`,
      [userId],
    )
    await setNotify(userId)
    const fake = new FakePush()
    await runScheduled(
      Date.parse('2026-12-14T23:30:00Z'),
      fake,
      {
        ASSISTANT_SEND_URL: ASSISTANT_URL,
        ASSISTANT_SEND_KEY: ASSISTANT_KEY,
      },
    )
    expect(fake.sends).toEqual([
      { kind: 'assistant', text: '【小日子】今天没有安排' },
    ])
    expect(fake.calls).toBe(1)
    const logs = await logsFor(userId)
    expect(logs[0].status).toBe('sent')
  })

  it('配了 ASSISTANT 绑定时管理员微信助理只走绑定，全局 fetch 不参与', async () => {
    const userId = 'u-admin-binding'
    await insertUser(userId, 'u_admin_binding', 'admin')
    await setNotify(userId)
    const fake = new FakePush()
    const binding = makeAssistantBinding(
      () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    )
    await runScheduled(
      Date.parse('2026-12-14T23:30:00Z'),
      fake,
      {
        ASSISTANT: binding.fetcher,
        ASSISTANT_SEND_URL: ASSISTANT_URL,
        ASSISTANT_SEND_KEY: ASSISTANT_KEY,
      },
    )
    expect(binding.calls).toHaveLength(1)
    const call = binding.calls[0]
    expect(call?.url).toBe(ASSISTANT_URL)
    expect(call?.init?.method).toBe('POST')
    expect(call?.init?.redirect).toBe('manual')
    expect(call?.init?.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ASSISTANT_KEY}`,
    })
    expect(call?.init?.body).toBe(
      JSON.stringify({ text: '【小日子】今天没有安排', keep: false }),
    )
    expect(call?.init?.signal).toBeInstanceOf(AbortSignal)
    expect(fake.calls).toBe(0)
    expect(fake.sends).toEqual([])
    const logs = await logsFor(userId)
    expect(logs[0].status).toBe('sent')
  })

  it('服务绑定发的微信助理请求也计入 RequestBudget', async () => {
    const userId = 'u-admin-binding-budget'
    await insertUser(userId, 'u_admin_binding_budget', 'admin')
    await setNotify(userId)
    const binding = makeAssistantBinding(
      () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    )
    const budget = new RequestBudget(4)
    let globalFetchCalls = 0
    const stats = await runReminderJob({
      key: testKey(),
      assistant: { url: ASSISTANT_URL, key: ASSISTANT_KEY },
      assistantFetch: (input, init) => binding.fetcher.fetch(input, init),
      getDb: () => createDb(testEnv()),
      fetch: async () => {
        globalFetchCalls += 1
        throw new Error('不该走全局 fetch')
      },
      now: () => Date.parse('2026-12-14T23:30:00Z'),
      budget,
    })
    expect(stats.sent).toBe(1)
    expect(binding.calls).toHaveLength(1)
    expect(globalFetchCalls).toBe(0)
    expect(budget.remaining).toBe(3)
  })

  it('绑了 ASSISTANT 但缺网址或密钥，照旧当成没配', async () => {
    const userId = 'u-admin-binding-missing'
    await insertUser(userId, 'u_admin_binding_missing', 'admin')
    await setNotify(userId)
    for (const envOverride of [
      { ASSISTANT_SEND_URL: ASSISTANT_URL },
      { ASSISTANT_SEND_KEY: ASSISTANT_KEY },
    ]) {
      const binding = makeAssistantBinding(() => new Response('', { status: 500 }))
      const fake = new FakePush()
      await runScheduled(
        Date.parse('2026-12-14T23:30:00Z'),
        fake,
        { ...envOverride, ASSISTANT: binding.fetcher },
      )
      // 绑定对象没有被调用，全局 fetch 也没发任何请求。
      expect(binding.calls).toHaveLength(0)
      expect(fake.calls).toBe(0)
    }
    expect(await logsFor(userId)).toEqual([])
  })

  it('ClawBot 和 Server酱 不走 ASSISTANT 绑定', async () => {
    const clawUser = 'u-binding-clawbot'
    await seedClawbot(clawUser)
    await setNotify(clawUser)
    const fake = new FakePush()
    const clawBinding = makeAssistantBinding(() => {
      throw new Error('ClawBot 不该走 ASSISTANT 绑定')
    })
    await runScheduled(
      Date.parse('2026-12-14T23:30:00Z'),
      fake,
      {
        ASSISTANT: clawBinding.fetcher,
        ASSISTANT_SEND_URL: ASSISTANT_URL,
        ASSISTANT_SEND_KEY: ASSISTANT_KEY,
      },
    )
    expect(clawBinding.calls).toHaveLength(0)
    expect(fake.sends).toContainEqual({
      kind: 'clawbot',
      userId: clawUser,
      text: '【小日子】今天没有安排',
    })

    const serverUser = 'u-binding-serverchan'
    await insertUser(serverUser, 'u_binding_serverchan', 'admin')
    await seedServerchan(serverUser)
    await setNotify(serverUser)
    const fallbackFake = new FakePush()
    fallbackFake.registerServerchan(serverUser)
    const serverBinding = makeAssistantBinding(
      () =>
        new Response('<html><body>1042</body></html>', {
          status: 404,
          headers: { 'content-type': 'text/html' },
        }),
    )
    await runScheduled(
      Date.parse('2026-12-14T23:30:00Z'),
      fallbackFake,
      {
        ASSISTANT: serverBinding.fetcher,
        ASSISTANT_SEND_URL: ASSISTANT_URL,
        ASSISTANT_SEND_KEY: ASSISTANT_KEY,
      },
    )
    expect(serverBinding.calls).toHaveLength(1)
    expect(serverBinding.calls[0]?.url).toBe(ASSISTANT_URL)
    expect(fallbackFake.sends).toHaveLength(1)
    const send = fallbackFake.sends[0]
    expect(send?.kind).toBe('serverchan')
    if (send?.kind === 'serverchan') {
      // Server酱 正文按 Markdown 转义，短横线在原文里是 \-
      expect(send.desp).toBe(
        '【小日子】今天没有安排\n\n没连上微信助理，看一下 xiaorizi\\-cron 的绑定。',
      )
    }
    expect(output).toContain(
      'assistant send failed category=unreachable status=404',
    )
    expect(output.join('\n')).not.toContain('<html>')
  })
})

async function setSentLogSafe(userId: string, key: string): Promise<void> {
  await seedSentLog({ userId, key })
}

describe('重复日程的单次改动与 5 分钟提醒', () => {
  it('单次改了时间：提醒跟着新时间走，key 还是原来那天', async () => {
    const userId = 'u-override-time'
    await seedClawbot(userId)
    await setNotify(
      userId,
      makeNotify({ summary: { enabled: false }, deadline: { enabled: false } }),
    )
    const eventId = await seedEvent({
      id: 'ev-repeat-time',
      userId,
      title: '重复日程',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=TU' }),
    })
    await seedOverride({
      eventId,
      userId,
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: {
        startTime: '15:00',
        endTime: '16:00',
      },
    })
    const oldTime = new FakePush()
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), oldTime)
    expect(oldTime.sends).toEqual([])
    const newTime = new FakePush()
    await runScheduled(Date.parse('2026-12-15T06:45:00Z'), newTime)
    expect(newTime.texts()).toEqual([
      '【小日子】⏰ 15 分钟后：重复日程',
    ])
    const logs = await logsFor(userId)
    expect(logs.map((row) => row.dedupe_key)).toEqual([
      'event:ev-repeat-time:2026-12-15@2026-12-15T15:00-15',
    ])
  })

  it('单次改到别的日子、删了这一次、勾掉这一次都不发', async () => {
    const movedUser = 'u-override-move'
    await seedClawbot(movedUser)
    await setNotify(
      movedUser,
      makeNotify({ summary: { enabled: false }, deadline: { enabled: false } }),
    )
    const movedId = await seedEvent({
      id: 'ev-moved',
      userId: movedUser,
      title: '挪走',
      date: '2026-12-15',
      startTime: '10:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=TU' }),
    })
    await seedOverride({
      eventId: movedId,
      userId: movedUser,
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: { date: '2026-12-23' },
    })
    const originalDay = new FakePush()
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), originalDay)
    expect(originalDay.sends).toEqual([])
    const movedDay = new FakePush()
    await runScheduled(Date.parse('2026-12-23T01:45:00Z'), movedDay)
    expect(movedDay.texts()).toEqual(['【小日子】⏰ 15 分钟后：挪走'])
    const movedLogs = await logsFor(movedUser)
    expect(movedLogs.map((row) => row.dedupe_key)).toEqual([
      'event:ev-moved:2026-12-15@2026-12-23T10:00-15',
    ])

    const cancelUser = 'u-override-cancel'
    await seedClawbot(cancelUser)
    await setNotify(
      cancelUser,
      makeNotify({ summary: { enabled: false }, deadline: { enabled: false } }),
    )
    const cancelId = await seedEvent({
      id: 'ev-cancel',
      userId: cancelUser,
      title: '删一次',
      date: '2026-12-15',
      startTime: '10:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: cancelId,
      userId: cancelUser,
      occurrenceDate: '2026-12-15',
      action: 'cancel',
      patch: {},
    })
    const cancelFake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), cancelFake)
    expect(cancelFake.sends).toEqual([])

    const doneUser = 'u-override-done'
    await seedClawbot(doneUser)
    await setNotify(
      doneUser,
      makeNotify({ summary: { enabled: false }, deadline: { enabled: false } }),
    )
    const doneId = await seedEvent({
      id: 'ev-done',
      userId: doneUser,
      title: '勾掉',
      date: '2026-12-15',
      startTime: '10:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: doneId,
      userId: doneUser,
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: {},
      completedAt: '2026-12-15T00:00:00Z',
    })
    const doneFake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), doneFake)
    expect(doneFake.sends).toEqual([])
  })

  it('5 分钟后的日程设了提醒能收到', async () => {
    const userId = 'u-five-min'
    await seedClawbot(userId)
    await setNotify(userId)
    await seedSentLog({ userId, key: 'summary:2026-12-15' })
    await seedEvent({
      userId,
      title: '开会',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '10:30',
      remindMinutes: 5,
    })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T01:55:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 5 分钟后：开会'])
  })
})

describe('并发、失败重试与同分钟多人', () => {
  it('两个定时同时跑，同一条只发一遍', async () => {
    const userId = 'u-race'
    await seedClawbot(userId)
    await setNotify(userId)
    const fake = new FakePush()
    await execSql(
      `UPDATE push_channels SET created_at = ?, last_spoke_at = ?
        WHERE provider = 'clawbot'`,
      [
        new Date(Date.parse('2026-12-14T22:30:00Z')).toISOString(),
        new Date(Date.parse('2026-12-14T23:29:30Z')).toISOString(),
      ],
    )
    vi.stubGlobal('fetch', fake.fetch)
    const envValue = testEnv()
    const ctl = controller(Date.parse('2026-12-14T23:30:00Z'))
    await Promise.all([
      cron.scheduled(ctl, envValue, {} as ExecutionContext),
      cron.scheduled(ctl, envValue, {} as ExecutionContext),
    ])
    expect(fake.sends).toHaveLength(1)
    expect(await logsFor(userId)).toHaveLength(1)
  })

  it('发到一半失败，下一分钟重试；Server酱 429 隔 3 分钟再试', async () => {
    const userId = 'u-retry'
    await seedClawbot(userId)
    await setNotify(userId)
    const failing = new FakePush()
    failing.failClawbotUsers.add(userId)
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), failing)
    expect(failing.sends).toEqual([])
    const failedLogs = await logsFor(userId)
    expect(failedLogs).toHaveLength(1)
    expect(failedLogs[0].status).toBe('failed')
    const retry = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:31:00Z'), retry)
    expect(retry.texts()).toEqual(['【小日子】今天没有安排'])
    const sentLogs = await logsFor(userId)
    expect(sentLogs).toHaveLength(1)
    expect(sentLogs[0].status).toBe('sent')

    const scUser = 'u-retry-sc'
    await insertUser(scUser, 'u_retry_sc')
    await seedServerchan(scUser)
    await setNotify(scUser)
    const scFake = new FakePush()
    scFake.registerServerchan(scUser)
    scFake.serverchanStatus = 429
    scFake.serverchanBody = { code: 429, message: 'too many' }
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), scFake)
    expect(scFake.sends).toEqual([])
    scFake.serverchanStatus = 200
    scFake.serverchanBody = { code: 0 }
    await runScheduled(Date.parse('2026-12-14T23:31:00Z'), scFake)
    expect(scFake.sends).toEqual([])
    await runScheduled(Date.parse('2026-12-14T23:33:00Z'), scFake)
    expect(scFake.sends).toHaveLength(1)
    expect(scFake.texts()).toEqual(['【小日子】今天没有安排'])
  })

  it('重试时又多了一条到点的，合在一起发，不漏也不重', async () => {
    const userId = 'u-retry-merge'
    await seedClawbot(userId)
    await setNotify(userId)
    await seedEvent({
      userId,
      title: '新到点',
      date: '2026-12-15',
      startTime: '07:46',
      endTime: '08:00',
      remindMinutes: 15,
    })
    const failing = new FakePush()
    failing.failClawbotUsers.add(userId)
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), failing)
    expect(failing.sends).toEqual([])
    const retry = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:31:00Z'), retry)
    expect(retry.texts()).toEqual([
      '【小日子】今天：1 个日程\n⏰ 15 分钟后：新到点',
    ])
    const logs = await logsFor(userId)
    expect(logs).toHaveLength(1)
    expect(logs[0].status).toBe('sent')
    expect(logs[0].dedupe_key).toBe('summary:2026-12-15')
    expect(JSON.parse(logs[0].items).keys).toHaveLength(2)
  })

  it('12 个人同一分钟 07:30，10 分钟内都收到且各一条', async () => {
    const userIds = Array.from(
      { length: 12 },
      (_, index) => `u-batch-${String(index).padStart(2, '0')}`,
    )
    for (const userId of userIds) {
      await seedClawbot(userId)
      await setNotify(userId)
    }
    const allSends: string[] = []
    const perMinute: number[] = []
    const base = Date.parse('2026-12-14T23:30:00Z')
    for (let minute = 0; minute < 10; minute += 1) {
      const fake = new FakePush()
      await runScheduled(base + minute * 60_000, fake)
      let countThisMinute = 0
      for (const send of fake.sends) {
        if (send.kind === 'clawbot') {
          allSends.push(send.userId)
          countThisMinute += 1
        }
      }
      perMinute.push(countThisMinute)
    }
    expect(perMinute[0]).toBe(2)
    expect(Math.max(...perMinute)).toBeLessThanOrEqual(2)
    expect(allSends).toHaveLength(12)
    expect(new Set(allSends).size).toBe(12)
    expect([...allSends].sort()).toEqual([...userIds].sort())
    const logs = await queryAll<{ user_id: string; count: number }>(
      `SELECT user_id, COUNT(*) AS count FROM push_log
        WHERE dedupe_key LIKE 'summary:2026-12-15%' AND status = 'sent'
        GROUP BY user_id`,
    )
    expect(logs).toHaveLength(12)
    expect(logs.every((row) => row.count === 1)).toBe(true)
  })
})

describe('拦词、日志与省算力约束', () => {
  it('标题带拦词只把那一条的标题换成「打开小日子看」，别的条照发，汇总不受影响', async () => {
    const userId = 'u-banned-title'
    await seedClawbot(userId)
    await setNotify(userId)
    await seedEvent({
      id: 'a-banned',
      userId,
      title: '月经提醒',
      date: '2026-12-15',
      startTime: '07:45',
      endTime: '08:00',
      remindMinutes: 15,
    })
    await seedEvent({
      id: 'b-ok',
      userId,
      title: '正常日程',
      date: '2026-12-15',
      startTime: '07:45',
      endTime: '08:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】今天：2 个日程\n⏰ 15 分钟后：打开小日子看\n⏰ 15 分钟后：正常日程',
    ])

    const deadlineUser = 'u-banned-deadline'
    await seedClawbot(deadlineUser)
    await setNotify(
      deadlineUser,
      makeNotify({ summary: { enabled: false } }),
    )
    await seedEvent({
      userId: deadlineUser,
      kind: 'deadline',
      title: '姨妈作业',
      date: '2026-12-16',
      startTime: null,
      endTime: null,
    })
    const deadlineFake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T12:00:00Z'), deadlineFake)
    expect(deadlineFake.texts()).toEqual([
      '【小日子】📌 明天截止：打开小日子看',
    ])
  })

  it('日志只有人数和条数，不写用户、标题、内容或密钥', async () => {
    const userId = 'secret-user-log'
    const title = '秘密标题内容'
    await seedClawbot(userId)
    await setNotify(userId)
    await seedEvent({
      userId,
      title,
      date: '2026-12-15',
      startTime: '07:45',
      endTime: '08:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    const all = output.join('\n')
    for (const forbidden of [
      userId,
      title,
      '【小日子】',
      'FAKETOKEN',
      'FAKECONTEXT',
      SENDKEY_BASE,
    ]) {
      expect(all).not.toContain(forbidden)
    }
    const remindLine = output.find((line) => line.startsWith('cron remind '))
    expect(remindLine).toMatch(/^cron remind users=\d+ due=\d+ sent=\d+ failed=\d+ skipped=\d+$/)
  })

  it('没人到点时最多 3 条查询，也不加载农历库', async () => {
    const userId = 'u-cheap-quiet'
    await seedClawbot(userId)
    await setNotify(
      userId,
      makeNotify({ summary: { time: '07:30' } }),
    )
    await seedSentLog({
      userId,
      key: 'summary:2026-12-14',
    })
    await seedEvent({
      userId,
      title: '后面的事',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
    })
    await execSql(
      `UPDATE push_channels SET created_at = ?, last_spoke_at = ?
        WHERE provider = 'clawbot'`,
      [
        new Date(Date.parse('2026-12-14T21:00:00Z')).toISOString(),
        new Date(Date.parse('2026-12-14T21:59:30Z')).toISOString(),
      ],
    )
    const counter: DbOperationCounter = {
      prepare: 0,
      bind: 0,
      exec: 0,
      batch: 0,
    }
    const countingDb = createCountingDb(counter)
    const fake = new FakePush()
    let lunarLoads = 0
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv({ DB: countingDb })),
      fetch: fake.fetch,
      now: () => Date.parse('2026-12-14T22:00:00Z'),
      loadLunar: async () => {
        lunarLoads += 1
      },
    } as Parameters<typeof runReminderJob>[0])
    expect(fake.sends).toEqual([])
    expect(lunarLoads).toBe(0)
    expect(counter.prepare).toBeLessThanOrEqual(3)
  })

  it('有农历重复也不加载农历库、按不重复算', async () => {
    const silentUser = 'u-lunar-no'
    await insertUser(silentUser, 'u_lunar_no')
    await seedServerchan(silentUser)
    await setNotify(
      silentUser,
      makeNotify({ summary: { enabled: false }, deadline: { enabled: false } }),
    )
    await seedEvent({
      userId: silentUser,
      title: '普通提醒',
      date: '2026-12-15',
      startTime: '10:00',
      remindMinutes: 15,
    })
    let silentLoads = 0
    const silentFake = new FakePush()
    silentFake.registerServerchan(silentUser)
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: silentFake.fetch,
      now: () => Date.parse('2026-12-15T01:45:00Z'),
      loadLunar: async () => {
        silentLoads += 1
      },
    } as Parameters<typeof runReminderJob>[0])
    expect(silentFake.sends).toHaveLength(1)
    expect(silentLoads).toBe(0)

    await prepareDatabase()
    const lunarUser = 'u-lunar-yes'
    await insertUser(lunarUser, 'u_lunar_yes')
    await seedServerchan(lunarUser)
    await setNotify(
      lunarUser,
      makeNotify({ summary: { enabled: false }, deadline: { enabled: false } }),
    )
    await seedEvent({
      userId: lunarUser,
      title: '农历生日',
      date: '2026-12-15',
      startTime: '10:00',
      remindMinutes: 15,
      ruleType: 'lunar_monthly',
      ruleParams: JSON.stringify({ lunarDay: 7 }),
    })
    let lunarLoads = 0
    const lunarFake = new FakePush()
    lunarFake.registerServerchan(lunarUser)
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: lunarFake.fetch,
      now: () => Date.parse('2026-12-15T01:45:00Z'),
      loadLunar: async () => {
        lunarLoads += 1
      },
    } as Parameters<typeof runReminderJob>[0])
    expect(lunarLoads).toBe(0)
    expect(lunarFake.sends).toHaveLength(1)
    expect(lunarFake.texts()).toEqual([
      '【小日子】⏰ 15 分钟后：农历生日',
    ])
  })

  it('一个人出错不影响别人', async () => {
    const badUser = 'a-bad-user'
    const goodUser = 'b-good-user'
    for (const userId of [badUser, goodUser]) {
      await insertUser(userId, userId.replace(/-/g, '_'))
      await seedServerchan(userId)
      await setNotify(
        userId,
        makeNotify({
          summary: { enabled: false },
          deadline: { enabled: false },
        }),
      )
      await seedEvent({
        userId,
        title: '同一分钟',
        date: '2026-12-15',
        startTime: '10:00',
        remindMinutes: 15,
      })
    }
    const fake = new FakePush()
    fake.registerServerchan(badUser)
    fake.registerServerchan(goodUser)
    const rawDb = Reflect.get(env, 'DB') as Env['DB']
    const wrapped = new Proxy(rawDb as unknown as object, {
      get(target, prop) {
        const value = Reflect.get(target, prop)
        if (typeof value !== 'function') return value
        if (prop === 'prepare') {
          return (sql: string) => {
            const statement = (
              value as (
                query: string,
              ) => ReturnType<Env['DB']['prepare']>
            ).call(target, sql)
            if (!sql.includes('FROM push_channels p')) return statement
            return new Proxy(statement, {
              get(stmtTarget, stmtProp) {
                const stmtValue = Reflect.get(stmtTarget, stmtProp)
                if (typeof stmtValue !== 'function') return stmtValue
                if (stmtProp === 'bind') {
                  return (...params: unknown[]) => {
                    if (params[0] === badUser) {
                      throw new Error('模拟一个人出错')
                    }
                    return (
                      stmtValue as (...args: unknown[]) => unknown
                    ).apply(stmtTarget, params)
                  }
                }
                return (...args: unknown[]) =>
                  (
                    stmtValue as (...a: unknown[]) => unknown
                  ).apply(stmtTarget, args)
              },
            })
          }
        }
        return (...args: unknown[]) =>
          (value as (...a: unknown[]) => unknown).apply(target, args)
      },
    }) as unknown as Env['DB']
    const result = await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv({ DB: wrapped })),
      fetch: fake.fetch,
      now: () => Date.parse('2026-12-15T01:45:00Z'),
    })
    expect(result.failed).toBe(1)
    expect(result.sent).toBe(1)
    expect(fake.sends).toHaveLength(1)
    const send = fake.sends[0]
    expect(send.kind).toBe('serverchan')
    if (send.kind === 'serverchan') {
      expect(send.userId).toBe(goodUser)
    }
  })

  it('请求额度全部共享：用完就不再发外部请求', async () => {
    const budget = new RequestBudget(2)
    let calls = 0
    const fetchImpl: FetchLike = async () => {
      calls += 1
      return new Response(JSON.stringify({ code: 0 }), { status: 200 })
    }
    const wrapped = budget.wrap(fetchImpl)
    await wrapped('https://a.test')
    await wrapped('https://b.test')
    const third = await wrapped('https://c.test')
    expect(calls).toBe(2)
    expect(third.status).toBe(503)
    expect(budget.remaining).toBe(0)
  })
})

describe('返工 1：人多不漏发、先后与上限', () => {
  it('9 个早已发过的人不挤掉第 10 个人 14:45 的提醒', async () => {
    const oldUsers = Array.from(
      { length: 9 },
      (_, index) => `u-old-${String(index).padStart(2, '0')}`,
    )
    const tenthUser = 'u-new-10'
    const allUsers = [...oldUsers, tenthUser]
    for (let index = 0; index < allUsers.length; index += 1) {
      const userId = allUsers[index]
      await insertUser(userId, userId.replace(/-/g, '_'))
      await seedServerchan(userId)
      await setNotify(
        userId,
        makeNotify({ tz: 'Asia/Shanghai' }),
      )
      await seedSentLog({
        userId,
        key: 'summary:2026-12-15',
        kind: 'summary',
      })
      if (userId !== tenthUser) {
        const eventId = `ev-old-${String(index).padStart(2, '0')}`
        await seedEvent({
          id: eventId,
          userId,
          title: `早就发过${index}`,
          date: '2026-12-15',
          startTime: '09:00',
          endTime: '10:00',
          remindMinutes: 15,
        })
        await seedSentLog({
          userId,
          key: `event:${eventId}:2026-12-15`,
          kind: 'event',
          createdAt: '2026-12-15T00:45:00.000Z',
        })
      }
    }
    await seedEvent({
      id: 'ev-tenth',
      userId: tenthUser,
      title: '第10个人',
      date: '2026-12-15',
      startTime: '15:00',
      endTime: '16:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    for (const userId of allUsers) fake.registerServerchan(userId)
    const selected: number[] = []
    const base = Date.parse('2026-12-15T06:40:00Z')
    for (let minute = 0; minute < 12; minute += 1) {
      const now = base + minute * 60_000
      const stats = await runReminderJob({
        key: testKey(),
        getDb: () => createDb(testEnv()),
        fetch: fake.fetch,
        now: () => now,
      })
      selected.push(stats.selected)
    }
    expect(selected.slice(0, 5)).toEqual([0, 0, 0, 0, 0])
    expect(selected[5]).toBe(1)
    expect(fake.sends).toHaveLength(1)
    const send = fake.sends[0]
    expect(send.kind).toBe('serverchan')
    if (send.kind === 'serverchan') {
      expect(send.userId).toBe(tenthUser)
      expect(send.desp).toContain('第10个人')
    }
  })

  it('3 个人一直发失败，第 4 个人同一段时间到点的能收到', async () => {
    const failedUsers = ['u-fail-0', 'u-fail-1', 'u-fail-2']
    const goodUser = 'u-good-3'
    const allUsers = [...failedUsers, goodUser]
    const fake = new FakePush()
    for (const userId of failedUsers) fake.failClawbotUsers.add(userId)
    for (const userId of allUsers) {
      await seedClawbot(userId)
      await setNotify(
        userId,
        makeNotify({
          summary: { enabled: false },
          deadline: { enabled: false },
        }),
      )
      await seedEvent({
        userId,
        title: '同一段时间',
        date: '2026-12-15',
        startTime: '10:00',
        endTime: '11:00',
        remindMinutes: 15,
      })
    }
    const base = Date.parse('2026-12-15T01:45:00Z')
    for (let minute = 0; minute < 10; minute += 1) {
      await runScheduled(base + minute * 60_000, fake)
    }
    expect(fake.sends).toHaveLength(1)
    const send = fake.sends[0]
    expect(send.kind).toBe('clawbot')
    if (send.kind === 'clawbot') {
      expect(send.userId).toBe(goodUser)
    }
  })

  it('第一次到点的排在上次没发成、再试的前面', async () => {
    const failedUsers = ['u-retry-0', 'u-retry-1', 'u-retry-2']
    const freshUser = 'u-fresh-3'
    const fake = new FakePush()
    for (const userId of failedUsers) fake.failClawbotUsers.add(userId)
    for (const userId of failedUsers) {
      await seedClawbot(userId)
      await setNotify(
        userId,
        makeNotify({ summary: { time: '07:30' } }),
      )
    }
    await seedClawbot(freshUser)
    await setNotify(
      freshUser,
      makeNotify({ summary: { time: '07:31' } }),
    )
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.sends).toEqual([])
    const freshFake = new FakePush()
    for (const userId of failedUsers) freshFake.failClawbotUsers.add(userId)
    await runScheduled(Date.parse('2026-12-14T23:31:00Z'), freshFake)
    const freshSends = freshFake.sends.filter(
      (send) => send.kind === 'clawbot' && send.userId === freshUser,
    )
    expect(freshSends).toHaveLength(1)
  })

  it('每周一次的日程，不是那天的同一钟点，不会挤掉别人', async () => {
    const wrongUsers = Array.from(
      { length: 12 },
      (_, index) => `u-weekly-wrong-${String(index).padStart(2, '0')}`,
    )
    const dueUser = 'u-weekly-due'
    const allUsers = [...wrongUsers, dueUser]
    for (const userId of allUsers) {
      await insertUser(userId, userId.replace(/-/g, '_'))
      await seedServerchan(userId)
      await setNotify(
        userId,
        makeNotify({
          summary: { enabled: false },
          deadline: { enabled: false },
        }),
      )
    }
    for (const userId of wrongUsers) {
      await seedEvent({
        userId,
        title: '每周一',
        date: '2026-12-14',
        startTime: '10:00',
        endTime: '11:00',
        remindMinutes: 15,
        ruleType: 'rrule',
        ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=MO' }),
      })
    }
    await seedEvent({
      userId: dueUser,
      title: '今天到点',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    for (const userId of allUsers) fake.registerServerchan(userId)
    const stats = await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: fake.fetch,
      now: () => Date.parse('2026-12-15T01:45:00Z'),
    })
    expect(stats.selected).toBe(1)
    expect(fake.sends).toHaveLength(1)
    expect(fake.sends[0].kind).toBe('serverchan')
    if (fake.sends[0].kind === 'serverchan') {
      expect(fake.sends[0].userId).toBe(dueUser)
    }
  })

  it('请求只剩 3 个时不占位、不记失败，下一分钟发出去', async () => {
    const userId = 'u-budget-3'
    await insertUser(userId, 'u_budget_3')
    await seedServerchan(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    await seedEvent({
      userId,
      title: '额度不够',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    fake.registerServerchan(userId)
    const first = await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: fake.fetch,
      now: () => Date.parse('2026-12-15T01:45:00Z'),
      budget: new RequestBudget(3),
    })
    expect(first.selected).toBe(0)
    expect(first.failed).toBe(0)
    expect(fake.sends).toEqual([])
    expect(await logsFor(userId)).toEqual([])
    const second = await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: fake.fetch,
      now: () => Date.parse('2026-12-15T01:46:00Z'),
    })
    expect(second.selected).toBe(1)
    expect(second.sent).toBe(1)
    expect(fake.sends).toHaveLength(1)
  })

  it('晚了超过 10 分钟的只记一次 skipped，不占名额', async () => {
    const userId = 'u-late-item'
    await insertUser(userId, 'u_late_item')
    await seedServerchan(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    const eventId = 'ev-late-item'
    await seedEvent({
      id: eventId,
      userId,
      title: '早就过了',
      date: '2026-12-15',
      startTime: '09:00',
      endTime: '10:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    fake.registerServerchan(userId)
    const first = await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: fake.fetch,
      now: () => Date.parse('2026-12-15T01:00:00Z'),
    })
    expect(first.selected).toBe(0)
    expect(first.skipped).toBe(1)
    expect(fake.sends).toEqual([])
    const logs = await queryAll<{ status: string; dedupe_key: string }>(
      `SELECT status, dedupe_key FROM push_log WHERE user_id = ?`,
      [userId],
    )
    expect(logs).toEqual([
      {
        status: 'skipped',
        dedupe_key: `event:${eventId}:2026-12-15@2026-12-15T09:00-15`,
      },
    ])
    const second = await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: fake.fetch,
      now: () => Date.parse('2026-12-15T01:01:00Z'),
    })
    expect(second.selected).toBe(0)
    expect(second.skipped).toBe(0)
    expect(fake.sends).toEqual([])
  })
})

describe('返工 2：检查出来的 4 处', () => {
  it('几条合着发失败，其中一条超时后只记这一条 skipped，没超时的照常重试发出', async () => {
    const userId = 'u-partial-skip'
    await insertUser(userId, 'u_partial_skip')
    await seedServerchan(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    await seedEvent({
      id: 'ev-partial-a',
      userId,
      title: '先到点',
      date: '2026-12-15',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
    })
    await seedEvent({
      id: 'ev-partial-b',
      userId,
      title: '后到点',
      date: '2026-12-15',
      startTime: '09:23',
      endTime: '10:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    fake.registerServerchan(userId)
    fake.serverchanStatus = 500
    fake.serverchanBody = { code: 500, message: 'factory error' }
    await runScheduled(Date.parse('2026-12-15T01:08:00Z'), fake)
    const failed = await logsFor(userId)
    expect(failed).toHaveLength(1)
    expect(failed[0].status).toBe('failed')
    expect(failed[0].dedupe_key).toBe('event:ev-partial-a:2026-12-15@2026-12-15T09:15-15')
    expect(JSON.parse(failed[0].items).keys).toEqual([
      'event:ev-partial-a:2026-12-15@2026-12-15T09:15-15',
      'event:ev-partial-b:2026-12-15@2026-12-15T09:23-15',
    ])

    fake.serverchanStatus = 200
    fake.serverchanBody = { code: 0, message: 'ok' }
    await runScheduled(Date.parse('2026-12-15T01:11:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 15 分钟后：后到点'])
    const rows = await queryAll<{
      status: string
      dedupe_key: string
      items: string
    }>(
      `SELECT status, dedupe_key, items FROM push_log
        WHERE user_id = ? ORDER BY dedupe_key`,
      [userId],
    )
    expect(
      rows.map((row) => ({
        status: row.status,
        dedupe_key: row.dedupe_key,
      })),
    ).toEqual([
      {
        status: 'skipped',
        dedupe_key: 'event:ev-partial-a:2026-12-15@2026-12-15T09:15-15',
      },
      {
        status: 'sent',
        dedupe_key: 'event:ev-partial-b:2026-12-15@2026-12-15T09:23-15',
      },
    ])
  })

  it('单次改动把日程改成截止：按改动后的类别、日期和截止设置发', async () => {
    const userId = 'u-override-to-deadline'
    await insertUser(userId, 'u_override_to_deadline')
    await seedServerchan(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: true, daysBefore: 2, time: '18:00' },
      }),
    )
    await seedEvent({
      id: 'ev-kind-to-deadline',
      userId,
      title: '改类别',
      date: '2026-12-10',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-kind-to-deadline',
      userId,
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: { kind: 'deadline', date: '2026-12-17' },
    })
    const fake = new FakePush()
    fake.registerServerchan(userId)
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.sends).toEqual([])
    await runScheduled(Date.parse('2026-12-15T10:00:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】📌 2 天后截止：改类别',
    ])
  })

  it('合着发失败后两条都超时：整行记 skipped，一条也不补发', async () => {
    const userId = 'u-both-timeout'
    await insertUser(userId, 'u_both_timeout')
    await seedServerchan(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    await seedEvent({
      id: 'ev-both-a',
      userId,
      title: '先到点',
      date: '2026-12-15',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
    })
    await seedEvent({
      id: 'ev-both-b',
      userId,
      title: '后到点',
      date: '2026-12-15',
      startTime: '09:23',
      endTime: '10:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    fake.registerServerchan(userId)
    fake.serverchanStatus = 500
    fake.serverchanBody = { code: 500, message: 'factory error' }
    await runScheduled(Date.parse('2026-12-15T01:08:00Z'), fake)
    fake.serverchanStatus = 200
    fake.serverchanBody = { code: 0, message: 'ok' }
    await runScheduled(Date.parse('2026-12-15T01:19:00Z'), fake)
    expect(fake.sends).toEqual([])
    const rows = await queryAll<{
      status: string
      dedupe_key: string
      items: string
    }>(
      `SELECT status, dedupe_key, items FROM push_log WHERE user_id = ?`,
      [userId],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.status).toBe('skipped')
    expect(rows[0]?.dedupe_key).toBe('event:ev-both-a:2026-12-15@2026-12-15T09:15-15')
    expect(JSON.parse(rows[0]?.items ?? '{}').keys).toEqual([
      'event:ev-both-a:2026-12-15@2026-12-15T09:15-15',
      'event:ev-both-b:2026-12-15@2026-12-15T09:23-15',
    ])
  })

  it('单次改动把截止改成日程：按改动后的时间、提前量发单独提醒', async () => {
    const userId = 'u-override-to-event'
    await insertUser(userId, 'u_override_to_event')
    await seedServerchan(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: true, time: '20:00' },
      }),
    )
    await seedEvent({
      id: 'ev-kind-to-event',
      userId,
      kind: 'deadline',
      title: '改成日程',
      date: '2026-12-10',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-kind-to-event',
      userId,
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: {
        kind: 'event',
        date: '2026-12-15',
        startTime: '10:00',
        endTime: '11:00',
        remindMinutes: 15,
      },
    })
    const fake = new FakePush()
    fake.registerServerchan(userId)
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】⏰ 15 分钟后：改成日程',
    ])
  })

  it('单次改动改提前量、全天都按改后的算，不改的时间不发', async () => {
    const remindUser = 'u-override-remind'
    await insertUser(remindUser, 'u_override_remind')
    await seedServerchan(remindUser)
    await setNotify(
      remindUser,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    await seedEvent({
      id: 'ev-remind-patch',
      userId: remindUser,
      title: '改提前量',
      date: '2026-12-10',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-remind-patch',
      userId: remindUser,
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: { remindMinutes: 60 },
    })
    const remindFake = new FakePush()
    remindFake.registerServerchan(remindUser)
    await runScheduled(Date.parse('2026-12-15T01:00:00Z'), remindFake)
    expect(remindFake.texts()).toEqual([
      '【小日子】⏰ 1 小时后：改提前量',
    ])
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), remindFake)
    expect(remindFake.texts()).toHaveLength(1)

    await prepareDatabase()
    const allDayUser = 'u-override-allday'
    await insertUser(allDayUser, 'u_override_allday')
    await seedServerchan(allDayUser)
    await setNotify(
      allDayUser,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    await seedEvent({
      id: 'ev-allday-patch',
      userId: allDayUser,
      title: '改成全天',
      date: '2026-12-10',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-allday-patch',
      userId: allDayUser,
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: { allDay: true, remindMinutes: 480 },
    })
    const allDayFake = new FakePush()
    allDayFake.registerServerchan(allDayUser)
    // 全天提前 480 分钟 = 前一天 16:00。
    await runScheduled(Date.parse('2026-12-14T08:00:00Z'), allDayFake)
    expect(allDayFake.texts()).toEqual([
      '【小日子】⏰ 明天：改成全天',
    ])
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), allDayFake)
    expect(allDayFake.texts()).toHaveLength(1)
  })

  it('记 skipped 放到这一分钟该发的都发完之后，出错只写数，不影响发消息和收消息', async () => {
    const normalUser = 'u-skip-normal'
    const lateUser = 'u-skip-late'
    const pollUser = 'u-skip-poll'
    for (const userId of [normalUser, lateUser]) {
      await insertUser(userId, userId.replace(/-/g, '_'))
      await seedServerchan(userId)
      await setNotify(
        userId,
        makeNotify({
          summary: { enabled: false },
          deadline: { enabled: false },
        }),
      )
    }
    await seedEvent({
      id: 'ev-skip-normal',
      userId: normalUser,
      title: '到点要发',
      date: '2026-12-15',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
    })
    await seedEvent({
      id: 'ev-skip-late',
      userId: lateUser,
      title: '早过了',
      date: '2026-12-15',
      startTime: '09:00',
      endTime: '10:00',
      remindMinutes: 15,
    })
    await seedClawbot(pollUser)
    await setNotify(
      pollUser,
      makeNotify({
        master: false,
      }),
    )
    const fake = new FakePush()
    fake.registerServerchan(normalUser)
    fake.registerServerchan(lateUser)
    const order: string[] = []
    const fetchImpl: FetchLike = async (input, init) => {
      order.push('fetch')
      return fake.fetch(input, init)
    }
    const inspectDb = createInspectDb({
      failSkipped: true,
      onSkippedBatch: () => {
        order.push('skipped-batch')
      },
    })
    await execSql(
      `UPDATE push_channels
          SET created_at = ?, last_spoke_at = ?
        WHERE provider = 'clawbot'`,
      [
        new Date(Date.parse('2026-12-15T00:00:00Z')).toISOString(),
        new Date(Date.parse('2026-12-15T00:59:30Z')).toISOString(),
      ],
    )
    vi.stubGlobal('fetch', fetchImpl)
    const result = await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv({ DB: inspectDb })),
      fetch: fetchImpl,
      now: () => Date.parse('2026-12-15T01:00:00Z'),
    })
    expect(result.sent).toBe(1)
    expect(fake.texts()).toEqual(['【小日子】⏰ 15 分钟后：到点要发'])
    expect(order.indexOf('fetch')).toBeLessThan(
      order.indexOf('skipped-batch'),
    )
    expect(fake.getUpdatesCalls).toBe(0)
    const allOutput = output.join('\n')
    expect(allOutput).not.toContain('模拟写 skipped 失败')
    expect(allOutput).not.toContain(normalUser)
    expect(allOutput).not.toContain(lateUser)
    expect(
      output.some((line) => /^cron skipped error count=\d+$/.test(line)),
    ).toBe(true)

    // 走定时入口时，记 skipped 出错也不能拦住后面的收消息。
    await prepareDatabase()
    for (const userId of [normalUser, lateUser]) {
      await insertUser(userId, userId.replace(/-/g, '_'))
      await seedServerchan(userId)
      await setNotify(
        userId,
        makeNotify({
          summary: { enabled: false },
          deadline: { enabled: false },
        }),
      )
    }
    await seedEvent({
      id: 'ev-skip-normal',
      userId: normalUser,
      title: '到点要发',
      date: '2026-12-15',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
    })
    await seedEvent({
      id: 'ev-skip-late',
      userId: lateUser,
      title: '早过了',
      date: '2026-12-15',
      startTime: '09:00',
      endTime: '10:00',
      remindMinutes: 15,
    })
    await seedClawbot(pollUser)
    await execSql(
      `UPDATE push_channels SET state = 'paused' WHERE user_id = ? AND provider = 'clawbot'`,
      [pollUser],
    )
    await setNotify(pollUser, makeNotify({ master: false }))
    const cronFake = new FakePush()
    cronFake.registerServerchan(normalUser)
    cronFake.registerServerchan(lateUser)
    await runScheduled(
      Date.parse('2026-12-15T01:00:00Z'),
      cronFake,
      { DB: inspectDb },
    )
    expect(cronFake.texts()).toEqual(['【小日子】⏰ 15 分钟后：到点要发'])
    expect(cronFake.getUpdatesCalls).toBeGreaterThan(0)
  })

  it('一次最多记 50 条 skipped，剩下的下一分钟记，每次 batch 不超过 50 条', async () => {
    const lateUser = 'u-skip-many'
    const normalUser = 'u-skip-many-normal'
    for (const userId of [lateUser, normalUser]) {
      await insertUser(userId, userId.replace(/-/g, '_'))
      await seedServerchan(userId)
      await setNotify(
        userId,
        makeNotify({
          summary: { enabled: false },
          deadline: { enabled: false },
        }),
      )
    }
    for (let i = 0; i < 70; i += 1) {
      await seedEvent({
        id: `ev-many-${String(i).padStart(3, '0')}`,
        userId: lateUser,
        title: `晚了的${i}`,
        date: '2026-12-15',
        startTime: '09:00',
        endTime: '10:00',
        remindMinutes: 15,
      })
    }
    await seedEvent({
      id: 'ev-many-normal',
      userId: normalUser,
      title: '正常到点',
      date: '2026-12-15',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    fake.registerServerchan(lateUser)
    fake.registerServerchan(normalUser)
    let maxBatchStatements = 0
    const inspectDb = createInspectDb({
      onBatch: (count) => {
        if (count > maxBatchStatements) maxBatchStatements = count
      },
    })
    const first = await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv({ DB: inspectDb })),
      fetch: fake.fetch,
      now: () => Date.parse('2026-12-15T01:00:00Z'),
    })
    expect(first.sent).toBe(1)
    expect(first.skipped).toBe(50)
    expect(fake.texts()).toEqual(['【小日子】⏰ 15 分钟后：正常到点'])
    const countSkipped = async (): Promise<number> => {
      const rows = await queryAll<{ count: number }>(
        `SELECT COUNT(*) AS count FROM push_log
          WHERE user_id = ? AND status = 'skipped'`,
        [lateUser],
      )
      return rows[0]?.count ?? 0
    }
    expect(await countSkipped()).toBe(50)
    const second = await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv({ DB: inspectDb })),
      fetch: fake.fetch,
      now: () => Date.parse('2026-12-15T01:01:00Z'),
    })
    expect(second.sent).toBe(0)
    expect(second.skipped).toBe(20)
    expect(await countSkipped()).toBe(70)
    expect(maxBatchStatements).toBeLessThanOrEqual(50)
  })

  it('晚了 10 到 60 分钟记 skipped，超过 60 分钟不发也不记；汇总、单独提醒、截止、重复都一样', async () => {
    const makeUser = async (
      userId: string,
      notify: Notify,
    ): Promise<FakePush> => {
      await insertUser(userId, userId.replace(/-/g, '_'))
      await seedServerchan(userId)
      await setNotify(userId, notify)
      const fake = new FakePush()
      fake.registerServerchan(userId)
      return fake
    }
    const itemOnly = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
    })
    const deadlineOnly = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: true, time: '20:00', daysBefore: 1 },
    })

    // 汇总：晚 11 分钟记 skipped，晚 61 分钟不记。
    const summaryLate = await makeUser('u-late-summary-ok', makeNotify({}))
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: summaryLate.fetch,
      now: () => Date.parse('2026-12-14T23:41:00Z'),
    })
    expect(await logsFor('u-late-summary-ok')).toMatchObject([
      { status: 'skipped', dedupe_key: 'summary:2026-12-15' },
    ])
    const summaryTooLate = await makeUser(
      'u-late-summary-no',
      makeNotify({}),
    )
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: summaryTooLate.fetch,
      now: () => Date.parse('2026-12-15T00:31:00Z'),
    })
    expect(await logsFor('u-late-summary-no')).toEqual([])
    expect(summaryTooLate.sends).toEqual([])

    // 单独提醒（不重复）：晚 15 分钟记 skipped，晚 61 分钟不记。
    const itemLate = await makeUser('u-late-item-ok', itemOnly)
    await seedEvent({
      id: 'ev-late-item-ok',
      userId: 'u-late-item-ok',
      title: '了了了',
      date: '2026-12-15',
      startTime: '09:00',
      remindMinutes: 15,
    })
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: itemLate.fetch,
      now: () => Date.parse('2026-12-15T01:00:00Z'),
    })
    expect(await logsFor('u-late-item-ok')).toMatchObject([
      {
        status: 'skipped',
        dedupe_key: 'event:ev-late-item-ok:2026-12-15@2026-12-15T09:00-15',
      },
    ])
    const itemTooLate = await makeUser('u-late-item-no', itemOnly)
    await seedEvent({
      id: 'ev-late-item-no',
      userId: 'u-late-item-no',
      title: '太晚了',
      date: '2026-12-15',
      startTime: '09:00',
      remindMinutes: 15,
    })
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: itemTooLate.fetch,
      now: () => Date.parse('2026-12-15T01:46:00Z'),
    })
    expect(await logsFor('u-late-item-no')).toEqual([])
    expect(itemTooLate.sends).toEqual([])

    // 截止：晚 11 分钟记 skipped，晚 61 分钟不记。
    const deadlineLate = await makeUser(
      'u-late-deadline-ok',
      deadlineOnly,
    )
    await seedEvent({
      id: 'ev-late-deadline-ok',
      userId: 'u-late-deadline-ok',
      kind: 'deadline',
      title: '截止了',
      date: '2026-12-16',
      startTime: null,
      endTime: null,
      remindMinutes: null,
    })
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: deadlineLate.fetch,
      now: () => Date.parse('2026-12-15T12:11:00Z'),
    })
    expect(await logsFor('u-late-deadline-ok')).toMatchObject([
      {
        status: 'skipped',
        dedupe_key: 'deadline:ev-late-deadline-ok:2026-12-16',
      },
    ])
    const deadlineTooLate = await makeUser(
      'u-late-deadline-no',
      deadlineOnly,
    )
    await seedEvent({
      id: 'ev-late-deadline-no',
      userId: 'u-late-deadline-no',
      kind: 'deadline',
      title: '截止太晚',
      date: '2026-12-16',
      startTime: null,
      endTime: null,
      remindMinutes: null,
    })
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: deadlineTooLate.fetch,
      now: () => Date.parse('2026-12-15T13:01:00Z'),
    })
    expect(await logsFor('u-late-deadline-no')).toEqual([])
    expect(deadlineTooLate.sends).toEqual([])

    // 重复的日程：晚 30 分钟记 skipped，晚 61 分钟不记。
    const recurringLate = await makeUser(
      'u-late-recurring-ok',
      itemOnly,
    )
    await seedEvent({
      id: 'ev-late-recurring-ok',
      userId: 'u-late-recurring-ok',
      title: '每天',
      date: '2026-12-10',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: recurringLate.fetch,
      now: () => Date.parse('2026-12-15T01:30:00Z'),
    })
    expect(await logsFor('u-late-recurring-ok')).toMatchObject([
      {
        status: 'skipped',
        dedupe_key: 'event:ev-late-recurring-ok:2026-12-15@2026-12-15T09:15-15',
      },
    ])
    const recurringTooLate = await makeUser(
      'u-late-recurring-no',
      itemOnly,
    )
    await seedEvent({
      id: 'ev-late-recurring-no',
      userId: 'u-late-recurring-no',
      title: '每天太晚',
      date: '2026-12-10',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: recurringTooLate.fetch,
      now: () => Date.parse('2026-12-15T02:01:00Z'),
    })
    expect(await logsFor('u-late-recurring-no')).toEqual([])
    expect(recurringTooLate.sends).toEqual([])

    // 重复的截止：晚 30 分钟记 skipped，晚 61 分钟不记。
    const recurringDeadlineLate = await makeUser(
      'u-late-recurring-deadline-ok',
      deadlineOnly,
    )
    await seedEvent({
      id: 'ev-late-recurring-deadline-ok',
      userId: 'u-late-recurring-deadline-ok',
      kind: 'deadline',
      title: '每天截止',
      date: '2026-12-10',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: recurringDeadlineLate.fetch,
      now: () => Date.parse('2026-12-15T12:30:00Z'),
    })
    expect(await logsFor('u-late-recurring-deadline-ok')).toMatchObject([
      {
        status: 'skipped',
        dedupe_key: 'deadline:ev-late-recurring-deadline-ok:2026-12-16',
      },
    ])
    const recurringDeadlineTooLate = await makeUser(
      'u-late-recurring-deadline-no',
      deadlineOnly,
    )
    await seedEvent({
      id: 'ev-late-recurring-deadline-no',
      userId: 'u-late-recurring-deadline-no',
      kind: 'deadline',
      title: '每天截止太晚',
      date: '2026-12-10',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: recurringDeadlineTooLate.fetch,
      now: () => Date.parse('2026-12-15T13:01:00Z'),
    })
    expect(await logsFor('u-late-recurring-deadline-no')).toEqual([])
    expect(recurringDeadlineTooLate.sends).toEqual([])
  })

  it('已经发过、勾掉、删掉的那一次不记 skipped', async () => {
    const itemOnly = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
    })
    const makeUser = async (
      userId: string,
    ): Promise<{ fake: FakePush; db: ReturnType<typeof createDb> }> => {
      await insertUser(userId, userId.replace(/-/g, '_'))
      await seedServerchan(userId)
      await setNotify(userId, itemOnly)
      const fake = new FakePush()
      fake.registerServerchan(userId)
      return { fake, db: createDb(testEnv()) }
    }
    const sent = await makeUser('u-no-skip-sent')
    await seedEvent({
      id: 'ev-no-skip-sent',
      userId: 'u-no-skip-sent',
      title: '已发过',
      date: '2026-12-15',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
    })
    await seedSentLog({
      userId: 'u-no-skip-sent',
      key: 'event:ev-no-skip-sent:2026-12-15@2026-12-15T09:15-15',
      kind: 'event',
    })
    await makeUser('u-no-skip-done')
    await seedEvent({
      id: 'ev-no-skip-done',
      userId: 'u-no-skip-done',
      title: '已勾掉',
      date: '2026-12-15',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
      completedAt: '2026-12-15T00:00:00Z',
    })
    await makeUser('u-no-skip-r-sent')
    await seedEvent({
      id: 'ev-no-skip-r-sent',
      userId: 'u-no-skip-r-sent',
      title: '重复已发过',
      date: '2026-12-10',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedSentLog({
      userId: 'u-no-skip-r-sent',
      key: 'event:ev-no-skip-r-sent:2026-12-15@2026-12-15T09:15-15',
      kind: 'event',
    })
    await makeUser('u-no-skip-r-done')
    const doneId = await seedEvent({
      id: 'ev-no-skip-r-done',
      userId: 'u-no-skip-r-done',
      title: '重复勾掉',
      date: '2026-12-10',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: doneId,
      userId: 'u-no-skip-r-done',
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: {},
      completedAt: '2026-12-15T00:00:00Z',
    })
    await makeUser('u-no-skip-r-cancel')
    const cancelId = await seedEvent({
      id: 'ev-no-skip-r-cancel',
      userId: 'u-no-skip-r-cancel',
      title: '重复删一次',
      date: '2026-12-10',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: cancelId,
      userId: 'u-no-skip-r-cancel',
      occurrenceDate: '2026-12-15',
      action: 'cancel',
      patch: {},
    })
    await makeUser('u-no-skip-deleted')
    await seedEvent({
      id: 'ev-no-skip-deleted',
      userId: 'u-no-skip-deleted',
      title: '删除的日程',
      date: '2026-12-15',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
      deletedAt: '2026-12-15T00:00:00Z',
    })
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv()),
      fetch: sent.fake.fetch,
      now: () => Date.parse('2026-12-15T01:30:00Z'),
    })
    for (const userId of [
      'u-no-skip-sent',
      'u-no-skip-done',
      'u-no-skip-r-sent',
      'u-no-skip-r-done',
      'u-no-skip-r-cancel',
      'u-no-skip-deleted',
    ]) {
      const skipped = await queryAll<{ count: number }>(
        `SELECT COUNT(*) AS count FROM push_log
          WHERE user_id = ? AND status = 'skipped'`,
        [userId],
      )
      expect(skipped[0]?.count, userId).toBe(0)
    }
    expect(sent.fake.sends).toEqual([])
  })

  it('1500 条晚了的，正常到点的人照样按时收到，这一轮 batch 最多 50 条语句', async () => {
    const lateUser = 'u-late-1500'
    const normalUser = 'u-late-1500-normal'
    const itemOnly = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
    })
    for (const userId of [lateUser, normalUser]) {
      await insertUser(userId, userId.replace(/-/g, '_'))
      await seedServerchan(userId)
      await setNotify(userId, itemOnly)
    }
    const db = createDb(testEnv())
    const statements: Array<{ sql: string; params: unknown[] }> = []
    for (let i = 0; i < 1500; i += 1) {
      statements.push({
        sql: `INSERT INTO events (
                id, user_id, title, note, kind, category_id, date, all_day,
                start_time, end_time, tz, rule_type, rule_params,
                remind_minutes, completed_at, save_id, visibility,
                created_at, updated_at, deleted_at
              ) VALUES (?, ?, ?, '', 'event', NULL, '2026-12-15', 0,
                        '09:00', '09:30', 'Asia/Shanghai', 'none', NULL,
                        15, NULL, '', 'private', ?, ?, NULL)`,
        params: [
          `ev-1500-${String(i).padStart(4, '0')}`,
          lateUser,
          `晚了${i}`,
          '2026-12-01T00:00:00.000Z',
          '2026-12-01T00:00:00.000Z',
        ],
      })
    }
    for (let start = 0; start < statements.length; start += 50) {
      await batchRaw(db, statements.slice(start, start + 50))
    }
    await seedEvent({
      id: 'ev-1500-normal',
      userId: normalUser,
      title: '正常到点',
      date: '2026-12-15',
      startTime: '09:15',
      endTime: '10:00',
      remindMinutes: 15,
    })
    const fake = new FakePush()
    fake.registerServerchan(lateUser)
    fake.registerServerchan(normalUser)
    let maxBatchStatements = 0
    const inspectDb = createInspectDb({
      onBatch: (count) => {
        if (count > maxBatchStatements) maxBatchStatements = count
      },
    })
    const first = await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv({ DB: inspectDb })),
      fetch: fake.fetch,
      now: () => Date.parse('2026-12-15T01:00:00Z'),
    })
    expect(first.sent).toBe(1)
    expect(first.skipped).toBe(50)
    expect(fake.texts()).toEqual(['【小日子】⏰ 15 分钟后：正常到点'])
    const skippedCount = async (): Promise<number> => {
      const rows = await queryAll<{ count: number }>(
        `SELECT COUNT(*) AS count FROM push_log
          WHERE user_id = ? AND status = 'skipped'`,
        [lateUser],
      )
      return rows[0]?.count ?? 0
    }
    expect(await skippedCount()).toBe(50)
    expect(maxBatchStatements).toBeLessThanOrEqual(50)
    const second = await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv({ DB: inspectDb })),
      fetch: fake.fetch,
      now: () => Date.parse('2026-12-15T01:01:00Z'),
    })
    expect(second.skipped).toBe(50)
    expect(await skippedCount()).toBe(100)
    expect(maxBatchStatements).toBeLessThanOrEqual(50)
  }, 20000)

  it('ClawBot 断开了又没有别的能发的，不算能发，不每分钟试；有 Server酱 照常发', async () => {
    const brokenUser = 'u-broken-only'
    await seedClawbot(brokenUser, { state: 'broken' })
    await setNotify(brokenUser)
    const fake = new FakePush()
    const counter: DbOperationCounter = {
      prepare: 0,
      bind: 0,
      exec: 0,
      batch: 0,
    }
    const result = await runReminderJob({
      key: testKey(),
      getDb: () => createDb(testEnv({ DB: createCountingDb(counter) })),
      fetch: fake.fetch,
      now: () => Date.parse('2026-12-14T23:30:00Z'),
    })
    expect(result.selected).toBe(0)
    expect(fake.sends).toEqual([])
    expect(fake.calls).toBe(0)
    // 只在挑人那一步查一次库，不查日程、不查发送记录。
    expect(counter.prepare).toBeLessThanOrEqual(2)
    expect(await logsFor(brokenUser)).toEqual([])

    await prepareDatabase()
    const fallbackUser = 'u-broken-fallback'
    await seedClawbot(fallbackUser, { state: 'broken' })
    await seedServerchan(fallbackUser)
    await setNotify(fallbackUser)
    const fallbackFake = new FakePush()
    fallbackFake.registerServerchan(fallbackUser)
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fallbackFake)
    expect(fallbackFake.sends).toHaveLength(1)
    expect(fallbackFake.texts()[0]).toContain('今天没有安排')
    expect((await logsFor(fallbackUser))[0]?.status).toBe('sent')
  })
})

describe('改了时间要按新时间再提醒（固定场景，走真的定时程序）', () => {
  async function makeClawReminderUser(
    userId: string,
    notify: Notify = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
    }),
  ): Promise<FakePush> {
    await seedClawbot(userId)
    await setNotify(userId, notify)
    return new FakePush()
  }

  async function makeServerReminderUser(
    userId: string,
    notify: Notify = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
    }),
  ): Promise<FakePush> {
    await insertUser(userId, userId.replace(/-/g, '_'))
    await seedServerchan(userId)
    await setNotify(userId, notify)
    const fake = new FakePush()
    fake.registerServerchan(userId)
    return fake
  }

  it('1 真机：14:15 提前 0 分钟发过，14:20 改到 14:56，14:56 再发一条，push_log 两条都是 sent', async () => {
    const userId = 'u-reremind-real'
    const fake = await makeServerReminderUser(userId)
    await seedEvent({
      id: 'ev-real',
      userId,
      title: '拿快递',
      date: '2026-12-28',
      startTime: '14:15',
      endTime: '15:15',
      remindMinutes: 0,
    })
    await runScheduled(Date.parse('2026-12-28T06:15:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 现在：拿快递'])
    await runScheduled(Date.parse('2026-12-28T06:20:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    await execSql(
      `UPDATE events SET start_time = '14:56', end_time = '15:56'
        WHERE id = 'ev-real' AND user_id = ?`,
      [userId],
    )
    await runScheduled(Date.parse('2026-12-28T06:55:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    await runScheduled(Date.parse('2026-12-28T06:56:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】⏰ 现在：拿快递',
      '【小日子】⏰ 现在：拿快递',
    ])
    const logs = await logsFor(userId)
    expect(
      logs.map((row) => ({ status: row.status, dedupe_key: row.dedupe_key })),
    ).toEqual([
      {
        status: 'sent',
        dedupe_key: 'event:ev-real:2026-12-28@2026-12-28T14:15-0',
      },
      {
        status: 'sent',
        dedupe_key: 'event:ev-real:2026-12-28@2026-12-28T14:56-0',
      },
    ])
  })

  it('2 只改标题、备注、分类、结束时间不重发；改回原时间不重发；提前量变小才再发', async () => {
    const metaUser = 'u-reremind-meta'
    const metaFake = await makeClawReminderUser(metaUser)
    await execSql(
      `INSERT INTO categories (id, user_id, name, color)
       VALUES ('cat-reremind', ?, '学习', '#336699')`,
      [metaUser],
    )
    await seedEvent({
      id: 'ev-meta',
      userId: metaUser,
      title: '旧标题',
      date: '2026-12-28',
      startTime: '14:15',
      endTime: '15:15',
      remindMinutes: 0,
    })
    await runScheduled(Date.parse('2026-12-28T06:15:00Z'), metaFake)
    expect(metaFake.sends).toHaveLength(1)
    await execSql(
      `UPDATE events
          SET title = '新标题', note = '新备注', category_id = 'cat-reremind',
              end_time = '16:00'
        WHERE id = 'ev-meta' AND user_id = ?`,
      [metaUser],
    )
    await runScheduled(Date.parse('2026-12-28T06:16:00Z'), metaFake)
    expect(metaFake.sends).toHaveLength(1)
    expect(await logsFor(metaUser)).toHaveLength(1)

    const backUser = 'u-reremind-back'
    const backFake = await makeClawReminderUser(backUser)
    await seedEvent({
      id: 'ev-back',
      userId: backUser,
      title: '改回原时间',
      date: '2026-12-28',
      startTime: '14:15',
      endTime: '15:15',
      remindMinutes: 0,
    })
    await runScheduled(Date.parse('2026-12-28T06:15:00Z'), backFake)
    expect(backFake.sends).toHaveLength(1)
    await execSql(
      `UPDATE events SET start_time = '14:56', end_time = '15:56'
        WHERE id = 'ev-back' AND user_id = ?`,
      [backUser],
    )
    await execSql(
      `UPDATE events SET start_time = '14:15', end_time = '15:15'
        WHERE id = 'ev-back' AND user_id = ?`,
      [backUser],
    )
    await runScheduled(Date.parse('2026-12-28T06:16:00Z'), backFake)
    await runScheduled(Date.parse('2026-12-28T06:56:00Z'), backFake)
    expect(backFake.sends).toHaveLength(1)
    expect(await logsFor(backUser)).toHaveLength(1)

    const leadUser = 'u-reremind-lead'
    const leadFake = await makeClawReminderUser(leadUser)
    await seedEvent({
      id: 'ev-lead',
      userId: leadUser,
      title: '改提前量',
      date: '2026-12-28',
      startTime: '14:56',
      endTime: '15:56',
      remindMinutes: 10,
    })
    await runScheduled(Date.parse('2026-12-28T06:46:00Z'), leadFake)
    expect(leadFake.texts()).toEqual(['【小日子】⏰ 10 分钟后：改提前量'])
    await execSql(
      `UPDATE events SET remind_minutes = 15
        WHERE id = 'ev-lead' AND user_id = ?`,
      [leadUser],
    )
    await runScheduled(Date.parse('2026-12-28T06:47:00Z'), leadFake)
    expect(leadFake.sends).toHaveLength(1)
    await execSql(
      `UPDATE events SET remind_minutes = 5
        WHERE id = 'ev-lead' AND user_id = ?`,
      [leadUser],
    )
    await runScheduled(Date.parse('2026-12-28T06:51:00Z'), leadFake)
    expect(leadFake.texts()).toEqual([
      '【小日子】⏰ 10 分钟后：改提前量',
      '【小日子】⏰ 5 分钟后：改提前量',
    ])
    const leadLogs = await logsFor(leadUser)
    expect(leadLogs.map((row) => row.dedupe_key)).toEqual([
      'event:ev-lead:2026-12-28@2026-12-28T14:56-10',
      'event:ev-lead:2026-12-28@2026-12-28T14:56-5',
    ])
  })

  it('3 明天的全天日程前一天提醒过，改成今天晚上八点后在八点提醒', async () => {
    const userId = 'u-reremind-allday-to-night'
    const fake = await makeClawReminderUser(userId)
    await seedEvent({
      id: 'ev-allday-night',
      userId,
      title: '全天改晚上',
      date: '2026-12-29',
      allDay: true,
      startTime: null,
      endTime: null,
      remindMinutes: 1440,
    })
    await runScheduled(Date.parse('2026-12-27T16:00:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 明天：全天改晚上'])
    await execSql(
      `UPDATE events
          SET date = '2026-12-28', all_day = 0, start_time = '20:00',
              end_time = '21:00', remind_minutes = 0
        WHERE id = 'ev-allday-night' AND user_id = ?`,
      [userId],
    )
    await runScheduled(Date.parse('2026-12-28T12:00:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】⏰ 明天：全天改晚上',
      '【小日子】⏰ 现在：全天改晚上',
    ])
    const logs = await logsFor(userId)
    expect(logs.map((row) => row.dedupe_key)).toEqual([
      'event:ev-allday-night:2026-12-29@2026-12-29Tday-1440',
      'event:ev-allday-night:2026-12-28@2026-12-28T20:00-0',
    ])
  })

  it('4 重复日程：单独改今天这一次的时间，明天那次不受影响', async () => {
    const userId = 'u-reremind-rec-time'
    const fake = await makeClawReminderUser(userId)
    await seedEvent({
      id: 'ev-rec-time',
      userId,
      title: '每天日程',
      date: '2026-12-10',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    await seedOverride({
      eventId: 'ev-rec-time',
      userId,
      occurrenceDate: '2026-12-15',
      patch: { startTime: '15:00', endTime: '16:00' },
    })
    await runScheduled(Date.parse('2026-12-15T06:45:00Z'), fake)
    expect(fake.sends).toHaveLength(2)
    await execSql(
      `UPDATE event_overrides SET patch = ?
        WHERE event_id = 'ev-rec-time' AND occurrence_date = '2026-12-15'`,
      [JSON.stringify({ startTime: '17:00', endTime: '18:00' })],
    )
    await runScheduled(Date.parse('2026-12-15T08:45:00Z'), fake)
    expect(fake.sends).toHaveLength(3)
    await runScheduled(Date.parse('2026-12-16T01:45:00Z'), fake)
    expect(fake.sends).toHaveLength(4)
    expect(
      (await logsFor(userId)).map((row) => row.dedupe_key),
    ).toEqual([
      'event:ev-rec-time:2026-12-15@2026-12-15T10:00-15',
      'event:ev-rec-time:2026-12-15@2026-12-15T15:00-15',
      'event:ev-rec-time:2026-12-15@2026-12-15T17:00-15',
      'event:ev-rec-time:2026-12-16@2026-12-16T10:00-15',
    ])
  })

  it('4 重复日程：单独挪到后天，按挪后的日期提醒，别的那些次不受影响', async () => {
    const userId = 'u-reremind-rec-move'
    const fake = await makeClawReminderUser(userId)
    await seedEvent({
      id: 'ev-rec-move',
      userId,
      title: '每周日程',
      date: '2026-12-01',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=TU' }),
    })
    await seedOverride({
      eventId: 'ev-rec-move',
      userId,
      occurrenceDate: '2026-12-15',
      patch: { date: '2026-12-17' },
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.sends).toEqual([])
    await runScheduled(Date.parse('2026-12-17T01:45:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    await runScheduled(Date.parse('2026-12-22T01:45:00Z'), fake)
    expect(fake.sends).toHaveLength(2)
    expect(
      (await logsFor(userId)).map((row) => row.dedupe_key),
    ).toEqual([
      'event:ev-rec-move:2026-12-15@2026-12-17T10:00-15',
      'event:ev-rec-move:2026-12-22@2026-12-22T10:00-15',
    ])
  })

  it('4 重复日程：全部都改到今天更晚，今天已提醒的再提醒一次，后面的按新时间', async () => {
    const userId = 'u-reremind-rec-all'
    const fake = await makeClawReminderUser(userId)
    await seedEvent({
      id: 'ev-rec-all',
      userId,
      title: '全部改时间',
      date: '2026-12-10',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    await execSql(
      `UPDATE events SET start_time = '14:00', end_time = '15:00'
        WHERE id = 'ev-rec-all' AND user_id = ?`,
      [userId],
    )
    await runScheduled(Date.parse('2026-12-15T05:45:00Z'), fake)
    expect(fake.sends).toHaveLength(2)
    await runScheduled(Date.parse('2026-12-16T01:45:00Z'), fake)
    expect(fake.sends).toHaveLength(2)
    await runScheduled(Date.parse('2026-12-16T05:45:00Z'), fake)
    expect(fake.sends).toHaveLength(3)
    expect(
      (await logsFor(userId)).map((row) => row.dedupe_key),
    ).toEqual([
      'event:ev-rec-all:2026-12-15@2026-12-15T10:00-15',
      'event:ev-rec-all:2026-12-15@2026-12-15T14:00-15',
      'event:ev-rec-all:2026-12-16@2026-12-16T14:00-15',
    ])
  })

  it('5 截止：改钟点、改提前天数、改设置里的钟点都不重发', async () => {
    const userId = 'u-reremind-deadline-settings'
    const notify = makeNotify({
      summary: { enabled: false },
      itemReminder: { enabled: false },
      deadline: { enabled: true, time: '20:00', daysBefore: 1 },
    })
    const fake = await makeClawReminderUser(userId, notify)
    await seedEvent({
      id: 'dl-settings',
      userId,
      kind: 'deadline',
      title: '交作业',
      date: '2026-12-16',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
    })
    await runScheduled(Date.parse('2026-12-15T12:00:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】📌 明天截止：交作业'])
    await execSql(
      `UPDATE events SET start_time = '12:00'
        WHERE id = 'dl-settings' AND user_id = ?`,
      [userId],
    )
    await runScheduled(Date.parse('2026-12-15T12:01:00Z'), fake)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        itemReminder: { enabled: false },
        deadline: { enabled: true, time: '20:00', daysBefore: 2 },
      }),
    )
    await runScheduled(Date.parse('2026-12-15T12:02:00Z'), fake)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        itemReminder: { enabled: false },
        deadline: { enabled: true, time: '18:00', daysBefore: 1 },
      }),
    )
    await runScheduled(Date.parse('2026-12-15T12:03:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    const logs = await logsFor(userId)
    expect(logs).toHaveLength(1)
    expect(logs[0]?.status).toBe('sent')
    expect(logs[0]?.dedupe_key).toBe('deadline:dl-settings:2026-12-16')
  })

  it('5 重复截止：单独挪到更晚的日期再提醒，挪到更早的不提醒', async () => {
    const laterUser = 'u-reremind-deadline-later'
    const deadlineNotify = makeNotify({
      summary: { enabled: false },
      itemReminder: { enabled: false },
      deadline: { enabled: true, time: '20:00', daysBefore: 1 },
    })
    const laterFake = await makeClawReminderUser(laterUser, deadlineNotify)
    await seedEvent({
      id: 'dl-move-later',
      userId: laterUser,
      kind: 'deadline',
      title: '每周截止',
      date: '2026-12-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=TU' }),
    })
    await seedOverride({
      eventId: 'dl-move-later',
      userId: laterUser,
      occurrenceDate: '2026-12-15',
      patch: { date: '2026-12-18' },
    })
    await runScheduled(Date.parse('2026-12-14T12:00:00Z'), laterFake)
    expect(laterFake.sends).toEqual([])
    await runScheduled(Date.parse('2026-12-17T12:00:00Z'), laterFake)
    expect(laterFake.sends).toHaveLength(1)
    expect((await logsFor(laterUser)).map((row) => row.dedupe_key)).toEqual([
      'deadline:dl-move-later:2026-12-15@2026-12-18',
    ])

    const earlierUser = 'u-reremind-deadline-earlier'
    const earlierFake = await makeClawReminderUser(earlierUser, deadlineNotify)
    await seedEvent({
      id: 'dl-move-earlier',
      userId: earlierUser,
      kind: 'deadline',
      title: '挪早的截止',
      date: '2026-12-01',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=WEEKLY;BYDAY=TU' }),
    })
    await seedOverride({
      eventId: 'dl-move-earlier',
      userId: earlierUser,
      occurrenceDate: '2026-12-22',
      patch: { date: '2026-12-24' },
    })
    await execSql(
      `INSERT INTO push_log (
         id, user_id, kind, dedupe_key, status, items, error, created_at
       ) VALUES (?, ?, 'deadline', ?, 'sent', ?, NULL, ?)`,
      [
        newUuidV7(),
        earlierUser,
        'deadline:dl-move-earlier:2026-12-22@2026-12-24',
        JSON.stringify({
          keys: ['deadline:dl-move-earlier:2026-12-22@2026-12-24'],
          tried: [{ via: 'clawbot', result: 'sent' }],
        }),
        '2026-12-23T12:00:00.000Z',
      ],
    )
    await execSql(
      `UPDATE event_overrides SET patch = ?
        WHERE event_id = 'dl-move-earlier' AND occurrence_date = '2026-12-22'`,
      [JSON.stringify({ date: '2026-12-20' })],
    )
    await runScheduled(Date.parse('2026-12-23T12:05:00Z'), earlierFake)
    expect(earlierFake.sends).toEqual([])
    expect(await logsFor(earlierUser)).toHaveLength(1)
  })

  it('6 旧 key：sent、skipped、failed 可重试，dedupe_key 与 items.keys 都认；没改不重发，改晚才发', async () => {
    const cases = [
      {
        userId: 'u-reremind-old-sent',
        eventId: 'ev-old-sent',
        title: '旧已发',
        status: 'sent',
        createdAt: '2026-12-15T01:45:00.000Z',
        oldInDedupe: true,
        oldInItems: false,
      },
      {
        userId: 'u-reremind-old-skipped',
        eventId: 'ev-old-skipped',
        title: '旧跳过',
        status: 'skipped',
        createdAt: '2026-12-15T02:00:00.000Z',
        oldInDedupe: false,
        oldInItems: true,
      },
      {
        userId: 'u-reremind-old-failed',
        eventId: 'ev-old-failed',
        title: '旧失败可重试',
        status: 'failed',
        createdAt: '2026-12-15T01:45:00.000Z',
        oldInDedupe: false,
        oldInItems: true,
      },
    ] as const
    const fake = new FakePush()
    for (const item of cases) {
      await insertUser(item.userId, item.userId.replace(/-/g, '_'))
      await seedServerchan(item.userId)
      fake.registerServerchan(item.userId)
      await setNotify(
        item.userId,
        makeNotify({
          summary: { enabled: false },
          deadline: { enabled: false },
        }),
      )
      await seedEvent({
        id: item.eventId,
        userId: item.userId,
        title: item.title,
        date: '2026-12-15',
        startTime: '10:00',
        endTime: '11:00',
        remindMinutes: 15,
      })
      const oldKey = `event:${item.eventId}:2026-12-15`
      await execSql(
        `INSERT INTO push_log (
           id, user_id, kind, dedupe_key, status, items, error, created_at
         ) VALUES (?, ?, 'event', ?, ?, ?, NULL, ?)`,
        [
          newUuidV7(),
          item.userId,
          item.oldInDedupe ? oldKey : 'summary:2026-12-14',
          item.status,
          JSON.stringify({
            keys: item.oldInItems ? [oldKey] : [],
            tried: [{ via: 'serverchan', result: item.status }],
          }),
          item.createdAt,
        ],
      )
    }
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.sends).toEqual([])
    for (const item of cases) {
      expect(await logsFor(item.userId)).toHaveLength(1)
    }
    for (const item of cases) {
      await execSql(
        `UPDATE events SET start_time = '11:00', end_time = '12:00'
          WHERE id = ? AND user_id = ?`,
        [item.eventId, item.userId],
      )
    }
    await runScheduled(Date.parse('2026-12-15T02:45:00Z'), fake)
    expect(fake.sends).toHaveLength(3)
    expect(fake.texts().sort()).toEqual([
      '【小日子】⏰ 15 分钟后：旧已发',
      '【小日子】⏰ 15 分钟后：旧跳过',
      '【小日子】⏰ 15 分钟后：旧失败可重试',
    ].sort())
    for (const item of cases) {
      const logs = await logsFor(item.userId)
      expect(logs).toHaveLength(2)
      expect(logs[1]).toMatchObject({
        status: 'sent',
        dedupe_key: `event:${item.eventId}:2026-12-15@2026-12-15T11:00-15`,
      })
    }
  })

  it('7 换时区（上海到洛杉矶）与过夏令时那天，没改的不重发', async () => {
    const tzUser = 'u-reremind-tz'
    const tzNotify = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
      tz: 'Asia/Shanghai',
    })
    const tzFake = await makeClawReminderUser(tzUser, tzNotify)
    await seedEvent({
      id: 'ev-tz',
      userId: tzUser,
      title: '换时区日程',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), tzFake)
    expect(tzFake.sends).toHaveLength(1)
    await setNotify(
      tzUser,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        tz: 'America/Los_Angeles',
      }),
    )
    await runScheduled(Date.parse('2026-12-15T17:45:00Z'), tzFake)
    expect(tzFake.sends).toHaveLength(1)
    expect((await logsFor(tzUser)).map((row) => row.dedupe_key)).toEqual([
      'event:ev-tz:2026-12-15@2026-12-15T10:00-15',
    ])

    const dstUser = 'u-reremind-dst'
    const dstNotify = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
      tz: 'America/Los_Angeles',
    })
    const dstFake = await makeClawReminderUser(dstUser, dstNotify)
    await seedEvent({
      id: 'ev-dst',
      userId: dstUser,
      title: '夏令时日程',
      date: '2027-03-14',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
    })
    await runScheduled(Date.parse('2027-03-14T16:45:00Z'), dstFake)
    expect(dstFake.sends).toHaveLength(1)
    await runScheduled(Date.parse('2027-03-14T17:00:00Z'), dstFake)
    expect(dstFake.sends).toHaveLength(1)
    expect((await logsFor(dstUser)).map((row) => row.dedupe_key)).toEqual([
      'event:ev-dst:2027-03-14@2027-03-14T10:00-15',
    ])

    const fallUser = 'u-reremind-dst-fall'
    const fallNotify = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
      tz: 'America/Los_Angeles',
    })
    const fallFake = await makeClawReminderUser(fallUser, fallNotify)
    await seedEvent({
      id: 'ev-dst-fall',
      userId: fallUser,
      title: '拨回钟点',
      date: '2027-11-07',
      startTime: '01:30',
      endTime: '02:30',
      remindMinutes: 0,
    })
    await runScheduled(Date.parse('2027-11-07T08:30:00Z'), fallFake)
    expect(fallFake.sends).toHaveLength(1)
    await runScheduled(Date.parse('2027-11-07T09:30:00Z'), fallFake)
    expect(fallFake.sends).toHaveLength(1)
    expect((await logsFor(fallUser)).map((row) => row.dedupe_key)).toEqual([
      'event:ev-dst-fall:2027-11-07@2027-11-07T01:30-0',
    ])
  })

  it('8 失败以后改时间只发新的那一条，旧的失败不再补发', async () => {
    const userId = 'u-reremind-fail-change'
    const fake = await makeServerReminderUser(userId)
    await seedEvent({
      id: 'ev-fail-change',
      userId,
      title: '失败后改时间',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 0,
    })
    fake.serverchanStatus = 500
    fake.serverchanBody = { code: 500, message: 'factory error' }
    await runScheduled(Date.parse('2026-12-15T02:00:00Z'), fake)
    expect(fake.sends).toEqual([])
    const failed = await logsFor(userId)
    expect(failed).toHaveLength(1)
    expect(failed[0]?.status).toBe('failed')
    expect(failed[0]?.dedupe_key).toBe(
      'event:ev-fail-change:2026-12-15@2026-12-15T10:00-0',
    )
    await execSql(
      `UPDATE events SET start_time = '10:30', end_time = '11:30'
        WHERE id = 'ev-fail-change' AND user_id = ?`,
      [userId],
    )
    fake.serverchanStatus = 200
    fake.serverchanBody = { code: 0, message: 'ok' }
    await runScheduled(Date.parse('2026-12-15T02:30:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 现在：失败后改时间'])
    await runScheduled(Date.parse('2026-12-15T02:31:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    const logs = await logsFor(userId)
    expect(
      logs.map((row) => ({ status: row.status, dedupe_key: row.dedupe_key })),
    ).toEqual([
      {
        status: 'failed',
        dedupe_key: 'event:ev-fail-change:2026-12-15@2026-12-15T10:00-0',
      },
      {
        status: 'sent',
        dedupe_key: 'event:ev-fail-change:2026-12-15@2026-12-15T10:30-0',
      },
    ])
  })

  it('8 晚到跳过以后改时间只发新的那一条，下一分钟不重复', async () => {
    const userId = 'u-reremind-skip-change'
    const fake = await makeClawReminderUser(userId)
    await seedEvent({
      id: 'ev-skip-change',
      userId,
      title: '跳过后改时间',
      date: '2026-12-15',
      startTime: '09:00',
      endTime: '10:00',
      remindMinutes: 0,
    })
    await runScheduled(Date.parse('2026-12-15T01:20:00Z'), fake)
    expect(fake.sends).toEqual([])
    const skippedLogs = await logsFor(userId)
    expect(skippedLogs).toMatchObject([
      {
        status: 'skipped',
        dedupe_key: 'event:ev-skip-change:2026-12-15@2026-12-15T09:00-0',
      },
    ])
    await execSql(
      `UPDATE events SET start_time = '10:00', end_time = '11:00'
        WHERE id = 'ev-skip-change' AND user_id = ?`,
      [userId],
    )
    await runScheduled(Date.parse('2026-12-15T02:00:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 现在：跳过后改时间'])
    await runScheduled(Date.parse('2026-12-15T02:01:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    const logs = await logsFor(userId)
    expect(
      logs.map((row) => ({ status: row.status, dedupe_key: row.dedupe_key })),
    ).toEqual([
      {
        status: 'skipped',
        dedupe_key: 'event:ev-skip-change:2026-12-15@2026-12-15T09:00-0',
      },
      {
        status: 'sent',
        dedupe_key: 'event:ev-skip-change:2026-12-15@2026-12-15T10:00-0',
      },
    ])
  })

  it('8 同一分钟并发跑两次、下一分钟再跑，同一条只发一次', async () => {
    const userId = 'u-reremind-race'
    const fake = await makeClawReminderUser(userId)
    await seedEvent({
      id: 'ev-race',
      userId,
      title: '并发日程',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 0,
    })
    const now = Date.parse('2026-12-15T02:00:00Z')
    await execSql(
      `UPDATE push_channels SET created_at = ?, last_spoke_at = ?
        WHERE user_id = ? AND provider = 'clawbot'`,
      [
        new Date(now - 60 * 60_000).toISOString(),
        new Date(now - 30_000).toISOString(),
        userId,
      ],
    )
    vi.stubGlobal('fetch', fake.fetch)
    const ctl = controller(now)
    await Promise.all([
      cron.scheduled(ctl, testEnv(), {} as ExecutionContext),
      cron.scheduled(ctl, testEnv(), {} as ExecutionContext),
    ])
    expect(fake.sends).toHaveLength(1)
    await runScheduled(now + 60_000, fake)
    expect(fake.sends).toHaveLength(1)
    const logs = await logsFor(userId)
    expect(logs).toHaveLength(1)
    expect(logs[0]?.status).toBe('sent')
    expect(logs[0]?.dedupe_key).toBe(
      'event:ev-race:2026-12-15@2026-12-15T10:00-0',
    )
  })

  it('9 每日汇总、节日祝福的 key 和次数一点没变', async () => {
    const userId = 'u-reremind-summary-holiday'
    const fake = await makeClawReminderUser(
      userId,
      makeNotify({
        summary: { enabled: true, time: '07:30' },
        itemReminder: { enabled: false },
        deadline: { enabled: false },
        holiday: { enabled: true },
      }),
    )
    await runScheduled(Date.parse('2026-11-30T23:30:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】今天没有安排\n📅 明年的放假安排该更新了',
    ])
    const firstLogs = await logsFor(userId)
    expect(firstLogs).toHaveLength(1)
    expect(firstLogs[0]?.dedupe_key).toBe('summary:2026-12-01')
    expect(JSON.parse(firstLogs[0]?.items ?? '{}').keys).toEqual([
      'summary:2026-12-01',
      'holiday-data:2026',
    ])
    await runScheduled(Date.parse('2026-11-30T23:31:00Z'), fake)
    expect(fake.sends).toHaveLength(1)
    await runScheduled(Date.parse('2026-12-01T23:30:00Z'), fake)
    expect(fake.sends).toHaveLength(2)
    const logs = await logsFor(userId)
    expect(logs.map((row) => row.dedupe_key)).toEqual([
      'summary:2026-12-01',
      'summary:2026-12-02',
    ])
  })
})

describe('提醒里带上备注（固定场景，走真的定时程序）', () => {
  async function makeClawUser(
    userId: string,
    notify: Notify = makeNotify({
      summary: { enabled: false },
      deadline: { enabled: false },
    }),
  ): Promise<FakePush> {
    await seedClawbot(userId)
    await setNotify(userId, notify)
    return new FakePush()
  }

  it('日程、截止、全天、自己写的文字都带备注；没备注时和以前一个字不差', async () => {
    const userId = 'u-note-basic'
    const fake = await makeClawUser(
      userId,
      makeNotify({ summary: { enabled: false } }),
    )
    await seedEvent({
      id: 'ev-note-event',
      userId,
      title: '交材料',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      note: '带身份证和两张照片',
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】⏰ 15 分钟后：交材料\n带身份证和两张照片',
    ])

    await seedEvent({
      id: 'dl-note',
      userId,
      kind: 'deadline',
      title: '高数作业',
      date: '2026-12-16',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      note: '写在第 3 页',
    })
    await runScheduled(Date.parse('2026-12-15T12:00:00Z'), fake)
    expect(fake.texts()[1]).toBe(
      '【小日子】📌 明天截止：高数作业\n写在第 3 页',
    )

    await seedEvent({
      id: 'ev-note-allday',
      userId,
      title: '比赛',
      date: '2026-12-17',
      allDay: true,
      startTime: null,
      endTime: null,
      remindMinutes: 240,
      note: '记得带伞',
    })
    await runScheduled(Date.parse('2026-12-16T12:00:00Z'), fake)
    expect(fake.texts()[2]).toBe('【小日子】⏰ 明天：比赛\n记得带伞')

    const customUser = 'u-note-custom'
    const customFake = await makeClawUser(
      customUser,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        itemReminder: { text: '提醒：{多久}后要做{名字} {地点}' },
      }),
    )
    await seedEvent({
      id: 'ev-note-custom',
      userId: customUser,
      title: '数学',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      note: '备注里{名字}和{多久}都不换',
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), customFake)
    expect(customFake.texts()).toEqual([
      '【小日子】提醒：15 分钟后要做数学\n备注里{名字}和{多久}都不换',
    ])

    const noneUser = 'u-note-none'
    const noneFake = await makeClawUser(noneUser)
    await seedEvent({
      id: 'ev-note-none',
      userId: noneUser,
      title: '交材料',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), noneFake)
    expect(noneFake.texts()).toEqual(['【小日子】⏰ 15 分钟后：交材料'])
  })

  it('备注整理：空白、换行、正好 60 字、61 字、第 60 个是表情', async () => {
    const userId = 'u-note-fit'
    const fake = await makeClawUser(userId)
    const cases = [
      {
        id: 'ev-fit-blank',
        minute: '00',
        title: '空白备注',
        note: '   \n\t  ',
      },
      {
        id: 'ev-fit-collapse',
        minute: '01',
        title: '整理备注',
        note: ' 第一行\n第二行 \t 三   四 ',
      },
      {
        id: 'ev-fit-60',
        minute: '02',
        title: '正好60',
        note: '甲'.repeat(60),
      },
      {
        id: 'ev-fit-61',
        minute: '03',
        title: '超过60',
        note: '乙'.repeat(61),
      },
      {
        id: 'ev-fit-emoji60',
        minute: '04',
        title: '表情第60',
        note: `${'丙'.repeat(59)}👨‍👩‍👧‍👦丁`,
      },
      {
        id: 'ev-fit-emoji-exact',
        minute: '05',
        title: '表情正好60',
        note: `${'戊'.repeat(59)}👨‍👩‍👧‍👦`,
      },
    ]
    for (const item of cases) {
      await seedEvent({
        id: item.id,
        userId,
        title: item.title,
        date: '2026-12-15',
        startTime: `10:${item.minute}`,
        endTime: `11:${item.minute}`,
        remindMinutes: 15,
        note: item.note,
      })
    }
    for (const item of cases) {
      await runScheduled(
        Date.parse(`2026-12-15T01:45:00Z`) + Number(item.minute) * 60_000,
        fake,
      )
    }
    expect(fake.texts()).toEqual([
      '【小日子】⏰ 15 分钟后：空白备注',
      '【小日子】⏰ 15 分钟后：整理备注\n第一行 第二行 三 四',
      `【小日子】⏰ 15 分钟后：正好60\n${'甲'.repeat(60)}`,
      `【小日子】⏰ 15 分钟后：超过60\n${'乙'.repeat(60)}…`,
      `【小日子】⏰ 15 分钟后：表情第60\n${'丙'.repeat(59)}👨‍👩‍👧‍👦…`,
      `【小日子】⏰ 15 分钟后：表情正好60\n${'戊'.repeat(59)}👨‍👩‍👧‍👦`,
    ])
  })

  it('备注有拦词整行不带；拦词在第 61 字以后也不带；标题有拦词备注也不带', async () => {
    const userId = 'u-note-banned'
    const fake = await makeClawUser(
      userId,
      makeNotify({ summary: { enabled: false } }),
    )
    await seedEvent({
      id: 'ev-banned-note',
      userId,
      title: '正常日程',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      note: '记得带月经用品',
    })
    await seedEvent({
      id: 'ev-banned-note-late',
      userId,
      title: '截短后拦词',
      date: '2026-12-15',
      startTime: '10:01',
      endTime: '11:01',
      remindMinutes: 15,
      note: `${'甲'.repeat(60)}月经`,
    })
    await seedEvent({
      id: 'ev-banned-title',
      userId,
      title: '月经提醒',
      date: '2026-12-15',
      startTime: '10:02',
      endTime: '11:02',
      remindMinutes: 15,
      note: '标题被拦备注也不该出现',
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    await runScheduled(Date.parse('2026-12-15T01:46:00Z'), fake)
    await runScheduled(Date.parse('2026-12-15T01:47:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】⏰ 15 分钟后：正常日程',
      '【小日子】⏰ 15 分钟后：截短后拦词',
      '【小日子】⏰ 15 分钟后：打开小日子看',
    ])

    await seedEvent({
      id: 'dl-banned-title',
      userId,
      kind: 'deadline',
      title: '姨妈作业',
      date: '2026-12-16',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      note: '截止标题被拦备注也不该出现',
    })
    await runScheduled(Date.parse('2026-12-15T12:00:00Z'), fake)
    expect(fake.texts()[3]).toBe(
      '【小日子】📌 明天截止：打开小日子看',
    )
  })

  it('标题「已经」和备注「期待好消息」拼起来碰到拦词：日程照发原句、记 sent、下一分钟不再发', async () => {
    const userId = 'u-note-cross-event'
    const fake = await makeClawUser(
      userId,
      makeNotify({ summary: { enabled: false }, deadline: { enabled: false } }),
    )
    await seedEvent({
      id: 'ev-note-cross',
      userId,
      title: '已经',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      note: '期待好消息',
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 15 分钟后：已经'])
    const logs = await logsFor(userId)
    expect(logs).toHaveLength(1)
    expect(logs[0]?.kind).toBe('event')
    expect(logs[0]?.dedupe_key).toBe(
      'event:ev-note-cross:2026-12-15@2026-12-15T10:00-15',
    )
    expect(logs[0]?.status).toBe('sent')

    await runScheduled(Date.parse('2026-12-15T01:46:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】⏰ 15 分钟后：已经'])
    expect(await logsFor(userId)).toHaveLength(1)
  })

  it('标题「已经」和备注「期待好消息」拼起来碰到拦词：截止和自定义文字照发原句、记 sent、下一分钟不再发', async () => {
    const deadlineUser = 'u-note-cross-deadline'
    const deadlineFake = await makeClawUser(
      deadlineUser,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: true, daysBefore: 1, time: '20:00' },
      }),
    )
    await seedEvent({
      id: 'dl-note-cross',
      userId: deadlineUser,
      kind: 'deadline',
      title: '已经',
      date: '2026-12-16',
      startTime: '23:59',
      endTime: null,
      remindMinutes: null,
      note: '期待好消息',
    })
    await runScheduled(Date.parse('2026-12-15T12:00:00Z'), deadlineFake)
    expect(deadlineFake.texts()).toEqual(['【小日子】📌 明天截止：已经'])
    const deadlineLogs = await logsFor(deadlineUser)
    expect(deadlineLogs).toHaveLength(1)
    expect(deadlineLogs[0]?.kind).toBe('deadline')
    expect(deadlineLogs[0]?.dedupe_key).toBe(
      'deadline:dl-note-cross:2026-12-16',
    )
    expect(deadlineLogs[0]?.status).toBe('sent')

    await runScheduled(Date.parse('2026-12-15T12:01:00Z'), deadlineFake)
    expect(deadlineFake.texts()).toEqual(['【小日子】📌 明天截止：已经'])
    expect(await logsFor(deadlineUser)).toHaveLength(1)

    const customUser = 'u-note-cross-custom'
    const customFake = await makeClawUser(
      customUser,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        itemReminder: { text: '提醒：{多久}后要做{名字}' },
      }),
    )
    await seedEvent({
      id: 'ev-note-cross-custom',
      userId: customUser,
      title: '已经',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      note: '期待好消息',
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), customFake)
    expect(customFake.texts()).toEqual(['【小日子】提醒：15 分钟后要做已经'])
    const customLogs = await logsFor(customUser)
    expect(customLogs).toHaveLength(1)
    expect(customLogs[0]?.dedupe_key).toBe(
      'event:ev-note-cross-custom:2026-12-15@2026-12-15T10:00-15',
    )
    expect(customLogs[0]?.status).toBe('sent')

    await runScheduled(Date.parse('2026-12-15T01:46:00Z'), customFake)
    expect(customFake.texts()).toEqual(['【小日子】提醒：15 分钟后要做已经'])
    expect(await logsFor(customUser)).toHaveLength(1)
  })

  it('标题和备注拼起来没问题时，备注照带，一个字不差', async () => {
    const userId = 'u-note-cross-ok'
    const fake = await makeClawUser(
      userId,
      makeNotify({ summary: { enabled: false }, deadline: { enabled: false } }),
    )
    await seedEvent({
      id: 'ev-note-cross-ok',
      userId,
      title: '已经',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      note: '好消息明天到',
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】⏰ 15 分钟后：已经\n好消息明天到',
    ])
  })

  it('重复日程单独改过这一次备注的，用这一次的；别的次还是原来的', async () => {
    const userId = 'u-note-override'
    const fake = await makeClawUser(userId)
    await seedEvent({
      id: 'ev-note-rec',
      userId,
      title: '每天日程',
      date: '2026-12-10',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      note: '原来的备注',
      ruleType: 'rrule',
      ruleParams: JSON.stringify({ rrule: 'FREQ=DAILY' }),
    })
    await seedOverride({
      eventId: 'ev-note-rec',
      userId,
      occurrenceDate: '2026-12-15',
      patch: { note: '这一次改过的备注' },
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    await runScheduled(Date.parse('2026-12-16T01:45:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】⏰ 15 分钟后：每天日程\n这一次改过的备注',
      '【小日子】⏰ 15 分钟后：每天日程\n原来的备注',
    ])
  })

  it('合成一条时每条备注跟在自己那句下面；Server酱 标题还是第一句；超长照旧截断', async () => {
    const userId = 'u-note-merge'
    const fake = await makeClawUser(userId)
    await seedEvent({
      id: 'ev-merge-a',
      userId,
      title: '甲日程',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      note: '甲备注',
    })
    await seedEvent({
      id: 'ev-merge-b',
      userId,
      title: '乙日程',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      note: '乙备注',
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】⏰ 15 分钟后：甲日程\n甲备注\n⏰ 15 分钟后：乙日程\n乙备注',
    ])

    const serverUser = 'u-note-server'
    await insertUser(serverUser, 'u_note_server')
    await seedServerchan(serverUser)
    await setNotify(
      serverUser,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    const serverFake = new FakePush()
    serverFake.registerServerchan(serverUser)
    await seedEvent({
      id: 'ev-note-server',
      userId: serverUser,
      title: '交材料',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      note: '带身份证和两张照片',
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), serverFake)
    expect(serverFake.sends).toEqual([
      {
        kind: 'serverchan',
        userId: serverUser,
        title: '【小日子】⏰ 15 分钟后：交材料',
        desp: '带身份证和两张照片',
      },
    ])

    const longUser = 'u-note-long'
    await insertUser(longUser, 'u_note_long')
    await seedServerchan(longUser)
    await setNotify(
      longUser,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    const longFake = new FakePush()
    longFake.registerServerchan(longUser)
    for (let index = 0; index < 24; index += 1) {
      const suffix = String(index).padStart(2, '0')
      await seedEvent({
        id: `ev-long-${suffix}`,
        userId: longUser,
        title: `甲${suffix}`,
        date: '2026-12-15',
        startTime: '10:00',
        endTime: '11:00',
        remindMinutes: 15,
        note: '备'.repeat(60),
      })
    }
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), longFake)
    expect(longFake.sends).toHaveLength(1)
    const longSend = longFake.sends[0]
    expect(longSend?.kind).toBe('serverchan')
    if (longSend?.kind === 'serverchan') {
      expect(longSend.title).toBe('【小日子】⏰ 15 分钟后：甲00')
      expect(longSend.desp.length).toBeLessThanOrEqual(1500)
      expect(longSend.desp.startsWith('备'.repeat(60))).toBe(
        true,
      )
      expect(longSend.desp).toContain('还有')
      expect(longSend.desp.trimEnd().endsWith('打开小日子看')).toBe(true)
    }
  })

  it('发送失败时备注不进日志、不进 push_log、不进报错', async () => {
    const userId = 'u-note-fail-log'
    await insertUser(userId, 'u_note_fail_log')
    await seedServerchan(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    const fake = new FakePush()
    fake.registerServerchan(userId)
    fake.serverchanStatus = 500
    fake.serverchanBody = { code: 500, message: 'factory error' }
    await seedEvent({
      id: 'ev-note-fail-log',
      userId,
      title: '交材料',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      note: '秘密备注内容',
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.sends).toEqual([])
    const rows = await queryAll<{
      status: string
      dedupe_key: string
      items: string
      error: string | null
    }>(
      `SELECT status, dedupe_key, items, error FROM push_log
        WHERE user_id = ?`,
      [userId],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.status).toBe('failed')
    expect(rows[0]?.dedupe_key).not.toContain('秘密备注内容')
    expect(rows[0]?.items).not.toContain('秘密备注内容')
    expect(rows[0]?.error ?? '').not.toContain('秘密备注内容')
    expect(output.join('\n')).not.toContain('秘密备注内容')
  })

  it('{备注} 放最前、中间、最后、写两个、删掉，走真的定时程序', async () => {
    const runEvent = async (
      name: string,
      text: string,
      note: string,
      noNote = false,
    ): Promise<string[]> => {
      const userId = `u-note-place-${name}`
      const fake = await makeClawUser(
        userId,
        makeNotify({
          summary: { enabled: false },
          deadline: { enabled: false },
          itemReminder: {
            text,
            ...(noNote ? { noNote: true as const } : {}),
          },
        }),
      )
      await seedEvent({
        id: `ev-note-place-${name}`,
        userId,
        title: '交材料',
        date: '2026-12-15',
        startTime: '10:00',
        endTime: '11:00',
        remindMinutes: 15,
        note,
      })
      await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
      return fake.texts()
    }

    const runDeadline = async (
      name: string,
      text: string,
      note: string,
      noNote = false,
    ): Promise<string[]> => {
      const userId = `u-note-place-dl-${name}`
      const fake = await makeClawUser(
        userId,
        makeNotify({
          summary: { enabled: false },
          itemReminder: { enabled: false },
          deadline: {
            enabled: true,
            daysBefore: 1,
            time: '20:00',
            text,
            ...(noNote ? { noNote: true as const } : {}),
          },
        }),
      )
      await seedEvent({
        id: `dl-note-place-${name}`,
        userId,
        kind: 'deadline',
        title: '高数作业',
        date: '2026-12-16',
        startTime: '23:59',
        endTime: null,
        remindMinutes: null,
        note,
      })
      await runScheduled(Date.parse('2026-12-15T12:00:00Z'), fake)
      return fake.texts()
    }

    expect(
      await runEvent('front', '{备注}{多久}后：{名字}', '带听力耳机'),
    ).toEqual(['【小日子】\n带听力耳机\n15 分钟后：交材料'])
    expect(
      await runEvent('front-empty', '{备注}{多久}后：{名字}', ''),
    ).toEqual(['【小日子】15 分钟后：交材料'])
    expect(
      await runEvent('middle', '提醒{备注}{名字}', '带听力耳机'),
    ).toEqual(['【小日子】提醒\n带听力耳机\n交材料'])
    expect(
      await runEvent('middle-empty', '提醒{备注}{名字}', ''),
    ).toEqual(['【小日子】提醒交材料'])
    expect(
      await runEvent('end', '{多久}后：{名字}{备注}', '带听力耳机'),
    ).toEqual(['【小日子】15 分钟后：交材料\n带听力耳机'])
    expect(
      await runEvent('two', '{备注}{多久}后：{名字}{备注}', '带听力耳机'),
    ).toEqual(['【小日子】\n带听力耳机\n15 分钟后：交材料'])
    expect(
      await runEvent('two-empty', '{备注}{多久}后：{名字}{备注}', ''),
    ).toEqual(['【小日子】15 分钟后：交材料'])
    expect(
      await runEvent('removed', '提醒：{名字}', '带听力耳机', true),
    ).toEqual(['【小日子】提醒：交材料'])

    expect(
      await runDeadline('front', '{备注}{几天后}截止：{名字}', '写完第三章习题'),
    ).toEqual(['【小日子】\n写完第三章习题\n明天截止：高数作业'])
    expect(
      await runDeadline('front-empty', '{备注}{几天后}截止：{名字}', ''),
    ).toEqual(['【小日子】明天截止：高数作业'])
    expect(
      await runDeadline(
        'middle',
        '记得{备注}{几天后}截止：{名字}',
        '写完第三章习题',
      ),
    ).toEqual(['【小日子】记得\n写完第三章习题\n明天截止：高数作业'])
    expect(
      await runDeadline('middle-empty', '记得{备注}{几天后}截止：{名字}', ''),
    ).toEqual(['【小日子】记得明天截止：高数作业'])
    expect(
      await runDeadline('removed', '{几天后}截止：{名字}', '写完第三章习题', true),
    ).toEqual(['【小日子】明天截止：高数作业'])

    // 旧版存着的文字：没有 noNote 也没有 {备注}，发送时自动补在末尾。
    expect(
      await runDeadline(
        'legacy',
        '提醒：{几天后}截止{名字}',
        '写在第 3 页',
      ),
    ).toEqual(['【小日子】提醒：明天截止高数作业\n写在第 3 页'])
  })

  it('备注放最前面时和后面的字拼出拦词，只去掉备注', async () => {
    const userId = 'u-note-front-banned'
    const fake = await makeClawUser(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
        itemReminder: { text: '{备注}{名字}' },
      }),
    )
    await seedEvent({
      id: 'ev-note-front-banned',
      userId,
      title: '经',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
      note: '月',
    })
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.texts()).toEqual(['【小日子】经'])
  })
})

describe('提醒文字换行（固定场景，走真的定时程序）', () => {
  const sudden = Date.parse('2026-12-14T23:30:00Z')

  it('两条提醒合成一条：每条里的多行都保住，ClawBot 和 Server酱 两种发法都对', async () => {
    const mkNotify = (): Notify =>
      makeNotify({
        summary: {
          enabled: true,
          time: '07:30',
          text: '第一行\n第二行',
        },
        deadline: {
          enabled: true,
          daysBefore: 1,
          time: '07:30',
          text: '截止第一行\n第二行{备注}',
        },
        itemReminder: { enabled: false },
      })

    const clawUser = 'u-nl-merge-claw'
    await seedClawbot(clawUser)
    await setNotify(clawUser, mkNotify())
    await seedEvent({
      id: 'dl-nl-merge-claw',
      userId: clawUser,
      kind: 'deadline',
      title: '高数作业',
      note: '备注们',
      date: '2026-12-16',
      startTime: null,
      endTime: null,
      remindMinutes: null,
    })
    const clawFake = new FakePush()
    await runScheduled(sudden, clawFake)
    expect(clawFake.texts()).toEqual([
      '【小日子】第一行\n第二行\n截止第一行\n第二行\n备注们',
    ])

    const serverUser = 'u-nl-merge-sc'
    await insertUser(serverUser, 'u_nl_merge_sc')
    await seedServerchan(serverUser)
    await setNotify(serverUser, mkNotify())
    await seedEvent({
      id: 'dl-nl-merge-sc',
      userId: serverUser,
      kind: 'deadline',
      title: '高数作业',
      note: '备注们',
      date: '2026-12-16',
      startTime: null,
      endTime: null,
      remindMinutes: null,
    })
    const serverFake = new FakePush()
    serverFake.registerServerchan(serverUser)
    await runScheduled(sudden, serverFake)
    expect(serverFake.sends).toEqual([
      {
        kind: 'serverchan',
        userId: serverUser,
        title: '【小日子】第一行',
        desp: '第二行\n\n截止第一行\n\n第二行\n\n备注们',
      },
    ])
  })

  it('Server酱 正文逐字对：每一处换行都是两个 \\n，Markdown 特殊开头行被转义', async () => {
    const userId = 'u-nl-markdown'
    await insertUser(userId, 'u_nl_markdown')
    await seedServerchan(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: {
          enabled: true,
          time: '07:30',
          text: '第一行\n* 星号\n# 标题\n- 列表\n1. 编号',
        },
        deadline: { enabled: false },
      }),
    )
    const fake = new FakePush()
    fake.registerServerchan(userId)
    await runScheduled(sudden, fake)
    expect(fake.sends).toEqual([
      {
        kind: 'serverchan',
        userId,
        title: '【小日子】第一行',
        desp: '\\* 星号\n\n\\# 标题\n\n\\- 列表\n\n1\\. 编号',
      },
    ])
    const send = fake.sends[0]
    if (send?.kind === 'serverchan') {
      expect(send.desp).not.toMatch(/(^|[^\n])\n([^\n]|$)/)
      expect(send.desp).not.toContain('\n\n* 星号')
      expect(send.desp).not.toContain('\n\n# 标题')
      expect(send.desp).not.toContain('\n\n- 列表')
      expect(send.desp).not.toContain('\n\n1. 编号')
    }
  })

  it('日程标题和备注里的换行照旧变空格，不多出一行；两种发法都测', async () => {
    const clawUser = 'u-nl-flatten-claw'
    await seedClawbot(clawUser)
    await setNotify(
      clawUser,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    await seedEvent({
      id: 'ev-nl-flatten-claw',
      userId: clawUser,
      title: '第一行\n第二行',
      note: '备注\n换行',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
    })
    const clawFake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), clawFake)
    expect(clawFake.texts()).toEqual([
      '【小日子】⏰ 15 分钟后：第一行 第二行\n备注 换行',
    ])

    const serverUser = 'u-nl-flatten-sc'
    await insertUser(serverUser, 'u_nl_flatten_sc')
    await seedServerchan(serverUser)
    await setNotify(
      serverUser,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    await seedEvent({
      id: 'ev-nl-flatten-sc',
      userId: serverUser,
      title: '第一行\n第二行',
      note: '备注\n换行',
      date: '2026-12-15',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
    })
    const serverFake = new FakePush()
    serverFake.registerServerchan(serverUser)
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), serverFake)
    expect(serverFake.sends).toEqual([
      {
        kind: 'serverchan',
        userId: serverUser,
        title: '【小日子】⏰ 15 分钟后：第一行 第二行',
        desp: '备注 换行',
      },
    ])
  })

  it('超过 1500 字按真正发出去的长度算；还有 N 条数的是提醒不是行', async () => {
    const userId = 'u-nl-long-claw'
    await seedClawbot(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        deadline: { enabled: false },
      }),
    )
    for (let index = 0; index < 24; index += 1) {
      await seedEvent({
        id: `ev-nl-long-${String(index).padStart(2, '0')}`,
        userId,
        title: `甲${String(index).padStart(2, '0')}`,
        note: '备'.repeat(60),
        date: '2026-12-15',
        startTime: '10:00',
        endTime: '11:00',
        remindMinutes: 15,
      })
    }
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-15T01:45:00Z'), fake)
    expect(fake.texts()).toHaveLength(1)
    const text = fake.texts()[0] ?? ''
    expect(text.length).toBeLessThanOrEqual(1500)
    expect(text).toContain('\n')
    const kept = text.split('⏰ 15 分钟后：').length - 1
    const hint = text.match(/还有 (\d+) 条，打开小日子看/)
    expect(hint).not.toBeNull()
    expect(Number(hint?.[1])).toBe(24 - kept)
    expect(text.endsWith('打开小日子看')).toBe(true)
  })

  it('带「回一句」的提示跟着多行提醒最后另起一行，算提示不算条数', async () => {
    const userId = 'u-nl-near-hint'
    await seedClawbot(userId)
    const notify = makeNotify({
      summary: {
        enabled: true,
        time: '07:30',
        text: '第一行\n第二行',
      },
      deadline: { enabled: false },
    })
    notify.clawbot = {
      ...notify.clawbot,
      ten: { ...notify.clawbot.ten, enabled: false },
    }
    await setNotify(userId, notify)
    const spokeAt = sudden - 30_000
    for (let index = 0; index < 8; index += 1) {
      await execSql(
        `INSERT INTO push_log (
           id, user_id, kind, dedupe_key, status, items, error, created_at
         ) VALUES (?, ?, 'summary', ?, 'sent', ?, NULL, ?)`,
        [
          newUuidV7(),
          userId,
          `old-nl-${index}`,
          JSON.stringify({
            keys: [`old-nl-${index}`],
            tried: [{ via: 'clawbot', result: 'sent' }],
          }),
          new Date(spokeAt + 20_000).toISOString(),
        ],
      )
    }
    const fake = new FakePush()
    await runScheduled(sudden, fake)
    expect(fake.texts()).toEqual([
      '【小日子】第一行\n第二行\n（还能再发 1 条，回我一个字就能接着收）',
    ])
  })
})

describe('新旧对照：默认文字没改过的用户收到的和以前一样', () => {
  it('Server酱 默认单行提醒：标题、正文都照旧（各只有一个开头）', async () => {
    const userId = 'u-opening-regression-sc'
    await insertUser(userId, 'u_opening_regression_sc')
    await seedServerchan(userId)
    await setNotify(userId, makeNotify({}))
    const fake = new FakePush()
    fake.registerServerchan(userId)
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.sends).toEqual([
      {
        kind: 'serverchan',
        userId,
        title: '【小日子】今天没有安排',
        desp: '【小日子】今天没有安排',
      },
    ])
  })
})

describe('特殊日子提醒：真的走一遍定时', () => {
  const validCycles = [
    { startDate: '2026-10-22', endDate: '2026-10-26' },
    { startDate: '2026-11-19', endDate: '2026-11-23' },
  ]
  const otherCycles = [
    { startDate: '2026-10-23', endDate: '2026-10-27' },
    { startDate: '2026-11-20', endDate: '2026-11-24' },
  ]
  const periodSqls = (sqls: readonly string[]): string[] =>
    sqls.filter((sql) =>
      /^\s*(?:WITH|SELECT)\b[\s\S]*\bFROM\s+period_cycles\b/i.test(sql),
    )

  it('到点发一次，下一分钟不再发；文案不含日期和拦词', async () => {
    const userId = 'u-special-due'
    await seedClawbot(userId)
    await setNotify(
      userId,
      makeNotify({ period: { enabled: true, daysBefore: 2 } }),
    )
    await setPeriodItems(userId)
    await seedPeriodCycles(userId, validCycles)
    const fake = new FakePush()
    output = []
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】今天没有安排\n🌸 特殊日子预计 2 天后到来',
    ])
    const logs = await logsFor(userId)
    expect(logs).toHaveLength(1)
    expect(logs[0].dedupe_key).toBe('summary:2026-12-15')
    expect(JSON.parse(logs[0].items).keys).toEqual([
      'summary:2026-12-15',
      'period:2026-12-17',
    ])
    expect(output.join('\n')).not.toContain('2026-12-17')
    expect(output.join('\n')).not.toContain('月经')

    const next = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:31:00Z'), next)
    expect(next.sends).toEqual([])
    expect(await logsFor(userId)).toHaveLength(1)
  })

  it('没到汇总时间的人没有周期的查询；用花期关着不查也不发', async () => {
    const notTimeUser = 'u-special-notime'
    await seedClawbot(notTimeUser)
    await setNotify(
      notTimeUser,
      makeNotify({
        summary: { enabled: true, time: '08:00' },
        period: { enabled: true, daysBefore: 2 },
      }),
    )
    await setPeriodItems(notTimeUser)
    await seedPeriodCycles(notTimeUser, validCycles)
    const quietSqls: string[] = []
    const quietFake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T22:00:00Z'), quietFake, {
      DB: createSqlSpyDb(quietSqls),
    })
    expect(periodSqls(quietSqls)).toEqual([])
    expect(quietFake.sends).toEqual([])

    const flowerOffUser = 'u-special-floweroff'
    await seedClawbot(flowerOffUser)
    await setNotify(
      flowerOffUser,
      makeNotify({
        summary: { enabled: false },
        period: { enabled: true, daysBefore: 2 },
      }),
    )
    await setPeriodItems(flowerOffUser, { enabled: false })
    await seedPeriodCycles(flowerOffUser, validCycles)
    const offSqls: string[] = []
    const offFake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), offFake, {
      DB: createSqlSpyDb(offSqls),
    })
    expect(periodSqls(offSqls)).toEqual([])
    expect(offFake.sends).toEqual([])
    expect(await logsFor(flowerOffUser)).toEqual([])
  })

  it('两个人互不串；同点的人合成一次周期查询；没到点的人不查', async () => {
    const user1 = 'u-special-a'
    const user2 = 'u-special-b'
    const user3 = 'u-special-c'
    await seedClawbot(user1)
    await setNotify(
      user1,
      makeNotify({ period: { enabled: true, daysBefore: 2 } }),
    )
    await setPeriodItems(user1)
    await seedPeriodCycles(user1, validCycles)

    await seedClawbot(user2)
    await setNotify(
      user2,
      makeNotify({ period: { enabled: true, daysBefore: 3 } }),
    )
    await setPeriodItems(user2)
    await seedPeriodCycles(user2, otherCycles)

    await seedClawbot(user3)
    await setNotify(
      user3,
      makeNotify({
        summary: { enabled: true, time: '08:00' },
        period: { enabled: true, daysBefore: 2 },
      }),
    )
    await setPeriodItems(user3)
    await seedPeriodCycles(user3, validCycles)

    const sqls: string[] = []
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake, {
      DB: createSqlSpyDb(sqls),
    })
    expect(periodSqls(sqls)).toHaveLength(1)
    const byUser = new Map(
      fake.sends.map((send) => [
        send.kind === 'clawbot' || send.kind === 'serverchan'
          ? send.userId
          : '',
        send.kind === 'clawbot'
          ? send.text
          : send.kind === 'serverchan'
            ? send.title
            : send.text,
      ]),
    )
    expect(byUser.get(user1)).toBe(
      '【小日子】今天没有安排\n🌸 特殊日子预计 2 天后到来',
    )
    expect(byUser.get(user2)).toBe(
      '【小日子】今天没有安排\n🌸 特殊日子预计 3 天后到来',
    )
    expect(byUser.has(user3)).toBe(false)
    expect(fake.sends).toHaveLength(2)
    expect(JSON.parse((await logsFor(user1))[0].items).keys).toContain(
      'period:2026-12-17',
    )
    expect(JSON.parse((await logsFor(user2))[0].items).keys).toContain(
      'period:2026-12-18',
    )
    expect(await logsFor(user3)).toEqual([])
  })

  it('周期记录坏了不影响别人的提醒；只发特殊日子时 kind 是 period', async () => {
    const badUser = 'u-special-bad'
    const goodUser = 'u-special-good'
    await seedClawbot(badUser)
    await setNotify(
      badUser,
      makeNotify({
        summary: { enabled: false },
        period: { enabled: true, daysBefore: 2 },
      }),
    )
    await setPeriodItems(badUser)
    await seedPeriodCycles(badUser, [
      { startDate: '2026-13-40', endDate: '2026-14-50' },
      { startDate: '2026-11-20', endDate: '2026-11-01' },
    ])

    await seedClawbot(goodUser)
    await setNotify(
      goodUser,
      makeNotify({
        summary: { enabled: false },
        period: { enabled: true, daysBefore: 2 },
      }),
    )
    await setPeriodItems(goodUser)
    await seedPeriodCycles(goodUser, validCycles)

    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-14T23:30:00Z'), fake)
    expect(fake.sends).toEqual([
      {
        kind: 'clawbot',
        userId: goodUser,
        text: '【小日子】🌸 特殊日子预计 2 天后到来',
      },
    ])
    expect(await logsFor(badUser)).toEqual([])
    const logs = await logsFor(goodUser)
    expect(logs).toHaveLength(1)
    expect(logs[0].kind).toBe('period')
    expect(logs[0].dedupe_key).toBe('period:2026-12-17')
  })

  it('定时里也带上用户填的多久来一次', async () => {
    const userId = 'u-special-filled'
    await seedClawbot(userId)
    await setNotify(
      userId,
      makeNotify({
        summary: { enabled: false },
        period: { enabled: true, daysBefore: 2 },
      }),
    )
    await setPeriodItems(userId, {
      usualCycleDays: 30,
      usualPeriodDays: 6,
    })
    await seedPeriodCycles(userId, [
      { startDate: '2026-12-01', endDate: '2026-12-05' },
    ])
    const fake = new FakePush()
    await runScheduled(Date.parse('2026-12-28T23:30:00Z'), fake)
    expect(fake.texts()).toEqual([
      '【小日子】🌸 特殊日子预计 2 天后到来',
    ])
    expect((await logsFor(userId))[0].dedupe_key).toBe('period:2026-12-31')
  })
})
