import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import app from './index.ts'
import { hashInviteCode } from './auth/invites.ts'
import { hashPassword } from './auth/password.ts'
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_COOKIE_PROD,
} from './auth/session.ts'
import { resetClock, setClock } from './platform/clock.ts'
import { newUuidV7 } from './platform/id.ts'
import {
  execSql,
  prepareDatabase,
  queryAll,
} from './platform/test-utils.ts'
import { attemptKey } from './services/loginAttempts.ts'

const PEPPER = 'x'.repeat(43)
const PASSWORD = 'friend correct password'
const ADMIN_PASSWORD = 'admin correct password'
const NEW_PASSWORD = 'new friend password 1'
const BASE = 'https://example.com'
const NOW = Date.UTC(2026, 11, 15, 4, 0, 0)
const DAY_MS = 24 * 60 * 60 * 1000
const INVITE_TTL_MS = 7 * DAY_MS
const FAKE_SENDKEY = 'SCTFAKEKEYFORTEST0000'

function testEnv(): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    SESSION_PEPPER: PEPPER,
    SETUP_TOKEN: 'setup-token-12345',
  } as Env
}

async function request(
  method: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
  executionCtx?: ExecutionContext,
): Promise<Response> {
  const init: RequestInit = {
    method,
    headers: { origin: BASE, ...headers },
  }
  if (body !== undefined) {
    ;(init.headers as Record<string, string>)['content-type'] =
      'application/json'
    init.body = JSON.stringify(body)
  }
  return app.request(
    `${BASE}${path}`,
    init,
    testEnv(),
    executionCtx,
  )
}

async function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
  executionCtx?: ExecutionContext,
): Promise<Response> {
  return request('POST', path, body, headers, executionCtx)
}

async function put(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return request('PUT', path, body, headers)
}

async function patch(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return request('PATCH', path, body, headers)
}

async function get(
  path: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return request('GET', path, undefined, headers)
}

async function bodyJson(
  res: Response,
): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>
}

async function seedUser(
  id: string,
  username: string,
  options: {
    password?: string
    role?: 'admin' | 'user'
    createdAt?: string
  } = {},
): Promise<void> {
  const hash = await hashPassword(options.password ?? PASSWORD)
  const createdAt =
    options.createdAt ?? new Date(NOW - 10 * DAY_MS).toISOString()
  await execSql(
    `INSERT INTO users (
      id, username, nickname, password_hash, password_salt,
      password_iterations, role, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      username,
      username,
      hash.hash,
      hash.salt,
      hash.iterations,
      options.role ?? 'user',
      createdAt,
      createdAt,
    ],
  )
}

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
      new Date(NOW).toISOString(),
    ],
  )
  return token
}

function authHeader(token: string): Record<string, string> {
  return { cookie: `${SESSION_COOKIE_PROD}=${token}` }
}

function cookieValue(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? ''
  const token = setCookie.match(/__Host-xrz_session=([^;]+)/)?.[1]
  expect(token).toBeTruthy()
  return token!
}

async function seedAdmin(
  username = 'adminuser',
  createdAt?: string,
): Promise<{ id: string; token: string }> {
  const id = newUuidV7()
  await seedUser(id, username, {
    password: ADMIN_PASSWORD,
    role: 'admin',
    createdAt,
  })
  return { id, token: await createSession(id) }
}

async function createInvite(
  adminToken: string,
): Promise<{
  id: string
  code: string
  createdAt: string
  expiresAt: string
}> {
  const res = await post(
    '/api/admin/invites',
    {},
    authHeader(adminToken),
  )
  expect(res.status).toBe(201)
  return (await bodyJson(res)) as {
    id: string
    code: string
    createdAt: string
    expiresAt: string
  }
}

async function registerFriend(
  adminToken: string,
  username: string,
  headers: Record<string, string> = {},
): Promise<{
  id: string
  username: string
  token: string
  recoveryCodes: string[]
}> {
  const invite = await createInvite(adminToken)
  const res = await post(
    '/api/auth/register',
    { inviteCode: invite.code, username, password: PASSWORD },
    { 'cf-connecting-ip': '198.51.100.250', ...headers },
  )
  expect(res.status).toBe(201)
  const body = await bodyJson(res)
  const normalizedUsername = username.trim().toLowerCase()
  const rows = await queryAll<{ id: string }>(
    `SELECT id FROM users WHERE username = ?`,
    [normalizedUsername],
  )
  return {
    id: rows[0].id,
    username: normalizedUsername,
    token: cookieValue(res),
    recoveryCodes: body.recoveryCodes as string[],
  }
}

async function insertInvite(
  id: string,
  code: string,
  expiresAt: string,
  options: { usedBy?: string; usedAt?: string } = {},
): Promise<void> {
  await execSql(
    `INSERT INTO invites (
      id, code_hash, created_by, expires_at, used_by, used_at
    ) VALUES (?, ?, NULL, ?, ?, ?)`,
    [
      id,
      await hashInviteCode(PEPPER, code),
      expiresAt,
      options.usedBy ?? null,
      options.usedAt ?? null,
    ],
  )
}

async function insertAlert(
  id: string,
  userId: string,
  kind: string,
  message: string,
  createdAt: string,
  dismissedAt: string | null = null,
): Promise<void> {
  await execSql(
    `INSERT INTO alerts (
      id, user_id, kind, message, created_at, dismissed_at
    ) VALUES (?, ?, ?, ?, ?, ?)`,
    [id, userId, kind, message, createdAt, dismissedAt],
  )
}

async function tableSnapshot(): Promise<string> {
  const tables = [
    'users',
    'sessions',
    'recovery_codes',
    'user_prefs',
    'invites',
    'alerts',
    'login_attempts',
    'categories',
    'events',
    'event_overrides',
    'push_channels',
    'push_log',
  ]
  const data: Record<string, unknown[]> = {}
  for (const table of tables) {
    data[table] = await queryAll(`SELECT * FROM ${table} ORDER BY 1`)
  }
  return JSON.stringify(data)
}

beforeEach(async () => {
  await prepareDatabase()
  setClock(() => NOW)
})

afterEach(() => {
  resetClock()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('管理员接口权限与字段', () => {
  it('管理接口没登录 401、普通用户 403，数据没变', async () => {
    const admin = await seedAdmin()
    const friend = await registerFriend(admin.token, 'normalfriend')
    const invite = await createInvite(admin.token)
    const before = await tableSnapshot()

    const endpoints: Array<{
      method: string
      path: string
      body: unknown
    }> = [
      { method: 'GET', path: '/api/admin/people', body: undefined },
      { method: 'POST', path: '/api/admin/invites', body: {} },
      {
        method: 'DELETE',
        path: `/api/admin/invites/${invite.id}`,
        body: undefined,
      },
      {
        method: 'POST',
        path: `/api/admin/users/${friend.id}/reset-password`,
        body: {},
      },
      // 不存在的 /api/admin/* 也被统一中间件挡住。
      { method: 'GET', path: '/api/admin/nope', body: undefined },
    ]
    for (const endpoint of endpoints) {
      const anon = await request(
        endpoint.method,
        endpoint.path,
        endpoint.body,
      )
      expect(anon.status, `未登录 ${endpoint.path}`).toBe(401)
      const normal = await request(
        endpoint.method,
        endpoint.path,
        endpoint.body,
        authHeader(friend.token),
      )
      expect(normal.status, `普通用户 ${endpoint.path}`).toBe(403)
      await expect(bodyJson(normal)).resolves.toEqual({
        error: { code: 'FORBIDDEN', message: '没有权限' },
      })
    }
    expect((await get('/api/alerts')).status).toBe(401)
    expect((await post('/api/alerts/x/dismiss', {})).status).toBe(401)
    expect(await tableSnapshot()).toBe(before)
  })

  it('用户与邀请码列表：排序、状态、生成时间、用过的人不在了为 null，字段名单写死', async () => {
    const admin = await seedAdmin(
      'bossadmin',
      new Date(NOW - 10 * DAY_MS).toISOString(),
    )
    const oldFriendId = newUuidV7()
    const newFriendId = newUuidV7()
    const goneId = newUuidV7()
    await seedUser(oldFriendId, 'oldfriend', {
      createdAt: new Date(NOW - 5 * DAY_MS).toISOString(),
    })
    await seedUser(newFriendId, 'newfriend', {
      createdAt: new Date(NOW - 1 * DAY_MS).toISOString(),
    })
    await seedUser(goneId, 'gonefriend', {
      createdAt: new Date(NOW - 3 * DAY_MS).toISOString(),
    })

    const openId = newUuidV7()
    const usedId = newUuidV7()
    const goneUsedId = newUuidV7()
    const expiredId = newUuidV7()
    await insertInvite(
      openId,
      'OPENCODE',
      new Date(NOW + 6 * DAY_MS).toISOString(),
    )
    await insertInvite(
      usedId,
      'USEDCODE',
      new Date(NOW + 4 * DAY_MS).toISOString(),
      {
        usedBy: oldFriendId,
        usedAt: new Date(NOW - 2 * DAY_MS).toISOString(),
      },
    )
    await insertInvite(
      goneUsedId,
      'GONECODE',
      new Date(NOW + 2 * DAY_MS).toISOString(),
      {
        usedBy: goneId,
        usedAt: new Date(NOW - 1 * DAY_MS).toISOString(),
      },
    )
    await insertInvite(
      expiredId,
      'EXPIRED1',
      new Date(NOW).toISOString(),
    )
    await execSql(`DELETE FROM users WHERE id = ?`, [goneId])

    const res = await get('/api/admin/people', authHeader(admin.token))
    expect(res.status).toBe(200)
    const body = await bodyJson(res)
    expect(Object.keys(body).sort()).toEqual(['invites', 'users'])
    const users = body.users as Array<Record<string, unknown>>
    expect(users.map((user) => user.username)).toEqual([
      'bossadmin',
      'newfriend',
      'oldfriend',
    ])
    for (const user of users) {
      expect(Object.keys(user).sort()).toEqual(
        ['id', 'username', 'role', 'createdAt'].sort(),
      )
    }
    expect(users[0]).toEqual({
      id: admin.id,
      username: 'bossadmin',
      role: 'admin',
      createdAt: new Date(NOW - 10 * DAY_MS).toISOString(),
    })

    const invites = body.invites as Array<Record<string, unknown>>
    expect(invites.map((invite) => invite.id)).toEqual([
      openId,
      usedId,
      goneUsedId,
      expiredId,
    ])
    for (const invite of invites) {
      expect(Object.keys(invite).sort()).toEqual(
        ['id', 'createdAt', 'expiresAt', 'status', 'usedByUsername'].sort(),
      )
    }
    expect(invites[0]).toEqual({
      id: openId,
      createdAt: new Date(NOW - 1 * DAY_MS).toISOString(),
      expiresAt: new Date(NOW + 6 * DAY_MS).toISOString(),
      status: 'open',
      usedByUsername: null,
    })
    expect(invites[1]).toEqual({
      id: usedId,
      createdAt: new Date(NOW - 3 * DAY_MS).toISOString(),
      expiresAt: new Date(NOW + 4 * DAY_MS).toISOString(),
      status: 'used',
      usedByUsername: 'oldfriend',
    })
    expect(invites[2]).toEqual({
      id: goneUsedId,
      createdAt: new Date(NOW - 5 * DAY_MS).toISOString(),
      expiresAt: new Date(NOW + 2 * DAY_MS).toISOString(),
      status: 'used',
      usedByUsername: null,
    })
    expect(invites[3]).toEqual({
      id: expiredId,
      createdAt: new Date(NOW - 7 * DAY_MS).toISOString(),
      expiresAt: new Date(NOW).toISOString(),
      status: 'expired',
      usedByUsername: null,
    })

    const created = await createInvite(admin.token)
    expect(created.expiresAt).toBe(
      new Date(NOW + INVITE_TTL_MS).toISOString(),
    )
  })
})

describe('重置密码', () => {
  async function createFriendEvent(token: string): Promise<string> {
    const res = await post(
      '/api/events',
      {
        id: newUuidV7(),
        saveId: newUuidV7(),
        kind: 'event',
        title: '朋友的日程',
        note: '',
        date: '2026-12-15',
        allDay: false,
        startTime: '14:00',
        endTime: '15:00',
        categoryId: null,
        remindMinutes: null,
        repeat: { type: 'none' },
      },
      authHeader(token),
    )
    expect(res.status).toBe(201)
    const body = await bodyJson(res)
    return (body.event as { id: string }).id
  }

  it('旧密码、旧会话、旧恢复码全不行；新恢复码能用一次；锁着的马上能用；日程还在；提醒只留一条', async () => {
    const admin = await seedAdmin()
    const friend = await registerFriend(admin.token, 'resetfriend')
    const eventId = await createFriendEvent(friend.token)
    const extraSession = await createSession(friend.id)

    // 先把朋友登录锁住。
    for (let i = 0; i < 5; i++) {
      const res = await post('/api/auth/login', {
        username: 'resetfriend',
        password: 'wrong password 1',
      })
      expect(res.status).toBe(i === 4 ? 429 : 401)
    }
    const loginKey = await attemptKey(PEPPER, 'login', 'resetfriend')
    expect(
      await queryAll(`SELECT key FROM login_attempts WHERE key = ?`, [
        loginKey,
      ]),
    ).toHaveLength(1)
    expect(
      await queryAll(`SELECT id FROM recovery_codes WHERE user_id = ?`, [
        friend.id,
      ]),
    ).toHaveLength(8)

    // 连着重置两次：只有最后那个恢复码能用。
    const firstReset = await post(
      `/api/admin/users/${friend.id}/reset-password`,
      {},
      authHeader(admin.token),
    )
    expect(firstReset.status).toBe(200)
    const secondReset = await post(
      `/api/admin/users/${friend.id}/reset-password`,
      {},
      authHeader(admin.token),
    )
    expect(secondReset.status).toBe(200)
    const resetBody = await bodyJson(secondReset)
    expect(Object.keys(resetBody).sort()).toEqual(
      ['recoveryCode', 'username'].sort(),
    )
    expect(resetBody.username).toBe('resetfriend')
    const newCode = resetBody.recoveryCode as string
    expect(newCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    expect(newCode).not.toBe(
      (await bodyJson(firstReset)).recoveryCode,
    )

    // 会话全删、旧恢复码全删、只留 1 个新恢复码、登录计数清掉。
    expect(
      await queryAll(`SELECT id FROM sessions WHERE user_id = ?`, [
        friend.id,
      ]),
    ).toHaveLength(0)
    expect(
      await queryAll(`SELECT id FROM recovery_codes WHERE user_id = ?`, [
        friend.id,
      ]),
    ).toHaveLength(1)
    expect(
      await queryAll(`SELECT key FROM login_attempts WHERE key = ?`, [
        loginKey,
      ]),
    ).toHaveLength(0)
    expect(
      (await get('/api/auth/me', authHeader(friend.token))).status,
    ).toBe(401)
    expect(
      (await get('/api/auth/me', authHeader(extraSession))).status,
    ).toBe(401)

    // 旧密码不行。
    expect(
      (
        await post('/api/auth/login', {
          username: 'resetfriend',
          password: PASSWORD,
        })
      ).status,
    ).toBe(401)
    // 旧恢复码全都不行。
    for (const oldCode of friend.recoveryCodes.slice(0, 2)) {
      const oldRecover = await post('/api/auth/recover', {
        username: 'resetfriend',
        recoveryCode: oldCode,
        newPassword: NEW_PASSWORD,
      })
      expect(oldRecover.status).toBe(401)
    }
    // 被清掉计数后，新恢复码马上能用一次。
    const recovered = await post('/api/auth/recover', {
      username: 'resetfriend',
      recoveryCode: newCode.toLowerCase().replace('-', ' '),
      newPassword: NEW_PASSWORD,
    })
    expect(recovered.status).toBe(200)
    await expect(bodyJson(recovered)).resolves.toEqual({ remaining: 0 })
    const reuse = await post('/api/auth/recover', {
      username: 'resetfriend',
      recoveryCode: newCode,
      newPassword: 'another new password 2',
    })
    expect(reuse.status).toBe(401)

    // 新密码能登录，朋友的日程还在。
    const login = await post('/api/auth/login', {
      username: 'resetfriend',
      password: NEW_PASSWORD,
    })
    expect(login.status).toBe(200)
    const friendToken = cookieValue(login)
    const events = await get(
      '/api/events?from=2026-12-01&to=2026-12-31',
      authHeader(friendToken),
    )
    expect(events.status).toBe(200)
    const eventBody = await bodyJson(events)
    expect(
      (eventBody.events as Array<{ id: string; title: string }>).map(
        (event) => ({ id: event.id, title: event.title }),
      ),
    ).toEqual([{ id: eventId, title: '朋友的日程' }])

    // 两次重置只留一条没关掉的密码重置提醒，朋友能看到。
    const alerts = await get('/api/alerts', authHeader(friendToken))
    expect(alerts.status).toBe(200)
    const alertBody = await bodyJson(alerts)
    const items = alertBody.alerts as Array<Record<string, unknown>>
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      kind: 'password_reset',
      message: '你的密码已被管理员重置',
    })
    expect(
      await queryAll(
        `SELECT id FROM alerts
          WHERE user_id = ? AND kind = 'password_reset'
            AND dismissed_at IS NULL`,
        [friend.id],
      ),
    ).toHaveLength(1)
  })

  it('重置自己、另一个管理员 400；不存在的人 404', async () => {
    const admin = await seedAdmin()
    const otherAdminId = newUuidV7()
    await seedUser(otherAdminId, 'secondadmin', { role: 'admin' })
    const selfRes = await post(
      `/api/admin/users/${admin.id}/reset-password`,
      {},
      authHeader(admin.token),
    )
    expect(selfRes.status).toBe(400)
    const adminRes = await post(
      `/api/admin/users/${otherAdminId}/reset-password`,
      {},
      authHeader(admin.token),
    )
    expect(adminRes.status).toBe(400)
    const missing = await post(
      `/api/admin/users/${newUuidV7()}/reset-password`,
      {},
      authHeader(admin.token),
    )
    expect(missing.status).toBe(404)
  })

  it('绑了微信且系统警告开着：写库成功后用 waitUntil 发通知，不含用户名和恢复码；关着或没绑不发', async () => {
    const admin = await seedAdmin()
    const friendA = await registerFriend(admin.token, 'pushfriendA')
    const friendB = await registerFriend(admin.token, 'pushfriendB')
    const friendC = await registerFriend(admin.token, 'pushfriendC')

    const calls: Array<{ url: string; body: string }> = []
    let gateResolve: (() => void) | null = null
    const gate = new Promise<void>((resolve) => {
      gateResolve = resolve
    })
    let holdNextSend = false
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url
      const body =
        init?.body instanceof URLSearchParams
          ? init.body.toString()
          : typeof init?.body === 'string'
            ? init.body
            : ''
      calls.push({ url, body })
      if (holdNextSend && url.includes('sctapi.ftqq.com')) {
        holdNextSend = false
        await gate
      }
      return new Response(JSON.stringify({ code: 0, message: '' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    // 绑定 A 和 B 的 Server酱；C 不绑。
    for (const friend of [friendA, friendB]) {
      const bind = await put(
        '/api/push/serverchan',
        { sendKey: FAKE_SENDKEY },
        authHeader(friend.token),
      )
      expect(bind.status).toBe(200)
    }
    // B 关闭系统警告。
    const off = await patch(
      '/api/prefs',
      { notify: { system: { enabled: false } } },
      authHeader(friendB.token),
    )
    expect(off.status).toBe(200)

    const tasksA: Promise<unknown>[] = []
    const ctxA = {
      waitUntil(promise: Promise<unknown>) {
        tasksA.push(promise)
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext
    holdNextSend = true
    const beforeCalls = calls.length
    const resetA = await post(
      `/api/admin/users/${friendA.id}/reset-password`,
      {},
      authHeader(admin.token),
      ctxA,
    )
    // 页面立刻拿到结果，不等微信发送。
    expect(resetA.status).toBe(200)
    expect(tasksA).toHaveLength(1)
    gateResolve!()
    await Promise.all(tasksA)
    expect(calls.length).toBe(beforeCalls + 1)
    const sentBodyA = calls[calls.length - 1].body
    const resetCodeA = (await bodyJson(resetA)).recoveryCode as string
    expect(decodeURIComponent(sentBodyA)).toContain(
      '你的密码已被管理员重置',
    )
    expect(decodeURIComponent(sentBodyA)).toContain('【小日子】')
    expect(sentBodyA).not.toContain('pushfriendA')
    expect(sentBodyA).not.toContain(resetCodeA)

    const callsAfterA = calls.length
    const tasksB: Promise<unknown>[] = []
    const ctxB = {
      waitUntil(promise: Promise<unknown>) {
        tasksB.push(promise)
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext
    const resetB = await post(
      `/api/admin/users/${friendB.id}/reset-password`,
      {},
      authHeader(admin.token),
      ctxB,
    )
    expect(resetB.status).toBe(200)
    await Promise.all(tasksB)
    expect(calls.length).toBe(callsAfterA)

    const tasksC: Promise<unknown>[] = []
    const ctxC = {
      waitUntil(promise: Promise<unknown>) {
        tasksC.push(promise)
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext
    const resetC = await post(
      `/api/admin/users/${friendC.id}/reset-password`,
      {},
      authHeader(admin.token),
      ctxC,
    )
    expect(resetC.status).toBe(200)
    await Promise.all(tasksC)
    expect(calls.length).toBe(callsAfterA)
  })

  it('微信发不出去不影响重置，日志里不带用户名和恢复码', async () => {
    const admin = await seedAdmin()
    const friend = await registerFriend(admin.token, 'failpushfriend')
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 0, message: '' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockRejectedValue(new Error('network down pushfailsecret'))
    vi.stubGlobal('fetch', fetchMock)
    expect(
      (
        await put(
          '/api/push/serverchan',
          { sendKey: FAKE_SENDKEY },
          authHeader(friend.token),
        )
      ).status,
    ).toBe(200)
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const tasks: Promise<unknown>[] = []
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        tasks.push(promise)
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext

    const reset = await post(
      `/api/admin/users/${friend.id}/reset-password`,
      {},
      authHeader(admin.token),
      ctx,
    )
    expect(reset.status).toBe(200)
    const resetBody = await bodyJson(reset)
    expect(resetBody.username).toBe('failpushfriend')
    expect(typeof resetBody.recoveryCode).toBe('string')
    await Promise.all(tasks)
    for (const spy of [logSpy, errSpy, warnSpy]) {
      for (const call of spy.mock.calls) {
        const text = call.map(String).join(' ')
        expect(text).not.toContain('failpushfriend')
        expect(text).not.toContain(resetBody.recoveryCode as string)
      }
    }
    // 写库已经成功：提醒还在。
    const alerts = await queryAll(
      `SELECT id FROM alerts WHERE user_id = ? AND kind = 'password_reset'`,
      [friend.id],
    )
    expect(alerts).toHaveLength(1)
  })
})

describe('首页警告条 alerts', () => {
  it('只看到自己的没关掉的；别人的 id 当作 404；关掉以后不再出现', async () => {
    const admin = await seedAdmin()
    const friendA = await registerFriend(admin.token, 'alertfriendA')
    const friendB = await registerFriend(admin.token, 'alertfriendB')

    const alertA1 = newUuidV7()
    const alertA2 = newUuidV7()
    const alertADismissed = newUuidV7()
    const alertB = newUuidV7()
    await insertAlert(
      alertA1,
      friendA.id,
      'backup_failed',
      '备份失败了',
      new Date(NOW - 2000).toISOString(),
    )
    await insertAlert(
      alertA2,
      friendA.id,
      'password_reset',
      '你的密码已被管理员重置',
      new Date(NOW - 1000).toISOString(),
    )
    await insertAlert(
      alertADismissed,
      friendA.id,
      'push_failed',
      '推送失败了',
      new Date(NOW - 500).toISOString(),
      new Date(NOW - 100).toISOString(),
    )
    await insertAlert(
      alertB,
      friendB.id,
      'push_failed',
      '乙的提示',
      new Date(NOW - 300).toISOString(),
    )

    const listA = await get('/api/alerts', authHeader(friendA.token))
    expect(listA.status).toBe(200)
    const bodyA = await bodyJson(listA)
    expect(Object.keys(bodyA)).toEqual(['alerts'])
    const alertsA = bodyA.alerts as Array<Record<string, unknown>>
    expect(alertsA.map((alert) => alert.id)).toEqual([alertA2, alertA1])
    for (const alert of alertsA) {
      expect(Object.keys(alert).sort()).toEqual(
        ['id', 'kind', 'message', 'createdAt'].sort(),
      )
    }
    expect(alertsA[0]).toEqual({
      id: alertA2,
      kind: 'password_reset',
      message: '你的密码已被管理员重置',
      createdAt: new Date(NOW - 1000).toISOString(),
    })

    const listB = await get('/api/alerts', authHeader(friendB.token))
    const alertsB = (await bodyJson(listB)).alerts as Array<{
      id: string
    }>
    expect(alertsB.map((alert) => alert.id)).toEqual([alertB])
    expect(alertsA.some((alert) => alert.id === alertB)).toBe(false)

    // 别人的 id 当作 404，不能把 B 的关掉。
    const cross = await post(
      `/api/alerts/${alertB}/dismiss`,
      {},
      authHeader(friendA.token),
    )
    expect(cross.status).toBe(404)
    expect(
      (
        (await bodyJson(
          await get('/api/alerts', authHeader(friendB.token)),
        )).alerts as Array<{ id: string }>
      ).map((alert) => alert.id),
    ).toEqual([alertB])

    const dismiss = await post(
      `/api/alerts/${alertA2}/dismiss`,
      {},
      authHeader(friendA.token),
    )
    expect(dismiss.status).toBe(200)
    await expect(bodyJson(dismiss)).resolves.toEqual({ ok: true })
    const afterDismiss = (
      (await bodyJson(
        await get('/api/alerts', authHeader(friendA.token)),
      )).alerts as Array<{ id: string }>
    ).map((alert) => alert.id)
    expect(afterDismiss).toEqual([alertA1])
    expect(
      (await post('/api/alerts/doesnotexist/dismiss', {}, authHeader(friendA.token)))
        .status,
    ).toBe(404)
  })
})
