import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import app from './index.ts'
import { ApiError } from './errors.ts'
import { requireAdmin } from './middleware.ts'
import { hashPassword } from './auth/password.ts'
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_COOKIE_LOCAL,
  SESSION_COOKIE_PROD,
  sessionCookieName,
} from './auth/session.ts'
import { newUuidV7 } from './platform/id.ts'
import { resetClock, setClock } from './platform/clock.ts'
import { attemptKey } from './services/loginAttempts.ts'
import {
  execSql,
  prepareDatabase,
  queryAll,
} from './platform/test-utils.ts'

const PEPPER = 'x'.repeat(43)
const SETUP_TOKEN = 'setup-token-12345'
const PASSWORD = 'correct horse battery'
const BASE = 'https://example.com'
const LOCAL_BASE = 'http://127.0.0.1'

const NOW = Date.UTC(2026, 11, 15, 4, 0, 0)

function testEnv(overrides: Record<string, unknown> = {}): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    SESSION_PEPPER: PEPPER,
    SETUP_TOKEN,
    ...overrides,
  } as Env
}

async function post(
  path: string,
  body: unknown,
  e: Env = testEnv(),
  base: string = BASE,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  return app.request(
    `${base}${path}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: base,
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    },
    e,
  )
}

async function get(
  path: string,
  e: Env = testEnv(),
  base: string = BASE,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  return app.request(
    `${base}${path}`,
    { method: 'GET', headers: extraHeaders },
    e,
  )
}

async function insertPasswordUser(
  id: string,
  username: string,
  role: 'admin' | 'user' = 'user',
  password: string = PASSWORD,
): Promise<void> {
  const hash = await hashPassword(password)
  await execSql(
    `INSERT INTO users (
      id, username, nickname, password_hash, password_salt, password_iterations, role
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, username, username, hash.hash, hash.salt, hash.iterations, role],
  )
}

async function createSession(
  userId: string,
  pepper: string = PEPPER,
  expiresAt: string = '2030-01-01T00:00:00.000Z',
): Promise<string> {
  const token = generateSessionToken()
  const tokenHash = await hashSessionToken(pepper, token)
  await execSql(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?)`,
    [newUuidV7(), userId, tokenHash, expiresAt, '2026-12-15T00:00:00.000Z'],
  )
  return token
}

function cookie(token: string, name: string): string {
  return `${name}=${token}`
}

async function bodyJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>
}

async function responseSnapshot(res: Response): Promise<{
  status: number
  body: string
  headers: Array<[string, string]>
}> {
  const headers = [...res.headers.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )
  return { status: res.status, body: await res.text(), headers }
}

async function loginAttemptRow(
  username: string,
): Promise<{ failed_count: number; locked_until: string | null } | undefined> {
  const key = await attemptKey(PEPPER, 'login', username)
  const rows = await queryAll<{
    failed_count: number
    locked_until: string | null
  }>(
    'SELECT failed_count, locked_until FROM login_attempts WHERE key = ?',
    [key],
  )
  return rows[0]
}

beforeEach(async () => {
  await prepareDatabase()
  setClock(() => NOW)
})

afterEach(() => {
  resetClock()
})

describe('中间件', () => {
  it('所有 /api/ 响应（含出错）带 Cache-Control: no-store 和 nosniff', async () => {
    const res = await get('/api/health')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    const missing = await get('/api/setup/status')
    expect(missing.headers.get('cache-control')).toBe('no-store')
    expect(missing.headers.get('x-content-type-options')).toBe('nosniff')

    const noCookie = await get('/api/auth/me')
    expect(noCookie.status).toBe(401)
    const noOrigin = await app.request(
      `${BASE}/api/auth/login`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      },
      testEnv(),
    )
    expect(noOrigin.status).toBe(403)
    const badContentType = await app.request(
      `${BASE}/api/auth/login`,
      {
        method: 'POST',
        headers: { 'content-type': 'text/plain', origin: BASE },
        body: 'hello',
      },
      testEnv(),
    )
    expect(badContentType.status).toBe(415)
    const badInput = await post('/api/auth/login', {})
    expect(badInput.status).toBe(400)
    const tooLarge = await post('/api/auth/login', {
      username: 'a'.repeat(17 * 1024),
      password: 'b',
    })
    expect(tooLarge.status).toBe(413)
    const notConfigured = await get(
      '/api/setup/status',
      testEnv({ SESSION_PEPPER: undefined }),
    )
    expect(notConfigured.status).toBe(503)

    await insertPasswordUser('u1', 'alice')
    const token = await createSession('u1')
    const notFound = await get('/api/nope', testEnv(), BASE, {
      cookie: cookie(token, sessionCookieName(new URL(BASE))),
    })
    expect(notFound.status).toBe(404)

    const brokenDb = {
      prepare() {
        throw new Error('secret database failure detail')
      },
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const internal = await app.request(
      `${BASE}/api/setup/status`,
      undefined,
      { DB: brokenDb, SESSION_PEPPER: PEPPER } as unknown as Env,
    )
    spy.mockRestore()
    expect(internal.status).toBe(500)

    for (const response of [
      res,
      missing,
      noCookie,
      noOrigin,
      badContentType,
      badInput,
      tooLarge,
      notConfigured,
      notFound,
      internal,
    ]) {
      expect(response.headers.get('cache-control'), String(response.status)).toBe(
        'no-store',
      )
      expect(
        response.headers.get('x-content-type-options'),
        String(response.status),
      ).toBe('nosniff')
    }
  })

  it('HEAD /api/health 放行并返回 200', async () => {
    const res = await app.request(
      `${BASE}/api/health`,
      { method: 'HEAD' },
      testEnv(),
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('白名单同时看请求方法：POST /api/health、GET /api/auth/logout 都要登录', async () => {
    const postHealth = await post('/api/health', {})
    expect(postHealth.status).toBe(401)
    const getLogout = await get('/api/auth/logout')
    expect(getLogout.status).toBe(401)
  })

  it('SESSION_PEPPER 缺省或过短：除 /api/health 外都 503 NOT_CONFIGURED', async () => {
    const noPepper = testEnv({ SESSION_PEPPER: undefined })
    const res = await get('/api/setup/status', noPepper)
    expect(res.status).toBe(503)
    await expect(bodyJson(res)).resolves.toEqual({
      error: { code: 'NOT_CONFIGURED', message: '服务器还没配置好，请稍后再试' },
    })

    const short = testEnv({ SESSION_PEPPER: 'short' })
    expect((await get('/api/auth/me', short)).status).toBe(503)

    // health 不受影响
    expect((await get('/api/health', noPepper)).status).toBe(200)
  })

  it('POST 缺 Origin、Origin 不同、Origin 为 null 都 403', async () => {
    const noOrigin = await app.request(
      `${BASE}/api/auth/login`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'a', password: 'b' }),
      },
      testEnv(),
    )
    expect(noOrigin.status).toBe(403)
    await expect(bodyJson(noOrigin)).resolves.toEqual({
      error: { code: 'INVALID_ORIGIN', message: '请求来源不被允许' },
    })

    const wrongOrigin = await app.request(
      `${BASE}/api/auth/login`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
        },
        body: JSON.stringify({ username: 'a', password: 'b' }),
      },
      testEnv(),
    )
    expect(wrongOrigin.status).toBe(403)

    const nullOrigin = await app.request(
      `${BASE}/api/auth/login`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'null' },
        body: JSON.stringify({ username: 'a', password: 'b' }),
      },
      testEnv(),
    )
    expect(nullOrigin.status).toBe(403)
  })

  it('Origin 只比前缀的恶意来源（站点.evil.com）也 403', async () => {
    const res = await app.request(
      `${BASE}/api/auth/login`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: `${BASE}.evil.com`,
        },
        body: JSON.stringify({ username: 'alice', password: 'password123' }),
      },
      testEnv(),
    )
    expect(res.status).toBe(403)
    await expect(bodyJson(res)).resolves.toEqual({
      error: { code: 'INVALID_ORIGIN', message: '请求来源不被允许' },
    })
  })

  it('先查 Origin 再读请求体：没有 Origin 的超大流不会被读取', async () => {
    let pulls = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1
        controller.enqueue(new Uint8Array(2048))
        if (pulls >= 100) controller.close()
      },
    })
    const request = new Request(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit)
    // Request 构造本身可能预读一块；从进入应用前开始数。
    pulls = 0
    const res = await app.request(request, undefined, testEnv())
    expect(res.status).toBe(403)
    expect(pulls).toBe(0)
  })

  it('没有 Content-Length 时边读边数：超过 16 KB 立刻停并 413', async () => {
    let pulls = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1
        controller.enqueue(new Uint8Array(2048))
        if (pulls >= 100) controller.close()
      },
    })
    const request = new Request(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE,
      },
      body: stream,
      duplex: 'half',
    } as RequestInit)
    const res = await app.request(request, undefined, testEnv())
    expect(res.status).toBe(413)
    expect(pulls).toBeLessThanOrEqual(10)
    await expect(bodyJson(res)).resolves.toEqual({
      error: { code: 'BODY_TOO_LARGE', message: '请求内容太大了' },
    })
  })

  it('请求体超过 16 KB 返回 413', async () => {
    const res = await app.request(
      `${BASE}/api/auth/login`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: BASE },
        body: JSON.stringify({ username: 'a'.repeat(17 * 1024), password: 'b' }),
      },
      testEnv(),
    )
    expect(res.status).toBe(413)
    await expect(bodyJson(res)).resolves.toEqual({
      error: { code: 'BODY_TOO_LARGE', message: '请求内容太大了' },
    })
  })

  it('有请求体但不是 application/json 返回 415', async () => {
    const res = await app.request(
      `${BASE}/api/auth/login`,
      {
        method: 'POST',
        headers: { 'content-type': 'text/plain', origin: BASE },
        body: 'hello',
      },
      testEnv(),
    )
    expect(res.status).toBe(415)
  })

  it('未登录访问任何非白名单 /api/ 返回 401，登录后访问不存在返回 404', async () => {
    const noCookie = await get('/api/auth/me')
    expect(noCookie.status).toBe(401)
    expect(noCookie.headers.get('set-cookie')).toBeNull()
    expect((await get('/api/nope')).status).toBe(401)

    await insertPasswordUser('u1', 'alice')
    const token = await createSession('u1')
    const res = await get('/api/nope', testEnv(), BASE, {
      cookie: cookie(token, sessionCookieName(new URL(BASE))),
    })
    expect(res.status).toBe(404)
    await expect(bodyJson(res)).resolves.toEqual({
      error: { code: 'NOT_FOUND', message: '接口不存在' },
    })
  })

  it('从 app.routes 自动列出：每个注册路由未登录时都是 401（白名单除外）', async () => {
    const whitelist = new Set([
      'GET /api/health',
      'HEAD /api/health',
      'GET /api/setup/status',
      'POST /api/setup',
      'POST /api/auth/login',
      'POST /api/auth/logout',
      'POST /api/auth/recover',
      'POST /api/auth/register',
    ])
    const methods = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'])
    const routes = app.routes.filter(
      (r) =>
        r.path.startsWith('/api/') &&
        !r.path.includes('*') &&
        methods.has(r.method),
    )
    expect(routes.length).toBeGreaterThan(0)
    for (const route of routes) {
      const key = `${route.method} ${route.path}`
      const init: RequestInit = { method: route.method }
      if (route.method !== 'GET' && route.method !== 'HEAD') {
        init.headers = { 'content-type': 'application/json', origin: BASE }
        init.body = JSON.stringify({})
      }
      const res = await app.request(`${BASE}${route.path}`, init, testEnv())
      if (whitelist.has(key)) {
        expect(res.status, key).not.toBe(401)
      } else {
        expect(res.status, key).toBe(401)
      }
    }
  })

  it('requireAdmin：普通用户和未登录都 403，管理员放行', () => {
    const admin = {
      id: 'u1',
      username: 'admin',
      nickname: '',
      role: 'admin' as const,
    }
    const user = { ...admin, role: 'user' as const }
    expect(() => requireAdmin({ get: () => admin })).not.toThrow()
    for (const context of [
      { get: () => user },
      { get: () => undefined },
    ]) {
      try {
        requireAdmin(context)
        throw new Error('应当拒绝')
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError)
        expect((error as ApiError).status).toBe(403)
        expect((error as ApiError).code).toBe('FORBIDDEN')
      }
    }
  })

  it('last_seen_at 最多一小时写一次', async () => {
    await insertPasswordUser('u1', 'alice')
    const token = await createSession('u1')
    const ck = cookie(token, sessionCookieName(new URL(BASE)))

    const first = await get('/api/auth/me', testEnv(), BASE, { cookie: ck })
    expect(first.status).toBe(200)
    const afterFirst = await queryAll<{ last_seen_at: string }>(
      'SELECT last_seen_at FROM sessions WHERE user_id = ?',
      ['u1'],
    )
    expect(afterFirst[0].last_seen_at).toBe(new Date(NOW).toISOString())

    setClock(() => NOW + 30 * 60 * 1000)
    const second = await get('/api/auth/me', testEnv(), BASE, { cookie: ck })
    expect(second.status).toBe(200)
    const afterSecond = await queryAll<{ last_seen_at: string }>(
      'SELECT last_seen_at FROM sessions WHERE user_id = ?',
      ['u1'],
    )
    expect(afterSecond[0].last_seen_at).toBe(new Date(NOW).toISOString())

    setClock(() => NOW + 61 * 60 * 1000)
    const third = await get('/api/auth/me', testEnv(), BASE, { cookie: ck })
    expect(third.status).toBe(200)
    const afterThird = await queryAll<{ last_seen_at: string }>(
      'SELECT last_seen_at FROM sessions WHERE user_id = ?',
      ['u1'],
    )
    expect(afterThird[0].last_seen_at).toBe(
      new Date(NOW + 61 * 60 * 1000).toISOString(),
    )
  })
})

describe('设置管理员', () => {
  it('setup/status 返回 needed', async () => {
    const res = await get('/api/setup/status')
    await expect(bodyJson(res)).resolves.toEqual({ needed: true })
    await insertPasswordUser('u1', 'alice', 'admin')
    const after = await get('/api/setup/status')
    await expect(bodyJson(after)).resolves.toEqual({ needed: false })
  })

  it('口令没设或太短 → 503 SETUP_NOT_CONFIGURED', async () => {
    const noToken = testEnv({ SETUP_TOKEN: undefined })
    const res = await post('/api/setup', {
      setupToken: 'x',
      username: 'alice',
      password: PASSWORD,
    }, noToken)
    expect(res.status).toBe(503)
    await expect(bodyJson(res)).resolves.toEqual({
      error: {
        code: 'SETUP_NOT_CONFIGURED',
        message: '初始化口令还没在 Cloudflare 里设好',
      },
    })
    const short = testEnv({ SETUP_TOKEN: 'short' })
    expect(
      (await post('/api/setup', { setupToken: 'x', username: 'alice', password: PASSWORD }, short)).status,
    ).toBe(503)
  })

  it('口令不对 → 401 SETUP_TOKEN_INVALID', async () => {
    const res = await post('/api/setup', {
      setupToken: 'wrong-token-value',
      username: 'alice',
      password: PASSWORD,
    })
    expect(res.status).toBe(401)
    await expect(bodyJson(res)).resolves.toEqual({
      error: { code: 'SETUP_TOKEN_INVALID', message: '口令不对，看看有没有漏字' },
    })
  })

  it('口令不对时不算密码哈希（不调用 PBKDF2）', async () => {
    const deriveSpy = vi.spyOn(crypto.subtle, 'deriveBits')
    const res = await post('/api/setup', {
      setupToken: 'wrong-token-value',
      username: 'alice',
      password: PASSWORD,
    })
    expect(res.status).toBe(401)
    expect(deriveSpy).not.toHaveBeenCalled()
    deriveSpy.mockRestore()
  })

  it('已有管理员 → 409 SETUP_CLOSED', async () => {
    await insertPasswordUser('u1', 'boss', 'admin')
    const res = await post('/api/setup', {
      setupToken: SETUP_TOKEN,
      username: 'alice',
      password: PASSWORD,
    })
    expect(res.status).toBe(409)
    await expect(bodyJson(res)).resolves.toEqual({
      error: { code: 'SETUP_CLOSED', message: '已经有管理员了，设置已关闭' },
    })
  })

  it('用户名和已有普通用户重名 → 409 USERNAME_TAKEN，不写半截数据', async () => {
    await insertPasswordUser('u1', 'alice')
    const res = await post('/api/setup', {
      setupToken: SETUP_TOKEN,
      username: ' Alice ',
      password: PASSWORD,
    })
    expect(res.status).toBe(409)
    await expect(bodyJson(res)).resolves.toEqual({
      error: { code: 'USERNAME_TAKEN', message: '这个用户名已经有人用了' },
    })
    expect(
      await queryAll<{ count: number }>('SELECT count(*) AS count FROM users'),
    ).toEqual([{ count: 1 }])
    expect(
      await queryAll<{ count: number }>(
        'SELECT count(*) AS count FROM recovery_codes',
      ),
    ).toEqual([{ count: 0 }])
    expect(
      await queryAll<{ count: number }>(
        'SELECT count(*) AS count FROM sessions',
      ),
    ).toEqual([{ count: 0 }])
  })

  it('用户名/密码不合规 → 400 对应 code', async () => {
    const badUser = await post('/api/setup', {
      setupToken: SETUP_TOKEN,
      username: 'a b',
      password: PASSWORD,
    })
    expect(badUser.status).toBe(400)
    await expect(bodyJson(badUser)).resolves.toMatchObject({
      error: { code: 'INVALID_USERNAME' },
    })

    const badPw = await post('/api/setup', {
      setupToken: SETUP_TOKEN,
      username: 'alice',
      password: 'short',
    })
    expect(badPw.status).toBe(400)
    await expect(bodyJson(badPw)).resolves.toMatchObject({
      error: { code: 'INVALID_PASSWORD' },
    })
  })

  it('多余字段拒绝', async () => {
    const res = await post('/api/setup', {
      setupToken: SETUP_TOKEN,
      username: 'alice',
      password: PASSWORD,
      extra: true,
    })
    expect(res.status).toBe(400)
  })

  it('成功：创建 1 个用户 + 8 个恢复码 + 已登录，返回恢复码明文', async () => {
    const res = await post('/api/setup', {
      setupToken: SETUP_TOKEN,
      username: 'TestUser ',
      password: PASSWORD,
    })
    expect(res.status).toBe(201)
    const body = await bodyJson(res)
    expect(body.user).toEqual({
      username: 'testuser',
      nickname: '',
      role: 'admin',
    })
    const codes = body.recoveryCodes as string[]
    expect(codes).toHaveLength(8)
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    }
    expect(new Set(codes).size).toBe(8)

    const users = await queryAll<{ id: string }>('SELECT id FROM users')
    expect(users).toHaveLength(1)
    const rows = await queryAll<{ id: string }>('SELECT id FROM recovery_codes')
    expect(rows).toHaveLength(8)
    const sessions = await queryAll<{ id: string }>('SELECT id FROM sessions')
    expect(sessions).toHaveLength(1)

    // 已登录：返回的 Cookie 能用于 /api/auth/me
    const setCookie = res.headers.get('set-cookie') ?? ''
    const token = setCookie.match(/__Host-xrz_session=([^;]+)/)?.[1]
    expect(token).toBeTruthy()
    const me = await get('/api/auth/me', testEnv(), BASE, {
      cookie: cookie(token!, SESSION_COOKIE_PROD),
    })
    expect(me.status).toBe(200)
  })

  it('设置新建的会话 30 天到期：差 1 秒有效，刚好到期失效', async () => {
    const res = await post('/api/setup', {
      setupToken: SETUP_TOKEN,
      username: 'alice',
      password: PASSWORD,
    })
    expect(res.status).toBe(201)
    const setCookie = res.headers.get('set-cookie') ?? ''
    const token = setCookie.match(/__Host-xrz_session=([^;]+)/)?.[1]
    expect(token).toBeTruthy()
    const rows = await queryAll<{ expires_at: string }>(
      'SELECT expires_at FROM sessions',
    )
    expect(rows[0].expires_at).toBe(
      new Date(NOW + 30 * 24 * 60 * 60 * 1000).toISOString(),
    )
    const ck = cookie(token!, SESSION_COOKIE_PROD)

    setClock(() => NOW + 30 * 24 * 60 * 60 * 1000 - 1000)
    expect((await get('/api/auth/me', testEnv(), BASE, { cookie: ck })).status).toBe(200)
    setClock(() => NOW + 30 * 24 * 60 * 60 * 1000)
    expect((await get('/api/auth/me', testEnv(), BASE, { cookie: ck })).status).toBe(401)
  })

  it('设置时 User-Agent 最多存 200 个字符', async () => {
    const res = await post(
      '/api/setup',
      {
        setupToken: SETUP_TOKEN,
        username: 'alice',
        password: PASSWORD,
      },
      testEnv(),
      BASE,
      { 'user-agent': 'A'.repeat(300) },
    )
    expect(res.status).toBe(201)
    const rows = await queryAll<{ user_agent: string }>(
      'SELECT user_agent FROM sessions',
    )
    expect(rows[0].user_agent).toBe('A'.repeat(200))
  })

  it('两个请求同时来：只有 1 个用户、8 个恢复码、1 个会话', async () => {
    const [a, b] = await Promise.all([
      post('/api/setup', {
        setupToken: SETUP_TOKEN,
        username: 'alice',
        password: PASSWORD,
      }),
      post('/api/setup', {
        setupToken: SETUP_TOKEN,
        username: 'bob',
        password: PASSWORD,
      }),
    ])
    const statuses = [a.status, b.status].sort()
    expect(statuses).toEqual([201, 409])

    const users = await queryAll<{ id: string }>('SELECT id FROM users')
    expect(users).toHaveLength(1)
    const codes = await queryAll<{ id: string }>('SELECT id FROM recovery_codes')
    expect(codes).toHaveLength(8)
    const sessions = await queryAll<{ id: string }>('SELECT id FROM sessions')
    expect(sessions).toHaveLength(1)
  })

  it('数据库里没有口令、密码、恢复码明文', async () => {
    await post('/api/setup', {
      setupToken: SETUP_TOKEN,
      username: 'alice',
      password: PASSWORD,
    })
    const everything = JSON.stringify(
      await queryAll(
        `SELECT u.password_hash, u.password_salt, s.token_hash, r.code_hash
         FROM users u
         LEFT JOIN sessions s ON s.user_id = u.id
         LEFT JOIN recovery_codes r ON r.user_id = u.id`,
      ),
    )
    expect(everything).not.toContain(PASSWORD)
    expect(everything).not.toContain(SETUP_TOKEN)
    // 恢复码是 8 位随机码，数据库只存哈希，不应出现明文格式的码值本身。
    const codes = await queryAll<{ code_hash: string }>(
      'SELECT code_hash FROM recovery_codes',
    )
    expect(codes).toHaveLength(8)
    for (const row of codes) {
      expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/)
    }
  })
})

describe('登录', () => {
  it('用户名去首尾空格并转小写；TestUser 与 testuser 是同一账号（A12）', async () => {
    await insertPasswordUser('u1', 'testuser')
    const res = await post('/api/auth/login', {
      username: ' TestUser ',
      password: PASSWORD,
    })
    expect(res.status).toBe(200)
    const body = await bodyJson(res)
    expect(body.user).toEqual({ username: 'testuser', nickname: 'testuser', role: 'user' })
  })

  it('密码正确登录成功，建会话并清 Cookie 旧会话', async () => {
    await insertPasswordUser('u1', 'alice')
    const oldToken = await createSession('u1')
    const oldHash = await hashSessionToken(PEPPER, oldToken)

    const res = await app.request(
      `${BASE}/api/auth/login`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          cookie: cookie(oldToken, SESSION_COOKIE_PROD),
        },
        body: JSON.stringify({ username: 'alice', password: PASSWORD }),
      },
      testEnv(),
    )
    expect(res.status).toBe(200)

    const sessions = await queryAll<{ token_hash: string }>(
      'SELECT token_hash FROM sessions WHERE user_id = ?',
      ['u1'],
    )
    expect(sessions).toHaveLength(1)
    expect(sessions[0].token_hash).not.toBe(oldHash)
  })

  it('逐次走完第 1 到 9 次：前 4 次 401，之后按 10、60、180 秒递增锁定（A1）', async () => {
    await insertPasswordUser('u1', 'alice')
    let now = NOW
    const expectedRetrySeconds = [10, 60, 180, 180, 180]
    for (let i = 1; i <= 9; i++) {
      setClock(() => now)
      const res = await post('/api/auth/login', {
        username: 'alice',
        password: 'wrong-password',
      })
      if (i <= 4) {
        expect(res.status, `第 ${i} 次`).toBe(401)
        await expect(bodyJson(res)).resolves.toEqual({
          error: {
            code: 'INVALID_CREDENTIALS',
            message: '用户名或密码不对，再试一次',
          },
        })
        continue
      }
      const retry = expectedRetrySeconds[i - 5]
      expect(res.status, `第 ${i} 次`).toBe(429)
      await expect(bodyJson(res)).resolves.toEqual({
        error: {
          code: 'LOCKED',
          message: '输错太多次了，请稍后再试',
          retryAfterSeconds: retry,
        },
      })
      expect(res.headers.get('retry-after')).toBe(String(retry))
      expect(await loginAttemptRow('alice')).toEqual({
        failed_count: i,
        locked_until: new Date(now + retry * 1000).toISOString(),
      })
      // 拨到锁刚好到期，下一次失败进入下一档。
      now += retry * 1000
    }
    expect((await loginAttemptRow('alice'))?.failed_count).toBe(9)
  })

  it('锁到期前 1 秒密码对也拒绝且不延长；到期那一刻可登录并清零（A1/A2）', async () => {
    await insertPasswordUser('u1', 'alice')
    for (let i = 0; i < 5; i++) {
      const res = await post('/api/auth/login', {
        username: 'alice',
        password: 'wrong-password',
      })
      expect(res.status).toBe(i === 4 ? 429 : 401)
    }
    const locked = {
      failed_count: 5,
      locked_until: new Date(NOW + 10 * 1000).toISOString(),
    }
    expect(await loginAttemptRow('alice')).toEqual(locked)

    setClock(() => NOW + 9 * 1000)
    const early = await post('/api/auth/login', {
      username: 'alice',
      password: PASSWORD,
    })
    expect(early.status).toBe(429)
    await expect(bodyJson(early)).resolves.toEqual({
      error: {
        code: 'LOCKED',
        message: '输错太多次了，请稍后再试',
        retryAfterSeconds: 1,
      },
    })
    expect(early.headers.get('retry-after')).toBe('1')
    expect(await loginAttemptRow('alice')).toEqual(locked)

    setClock(() => NOW + 10 * 1000)
    const onTime = await post('/api/auth/login', {
      username: 'alice',
      password: PASSWORD,
    })
    expect(onTime.status).toBe(200)
    expect(await loginAttemptRow('alice')).toBeUndefined()

    setClock(() => NOW + 11 * 1000)
    const after = await post('/api/auth/login', {
      username: 'alice',
      password: 'wrong-password',
    })
    expect(after.status).toBe(401)
    expect(await loginAttemptRow('alice')).toEqual({
      failed_count: 1,
      locked_until: null,
    })
  })

  it('第 6 次锁定（60 秒）中连续再试 10 次：剩余时间照常减少且不升档', async () => {
    await insertPasswordUser('u1', 'alice')
    for (let i = 0; i < 5; i++) {
      await post('/api/auth/login', {
        username: 'alice',
        password: 'wrong-password',
      })
    }
    const lockStart = NOW + 10 * 1000
    setClock(() => lockStart)
    const sixth = await post('/api/auth/login', {
      username: 'alice',
      password: 'wrong-password',
    })
    expect(sixth.status).toBe(429)
    await expect(bodyJson(sixth)).resolves.toMatchObject({
      error: { code: 'LOCKED', retryAfterSeconds: 60 },
    })
    const lockedRow = {
      failed_count: 6,
      locked_until: new Date(lockStart + 60 * 1000).toISOString(),
    }
    expect(await loginAttemptRow('alice')).toEqual(lockedRow)

    for (let i = 1; i <= 10; i++) {
      setClock(() => lockStart + i * 1000)
      const res = await post('/api/auth/login', {
        username: 'alice',
        password: 'wrong-password',
      })
      const expected = 60 - i
      expect(res.status, `再试第 ${i} 次`).toBe(429)
      await expect(bodyJson(res)).resolves.toEqual({
        error: {
          code: 'LOCKED',
          message: '输错太多次了，请稍后再试',
          retryAfterSeconds: expected,
        },
      })
      expect(res.headers.get('retry-after')).toBe(String(expected))
      expect(await loginAttemptRow('alice')).toEqual(lockedRow)
    }
  })

  it('第 5、6、7 次只要这次输对就能登录并清零（A2）', async () => {
    await insertPasswordUser('u1', 'alice')
    // 第 5 次输对
    for (let i = 0; i < 4; i++) {
      await post('/api/auth/login', { username: 'alice', password: 'wrong' })
    }
    const fifth = await post('/api/auth/login', {
      username: 'alice',
      password: PASSWORD,
    })
    expect(fifth.status).toBe(200)
    expect(await loginAttemptRow('alice')).toBeUndefined()

    // 第 6 次输对（第 5 次锁到期那一刻）
    let base = NOW + 20 * 1000
    setClock(() => base)
    for (let i = 0; i < 5; i++) {
      await post('/api/auth/login', { username: 'alice', password: 'wrong' })
    }
    setClock(() => base + 10 * 1000)
    const sixth = await post('/api/auth/login', {
      username: 'alice',
      password: PASSWORD,
    })
    expect(sixth.status).toBe(200)
    expect(await loginAttemptRow('alice')).toBeUndefined()

    // 第 7 次输对（第 6 次锁到期那一刻）
    base = NOW + 40 * 1000
    setClock(() => base)
    for (let i = 0; i < 5; i++) {
      await post('/api/auth/login', { username: 'alice', password: 'wrong' })
    }
    setClock(() => base + 10 * 1000)
    const sixthWrong = await post('/api/auth/login', {
      username: 'alice',
      password: 'wrong',
    })
    expect(sixthWrong.status).toBe(429)
    setClock(() => base + 10 * 1000 + 60 * 1000)
    const seventh = await post('/api/auth/login', {
      username: 'alice',
      password: PASSWORD,
    })
    expect(seventh.status).toBe(200)
    expect(await loginAttemptRow('alice')).toBeUndefined()
  })

  it('用户名不存在与密码错：状态码、内容、头完全一样，都算一次 PBKDF2', async () => {
    await insertPasswordUser('u1', 'alice')
    const deriveSpy = vi.spyOn(crypto.subtle, 'deriveBits')

    const missing = await post('/api/auth/login', {
      username: 'nobody',
      password: 'whatever-password',
    })
    const missingCalls = deriveSpy.mock.calls.length

    const wrong = await post('/api/auth/login', {
      username: 'alice',
      password: 'wrong-password',
    })
    const wrongCalls = deriveSpy.mock.calls.length - missingCalls

    expect(missing.status).toBe(401)
    expect(wrong.status).toBe(401)
    expect(missingCalls).toBe(1)
    expect(wrongCalls).toBe(1)
    deriveSpy.mockRestore()
    expect(await responseSnapshot(missing)).toEqual(
      await responseSnapshot(wrong),
    )
  })

  it('不存在的用户名和真实用户名：每一档状态码、内容、头都一样', async () => {
    await insertPasswordUser('u1', 'alice')
    const times = [
      NOW,
      NOW,
      NOW,
      NOW,
      NOW,
      NOW + 10 * 1000,
      NOW + 70 * 1000,
      NOW + 250 * 1000,
      NOW + 430 * 1000,
    ]
    const run = async (username: string) => {
      const snapshots = []
      for (const time of times) {
        setClock(() => time)
        const res = await post('/api/auth/login', {
          username,
          password: 'wrong-password',
        })
        snapshots.push(await responseSnapshot(res))
      }
      return snapshots
    }
    const real = await run('alice')
    const missing = await run('nobody')
    expect(missing).toEqual(real)
    expect(real.map((item) => item.status)).toEqual([
      401, 401, 401, 401, 429, 429, 429, 429, 429,
    ])
    expect(
      real.slice(4).map((item) => {
        const body = JSON.parse(item.body) as {
          error: { retryAfterSeconds: number }
        }
        return body.error.retryAfterSeconds
      }),
    ).toEqual([10, 60, 180, 180, 180])
  })

  it('大小写不同的同一用户名算同一个：第 5 次锁定且只有一行', async () => {
    await insertPasswordUser('u1', 'alice')
    for (const username of ['ALICE', 'Alice', 'aLiCe', 'alice']) {
      const res = await post('/api/auth/login', {
        username,
        password: 'wrong-password',
      })
      expect(res.status).toBe(401)
    }
    const fifth = await post('/api/auth/login', {
      username: 'AlIcE',
      password: 'wrong-password',
    })
    expect(fifth.status).toBe(429)
    const rows = await queryAll(
      'SELECT key FROM login_attempts',
    )
    expect(rows).toHaveLength(1)
    const row = await loginAttemptRow('alice')
    expect(row?.failed_count).toBe(5)
    expect(row?.locked_until).not.toBeNull()
  })

  it('计数表只存 HMAC，表里找不到用户名原文', async () => {
    await insertPasswordUser('u1', 'alice')
    await post('/api/auth/login', { username: 'alice', password: 'wrong' })
    await post('/api/auth/login', { username: 'nobody', password: 'wrong' })
    const rows = await queryAll<Record<string, unknown>>(
      'SELECT * FROM login_attempts',
    )
    expect(rows).toHaveLength(2)
    const text = JSON.stringify(rows)
    expect(text).not.toContain('alice')
    expect(text).not.toContain('nobody')
    for (const row of rows) {
      expect(row.key).toMatch(/^[0-9a-f]{64}$/)
    }
    expect(rows.map((row) => row.key)).toContain(
      await attemptKey(PEPPER, 'login', 'alice'),
    )
  })

  it('写入时清理一天前的行，但不删正在锁定的行', async () => {
    const old = new Date(NOW - 25 * 60 * 60 * 1000).toISOString()
    const future = new Date(NOW + 15 * 60 * 1000).toISOString()
    const past = new Date(NOW - 60 * 1000).toISOString()
    await execSql(
      `INSERT INTO login_attempts (key, failed_count, locked_until, updated_at)
       VALUES (?, ?, ?, ?)`,
      ['expired-unlocked', 3, null, old],
    )
    await execSql(
      `INSERT INTO login_attempts (key, failed_count, locked_until, updated_at)
       VALUES (?, ?, ?, ?)`,
      ['active-locked-old', 5, future, old],
    )
    await execSql(
      `INSERT INTO login_attempts (key, failed_count, locked_until, updated_at)
       VALUES (?, ?, ?, ?)`,
      ['expired-locked-old', 5, past, old],
    )
    await post('/api/auth/login', { username: 'someone', password: 'wrong' })
    const keys = (
      await queryAll<{ key: string }>('SELECT key FROM login_attempts')
    ).map((row) => row.key)
    expect(keys).not.toContain('expired-unlocked')
    expect(keys).not.toContain('expired-locked-old')
    expect(keys).toContain('active-locked-old')
    const kept = await queryAll<{
      failed_count: number
      locked_until: string | null
      updated_at: string
    }>(
      `SELECT failed_count, locked_until, updated_at
       FROM login_attempts WHERE key = 'active-locked-old'`,
    )
    expect(kept[0]).toEqual({
      failed_count: 5,
      locked_until: future,
      updated_at: old,
    })
  })

  it('24 小时没试后重新从 1 数；中间一直有人试的不清零', async () => {
    await insertPasswordUser('u1', 'alice')
    await insertPasswordUser('u2', 'bob')

    for (let i = 0; i < 5; i++) {
      await post('/api/auth/login', { username: 'alice', password: 'wrong' })
    }
    expect((await loginAttemptRow('alice'))?.failed_count).toBe(5)

    const DAY = 24 * 60 * 60 * 1000
    setClock(() => NOW + DAY + 1000)
    const aliceRetry = await post('/api/auth/login', {
      username: 'alice',
      password: 'wrong',
    })
    expect(aliceRetry.status).toBe(401)
    expect(await loginAttemptRow('alice')).toEqual({
      failed_count: 1,
      locked_until: null,
    })

    setClock(() => NOW)
    for (let i = 0; i < 5; i++) {
      await post('/api/auth/login', { username: 'bob', password: 'wrong' })
    }
    const t23 = NOW + 23 * 60 * 60 * 1000
    setClock(() => t23)
    const bobSixth = await post('/api/auth/login', {
      username: 'bob',
      password: 'wrong',
    })
    expect(bobSixth.status).toBe(429)
    await expect(bodyJson(bobSixth)).resolves.toMatchObject({
      error: { code: 'LOCKED', retryAfterSeconds: 60 },
    })
    expect(await loginAttemptRow('bob')).toEqual({
      failed_count: 6,
      locked_until: new Date(t23 + 60 * 1000).toISOString(),
    })

    const t46 = NOW + 46 * 60 * 60 * 1000
    setClock(() => t46)
    const bobSeventh = await post('/api/auth/login', {
      username: 'bob',
      password: 'wrong',
    })
    expect(bobSeventh.status).toBe(429)
    await expect(bodyJson(bobSeventh)).resolves.toMatchObject({
      error: { code: 'LOCKED', retryAfterSeconds: 180 },
    })
    expect(await loginAttemptRow('bob')).toEqual({
      failed_count: 7,
      locked_until: new Date(t46 + 180 * 1000).toISOString(),
    })
  })

  it('同时发 20 个错误密码：核对过的密码不超过 5 次，且只升到第 5 次锁 10 秒', async () => {
    await insertPasswordUser('u1', 'alice')
    const run = async (username: string) => {
      const deriveSpy = vi.spyOn(crypto.subtle, 'deriveBits')
      const responses = await Promise.all(
        Array.from({ length: 20 }, () =>
          post('/api/auth/login', { username, password: 'wrong' }),
        ),
      )
      const calls = deriveSpy.mock.calls.length
      deriveSpy.mockRestore()
      const snapshots = await Promise.all(
        responses.map((res) => responseSnapshot(res)),
      )
      const signatures = snapshots
        .map((item) =>
          JSON.stringify({
            status: item.status,
            body: item.body,
            retryAfter: item.headers.find(([name]) => name === 'retry-after'),
          }),
        )
        .sort()
      const statuses = snapshots.map((item) => item.status).sort()
      return { calls, signatures, statuses }
    }
    const real = await run('alice')
    const missing = await run('nobody')
    expect(real.calls).toBeLessThanOrEqual(5)
    expect(missing.calls).toBeLessThanOrEqual(5)
    expect(real.statuses.filter((status) => status === 401)).toHaveLength(4)
    expect(real.statuses.filter((status) => status === 429)).toHaveLength(16)
    expect(missing.statuses).toEqual(real.statuses)
    expect(missing.signatures).toEqual(real.signatures)
    for (const username of ['alice', 'nobody']) {
      const row = await loginAttemptRow(username)
      expect(row).toEqual({
        failed_count: 5,
        locked_until: new Date(NOW + 10 * 1000).toISOString(),
      })
    }
  })

  it('密码按 NFC 规范化：组合与分解写法是同一个密码', async () => {
    await insertPasswordUser('u1', 'alice', 'user', 'café-password')
    const res = await post('/api/auth/login', {
      username: 'alice',
      password: 'cafe\u0301-password',
    })
    expect(res.status).toBe(200)
  })

  it('登录时 User-Agent 最多存 200 个字符', async () => {
    await insertPasswordUser('u1', 'alice')
    const res = await post(
      '/api/auth/login',
      { username: 'alice', password: PASSWORD },
      testEnv(),
      BASE,
      { 'user-agent': 'B'.repeat(300) },
    )
    expect(res.status).toBe(200)
    const rows = await queryAll<{ user_agent: string }>(
      'SELECT user_agent FROM sessions',
    )
    expect(rows[0].user_agent).toBe('B'.repeat(200))
  })

  it('密码超过 128 个字符按用户名或密码不对处理', async () => {
    await insertPasswordUser('u1', 'alice')
    const res = await post('/api/auth/login', {
      username: 'alice',
      password: 'p'.repeat(129),
    })
    expect(res.status).toBe(401)
    await expect(bodyJson(res)).resolves.toEqual({
      error: { code: 'INVALID_CREDENTIALS', message: '用户名或密码不对，再试一次' },
    })
  })
})

describe('会话与退出', () => {
  it('会话 30 天到期后失效', async () => {
    await insertPasswordUser('u1', 'alice')
    const token = await createSession(
      'u1',
      PEPPER,
      new Date(NOW + 30 * 24 * 60 * 60 * 1000).toISOString(),
    )
    const name = sessionCookieName(new URL(BASE))
    const ok = await get('/api/auth/me', testEnv(), BASE, {
      cookie: cookie(token, name),
    })
    expect(ok.status).toBe(200)

    setClock(() => NOW + 30 * 24 * 60 * 60 * 1000 + 1000)
    const expired = await get('/api/auth/me', testEnv(), BASE, {
      cookie: cookie(token, name),
    })
    expect(expired.status).toBe(401)
  })

  it('登录新建的会话 30 天到期：差 1 秒有效，刚好到期失效', async () => {
    await insertPasswordUser('u1', 'alice')
    const res = await post('/api/auth/login', {
      username: 'alice',
      password: PASSWORD,
    })
    expect(res.status).toBe(200)
    const setCookie = res.headers.get('set-cookie') ?? ''
    const token = setCookie.match(/__Host-xrz_session=([^;]+)/)?.[1]
    expect(token).toBeTruthy()
    const rows = await queryAll<{ expires_at: string }>(
      'SELECT expires_at FROM sessions',
    )
    expect(rows[0].expires_at).toBe(
      new Date(NOW + 30 * 24 * 60 * 60 * 1000).toISOString(),
    )
    const ck = cookie(token!, SESSION_COOKIE_PROD)
    setClock(() => NOW + 30 * 24 * 60 * 60 * 1000 - 1000)
    expect((await get('/api/auth/me', testEnv(), BASE, { cookie: ck })).status).toBe(200)
    setClock(() => NOW + 30 * 24 * 60 * 60 * 1000)
    expect((await get('/api/auth/me', testEnv(), BASE, { cookie: ck })).status).toBe(401)
  })

  it('退出后旧令牌不能再使用', async () => {
    await insertPasswordUser('u1', 'alice')
    const token = await createSession('u1')
    const name = sessionCookieName(new URL(BASE))
    const ck = cookie(token, name)

    const logout = await app.request(
      `${BASE}/api/auth/logout`,
      { method: 'POST', headers: { origin: BASE, cookie: ck } },
      testEnv(),
    )
    expect(logout.status).toBe(200)
    const setCookie = logout.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain(`${SESSION_COOKIE_PROD}=;`)
    expect(setCookie).toContain('Max-Age=0')
    expect(setCookie).toContain('Path=/')
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('Secure')

    const me = await get('/api/auth/me', testEnv(), BASE, { cookie: ck })
    expect(me.status).toBe(401)
  })

  it('退出没登录也返回成功', async () => {
    const res = await app.request(
      `${BASE}/api/auth/logout`,
      { method: 'POST', headers: { origin: BASE } },
      testEnv(),
    )
    expect(res.status).toBe(200)
  })

  it('无效或过期会话返回 401，但不清 Cookie', async () => {
    const name = sessionCookieName(new URL(BASE))
    const res = await get('/api/auth/me', testEnv(), BASE, {
      cookie: cookie('bogus-token', name),
    })
    expect(res.status).toBe(401)
    await expect(bodyJson(res)).resolves.toEqual({
      error: { code: 'UNAUTHORIZED', message: '请先登录' },
    })
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('甲登录后同一浏览器换乙登录：甲的旧凭证晚到返回 401 且不清 Cookie，乙仍能用；退出照旧清', async () => {
    await insertPasswordUser('u1', 'alice')
    await insertPasswordUser('u2', 'bob')
    const name = sessionCookieName(new URL(BASE))

    const loginA = await post('/api/auth/login', {
      username: 'alice',
      password: PASSWORD,
    })
    expect(loginA.status).toBe(200)
    const tokenA = (loginA.headers.get('set-cookie') ?? '').match(
      /__Host-xrz_session=([^;]+)/,
    )?.[1]
    expect(tokenA).toBeTruthy()
    const cookieA = cookie(tokenA!, name)

    // 同一个浏览器带着甲的旧凭证换乙登录，旧会话随之作废。
    const loginB = await post(
      '/api/auth/login',
      { username: 'bob', password: PASSWORD },
      testEnv(),
      BASE,
      { cookie: cookieA },
    )
    expect(loginB.status).toBe(200)
    const tokenB = (loginB.headers.get('set-cookie') ?? '').match(
      /__Host-xrz_session=([^;]+)/,
    )?.[1]
    expect(tokenB).toBeTruthy()
    const cookieB = cookie(tokenB!, name)

    // 旧页面晚到的请求带着甲的旧凭证：只回 401，回应里没有 Set-Cookie。
    const late = await get('/api/auth/me', testEnv(), BASE, {
      cookie: cookieA,
    })
    expect(late.status).toBe(401)
    await expect(bodyJson(late)).resolves.toEqual({
      error: { code: 'UNAUTHORIZED', message: '请先登录' },
    })
    expect(late.headers.get('set-cookie')).toBeNull()

    // 乙的新凭证照样能用。
    const meB = await get('/api/auth/me', testEnv(), BASE, {
      cookie: cookieB,
    })
    expect(meB.status).toBe(200)
    await expect(bodyJson(meB)).resolves.toMatchObject({
      user: { username: 'bob', nickname: 'bob', role: 'user' },
    })

    // 主动退出照旧清 Cookie。
    const logout = await app.request(
      `${BASE}/api/auth/logout`,
      { method: 'POST', headers: { origin: BASE, cookie: cookieB } },
      testEnv(),
    )
    expect(logout.status).toBe(200)
    const setCookie = logout.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain(`${SESSION_COOKIE_PROD}=;`)
    expect(setCookie).toContain('Max-Age=0')
  })
})

describe('Cookie 属性', () => {
  it('线上：__Host-xrz_session，HttpOnly、Secure、SameSite=Lax、Path=/、Max-Age=30 天', async () => {
    await insertPasswordUser('u1', 'alice')
    const res = await post('/api/auth/login', {
      username: 'alice',
      password: PASSWORD,
    })
    const setCookie = res.headers.get('set-cookie') ?? ''
    expect(setCookie).toMatch(/^__Host-xrz_session=[A-Za-z0-9_-]+; /)
    expect(setCookie).toContain('; HttpOnly')
    expect(setCookie).toContain('; Secure')
    expect(setCookie).toContain('; SameSite=Lax')
    expect(setCookie).toContain('; Path=/')
    expect(setCookie).toContain('; Max-Age=2592000')
    expect(setCookie).not.toContain('Domain=')
  })

  it('本机：xrz_session，不带 Secure', async () => {
    await insertPasswordUser('u1', 'alice')
    const res = await post(
      '/api/auth/login',
      { username: 'alice', password: PASSWORD },
      testEnv(),
      LOCAL_BASE,
    )
    const setCookie = res.headers.get('set-cookie') ?? ''
    expect(setCookie).toMatch(/^xrz_session=[A-Za-z0-9_-]+; /)
    expect(setCookie).toContain('; HttpOnly')
    expect(setCookie).not.toContain('Secure')
    expect(setCookie).toContain('; SameSite=Lax')
    expect(setCookie).toContain('; Path=/')
    expect(setCookie).toContain('; Max-Age=2592000')
  })

  it('读取只认对应环境的 Cookie 名', async () => {
    await insertPasswordUser('u1', 'alice')
    const token = await createSession('u1')
    // 线上请求带本机 cookie 名 → 读不到 → 401
    const wrongName = await get('/api/auth/me', testEnv(), BASE, {
      cookie: cookie(token, SESSION_COOKIE_LOCAL),
    })
    expect(wrongName.status).toBe(401)
  })
})

describe('日志与错误格式', () => {
  it('未预料错误返回 500 固定文字，日志只写类型名和路径', async () => {
    const brokenDb = {
      prepare() {
        throw new Error('secret password-hash-value-should-not-leak')
      },
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await app.request(
      `${BASE}/api/setup/status`,
      undefined,
      { DB: brokenDb, SESSION_PEPPER: PEPPER } as unknown as Env,
    )
    expect(res.status).toBe(500)
    await expect(bodyJson(res)).resolves.toEqual({
      error: { code: 'INTERNAL', message: '服务器开小差了，请稍后再试' },
    })
    expect(spy).toHaveBeenCalled()
    for (const call of spy.mock.calls) {
      for (const arg of call) {
        expect(String(arg)).not.toContain('secret password-hash-value')
        expect(String(arg)).not.toContain('should-not-leak')
      }
    }
    // 只写类型名和路径
    expect(String(spy.mock.calls[0][0])).toMatch(/^[A-Za-z]+ \/api\/setup\/status$/)
    spy.mockRestore()
  })
})
