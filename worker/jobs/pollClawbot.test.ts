import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decryptText, encryptText } from '../platform/crypto.ts'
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
import {
  pollClawbot,
  pollClawbotOnce,
  type ChannelRow,
  type PushServiceDeps,
} from '../services/push/service.ts'
import type { FetchLike } from '../services/push/http.ts'
import {
  clawbotSlot,
  runPollClawbot,
  selectClawbotChannels,
  type PollClawbotJobDeps,
} from './pollClawbot.ts'

const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const ILINK_BASE = 'https://ilinkai.weixin.qq.com'
const NOW = Date.UTC(2026, 11, 15, 12, 0, 0)
const MS_PER_MINUTE = 60_000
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
  vi.useRealTimers()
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

function rawTestDb(): Env['DB'] {
  return Reflect.get(env, 'DB') as Env['DB']
}

function db() {
  return createDb(testEnv())
}

function testKey(): Uint8Array {
  const key = getEncryptionKey({ ENCRYPTION_KEY })
  if (!key) throw new Error('测试假密钥应当能解析')
  return key
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

interface ParsedCall {
  token: string
  cursor: string
}

function parseCall(input: string, init?: RequestInit): ParsedCall {
  void input
  const headers = (init?.headers ?? {}) as Record<string, string>
  const auth = headers.Authorization ?? headers.authorization ?? ''
  const token = auth.replace(/^Bearer /, '')
  let cursor = ''
  if (typeof init?.body === 'string') {
    try {
      const parsed: unknown = JSON.parse(init.body)
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'get_updates_buf' in parsed
      ) {
        const raw = (parsed as Record<string, unknown>).get_updates_buf
        if (typeof raw === 'string') cursor = raw
      }
    } catch {
      // 测试里不关心坏正文
    }
  }
  return { token, cursor }
}

function noSpoke(cursor: string): Response {
  return json({ ret: 0, msgs: [], get_updates_buf: cursor })
}

function spokeResponse(
  wxUserId: string,
  contextToken: string,
  cursor: string,
  options: { createTime?: number; text?: string } = {},
): Response {
  return json({
    ret: 0,
    get_updates_buf: cursor,
    msgs: [
      {
        from_user_id: wxUserId,
        create_time_ms: options.createTime ?? NOW - 500,
        context_token: contextToken,
        item_list: [
          {
            type: 1,
            text_item: { text: options.text ?? 'FAKEFRIENDTEXTFORTEST' },
          },
        ],
      },
    ],
  })
}

async function encryptSecret(
  plaintext: string,
  userId: string,
  purpose: string,
): Promise<string> {
  const encrypted = await encryptText(testKey(), plaintext, { userId, purpose })
  if (!encrypted) throw new Error('测试加密失败')
  return encrypted
}

interface SeedOptions {
  id?: string
  userId: string
  username?: string
  role?: 'admin' | 'user'
  provider?: 'clawbot' | 'serverchan'
  state?: string
  enabled?: number
  lastSpokeAt?: string | null
  lastError?: string | null
  cursor?: string | null
  session?: string | null
  sessionPlain?: string | null
  token?: string
  wxUserId?: string
  secretEncrypted?: string
  createdAt?: string
}

interface SeededChannel {
  id: string
  userId: string
  token: string
  wxUserId: string
  sessionPlain: string | null
}

async function seedChannel(options: SeedOptions): Promise<SeededChannel> {
  const userId = options.userId
  const rawUsername = options.username ?? `user_${userId}`
  const username = rawUsername.toLowerCase().replace(/[^a-z0-9_]/g, '_')
  await insertUser(userId, username, options.role)
  const id = options.id ?? newUuidV7()
  const provider = options.provider ?? 'clawbot'
  const token = options.token ?? `FAKETOKEN-${userId}`
  const wxUserId = options.wxUserId ?? `fake-wx-${userId}`
  const sessionPlain = options.sessionPlain ?? `FAKECONTEXT-${userId}`
  const sessionEncrypted =
    options.session === undefined
      ? sessionPlain === null
        ? null
        : await encryptSecret(sessionPlain, userId, 'push:clawbot-session')
      : options.session
  const secretEncrypted =
    options.secretEncrypted ??
    (await encryptSecret(
      JSON.stringify({
        token,
        userId: wxUserId,
        botId: 'fake-bot-id',
        base: ILINK_BASE,
      }),
      userId,
      'push:clawbot',
    ))
  await execSql(
    `INSERT INTO push_channels (
       id, user_id, provider, secret_encrypted, enabled,
       last_success_at, last_error, session_encrypted,
       updates_cursor, last_spoke_at, state, created_at
     ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      userId,
      provider,
      secretEncrypted,
      options.enabled ?? 1,
      options.lastError ?? null,
      sessionEncrypted,
      options.cursor ?? 'cursor-initial',
      options.lastSpokeAt === undefined
        ? new Date(NOW - 1000).toISOString()
        : options.lastSpokeAt,
      options.state ?? 'ok',
      options.createdAt ?? new Date(NOW - 60 * 60_000).toISOString(),
    ],
  )
  return { id, userId, token, wxUserId, sessionPlain }
}

async function clawbotRow(userId: string): Promise<Record<string, unknown>> {
  const rows = await queryAll<Record<string, unknown>>(
    `SELECT * FROM push_channels WHERE user_id = ? AND provider = 'clawbot'`,
    [userId],
  )
  if (!rows[0]) throw new Error('找不到测试频道')
  return rows[0]
}

type StatementLike = ReturnType<Env['DB']['prepare']>

function createFailBatchDb(failUserId: string): Env['DB'] {
  const boundParams = new WeakMap<object, unknown[]>()
  const wrap = (stmt: StatementLike): StatementLike =>
    new Proxy(stmt, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target)
        if (typeof value !== 'function') return value
        if (prop === 'bind') {
          return (...args: unknown[]) => {
            const next = (
              value as (...a: unknown[]) => StatementLike
            ).apply(target, args)
            const wrapped = wrap(next)
            boundParams.set(wrapped, args)
            return wrapped
          }
        }
        return (...args: unknown[]) =>
          (value as (...a: unknown[]) => unknown).apply(target, args)
      },
    }) as StatementLike
  return new Proxy(rawTestDb(), {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (prop === 'prepare') {
        return (sqlText: string) =>
          wrap((value as (sql: string) => StatementLike).call(target, sqlText))
      }
      if (prop === 'batch') {
        return async (statements: StatementLike[]) => {
          const shouldFail = statements.some((stmt) => {
            const params = boundParams.get(stmt)
            return Array.isArray(params) && params.includes(failUserId)
          })
          if (shouldFail) throw new Error('FAKEDBWRITEERRORFORTEST')
          return (value as (s: StatementLike[]) => Promise<unknown>).call(
            target,
            statements,
          )
        }
      }
      return (...args: unknown[]) =>
        (value as (...a: unknown[]) => unknown).apply(target, args)
    },
  }) as Env['DB']
}

function anyRow(userId: string): Promise<Record<string, unknown>> {
  return clawbotRow(userId)
}

function jobDeps(
  fetchImpl: FetchLike,
  overrides: Partial<PollClawbotJobDeps> = {},
): PollClawbotJobDeps {
  return {
    key: testKey(),
    getDb: () => db(),
    fetch: fetchImpl,
    now: () => NOW,
    ...overrides,
  }
}

function countTokens(tokens: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const token of tokens) {
    counts.set(token, (counts.get(token) ?? 0) + 1)
  }
  return counts
}

describe('定时收消息：每次收谁', () => {
  it('平常的 5 分钟里正好收一次：连着跑 10 分钟，每人数一遍都是 2 次', async () => {
    const seeded: SeededChannel[] = []
    for (let i = 0; i < 6; i += 1) {
      seeded.push(
        await seedChannel({
          userId: `u-normal-${i}`,
          lastSpokeAt: new Date(NOW - 1000).toISOString(),
        }),
      )
    }
    const fetched: string[] = []
    const fetchImpl: FetchLike = async (input, init) => {
      const call = parseCall(input, init)
      fetched.push(call.token)
      return noSpoke(call.cursor)
    }
    for (let minute = 0; minute < 10; minute += 1) {
      await runPollClawbot(
        jobDeps(fetchImpl, { now: () => NOW + minute * MS_PER_MINUTE }),
      )
    }
    const counts = countTokens(fetched)
    for (const channel of seeded) {
      expect(counts.get(channel.token), channel.userId).toBe(2)
    }
    expect(fetched).toHaveLength(seeded.length * 2)
  })

  it('停了的每分钟都收：状态 paused 的和满 24 小时没说话的', async () => {
    const paused = await seedChannel({
      userId: 'u-paused',
      state: 'paused',
      lastSpokeAt: new Date(NOW - 1000).toISOString(),
    })
    const old = await seedChannel({
      userId: 'u-old',
      state: 'ok',
      lastSpokeAt: new Date(NOW - 24 * 60 * MS_PER_MINUTE).toISOString(),
    })
    const nearlyOld = await seedChannel({
      userId: 'u-nearly-old',
      state: 'ok',
      lastSpokeAt: new Date(NOW - 23 * 60 * MS_PER_MINUTE).toISOString(),
    })
    const fetched: string[] = []
    const fetchImpl: FetchLike = async (input, init) => {
      const call = parseCall(input, init)
      fetched.push(call.token)
      return noSpoke(call.cursor)
    }
    for (let minute = 0; minute < 3; minute += 1) {
      await runPollClawbot(
        jobDeps(fetchImpl, { now: () => NOW + minute * MS_PER_MINUTE }),
      )
    }
    const counts = countTokens(fetched)
    expect(counts.get(paused.token)).toBe(3)
    expect(counts.get(old.token)).toBe(3)
    expect(counts.get(nearlyOld.token) ?? 0).toBeLessThanOrEqual(1)
  })

  it('断开的、停用的、只绑 Server酱 的不收', async () => {
    await seedChannel({ userId: 'u-broken', state: 'broken' })
    await seedChannel({ userId: 'u-disabled', enabled: 0, state: 'ok' })
    await seedChannel({ userId: 'u-disabled-paused', enabled: 0, state: 'paused' })
    await seedChannel({
      userId: 'u-serverchan',
      provider: 'serverchan',
      state: 'ok',
      secretEncrypted: 'v1.fake.fake',
    })
    let calls = 0
    const fetchImpl: FetchLike = async (input, init) => {
      calls += 1
      return noSpoke(parseCall(input, init).cursor)
    }
    for (let minute = 0; minute < 10; minute += 1) {
      await runPollClawbot(
        jobDeps(fetchImpl, { now: () => NOW + minute * MS_PER_MINUTE }),
      )
    }
    expect(calls).toBe(0)
    expect(output.every((line) => line.startsWith('cron poll picked=0 '))).toBe(
      true,
    )
  })

  it('配好了微信助理时，管理员留下的 ClawBot 行跳过不收；没配好照常收', async () => {
    const admin = await seedChannel({
      userId: 'u-admin-skip',
      role: 'admin',
      id: (() => {
        for (let i = 0; ; i += 1) {
          const candidate = `fake-channel-admin-${i}-00000000`
          if (clawbotSlot(candidate) === 0) return candidate
        }
      })(),
      lastSpokeAt: new Date(NOW - 1000).toISOString(),
    })
    const normal = await seedChannel({
      userId: 'u-normal-keep',
      state: 'paused',
      lastSpokeAt: new Date(NOW - 1000).toISOString(),
    })
    const fetched: string[] = []
    const fetchImpl: FetchLike = async (input, init) => {
      fetched.push(parseCall(input, init).token)
      return noSpoke(parseCall(input, init).cursor)
    }
    await runPollClawbot(jobDeps(fetchImpl, { assistant: true }))
    expect(fetched).toEqual([normal.token])
    expect(admin.userId).toBe('u-admin-skip')

    // 没配好微信助理时，管理员照旧和别人一样收。
    fetched.length = 0
    await runPollClawbot(jobDeps(fetchImpl, { assistant: false }))
    expect(fetched.sort()).toEqual([admin.token, normal.token].sort())
  })

  it('45 个人时每次不超过 10，多跑几轮每个人都收到过', async () => {
    const ids: string[] = []
    for (let i = 0; ids.length < 45; i += 1) {
      const candidate = `fake-channel-slot0-${i}-00000000`
      if (clawbotSlot(candidate) === 0) ids.push(candidate)
    }
    const seeded: SeededChannel[] = []
    for (let i = 0; i < ids.length; i += 1) {
      seeded.push(
        await seedChannel({
          id: ids[i],
          userId: `u-many-${i}`,
          lastSpokeAt: new Date(NOW - 1000).toISOString(),
        }),
      )
    }
    let currentRun: string[] = []
    const fetched: string[] = []
    const fetchImpl: FetchLike = async (input, init) => {
      const call = parseCall(input, init)
      currentRun.push(call.token)
      fetched.push(call.token)
      return noSpoke(call.cursor)
    }
    for (let round = 0; round < 5; round += 1) {
      currentRun = []
      // 5 轮都在第 0 分钟那一格（相隔 5 分钟），每轮收 10 人，正好轮完 45 人。
      await runPollClawbot(
        jobDeps(fetchImpl, {
          now: () => NOW + round * 5 * MS_PER_MINUTE,
        }),
      )
      expect(currentRun.length, `第 ${round + 1} 轮`).toBe(10)
      expect(output[output.length - 1]).toMatch(/^cron poll picked=10 /)
    }
    const counts = countTokens(fetched)
    for (const channel of seeded) {
      expect(counts.get(channel.token) ?? 0, channel.userId).toBeGreaterThanOrEqual(1)
    }
    expect(fetched.length).toBe(50)
  })

  it('停了的超过 10 个时也轮得到，并且先占满名额', async () => {
    const paused: SeededChannel[] = []
    for (let i = 0; i < 25; i += 1) {
      paused.push(
        await seedChannel({
          userId: `u-paused-many-${i}`,
          state: 'paused',
          lastSpokeAt: new Date(NOW - 1000).toISOString(),
        }),
      )
    }
    const normal = await seedChannel({
      id: (() => {
        for (let i = 0; ; i += 1) {
          const candidate = `fake-channel-normal-${i}-00000000`
          if (clawbotSlot(candidate) === 0) return candidate
        }
      })(),
      userId: 'u-normal-behind',
      lastSpokeAt: new Date(NOW - 1000).toISOString(),
    })
    const fetched: string[] = []
    let currentRun = 0
    const fetchImpl: FetchLike = async (input, init) => {
      fetched.push(parseCall(input, init).token)
      currentRun += 1
      return noSpoke(parseCall(input, init).cursor)
    }
    for (let minute = 0; minute < 3; minute += 1) {
      currentRun = 0
      await runPollClawbot(
        jobDeps(fetchImpl, { now: () => NOW + minute * MS_PER_MINUTE }),
      )
      expect(currentRun).toBe(10)
      expect(output[output.length - 1]).toMatch(/^cron poll picked=10 /)
    }
    const counts = countTokens(fetched)
    for (const channel of paused) {
      expect(counts.get(channel.token) ?? 0, channel.userId).toBeGreaterThanOrEqual(1)
    }
    expect(counts.get(normal.token) ?? 0).toBe(0)
  })

  it('10 个人一次运行：量耗时和查库次数；进度没变不写库', async () => {
    for (let i = 0; i < 10; i += 1) {
      await seedChannel({ userId: `u-measure-${i}`, state: 'paused' })
    }
    const counter: DbOperationCounter = {
      prepare: 0,
      bind: 0,
      exec: 0,
      batch: 0,
    }
    const countingDb = createCountingDb(counter)
    let fetchCalls = 0
    const fetchImpl: FetchLike = async (input, init) => {
      fetchCalls += 1
      return noSpoke(parseCall(input, init).cursor)
    }
    const startedAt = performance.now()
    await runPollClawbot(
      jobDeps(fetchImpl, {
        getDb: () => createDb(testEnv({ DB: countingDb })),
      }),
    )
    const elapsedMs = Math.round(performance.now() - startedAt)
    expect(fetchCalls).toBe(10)
    expect(counter.prepare).toBe(1)
    expect(counter.bind).toBe(1)
    expect(counter.exec).toBe(1)
    expect(counter.batch).toBe(0)
    expect(elapsedMs).toBeLessThan(5000)
    vi.restoreAllMocks()
    console.log(
      `MEASURE cron-10 fetch=${fetchCalls} prepare=${counter.prepare} bind=${counter.bind} exec=${counter.exec} batch=${counter.batch} ms=${elapsedMs}`,
    )
  })

  it('一次运行同一把钥匙只 importKey 一次；收消息不解会话标识', async () => {
    for (let i = 0; i < 10; i += 1) {
      await seedChannel({
        userId: `u-import-key-${i}`,
        state: 'paused',
        session: 'v1.bad.bad',
        cursor: `cursor-import-${i}`,
      })
    }
    const importSpy = vi.spyOn(crypto.subtle, 'importKey')
    let fetchCalls = 0
    const fetchImpl: FetchLike = async (input, init) => {
      fetchCalls += 1
      return noSpoke(parseCall(input, init).cursor)
    }
    await runPollClawbot(jobDeps(fetchImpl))
    expect(fetchCalls).toBe(10)
    expect(importSpy).toHaveBeenCalledTimes(1)
  })

  it('选人纯函数：停了的先收，剩下的名额给平常的', async () => {
    const paused = await seedChannel({ userId: 'u-p1', state: 'paused' })
    const normal = await seedChannel({
      id: (() => {
        for (let i = 0; ; i += 1) {
          const candidate = `fake-channel-pure-${i}-00000000`
          if (clawbotSlot(candidate) === 0) return candidate
        }
      })(),
      userId: 'u-n1',
      lastSpokeAt: new Date(NOW - 1000).toISOString(),
    })
    const rows = await queryAll<ChannelRow>(
      `SELECT id, user_id, provider, secret_encrypted, enabled,
              last_success_at, last_error, session_encrypted,
              updates_cursor, last_spoke_at, state, created_at
         FROM push_channels`,
    )
    const selected = selectClawbotChannels(rows, NOW)
    expect(selected.map((row) => row.user_id).sort()).toEqual(
      [paused.userId, normal.userId].sort(),
    )
    expect(selected[0].state).toBe('paused')
    expect(selectClawbotChannels(rows, NOW + MS_PER_MINUTE)).toHaveLength(1)
  })
})

describe('定时收消息：收的时候', () => {
  it('说了话的：状态从停了变回正常，会话标识和时间换新，进度前进', async () => {
    const seeded = await seedChannel({
      userId: 'u-spoke',
      state: 'paused',
      lastError: 'paused',
      cursor: 'cursor-old',
      sessionPlain: 'OLDFAKESESSION0000',
      lastSpokeAt: new Date(NOW - 30 * MS_PER_MINUTE).toISOString(),
    })
    const fetchImpl: FetchLike = async () => {
      return spokeResponse(
        seeded.wxUserId,
        'NEWFAKESESSION0000',
        'cursor-spoke',
        { createTime: NOW - 2000 },
      )
    }
    await runPollClawbot(jobDeps(fetchImpl, { now: () => NOW }))
    const row = await clawbotRow('u-spoke')
    expect(row.state).toBe('ok')
    expect(row.last_error).toBeNull()
    expect(row.updates_cursor).toBe('cursor-spoke')
    expect(row.last_spoke_at).toBe(new Date(NOW - 2000).toISOString())
    expect(
      await decryptText(testKey(), String(row.session_encrypted), {
        userId: 'u-spoke',
        purpose: 'push:clawbot-session',
      }),
    ).toBe('NEWFAKESESSION0000')
    expect(output).toEqual([
      expect.stringMatching(
        /^cron poll picked=1 none=0 spoke=1 rebind=0 failed=0 badKey=0 ms=\d+$/,
      ),
    ])
  })

  it('-14 写成断开', async () => {
    await seedChannel({
      id: (() => {
        for (let i = 0; ; i += 1) {
          const candidate = `fake-channel-rebind-${i}-00000000`
          if (clawbotSlot(candidate) === 0) return candidate
        }
      })(),
      userId: 'u-rebind',
      state: 'ok',
    })
    const fetchImpl: FetchLike = async () =>
      json({ ret: -14, get_updates_buf: 'whatever' })
    await runPollClawbot(jobDeps(fetchImpl))
    const row = await clawbotRow('u-rebind')
    expect(row.state).toBe('broken')
    expect(row.last_error).toBe('needRebind')
    expect(output).toEqual([
      expect.stringMatching(
        /^cron poll picked=1 none=0 spoke=0 rebind=1 failed=0 badKey=0 ms=\d+$/,
      ),
    ])
    // 断开后下一分钟不再收
    output = []
    await runPollClawbot(
      jobDeps(fetchImpl, { now: () => NOW + MS_PER_MINUTE }),
    )
    expect(output[0]).toMatch(/^cron poll picked=0 /)
  })

  it('一个人解不开、断网、挂住 4 秒，别人照样写回；同时在等的不超过 5 个', async () => {
    const bad = await seedChannel({
      userId: 'u-badkey',
      state: 'paused',
      secretEncrypted: 'v1.bad.bad',
    })
    const network = await seedChannel({ userId: 'u-network', state: 'paused' })
    const hanging = await seedChannel({ userId: 'u-hanging', state: 'paused' })
    const ok = await seedChannel({ userId: 'u-ok', state: 'paused' })
    void bad
    const captures: { signal: AbortSignal | null } = { signal: null }
    let startedCount = 0
    let resolveStarted!: () => void
    const allStarted = new Promise<void>((resolve) => {
      resolveStarted = resolve
    })
    const fetchImpl: FetchLike = async (input, init) => {
      const call = parseCall(input, init)
      if (call.token === network.token) {
        startedCount += 1
        if (startedCount === 3) resolveStarted()
        throw new Error('FAKERAWNETWORKERROR')
      }
      if (call.token === hanging.token) {
        startedCount += 1
        if (startedCount === 3) resolveStarted()
        captures.signal = init?.signal ?? null
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('FAKERAWABORTERROR'))
          })
        })
      }
      if (call.token === ok.token) {
        startedCount += 1
        if (startedCount === 3) resolveStarted()
        return spokeResponse(ok.wxUserId, 'NEWFAKESESSIONOK', 'cursor-ok')
      }
      throw new Error('unexpected token')
    }
    vi.useFakeTimers()
    let settled = false
    const jobPromise = runPollClawbot(jobDeps(fetchImpl, { now: () => NOW })).then(
      () => {
        settled = true
      },
    )
    await allStarted
    await vi.advanceTimersByTimeAsync(3999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await jobPromise
    expect(settled).toBe(true)
    expect(captures.signal).not.toBeNull()
    if (captures.signal) {
      expect(captures.signal.aborted).toBe(true)
    }

    expect((await anyRow('u-badkey')).state).toBe('paused')
    expect((await anyRow('u-badkey')).secret_encrypted).toBe('v1.bad.bad')
    expect((await anyRow('u-badkey')).updates_cursor).toBe('cursor-initial')
    expect((await anyRow('u-network')).state).toBe('paused')
    expect((await anyRow('u-network')).updates_cursor).toBe('cursor-initial')
    expect((await anyRow('u-hanging')).state).toBe('paused')
    expect((await anyRow('u-hanging')).updates_cursor).toBe('cursor-initial')
    const okRow = await anyRow('u-ok')
    expect(okRow.state).toBe('ok')
    expect(okRow.updates_cursor).toBe('cursor-ok')
    expect(output).toEqual([
      expect.stringMatching(
        /^cron poll picked=4 none=1 spoke=1 rebind=0 failed=1 badKey=1 ms=\d+$/,
      ),
    ])
  })

  it('同时在等的从不超过 5 个', async () => {
    const seeded: SeededChannel[] = []
    for (let i = 0; i < 10; i += 1) {
      seeded.push(
        await seedChannel({ userId: `u-conc-${i}`, state: 'paused' }),
      )
    }
    let active = 0
    let maxActive = 0
    let started = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let resolveFive!: () => void
    const fiveStarted = new Promise<void>((resolve) => {
      resolveFive = resolve
    })
    const fetchImpl: FetchLike = async (input, init) => {
      const call = parseCall(input, init)
      active += 1
      started += 1
      maxActive = Math.max(maxActive, active)
      if (started === 5) resolveFive()
      await gate
      active -= 1
      return noSpoke(call.cursor)
    }
    const jobPromise = runPollClawbot(jobDeps(fetchImpl))
    await fiveStarted
    expect(active).toBe(5)
    expect(maxActive).toBe(5)
    release()
    await jobPromise
    expect(started).toBe(10)
    expect(maxActive).toBe(5)
    expect(seeded).toHaveLength(10)
  })

  it('网页同时在收，进度不会被盖回旧的', async () => {
    const seeded = await seedChannel({
      userId: 'u-race',
      state: 'paused',
      cursor: 'old',
    })
    let resolveStarted!: () => void
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const cronFetch: FetchLike = async (input, init) => {
      const call = parseCall(input, init)
      if (call.token !== seeded.token) throw new Error('unexpected token')
      resolveStarted()
      await gate
      return noSpoke('cron-old-cursor')
    }
    const webFetch: FetchLike = async (input, init) => {
      const call = parseCall(input, init)
      if (call.token !== seeded.token) throw new Error('unexpected token')
      return noSpoke('web-new-cursor')
    }
    const jobPromise = runPollClawbot(
      jobDeps(cronFetch, { now: () => NOW }),
    )
    await started
    const webDeps: PushServiceDeps = {
      key: testKey(),
      fetch: webFetch,
      now: () => NOW,
      random: () => 1,
    }
    await pollClawbot(db(), 'u-race', webDeps, { timeoutMs: 5000 })
    expect((await clawbotRow('u-race')).updates_cursor).toBe('web-new-cursor')
    release()
    await jobPromise
    expect((await clawbotRow('u-race')).updates_cursor).toBe('web-new-cursor')
  })

  it('网页和定时同时收消息：进度对不上时进度不动，但同一条绑定的新说话补写进去', async () => {
    const seeded = await seedChannel({
      userId: 'u-race-spoke',
      state: 'paused',
      lastError: 'paused',
      cursor: 'c0',
      sessionPlain: 'OLDSESSIONRACE0000',
      lastSpokeAt: new Date(NOW - 60 * MS_PER_MINUTE).toISOString(),
    })
    let resolveStarted!: () => void
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const webFetch: FetchLike = async (input, init) => {
      const call = parseCall(input, init)
      if (call.token !== seeded.token) throw new Error('unexpected token')
      resolveStarted()
      await gate
      return spokeResponse(
        seeded.wxUserId,
        'NEWSESSIONRACE0000',
        'c1',
        { createTime: NOW - 1000 },
      )
    }
    const webPromise = pollClawbotOnce(
      db(),
      'u-race-spoke',
      (await clawbotRow('u-race-spoke')) as unknown as ChannelRow,
      {
        key: testKey(),
        fetch: webFetch,
        now: () => NOW,
        random: () => 1,
      },
      { timeoutMs: 4000 },
    )
    await started
    // 定时那一路先收完空的，把进度推到 c2。
    await execSql(
      `UPDATE push_channels SET updates_cursor = 'c2'
        WHERE id = ? AND user_id = 'u-race-spoke'`,
      [seeded.id],
    )
    release()
    expect(await webPromise).toBe('spoke')
    const row = await clawbotRow('u-race-spoke')
    expect(row.updates_cursor).toBe('c2')
    expect(row.state).toBe('ok')
    expect(row.last_error).toBeNull()
    expect(row.last_spoke_at).toBe(new Date(NOW - 1000).toISOString())
    expect(
      await decryptText(testKey(), String(row.session_encrypted), {
        userId: 'u-race-spoke',
        purpose: 'push:clawbot-session',
      }),
    ).toBe('NEWSESSIONRACE0000')
  })

  it('旧的回应不能把更晚的说话时间和会话标识盖回去，两次都是 0 行不算 spoke', async () => {
    const seeded = await seedChannel({
      userId: 'u-race-older',
      state: 'ok',
      cursor: 'c0',
      sessionPlain: 'LATESESSIONRACE0000',
      lastSpokeAt: new Date(NOW - 500).toISOString(),
    })
    const laterIso = new Date(NOW - 500).toISOString()
    await execSql(
      `UPDATE push_channels SET updates_cursor = 'c2'
        WHERE id = ? AND user_id = 'u-race-older'`,
      [seeded.id],
    )
    const before = await clawbotRow('u-race-older')
    const oldFetch: FetchLike = async () =>
      spokeResponse(
        seeded.wxUserId,
        'OLDSESSIONRACE0000',
        'c1',
        { createTime: NOW - 5000 },
      )
    const outcome = await pollClawbotOnce(
      db(),
      'u-race-older',
      before as unknown as ChannelRow,
      {
        key: testKey(),
        fetch: oldFetch,
        now: () => NOW,
        random: () => 1,
      },
      { timeoutMs: 4000 },
    )
    expect(outcome).toBe('none')
    expect(await clawbotRow('u-race-older')).toEqual(before)
    expect(laterIso).toBe(before.last_spoke_at)
  })

  it('换绑后旧回应说话也不写、不算 spoke', async () => {
    const seeded = await seedChannel({
      userId: 'u-race-rebound',
      state: 'ok',
      cursor: 'c0',
      lastSpokeAt: new Date(NOW - 60 * MS_PER_MINUTE).toISOString(),
    })
    const before = await clawbotRow('u-race-rebound')
    await execSql(
      `UPDATE push_channels SET id = ?, updates_cursor = 'c2'
        WHERE id = ? AND user_id = 'u-race-rebound'`,
      [newUuidV7(), seeded.id],
    )
    const afterRebind = await clawbotRow('u-race-rebound')
    const fetchImpl: FetchLike = async () =>
      spokeResponse(
        seeded.wxUserId,
        'NEWSESSIONREBIND0000',
        'c1',
        { createTime: NOW - 500 },
      )
    const outcome = await pollClawbotOnce(
      db(),
      'u-race-rebound',
      before as unknown as ChannelRow,
      {
        key: testKey(),
        fetch: fetchImpl,
        now: () => NOW,
        random: () => 1,
      },
      { timeoutMs: 4000 },
    )
    expect(outcome).toBe('none')
    expect(await clawbotRow('u-race-rebound')).toEqual(afterRebind)
  })

  it('收到一半他换绑了，旧请求说话也不写坏新的绑定', async () => {
    const seeded = await seedChannel({
      userId: 'u-rebind-mid',
      state: 'paused',
      cursor: 'old-cursor',
      sessionPlain: 'OLDSESSION0000',
      lastSpokeAt: new Date(NOW - 30 * MS_PER_MINUTE).toISOString(),
    })
    let resolveStarted!: () => void
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const fetchImpl: FetchLike = async (input, init) => {
      const call = parseCall(input, init)
      if (call.token !== seeded.token) throw new Error('unexpected token')
      resolveStarted()
      await gate
      return spokeResponse(
        seeded.wxUserId,
        'OLDREPLYCONTEXT0000',
        'old-reply-cursor',
      )
    }
    const jobPromise = runPollClawbot(jobDeps(fetchImpl, { now: () => NOW }))
    await started
    const newId = newUuidV7()
    const newToken = 'FAKENEWTOKEN-AFTER-REBIND'
    const newSecret = await encryptSecret(
      JSON.stringify({
        token: newToken,
        userId: 'fake-wx-new-binding',
        botId: 'fake-bot-id',
        base: ILINK_BASE,
      }),
      'u-rebind-mid',
      'push:clawbot',
    )
    const newSession = await encryptSecret(
      'NEWBINDINGSESSION0000',
      'u-rebind-mid',
      'push:clawbot-session',
    )
    const newSpokeAt = new Date(NOW - 1000).toISOString()
    await execSql(
      `UPDATE push_channels
          SET id = ?, secret_encrypted = ?, session_encrypted = ?,
              updates_cursor = ?, last_spoke_at = ?, state = 'paused',
              last_error = 'paused'
        WHERE id = ? AND user_id = ? AND provider = 'clawbot'`,
      [
        newId,
        newSecret,
        newSession,
        'new-binding-cursor',
        newSpokeAt,
        seeded.id,
        'u-rebind-mid',
      ],
    )
    const before = await clawbotRow('u-rebind-mid')
    release()
    await jobPromise
    expect(await clawbotRow('u-rebind-mid')).toEqual(before)
  })

  it('收到一半他换绑了，旧请求返回 -14 也不写坏新的绑定', async () => {
    const seeded = await seedChannel({
      userId: 'u-rebind-mid-14',
      state: 'paused',
      cursor: 'old-cursor',
    })
    let resolveStarted!: () => void
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const fetchImpl: FetchLike = async (input, init) => {
      const call = parseCall(input, init)
      if (call.token !== seeded.token) throw new Error('unexpected token')
      resolveStarted()
      await gate
      return json({ ret: -14 })
    }
    const jobPromise = runPollClawbot(jobDeps(fetchImpl, { now: () => NOW }))
    await started
    const newId = newUuidV7()
    const newSecret = await encryptSecret(
      JSON.stringify({
        token: 'FAKENEWTOKEN-AFTER-REBIND-14',
        userId: 'fake-wx-new-binding-14',
        botId: 'fake-bot-id',
        base: ILINK_BASE,
      }),
      'u-rebind-mid-14',
      'push:clawbot',
    )
    const newSession = await encryptSecret(
      'NEWBINDINGSESSION1400',
      'u-rebind-mid-14',
      'push:clawbot-session',
    )
    await execSql(
      `UPDATE push_channels
          SET id = ?, secret_encrypted = ?, session_encrypted = ?,
              updates_cursor = ?, state = 'paused', last_error = 'paused'
        WHERE id = ? AND user_id = ? AND provider = 'clawbot'`,
      [
        newId,
        newSecret,
        newSession,
        'new-binding-cursor-14',
        seeded.id,
        'u-rebind-mid-14',
      ],
    )
    const before = await clawbotRow('u-rebind-mid-14')
    release()
    await jobPromise
    expect(await clawbotRow('u-rebind-mid-14')).toEqual(before)
  })

  it('一个人写库抛错，别人照样写回，日志不露错误原文', async () => {
    const throwUser = 'u-write-throw'
    const okUser = 'u-write-ok'
    const throwSeed = await seedChannel({
      userId: throwUser,
      state: 'paused',
      cursor: 'throw-old',
    })
    const okSeed = await seedChannel({
      userId: okUser,
      state: 'paused',
      cursor: 'ok-old',
    })
    const fetchImpl: FetchLike = async (input, init) => {
      const call = parseCall(input, init)
      if (call.token === throwSeed.token) return noSpoke('throw-new')
      if (call.token === okSeed.token) {
        return spokeResponse(okSeed.wxUserId, 'NEWSESSOK0000', 'ok-new')
      }
      throw new Error('unexpected token')
    }
    const flakyDb = createFailBatchDb(throwUser)
    await runPollClawbot(
      jobDeps(fetchImpl, {
        getDb: () => createDb(testEnv({ DB: flakyDb })),
      }),
    )
    expect((await clawbotRow(throwUser)).updates_cursor).toBe('throw-old')
    expect((await clawbotRow(okUser)).updates_cursor).toBe('ok-new')
    expect((await clawbotRow(okUser)).state).toBe('ok')
    expect(output).toHaveLength(1)
    expect(output[0]).toMatch(/^cron poll picked=2 /)
    expect(output[0]).toContain('spoke=1')
    expect(output[0]).toContain('failed=1')
    expect(output.join('\n')).not.toContain('FAKEDBWRITEERRORFORTEST')
  })

  it('断开的不会因为收到消息变好，解不开的库一个字不改', async () => {
    await seedChannel({
      userId: 'u-broken-spoke',
      state: 'broken',
      lastError: 'needRebind',
      sessionPlain: 'OLDSESSIONBROKEN0',
      cursor: 'cursor-broken',
    })
    const brokenRow = await clawbotRow('u-broken-spoke')
    const fetchImpl: FetchLike = async () =>
      spokeResponse(
        'fake-wx-u-broken-spoke',
        'NEWSESSIONBROKEN0000',
        'cursor-broken-new',
      )
    const outcome = await pollClawbotOnce(
      db(),
      'u-broken-spoke',
      brokenRow as unknown as ChannelRow,
      {
        key: testKey(),
        fetch: fetchImpl,
        now: () => NOW,
        random: () => 1,
      },
      { timeoutMs: 4000 },
    )
    expect(outcome).toBe('spoke')
    const after = await clawbotRow('u-broken-spoke')
    expect(after.state).toBe('broken')
    expect(after.last_error).toBe('needRebind')
    expect(after.updates_cursor).toBe('cursor-broken-new')
    expect(after.last_spoke_at).toBe(new Date(NOW - 500).toISOString())

    await seedChannel({
      userId: 'u-bad-direct',
      state: 'ok',
      secretEncrypted: 'v1.bad.bad',
    })
    const badBefore = await clawbotRow('u-bad-direct')
    const badOutcome = await pollClawbotOnce(
      db(),
      'u-bad-direct',
      badBefore as unknown as ChannelRow,
      {
        key: testKey(),
        fetch: fetchImpl,
        now: () => NOW,
        random: () => 1,
      },
      { timeoutMs: 4000 },
    )
    expect(badOutcome).toBe('undecryptable')
    expect(await clawbotRow('u-bad-direct')).toEqual(badBefore)
  })
})

describe('定时收消息：日志', () => {
  it('一次运行只写一行，里面没有用户 id、用户名、令牌、会话标识、消息文字、钥匙', async () => {
    const secretUserId = 'secret-user-id-for-logs'
    const secretUsername = 'secret_username_for_logs'
    const secretToken = 'FAKECLAWBOTTOKEN-SECRET-0001'
    const secretSession = 'FAKECONTEXT-SECRET-0001'
    const secretMessage = 'FAKEFRIENDTEXT-SECRET-0001'
    const secretCursor = 'cursor-secret-0001'
    const secretError = 'FAKERAWNETWORKERROR-SECRET-0001'
    const first = await seedChannel({
      userId: secretUserId,
      username: secretUsername,
      token: secretToken,
      sessionPlain: secretSession,
      state: 'paused',
    })
    const second = await seedChannel({
      userId: 'u-log-failed',
      token: 'FAKETOKEN-LOG-FAILED',
      state: 'paused',
    })
    await seedChannel({
      userId: 'u-log-none',
      token: 'FAKETOKEN-LOG-NONE',
      state: 'paused',
    })
    const fetchImpl: FetchLike = async (input, init) => {
      const call = parseCall(input, init)
      if (call.token === first.token) {
        return spokeResponse(
          first.wxUserId,
          secretSession,
          secretCursor,
          { text: secretMessage },
        )
      }
      if (call.token === 'FAKETOKEN-LOG-FAILED') {
        throw new Error(`${secretError} ${secretToken}`)
      }
      void second
      return noSpoke('cursor-none-secret')
    }
    await runPollClawbot(jobDeps(fetchImpl, { now: () => NOW }))
    expect(output).toHaveLength(1)
    expect(output[0]).toMatch(
      /^cron poll picked=3 none=1 spoke=1 rebind=0 failed=1 badKey=0 ms=\d+$/,
    )
    const all = output.join('\n')
    for (const forbidden of [
      secretUserId,
      secretUsername,
      secretToken,
      secretSession,
      secretMessage,
      secretCursor,
      secretError,
      ENCRYPTION_KEY,
      'FAKECLAWBOTTOKEN',
      'fake-wx-',
      'cursor-none-secret',
    ]) {
      expect(all, `日志里出现了不该出现的：${forbidden}`).not.toContain(forbidden)
    }
  })

  it('没配钥匙只写 cron not configured，不读库也不抛错', async () => {
    let getDbCalls = 0
    let fetchCalls = 0
    await runPollClawbot({
      key: null,
      getDb: () => {
        getDbCalls += 1
        throw new Error('不该建数据库')
      },
      fetch: async () => {
        fetchCalls += 1
        throw new Error('不该发请求')
      },
      now: () => NOW,
    })
    expect(output).toEqual(['cron not configured'])
    expect(getDbCalls).toBe(0)
    expect(fetchCalls).toBe(0)
  })

  it('查库失败只写 cron db error，不带错误原文', async () => {
    const rawError = 'FAKEDBERROR-RAW-SECRET'
    const brokenDb = new Proxy(rawTestDb(), {
      get(target, prop) {
        if (prop === 'prepare') {
          return () => {
            throw new Error(rawError)
          }
        }
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function'
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value
      },
    }) as Env['DB']
    await runPollClawbot({
      key: testKey(),
      getDb: () => createDb(testEnv({ DB: brokenDb })),
      fetch: async () => noSpoke('c'),
      now: () => NOW,
    })
    expect(output).toEqual(['cron db error'])
    expect(output.join('\n')).not.toContain(rawError)
  })
})
