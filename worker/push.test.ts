import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import app from './index.ts'
import { DEFAULT_NOTIFY } from '../shared/schemas/notify.ts'
import {
  generateSessionToken,
  hashSessionToken,
  sessionCookieName,
} from './auth/session.ts'
import { decryptText } from './platform/crypto.ts'
import { resetClock, setClock } from './platform/clock.ts'
import { getEncryptionKey } from './platform/secrets.ts'
import { newUuidV7 } from './platform/id.ts'
import {
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
} from './platform/test-utils.ts'

const PEPPER = 'p'.repeat(43)
const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const BASE = 'https://example.com'
const NOW = Date.UTC(2026, 11, 15, 12, 0, 0)
const ILINK_BASE = 'https://ilinkai.weixin.qq.com'

// 全部是假密钥/假内容，字面上就能看出只供测试。
const FAKE_TOKEN = 'FAKECLAWBOTTOKENFORTEST0000'
const FAKE_CLAWBOT_USER = 'fake-clawbot-user-id'
const FAKE_BOT_ID = 'fake-clawbot-bot-id'
const FAKE_CONTEXT = 'FAKECONTEXTTOKENFORTEST0000'
const FAKE_SENDKEY = 'SCTFAKEKEYFORTEST0000'
const FAKE_SENDKEY_2 = 'SCTFAKEKEYFORTEST9999'
const FAKE_FRIEND_TEXT = 'FAKEFRIENDMESSAGEONLYFORTEST'
const FAKE_RAW_TEXT = 'FAKERAWWEIXINRESPONSEONLYFORTEST'
const ASSISTANT_URL = 'https://assistant.example/send'
const ASSISTANT_KEY = 'FAKE-ASSISTANT-KEY-FOR-TEST'
const ASSISTANT_ENV = {
  ASSISTANT_SEND_URL: ASSISTANT_URL,
  ASSISTANT_SEND_KEY: ASSISTANT_KEY,
}

const PREFIX = '【小日子】'
const TEST_TEXT = `${PREFIX}这是一条测试，看到就说明能收到提醒`
const FALLBACK_RECOVER = '微信 ClawBot 发不出去了，去跟它说一句话就能恢复。'
const FALLBACK_REBIND = '微信 ClawBot 断开了，去小日子「消息提醒」里重新绑一下。'

interface LooseBody {
  [key: string]: unknown
  status?: string
  result?: string
  via?: string | null
  fellBack?: boolean
  pending?: string
  clawbot: {
    state?: string
    boundAt?: string | null
    lastSpokeAt?: string | null
    remaining?: number
  }
  serverchan: {
    state?: string
    boundAt?: string | null
    last4?: string | null
  }
  push: LooseBody
}

function testEnv(overrides: Record<string, unknown> = {}): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    SESSION_PEPPER: PEPPER,
    ENCRYPTION_KEY,
    ...overrides,
  } as Env
}

// 测试插桩需要包一层原始数据库来统计取回行数/卡住并发；业务代码不走这里。
function rawTestDb(): Env['DB'] {
  return Reflect.get(env, 'DB') as Env['DB']
}

type PreparedStatementLike = ReturnType<Env['DB']['prepare']>

async function createSession(userId: string): Promise<string> {
  const token = generateSessionToken()
  const tokenHash = await hashSessionToken(PEPPER, token)
  await execSql(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?)`,
    [
      newUuidV7(),
      userId,
      tokenHash,
      '2030-01-01T00:00:00.000Z',
      '2026-12-15T00:00:00.000Z',
    ],
  )
  return token
}

function cookieHeader(token: string): string {
  return `${sessionCookieName(new URL(BASE))}=${token}`
}

async function request(
  method: string,
  path: string,
  token: string | null,
  body?: unknown,
  envOverrides: Record<string, unknown> = {},
): Promise<Response> {
  const headers: Record<string, string> = {}
  if (token) headers.cookie = cookieHeader(token)
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    headers.origin = BASE
  }
  const init: RequestInit = { method, headers }
  if (body !== undefined) {
    headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  return app.request(`${BASE}${path}`, init, testEnv(envOverrides))
}

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T
}

type FakeResult =
  | Response
  | Record<string, unknown>
  | Promise<Response | Record<string, unknown>>

interface RecordedCall {
  url: string
  method: string
  headers: Record<string, string>
  body: Record<string, unknown> | null
  form: URLSearchParams | null
  text: string | null
}

class FakePushServer {
  calls: RecordedCall[] = []
  qr: () => FakeResult = () => ({
    qrcode: 'fake-qr-token',
    url: 'https://weixin.qq.com/qr/fake',
  })
  check: (qrcode: string, code: string | null) => FakeResult = () => ({
    status: 'wait',
  })
  updates: (cursor: string) => FakeResult = (cursor) => ({
    ret: 0,
    msgs: [],
    get_updates_buf: cursor,
  })
  sendClawbot: (text: string) => FakeResult = () => ({
    ret: 0,
    message_id: 'fake-message-id',
  })
  serverchan: (form: URLSearchParams) => FakeResult = () => ({
    code: 0,
    message: '',
  })
  assistant: (body: Record<string, unknown> | null) => FakeResult = () => ({
    ok: true,
  })

  fetch: (input: string, init?: RequestInit) => Promise<Response> = async (
    input,
    init,
  ) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const headers = (init?.headers ?? {}) as Record<string, string>
    const rawBody = typeof init?.body === 'string' ? init.body : null
    let body: Record<string, unknown> | null = null
    let form: URLSearchParams | null = null
    if (rawBody !== null) {
      try {
        const parsed: unknown = JSON.parse(rawBody)
        if (typeof parsed === 'object' && parsed !== null) {
          body = parsed as Record<string, unknown>
        }
      } catch {
        form = new URLSearchParams(rawBody)
      }
    }
    this.calls.push({
      url,
      method,
      headers,
      body,
      form,
      text: rawBody,
    })
    if (url.includes('/ilink/bot/get_bot_qrcode')) {
      return this.toResponse(await this.qr())
    }
    if (url.includes('/ilink/bot/get_qrcode_status')) {
      const parsed = new URL(url)
      return this.toResponse(
        await this.check(
          parsed.searchParams.get('qrcode') ?? '',
          parsed.searchParams.get('verify_code'),
        ),
      )
    }
    if (url.includes('/ilink/bot/getupdates')) {
      const cursor =
        typeof body?.get_updates_buf === 'string'
          ? body.get_updates_buf
          : ''
      return this.toResponse(await this.updates(cursor))
    }
    if (url.includes('/ilink/bot/sendmessage')) {
      const msg = body?.msg as { item_list?: Array<{ text_item?: { text?: string } }> }
      const text = msg?.item_list?.[0]?.text_item?.text ?? ''
      return this.toResponse(await this.sendClawbot(text))
    }
    if (url.includes('sctapi.ftqq.com')) {
      return this.toResponse(
        await this.serverchan(new URLSearchParams(rawBody ?? '')),
      )
    }
    if (url === ASSISTANT_URL) {
      return this.toResponse(await this.assistant(body))
    }
    throw new Error('unexpected fake fetch url')
  }

  toResponse(value: unknown): Response {
    if (value instanceof Response) return value
    return new Response(JSON.stringify(value), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }

  clawbotSends(): string[] {
    return this.calls
      .filter((call) => call.url.includes('/ilink/bot/sendmessage'))
      .map((call) => {
        const msg = call.body?.msg as {
          item_list?: Array<{ text_item?: { text?: string } }>
        }
        return msg?.item_list?.[0]?.text_item?.text ?? ''
      })
  }

  serverchanCalls(): URLSearchParams[] {
    return this.calls
      .filter((call) => call.url.includes('sctapi.ftqq.com'))
      .map((call) => call.form ?? new URLSearchParams())
  }

  assistantCalls(): RecordedCall[] {
    return this.calls.filter((call) => call.url === ASSISTANT_URL)
  }
}

let fake: FakePushServer

beforeEach(async () => {
  await prepareDatabase()
  setClock(() => NOW)
  fake = new FakePushServer()
  vi.stubGlobal('fetch', fake.fetch)
  await insertUser('u1', 'alice')
  await insertUser('u2', 'bob')
})

afterEach(() => {
  // 不管测试怎么结束，都把假时钟换回来，免得连累下一条。
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetClock()
})

async function login(userId: string): Promise<string> {
  return createSession(userId)
}

function helloPendingFrom(checkRes: { pending?: string }): string {
  if (!checkRes.pending) throw new Error('check 没有返回 pending')
  return checkRes.pending
}

async function bindClawbot(
  token: string,
  options: {
    check?: (qrcode: string, code: string | null) => FakeResult
    updates?: (cursor: string) => FakeResult
    spokeAt?: number | null
    contextToken?: string | null
  } = {},
): Promise<Record<string, unknown>> {
  fake.qr = () => ({ qrcode: 'fake-qr-token', url: 'https://weixin.qq.com/qr/fake' })
  const qrRes = await request('POST', '/api/push/clawbot/qr', token)
  expect(qrRes.status).toBe(200)
  const qr = await json<{ url: string; pending: string }>(qrRes)
  fake.check =
    options.check ??
    (() => ({
      status: 'confirmed',
      bot_token: FAKE_TOKEN,
      ilink_user_id: FAKE_CLAWBOT_USER,
      ilink_bot_id: FAKE_BOT_ID,
      baseurl: ILINK_BASE,
    }))
  const checkRes = await request('POST', '/api/push/clawbot/check', token, {
    pending: qr.pending,
  })
  const checked = await json<{ status: string; pending?: string }>(checkRes)
  expect(checked.status).toBe('hello')
  fake.updates =
    options.updates ??
    ((cursor) => ({
      ret: 0,
      get_updates_buf: `${cursor}next`,
      msgs: [
        {
          from_user_id: FAKE_CLAWBOT_USER,
          create_time_ms: options.spokeAt === undefined ? NOW - 1000 : options.spokeAt,
          context_token:
            options.contextToken === undefined ? FAKE_CONTEXT : options.contextToken,
          item_list: [{ type: 1, text_item: { text: FAKE_FRIEND_TEXT } }],
        },
      ],
    }))
  const helloRes = await request('POST', '/api/push/clawbot/hello', token, {
    pending: helloPendingFrom(checked),
  })
  expect(helloRes.status).toBe(200)
  return json(helloRes)
}

async function bindServerchan(
  token: string,
  sendKey = FAKE_SENDKEY,
): Promise<Response> {
  return request('PUT', '/api/push/serverchan', token, { sendKey })
}

async function channelRows(userId: string) {
  return queryAll<Record<string, unknown>>(
    `SELECT * FROM push_channels WHERE user_id = ? ORDER BY provider`,
    [userId],
  )
}

async function allChannelRows() {
  return queryAll<Record<string, unknown>>(
    `SELECT * FROM push_channels ORDER BY id`,
  )
}

function createPushLogReadSpy(): {
  db: Env['DB']
  stats: { queries: number; rows: number }
} {
  const stats = { queries: 0, rows: 0 }
  const wrap = (stmt: PreparedStatementLike): PreparedStatementLike =>
    new Proxy(stmt, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target)
        if (typeof value !== 'function') return value
        if (prop === 'bind') {
          return (...args: unknown[]) =>
            wrap(
              (
                value as (
                  ...a: unknown[]
                ) => PreparedStatementLike
              ).apply(target, args),
            )
        }
        if (prop === 'all') {
          return async (...args: unknown[]) => {
            const result = await (
              value as (
                ...a: unknown[]
              ) => Promise<{ results?: unknown[] }>
            ).apply(target, args)
            stats.queries += 1
            stats.rows += result.results?.length ?? 0
            return result
          }
        }
        return (...args: unknown[]) =>
          (value as (...a: unknown[]) => unknown).apply(target, args)
      },
    }) as PreparedStatementLike
  const db = new Proxy(rawTestDb(), {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (prop === 'prepare') {
        return (sqlText: string) => {
          const stmt = (
            value as (sql: string) => PreparedStatementLike
          ).call(target, sqlText)
          if (
            sqlText.includes('FROM push_log') &&
            sqlText.includes('%clawbot%')
          ) {
            return wrap(stmt)
          }
          return stmt
        }
      }
      return (...args: unknown[]) =>
        (value as (...a: unknown[]) => unknown).apply(target, args)
    },
  }) as Env['DB']
  return { db, stats }
}

async function pushLogRows(userId: string) {
  return queryAll<Record<string, unknown>>(
    `SELECT * FROM push_log WHERE user_id = ? ORDER BY created_at, id`,
    [userId],
  )
}

describe('push_channels 迁移与约束（接口层）', () => {
  it('未登录全部 401；ENCRYPTION_KEY 没配时 GET ready=false，其他 503 且不报 500', async () => {
    for (const [method, path, body] of [
      ['GET', '/api/push', undefined],
      ['POST', '/api/push/clawbot/qr', {}],
      ['POST', '/api/push/clawbot/check', { pending: 'x' }],
      ['POST', '/api/push/clawbot/hello', { pending: 'x' }],
      ['POST', '/api/push/clawbot/poll', {}],
      ['PUT', '/api/push/serverchan', { sendKey: FAKE_SENDKEY }],
      ['DELETE', '/api/push/clawbot', undefined],
      ['DELETE', '/api/push/serverchan', undefined],
      ['POST', '/api/push/test', { via: 'auto' }],
    ] as Array<[string, string, unknown]>) {
      const res = await request(method, path, null, body)
      expect(res.status, `${method} ${path} 未登录`).toBe(401)
    }
    const token = await login('u1')
    const getRes = await request('GET', '/api/push', token, undefined, {
      ENCRYPTION_KEY: undefined,
    })
    expect(getRes.status).toBe(200)
    const status = await json(getRes)
    expect(status).toMatchObject({ ready: false })
    for (const [method, path, body] of [
      ['POST', '/api/push/clawbot/qr', {}],
      ['POST', '/api/push/clawbot/check', { pending: 'x' }],
      ['POST', '/api/push/clawbot/hello', { pending: 'x' }],
      ['POST', '/api/push/clawbot/poll', {}],
      ['PUT', '/api/push/serverchan', { sendKey: FAKE_SENDKEY }],
      ['DELETE', '/api/push/clawbot', undefined],
      ['DELETE', '/api/push/serverchan', undefined],
      ['POST', '/api/push/test', { via: 'auto' }],
    ] as Array<[string, string, unknown]>) {
      const res = await request(method, path, token, body, {
        ENCRYPTION_KEY: undefined,
      })
      expect(res.status, `${method} ${path} 未配密钥`).toBe(503)
      expect(await json(res)).toMatchObject({
        error: { message: '服务器还没配好微信推送' },
      })
    }
  })

  it('都没有绑定时 GET 返回 none；删除没有的也算成功且互不影响', async () => {
    const token = await login('u1')
    const res = await request('GET', '/api/push', token)
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({
      ready: true,
      clawbot: {
        state: 'none',
        boundAt: null,
        lastSpokeAt: null,
        remaining: 0,
      },
      serverchan: { state: 'none', boundAt: null, last4: null },
    })
    expect((await request('DELETE', '/api/push/clawbot', token)).status).toBe(200)
    expect((await request('DELETE', '/api/push/serverchan', token)).status).toBe(200)
  })
})

describe('绑 Server酱', () => {
  it('格式不对直接 400，文字和 8.5 节一样，不发请求，原来的不动', async () => {
    const token = await login('u1')
    // 先绑一个好的
    expect((await bindServerchan(token)).status).toBe(200)
    const before = await channelRows('u1')
    const beforeCalls = fake.calls.length
    const cases: Array<[unknown, string]> = [
      [{ sendKey: '' }, '还没填 SendKey'],
      [{}, '还没填 SendKey'],
      [{ sendKey: '   ' }, '还没填 SendKey'],
      [{ sendKey: 'sctpFAKEKEYFORTEST0000' }, '这是 Server酱 Max 的，发不到微信，要 SCT 开头的那种'],
      [{ sendKey: 'scx-FAKEKEYFORTEST0000' }, '这是 Server酱 Max 的，发不到微信，要 SCT 开头的那种'],
      [{ sendKey: 'NOTSCT0000000000000000' }, '不太像，SendKey 是 SCT 开头的一长串，重新复制一遍'],
    ]
    for (const [body, message] of cases) {
      const res = await request('PUT', '/api/push/serverchan', token, body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(await json(res)).toMatchObject({ error: { message } })
    }
    expect(fake.calls.length).toBe(beforeCalls)
    expect(await channelRows('u1')).toEqual(before)
  })

  it('对方说不对（badKey）400 不绑，原来的照常能用', async () => {
    const token = await login('u1')
    expect((await bindServerchan(token, FAKE_SENDKEY)).status).toBe(200)
    const before = await channelRows('u1')
    fake.serverchan = () => ({ code: 40001, message: '[AUTH]错误的Key' })
    const res = await bindServerchan(token, FAKE_SENDKEY_2)
    expect(res.status).toBe(400)
    expect(await json(res)).toMatchObject({
      error: { message: '这个 SendKey 不对，回去重新复制一遍' },
    })
    expect(await channelRows('u1')).toEqual(before)
    const status = await json(await request('GET', '/api/push', token))
    expect(status.serverchan).toMatchObject({
      state: 'ok',
      last4: '0000',
    })
  })

  it('sent / quota / failed 都绑上，返回 push 和 result，存的是密文不是 SendKey', async () => {
    const token = await login('u1')
    const cases: Array<[() => FakeResult, 'sent' | 'quota' | 'failed']> = [
      [() => ({ code: 0, message: 'ok' }), 'sent'],
      [() => ({ code: 40002, message: '次数超过' }), 'quota'],
      [() => ({ code: 500, message: 'boom' }), 'failed'],
      [() => new Response('no', { status: 500 }), 'failed'],
    ]
    for (const [handler, expected] of cases) {
      fake.serverchan = handler
      const res = await bindServerchan(token)
      expect(res.status).toBe(200)
      const body = await json<{ result: string; push: Record<string, unknown> }>(res)
      expect(body.result).toBe(expected)
      expect(body.push).toMatchObject({
        ready: true,
        serverchan: { state: 'ok', boundAt: new Date(NOW).toISOString(), last4: '0000' },
      })
      const calls = fake.serverchanCalls()
      const last = calls[calls.length - 1]
      expect(last.get('title')).toBe(TEST_TEXT)
      expect(last.get('desp')).toBe(TEST_TEXT)
      const row = (await channelRows('u1'))[0]
      expect(String(row.secret_encrypted)).not.toContain(FAKE_SENDKEY)
      expect(String(row.secret_encrypted)).toMatch(/^v1\./)
      const key = getEncryptionKey({ ENCRYPTION_KEY })
      if (!key) throw new Error('测试密钥无效')
      expect(
        await decryptText(key, String(row.secret_encrypted), {
          userId: 'u1',
          purpose: 'push:serverchan',
        }),
      ).toBe(FAKE_SENDKEY)
    }
  })

  it('换 SendKey：新的绑好了才换掉，created_at 是现在，ClawBot 不受影响', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    const clawBefore = (await channelRows('u1')).find(
      (row) => row.provider === 'clawbot',
    )
    await bindServerchan(token, FAKE_SENDKEY)
    setClock(() => NOW + 60_000)
    await bindServerchan(token, FAKE_SENDKEY_2)
    const rows = await channelRows('u1')
    const server = rows.find((row) => row.provider === 'serverchan')
    const claw = rows.find((row) => row.provider === 'clawbot')
    expect(claw).toEqual(clawBefore)
    expect(server?.created_at).toBe(new Date(NOW + 60_000).toISOString())
    const status = await json<{ serverchan: { last4: string } }>(
      await request('GET', '/api/push', token),
    )
    expect(status.serverchan.last4).toBe('9999')
  })
})

describe('绑 ClawBot：二维码、pending、三步', () => {
  it('qr 返回 url/pending/expiresAt，pending 是密文，5 分钟过期', async () => {
    const token = await login('u1')
    const res = await request('POST', '/api/push/clawbot/qr', token)
    expect(res.status).toBe(200)
    const body = await json<{ url: string; pending: string; expiresAt: string }>(res)
    expect(body.url).toBe('https://weixin.qq.com/qr/fake')
    expect(body.expiresAt).toBe(new Date(NOW + 5 * 60_000).toISOString())
    expect(body.pending).toMatch(/^v1\./)
    expect(body.pending).not.toContain('fake-qr-token')
    const key = getEncryptionKey({ ENCRYPTION_KEY })
    if (!key) throw new Error('测试密钥无效')
    const plain = await decryptText(key, body.pending, {
      userId: 'u1',
      purpose: 'push:pending',
    })
    expect(plain).toContain('fake-qr-token')

    // 4 分 59 秒还能用
    setClock(() => NOW + 5 * 60_000 - 1)
    const almost = await request('POST', '/api/push/clawbot/check', token, {
      pending: body.pending,
    })
    expect((await json(almost)).status).toBe('waiting')
    // 到 5 分钟过期
    setClock(() => NOW + 5 * 60_000)
    const expired = await request('POST', '/api/push/clawbot/check', token, {
      pending: body.pending,
    })
    expect(await json(expired)).toEqual({ status: 'expired' })
  })

  it('qr 拿不到返回 502 固定文字，不泄露微信原文', async () => {
    const token = await login('u1')
    fake.qr = () => new Response(`raw ${FAKE_RAW_TEXT} ${FAKE_TOKEN}`, { status: 500 })
    const res = await request('POST', '/api/push/clawbot/qr', token)
    expect(res.status).toBe(502)
    const text = await res.text()
    expect(text).toContain('微信没有给二维码，过一会儿再试')
    expect(text).not.toContain(FAKE_RAW_TEXT)
    expect(text).not.toContain(FAKE_TOKEN)
  })

  it('check 的所有状态：waiting、scanned、needCode、wrongCode、redirect 换 pending、confirmed→hello、expired、failed', async () => {
    const token = await login('u1')
    const qrRes = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/qr', token),
    )
    let pending = qrRes.pending
    const expectCheck = async (
      response: FakeResult,
      expected: string,
      code?: string,
    ) => {
      fake.check = () => response
      const res = await request('POST', '/api/push/clawbot/check', token, {
        pending,
        ...(code === undefined ? {} : { code }),
      })
      expect(res.status).toBe(200)
      const body = await json<{ status: string; pending?: string }>(res)
      expect(body.status).toBe(expected)
      if (body.pending) pending = body.pending
      return body
    }
    await expectCheck({ status: 'wait' }, 'waiting')
    await expectCheck({ status: 'scaned' }, 'scanned')
    await expectCheck({ status: 'need_verifycode' }, 'needCode')
    await expectCheck({ status: 'need_verifycode' }, 'wrongCode', '123456')
    await expectCheck({ status: 'expired' }, 'expired')

    // 重新拿一个，测换地址返回新 pending + waiting
    const freshQr = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/qr', token),
    )
    pending = freshQr.pending
    const pendingBeforeRedirect = pending
    const redirect = await expectCheck(
      { status: 'scaned_but_redirect', redirect_host: 'new.weixin.qq.com' },
      'waiting',
    )
    expect(redirect.pending).not.toBe(pendingBeforeRedirect)
    const key = getEncryptionKey({ ENCRYPTION_KEY })
    if (!key) throw new Error('测试密钥无效')
    const redirectedPlain = await decryptText(key, helloPendingFrom(redirect), {
      userId: 'u1',
      purpose: 'push:pending',
    })
    expect(redirectedPlain).toContain('https://new.weixin.qq.com')

    const hello = await expectCheck(
      {
        status: 'confirmed',
        bot_token: FAKE_TOKEN,
        ilink_user_id: FAKE_CLAWBOT_USER,
        ilink_bot_id: FAKE_BOT_ID,
        baseurl: ILINK_BASE,
      },
      'hello',
    )
    expect(hello.pending).toBeTruthy()
    // hello 那一步的 pending 30 分钟过期
    setClock(() => NOW + 29 * 60_000)
    fake.check = () => ({ status: 'confirmed', bot_token: FAKE_TOKEN, ilink_user_id: FAKE_CLAWBOT_USER })
    const wrongStep = await request('POST', '/api/push/clawbot/check', token, { pending })
    expect(wrongStep.status).toBe(200)
    expect((await json(wrongStep)).status).toBe('expired')
    setClock(() => NOW + 30 * 60_000)
    const helloExpired = await request('POST', '/api/push/clawbot/check', token, { pending })
    expect(await json(helloExpired)).toEqual({ status: 'expired' })

    // failed 状态
    const qr2 = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/qr', token),
    )
    fake.check = () => new Response('bad', { status: 400 })
    const failed = await request('POST', '/api/push/clawbot/check', token, {
      pending: qr2.pending,
    })
    expect(await json(failed)).toEqual({ status: 'failed' })
  })

  it('别人拿去、改过、步骤不对，都当作过期', async () => {
    const tokenA = await login('u1')
    const tokenB = await login('u2')
    const qr = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/qr', tokenA),
    )
    // 乙拿甲的 pending
    fake.check = () => ({ status: 'wait' })
    const byB = await request('POST', '/api/push/clawbot/check', tokenB, {
      pending: qr.pending,
    })
    expect(await json(byB)).toEqual({ status: 'expired' })
    // 改过密文
    const tampered = `${qr.pending.slice(0, -2)}AA`
    const changed = await request('POST', '/api/push/clawbot/check', tokenA, {
      pending: tampered,
    })
    expect(await json(changed)).toEqual({ status: 'expired' })
    // qr 步骤直接叫 hello
    const wrongStep = await request('POST', '/api/push/clawbot/hello', tokenA, {
      pending: qr.pending,
    })
    expect(await json(wrongStep)).toEqual({ status: 'expired' })
  })

  it('hello：没说话不写数据库，带新进度；说了才一条 SQL 换掉旧绑定', async () => {
    const token = await login('u1')
    // 先绑好一个旧的 Server酱，确认换 ClawBot 不动 Server酱
    await bindServerchan(token)
    const serverBefore = (await channelRows('u1')).find(
      (row) => row.provider === 'serverchan',
    )
    const qr = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/qr', token),
    )
    fake.check = () => ({
      status: 'confirmed',
      bot_token: FAKE_TOKEN,
      ilink_user_id: FAKE_CLAWBOT_USER,
      ilink_bot_id: FAKE_BOT_ID,
      baseurl: ILINK_BASE,
    })
    const checked = await json<{ status: string; pending: string }>(
      await request('POST', '/api/push/clawbot/check', token, { pending: qr.pending }),
    )
    expect(checked.status).toBe('hello')
    fake.updates = (cursor) => ({
      ret: 0,
      msgs: [],
      get_updates_buf: cursor === '' ? 'cursor-1' : 'cursor-2',
    })
    const waiting = await json<{ status: string; pending: string }>(
      await request('POST', '/api/push/clawbot/hello', token, {
        pending: checked.pending,
      }),
    )
    expect(waiting.status).toBe('waiting')
    expect(waiting.pending).not.toBe(checked.pending)
    expect((await channelRows('u1')).some((row) => row.provider === 'clawbot')).toBe(false)
    const firstHelloCalls = fake.calls.filter((call) =>
      call.url.includes('/ilink/bot/getupdates'),
    )
    expect(firstHelloCalls).toHaveLength(1)
    expect(firstHelloCalls[0]?.body).toMatchObject({ get_updates_buf: '' })
    // 用带新进度的 pending 再收一次，这次说话了
    fake.updates = () => ({
      ret: 0,
      get_updates_buf: 'cursor-final',
      msgs: [
        {
          from_user_id: FAKE_CLAWBOT_USER,
          create_time_ms: NOW + 20_000,
          context_token: FAKE_CONTEXT,
          item_list: [{ type: 1, text_item: { text: FAKE_FRIEND_TEXT } }],
        },
      ],
    })
    setClock(() => NOW + 10_000)
    const bound = await json<{ status: string; push: Record<string, unknown> }>(
      await request('POST', '/api/push/clawbot/hello', token, {
        pending: waiting.pending,
      }),
    )
    const helloCalls = fake.calls.filter((call) =>
      call.url.includes('/ilink/bot/getupdates'),
    )
    expect(helloCalls).toHaveLength(2)
    // 空结果带回来的新进度存进了 pending，下一次 hello 一定用它。
    expect(helloCalls[1]?.body).toMatchObject({ get_updates_buf: 'cursor-1' })
    expect(bound.status).toBe('bound')
    expect(bound.push).toMatchObject({
      ready: true,
      clawbot: {
        state: 'ok',
        boundAt: new Date(NOW + 10_000).toISOString(),
        lastSpokeAt: new Date(NOW + 10_000).toISOString(),
        remaining: 10,
      },
      serverchan: { state: 'ok', last4: '0000' },
    })
    const rows = await channelRows('u1')
    const claw = rows.find((row) => row.provider === 'clawbot')
    expect(claw).toBeTruthy()
    // 将来的说话时间存成现在
    expect(claw?.last_spoke_at).toBe(new Date(NOW + 10_000).toISOString())
    expect(claw?.updates_cursor).toBe('cursor-final')
    // 会话标识加密存储
    const key = getEncryptionKey({ ENCRYPTION_KEY })
    if (!key) throw new Error('测试密钥无效')
    expect(
      await decryptText(key, String(claw?.session_encrypted), {
        userId: 'u1',
        purpose: 'push:clawbot-session',
      }),
    ).toBe(FAKE_CONTEXT)
    expect(String(claw?.secret_encrypted)).not.toContain(FAKE_TOKEN)
    const cronClaw = await decryptText(key, String(claw?.secret_encrypted), {
      userId: 'u1',
      purpose: 'push:clawbot',
    })
    expect(JSON.parse(String(cronClaw))).toEqual({
      token: FAKE_TOKEN,
      userId: FAKE_CLAWBOT_USER,
      botId: FAKE_BOT_ID,
      base: ILINK_BASE,
    })
    // 旧的 Server酱 原样没动
    expect(rows.find((row) => row.provider === 'serverchan')).toEqual(serverBefore)
  })

  it('换绑：新的扫到了但没说话，旧的照样能发；说了话才换掉', async () => {
    const token = await login('u1')
    const first = await bindClawbot(token)
    expect(first.status).toBe('bound')
    const oldRow = (await channelRows('u1')).find(
      (row) => row.provider === 'clawbot',
    )
    // 拿新二维码并确认，但不说话
    const qr = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/qr', token),
    )
    fake.check = () => ({
      status: 'confirmed',
      bot_token: 'NEWFAKETOKENFORTEST0000',
      ilink_user_id: 'new-fake-user',
      ilink_bot_id: 'new-bot',
      baseurl: ILINK_BASE,
    })
    const checked = await json<{ status: string; pending: string }>(
      await request('POST', '/api/push/clawbot/check', token, { pending: qr.pending }),
    )
    fake.updates = () => ({
      ret: 0,
      msgs: [
        {
          from_user_id: 'new-fake-user',
          create_time_ms: NOW,
          context_token: 'new-context',
        },
      ],
      get_updates_buf: 'next',
    })
    // 先看此刻旧的还能发（直接发测试 via clawbot）
    fake.sendClawbot = () => ({ ret: 0, message_id: 'ok-msg' })
    const testRes = await json<{ result: string }>(
      await request('POST', '/api/push/test', token, { via: 'clawbot' }),
    )
    expect(testRes.result).toBe('sent')
    const oldAfterSend = (await channelRows('u1')).find(
      (r) => r.provider === 'clawbot',
    )
    expect(oldAfterSend?.id).toBe(oldRow?.id)
    expect(oldAfterSend?.last_success_at).toBe(new Date(NOW).toISOString())
    // 新绑定还没说话，旧的仍在
    expect(checked.status).toBe('hello')
    expect((await channelRows('u1')).find((r) => r.provider === 'clawbot')).toEqual(oldAfterSend)
    // 说了话才换掉
    setClock(() => NOW + 20_000)
    const bound = await json<{ status: string }>(
      await request('POST', '/api/push/clawbot/hello', token, {
        pending: checked.pending,
      }),
    )
    expect(bound.status).toBe('bound')
    const newRow = (await channelRows('u1')).find(
      (row) => row.provider === 'clawbot',
    )
    expect(newRow?.id).not.toBe(oldRow?.id)
    expect(newRow?.created_at).toBe(new Date(NOW + 20_000).toISOString())
    expect(newRow?.updates_cursor).toBe('next')
    expect(newRow?.last_spoke_at).toBe(new Date(NOW).toISOString())
    const key = getEncryptionKey({ ENCRYPTION_KEY })
    if (!key) throw new Error('测试密钥无效')
    expect(
      await decryptText(key, String(newRow?.session_encrypted), {
        userId: 'u1',
        purpose: 'push:clawbot-session',
      }),
    ).toBe('new-context')
    expect(await channelRows('u1')).toHaveLength(1)
  })

  it('同时 hello 只留一行', async () => {
    const token = await login('u1')
    const qr = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/qr', token),
    )
    fake.check = () => ({
      status: 'confirmed',
      bot_token: FAKE_TOKEN,
      ilink_user_id: FAKE_CLAWBOT_USER,
      ilink_bot_id: FAKE_BOT_ID,
      baseurl: ILINK_BASE,
    })
    const checked = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/check', token, { pending: qr.pending }),
    )
    fake.updates = () => ({
      ret: 0,
      get_updates_buf: 'next',
      msgs: [
        {
          from_user_id: FAKE_CLAWBOT_USER,
          create_time_ms: NOW,
          context_token: FAKE_CONTEXT,
        },
      ],
    })
    const [a, b] = await Promise.all([
      request('POST', '/api/push/clawbot/hello', token, { pending: checked.pending }),
      request('POST', '/api/push/clawbot/hello', token, { pending: checked.pending }),
    ])
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect(await channelRows('u1')).toHaveLength(1)
  })

  it('同一个 pending 两个请求同时到：只写一次，后到的回绑好了但不覆盖 cursor、会话和时间', async () => {
    const token = await login('u1')
    const qr = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/qr', token),
    )
    fake.check = () => ({
      status: 'confirmed',
      bot_token: FAKE_TOKEN,
      ilink_user_id: FAKE_CLAWBOT_USER,
      ilink_bot_id: FAKE_BOT_ID,
      baseurl: ILINK_BASE,
    })
    const checked = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/check', token, { pending: qr.pending }),
    )
    const gates: Array<() => void> = []
    let reached = 0
    let firstReached: (() => void) | null = null
    const firstArrived = new Promise<void>((resolve) => {
      firstReached = resolve
    })
    let bothReached: (() => void) | null = null
    const both = new Promise<void>((resolve) => {
      bothReached = resolve
    })
    fake.updates = () =>
      new Promise((resolve) => {
        reached += 1
        const index = reached
        gates.push(() =>
          resolve({
            ret: 0,
            get_updates_buf: index === 1 ? 'cursor-first' : 'cursor-second',
            msgs: [
              {
                from_user_id: FAKE_CLAWBOT_USER,
                create_time_ms: index === 1 ? NOW - 3000 : NOW + 9000,
                context_token: index === 1 ? 'context-first' : 'context-second',
              },
            ],
          }),
        )
        if (index === 1) firstReached?.()
        if (index === 2) bothReached?.()
      })
    const first = request('POST', '/api/push/clawbot/hello', token, {
      pending: checked.pending,
    })
    await firstArrived
    expect(reached).toBe(1)
    setClock(() => NOW + 10_000)
    const second = request('POST', '/api/push/clawbot/hello', token, {
      pending: checked.pending,
    })
    await both
    expect(gates).toHaveLength(2)

    const logs: unknown[][] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args)
    })
    gates[0]!()
    const firstRes = await first
    expect(firstRes.status).toBe(200)
    expect(await json(firstRes)).toMatchObject({ status: 'bound' })
    gates[1]!()
    const secondRes = await second
    expect(secondRes.status).toBe(200)
    expect(await json(secondRes)).toMatchObject({ status: 'bound' })
    expect(JSON.stringify(logs)).not.toContain(FAKE_TOKEN)

    const rows = await channelRows('u1')
    expect(rows).toHaveLength(1)
    const row = rows[0]!
    expect(row.id).toMatch(/^bind-[0-9a-f]{64}$/)
    expect(String(row.id)).not.toContain(FAKE_TOKEN)
    expect(row.updates_cursor).toBe('cursor-first')
    expect(row.last_spoke_at).toBe(new Date(NOW - 3000).toISOString())
    expect(row.created_at).toBe(new Date(NOW).toISOString())
    const key = getEncryptionKey({ ENCRYPTION_KEY })
    if (!key) throw new Error('测试密钥无效')
    expect(
      await decryptText(key, String(row.session_encrypted), {
        userId: 'u1',
        purpose: 'push:clawbot-session',
      }),
    ).toBe('context-first')
  })

  it('同一个 pending 先后来：第二个回绑好了，但 cursor、会话和时间都不变', async () => {
    const token = await login('u1')
    const qr = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/qr', token),
    )
    fake.check = () => ({
      status: 'confirmed',
      bot_token: FAKE_TOKEN,
      ilink_user_id: FAKE_CLAWBOT_USER,
      ilink_bot_id: FAKE_BOT_ID,
      baseurl: ILINK_BASE,
    })
    const checked = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/check', token, { pending: qr.pending }),
    )
    fake.updates = () => ({
      ret: 0,
      get_updates_buf: 'cursor-first',
      msgs: [
        {
          from_user_id: FAKE_CLAWBOT_USER,
          create_time_ms: NOW - 3000,
          context_token: 'context-first',
        },
      ],
    })
    const first = await json<{ status: string; push: LooseBody }>(
      await request('POST', '/api/push/clawbot/hello', token, {
        pending: checked.pending,
      }),
    )
    expect(first.status).toBe('bound')
    const before = (await channelRows('u1'))[0]!
    expect(before.updates_cursor).toBe('cursor-first')

    setClock(() => NOW + 10_000)
    fake.updates = () => ({
      ret: 0,
      get_updates_buf: 'cursor-second',
      msgs: [
        {
          from_user_id: FAKE_CLAWBOT_USER,
          create_time_ms: NOW + 9000,
          context_token: 'context-second',
        },
      ],
    })
    const second = await json<{ status: string; push: LooseBody }>(
      await request('POST', '/api/push/clawbot/hello', token, {
        pending: checked.pending,
      }),
    )
    expect(second.status).toBe('bound')
    expect(second.push.clawbot.boundAt).toBe(
      new Date(NOW).toISOString(),
    )
    expect(await channelRows('u1')).toEqual([before])
    const key = getEncryptionKey({ ENCRYPTION_KEY })
    if (!key) throw new Error('测试密钥无效')
    expect(
      await decryptText(key, String(before.session_encrypted), {
        userId: 'u1',
        purpose: 'push:clawbot-session',
      }),
    ).toBe('context-first')
  })

  it('hello 超时保留旧进度；空结果的新进度一定存下来给下一次用', async () => {
    const token = await login('u1')
    const qr = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/qr', token),
    )
    fake.check = () => ({
      status: 'confirmed',
      bot_token: FAKE_TOKEN,
      ilink_user_id: FAKE_CLAWBOT_USER,
      ilink_bot_id: FAKE_BOT_ID,
      baseurl: ILINK_BASE,
    })
    const checked = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/check', token, { pending: qr.pending }),
    )
    const updatesStarted = deferred()
    fake.updates = () => {
      updatesStarted.resolve()
      return new Promise<Response>(() => {})
    }
    vi.useFakeTimers()
    try {
      const helloPromise = request('POST', '/api/push/clawbot/hello', token, {
        pending: checked.pending,
      })
      await updatesStarted.promise
      await vi.advanceTimersByTimeAsync(38_000)
      const timedOut = await helloPromise
      expect(timedOut.status).toBe(200)
      expect(await json(timedOut)).toEqual({
        status: 'waiting',
        pending: checked.pending,
      })
    } finally {
      vi.useRealTimers()
    }
    const timeoutCalls = fake.calls.filter((call) =>
      call.url.includes('/ilink/bot/getupdates'),
    )
    expect(timeoutCalls).toHaveLength(1)
    expect(timeoutCalls[0]?.body).toMatchObject({ get_updates_buf: '' })

    fake.updates = (cursor) => ({
      ret: 0,
      msgs: [],
      get_updates_buf: cursor === '' ? 'cursor-after-timeout' : 'cursor-final',
    })
    const waiting = await json<{ status: string; pending: string }>(
      await request('POST', '/api/push/clawbot/hello', token, {
        pending: checked.pending,
      }),
    )
    expect(waiting.status).toBe('waiting')
    expect(waiting.pending).not.toBe(checked.pending)
    fake.updates = (cursor) => {
      expect(cursor).toBe('cursor-after-timeout')
      return {
        ret: 0,
        msgs: [
          {
            from_user_id: FAKE_CLAWBOT_USER,
            create_time_ms: NOW,
            context_token: FAKE_CONTEXT,
          },
        ],
        get_updates_buf: 'cursor-bound',
      }
    }
    const bound = await json<{ status: string }>(
      await request('POST', '/api/push/clawbot/hello', token, {
        pending: waiting.pending,
      }),
    )
    expect(bound.status).toBe('bound')
  })
})

import { nowMs } from './platform/clock.ts'
import { createDb } from './platform/db.ts'
import {
  deliver,
  pollClawbot,
  type PushServiceDeps,
} from './services/push/service.ts'
import { runReminderJob } from './jobs/reminders.ts'

function serviceDeps(overrides: Partial<PushServiceDeps> = {}): PushServiceDeps {
  return {
    key: getEncryptionKey({ ENCRYPTION_KEY }),
    fetch: fake.fetch,
    now: nowMs,
    random: () => 305_419_896,
    ...overrides,
  }
}

function db() {
  return createDb(testEnv())
}

function deferred<T = void>(): {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

async function deliverOne(
  overrides: {
    userId?: string
    title?: string
    lines?: string[]
    kind?: 'summary' | 'test'
    dedupeKey?: string
    via?: 'auto' | 'clawbot' | 'serverchan'
  } = {},
) {
  return deliver(
    db(),
    {
      userId: overrides.userId ?? 'u1',
      title: overrides.title ?? '标题',
      lines: overrides.lines ?? ['第一行'],
      kind: overrides.kind ?? 'summary',
      dedupeKey: overrides.dedupeKey ?? 'summary:2026-12-15',
      via: overrides.via ?? 'clawbot',
    },
    serviceDeps(),
  )
}

describe('GET 状态、收一次消息 pollClawbot', () => {
  it('旧发送请求在换绑后回来，不写坏新的 ClawBot 绑定：成功、-14、-2、没确认、失败', async () => {
    const token = await login('u1')
    const cases: Array<{
      name: string
      response: Record<string, unknown>
      expectedStatus: 'sent' | 'failed'
      expectedError: string
    }> = [
      {
        name: '成功',
        response: { ret: 0, message_id: 'old-message' },
        expectedStatus: 'sent',
        expectedError: 'null',
      },
      {
        name: '-14',
        response: { ret: -14 },
        expectedStatus: 'failed',
        expectedError: 'needRebind',
      },
      {
        name: '-2',
        response: { ret: -2 },
        expectedStatus: 'failed',
        expectedError: 'paused',
      },
      {
        name: '没确认',
        response: {},
        expectedStatus: 'failed',
        expectedError: 'unconfirmed',
      },
      {
        name: '失败',
        response: { ret: -1 },
        expectedStatus: 'failed',
        expectedError: 'failed',
      },
    ]
    for (const item of cases) {
      await bindClawbot(token)
      const oldRow = (await channelRows('u1')).find(
        (r) => r.provider === 'clawbot',
      )
      const started = deferred()
      const gate = deferred()
      const hangingFetch = async (
        input: string,
        init?: RequestInit,
      ): Promise<Response> => {
        if (String(input).includes('/ilink/bot/sendmessage')) {
          started.resolve()
          await gate.promise
          return new Response(JSON.stringify(item.response), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return fake.fetch(input, init)
      }
      const pending = deliver(
        db(),
        {
          userId: 'u1',
          title: '旧请求',
          lines: ['旧正文'],
          kind: 'summary',
          dedupeKey: `old-${item.name}`,
          via: 'clawbot',
        },
        serviceDeps({ fetch: hangingFetch }),
      )
      await started.promise
      await bindClawbot(token)
      const newRow = (await channelRows('u1')).find(
        (r) => r.provider === 'clawbot',
      )
      expect(newRow?.id, item.name).not.toBe(oldRow?.id)
      gate.resolve()
      await pending
      const after = (await channelRows('u1')).find(
        (r) => r.provider === 'clawbot',
      )
      expect(after, item.name).toEqual(newRow)
      const log = (await pushLogRows('u1')).find(
        (r) => r.dedupe_key === `old-${item.name}`,
      )
      expect(log?.status, item.name).toBe(item.expectedStatus)
      expect(String(log?.error), item.name).toBe(item.expectedError)
    }
  })

  it('旧发送返回停了，但发到一半他刚说了话，不写回停了', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    const started = deferred()
    const gate = deferred()
    const hangingFetch = async (
      input: string,
      init?: RequestInit,
    ): Promise<Response> => {
      if (String(input).includes('/ilink/bot/sendmessage')) {
        started.resolve()
        await gate.promise
        return new Response(JSON.stringify({ ret: -2 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return fake.fetch(input, init)
    }
    const pending = deliver(
      db(),
      {
        userId: 'u1',
        title: '旧请求',
        lines: ['旧正文'],
        kind: 'summary',
        dedupeKey: 'old-paused-while-spoke',
        via: 'clawbot',
      },
      serviceDeps({ fetch: hangingFetch }),
    )
    await started.promise
    setClock(() => NOW + 10_000)
    fake.updates = () => ({
      ret: 0,
      get_updates_buf: 'cursor-spoke',
      msgs: [
        {
          from_user_id: FAKE_CLAWBOT_USER,
          create_time_ms: NOW + 9000,
          context_token: 'FAKECONTEXTSPOKE0000',
        },
      ],
    })
    await request('POST', '/api/push/clawbot/poll', token)
    const afterPoll = (await channelRows('u1')).find(
      (r) => r.provider === 'clawbot',
    )
    expect(afterPoll?.state).toBe('ok')
    gate.resolve()
    await pending
    const after = (await channelRows('u1')).find(
      (r) => r.provider === 'clawbot',
    )
    expect(after?.state).toBe('ok')
    expect(after?.last_error).toBeNull()
    expect(after?.last_spoke_at).toBe(afterPoll?.last_spoke_at)
    expect(after?.updates_cursor).toBe('cursor-spoke')
  })

  it('旧 SendKey 的失败请求回来，不写坏新的 Server酱 绑定', async () => {
    const token = await login('u1')
    await bindServerchan(token, FAKE_SENDKEY)
    const oldRow = (await channelRows('u1')).find(
      (r) => r.provider === 'serverchan',
    )
    const started = deferred()
    const gate = deferred()
    const hangingFetch = async (
      input: string,
      init?: RequestInit,
    ): Promise<Response> => {
      if (String(input).includes('sctapi.ftqq.com')) {
        started.resolve()
        await gate.promise
        return new Response(
          JSON.stringify({ code: 40001, message: '[AUTH]FAKEBADKEY' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return fake.fetch(input, init)
    }
    const pending = deliver(
      db(),
      {
        userId: 'u1',
        title: '旧请求',
        lines: ['旧正文'],
        kind: 'summary',
        dedupeKey: 'old-serverchan-badkey',
        via: 'serverchan',
      },
      serviceDeps({ fetch: hangingFetch }),
    )
    await started.promise
    setClock(() => NOW + 1000)
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    const rebind = await bindServerchan(token, FAKE_SENDKEY_2)
    expect(rebind.status).toBe(200)
    const newRow = (await channelRows('u1')).find(
      (r) => r.provider === 'serverchan',
    )
    expect(newRow?.id).not.toBe(oldRow?.id)
    gate.resolve()
    await pending
    const after = (await channelRows('u1')).find(
      (r) => r.provider === 'serverchan',
    )
    expect(after).toEqual(newRow)
  })

  it('旧收消息请求回来是 -14，不写坏新的 ClawBot 绑定', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    const oldRow = (await channelRows('u1')).find(
      (r) => r.provider === 'clawbot',
    )
    const started = deferred()
    const gate = deferred()
    const hangingFetch = async (
      input: string,
      init?: RequestInit,
    ): Promise<Response> => {
      if (String(input).includes('/ilink/bot/getupdates')) {
        started.resolve()
        await gate.promise
        return new Response(JSON.stringify({ ret: -14 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return fake.fetch(input, init)
    }
    const pending = pollClawbot(
      db(),
      'u1',
      serviceDeps({ fetch: hangingFetch }),
      { timeoutMs: 60_000 },
    )
    await started.promise
    await bindClawbot(token)
    const newRow = (await channelRows('u1')).find(
      (r) => r.provider === 'clawbot',
    )
    expect(newRow?.id).not.toBe(oldRow?.id)
    gate.resolve()
    await pending
    const after = (await channelRows('u1')).find(
      (r) => r.provider === 'clawbot',
    )
    expect(after).toEqual(newRow)
  })

  it('解除绑定以后才回来的旧请求，不写回任何东西', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    const started = deferred()
    const gate = deferred()
    const hangingFetch = async (
      input: string,
      init?: RequestInit,
    ): Promise<Response> => {
      if (String(input).includes('/ilink/bot/sendmessage')) {
        started.resolve()
        await gate.promise
        return new Response(JSON.stringify({ ret: -14 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return fake.fetch(input, init)
    }
    const pending = deliver(
      db(),
      {
        userId: 'u1',
        title: '旧请求',
        lines: ['旧正文'],
        kind: 'summary',
        dedupeKey: 'old-after-delete',
        via: 'clawbot',
      },
      serviceDeps({ fetch: hangingFetch }),
    )
    await started.promise
    expect(
      (await request('DELETE', '/api/push/clawbot', token)).status,
    ).toBe(200)
    gate.resolve()
    await pending
    expect(await channelRows('u1')).toEqual([])
  })

  it('条数用完算 paused；说话后 poll 改回 ok、条数重新数、会话标识更新、进度前进', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    fake.sendClawbot = () => ({ ret: 0, message_id: 'ok-msg' })
    for (let i = 0; i < 10; i += 1) {
      const res = await deliverOne({ dedupeKey: `summary:${i}` })
      expect(res.status).toBe('sent')
    }
    let status = await json<LooseBody>(await request('GET', '/api/push', token))
    expect(status.clawbot).toMatchObject({ state: 'paused', remaining: 0 })
    expect(status.clawbot.lastSpokeAt).toBe(new Date(NOW - 1000).toISOString())

    // 满 24 小时也 paused
    setClock(() => NOW + 24 * 60 * 60_000)
    status = await json<LooseBody>(await request('GET', '/api/push', token))
    expect(status.clawbot.state).toBe('paused')

    // 说话以后 state 变 ok，lastSpokeAt 更新、剩余条数重新 10
    setClock(() => NOW + 24 * 60 * 60_000 + 10_000)
    const spokeAt = NOW + 24 * 60 * 60_000 + 5_000
    fake.updates = () => ({
      ret: 0,
      get_updates_buf: 'cursor-new',
      msgs: [
        {
          from_user_id: FAKE_CLAWBOT_USER,
          create_time_ms: spokeAt,
          context_token: 'NEWFAKECONTEXT0000',
          item_list: [{ type: 1, text_item: { text: FAKE_FRIEND_TEXT } }],
        },
      ],
    })
    const polled = json<LooseBody>(
      await request('POST', '/api/push/clawbot/poll', token),
    )
    status = await polled
    expect(status.clawbot).toMatchObject({
      state: 'ok',
      lastSpokeAt: new Date(spokeAt).toISOString(),
      remaining: 10,
    })
    const row = (await channelRows('u1')).find((r) => r.provider === 'clawbot')
    expect(row?.updates_cursor).toBe('cursor-new')
    expect(row?.last_error).toBeNull()
    const key = getEncryptionKey({ ENCRYPTION_KEY })
    if (!key) throw new Error('测试密钥无效')
    expect(
      await decryptText(key, String(row?.session_encrypted), {
        userId: 'u1',
        purpose: 'push:clawbot-session',
      }),
    ).toBe('NEWFAKECONTEXT0000')
  })

  it('没说话只更新进度；-14 变 broken；超时算没说话', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    const before = (await channelRows('u1')).find((r) => r.provider === 'clawbot')
    fake.updates = (cursor) => ({ ret: 0, msgs: [], get_updates_buf: `${cursor}2` })
    const waiting = await json<LooseBody>(
      await request('POST', '/api/push/clawbot/poll', token),
    )
    expect(waiting.clawbot.state).toBe('ok')
    const after = (await channelRows('u1')).find((r) => r.provider === 'clawbot')
    expect(after?.updates_cursor).toBe('next2')
    expect(after?.session_encrypted).toBe(before?.session_encrypted)
    expect(after?.last_spoke_at).toBe(before?.last_spoke_at)

    // 超时（对方不理会取消信号）算没说话，不改状态
    const fetchStarted = deferred()
    const hangingDeps = serviceDeps({
      fetch: async (input, init) => {
        if (String(input).includes('/ilink/bot/getupdates')) {
          fetchStarted.resolve()
          return new Promise<Response>(() => {})
        }
        return fake.fetch(input, init)
      },
    })
    vi.useFakeTimers()
    try {
      const promise = pollClawbot(db(), 'u1', hangingDeps, { timeoutMs: 500 })
      await fetchStarted.promise
      await vi.advanceTimersByTimeAsync(500)
      const status = await promise
      expect(status.clawbot.state).toBe('ok')
    } finally {
      vi.useRealTimers()
    }
    const afterTimeout = (await channelRows('u1')).find(
      (r) => r.provider === 'clawbot',
    )
    expect(afterTimeout?.updates_cursor).toBe('next2')

    // -14 断开
    fake.updates = () => ({ ret: -14 })
    const broken = await json<LooseBody>(
      await request('POST', '/api/push/clawbot/poll', token),
    )
    expect(broken.clawbot.state).toBe('broken')
  })

  it('同时收消息，进度不倒退：写回时带上拿到时的进度，条件不满足就不写', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    let firstCalledResolve = () => {}
    const firstCalled = new Promise<void>((resolve) => {
      firstCalledResolve = resolve
    })
    let releaseFirstResolve = () => {}
    const releaseFirst = new Promise<void>((resolve) => {
      releaseFirstResolve = resolve
    })
    let updateCount = 0
    fake.updates = async (cursor) => {
      updateCount += 1
      if (updateCount === 1) {
        firstCalledResolve()
        expect(cursor).toBe('next')
        await releaseFirst
        return { ret: 0, msgs: [], get_updates_buf: 'cursor-first-old' }
      }
      return { ret: 0, msgs: [], get_updates_buf: 'cursor-second-new' }
    }
    const p1 = pollClawbot(db(), 'u1', serviceDeps(), { timeoutMs: 500 })
    await firstCalled
    const p2 = pollClawbot(db(), 'u1', serviceDeps(), { timeoutMs: 500 })
    await p2
    releaseFirstResolve()
    await p1
    const row = (await channelRows('u1')).find((r) => r.provider === 'clawbot')
    expect(row?.updates_cursor).toBe('cursor-second-new')
  })

  it('说话以后发了几条从 push_log 数：ClawBot sent/unconfirmed 都算，后来改用 Server酱 发成的也算，旧 [] 能读', async () => {
    const token = await login('u1')
    const bound = await bindClawbot(token)
    expect(bound.status).toBe('bound')
    const insertLog = async (
      id: string,
      createdAt: string,
      status: string,
      items: string,
    ) => {
      await execSql(
        `INSERT INTO push_log (id, user_id, kind, dedupe_key, status, items, created_at)
         VALUES (?, 'u1', 'summary', ?, ?, ?, ?)`,
        [id, `k-${id}`, status, items, createdAt],
      )
    }
    // 说话前的行不算
    await insertLog(
      'old',
      new Date(NOW - 5000).toISOString(),
      'sent',
      JSON.stringify({ keys: ['k'], tried: [{ via: 'clawbot', result: 'sent' }] }),
    )
    // 旧空数组能读
    await insertLog('legacy', new Date(NOW - 4000).toISOString(), 'failed', '[]')
    // 说话后：sent 算
    await insertLog(
      's1',
      new Date(NOW - 500).toISOString(),
      'sent',
      JSON.stringify({ keys: ['k'], tried: [{ via: 'clawbot', result: 'sent' }] }),
    )
    // unconfirmed + 后来 Server酱 sent 也算
    await insertLog(
      's2',
      new Date(NOW - 400).toISOString(),
      'sent',
      JSON.stringify({
        keys: ['k'],
        tried: [
          { via: 'clawbot', result: 'unconfirmed' },
          { via: 'serverchan', result: 'sent' },
        ],
      }),
    )
    // 只有 Server酱 sent 不算 ClawBot 的条数
    await insertLog(
      's3',
      new Date(NOW - 300).toISOString(),
      'sent',
      JSON.stringify({ keys: ['k'], tried: [{ via: 'serverchan', result: 'sent' }] }),
    )
    // ClawBot failed 没送到也不算
    await insertLog(
      's4',
      new Date(NOW - 200).toISOString(),
      'failed',
      JSON.stringify({ keys: ['k'], tried: [{ via: 'clawbot', result: 'failed' }] }),
    )
    const status = await json<LooseBody>(await request('GET', '/api/push', token))
    expect(status.clawbot.remaining).toBe(8)
    expect(status.clawbot.state).toBe('ok')
  })

  it('只取说话之后的发送记录：3000 条旧记录不取，结果照旧；没说过话不查', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    const insert = (i: number, createdAt: string) =>
      rawTestDb().prepare(
        `INSERT INTO push_log (id, user_id, kind, dedupe_key, status, items, created_at)
         VALUES (?, 'u1', 'summary', ?, 'sent', ?, ?)`,
      ).bind(
        `old-${i}`,
        `old-key-${i}`,
        JSON.stringify({
          keys: [`old-key-${i}`],
          tried: [{ via: 'clawbot', result: 'sent' }],
        }),
        createdAt,
      )
    const oldStatements: PreparedStatementLike[] = []
    for (let i = 0; i < 3000; i += 1) {
      oldStatements.push(
        insert(i, new Date(NOW - 10 * 60_000 - i * 1000).toISOString()),
      )
    }
    for (let start = 0; start < oldStatements.length; start += 100) {
      await rawTestDb().batch(oldStatements.slice(start, start + 100))
    }
    for (const [i, offset] of [500, 400].entries()) {
      await insert(3000 + i, new Date(NOW - offset).toISOString()).run()
    }

    const spy = createPushLogReadSpy()
    const startedAt = performance.now()
    const status = await json<LooseBody>(
      await request('GET', '/api/push', token, undefined, {
        DB: spy.db,
      }),
    )
    const elapsedMs = performance.now() - startedAt
    expect(status.clawbot).toMatchObject({ state: 'ok', remaining: 8 })
    expect(spy.stats.queries).toBe(1)
    expect(spy.stats.rows).toBe(2)
    expect(elapsedMs).toBeLessThan(5000)

    // 没说过话时完全不查 push_log
    await execSql(
      `UPDATE push_channels SET last_spoke_at = NULL
        WHERE user_id = 'u1' AND provider = 'clawbot'`,
    )
    const noSpokeSpy = createPushLogReadSpy()
    await request('GET', '/api/push', token, undefined, { DB: noSpokeSpy.db })
    expect(noSpokeSpy.stats.queries).toBe(0)
    expect(noSpokeSpy.stats.rows).toBe(0)
  })

  it('broken 收到消息还是 broken，错误说明不清掉，进度和最后说话时间照常更新', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await execSql(
      `UPDATE push_channels SET state = 'broken', last_error = 'needRebind'
        WHERE user_id = 'u1' AND provider = 'clawbot'`,
    )
    setClock(() => NOW + 60_000)
    const spokeAt = NOW + 55_000
    fake.updates = () => ({
      ret: 0,
      get_updates_buf: 'cursor-after-broken',
      msgs: [
        {
          from_user_id: FAKE_CLAWBOT_USER,
          create_time_ms: spokeAt,
          context_token: 'FAKECONTEXTBROKEN0000',
        },
      ],
    })
    const status = await json<LooseBody>(
      await request('POST', '/api/push/clawbot/poll', token),
    )
    expect(status.clawbot.state).toBe('broken')
    const row = (await channelRows('u1')).find(
      (r) => r.provider === 'clawbot',
    )
    expect(row?.state).toBe('broken')
    expect(row?.last_error).toBe('needRebind')
    expect(row?.updates_cursor).toBe('cursor-after-broken')
    expect(row?.last_spoke_at).toBe(new Date(spokeAt).toISOString())
    const key = getEncryptionKey({ ENCRYPTION_KEY })
    if (!key) throw new Error('测试密钥无效')
    expect(
      await decryptText(key, String(row?.session_encrypted), {
        userId: 'u1',
        purpose: 'push:clawbot-session',
      }),
    ).toBe('FAKECONTEXTBROKEN0000')
  })

  it('Server酱 状态：ok/broken；解密失败（钥匙换过）都算 broken 不报 500', async () => {
    const token = await login('u1')
    await bindServerchan(token)
    let status = await json<LooseBody>(await request('GET', '/api/push', token))
    expect(status.serverchan).toMatchObject({ state: 'ok', last4: '0000' })

    // badKey 后 broken
    fake.serverchan = () => ({ code: 40001, message: '[AUTH]错误的Key' })
    await deliverOne({ via: 'serverchan', dedupeKey: 'summary:badkey' })
    status = await json<LooseBody>(await request('GET', '/api/push', token))
    expect(status.serverchan.state).toBe('broken')

    // 换钥匙后解密失败当 broken
    const otherKey = 'QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkI='
    const wrongKeyRes = await request('GET', '/api/push', token, undefined, {
      ENCRYPTION_KEY: otherKey,
    })
    expect(wrongKeyRes.status).toBe(200)
    const wrongStatus = await json<LooseBody>(wrongKeyRes)
    expect(wrongStatus.serverchan).toMatchObject({ state: 'broken', last4: null })
  })
})

describe('deliver 发送、去重、自动改用 Server酱、写回状态', () => {
  it('发以前先写 pending；成功改 sent，items 记 tried，更新 last_success_at', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    let sawPending = false
    fake.sendClawbot = () => ({ ret: 0, message_id: 'msg-1' })
    const originalFetch = fake.fetch
    fake.fetch = async (input, init) => {
      if (String(input).includes('/ilink/bot/sendmessage')) {
        const rows = await queryAll<{ status: string; items: string }>(
          `SELECT status, items FROM push_log WHERE user_id = 'u1' AND dedupe_key = 'summary:one'`,
        )
        expect(rows).toHaveLength(1)
        expect(rows[0].status).toBe('pending')
        expect(JSON.parse(rows[0].items)).toEqual({
          keys: ['summary:one'],
          tried: [],
        })
        sawPending = true
      }
      return originalFetch(input, init)
    }
    const res = await deliverOne({ dedupeKey: 'summary:one' })
    expect(sawPending).toBe(true)
    expect(res).toEqual({ status: 'sent', via: 'clawbot', fellBack: false, error: null })
    const logs = await pushLogRows('u1')
    expect(logs).toHaveLength(1)
    expect(logs[0].status).toBe('sent')
    expect(JSON.parse(String(logs[0].items))).toEqual({
      keys: ['summary:one'],
      tried: [{ via: 'clawbot', result: 'sent' }],
    })
    expect(logs[0].error).toBeNull()
    const row = (await channelRows('u1')).find((r) => r.provider === 'clawbot')
    expect(row?.last_success_at).toBe(new Date(NOW).toISOString())
    expect(row?.last_error).toBeNull()
  })

  it('同一个 dedupeKey：pending/sent/skipped 都是 duplicate；failed 里有 unconfirmed 也不重发', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    fake.sendClawbot = () => ({ ret: 0, message_id: 'msg-1' })
    await deliverOne({ dedupeKey: 'summary:a' })
    fake.sendClawbot = () => ({ ret: 0, message_id: 'msg-2' })
    const dup = await deliverOne({ dedupeKey: 'summary:a' })
    expect(dup.status).toBe('duplicate')
    expect(fake.clawbotSends()).toHaveLength(1)

    const seed = async (dedupeKey: string, status: string, items: string) => {
      await execSql(
        `INSERT INTO push_log (id, user_id, kind, dedupe_key, status, items, created_at)
         VALUES (?, 'u1', 'summary', ?, ?, ?, ?)`,
        [newUuidV7(), dedupeKey, status, items, new Date(NOW).toISOString()],
      )
    }
    await seed('k-pending', 'pending', '[]')
    await seed('k-skipped', 'skipped', '[]')
    await seed(
      'k-unconfirmed',
      'failed',
      JSON.stringify({
        keys: ['k-unconfirmed'],
        tried: [{ via: 'clawbot', result: 'unconfirmed' }],
      }),
    )
    for (const key of ['k-pending', 'k-skipped', 'k-unconfirmed']) {
      const res = await deliverOne({ dedupeKey: key })
      expect(res.status, key).toBe('duplicate')
    }
    expect(fake.clawbotSends()).toHaveLength(1)
  })

  it('确定没送到的 failed 可以重来，一条带条件的 UPDATE 抢；旧的 [] 也能重来', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await execSql(
      `INSERT INTO push_log (id, user_id, kind, dedupe_key, status, items, error, created_at)
       VALUES ('failed-row', 'u1', 'summary', 'k-retry', 'failed', ?, 'failed', ?)`,
      [
        JSON.stringify({
          keys: ['k-retry'],
          tried: [{ via: 'clawbot', result: 'failed' }],
        }),
        new Date(NOW - 60_000).toISOString(),
      ],
    )
    fake.sendClawbot = () => ({ ret: 0, message_id: 'msg-retry' })
    const res = await deliverOne({ dedupeKey: 'k-retry' })
    expect(res.status).toBe('sent')
    const rows = await pushLogRows('u1')
    expect(rows).toHaveLength(1)
    expect(rows[0].id).toBe('failed-row')
    expect(rows[0].status).toBe('sent')
    expect(rows[0].created_at).toBe(new Date(NOW).toISOString())

    await execSql(
      `INSERT INTO push_log (id, user_id, kind, dedupe_key, status, items, created_at)
       VALUES ('legacy-row', 'u1', 'summary', 'k-legacy', 'failed', '[]', ?)`,
      [new Date(NOW).toISOString()],
    )
    const legacy = await deliverOne({ dedupeKey: 'k-legacy' })
    expect(legacy.status).toBe('sent')
  })

  it('两个请求同时用同一个 dedupeKey 只发一次', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    fake.sendClawbot = async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      return { ret: 0, message_id: 'msg-once' }
    }
    const [a, b] = await Promise.all([
      deliverOne({ dedupeKey: 'summary:race' }),
      deliverOne({ dedupeKey: 'summary:race' }),
    ])
    const statuses = [a.status, b.status].sort()
    expect(statuses).toEqual(['duplicate', 'sent'])
    expect(fake.clawbotSends()).toHaveLength(1)
    expect(await pushLogRows('u1')).toHaveLength(1)
  })

  it('auto：ClawBot 没绑/停了/断开直接用 Server酱，不去试 ClawBot', async () => {
    const token = await login('u1')
    await bindServerchan(token)
    // 没绑 ClawBot
    fake.serverchan = () => ({ code: 0 })
    let res = await deliverOne({ dedupeKey: 'k1', via: 'auto' })
    expect(res).toMatchObject({ status: 'sent', via: 'serverchan', fellBack: false })
    expect(fake.clawbotSends()).toHaveLength(0)

    // ClawBot 停了
    await bindClawbot(token)
    await execSql(
      `UPDATE push_channels SET state = 'paused' WHERE user_id = 'u1' AND provider = 'clawbot'`,
    )
    res = await deliverOne({ dedupeKey: 'k2', via: 'auto' })
    expect(res).toMatchObject({ status: 'sent', via: 'serverchan', fellBack: true })
    expect(fake.clawbotSends()).toHaveLength(0)
    const row2 = await pushLogRows('u1')
    expect(
      JSON.parse(String(row2.find((r) => r.dedupe_key === 'k2')?.items)).tried,
    ).toEqual([{ via: 'serverchan', result: 'sent' }])

    // ClawBot 断开
    await execSql(
      `UPDATE push_channels SET state = 'broken' WHERE user_id = 'u1' AND provider = 'clawbot'`,
    )
    res = await deliverOne({ dedupeKey: 'k3', via: 'auto' })
    expect(res).toMatchObject({ status: 'sent', via: 'serverchan', fellBack: true })
    expect(fake.clawbotSends()).toHaveLength(0)
  })

  it('auto：ClawBot paused/needRebind/failed/unconfirmed 马上改用 Server酱，状态按结果写回', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await bindServerchan(token)
    const cases: Array<{
      clawResponse: unknown
      expectedResult: string
      expectedState: string
      expectedTried: unknown[]
    }> = [
      {
        clawResponse: { ret: -2 },
        expectedResult: 'sent',
        expectedState: 'paused',
        expectedTried: [
          { via: 'clawbot', result: 'paused' },
          { via: 'serverchan', result: 'sent' },
        ],
      },
      {
        clawResponse: { ret: -14 },
        expectedResult: 'sent',
        expectedState: 'broken',
        expectedTried: [
          { via: 'clawbot', result: 'needRebind' },
          { via: 'serverchan', result: 'sent' },
        ],
      },
      {
        clawResponse: { ret: -1 },
        expectedResult: 'sent',
        expectedState: 'ok',
        expectedTried: [
          { via: 'clawbot', result: 'failed' },
          { via: 'serverchan', result: 'sent' },
        ],
      },
      {
        clawResponse: {},
        expectedResult: 'sent',
        expectedState: 'ok',
        expectedTried: [
          { via: 'clawbot', result: 'unconfirmed' },
          { via: 'serverchan', result: 'sent' },
        ],
      },
    ]
    let index = 0
    for (const item of cases) {
      await execSql(
        `UPDATE push_channels SET state = 'ok', last_error = NULL WHERE user_id = 'u1' AND provider = 'clawbot'`,
      )
      fake.sendClawbot = () => item.clawResponse as Record<string, unknown>
      fake.serverchan = () => ({ code: 0 })
      const res = await deliverOne({ dedupeKey: `k-${index}`, via: 'auto' })
      index += 1
      expect(res.status).toBe(item.expectedResult)
      expect(res.via).toBe('serverchan')
      expect(res.fellBack).toBe(true)
      const row = (await channelRows('u1')).find((r) => r.provider === 'clawbot')
      expect(row?.state).toBe(item.expectedState)
      const log = (await pushLogRows('u1')).find(
        (r) => r.dedupe_key === `k-${index - 1}`,
      )
      expect(JSON.parse(String(log?.items)).tried).toEqual(item.expectedTried)
    }
  })

  it('auto：ClawBot 发不出去且没有 Server酱 就是没发出去；error 只写短词', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    fake.sendClawbot = () => ({ ret: -1, errmsg: FAKE_RAW_TEXT })
    const res = await deliverOne({ dedupeKey: 'k-fail', via: 'auto' })
    expect(res.status).toBe('failed')
    expect(res.via).toBe('clawbot')
    expect(res.error).toBe('failed')
    const log = (await pushLogRows('u1'))[0]
    expect(log.status).toBe('failed')
    expect(String(log.error)).toBe('failed')
    expect(String(log.items)).not.toContain(FAKE_RAW_TEXT)
  })

  it('只试指定的那一种：via=clawbot 不换 Server酱，via=serverchan 不试 ClawBot', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await bindServerchan(token)
    fake.sendClawbot = () => ({ ret: -2 })
    fake.serverchan = () => ({ code: 0 })
    const onlyClaw = await deliverOne({ dedupeKey: 'k-only-claw', via: 'clawbot' })
    expect(onlyClaw.status).toBe('failed')
    expect(fake.serverchanCalls()).toHaveLength(1) // 只有绑定时那一次
    expect(fake.clawbotSends()).toHaveLength(1)

    fake.sendClawbot = () => ({ ret: 0, message_id: 'ok' })
    fake.serverchan = () => ({ code: 40002, message: '次数超过' })
    const onlyServer = await deliverOne({ dedupeKey: 'k-only-server', via: 'serverchan' })
    expect(onlyServer.status).toBe('quota')
    expect(onlyServer.via).toBe('serverchan')
    expect(onlyServer.fellBack).toBe(false)
    expect(fake.clawbotSends()).toHaveLength(1)
  })

  it('快满时带提示：放不下时正文留前面完整条数，提示完整放最后且不算进还有 N 条', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    fake.sendClawbot = () => ({ ret: 0, message_id: 'ok-msg' })
    for (let i = 0; i < 8; i += 1) {
      const res = await deliverOne({
        title: `消息${i}`,
        lines: [],
        dedupeKey: `summary:near-${i}`,
      })
      expect(res.status).toBe('sent')
    }
    const nearHint = '（还能再发 1 条，回我一个字就能接着收）'
    const title = '标题'
    const maxBodyWithHint =
      1500 - PREFIX.length - 1 - nearHint.length
    // 正文自己放得下（去掉提示后不超过 1500），但加上提示和换行就超了。
    const longLine = '字'.repeat(maxBodyWithHint - title.length - 1 + 1)
    const res = await deliverOne({
      title,
      lines: [longLine],
      dedupeKey: 'summary:near-long',
    })
    expect(res.status).toBe('sent')
    const sends = fake.clawbotSends()
    const last = sends[sends.length - 1]
    expect(last).toBe(
      `${PREFIX}${title}\n还有 1 条，打开小日子看\n${nearHint}`,
    )
    expect(last.endsWith(`\n${nearHint}`)).toBe(true)
  })

  it('Server酱 quota/limited/failed 临时的，不改 state；badKey 变 broken；成功清 last_error', async () => {
    const token = await login('u1')
    await bindServerchan(token)
    fake.serverchan = () => ({ code: 40002, message: '次数超过' })
    let res = await deliverOne({ via: 'serverchan', dedupeKey: 'k-q' })
    expect(res.status).toBe('quota')
    let row = (await channelRows('u1'))[0]
    expect(row.state).toBe('ok')
    expect(row.last_error).toBe('quota')

    fake.serverchan = () => new Response('rate', { status: 429 })
    res = await deliverOne({ via: 'serverchan', dedupeKey: 'k-l' })
    expect(res.status).toBe('failed')
    row = (await channelRows('u1'))[0]
    expect(row.state).toBe('ok')
    expect(row.last_error).toBe('limited')

    fake.serverchan = () => new Response('oops', { status: 500 })
    res = await deliverOne({ via: 'serverchan', dedupeKey: 'k-f' })
    expect(res.status).toBe('failed')
    row = (await channelRows('u1'))[0]
    expect(row.state).toBe('ok')

    fake.serverchan = () => ({ code: 0 })
    res = await deliverOne({ via: 'serverchan', dedupeKey: 'k-ok' })
    expect(res.status).toBe('sent')
    row = (await channelRows('u1'))[0]
    expect(row.state).toBe('ok')
    expect(row.last_error).toBeNull()
    expect(row.last_success_at).toBe(new Date(NOW).toISOString())

    fake.serverchan = () => ({ code: 40001, message: '[AUTH]错误的Key' })
    res = await deliverOne({ via: 'serverchan', dedupeKey: 'k-bad' })
    expect(res.status).toBe('failed')
    row = (await channelRows('u1'))[0]
    expect(row.state).toBe('broken')
  })

  it('解密失败（钥匙换过）只这一次失败，不写坏数据库，不泄露密文或原文', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await bindServerchan(token)
    const before = await channelRows('u1')
    const otherKey = 'QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkI='
    const key2 = getEncryptionKey({ ENCRYPTION_KEY: otherKey })
    const res = await deliver(
      db(),
      {
        userId: 'u1',
        title: '标题',
        lines: ['正文'],
        kind: 'summary',
        dedupeKey: 'k-wrong-key',
        via: 'auto',
      },
      serviceDeps({ key: key2 }),
    )
    expect(res.status).toBe('failed')
    expect(await channelRows('u1')).toEqual(before)
    expect(JSON.stringify(res)).not.toContain(FAKE_TOKEN)
    expect(JSON.stringify(res)).not.toContain(FAKE_SENDKEY)
  })

  it('用另一把合格的钥匙调 GET、发送、收消息、测试，整张 push_channels 逐字不变；换回来还能发', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await bindServerchan(token)
    const beforeText = JSON.stringify(await allChannelRows())
    const beforeRows = await channelRows('u1')
    const otherKey = 'QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkI='
    const key2 = getEncryptionKey({ ENCRYPTION_KEY: otherKey })
    const unchanged = async (label: string) => {
      expect(JSON.stringify(await allChannelRows()), label).toBe(beforeText)
    }

    const getRes = await request('GET', '/api/push', token, undefined, {
      ENCRYPTION_KEY: otherKey,
    })
    expect(getRes.status).toBe(200)
    const wrong = await json<LooseBody>(getRes)
    expect(wrong.clawbot).toMatchObject({
      state: 'broken',
      remaining: 0,
      lastSpokeAt: new Date(NOW - 1000).toISOString(),
    })
    expect(wrong.serverchan).toMatchObject({ state: 'broken', last4: null })
    await unchanged('GET')

    const sendRes = await deliver(
      db(),
      {
        userId: 'u1',
        title: '标题',
        lines: ['正文'],
        kind: 'summary',
        dedupeKey: 'k-wrong-key-all',
        via: 'auto',
      },
      serviceDeps({ key: key2 }),
    )
    expect(sendRes.status).toBe('failed')
    await unchanged('发送')

    const polled = await pollClawbot(db(), 'u1', serviceDeps({ key: key2 }), {
      timeoutMs: 500,
    })
    expect(polled.clawbot.state).toBe('broken')
    await unchanged('收消息')

    const testRes = await request(
      'POST',
      '/api/push/test',
      token,
      { via: 'auto' },
      { ENCRYPTION_KEY: otherKey },
    )
    expect(testRes.status).toBe(200)
    expect((await json(testRes)).result).toBe('failed')
    await unchanged('测试')

    // 换回对的钥匙马上恢复，还能发
    const restored = await json<LooseBody>(
      await request('GET', '/api/push', token),
    )
    expect(restored.clawbot.state).toBe('ok')
    expect(restored.serverchan).toMatchObject({ state: 'ok', last4: '0000' })
    expect(await channelRows('u1')).toEqual(beforeRows)
    setClock(() => NOW + 12_000)
    fake.sendClawbot = () => ({ ret: 0, message_id: 'ok-msg' })
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    const okRes = await request('POST', '/api/push/test', token, {
      via: 'auto',
    })
    expect(okRes.status).toBe(200)
    expect((await json(okRes)).result).toBe('sent')
  })

  it('只发 Server酱 时不解 ClawBot 的；只发 ClawBot 时不解 Server酱，坏密文也不写库', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await bindServerchan(token)
    await execSql(
      `UPDATE push_channels SET secret_encrypted = 'v1.bad.bad'
        WHERE user_id = 'u1' AND provider = 'clawbot'`,
    )
    const clawBefore = (await channelRows('u1')).find(
      (r) => r.provider === 'clawbot',
    )
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    const onlyServer = await deliverOne({
      userId: 'u1',
      via: 'serverchan',
      dedupeKey: 'k-only-server-lazy',
    })
    expect(onlyServer).toMatchObject({
      status: 'sent',
      via: 'serverchan',
    })
    expect(
      (await channelRows('u1')).find((r) => r.provider === 'clawbot'),
    ).toEqual(clawBefore)

    const token2 = await login('u2')
    await bindClawbot(token2)
    await bindServerchan(token2)
    await execSql(
      `UPDATE push_channels SET secret_encrypted = 'v1.bad.bad'
        WHERE user_id = 'u2' AND provider = 'serverchan'`,
    )
    const serverBefore = (await channelRows('u2')).find(
      (r) => r.provider === 'serverchan',
    )
    fake.sendClawbot = () => ({ ret: 0, message_id: 'ok-msg' })
    const onlyClaw = await deliverOne({
      userId: 'u2',
      via: 'clawbot',
      dedupeKey: 'k-only-claw-lazy',
    })
    expect(onlyClaw).toMatchObject({ status: 'sent', via: 'clawbot' })
    expect(
      (await channelRows('u2')).find((r) => r.provider === 'serverchan'),
    ).toEqual(serverBefore)
  })

  it('有拦词：不发，记 failed、error=banned', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await bindServerchan(token)
    const callsBefore = fake.calls.length
    const res = await deliverOne({
      title: '今天：月经提醒',
      dedupeKey: 'k-banned',
      via: 'auto',
    })
    expect(res).toMatchObject({ status: 'failed', error: 'banned' })
    expect(fake.calls.length).toBe(callsBefore)
    const log = (await pushLogRows('u1'))[0]
    expect(log.status).toBe('failed')
    expect(log.error).toBe('banned')
    expect(String(log.items)).not.toContain('月经')
  })
})

describe('改用 Server酱 时正文最后多带一句', () => {
  it('停了、没发成、分不清送到没有、没有会话标识都带第一句', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await bindServerchan(token)
    const cases: Array<{
      name: string
      prepare: () => Promise<void>
      clawResponse?: unknown
    }> = [
      {
        name: '状态是停了',
        prepare: async () => {
          await execSql(
            `UPDATE push_channels SET state = 'paused', last_error = 'paused'
              WHERE user_id = 'u1' AND provider = 'clawbot'`,
          )
        },
      },
      {
        name: '发的时候返回停了',
        prepare: async () => {
          await execSql(
            `UPDATE push_channels SET state = 'ok', last_error = NULL
              WHERE user_id = 'u1' AND provider = 'clawbot'`,
          )
        },
        clawResponse: { ret: -2 },
      },
      {
        name: '没发成',
        prepare: async () => {
          await execSql(
            `UPDATE push_channels SET state = 'ok', last_error = NULL
              WHERE user_id = 'u1' AND provider = 'clawbot'`,
          )
        },
        clawResponse: { ret: -1 },
      },
      {
        name: '分不清送到没有',
        prepare: async () => {
          await execSql(
            `UPDATE push_channels SET state = 'ok', last_error = NULL
              WHERE user_id = 'u1' AND provider = 'clawbot'`,
          )
        },
        clawResponse: {},
      },
      {
        name: '没有会话标识',
        prepare: async () => {
          await execSql(
            `UPDATE push_channels
                SET state = 'ok', last_error = NULL, session_encrypted = NULL
              WHERE user_id = 'u1' AND provider = 'clawbot'`,
          )
        },
      },
    ]
    let index = 0
    for (const item of cases) {
      await item.prepare()
      fake.serverchan = () => ({ code: 0, message: 'ok' })
      const clawSendsBefore = fake.clawbotSends().length
      if (item.clawResponse !== undefined) {
        fake.sendClawbot = () =>
          item.clawResponse as Record<string, unknown>
      }
      const res = await deliverOne({
        title: '标题',
        lines: ['第一行'],
        dedupeKey: `k-fallback-recover-${index}`,
        via: 'auto',
      })
      index += 1
      expect(res.status, item.name).toBe('sent')
      expect(res.via, item.name).toBe('serverchan')
      expect(res.fellBack, item.name).toBe(true)
      const calls = fake.serverchanCalls()
      const last = calls[calls.length - 1]
      expect(last.get('title'), item.name).toBe('标题')
      expect(last.get('desp'), item.name).toBe(
        `${PREFIX}第一行\n\n${FALLBACK_RECOVER}`,
      )
      if (item.name === '没有会话标识') {
        expect(fake.clawbotSends().length, item.name).toBe(clawSendsBefore)
      }
    }
  })

  it('发的时候断开、本来就是断开、解不开都带第二句', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await bindServerchan(token)
    fake.serverchan = () => ({ code: 0, message: 'ok' })

    // 发的时候返回 -14
    fake.sendClawbot = () => ({ ret: -14 })
    let res = await deliverOne({
      title: '标题',
      lines: ['第一行'],
      dedupeKey: 'k-fallback-rebind-send',
      via: 'auto',
    })
    expect(res).toMatchObject({
      status: 'sent',
      via: 'serverchan',
      fellBack: true,
    })
    let calls = fake.serverchanCalls()
    let last = calls[calls.length - 1]
    expect(last.get('desp')).toBe(`${PREFIX}第一行\n\n${FALLBACK_REBIND}`)
    const sendsAfterFirst = fake.clawbotSends().length
    expect(sendsAfterFirst).toBe(1)

    // 本来就是断开
    await execSql(
      `UPDATE push_channels SET state = 'broken', last_error = 'needRebind'
        WHERE user_id = 'u1' AND provider = 'clawbot'`,
    )
    res = await deliverOne({
      title: '标题',
      lines: ['第一行'],
      dedupeKey: 'k-fallback-rebind-state',
      via: 'auto',
    })
    expect(res).toMatchObject({
      status: 'sent',
      via: 'serverchan',
      fellBack: true,
    })
    calls = fake.serverchanCalls()
    last = calls[calls.length - 1]
    expect(last.get('desp')).toBe(`${PREFIX}第一行\n\n${FALLBACK_REBIND}`)
    expect(fake.clawbotSends().length).toBe(sendsAfterFirst)

    // 解不开
    await execSql(
      `UPDATE push_channels
          SET state = 'ok', last_error = NULL, secret_encrypted = 'v1.bad.bad'
        WHERE user_id = 'u1' AND provider = 'clawbot'`,
    )
    res = await deliverOne({
      title: '标题',
      lines: ['第一行'],
      dedupeKey: 'k-fallback-rebind-decrypt',
      via: 'auto',
    })
    expect(res).toMatchObject({
      status: 'sent',
      via: 'serverchan',
      fellBack: true,
    })
    calls = fake.serverchanCalls()
    last = calls[calls.length - 1]
    expect(last.get('desp')).toBe(`${PREFIX}第一行\n\n${FALLBACK_REBIND}`)
    const row = (await channelRows('u1')).find(
      (r) => r.provider === 'clawbot',
    )
    expect(row?.secret_encrypted).toBe('v1.bad.bad')
  })

  it('改用时标题太长：标题照旧截短，原文挪进正文，提醒仍完整在最后', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await bindServerchan(token)
    fake.sendClawbot = () => ({ ret: -2 })
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    const rawTitle = `【小日子】${'很长的标题'.repeat(10)}`
    const res = await deliverOne({
      title: rawTitle,
      lines: ['原提醒'],
      dedupeKey: 'k-fallback-long-title',
      via: 'auto',
    })
    expect(res).toMatchObject({
      status: 'sent',
      via: 'serverchan',
      fellBack: true,
    })
    const calls = fake.serverchanCalls()
    const form = calls[calls.length - 1]
    expect(form.get('title')).toBe(`${rawTitle.slice(0, 31)}…`)
    const desp = form.get('desp') ?? ''
    expect(desp.startsWith(`${PREFIX}${rawTitle.slice(PREFIX.length)}\n\n原提醒`)).toBe(
      true,
    )
    expect(desp.endsWith(`\n\n${FALLBACK_RECOVER}`)).toBe(true)
    expect(desp.length).toBeLessThanOrEqual(1500)
  })

  it('不带的三种情况：只绑 Server酱、点进 Server酱 单独测试、正常 ClawBot 发送', async () => {
    const token = await login('u1')
    await bindServerchan(token)
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    let res = await deliverOne({
      title: '标题',
      lines: ['第一行'],
      dedupeKey: 'k-no-hint-only-server',
      via: 'auto',
    })
    expect(res).toMatchObject({
      status: 'sent',
      via: 'serverchan',
      fellBack: false,
    })
    let calls = fake.serverchanCalls()
    let last = calls[calls.length - 1]
    expect(last.get('desp')).toBe(`${PREFIX}第一行`)
    expect(last.get('desp')).not.toContain('ClawBot')

    await bindClawbot(token)
    calls = fake.serverchanCalls()
    const serverCallsBefore = calls.length
    fake.clawbotSends()
    fake.sendClawbot = () => ({ ret: -2 })
    res = await deliverOne({
      title: '标题',
      lines: ['第一行'],
      dedupeKey: 'k-no-hint-direct-server',
      via: 'serverchan',
    })
    expect(res).toMatchObject({
      status: 'sent',
      via: 'serverchan',
      fellBack: false,
    })
    calls = fake.serverchanCalls()
    last = calls[calls.length - 1]
    expect(calls.length).toBe(serverCallsBefore + 1)
    expect(last.get('desp')).toBe(`${PREFIX}第一行`)
    expect(last.get('desp')).not.toContain('ClawBot')

    const serverBeforeClaw = fake.serverchanCalls().length
    fake.sendClawbot = () => ({ ret: 0, message_id: 'ok-no-hint' })
    res = await deliverOne({
      title: '标题',
      lines: ['第一行'],
      dedupeKey: 'k-no-hint-clawbot',
      via: 'auto',
    })
    expect(res).toMatchObject({
      status: 'sent',
      via: 'clawbot',
      fellBack: false,
    })
    const clawText = fake.clawbotSends()[fake.clawbotSends().length - 1]
    expect(clawText).toBe(`${PREFIX}标题\n第一行`)
    expect(clawText).not.toContain('ClawBot 发不出去')
    expect(clawText).not.toContain('ClawBot 断开')
    expect(fake.serverchanCalls().length).toBe(serverBeforeClaw)
  })
})

describe('429 冷却和发成功时保留错误说明', () => {
  it('Server酱 返回 429：2 分 59 秒内不重发，3 分钟可以；别的失败马上可以', async () => {
    const token = await login('u1')
    await bindServerchan(token)
    fake.serverchan = () => new Response('rate', { status: 429 })
    let res = await deliverOne({
      via: 'serverchan',
      dedupeKey: 'k-limited-retry',
    })
    expect(res.status).toBe('failed')
    expect(res.error).toBe('limited')
    const callsAfterLimited = fake.serverchanCalls().length
    expect(callsAfterLimited).toBe(2) // 绑定 1 次 + 这条 1 次

    setClock(() => NOW + 2 * 60_000 + 59_000)
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    res = await deliverOne({
      via: 'serverchan',
      dedupeKey: 'k-limited-retry',
    })
    expect(res.status).toBe('duplicate')
    expect(fake.serverchanCalls().length).toBe(callsAfterLimited)

    setClock(() => NOW + 3 * 60_000)
    res = await deliverOne({
      via: 'serverchan',
      dedupeKey: 'k-limited-retry',
    })
    expect(res).toMatchObject({
      status: 'sent',
      via: 'serverchan',
      fellBack: false,
    })
    expect(fake.serverchanCalls().length).toBe(callsAfterLimited + 1)
    const log = (await pushLogRows('u1')).find(
      (r) => r.dedupe_key === 'k-limited-retry',
    )
    expect(log?.status).toBe('sent')
    expect(log?.created_at).toBe(new Date(NOW + 3 * 60_000).toISOString())

    // quota 失败马上可以重来
    setClock(() => NOW + 4 * 60_000)
    fake.serverchan = () => ({ code: 40002, message: '次数超过' })
    res = await deliverOne({
      via: 'serverchan',
      dedupeKey: 'k-quota-retry',
    })
    expect(res.status).toBe('quota')
    const quotaCalls = fake.serverchanCalls().length
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    res = await deliverOne({
      via: 'serverchan',
      dedupeKey: 'k-quota-retry',
    })
    expect(res.status).toBe('sent')
    expect(fake.serverchanCalls().length).toBe(quotaCalls + 1)

    // 普通 failed 马上可以重来
    fake.serverchan = () => new Response('oops', { status: 500 })
    res = await deliverOne({
      via: 'serverchan',
      dedupeKey: 'k-failed-retry',
    })
    expect(res.status).toBe('failed')
    const failedCalls = fake.serverchanCalls().length
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    res = await deliverOne({
      via: 'serverchan',
      dedupeKey: 'k-failed-retry',
    })
    expect(res.status).toBe('sent')
    expect(fake.serverchanCalls().length).toBe(failedCalls + 1)
  })

  it('ClawBot 分不清后 Server酱 又 429：3 分钟后可以重发；最后一次分不清才永不重发', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await bindServerchan(token)
    // 先把 ClawBot 设成超时（分不清），ClawBot 退回 Server酱；Server酱 返回 429。
    // 让 ClawBot 发送超时（分不清），ClawBot 退回 Server酱；Server酱 返回 429。
    const baseFetch = fake.fetch
    const started = deferred()
    fake.fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('/ilink/bot/sendmessage')) {
        started.resolve()
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('FAKERAWABORT'))
          })
        })
      }
      return baseFetch(input, init)
    }
    vi.useFakeTimers()
    fake.serverchan = () => new Response('rate', { status: 429 })
    const pending = deliverOne({
      dedupeKey: 'k-unconfirmed-limited',
      via: 'auto',
    })
    await started.promise
    await vi.advanceTimersByTimeAsync(15_000)
    let res = await pending
    vi.useRealTimers()
    expect(res.status).toBe('failed')
    expect(res.error).toBe('limited')
    const log = (await pushLogRows('u1')).find(
      (row) => row.dedupe_key === 'k-unconfirmed-limited',
    )
    expect(JSON.parse(String(log?.items)).tried).toEqual([
      { via: 'clawbot', result: 'unconfirmed' },
      { via: 'serverchan', result: 'limited' },
    ])

    setClock(() => NOW + 2 * 60_000 + 59_000)
    res = await deliverOne({
      dedupeKey: 'k-unconfirmed-limited',
      via: 'auto',
    })
    expect(res.status).toBe('duplicate')

    const callsBeforeRetry = fake.calls.length
    setClock(() => NOW + 3 * 60_000)
    fake.fetch = baseFetch
    fake.sendClawbot = () => ({ ret: 0, message_id: 'msg-after-429' })
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    res = await deliverOne({
      dedupeKey: 'k-unconfirmed-limited',
      via: 'auto',
    })
    expect(res.status).toBe('sent')
    expect(fake.calls.length).toBeGreaterThan(callsBeforeRetry)

    // 最后一次是分不清，永不重发。
    await execSql(
      `INSERT INTO push_log (id, user_id, kind, dedupe_key, status, items, created_at)
       VALUES ('last-unconfirmed', 'u1', 'summary', 'k-last-unconfirmed', 'failed', ?, ?)`,
      [
        JSON.stringify({
          keys: ['k-last-unconfirmed'],
          tried: [
            { via: 'serverchan', result: 'limited' },
            { via: 'clawbot', result: 'unconfirmed' },
          ],
        }),
        new Date(NOW - 60_000).toISOString(),
      ],
    )
    res = await deliverOne({
      dedupeKey: 'k-last-unconfirmed',
      via: 'auto',
    })
    expect(res.status).toBe('duplicate')
  })

  it('发成功时只有状态 ok 才清 last_error；停了、断开的留着，last_success_at 照写（两种推送）', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await bindServerchan(token)
    const cases: Array<{
      provider: 'clawbot' | 'serverchan'
      state: 'ok' | 'paused' | 'broken'
      startError: string
      expectedError: string | null
    }> = [
      {
        provider: 'clawbot',
        state: 'ok',
        startError: 'failed',
        expectedError: null,
      },
      {
        provider: 'clawbot',
        state: 'paused',
        startError: 'paused',
        expectedError: 'paused',
      },
      {
        provider: 'clawbot',
        state: 'broken',
        startError: 'needRebind',
        expectedError: 'needRebind',
      },
      {
        provider: 'serverchan',
        state: 'ok',
        startError: 'failed',
        expectedError: null,
      },
      {
        provider: 'serverchan',
        state: 'paused',
        startError: 'paused',
        expectedError: 'paused',
      },
      {
        provider: 'serverchan',
        state: 'broken',
        startError: 'badKey',
        expectedError: 'badKey',
      },
    ]
    let index = 0
    for (const item of cases) {
      await execSql(
        `UPDATE push_channels SET state = 'ok', last_error = ?
          WHERE user_id = 'u1' AND provider = ?`,
        [item.startError, item.provider],
      )
      const sentAt = NOW + 50_000 + index * 1000
      setClock(() => sentAt)
      const mutateState = async () => {
        if (item.state !== 'ok') {
          await execSql(
            `UPDATE push_channels SET state = ?
              WHERE user_id = 'u1' AND provider = ?`,
            [item.state, item.provider],
          )
        }
      }
      if (item.provider === 'clawbot') {
        fake.sendClawbot = async () => {
          await mutateState()
          return { ret: 0, message_id: `ok-retain-${index}` }
        }
      } else {
        fake.serverchan = async () => {
          await mutateState()
          return { code: 0, message: 'ok' }
        }
      }
      const res = await deliverOne({
        via: item.provider,
        dedupeKey: `k-retain-${index}`,
      })
      index += 1
      expect(res.status, `${item.provider} ${item.state}`).toBe('sent')
      const row = (await channelRows('u1')).find(
        (r) => r.provider === item.provider,
      )
      expect(row?.state, `${item.provider} ${item.state}`).toBe(item.state)
      expect(row?.last_error, `${item.provider} ${item.state}`).toBe(
        item.expectedError,
      )
      expect(row?.last_success_at, `${item.provider} ${item.state}`).toBe(
        new Date(sentAt).toISOString(),
      )
    }
  })
})

describe('发一条测试 POST /api/push/test', () => {
  it('内容固定；两种都绑时外面的先用 ClawBot，失败改用 Server酱；via/fellBack/push 都对', async () => {
    const token = await login('u1')
    await bindServerchan(token)
    await bindClawbot(token)
    fake.sendClawbot = () => ({ ret: 0, message_id: 'ok' })
    let res = await json<LooseBody>(
      await request('POST', '/api/push/test', token, { via: 'auto' }),
    )
    expect(res).toMatchObject({
      result: 'sent',
      via: 'clawbot',
      fellBack: false,
    })
    expect(fake.clawbotSends()[0]).toBe(TEST_TEXT)
    expect(res.push.clawbot.state).toBe('ok')

    setClock(() => NOW + 6000)
    fake.sendClawbot = () => ({ ret: -2 })
    fake.serverchan = () => ({ code: 0 })
    res = await json<LooseBody>(
      await request('POST', '/api/push/test', token, { via: 'auto' }),
    )
    expect(res).toMatchObject({
      result: 'sent',
      via: 'serverchan',
      fellBack: true,
    })
    const forms = fake.serverchanCalls()
    const last = forms[forms.length - 1]
    expect(last.get('title')).toBe(TEST_TEXT)
    expect(last.get('desp')).toBe(`${TEST_TEXT}\n\n${FALLBACK_RECOVER}`)
    expect(res.push.clawbot.state).toBe('paused')

    // 点在 Server酱 里面只试 Server酱，不改用 ClawBot
    setClock(() => NOW + 12_000)
    fake.sendClawbot = () => ({ ret: 0, message_id: 'ok' })
    fake.serverchan = () => ({ code: 40002, message: '次数超过' })
    res = await json<LooseBody>(
      await request('POST', '/api/push/test', token, { via: 'serverchan' }),
    )
    expect(res).toMatchObject({
      result: 'quota',
      via: 'serverchan',
      fellBack: false,
    })
  })

  it('只有 ClawBot / 只有 Server酱也能发；没绑返回 failed', async () => {
    const token = await login('u1')
    let res = await json<LooseBody>(
      await request('POST', '/api/push/test', token, { via: 'auto' }),
    )
    expect(res).toMatchObject({ result: 'failed', fellBack: false })
    await bindServerchan(token)
    setClock(() => NOW + 6000)
    res = await json<LooseBody>(
      await request('POST', '/api/push/test', token, { via: 'auto' }),
    )
    expect(res).toMatchObject({ result: 'sent', via: 'serverchan', fellBack: false })
  })

  it('同一个人 5 秒内只能点一次，10 分钟最多 10 次，超了 429；别人不受影响', async () => {
    const token = await login('u1')
    const token2 = await login('u2')
    await bindServerchan(token)
    await bindServerchan(token2)
    fake.serverchan = () => ({ code: 0 })
    expect(
      (
        await request('POST', '/api/push/test', token, { via: 'serverchan' })
      ).status,
    ).toBe(200)
    // 4.999 秒内再点 429
    setClock(() => NOW + 4999)
    const tooFast = await request('POST', '/api/push/test', token, {
      via: 'serverchan',
    })
    expect(tooFast.status).toBe(429)
    // 别人可以点
    expect(
      (
        await request('POST', '/api/push/test', token2, {
          via: 'serverchan',
        })
      ).status,
    ).toBe(200)
    // 正好 5 秒可以
    setClock(() => NOW + 5000)
    for (let i = 1; i < 10; i += 1) {
      setClock(() => NOW + i * 5000)
      const res = await request('POST', '/api/push/test', token, {
        via: 'serverchan',
      })
      expect(res.status, `第 ${i + 1} 次`).toBe(200)
    }
    // 10 次已满，再过 5 秒仍然 429
    setClock(() => NOW + 50_000)
    const tooMany = await request('POST', '/api/push/test', token, {
      via: 'serverchan',
    })
    expect(tooMany.status).toBe(429)
    expect(await json(tooMany)).toMatchObject({ error: { code: 'RATE_LIMITED' } })
    // 过了 10 分钟窗口又能点
    setClock(() => NOW + 10 * 60_000 + 6000)
    expect(
      (
        await request('POST', '/api/push/test', token, {
          via: 'serverchan',
        })
      ).status,
    ).toBe(200)
  })

  it('同一瞬间点很多次发测试，只有一次发出去，其余 429 和点得太快一样', async () => {
    const token = await login('u1')
    await bindServerchan(token)
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    const callsBefore = fake.serverchanCalls().length
    const total = 5
    let arrived = 0
    let releaseRecent!: () => void
    const recentRelease = new Promise<void>((resolve) => {
      releaseRecent = resolve
    })
    let allArrivedResolve!: () => void
    const allArrived = new Promise<void>((resolve) => {
      allArrivedResolve = resolve
    })
    const wrap = (stmt: PreparedStatementLike): PreparedStatementLike =>
      new Proxy(stmt, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target)
          if (typeof value !== 'function') return value
          if (prop === 'bind') {
            return (...args: unknown[]) =>
              wrap(
                (
                  value as (
                    ...a: unknown[]
                  ) => PreparedStatementLike
                ).apply(target, args),
              )
          }
          if (prop === 'all') {
            return async (...args: unknown[]) => {
              const result = await (
                value as (...a: unknown[]) => Promise<unknown>
              ).apply(target, args)
              arrived += 1
              if (arrived === total) allArrivedResolve()
              await recentRelease
              return result
            }
          }
          return (...args: unknown[]) =>
            (value as (...a: unknown[]) => unknown).apply(target, args)
        },
      }) as PreparedStatementLike
    const gatedDb = new Proxy(rawTestDb(), {
      get(target, prop) {
        const value = Reflect.get(target, prop, target)
        if (typeof value !== 'function') return value
        if (prop === 'prepare') {
          return (sqlText: string) => {
            const stmt = (
              value as (sql: string) => PreparedStatementLike
            ).call(target, sqlText)
            if (
              sqlText.includes('SELECT created_at FROM push_log') &&
              sqlText.includes("kind = 'test'")
            ) {
              return wrap(stmt)
            }
            return stmt
          }
        }
        return (...args: unknown[]) =>
          (value as (...a: unknown[]) => unknown).apply(target, args)
      },
    }) as Env['DB']
    const pending = Array.from({ length: total }, () =>
      request(
        'POST',
        '/api/push/test',
        token,
        { via: 'serverchan' },
        { DB: gatedDb },
      ),
    )
    await allArrived
    releaseRecent()
    const responses = await Promise.all(pending)
    const statuses = responses.map((res) => res.status).sort()
    expect(statuses).toEqual([200, 429, 429, 429, 429])
    for (const res of responses.filter((r) => r.status === 429)) {
      expect(await json(res)).toMatchObject({
        error: {
          code: 'RATE_LIMITED',
          message: '点得太快了，过一会儿再试',
        },
      })
    }
    expect(fake.serverchanCalls().length - callsBefore).toBe(1)
    const logs = (await pushLogRows('u1')).filter((r) => r.kind === 'test')
    expect(logs).toHaveLength(1)
  })
})

describe('整条路走一遍 + 全称防泄漏', () => {
  it('扫码→换地址→填错数字→确认→说话→发 8/9/10 条提示→第 11 条改用 Server酱→说话→换回 ClawBot 不补', async () => {
    const token = await login('u1')
    const responses: string[] = []
    const consoleSpies = (
      ['log', 'info', 'warn', 'error', 'debug'] as const
    ).map((method) =>
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        responses.push(`console.${method}:${args.map(String).join(' ')}`)
      }),
    )
    const keep = async (res: Response): Promise<LooseBody> => {
      const text = await res.text()
      responses.push(text)
      return JSON.parse(text) as LooseBody
    }

    // 绑定 Server酱 备用
    fake.serverchan = () => ({ code: 0 })
    const scRes = await request('PUT', '/api/push/serverchan', token, {
      sendKey: FAKE_SENDKEY,
    })
    expect(scRes.status).toBe(200)
    await keep(scRes)

    // 扫码
    const qrRes = await request('POST', '/api/push/clawbot/qr', token)
    const qr = await keep(qrRes)
    // 换地址
    fake.check = () => ({
      status: 'scaned_but_redirect',
      redirect_host: 'new.weixin.qq.com',
    })
    const redirectRes = await request('POST', '/api/push/clawbot/check', token, {
      pending: qr.pending,
    })
    const redirected = await keep(redirectRes)
    expect(redirected.status).toBe('waiting')
    expect(redirected.pending).not.toBe(qr.pending)
    // 填数字填错一次
    fake.check = () => ({ status: 'need_verifycode' })
    const wrongRes = await request('POST', '/api/push/clawbot/check', token, {
      pending: redirected.pending,
      code: '123456',
    })
    const wrong = await keep(wrongRes)
    expect(wrong.status).toBe('wrongCode')
    // 确认（新地址）
    fake.check = () => ({
      status: 'confirmed',
      bot_token: FAKE_TOKEN,
      ilink_user_id: FAKE_CLAWBOT_USER,
      ilink_bot_id: FAKE_BOT_ID,
      baseurl: 'https://new.weixin.qq.com',
    })
    const confirmedRes = await request('POST', '/api/push/clawbot/check', token, {
      pending: redirected.pending,
    })
    const confirmed = await keep(confirmedRes)
    expect(confirmed.status).toBe('hello')
    // 说话
    fake.updates = () => ({
      ret: 0,
      get_updates_buf: 'cursor-1',
      msgs: [
        {
          from_user_id: FAKE_CLAWBOT_USER,
          create_time_ms: NOW - 1000,
          context_token: FAKE_CONTEXT,
          item_list: [{ type: 1, text_item: { text: FAKE_FRIEND_TEXT } }],
        },
      ],
    })
    const helloRes = await request('POST', '/api/push/clawbot/hello', token, {
      pending: confirmed.pending,
    })
    const hello = await keep(helloRes)
    expect(hello.status).toBe('bound')

    // 发 8 条普通、第 9 条带提示、第 10 条最后一条、第 11 条改用 Server酱
    fake.sendClawbot = () => ({ ret: 0, message_id: 'fake-ok' })
    const sendCallsBefore = fake.calls.length
    for (let i = 1; i <= 11; i += 1) {
      const res = await deliverOne({
        title: `消息${i}`,
        lines: [],
        dedupeKey: `summary:${i}`,
        via: 'auto',
      })
      if (i <= 10) {
        expect(res.status, `第 ${i} 条`).toBe('sent')
        expect(res.via).toBe('clawbot')
      } else {
        expect(res.status).toBe('sent')
        expect(res.via).toBe('serverchan')
        expect(res.fellBack).toBe(true)
      }
    }
    const sends = fake.clawbotSends()
    expect(sends).toHaveLength(10)
    for (let i = 0; i < 7; i += 1) {
      expect(sends[i]).toBe(`${PREFIX}消息${i + 1}`)
      expect(sends[i]).not.toContain('还能再发')
      expect(sends[i]).not.toContain('条没回了')
    }
    expect(sends[7]).toBe(
      `${PREFIX}消息8\n连着 8 条没回了，回我一个「/」，就能接着收提醒`,
    )
    expect(sends[8]).toBe(
      `${PREFIX}消息9\n（还能再发 1 条，回我一个字就能接着收）`,
    )
    expect(sends[9]).toBe(
      `${PREFIX}消息10\n（这是最后一条了，回我一个字就能接着收）`,
    )
    const scBefore = fake.serverchanCalls().length
    expect(scBefore).toBe(2) // 绑定 1 次 + 第 11 条 1 次
    // 第 11 条之后 Server酱 发过了，ClawBot 恢复后不补那条：再叫同 key 是 duplicate
    const dup = await deliverOne({
      title: '消息11',
      lines: [],
      dedupeKey: 'summary:11',
      via: 'auto',
    })
    expect(dup.status).toBe('duplicate')
    expect(fake.serverchanCalls().length).toBe(scBefore)

    // 说话 -> 换回 ClawBot
    setClock(() => NOW + 60 * 60_000)
    fake.updates = () => ({
      ret: 0,
      get_updates_buf: 'cursor-2',
      msgs: [
        {
          from_user_id: FAKE_CLAWBOT_USER,
          create_time_ms: NOW + 60 * 60_000 - 2000,
          context_token: 'NEWFAKECONTEXT0000',
          item_list: [{ type: 1, text_item: { text: FAKE_FRIEND_TEXT } }],
        },
      ],
    })
    const pollRes = await request('POST', '/api/push/clawbot/poll', token)
    const polled = await keep(pollRes)
    expect(polled.clawbot).toMatchObject({ state: 'ok', remaining: 10 })

    const res12 = await deliverOne({
      title: '消息12',
      dedupeKey: 'summary:12',
      via: 'auto',
    })
    expect(res12).toMatchObject({ status: 'sent', via: 'clawbot' })
    expect(fake.clawbotSends()).toHaveLength(11)
    expect(fake.clawbotSends()[10]).toContain(`${PREFIX}消息12`)
    expect(fake.serverchanCalls().length).toBe(scBefore)
    expect(fake.calls.length).toBeGreaterThan(sendCallsBefore)

    // 全程接口返回和 console 里没有任何假令牌、假 SendKey、朋友说的话、微信原文
    //（绑定和轮询的响应只在上面 keep 的文本里）
    const all = responses.join('\n')
    for (const secret of [
      FAKE_TOKEN,
      FAKE_CONTEXT,
      FAKE_SENDKEY,
      'SCTFAKEKEYFORTEST',
      FAKE_FRIEND_TEXT,
      FAKE_RAW_TEXT,
    ]) {
      expect(all, `响应或 console 里出现 ${secret}`).not.toContain(secret)
    }
    consoleSpies.forEach((spy) => spy.mockRestore())
  })

  it('数据库和接口里不出现 SendKey、令牌、会话标识、朋友说的话和微信原文', async () => {
    const token = await login('u1')
    await bindServerchan(token)
    await bindClawbot(token, {
      updates: () => ({
        ret: 0,
        get_updates_buf: 'next',
        msgs: [
          {
            from_user_id: FAKE_CLAWBOT_USER,
            create_time_ms: NOW,
            context_token: FAKE_CONTEXT,
            item_list: [{ type: 1, text_item: { text: FAKE_FRIEND_TEXT } }],
          },
        ],
      }),
    })
    fake.sendClawbot = () => ({ ret: -1, errmsg: `${FAKE_RAW_TEXT} ${FAKE_TOKEN}` })
    fake.serverchan = () => ({
      code: 40001,
      message: `[AUTH]错误的Key ${FAKE_SENDKEY}`,
      info: FAKE_RAW_TEXT,
    })
    const res = await deliverOne({ via: 'auto', dedupeKey: 'k-leak' })
    const statusText = await (await request('GET', '/api/push', token)).text()
    const rows = await channelRows('u1')
    const logs = await pushLogRows('u1')
    const all = `${JSON.stringify(res)}\n${statusText}\n${JSON.stringify(rows)}\n${JSON.stringify(logs)}`
    for (const secret of [
      FAKE_TOKEN,
      FAKE_CONTEXT,
      FAKE_SENDKEY,
      'SCTFAKEKEYFORTEST',
      FAKE_FRIEND_TEXT,
      FAKE_RAW_TEXT,
    ]) {
      expect(all, `数据库或接口里出现 ${secret}`).not.toContain(secret)
    }
    expect(logs[0].status).toBe('failed')
    expect(rows.every((row) => String(row.last_error ?? '').length < 30)).toBe(true)
  })
})

describe('补充边界', () => {
  it('PUT serverchan 遇到 limited、unconfirmed 也照样绑上', async () => {
    const token = await login('u1')
    fake.serverchan = () => new Response('rate', { status: 429 })
    let res = await bindServerchan(token)
    expect(res.status).toBe(200)
    expect((await json<LooseBody>(res)).result).toBe('failed')
    expect(await channelRows('u1')).toHaveLength(1)

    fake.serverchan = () => {
      throw new Error(`network ${FAKE_RAW_TEXT}`)
    }
    res = await bindServerchan(token, FAKE_SENDKEY_2)
    expect(res.status).toBe(200)
    expect((await json<LooseBody>(res)).result).toBe('failed')
    const row = (await channelRows('u1'))[0]
    expect(row.state).toBe('ok')
    expect(String(row.last_error)).toBe('unconfirmed')
    expect(String(row.secret_encrypted)).not.toContain(FAKE_SENDKEY_2)
  })

  it('删除互不影响，没有也算成功；删完还能重新绑', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await bindServerchan(token)
    const delClaw = await request('DELETE', '/api/push/clawbot', token)
    expect(delClaw.status).toBe(200)
    let status = await json<LooseBody>(
      await request('GET', '/api/push', token),
    )
    expect(status.clawbot.state).toBe('none')
    expect(status.serverchan).toMatchObject({ state: 'ok', last4: '0000' })

    // 再删一次也是成功
    expect((await request('DELETE', '/api/push/clawbot', token)).status).toBe(200)
    const delServer = await request('DELETE', '/api/push/serverchan', token)
    expect(delServer.status).toBe(200)
    status = await json<LooseBody>(
      await request('GET', '/api/push', token),
    )
    expect(status.clawbot.state).toBe('none')
    expect(status.serverchan.state).toBe('none')
    // 重新绑 ClawBot 仍然可以
    expect((await bindClawbot(token)).status).toBe('bound')
  })

  it('auto：ClawBot 停了且没绑 Server酱就是没发出去，不去试 ClawBot', async () => {
    const token = await login('u1')
    await bindClawbot(token)
    await execSql(
      `UPDATE push_channels SET state = 'paused' WHERE user_id = 'u1' AND provider = 'clawbot'`,
    )
    const res = await deliverOne({ via: 'auto', dedupeKey: 'k-paused-only' })
    expect(res).toMatchObject({ status: 'failed', fellBack: false, error: 'paused' })
    expect(fake.clawbotSends()).toHaveLength(0)
    const log = (await pushLogRows('u1'))[0]
    expect(JSON.parse(String(log.items)).tried).toEqual([])
  })

  it('poll 没绑定时返回和 GET 一样', async () => {
    const token = await login('u1')
    const polled = await json<Record<string, unknown>>(
      await request('POST', '/api/push/clawbot/poll', token),
    )
    const got = await json<Record<string, unknown>>(
      await request('GET', '/api/push', token),
    )
    expect(polled).toEqual(got)
  })

  it('等待的接口到点回来：check 和停了轮询最多 12 秒，hello 最多 38 秒', async () => {
    const token = await login('u1')
    const qr = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/qr', token),
    )
    vi.useFakeTimers()
    try {
      const checkStarted = deferred()
      fake.check = () => {
        checkStarted.resolve()
        return new Promise<Response>(() => {})
      }
      const checkPromise = request('POST', '/api/push/clawbot/check', token, {
        pending: qr.pending,
      })
      let checkSettled = false
      void checkPromise.then(() => {
        checkSettled = true
      })
      await checkStarted.promise
      await vi.advanceTimersByTimeAsync(11_000)
      expect(checkSettled).toBe(false)
      await vi.advanceTimersByTimeAsync(1_000)
      const checkRes = await checkPromise
      expect(checkRes.status).toBe(200)
      expect(await json(checkRes)).toEqual({
        status: 'waiting',
        pending: qr.pending,
      })
    } finally {
      vi.useRealTimers()
    }

    // 确认后 hello 一直等不到回应
    const qr2 = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/qr', token),
    )
    fake.check = () => ({
      status: 'confirmed',
      bot_token: FAKE_TOKEN,
      ilink_user_id: FAKE_CLAWBOT_USER,
      ilink_bot_id: FAKE_BOT_ID,
      baseurl: ILINK_BASE,
    })
    const checked = await json<{ pending: string }>(
      await request('POST', '/api/push/clawbot/check', token, {
        pending: qr2.pending,
      }),
    )
    vi.useFakeTimers()
    try {
      const updatesStarted = deferred()
      fake.updates = () => {
        updatesStarted.resolve()
        return new Promise<Response>(() => {})
      }
      const helloPromise = request('POST', '/api/push/clawbot/hello', token, {
        pending: checked.pending,
      })
      let helloSettled = false
      void helloPromise.then(() => {
        helloSettled = true
      })
      await updatesStarted.promise
      await vi.advanceTimersByTimeAsync(37_000)
      expect(helloSettled).toBe(false)
      await vi.advanceTimersByTimeAsync(1_000)
      const helloRes = await helloPromise
      expect(helloRes.status).toBe(200)
      expect(await json(helloRes)).toEqual({
        status: 'waiting',
        pending: checked.pending,
      })
    } finally {
      vi.useRealTimers()
    }

    // 绑好后「停了」页面的 poll 单次等待还是 12 秒
    await bindClawbot(token)
    vi.useFakeTimers()
    try {
      const pollStarted = deferred()
      fake.updates = () => {
        pollStarted.resolve()
        return new Promise<Response>(() => {})
      }
      const pollPromise = request('POST', '/api/push/clawbot/poll', token)
      let pollSettled = false
      void pollPromise.then(() => {
        pollSettled = true
      })
      await pollStarted.promise
      await vi.advanceTimersByTimeAsync(11_000)
      expect(pollSettled).toBe(false)
      await vi.advanceTimersByTimeAsync(1_000)
      const pollRes = await pollPromise
      expect(pollRes.status).toBe(200)
      expect((await json<LooseBody>(pollRes)).clawbot.state).toBe('ok')
    } finally {
      vi.useRealTimers()
    }
  })
})


describe('微信助理代发', () => {
  async function addAdmin(id = 'admin1'): Promise<string> {
    await insertUser(id, id, 'admin')
    return login(id)
  }

  function adminDeps(fetchOverride?: PushServiceDeps['fetch']): PushServiceDeps {
    return serviceDeps({
      role: 'admin',
      assistant: { url: ASSISTANT_URL, key: ASSISTANT_KEY },
      ...(fetchOverride ? { fetch: fetchOverride } : {}),
    })
  }

  function deliverForAdmin(
    dedupeKey: string,
    via: 'auto' | 'assistant' | 'serverchan' = 'auto',
    fetchOverride?: PushServiceDeps['fetch'],
    userId = 'admin1',
  ) {
    return deliver(
      db(),
      {
        userId,
        title: '标题',
        lines: ['第一行'],
        kind: 'summary',
        dedupeKey,
        via,
      },
      adminDeps(fetchOverride),
    )
  }

  function assistantResponse(
    status: number,
    body: unknown,
  ): PushServiceDeps['fetch'] {
    return async (input, init) => {
      if (String(input) === ASSISTANT_URL) {
        return new Response(
          typeof body === 'string' ? body : JSON.stringify(body),
          {
            status,
            headers: { 'content-type': 'application/json' },
          },
        )
      }
      return fake.fetch(input, init)
    }
  }

  async function seedReminderPrefs(
    userId: string,
    notify = DEFAULT_NOTIFY,
  ): Promise<void> {
    await execSql(
      `INSERT INTO user_prefs (user_id, notify) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET notify = excluded.notify`,
      [userId, JSON.stringify(notify)],
    )
  }

  async function seedReminderEvent(options: {
    userId: string
    title: string
    date: string
    startTime: string
    endTime: string | null
    remindMinutes: number | null
  }): Promise<void> {
    await execSql(
      `INSERT INTO events (
         id, user_id, title, note, kind, category_id, date, all_day,
         start_time, end_time, tz, rule_type, rule_params, remind_minutes,
         completed_at, save_id, visibility, created_at, updated_at, deleted_at
       ) VALUES (?, ?, ?, '', 'event', NULL, ?, 0, ?, ?, 'Asia/Shanghai', 'none',
                 NULL, ?, NULL, '', 'private', ?, ?, NULL)`,
      [
        newUuidV7(),
        options.userId,
        options.title,
        options.date,
        options.startTime,
        options.endTime,
        options.remindMinutes,
        new Date(NOW).toISOString(),
        new Date(NOW).toISOString(),
      ],
    )
  }

  function runAssistantReminderJob(now: number) {
    const key = getEncryptionKey({ ENCRYPTION_KEY })
    if (!key) throw new Error('测试密钥无效')
    return runReminderJob({
      key,
      assistant: { url: ASSISTANT_URL, key: ASSISTANT_KEY },
      getDb: () => db(),
      fetch: fake.fetch,
      now: () => now,
      random: () => 305_419_896,
    })
  }

  it('只对两个密钥都配好的管理员生效，别的账号看不出', async () => {
    const adminToken = await addAdmin()
    const userToken = await login('u1')
    await bindClawbot(adminToken)
    const beforeRow = await channelRows('admin1')

    for (const envOverride of [
      {},
      { ASSISTANT_SEND_URL: ASSISTANT_URL },
      { ASSISTANT_SEND_KEY: ASSISTANT_KEY },
      { ...ASSISTANT_ENV, ASSISTANT_SEND_URL: 'http://assistant.example/send' },
      {
        ...ASSISTANT_ENV,
        ASSISTANT_SEND_URL: 'https://user:pass@assistant.example/send',
      },
      { ...ASSISTANT_ENV, ASSISTANT_SEND_KEY: 'too-short' },
    ]) {
      const res = await request('GET', '/api/push', adminToken, undefined, envOverride)
      expect(res.status).toBe(200)
      const body = await json<Record<string, unknown>>(res)
      expect(body, JSON.stringify(envOverride)).not.toHaveProperty('assistant')
    }

    // 普通账号即使服务器配好了两个密钥，返回也没有 assistant，ClawBot 照旧能用。
    const userStatusRes = await request(
      'GET',
      '/api/push',
      userToken,
      undefined,
      ASSISTANT_ENV,
    )
    expect(await userStatusRes.json()).not.toHaveProperty('assistant')
    fake.calls.length = 0
    const userQr = await request(
      'POST',
      '/api/push/clawbot/qr',
      userToken,
      {},
      ASSISTANT_ENV,
    )
    expect(userQr.status).toBe(200)
    expect(fake.calls).toHaveLength(1)

    // 管理员配好后 GET 多返回 assistant；以前留下的 ClawBot 行不动。
    const adminStatus = await json<Record<string, unknown>>(
      await request('GET', '/api/push', adminToken, undefined, ASSISTANT_ENV),
    )
    expect(adminStatus.assistant).toEqual({ state: 'ok' })
    expect(adminStatus).toHaveProperty('serverchan')
    expect(await channelRows('admin1')).toEqual(beforeRow)
  })

  it('配好助理以后 409 接口不往外发请求，以前留下的行不动', async () => {
    const adminToken = await addAdmin()
    await bindClawbot(adminToken)
    const beforeRow = await channelRows('admin1')
    fake.calls.length = 0
    for (const [method, path, body] of [
      ['POST', '/api/push/clawbot/qr', {}],
      ['POST', '/api/push/clawbot/check', { pending: 'x' }],
      ['POST', '/api/push/clawbot/hello', { pending: 'x' }],
      ['POST', '/api/push/clawbot/poll', {}],
      ['DELETE', '/api/push/clawbot', undefined],
    ] as const) {
      const res = await request(method, path, adminToken, body, ASSISTANT_ENV)
      expect(res.status, path).toBe(409)
    }
    expect(fake.calls).toHaveLength(0)
    expect(await channelRows('admin1')).toEqual(beforeRow)
  })

  type ReturnCase = {
    name: string
    fetch?: PushServiceDeps['fetch']
    expectedStatus: 'sent' | 'failed'
    expectedError: string | null
    expectedToken: string
    expectedState: 'ok' | 'paused' | 'failed'
  }
  const returnCases: ReturnCase[] = [
      {
        name: '202 ok',
        fetch: assistantResponse(202, { ok: true }),
        expectedStatus: 'sent',
        expectedError: null,
        expectedToken: 'sent',
        expectedState: 'ok',
      },
      {
        name: '202 queued',
        fetch: assistantResponse(202, { queued: true }),
        expectedStatus: 'failed',
        expectedError: 'paused',
        expectedToken: 'paused',
        expectedState: 'paused',
      },
      {
        name: '500 queued',
        fetch: assistantResponse(500, { queued: true }),
        expectedStatus: 'failed',
        expectedError: 'paused',
        expectedToken: 'paused',
        expectedState: 'paused',
      },
      {
        name: 'ret -2',
        fetch: assistantResponse(200, { ret: -2 }),
        expectedStatus: 'failed',
        expectedError: 'paused',
        expectedToken: 'paused',
        expectedState: 'paused',
      },
      {
        name: '断线',
        fetch: async (input, init) => {
          if (String(input) === ASSISTANT_URL) {
            throw new Error('FAKERAWNETWORKASSISTANT')
          }
          return fake.fetch(input, init)
        },
        expectedStatus: 'failed',
        expectedError: 'unconfirmed',
        expectedToken: 'unconfirmed',
        expectedState: 'failed',
      },
      {
        name: '401',
        fetch: assistantResponse(401, { ok: false }),
        expectedStatus: 'failed',
        expectedError: 'failed',
        expectedToken: 'failed',
        expectedState: 'failed',
      },
      {
        name: '404',
        fetch: assistantResponse(404, { ok: false }),
        expectedStatus: 'failed',
        expectedError: 'failed',
        expectedToken: 'failed',
        expectedState: 'failed',
      },
      {
        name: '5xx',
        fetch: assistantResponse(503, { ok: false }),
        expectedStatus: 'failed',
        expectedError: 'failed',
        expectedToken: 'failed',
        expectedState: 'failed',
      },
      {
        name: '坏 JSON',
        fetch: assistantResponse(200, 'not-json'),
        expectedStatus: 'failed',
        expectedError: 'failed',
        expectedToken: 'failed',
        expectedState: 'failed',
      },
      {
        name: '跳转',
        fetch: async (input, init) => {
          if (String(input) === ASSISTANT_URL) {
            return new Response('', {
              status: 302,
              headers: { location: 'https://other.example/x' },
            })
          }
          return fake.fetch(input, init)
        },
        expectedStatus: 'failed',
        expectedError: 'failed',
        expectedToken: 'failed',
        expectedState: 'failed',
      },
      {
        name: '超大内容',
        fetch: async (input, init) => {
          if (String(input) === ASSISTANT_URL) {
            return new Response('x'.repeat(64 * 1024 + 1), { status: 200 })
          }
          return fake.fetch(input, init)
        },
        expectedStatus: 'failed',
        expectedError: 'failed',
        expectedToken: 'failed',
        expectedState: 'failed',
      },
  ]
  for (const item of returnCases) {
    it(`返回表：${item.name}`, async () => {
      await addAdmin()
      const result = await deliverForAdmin(
        `k-${item.name}`,
        'assistant',
        item.fetch,
      )
      expect(result.status, item.name).toBe(item.expectedStatus)
      expect(result.error, item.name).toBe(item.expectedError)
      const row = (await pushLogRows('admin1')).find(
        (r) => r.dedupe_key === `k-${item.name}`,
      )
      const items = JSON.parse(String(row?.items)) as {
        tried: Array<{ via: string; result: string }>
      }
      expect(items.tried, item.name).toEqual([
        { via: 'assistant', result: item.expectedToken },
      ])
      const status = await json<Record<string, unknown>>(
        await request('GET', '/api/push', await login('admin1'), undefined, ASSISTANT_ENV),
      )
      expect(
        (status.assistant as { state: string }).state,
        item.name,
      ).toBe(item.expectedState)
    })
  }

  it('返回表：超时', async () => {
    // deliverForAdmin 直接调业务层，不需要登录会话；只准备管理员的用户行。
    await insertUser('admin1', 'admin1', 'admin')
    // 超时：同样算分不清、出错。
    vi.useFakeTimers()
    const started = deferred()
    const hanging = async (input: string, init?: RequestInit) => {
      if (String(input) === ASSISTANT_URL) {
        started.resolve()
        return new Promise<Response>(() => {})
      }
      return fake.fetch(input, init)
    }
    const pending = deliverForAdmin('k-timeout', 'assistant', hanging)
    // 等前面的数据库准备走完、真的发到助理那一下，再推进假时钟。
    await started.promise
    await vi.advanceTimersByTimeAsync(15_000)
    const timeoutResult = await pending
    vi.useRealTimers()
    expect(timeoutResult).toMatchObject({
      status: 'failed',
      via: 'assistant',
      error: 'unconfirmed',
    })
  })

  it('停了、出错了改用 Server酱 带对应文字；下一次照样先试微信助理，成功就变回正常', async () => {
    const token = await addAdmin()
    await bindServerchan(token)
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    fake.assistant = () => ({ queued: true })
    fake.calls.length = 0
    let result = await deliverForAdmin('k-paused-fallback')
    expect(result).toMatchObject({
      status: 'sent',
      via: 'serverchan',
      fellBack: true,
      error: null,
    })
    expect(fake.assistantCalls()).toHaveLength(1)
    expect(fake.assistantCalls()[0]?.headers.Authorization).toBe(
      `Bearer ${ASSISTANT_KEY}`,
    )
    const pausedForm = fake.serverchanCalls().at(-1)
    expect(pausedForm?.get('desp')).toContain(
      '微信助理发不出去了，去跟它说一句话就能恢复。',
    )
    expect(fake.assistantCalls()[0]?.body).toEqual({
      text: '【小日子】标题\n第一行',
      keep: false,
    })
    let status = await json<Record<string, unknown>>(
      await request('GET', '/api/push', token, undefined, ASSISTANT_ENV),
    )
    expect(status.assistant).toEqual({ state: 'paused' })

    fake.calls.length = 0
    fake.assistant = () => ({ ok: true })
    fake.sendClawbot = () => ({ ret: 0, message_id: 'should-not-use' })
    result = await deliverForAdmin('k-after-paused')
    expect(result).toMatchObject({
      status: 'sent',
      via: 'assistant',
      fellBack: false,
    })
    expect(fake.assistantCalls()).toHaveLength(1)
    expect(fake.serverchanCalls()).toHaveLength(0)
    status = await json<Record<string, unknown>>(
      await request('GET', '/api/push', token, undefined, ASSISTANT_ENV),
    )
    expect(status.assistant).toEqual({ state: 'ok' })

    // 出错了也是下一次先试它；改用 Server酱 时带出错文字。
    fake.calls.length = 0
    fake.assistant = () => new Response('oops', { status: 500 })
    result = await deliverForAdmin('k-failed-fallback')
    expect(result).toMatchObject({
      status: 'sent',
      via: 'serverchan',
      fellBack: true,
    })
    expect(fake.serverchanCalls().at(-1)?.get('desp')).toContain(
      '微信助理出错了，去它的设置页看「最近一次出错」。',
    )
    status = await json<Record<string, unknown>>(
      await request('GET', '/api/push', token, undefined, ASSISTANT_ENV),
    )
    expect(status.assistant).toEqual({ state: 'failed' })

    fake.calls.length = 0
    fake.assistant = () => ({ queued: false, ok: true })
    result = await deliverForAdmin('k-after-failed')
    expect(result).toMatchObject({
      status: 'sent',
      via: 'assistant',
      fellBack: false,
    })
    expect(fake.assistantCalls()).toHaveLength(1)
    expect(fake.serverchanCalls()).toHaveLength(0)
  })

  it('两种都绑了、助理返回 ok:true 但 last_user_message_at:null：只记一次，最后由 Server酱 发出并带停了那句', async () => {
    const token = await addAdmin('admin7')
    await bindServerchan(token)
    fake.assistant = () => ({
      ok: true,
      sent: 1,
      left: 9,
      last_user_message_at: null,
    })
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    fake.calls.length = 0
    const result = await deliverForAdmin(
      'k-null-fallback',
      'auto',
      undefined,
      'admin7',
    )
    expect(result).toMatchObject({
      status: 'sent',
      via: 'serverchan',
      fellBack: true,
      error: null,
    })
    expect(fake.assistantCalls()).toHaveLength(1)
    expect(fake.serverchanCalls()).toHaveLength(1)
    const desp = fake.serverchanCalls()[0]?.get('desp') ?? ''
    const hint = '微信助理发不出去了，去跟它说一句话就能恢复。'
    expect(desp.endsWith(`\n${hint}`)).toBe(true)
    expect(desp.split('\n').at(-1)).toBe(hint)
    const logs = (await pushLogRows('admin7')).filter(
      (row) => row.dedupe_key === 'k-null-fallback',
    )
    expect(logs).toHaveLength(1)
    expect(logs[0]?.status).toBe('sent')
    expect(JSON.parse(String(logs[0]?.items)).tried).toEqual([
      { via: 'assistant', result: 'paused' },
      { via: 'serverchan', result: 'sent' },
    ])
  })

  it('助理返回 last_user_message_at:null 且没绑 Server酱：不记成发出，和停了的结果一样', async () => {
    await addAdmin('admin8')
    fake.assistant = () => ({
      ok: true,
      sent: 1,
      left: 9,
      last_user_message_at: null,
    })
    fake.calls.length = 0
    const result = await deliverForAdmin(
      'k-null-no-serverchan',
      'auto',
      undefined,
      'admin8',
    )
    expect(result).toEqual({
      status: 'failed',
      via: 'assistant',
      fellBack: false,
      error: 'paused',
    })
    expect(fake.assistantCalls()).toHaveLength(1)
    expect(fake.serverchanCalls()).toHaveLength(0)
    const logs = (await pushLogRows('admin8')).filter(
      (row) => row.dedupe_key === 'k-null-no-serverchan',
    )
    expect(logs).toHaveLength(1)
    expect(logs[0]?.status).toBe('failed')
    expect(logs[0]?.error).toBe('paused')
    expect(JSON.parse(String(logs[0]?.items)).tried).toEqual([
      { via: 'assistant', result: 'paused' },
    ])
  })

  it('定时发日程提醒和每日汇总：说 null 时改用 Server酱，同一条不发两遍，下一分钟再跑也不再发', async () => {
    const token = await addAdmin('admin9')
    await bindServerchan(token)
    await seedReminderPrefs('admin9')
    await seedReminderEvent({
      userId: 'admin9',
      title: '大学英语',
      date: '2026-12-16',
      startTime: '10:00',
      endTime: '11:00',
      remindMinutes: 15,
    })
    fake.assistant = () => ({
      ok: true,
      sent: 1,
      left: 9,
      last_user_message_at: null,
    })
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    const hint = '微信助理发不出去了，去跟它说一句话就能恢复。'

    // 每日汇总：北京时间 2026-12-15 07:30。
    fake.calls.length = 0
    const summaryAt = Date.parse('2026-12-14T23:30:00Z')
    let stats = await runAssistantReminderJob(summaryAt)
    expect(stats.sent).toBe(1)
    expect(fake.assistantCalls()).toHaveLength(1)
    expect(fake.serverchanCalls()).toHaveLength(1)
    expect(fake.serverchanCalls()[0]?.get('desp')?.split('\n').at(-1)).toBe(hint)
    stats = await runAssistantReminderJob(summaryAt)
    expect(stats.sent).toBe(0)
    stats = await runAssistantReminderJob(summaryAt + 60_000)
    expect(stats.sent).toBe(0)
    expect(fake.assistantCalls()).toHaveLength(1)
    expect(fake.serverchanCalls()).toHaveLength(1)
    expect(
      (await pushLogRows('admin9')).filter(
        (row) =>
          row.dedupe_key === 'summary:2026-12-15' && row.status === 'sent',
      ),
    ).toHaveLength(1)

    // 日程提醒：北京时间 2026-12-16 09:45，提前 15 分钟。
    fake.calls.length = 0
    const reminderAt = Date.parse('2026-12-16T01:45:00Z')
    stats = await runAssistantReminderJob(reminderAt)
    expect(stats.sent).toBe(1)
    expect(fake.assistantCalls()).toHaveLength(1)
    expect(fake.serverchanCalls()).toHaveLength(1)
    expect(fake.serverchanCalls()[0]?.get('desp')?.split('\n').at(-1)).toBe(hint)
    stats = await runAssistantReminderJob(reminderAt)
    expect(stats.sent).toBe(0)
    stats = await runAssistantReminderJob(reminderAt + 60_000)
    expect(stats.sent).toBe(0)
    expect(fake.assistantCalls()).toHaveLength(1)
    expect(fake.serverchanCalls()).toHaveLength(1)
    const reminderLogs = (await pushLogRows('admin9')).filter(
      (row) => row.status === 'sent' && String(row.kind) === 'event',
    )
    expect(reminderLogs).toHaveLength(1)
  })

  it('用户说过话以后（last_user_message_at 是数字）：又由微信助理发，不改用也不带那句', async () => {
    const token = await addAdmin('admin10')
    await bindServerchan(token)
    fake.assistant = () => ({
      ok: true,
      sent: 1,
      left: 9,
      last_user_message_at: 1765780800000,
    })
    fake.serverchan = () => ({ code: 0, message: 'ok' })
    fake.calls.length = 0
    const result = await deliverForAdmin(
      'k-number-assistant',
      'auto',
      undefined,
      'admin10',
    )
    expect(result).toMatchObject({
      status: 'sent',
      via: 'assistant',
      fellBack: false,
      error: null,
    })
    expect(fake.assistantCalls()).toHaveLength(1)
    expect(fake.serverchanCalls()).toHaveLength(0)
    const text = String(fake.assistantCalls()[0]?.body?.text ?? '')
    expect(text).toBe('【小日子】标题\n第一行')
    expect(text).not.toContain(
      '微信助理发不出去了，去跟它说一句话就能恢复。',
    )
    const logs = (await pushLogRows('admin10')).filter(
      (row) => row.dedupe_key === 'k-number-assistant',
    )
    expect(logs).toHaveLength(1)
    expect(logs[0]?.status).toBe('sent')
    expect(JSON.parse(String(logs[0]?.items)).tried).toEqual([
      { via: 'assistant', result: 'sent' },
    ])
  })

  it('改用 Server酱 最后一句：404 非助理 JSON 说没连上，401、404 JSON、超时说出错，queued 说停了', async () => {
    const token = await addAdmin('admin4')
    await bindServerchan(token, FAKE_SENDKEY)
    const failedHint = '微信助理出错了，去它的设置页看「最近一次出错」。'
    const cases: Array<{
      key: string
      fetch: PushServiceDeps['fetch']
      expected: string
    }> = [
      {
        key: 'k-fb-404-html',
        fetch: async (input, init) => {
          if (String(input) === ASSISTANT_URL) {
            return new Response('<html><body>1042</body></html>', {
              status: 404,
              headers: { 'content-type': 'text/html' },
            })
          }
          return fake.fetch(input, init)
        },
        // Server酱 正文按 Markdown 转义，短横线在原文里是 \-
        expected: '没连上微信助理，看一下 xiaorizi\\-cron 的绑定。',
      },
      {
        key: 'k-fb-404-json',
        fetch: assistantResponse(404, { ok: false }),
        expected: failedHint,
      },
      {
        key: 'k-fb-401-json',
        fetch: assistantResponse(401, { error: 'bad key' }),
        expected: failedHint,
      },
      {
        key: 'k-fb-queued',
        fetch: assistantResponse(202, { queued: true }),
        expected: '微信助理发不出去了，去跟它说一句话就能恢复。',
      },
    ]
    for (const item of cases) {
      const result = await deliverForAdmin(
        item.key,
        'auto',
        item.fetch,
        'admin4',
      )
      expect(result, item.key).toMatchObject({
        status: 'sent',
        via: 'serverchan',
        fellBack: true,
      })
      const desp = fake.serverchanCalls().at(-1)?.get('desp') ?? ''
      expect(desp.split('\n').at(-1), item.key).toBe(item.expected)
    }

    vi.useFakeTimers()
    try {
      const hanging: PushServiceDeps['fetch'] = async (input, init) => {
        if (String(input) === ASSISTANT_URL) {
          return new Promise<Response>(() => {})
        }
        return fake.fetch(input, init)
      }
      const pending = deliverForAdmin(
        'k-fb-timeout',
        'auto',
        hanging,
        'admin4',
      )
      await vi.advanceTimersByTimeAsync(15_000)
      const result = await pending
      expect(result).toMatchObject({
        status: 'sent',
        via: 'serverchan',
        fellBack: true,
      })
      const desp = fake.serverchanCalls().at(-1)?.get('desp') ?? ''
      expect(desp.split('\n').at(-1)).toBe(failedHint)
    } finally {
      vi.useRealTimers()
    }
  })

  it('微信助理失败日志只有类别和 HTTP 状态码数字', async () => {
    await addAdmin('admin5')
    const logs: string[] = []
    const spies = ['log', 'info', 'warn', 'error', 'debug'] as const
    const consoleSpies = spies.map((method) =>
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logs.push(args.map((arg) => String(arg)).join(' '))
      }),
    )
    try {
      const raw = 'FAKERAWASSISTANTRESPONSEONLYFORTEST'
      await deliverForAdmin(
        'k-log-404-html',
        'assistant',
        async (input, init) => {
          if (String(input) === ASSISTANT_URL) {
            return new Response(`<html>${raw}</html>`, {
              status: 404,
              headers: { 'content-type': 'text/html' },
            })
          }
          return fake.fetch(input, init)
        },
        'admin5',
      )
      await deliverForAdmin(
        'k-log-401-json',
        'assistant',
        assistantResponse(401, { error: raw }),
        'admin5',
      )
      expect(logs).toContain(
        'assistant send failed category=unreachable status=404',
      )
      expect(logs).toContain('assistant send failed category=error status=401')
      const all = logs.join('\n')
      for (const forbidden of [ASSISTANT_URL, ASSISTANT_KEY, raw, '【小日子】']) {
        expect(all).not.toContain(forbidden)
      }
    } finally {
      consoleSpies.forEach((spy) => spy.mockRestore())
    }
  })

  it('点进去只试微信助理、不改用 Server酱；测试返回分得清停了和出错，别人传 assistant 是 400', async () => {
    const token = await addAdmin('admin2')
    await bindServerchan(token)
    fake.calls.length = 0
    fake.assistant = () => ({ queued: true })
    const res = await deliverForAdmin(
      'k-detail-paused',
      'assistant',
      undefined,
      'admin2',
    )
    expect(res).toMatchObject({
      status: 'failed',
      via: 'assistant',
      fellBack: false,
      error: 'paused',
    })
    expect(fake.serverchanCalls()).toHaveLength(0)

    // HTTP 测试接口：detail via assistant 停了 -> result=paused，push.assistant.state=paused。
    setClock(() => NOW + 6_000)
    const httpRes = await request(
      'POST',
      '/api/push/test',
      token,
      { via: 'assistant' },
      ASSISTANT_ENV,
    )
    expect(httpRes.status).toBe(200)
    const httpBody = await json<LooseBody>(httpRes)
    expect(httpBody).toMatchObject({
      result: 'paused',
      via: 'assistant',
      fellBack: false,
    })
    expect(httpBody.push.assistant).toEqual({ state: 'paused' })

    // 出错了 -> result=failed，状态 failed。
    setClock(() => NOW + 12_000)
    fake.assistant = () => new Response('bad', { status: 500 })
    const failedRes = await request(
      'POST',
      '/api/push/test',
      token,
      { via: 'assistant' },
      ASSISTANT_ENV,
    )
    const failedBody = await json<LooseBody>(failedRes)
    expect(failedBody).toMatchObject({ result: 'failed', via: 'assistant' })
    expect(failedBody.push.assistant).toEqual({ state: 'failed' })

    // 发出去了 -> 马上变回正常；测试文字和 keep:false 都对。
    setClock(() => NOW + 18_000)
    fake.assistant = () => ({ ok: true })
    fake.calls.length = 0
    const sentRes = await request(
      'POST',
      '/api/push/test',
      token,
      { via: 'auto' },
      ASSISTANT_ENV,
    )
    const sentBody = await json<LooseBody>(sentRes)
    expect(sentBody).toMatchObject({
      result: 'sent',
      via: 'assistant',
      fellBack: false,
    })
    expect(sentBody.push.assistant).toEqual({ state: 'ok' })
    expect(fake.assistantCalls()[0]?.body).toEqual({
      text: TEST_TEXT,
      keep: false,
    })

    // 别的账号传 via=assistant：400，不往外发请求，也不多建测试记录。
    fake.calls.length = 0
    setClock(() => NOW + 24_000)
    const normalUser = await login('u1')
    const beforeLogs = await pushLogRows('u1')
    const badRes = await request(
      'POST',
      '/api/push/test',
      normalUser,
      { via: 'assistant' },
      ASSISTANT_ENV,
    )
    expect(badRes.status).toBe(400)
    expect(fake.calls).toHaveLength(0)
    expect(await pushLogRows('u1')).toEqual(beforeLogs)
  })

  it('网址、密钥和返回原文不进日志、接口返回和 push_log', async () => {
    const token = await addAdmin('admin3')
    const logs: string[] = []
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logs.push(args.map((arg) => String(arg)).join(' '))
      })
    }
    const responses: string[] = []
    for (const [key, body] of [
      ['k-leak-ok', { ok: true, raw: FAKE_RAW_TEXT }],
      ['k-leak-queued', { queued: true, raw: FAKE_RAW_TEXT }],
      ['k-leak-failed', { ok: false, raw: FAKE_RAW_TEXT }],
    ] as const) {
      fake.assistant = () =>
        new Response(JSON.stringify(body), { status: 200 })
      await deliverForAdmin(key, 'auto', undefined, 'admin3')
      const res = await request('GET', '/api/push', token, undefined, ASSISTANT_ENV)
      responses.push(await res.text())
    }
    const allLogs = logs.join('\n')
    const allResponses = responses.join('\n')
    const logsAndDb = JSON.stringify({
      logs: allLogs,
      responses: allResponses,
      pushLog: await pushLogRows('admin3'),
      channels: await channelRows('admin3'),
    })
    for (const forbidden of [
      'assistant.example',
      ASSISTANT_URL,
      ASSISTANT_KEY,
      FAKE_RAW_TEXT,
    ]) {
      expect(logsAndDb).not.toContain(forbidden)
    }
  })

  it('查微信助理状态只按时间取最近一条，不把发送记录全取出来', async () => {
    const token = await addAdmin('admin5')
    for (let i = 0; i < 60; i += 1) {
      await execSql(
        `INSERT INTO push_log (id, user_id, kind, dedupe_key, status, items, error, created_at)
         VALUES (?, 'admin5', 'summary', ?, 'sent', ?, NULL, ?)`,
        [
          `old-${i}`,
          `old-key-${i}`,
          JSON.stringify({
            keys: [`old-key-${i}`],
            tried: [{ via: i === 0 ? 'assistant' : 'clawbot', result: 'sent' }],
          }),
          new Date(NOW - 10 * 60_000 - i * 1000).toISOString(),
        ],
      )
    }
    let returnedRows = 0
    const wrap = (stmt: PreparedStatementLike): PreparedStatementLike =>
      new Proxy(stmt, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target)
          if (typeof value !== 'function') return value
          if (prop === 'bind') {
            return (...args: unknown[]) =>
              wrap(
                (value as (...a: unknown[]) => PreparedStatementLike).apply(
                  target,
                  args,
                ),
              )
          }
          if (prop === 'all') {
            return async (...args: unknown[]) => {
              const result = await (
                value as (...a: unknown[]) => Promise<{ results?: unknown[] }>
              ).apply(target, args)
              returnedRows += result.results?.length ?? 0
              return result
            }
          }
          return (...args: unknown[]) =>
            (value as (...a: unknown[]) => unknown).apply(target, args)
        },
      }) as PreparedStatementLike
    const rawDb = rawTestDb()
    const spyDb = new Proxy(rawDb, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target)
        if (typeof value !== 'function') return value
        if (prop === 'prepare') {
          return (sql: string) => {
            const stmt = (
              value as (sql: string) => PreparedStatementLike
            ).call(target, sql)
            if (sql.includes('FROM push_log')) return wrap(stmt)
            return stmt
          }
        }
        return (...args: unknown[]) =>
          (value as (...a: unknown[]) => unknown).apply(target, args)
      },
    }) as Env['DB']
    const res = await request('GET', '/api/push', token, undefined, {
      ...ASSISTANT_ENV,
      DB: spyDb,
    })
    const body = await json<Record<string, unknown>>(res)
    expect(body.assistant).toEqual({ state: 'ok' })
    expect(returnedRows).toBeLessThanOrEqual(1)
  })

  it('文字和 ClawBot 一样拼：不转义、1500 封顶、拦词不发、不加还能再发几条', async () => {
    await addAdmin('admin6')
    let captured = ''
    fake.assistant = (body) => {
      captured = String(body?.text ?? '')
      return { ok: true }
    }
    const longLine = '长'.repeat(2000)
    const sent = await deliver(
      db(),
      {
        userId: 'admin6',
        title: '标题',
        lines: [longLine],
        kind: 'summary',
        dedupeKey: 'k-assistant-long',
        via: 'auto',
      },
      adminDeps(),
    )
    expect(sent.status).toBe('sent')
    expect(captured.length).toBeLessThanOrEqual(1500)
    expect(captured.startsWith('【小日子】标题\n')).toBe(true)
    expect(captured).not.toContain('还能再发')
    expect(captured).not.toContain('回我一个字')

    fake.calls.length = 0
    const banned = await deliver(
      db(),
      {
        userId: 'admin6',
        title: '今天：月经提醒',
        lines: [],
        kind: 'summary',
        dedupeKey: 'k-assistant-banned',
        via: 'auto',
      },
      adminDeps(),
    )
    expect(banned).toMatchObject({ status: 'failed', error: 'banned' })
    expect(fake.assistantCalls()).toHaveLength(0)
  })

  it('管理员缺一个密钥或不是管理员时走原来的路', async () => {
    const adminToken = await addAdmin('admin4')
    await bindClawbot(adminToken)
    fake.calls.length = 0
    fake.sendClawbot = () => ({ ret: 0, message_id: 'claw-ok' })
    // 只有网址没有密钥：管理员仍按 ClawBot 发，不请求助理。
    const result = await deliver(
      db(),
      {
        userId: 'admin4',
        title: '标题',
        lines: ['第一行'],
        kind: 'summary',
        dedupeKey: 'k-admin-no-key',
        via: 'auto',
      },
      serviceDeps({
        role: 'admin',
        assistant: null,
      }),
    )
    expect(result).toMatchObject({ status: 'sent', via: 'clawbot' })
    expect(fake.assistantCalls()).toHaveLength(0)
  })
})
