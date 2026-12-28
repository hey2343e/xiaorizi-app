import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encryptText } from './platform/crypto.ts'
import { getEncryptionKey } from './platform/secrets.ts'
import { newUuidV7 } from './platform/id.ts'
import {
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
} from './platform/test-utils.ts'
import type { FetchLike } from './services/push/http.ts'
import cron from './cron.ts'

const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const ILINK_BASE = 'https://ilinkai.weixin.qq.com'
const NOW = Date.UTC(2026, 11, 15, 12, 0, 0)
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

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

async function seedPausedChannel(
  userId: string,
  token: string,
  wxUserId: string,
): Promise<void> {
  await insertUser(
    userId,
    userId.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
  )
  const key = testKey()
  const secret = await encryptText(
    key,
    JSON.stringify({
      token,
      userId: wxUserId,
      botId: 'fake-bot-id',
      base: ILINK_BASE,
    }),
    { userId, purpose: 'push:clawbot' },
  )
  const session = await encryptText(
    key,
    'FAKECONTEXTSESSION0000',
    { userId, purpose: 'push:clawbot-session' },
  )
  if (!secret || !session) throw new Error('测试加密失败')
  await execSql(
    `INSERT INTO push_channels (
       id, user_id, provider, secret_encrypted, enabled,
       last_success_at, last_error, session_encrypted,
       updates_cursor, last_spoke_at, state, created_at
     ) VALUES (?, ?, 'clawbot', ?, 1, NULL, 'paused', ?, ?, ?, 'paused', ?)`,
    [
      newUuidV7(),
      userId,
      secret,
      session,
      'cursor-old',
      new Date(NOW - 30 * 60_000).toISOString(),
      new Date(NOW - 60 * 60_000).toISOString(),
    ],
  )
}

function controller(scheduledTime: number): ScheduledController {
  return {
    scheduledTime,
    cron: '* * * * *',
    noRetry() {},
  } as ScheduledController
}

describe('定时 Worker 入口', () => {
  it('默认导出有 scheduled 和 fetch；fetch 任何请求回 404 且不读库、不碰密钥', async () => {
    expect(typeof cron.scheduled).toBe('function')
    expect(typeof cron.fetch).toBe('function')
    let touched = false
    const guardedEnv = new Proxy({} as Record<string, unknown>, {
      get() {
        touched = true
        throw new Error('fetch 不该读 env')
      },
    }) as unknown as Env
    const res = await cron.fetch(
      new Request('https://example.test/api/push', { method: 'POST' }),
      guardedEnv,
      {} as ExecutionContext,
    )
    expect(res.status).toBe(404)
    expect(touched).toBe(false)
  })

  it('没配钥匙写 cron not configured，不读库、不发请求、不抛错', async () => {
    let dbTouched = false
    const guarded = {} as Record<string, unknown>
    Object.defineProperty(guarded, 'DB', {
      get() {
        dbTouched = true
        throw new Error('没配钥匙不该读库')
      },
      enumerable: true,
    })
    let fetchCalled = false
    vi.stubGlobal('fetch', async () => {
      fetchCalled = true
      throw new Error('没配钥匙不该发请求')
    })
    await cron.scheduled(controller(NOW), guarded as unknown as Env)
    expect(output).toEqual(['cron not configured'])
    expect(dbTouched).toBe(false)
    expect(fetchCalled).toBe(false)
  })

  it('scheduled 用 scheduledTime 挑人，并通过全局 fetch 收消息', async () => {
    const userId = 'u-cron-entry'
    const token = 'FAKECLAWBOTTOKEN-CRON-ENTRY'
    const wxUserId = 'fake-wx-cron-entry'
    await seedPausedChannel(userId, token, wxUserId)
    const fetchCalls: string[] = []
    const fetchImpl: FetchLike = async (input, init) => {
      void input
      const headers = (init?.headers ?? {}) as Record<string, string>
      const auth = headers.Authorization ?? headers.authorization ?? ''
      fetchCalls.push(auth)
      return json({
        ret: 0,
        get_updates_buf: 'cursor-entry-new',
        msgs: [
          {
            from_user_id: wxUserId,
            create_time_ms: NOW - 1000,
            context_token: 'NEWENTRYSESSION0000',
          },
        ],
      })
    }
    vi.stubGlobal('fetch', fetchImpl)
    await cron.scheduled(controller(NOW), testEnv(), {} as ExecutionContext)
    expect(fetchCalls).toEqual([`Bearer ${token}`])
    const rows = await queryAll<Record<string, unknown>>(
      `SELECT * FROM push_channels WHERE user_id = ? AND provider = 'clawbot'`,
      [userId],
    )
    expect(rows[0].state).toBe('ok')
    expect(rows[0].last_error).toBeNull()
    expect(rows[0].updates_cursor).toBe('cursor-entry-new')
    expect(rows[0].last_spoke_at).toBe(new Date(NOW - 1000).toISOString())
    expect(output).toEqual([
      expect.stringMatching(
        /^cron poll picked=1 none=0 spoke=1 rebind=0 failed=0 badKey=0 ms=\d+$/,
      ),
    ])
  })
})
