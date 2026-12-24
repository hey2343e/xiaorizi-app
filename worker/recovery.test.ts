import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import app from './index.ts'
import {
  hashPassword,
  verifyPassword,
  PBKDF2_ITERATIONS,
} from './auth/password.ts'
import { hashRecoveryCode, normalizeRecoveryCode } from './auth/recovery.ts'
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_COOKIE_PROD,
} from './auth/session.ts'
import { newUuidV7 } from './platform/id.ts'
import { resetClock, setClock } from './platform/clock.ts'
import { attemptKey } from './services/loginAttempts.ts'
import {
  createCountingDb,
  createGatedBatchDb,
  execSql,
  prepareDatabase,
  queryAll,
} from './platform/test-utils.ts'
import type { DbOperationCounter } from './platform/test-utils.ts'

const PEPPER = 'x'.repeat(43)
const SETUP_TOKEN = 'setup-token-12345'
const PASSWORD = 'correct horse battery'
const NEW_PASSWORD = 'new password for alice 1'
const NEW_PASSWORD_2 = 'new password for alice 2'
const BASE = 'https://example.com'
const NOW = Date.UTC(2026, 11, 15, 4, 0, 0)

const RECOVERY_CODES = [
  'AAAA-BBBB',
  'CCCC-DDDD',
  'EEEE-FFFF',
  'GGGG-HHHH',
  'JJJJ-KKKK',
  'MMMM-NNNN',
  'PPPP-QQQQ',
  'RRRR-SSSS',
]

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

async function seedUser(
  id: string,
  username: string,
  options: {
    password?: string
    codes?: string[]
    role?: 'admin' | 'user'
  } = {},
): Promise<string[]> {
  const password = options.password ?? PASSWORD
  const codes = options.codes ?? RECOVERY_CODES
  const hash = await hashPassword(password)
  await execSql(
    `INSERT INTO users (
      id, username, nickname, password_hash, password_salt, password_iterations, role
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, username, username, hash.hash, hash.salt, hash.iterations, options.role ?? 'user'],
  )
  for (const code of codes) {
    await execSql(
      `INSERT INTO recovery_codes (id, user_id, code_hash) VALUES (?, ?, ?)`,
      [newUuidV7(), id, await hashRecoveryCode(PEPPER, id, code)],
    )
  }
  return codes.map((code) => normalizeRecoveryCode(code))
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

function authHeader(token: string): Record<string, string> {
  return { cookie: `${SESSION_COOKIE_PROD}=${token}` }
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

async function attemptRow(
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

async function attemptRowCount(): Promise<number> {
  const rows = await queryAll<{ count: number }>(
    'SELECT count(*) AS count FROM login_attempts',
  )
  return rows[0]?.count ?? 0
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

async function accountSnapshot(userId: string): Promise<{
  user: unknown
  sessions: unknown[]
  codes: unknown[]
  attempts: unknown[]
}> {
  const user = await queryAll(
    `SELECT password_hash, password_salt, password_iterations, updated_at
     FROM users WHERE id = ?`,
    [userId],
  )
  const sessions = await queryAll(
    `SELECT id, user_id, token_hash, expires_at, created_at, last_seen_at,
            user_agent
     FROM sessions WHERE user_id = ? ORDER BY id`,
    [userId],
  )
  const codes = await queryAll(
    `SELECT id, user_id, code_hash, used_at
     FROM recovery_codes WHERE user_id = ? ORDER BY id`,
    [userId],
  )
  const attempts = await queryAll(
    `SELECT key, failed_count, locked_until, updated_at
     FROM login_attempts ORDER BY key`,
  )
  return { user, sessions, codes, attempts }
}

function malformedCodeResponse(): {
  status: number
  body: string
} {
  return {
    status: 401,
    body: JSON.stringify({
      error: {
        code: 'INVALID_RECOVERY',
        message: '用户名或恢复码不对，再试一次',
      },
    }),
  }
}

beforeEach(async () => {
  await prepareDatabase()
  setClock(() => NOW)
})

afterEach(() => {
  resetClock()
  vi.restoreAllMocks()
})

describe('用恢复码重设密码', () => {
  it('新密码不合规 400 INVALID_PASSWORD 且不计数；多余字段 400', async () => {
    await seedUser('u1', 'alice')
    const short = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: 'short',
    })
    expect(short.status).toBe(400)
    await expect(bodyJson(short)).resolves.toMatchObject({
      error: { code: 'INVALID_PASSWORD' },
    })
    expect(await attemptRowCount()).toBe(0)

    const long = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: 'p'.repeat(129),
    })
    expect(long.status).toBe(400)
    await expect(bodyJson(long)).resolves.toMatchObject({
      error: { code: 'INVALID_PASSWORD' },
    })
    expect(await attemptRowCount()).toBe(0)

    const extra = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD,
      extra: true,
    })
    expect(extra.status).toBe(400)
    await expect(bodyJson(extra)).resolves.toMatchObject({
      error: { code: 'INVALID_INPUT' },
    })
    expect(await attemptRowCount()).toBe(0)
  })

  it('成功：规范化恢复码、返回剩余 7、不自动登录、清 Cookie、删全部会话、清计数', async () => {
    await seedUser('u1', 'alice')
    const oldToken = await createSession('u1')
    await createSession('u1')
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    // 小写、空格、没横线都要能用
    const res = await post(
      '/api/auth/recover',
      {
        username: ' Alice ',
        recoveryCode: ' aaaa bbbb ',
        newPassword: NEW_PASSWORD,
      },
      testEnv(),
      BASE,
      authHeader(oldToken),
    )
    expect(res.status).toBe(200)
    await expect(bodyJson(res)).resolves.toEqual({ remaining: 7 })
    const setCookie = res.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain(`${SESSION_COOKIE_PROD}=;`)
    expect(setCookie).toContain('Max-Age=0')
    expect(setCookie).toContain('Secure')

    const sessions = await queryAll<{ id: string }>(
      'SELECT id FROM sessions WHERE user_id = ?',
      ['u1'],
    )
    expect(sessions).toHaveLength(0)
    expect(await attemptRow('alice')).toBeUndefined()

    const userRows = await queryAll<{
      password_hash: string
      password_salt: string
      password_iterations: number
    }>(
      `SELECT password_hash, password_salt, password_iterations
       FROM users WHERE id = 'u1'`,
    )
    expect(userRows[0].password_iterations).toBe(PBKDF2_ITERATIONS)
    expect(
      await verifyPassword(
        NEW_PASSWORD,
        userRows[0].password_hash,
        userRows[0].password_salt,
        userRows[0].password_iterations,
      ),
    ).toBe(true)
    expect(
      await verifyPassword(
        PASSWORD,
        userRows[0].password_hash,
        userRows[0].password_salt,
        userRows[0].password_iterations,
      ),
    ).toBe(false)

    const used = await queryAll<{ code_hash: string; used_at: string | null }>(
      'SELECT code_hash, used_at FROM recovery_codes WHERE user_id = ?',
      ['u1'],
    )
    expect(used.filter((row) => row.used_at === new Date(NOW).toISOString())).toHaveLength(1)
    expect(used.filter((row) => row.used_at === null)).toHaveLength(7)

    // 旧密码不能再登录，新密码可以
    const oldLogin = await post('/api/auth/login', {
      username: 'alice',
      password: PASSWORD,
    })
    expect(oldLogin.status).toBe(401)
    const newLogin = await post('/api/auth/login', {
      username: 'alice',
      password: NEW_PASSWORD,
    })
    expect(newLogin.status).toBe(200)

    // 数据库和日志里没有明文
    const everything = JSON.stringify(
      await queryAll(
        `SELECT u.password_hash, u.password_salt, s.token_hash, r.code_hash
         FROM users u
         LEFT JOIN sessions s ON s.user_id = u.id
         LEFT JOIN recovery_codes r ON r.user_id = u.id`,
      ),
    )
    expect(everything).not.toContain(NEW_PASSWORD)
    expect(everything).not.toContain(PASSWORD)
    for (const code of RECOVERY_CODES) {
      expect(everything).not.toContain(code)
      expect(everything).not.toContain(normalizeRecoveryCode(code))
    }
    for (const spy of [logSpy, errSpy, warnSpy]) {
      for (const call of spy.mock.calls) {
        const text = call.map(String).join(' ')
        expect(text).not.toContain(NEW_PASSWORD)
        expect(text).not.toContain(RECOVERY_CODES[0])
      }
    }
  })

  it('恢复码对了才计算新密码 PBKDF2；错码不算', async () => {
    await seedUser('u1', 'alice')
    const spy = vi.spyOn(crypto.subtle, 'deriveBits')
    const wrong = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: 'WRONG-CODE',
      newPassword: NEW_PASSWORD,
    })
    expect(wrong.status).toBe(401)
    expect(spy).not.toHaveBeenCalled()

    const missing = await post('/api/auth/recover', {
      username: 'nobody',
      recoveryCode: 'WRONG-CODE',
      newPassword: NEW_PASSWORD,
    })
    expect(missing.status).toBe(401)
    expect(spy).not.toHaveBeenCalled()

    const ok = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[1],
      newPassword: NEW_PASSWORD,
    })
    expect(ok.status).toBe(200)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('同一个码用第二次失败（A3），失败响应与错码一致，密码保持第一次的', async () => {
    await seedUser('u1', 'alice')
    const first = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD,
    })
    expect(first.status).toBe(200)

    const reuse = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD_2,
    })
    expect(reuse.status).toBe(401)
    const reuseBody = await reuse.text()
    expect(reuseBody).toBe(malformedCodeResponse().body)

    const wrong = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: 'WRONG-CODE',
      newPassword: NEW_PASSWORD_2,
    })
    expect(wrong.status).toBe(401)
    expect(await wrong.text()).toBe(reuseBody)

    const userRows = await queryAll<{
      password_hash: string
      password_salt: string
      password_iterations: number
    }>(
      `SELECT password_hash, password_salt, password_iterations
       FROM users WHERE id = 'u1'`,
    )
    expect(
      await verifyPassword(
        NEW_PASSWORD,
        userRows[0].password_hash,
        userRows[0].password_salt,
        userRows[0].password_iterations,
      ),
    ).toBe(true)
    expect(
      await verifyPassword(
        NEW_PASSWORD_2,
        userRows[0].password_hash,
        userRows[0].password_salt,
        userRows[0].password_iterations,
      ),
    ).toBe(false)

    // 剩余仍是 7
    const token = await createSession('u1')
    const status = await get('/api/auth/recovery-codes', testEnv(), BASE, authHeader(token))
    expect(status.status).toBe(200)
    await expect(bodyJson(status)).resolves.toEqual({ remaining: 7 })
  })

  it('用户名格式不对、不存在、格式不对的码、错码、已用码、别人的码：都是同一个 401', async () => {
    await seedUser('u1', 'alice')
    const bobCodes = [
      'ZZZZ-2222',
      'YYYY-3333',
      'XXXX-4444',
      'WWWW-5555',
      'VVVV-6666',
      'TTTT-7777',
      'SSSS-8888',
      'RRRR-9999',
    ]
    await seedUser('u2', 'bob', { codes: bobCodes })

    const invalidUsername = await post('/api/auth/recover', {
      username: 'a b',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD,
    })
    expect(invalidUsername.status).toBe(401)
    expect(await invalidUsername.text()).toBe(malformedCodeResponse().body)
    // 用户名格式不对不写计数表
    expect(await attemptRowCount()).toBe(0)

    const nonexistent = await post('/api/auth/recover', {
      username: 'nobody',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD,
    })
    expect(await responseSnapshot(nonexistent)).toMatchObject({
      status: 401,
      body: malformedCodeResponse().body,
    })
    expect(await attemptRow('nobody')).toEqual({
      failed_count: 1,
      locked_until: null,
    })

    const badFormat = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: '!!!',
      newPassword: NEW_PASSWORD,
    })
    expect(await responseSnapshot(badFormat)).toMatchObject({
      status: 401,
      body: malformedCodeResponse().body,
    })

    const wrong = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: 'WRONG-CODE',
      newPassword: NEW_PASSWORD,
    })
    expect(wrong.status).toBe(401)
    expect(await wrong.text()).toBe(malformedCodeResponse().body)

    // 用别人的恢复码不行：alice 不能拿 bob 的码，bob 也不能拿 alice 的码
    const aliceWithBobCode = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: bobCodes[1],
      newPassword: NEW_PASSWORD,
    })
    expect(aliceWithBobCode.status).toBe(401)
    expect(await aliceWithBobCode.text()).toBe(malformedCodeResponse().body)
    const bobWithAliceCode = await post('/api/auth/recover', {
      username: 'bob',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD,
    })
    expect(bobWithAliceCode.status).toBe(401)
    expect(await bobWithAliceCode.text()).toBe(malformedCodeResponse().body)

    const bob = await post('/api/auth/recover', {
      username: 'bob',
      recoveryCode: bobCodes[1],
      newPassword: NEW_PASSWORD,
    })
    expect(bob.status).toBe(200)
    const alice = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD,
    })
    expect(alice.status).toBe(200)
    const aliceReuse = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD_2,
    })
    expect(aliceReuse.status).toBe(401)
    expect(await aliceReuse.text()).toBe(malformedCodeResponse().body)
  })

  it('用户名存不存在：失败的状态码、内容、头和数据库读写次数完全一样', async () => {
    await seedUser('u1', 'alice')
    const signSpy = vi.spyOn(crypto.subtle, 'sign')
    const counts: Record<'real' | 'missing', DbOperationCounter> = {
      real: { prepare: 0, bind: 0, exec: 0, batch: 0 },
      missing: { prepare: 0, bind: 0, exec: 0, batch: 0 },
    }
    const realRes = await post(
      '/api/auth/recover',
      {
        username: 'alice',
        recoveryCode: 'WRONG-CODE',
        newPassword: NEW_PASSWORD,
      },
      testEnv({ DB: createCountingDb(counts.real) }),
    )
    const realSigns = signSpy.mock.calls.length
    signSpy.mockClear()
    const missingRes = await post(
      '/api/auth/recover',
      {
        username: 'nobody',
        recoveryCode: 'WRONG-CODE',
        newPassword: NEW_PASSWORD,
      },
      testEnv({ DB: createCountingDb(counts.missing) }),
    )
    const missingSigns = signSpy.mock.calls.length

    expect(await responseSnapshot(missingRes)).toEqual(
      await responseSnapshot(realRes),
    )
    expect(counts.missing).toEqual(counts.real)
    expect(counts.real.batch).toBeGreaterThan(0)
    expect(counts.real.prepare).toBeGreaterThan(0)
    expect(missingSigns).toBe(realSigns)
  })

  it('恢复码和登录交替输错共用同一个计数与锁定（A15）', async () => {
    await seedUser('u1', 'alice')

    const wrongLogin = await post('/api/auth/login', {
      username: 'alice',
      password: 'wrong-password',
    })
    expect(wrongLogin.status).toBe(401)
    expect((await attemptRow('alice'))?.failed_count).toBe(1)

    const wrongRecover = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: 'WRONG-CODE',
      newPassword: NEW_PASSWORD,
    })
    expect(wrongRecover.status).toBe(401)
    expect((await attemptRow('alice'))?.failed_count).toBe(2)

    for (let i = 0; i < 2; i++) {
      const res = await post('/api/auth/login', {
        username: 'alice',
        password: 'wrong-password',
      })
      expect(res.status).toBe(401)
    }
    expect((await attemptRow('alice'))?.failed_count).toBe(4)

    const fifth = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: 'WRONG-CODE',
      newPassword: NEW_PASSWORD,
    })
    expect(fifth.status).toBe(429)
    await expect(bodyJson(fifth)).resolves.toMatchObject({
      error: { code: 'LOCKED', retryAfterSeconds: 10 },
    })
    expect(fifth.headers.get('retry-after')).toBe('10')
    expect(await attemptRow('alice')).toEqual({
      failed_count: 5,
      locked_until: new Date(NOW + 10 * 1000).toISOString(),
    })

    // 锁定期间正确恢复码也拒绝，且不增加次数、不延长时间
    const duringLock = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD,
    })
    expect(duringLock.status).toBe(429)
    await expect(bodyJson(duringLock)).resolves.toMatchObject({
      error: { code: 'LOCKED', retryAfterSeconds: 10 },
    })
    expect(await attemptRow('alice')).toEqual({
      failed_count: 5,
      locked_until: new Date(NOW + 10 * 1000).toISOString(),
    })

    // 到期后正确恢复码可用并清计数
    setClock(() => NOW + 10 * 1000)
    const afterLock = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD,
    })
    expect(afterLock.status).toBe(200)
    expect(await attemptRow('alice')).toBeUndefined()
  })

  it('同一个码并发两次：只成功一次，另一个同样的 401，密码是成功那个的', async () => {
    await seedUser('u1', 'alice')
    await createSession('u1')
    const requests = [
      { username: 'alice', recoveryCode: RECOVERY_CODES[0], newPassword: NEW_PASSWORD },
      { username: 'alice', recoveryCode: RECOVERY_CODES[0], newPassword: NEW_PASSWORD_2 },
    ]
    const responses = await Promise.all(
      requests.map((body) => post('/api/auth/recover', body)),
    )
    const succeeded = responses
      .map((res, index) => ({ res, body: requests[index] }))
      .filter((item) => item.res.status === 200)
    const failed = responses.filter((res) => res.status !== 200)
    expect(succeeded).toHaveLength(1)
    expect(failed).toHaveLength(1)
    expect(failed[0].status).toBe(401)
    expect(await failed[0].text()).toBe(malformedCodeResponse().body)
    await expect(bodyJson(succeeded[0].res)).resolves.toEqual({ remaining: 7 })

    const userRows = await queryAll<{
      password_hash: string
      password_salt: string
      password_iterations: number
    }>(
      `SELECT password_hash, password_salt, password_iterations
       FROM users WHERE id = 'u1'`,
    )
    const winner = succeeded[0].body.newPassword
    const loser =
      winner === NEW_PASSWORD ? NEW_PASSWORD_2 : NEW_PASSWORD
    expect(
      await verifyPassword(
        winner,
        userRows[0].password_hash,
        userRows[0].password_salt,
        userRows[0].password_iterations,
      ),
    ).toBe(true)
    expect(
      await verifyPassword(
        loser,
        userRows[0].password_hash,
        userRows[0].password_salt,
        userRows[0].password_iterations,
      ),
    ).toBe(false)

    const sessions = await queryAll<{ id: string }>(
      'SELECT id FROM sessions WHERE user_id = ?',
      ['u1'],
    )
    expect(sessions).toHaveLength(0)
    const usedRows = await queryAll<{ used_at: string | null }>(
      'SELECT used_at FROM recovery_codes WHERE user_id = ?',
      ['u1'],
    )
    expect(usedRows.filter((row) => row.used_at !== null)).toHaveLength(1)
  })

  it('重设写入前码已被另一个请求用掉：失败请求不删会话也不清计数', async () => {
    await seedUser('u1', 'alice')
    const reached = deferred()
    const release = deferred()
    const gatedDb = createGatedBatchDb(
      2,
      () => reached.resolve(),
      release.promise,
    )
    const firstPromise = post(
      '/api/auth/recover',
      {
        username: 'alice',
        recoveryCode: RECOVERY_CODES[0],
        newPassword: NEW_PASSWORD,
      },
      testEnv({ DB: gatedDb }),
    )
    await reached.promise

    const second = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD_2,
    })
    expect(second.status).toBe(200)

    const newSession = await createSession('u1')
    const wrongLogin = await post('/api/auth/login', {
      username: 'alice',
      password: 'wrong-password',
    })
    expect(wrongLogin.status).toBe(401)
    expect((await attemptRow('alice'))?.failed_count).toBe(1)

    release.resolve()
    const first = await firstPromise
    expect(first.status).toBe(401)
    expect(await first.text()).toBe(malformedCodeResponse().body)

    const me = await get('/api/auth/me', testEnv(), BASE, authHeader(newSession))
    expect(me.status).toBe(200)
    expect((await attemptRow('alice'))?.failed_count).toBe(1)
    const userRows = await queryAll<{
      password_hash: string
      password_salt: string
      password_iterations: number
    }>(
      `SELECT password_hash, password_salt, password_iterations
       FROM users WHERE id = 'u1'`,
    )
    expect(
      await verifyPassword(
        NEW_PASSWORD_2,
        userRows[0].password_hash,
        userRows[0].password_salt,
        userRows[0].password_iterations,
      ),
    ).toBe(true)
  })

  it('重设后另一台设备的旧会话立即 401（A14）', async () => {
    await seedUser('u1', 'alice')
    const deviceA = await createSession('u1')
    const deviceB = await createSession('u1')
    const before = await get('/api/auth/me', testEnv(), BASE, authHeader(deviceB))
    expect(before.status).toBe(200)

    const reset = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD,
    })
    expect(reset.status).toBe(200)

    for (const token of [deviceA, deviceB]) {
      const me = await get('/api/auth/me', testEnv(), BASE, authHeader(token))
      expect(me.status).toBe(401)
    }
  })
})

describe('修改密码', () => {
  it('未登录 401；没有 Origin 403', async () => {
    await seedUser('u1', 'alice')
    const token = await createSession('u1')
    const unauth = await post('/api/auth/password', {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    })
    expect(unauth.status).toBe(401)

    const noOrigin = await app.request(
      `${BASE}/api/auth/password`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...authHeader(token),
        },
        body: JSON.stringify({
          currentPassword: PASSWORD,
          newPassword: NEW_PASSWORD,
        }),
      },
      testEnv(),
    )
    expect(noOrigin.status).toBe(403)
    await expect(bodyJson(noOrigin)).resolves.toEqual({
      error: { code: 'INVALID_ORIGIN', message: '请求来源不被允许' },
    })
  })

  it('新密码不合规 400 INVALID_PASSWORD；新旧一样 400 SAME_PASSWORD；都不计数', async () => {
    await seedUser('u1', 'alice')
    const token = await createSession('u1')

    const invalid = await post(
      '/api/auth/password',
      { currentPassword: PASSWORD, newPassword: 'short' },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(invalid.status).toBe(400)
    await expect(bodyJson(invalid)).resolves.toMatchObject({
      error: { code: 'INVALID_PASSWORD' },
    })
    expect(await attemptRowCount()).toBe(0)

    const same = await post(
      '/api/auth/password',
      { currentPassword: PASSWORD, newPassword: PASSWORD },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(same.status).toBe(400)
    await expect(bodyJson(same)).resolves.toEqual({
      error: { code: 'SAME_PASSWORD', message: '新密码和现在的一样' },
    })
    expect(await attemptRowCount()).toBe(0)

    const extra = await post(
      '/api/auth/password',
      {
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
        extra: true,
      },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(extra.status).toBe(400)
    await expect(bodyJson(extra)).resolves.toMatchObject({
      error: { code: 'INVALID_INPUT' },
    })
    expect(await attemptRowCount()).toBe(0)
  })

  it('当前密码错 401 WRONG_PASSWORD，计数并与登录共用，达到次数 429；不清 Cookie、不踢出当前会话', async () => {
    await seedUser('u1', 'alice')
    const token = await createSession('u1')
    const wrong = await post(
      '/api/auth/password',
      { currentPassword: 'wrong-password', newPassword: NEW_PASSWORD },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(wrong.status).toBe(401)
    await expect(bodyJson(wrong)).resolves.toEqual({
      error: { code: 'WRONG_PASSWORD', message: '当前密码不对' },
    })
    // WRONG_PASSWORD 不是登录过期，不能清 Cookie
    expect(wrong.headers.get('set-cookie')).toBeNull()
    expect(await attemptRow('alice')).toEqual({
      failed_count: 1,
      locked_until: null,
    })
    const me = await get('/api/auth/me', testEnv(), BASE, authHeader(token))
    expect(me.status).toBe(200)

    // 与登录共用同一个 key
    await post('/api/auth/login', { username: 'alice', password: 'wrong' })
    expect((await attemptRow('alice'))?.failed_count).toBe(2)

    for (let i = 0; i < 2; i++) {
      const res = await post(
        '/api/auth/password',
        { currentPassword: 'wrong', newPassword: NEW_PASSWORD },
        testEnv(),
        BASE,
        authHeader(token),
      )
      expect(res.status).toBe(401)
    }
    const fifth = await post(
      '/api/auth/password',
      { currentPassword: 'wrong', newPassword: NEW_PASSWORD },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(fifth.status).toBe(429)
    await expect(bodyJson(fifth)).resolves.toMatchObject({
      error: { code: 'LOCKED', retryAfterSeconds: 10 },
    })
    expect(fifth.headers.get('retry-after')).toBe('10')
    expect(fifth.headers.get('set-cookie')).toBeNull()
  })

  it('成功：条件更新密码、删除全部会话（含当前）、清 Cookie、清计数，新密码可登录', async () => {
    await seedUser('u1', 'alice')
    const deviceA = await createSession('u1')
    const deviceB = await createSession('u1')
    await post('/api/auth/login', { username: 'alice', password: 'wrong' })
    expect((await attemptRow('alice'))?.failed_count).toBe(1)

    const res = await post(
      '/api/auth/password',
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      testEnv(),
      BASE,
      authHeader(deviceA),
    )
    expect(res.status).toBe(200)
    await expect(bodyJson(res)).resolves.toEqual({ ok: true })
    const setCookie = res.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain(`${SESSION_COOKIE_PROD}=;`)
    expect(setCookie).toContain('Max-Age=0')

    expect(await attemptRow('alice')).toBeUndefined()
    const sessions = await queryAll<{ id: string }>(
      'SELECT id FROM sessions WHERE user_id = ?',
      ['u1'],
    )
    expect(sessions).toHaveLength(0)
    for (const token of [deviceA, deviceB]) {
      const me = await get('/api/auth/me', testEnv(), BASE, authHeader(token))
      expect(me.status).toBe(401)
    }
    const oldLogin = await post('/api/auth/login', {
      username: 'alice',
      password: PASSWORD,
    })
    expect(oldLogin.status).toBe(401)
    const newLogin = await post('/api/auth/login', {
      username: 'alice',
      password: NEW_PASSWORD,
    })
    expect(newLogin.status).toBe(200)

    const userRows = await queryAll<{ password_iterations: number }>(
      `SELECT password_iterations FROM users WHERE id = 'u1'`,
    )
    expect(userRows[0].password_iterations).toBe(PBKDF2_ITERATIONS)
  })

  it('两个请求同时改密码：只有一个成功，密码是成功那个的，另一个 401', async () => {
    await seedUser('u1', 'alice')
    const token = await createSession('u1')
    const bodies = [
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD_2 },
    ]
    const responses = await Promise.all(
      bodies.map((body) =>
        post('/api/auth/password', body, testEnv(), BASE, authHeader(token)),
      ),
    )
    const statuses = responses.map((res) => res.status).sort()
    expect(statuses).toEqual([200, 401])
    const winnerIndex = responses.findIndex((res) => res.status === 200)
    const winner = bodies[winnerIndex].newPassword
    const loser =
      winner === NEW_PASSWORD ? NEW_PASSWORD_2 : NEW_PASSWORD
    const userRows = await queryAll<{
      password_hash: string
      password_salt: string
      password_iterations: number
    }>(
      `SELECT password_hash, password_salt, password_iterations
       FROM users WHERE id = 'u1'`,
    )
    expect(
      await verifyPassword(
        winner,
        userRows[0].password_hash,
        userRows[0].password_salt,
        userRows[0].password_iterations,
      ),
    ).toBe(true)
    expect(
      await verifyPassword(
        loser,
        userRows[0].password_hash,
        userRows[0].password_salt,
        userRows[0].password_iterations,
      ),
    ).toBe(false)
    const failedIndex = responses.findIndex((res) => res.status === 401)
    const failedBody = await responses[failedIndex].json()
    expect(failedBody).toEqual({
      error: { code: 'WRONG_PASSWORD', message: '当前密码不对' },
    })
  })

  it('锁定中用正确的当前密码改密码、重新生成：都 429 且不改任何数据', async () => {
    await seedUser('u1', 'alice')
    const token = await createSession('u1')
    for (let i = 0; i < 4; i++) {
      const res = await post(
        '/api/auth/password',
        { currentPassword: 'wrong-password', newPassword: NEW_PASSWORD },
        testEnv(),
        BASE,
        authHeader(token),
      )
      expect(res.status).toBe(401)
    }
    const fifth = await post(
      '/api/auth/password',
      { currentPassword: 'wrong-password', newPassword: NEW_PASSWORD },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(fifth.status).toBe(429)

    const before = await accountSnapshot('u1')

    const change = await post(
      '/api/auth/password',
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(change.status).toBe(429)
    await expect(bodyJson(change)).resolves.toMatchObject({
      error: { code: 'LOCKED' },
    })

    const regenerate = await post(
      '/api/auth/recovery-codes',
      { currentPassword: PASSWORD },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(regenerate.status).toBe(429)
    await expect(bodyJson(regenerate)).resolves.toMatchObject({
      error: { code: 'LOCKED' },
    })

    expect(await accountSnapshot('u1')).toEqual(before)
  })

  it('登录核对后密码被改：插入会话失败返回 401，不建会话也不清计数', async () => {
    await seedUser('u1', 'alice')
    const token = await createSession('u1')
    const reached = deferred()
    const release = deferred()
    const gatedDb = createGatedBatchDb(
      2,
      () => reached.resolve(),
      release.promise,
    )
    const loginPromise = post(
      '/api/auth/login',
      { username: 'alice', password: PASSWORD },
      testEnv({ DB: gatedDb }),
    )
    await reached.promise

    const changed = await post(
      '/api/auth/password',
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(changed.status).toBe(200)

    const wrongLogin = await post('/api/auth/login', {
      username: 'alice',
      password: 'wrong-password',
    })
    expect(wrongLogin.status).toBe(401)
    expect((await attemptRow('alice'))?.failed_count).toBe(1)

    release.resolve()
    const login = await loginPromise
    expect(login.status).toBe(401)
    await expect(bodyJson(login)).resolves.toEqual({
      error: {
        code: 'INVALID_CREDENTIALS',
        message: '用户名或密码不对，再试一次',
      },
    })
    expect(login.headers.get('set-cookie')).toBeNull()

    const sessions = await queryAll<{ id: string }>(
      'SELECT id FROM sessions WHERE user_id = ?',
      ['u1'],
    )
    expect(sessions).toHaveLength(0)
    expect((await attemptRow('alice'))?.failed_count).toBe(1)
  })
})

describe('恢复码状态与重新生成', () => {
  it('未登录访问要登录的接口 401；GET 返回剩余数量', async () => {
    await seedUser('u1', 'alice')
    const token = await createSession('u1')

    expect((await get('/api/auth/recovery-codes')).status).toBe(401)
    expect(
      (
        await post('/api/auth/recovery-codes', {
          currentPassword: PASSWORD,
        })
      ).status,
    ).toBe(401)

    const status = await get(
      '/api/auth/recovery-codes',
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(status.status).toBe(200)
    await expect(bodyJson(status)).resolves.toEqual({ remaining: 8 })

    await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD,
    })
    const newToken = await createSession('u1')
    const after = await get(
      '/api/auth/recovery-codes',
      testEnv(),
      BASE,
      authHeader(newToken),
    )
    await expect(bodyJson(after)).resolves.toEqual({ remaining: 7 })
  })

  it('重新生成：旧码全部失效（A4），新码可用，会话不受影响，清计数，数据库无明文', async () => {
    await seedUser('u1', 'alice')
    const token = await createSession('u1')
    const otherToken = await createSession('u1')
    await post('/api/auth/login', { username: 'alice', password: 'wrong' })
    expect((await attemptRow('alice'))?.failed_count).toBe(1)

    const res = await post(
      '/api/auth/recovery-codes',
      { currentPassword: PASSWORD },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(res.status).toBe(200)
    const body = await bodyJson(res)
    const recoveryCodes = body.recoveryCodes as string[]
    expect(recoveryCodes).toHaveLength(8)
    expect(new Set(recoveryCodes).size).toBe(8)
    for (const code of recoveryCodes) {
      expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    }
    expect(await attemptRow('alice')).toBeUndefined()

    // 会话不受影响
    for (const sessionToken of [token, otherToken]) {
      const me = await get('/api/auth/me', testEnv(), BASE, authHeader(sessionToken))
      expect(me.status).toBe(200)
    }

    // 旧码全部失效
    for (const oldCode of RECOVERY_CODES) {
      const old = await post('/api/auth/recover', {
        username: 'alice',
        recoveryCode: oldCode,
        newPassword: NEW_PASSWORD,
      })
      // 连续失败 5 次会锁；只验证前 4 个旧码都是 401，其余用数据库核对已删除
      if (old.status === 429) break
      expect(old.status).toBe(401)
    }
    const rows = await queryAll<{ code_hash: string }>(
      'SELECT code_hash FROM recovery_codes WHERE user_id = ?',
      ['u1'],
    )
    expect(rows).toHaveLength(8)
    const expectedHashes = await Promise.all(
      recoveryCodes.map((code) => hashRecoveryCode(PEPPER, 'u1', code)),
    )
    expect(new Set(rows.map((row) => row.code_hash))).toEqual(
      new Set(expectedHashes),
    )
    const text = JSON.stringify(rows)
    for (const code of recoveryCodes) {
      expect(text).not.toContain(code)
      expect(text).not.toContain(normalizeRecoveryCode(code))
    }

    // 新码可用（清掉刚才旧码失败的计数再试）
    await execSql('DELETE FROM login_attempts')
    const used = await post('/api/auth/recover', {
      username: 'alice',
      recoveryCode: recoveryCodes[0],
      newPassword: NEW_PASSWORD,
    })
    expect(used.status).toBe(200)
    await expect(bodyJson(used)).resolves.toEqual({ remaining: 7 })
  })

  it('重新生成要求核对当前密码：错 401 WRONG_PASSWORD 并计数，5 次锁 429；多余字段 400', async () => {
    await seedUser('u1', 'alice')
    const token = await createSession('u1')
    const wrong = await post(
      '/api/auth/recovery-codes',
      { currentPassword: 'wrong-password' },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(wrong.status).toBe(401)
    await expect(bodyJson(wrong)).resolves.toEqual({
      error: { code: 'WRONG_PASSWORD', message: '当前密码不对' },
    })
    expect(wrong.headers.get('set-cookie')).toBeNull()
    expect(await attemptRow('alice')).toEqual({
      failed_count: 1,
      locked_until: null,
    })

    for (let i = 0; i < 4; i++) {
      const res = await post(
        '/api/auth/recovery-codes',
        { currentPassword: 'wrong-password' },
        testEnv(),
        BASE,
        authHeader(token),
      )
      if (i < 3) expect(res.status).toBe(401)
      else {
        expect(res.status).toBe(429)
        await expect(bodyJson(res)).resolves.toMatchObject({
          error: { code: 'LOCKED', retryAfterSeconds: 10 },
        })
      }
    }
    const locked = await post(
      '/api/auth/recovery-codes',
      { currentPassword: PASSWORD },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(locked.status).toBe(429)

    const extra = await post(
      '/api/auth/recovery-codes',
      { currentPassword: PASSWORD, extra: true },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(extra.status).toBe(400)
  })

  it('并发重新生成：最后正好 8 个，是其中一个响应里的那 8 个，会话不受影响', async () => {
    await seedUser('u1', 'alice')
    const token = await createSession('u1')
    await createSession('u1')
    const requests = [
      { currentPassword: PASSWORD },
      { currentPassword: PASSWORD },
    ]
    const responses = await Promise.all(
      requests.map((body) =>
        post(
          '/api/auth/recovery-codes',
          body,
          testEnv(),
          BASE,
          authHeader(token),
        ),
      ),
    )
    expect(responses.map((res) => res.status)).toEqual([200, 200])
    const codeLists = await Promise.all(
      responses.map(async (res) => {
        const body = await bodyJson(res)
        return body.recoveryCodes as string[]
      }),
    )
    const rows = await queryAll<{ code_hash: string }>(
      'SELECT code_hash FROM recovery_codes WHERE user_id = ?',
      ['u1'],
    )
    expect(rows).toHaveLength(8)
    const actual = new Set(rows.map((row) => row.code_hash))
    const matches = await Promise.all(
      codeLists.map(async (codes) => {
        const hashes = await Promise.all(
          codes.map((code) => hashRecoveryCode(PEPPER, 'u1', code)),
        )
        return (
          hashes.length === actual.size &&
          hashes.every((hash) => actual.has(hash))
        )
      }),
    )
    expect(matches.filter(Boolean)).toHaveLength(1)

    const sessions = await queryAll<{ id: string }>(
      'SELECT id FROM sessions WHERE user_id = ?',
      ['u1'],
    )
    expect(sessions).toHaveLength(2)
  })

  it('重新生成核对后密码被改：401 WRONG_PASSWORD，旧码不删也不清计数', async () => {
    await seedUser('u1', 'alice')
    const token = await createSession('u1')
    const before = await queryAll(
      `SELECT id, user_id, code_hash, used_at
       FROM recovery_codes WHERE user_id = 'u1' ORDER BY id`,
    )
    const reached = deferred()
    const release = deferred()
    const gatedDb = createGatedBatchDb(
      2,
      () => reached.resolve(),
      release.promise,
    )
    const regenPromise = post(
      '/api/auth/recovery-codes',
      { currentPassword: PASSWORD },
      testEnv({ DB: gatedDb }),
      BASE,
      authHeader(token),
    )
    await reached.promise

    const changed = await post(
      '/api/auth/password',
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      testEnv(),
      BASE,
      authHeader(token),
    )
    expect(changed.status).toBe(200)

    const wrongLogin = await post('/api/auth/login', {
      username: 'alice',
      password: 'wrong-password',
    })
    expect(wrongLogin.status).toBe(401)
    expect((await attemptRow('alice'))?.failed_count).toBe(1)

    release.resolve()
    const res = await regenPromise
    expect(res.status).toBe(401)
    await expect(bodyJson(res)).resolves.toEqual({
      error: { code: 'WRONG_PASSWORD', message: '当前密码不对' },
    })

    const after = await queryAll(
      `SELECT id, user_id, code_hash, used_at
       FROM recovery_codes WHERE user_id = 'u1' ORDER BY id`,
    )
    expect(after).toEqual(before)
    expect((await attemptRow('alice'))?.failed_count).toBe(1)
  })

  it('并发用恢复码重设和重新生成恢复码：不会留下半截数据', async () => {
    await seedUser('u1', 'alice')
    await createSession('u1')
    await createSession('u1')
    const regenToken = await createSession('u1')
    const recoverBody = {
      username: 'alice',
      recoveryCode: RECOVERY_CODES[0],
      newPassword: NEW_PASSWORD,
    }
    const regenBody = { currentPassword: PASSWORD }
    const [recoverRes, regenRes] = await Promise.all([
      post('/api/auth/recover', recoverBody),
      post(
        '/api/auth/recovery-codes',
        regenBody,
        testEnv(),
        BASE,
        authHeader(regenToken),
      ),
    ])
    const recoverOk = recoverRes.status === 200
    const regenOk = regenRes.status === 200
    if (recoverOk) {
      await expect(bodyJson(recoverRes)).resolves.toMatchObject({
        remaining: expect.any(Number),
      })
    } else {
      expect(recoverRes.status).toBe(401)
      expect(await recoverRes.text()).toBe(malformedCodeResponse().body)
    }
    // 至少一个成功；重设成功时计数/会话/密码必须一起完整生效
    expect(recoverOk || regenOk).toBe(true)

    const userRows = await queryAll<{
      password_hash: string
      password_salt: string
      password_iterations: number
    }>(
      `SELECT password_hash, password_salt, password_iterations
       FROM users WHERE id = 'u1'`,
    )
    const hasNewPassword = await verifyPassword(
      NEW_PASSWORD,
      userRows[0].password_hash,
      userRows[0].password_salt,
      userRows[0].password_iterations,
    )
    expect(hasNewPassword).toBe(recoverOk)

    const sessions = await queryAll<{ id: string }>(
      'SELECT id FROM sessions WHERE user_id = ?',
      ['u1'],
    )
    expect(sessions).toHaveLength(recoverOk ? 0 : 3)

    const rows = await queryAll<{ id: string; code_hash: string; used_at: string | null }>(
      'SELECT id, code_hash, used_at FROM recovery_codes WHERE user_id = ?',
      ['u1'],
    )
    if (regenOk) {
      expect(rows).toHaveLength(8)
      // 重新生成成功时，要么 8 个全是新码，要么重设先成功后又被全部替换
      const oldCodeHashes = await Promise.all(
        RECOVERY_CODES.map((code) => hashRecoveryCode(PEPPER, 'u1', code)),
      )
      const oldSet = new Set(oldCodeHashes)
      expect(rows.some((row) => oldSet.has(row.code_hash))).toBe(false)
      const recoveryBody = await bodyJson(regenRes)
      const newCodes = recoveryBody.recoveryCodes as string[]
      const expectedNew = new Set(
        await Promise.all(
          newCodes.map((code) => hashRecoveryCode(PEPPER, 'u1', code)),
        ),
      )
      expect(new Set(rows.map((row) => row.code_hash))).toEqual(expectedNew)
    } else {
      // 没有重新生成成功时，重设成功则正好用掉一个码，否则 8 个旧码原样保留
      expect(rows).toHaveLength(8)
      const usedCount = rows.filter((row) => row.used_at !== null).length
      expect(usedCount).toBe(recoverOk ? 1 : 0)
    }
  })
})

describe('日志与错误输出', () => {
  it('重设密码、改密码、重新生成的错误响应和日志不含密码或恢复码明文', async () => {
    await seedUser('u1', 'alice')
    const token = await createSession('u1')
    const spies = [
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'info').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
    ]
    const responses = [
      await post('/api/auth/recover', {
        username: 'alice',
        recoveryCode: 'WRONG-CODE',
        newPassword: NEW_PASSWORD,
      }),
      await post(
        '/api/auth/password',
        { currentPassword: 'wrong-password', newPassword: NEW_PASSWORD },
        testEnv(),
        BASE,
        authHeader(token),
      ),
      await post(
        '/api/auth/recovery-codes',
        { currentPassword: 'wrong-password' },
        testEnv(),
        BASE,
        authHeader(token),
      ),
      await post('/api/auth/recover', {
        username: 'alice',
        recoveryCode: RECOVERY_CODES[2],
        newPassword: NEW_PASSWORD,
      }),
    ]
    expect(responses[3].status).toBe(200)
    for (const res of responses) {
      const text = await res.text()
      expect(text).not.toContain(NEW_PASSWORD)
      expect(text).not.toContain(RECOVERY_CODES[2])
      expect(text).not.toContain('WRONG-CODE')
    }
    for (const spy of spies) {
      for (const call of spy.mock.calls) {
        const text = call.map(String).join(' ')
        expect(text).not.toContain(NEW_PASSWORD)
        expect(text).not.toContain(RECOVERY_CODES[2])
        expect(text).not.toContain('WRONG-CODE')
      }
    }
  })
})
