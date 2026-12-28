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
const BASE = 'https://example.com'
const NOW = Date.UTC(2026, 11, 15, 4, 0, 0)
const DAY_MS = 24 * 60 * 60 * 1000
const INVITE_TTL_MS = 7 * DAY_MS

function testEnv(): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    SESSION_PEPPER: PEPPER,
    SETUP_TOKEN: 'setup-token-12345',
  } as Env
}

async function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return app.request(
    `${BASE}${path}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE,
        ...headers,
      },
      body: JSON.stringify(body),
    },
    testEnv(),
  )
}

async function get(
  path: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return app.request(`${BASE}${path}`, { method: 'GET', headers }, testEnv())
}

async function deleteRequest(
  path: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return app.request(
    `${BASE}${path}`,
    {
      method: 'DELETE',
      headers: { origin: BASE, ...headers },
    },
    testEnv(),
  )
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
      options.createdAt ?? new Date(NOW - 10 * DAY_MS).toISOString(),
      options.createdAt ?? new Date(NOW - 10 * DAY_MS).toISOString(),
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

async function bodyJson(
  res: Response,
): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>
}

async function snapshot(res: Response): Promise<{
  status: number
  body: string
  headers: Array<[string, string]>
}> {
  const headers = [...res.headers.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )
  return { status: res.status, body: await res.text(), headers }
}

async function seedAdmin(username = 'adminuser'): Promise<{
  id: string
  token: string
}> {
  const id = newUuidV7()
  await seedUser(id, username, {
    password: ADMIN_PASSWORD,
    role: 'admin',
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

async function attemptRow(identifier: string): Promise<
  | { key: string; failed_count: number; locked_until: string | null }
  | undefined
> {
  const key = await attemptKey(PEPPER, 'register', identifier)
  const rows = await queryAll<{
    key: string
    failed_count: number
    locked_until: string | null
  }>(
    `SELECT key, failed_count, locked_until FROM login_attempts WHERE key = ?`,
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
  vi.restoreAllMocks()
})

describe('邀请码注册', () => {
  it('生成 → 注册 → 已登录 → 同码再用失败；恢复码能重设密码', async () => {
    const admin = await seedAdmin()
    await seedUser(newUuidV7(), 'olduser')
    const oldToken = await createSession(
      (await queryAll<{ id: string }>(
        `SELECT id FROM users WHERE username = 'olduser'`,
      ))[0].id,
    )

    const invite = await createInvite(admin.token)
    expect(Object.keys(invite).sort()).toEqual(
      ['code', 'createdAt', 'expiresAt', 'id'].sort(),
    )
    expect(invite.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    expect(invite.createdAt).toBe(new Date(NOW).toISOString())
    expect(invite.expiresAt).toBe(
      new Date(NOW + INVITE_TTL_MS).toISOString(),
    )

    const res = await post(
      '/api/auth/register',
      {
        inviteCode: invite.code,
        username: 'friend01',
        password: PASSWORD,
        role: 'admin',
        extra: 'ignored',
      },
      {
        'cf-connecting-ip': '198.51.100.10',
        cookie: `${SESSION_COOKIE_PROD}=${oldToken}`,
      },
    )
    expect(res.status).toBe(201)
    const body = await bodyJson(res)
    expect(Object.keys(body).sort()).toEqual(
      ['prefs', 'recoveryCodes', 'user'].sort(),
    )
    expect(body.user).toEqual({
      username: 'friend01',
      nickname: '',
      role: 'user',
    })
    expect(body.prefs).toEqual({ theme: null, effects: null })
    const codes = body.recoveryCodes as string[]
    expect(codes).toHaveLength(8)
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    }

    const token = cookieValue(res)
    const me = await get('/api/auth/me', authHeader(token))
    expect(me.status).toBe(200)
    await expect(bodyJson(me)).resolves.toMatchObject({
      user: { username: 'friend01', role: 'user' },
    })
    // 新用户与第一个管理员一样走默认偏好和预设分类。
    const prefs = await get('/api/prefs', authHeader(token))
    expect(prefs.status).toBe(200)
    await expect(bodyJson(prefs)).resolves.toMatchObject({
      theme: { marker: 'yellow', base: 'system' },
      notify: { master: true, system: { enabled: true } },
    })
    const categories = await get('/api/categories', authHeader(token))
    expect(categories.status).toBe(200)
    const categoryList = (await bodyJson(categories)).categories as Array<{
      isDefault: boolean
    }>
    expect(categoryList).toHaveLength(8)
    expect(categoryList.filter((item) => item.isDefault)).toHaveLength(1)
    // 请求带来的旧会话一起删掉。
    expect(
      (await get('/api/auth/me', authHeader(oldToken))).status,
    ).toBe(401)

    const users = await queryAll<{ role: string }>(
      `SELECT role FROM users WHERE username = 'friend01'`,
    )
    expect(users).toEqual([{ role: 'user' }])
    const inviteRows = await queryAll<{
      used_by: string | null
      used_at: string | null
    }>(`SELECT used_by, used_at FROM invites WHERE id = ?`, [invite.id])
    expect(inviteRows[0].used_by).not.toBeNull()
    expect(inviteRows[0].used_at).toBe(new Date(NOW).toISOString())

    const again = await post(
      '/api/auth/register',
      {
        inviteCode: invite.code,
        username: 'friend02',
        password: PASSWORD,
      },
      { 'cf-connecting-ip': '198.51.100.10' },
    )
    expect(again.status).toBe(400)
    await expect(bodyJson(again)).resolves.toEqual({
      error: {
        code: 'INVITE_USED',
        message: '这个邀请码用过了，请朋友再发一个',
      },
    })

    // 恢复码能重设密码。
    const newPassword = 'new friend password 1'
    const recovered = await post('/api/auth/recover', {
      username: 'friend01',
      recoveryCode: codes[0].toLowerCase().replace('-', ' '),
      newPassword,
    })
    expect(recovered.status).toBe(200)
    const oldLogin = await post('/api/auth/login', {
      username: 'friend01',
      password: PASSWORD,
    })
    expect(oldLogin.status).toBe(401)
    const newLogin = await post('/api/auth/login', {
      username: 'friend01',
      password: newPassword,
    })
    expect(newLogin.status).toBe(200)
  })

  it('小写、空格、全角横线的码能用；7 天差 1 毫秒能用，正好 7 天过期', async () => {
    const admin = await seedAdmin()
    const invite1 = await createInvite(admin.token)
    const invite2 = await createInvite(admin.token)

    const messy = invite1.code
      .toLowerCase()
      .replace('-', '－')
      .split('')
      .join(' ')
    setClock(() => Date.parse(invite1.expiresAt) - 1)
    const ok = await post(
      '/api/auth/register',
      {
        inviteCode: `  ${messy}  `,
        username: 'friendmix',
        password: PASSWORD,
      },
      { 'cf-connecting-ip': '198.51.100.11' },
    )
    expect(ok.status).toBe(201)

    setClock(() => Date.parse(invite2.expiresAt))
    const expired = await post(
      '/api/auth/register',
      {
        inviteCode: invite2.code,
        username: 'friendexp',
        password: PASSWORD,
      },
      { 'cf-connecting-ip': '198.51.100.12' },
    )
    expect(expired.status).toBe(400)
    await expect(bodyJson(expired)).resolves.toEqual({
      error: {
        code: 'INVITE_EXPIRED',
        message: '这个邀请码过期了，请朋友再发一个',
      },
    })
  })

  it('三种码错误各一条、各算一次失败；码不对时用户名存在与否返回一字不差', async () => {
    await seedAdmin()
    const existingId = newUuidV7()
    await seedUser(existingId, 'secretuser')
    await insertInvite(
      newUuidV7(),
      'EXPIRED1',
      new Date(NOW - 1).toISOString(),
    )
    await insertInvite(
      newUuidV7(),
      'USEDCODE',
      new Date(NOW + DAY_MS).toISOString(),
      { usedBy: existingId, usedAt: new Date(NOW - 1000).toISOString() },
    )

    const unknownRes = await post(
      '/api/auth/register',
      { inviteCode: 'NOSUCHCD', username: 'brandnew1', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.20' },
    )
    expect(unknownRes.status).toBe(400)
    const unknownClone = unknownRes.clone()
    await expect(bodyJson(unknownRes)).resolves.toEqual({
      error: {
        code: 'INVALID_INVITE',
        message: '邀请码不对，看看有没有漏字',
      },
    })
    const existingRes = await post(
      '/api/auth/register',
      { inviteCode: 'NOSUCHCD', username: 'secretuser', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.22' },
    )
    expect(await snapshot(existingRes)).toEqual(
      await snapshot(unknownClone),
    )

    const expiredRes = await post(
      '/api/auth/register',
      { inviteCode: 'EXPIRED1', username: 'brandnew2', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.20' },
    )
    expect(expiredRes.status).toBe(400)
    await expect(bodyJson(expiredRes)).resolves.toEqual({
      error: {
        code: 'INVITE_EXPIRED',
        message: '这个邀请码过期了，请朋友再发一个',
      },
    })

    const usedRes = await post(
      '/api/auth/register',
      { inviteCode: 'USEDCODE', username: 'secretuser', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.20' },
    )
    expect(usedRes.status).toBe(400)
    await expect(bodyJson(usedRes)).resolves.toEqual({
      error: {
        code: 'INVITE_USED',
        message: '这个邀请码用过了，请朋友再发一个',
      },
    })

    expect(await attemptRow('198.51.100.20')).toMatchObject({
      failed_count: 3,
      locked_until: null,
    })

    // 格式不对：400，不计数、不碰邀请码。
    const before = await queryAll(
      `SELECT key, failed_count FROM login_attempts ORDER BY key`,
    )
    const badName = await post(
      '/api/auth/register',
      { inviteCode: 'EXPIRED1', username: 'a b', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.21' },
    )
    expect(badName.status).toBe(400)
    await expect(bodyJson(badName)).resolves.toMatchObject({
      error: { code: 'INVALID_USERNAME' },
    })
    const badPass = await post(
      '/api/auth/register',
      { inviteCode: 'EXPIRED1', username: 'okname', password: 'short' },
      { 'cf-connecting-ip': '198.51.100.21' },
    )
    expect(badPass.status).toBe(400)
    await expect(bodyJson(badPass)).resolves.toMatchObject({
      error: { code: 'INVALID_PASSWORD' },
    })
    expect(
      await queryAll(
        `SELECT key, failed_count FROM login_attempts ORDER BY key`,
      ),
    ).toEqual(before)
  })

  it('用户名被占：码还能用、次数没增加；大小写不同算同一个名字', async () => {
    const admin = await seedAdmin()
    await seedUser(newUuidV7(), 'alice')
    const invite = await createInvite(admin.token)

    const failedUnknown = await post(
      '/api/auth/register',
      { inviteCode: 'BADCODE1', username: 'nobody1', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.30' },
    )
    expect(failedUnknown.status).toBe(400)
    expect(await attemptRow('198.51.100.30')).toMatchObject({
      failed_count: 1,
    })

    const taken = await post(
      '/api/auth/register',
      { inviteCode: invite.code, username: ' Alice ', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.30' },
    )
    expect(taken.status).toBe(409)
    await expect(bodyJson(taken)).resolves.toEqual({
      error: {
        code: 'USERNAME_TAKEN',
        message: '这个用户名已经有人用了，换一个',
      },
    })
    expect(await attemptRow('198.51.100.30')).toMatchObject({
      failed_count: 1,
      locked_until: null,
    })
    const stillOpen = await queryAll<{
      used_by: string | null
      used_at: string | null
    }>(`SELECT used_by, used_at FROM invites WHERE id = ?`, [invite.id])
    expect(stillOpen[0]).toEqual({ used_by: null, used_at: null })

    // 同一个码换个名字能用。
    const ok = await post(
      '/api/auth/register',
      { inviteCode: invite.code, username: 'bob', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.30' },
    )
    expect(ok.status).toBe(201)

    // 没有失败记录时被占，不留计数行。
    const invite2 = await createInvite(admin.token)
    const takenFresh = await post(
      '/api/auth/register',
      { inviteCode: invite2.code, username: 'ALICE', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.31' },
    )
    expect(takenFresh.status).toBe(409)
    expect(await attemptRow('198.51.100.31')).toBeUndefined()
  })

  it('第 5、6、7 次锁定时间和登录一样；两个地址互不影响；注册锁了登录不受影响', async () => {
    const admin = await seedAdmin()
    await seedUser(newUuidV7(), 'loginuser')
    const invite = await createInvite(admin.token)
    const ip = '198.51.100.40'
    let now = NOW
    const wrong = async (): Promise<Response> => {
      setClock(() => now)
      return post(
        '/api/auth/register',
        { inviteCode: 'WRONGCOD', username: 'newfriend', password: PASSWORD },
        { 'cf-connecting-ip': ip },
      )
    }

    for (let i = 1; i <= 4; i++) {
      const res = await wrong()
      expect(res.status, `第 ${i} 次`).toBe(400)
      expect(await attemptRow(ip)).toMatchObject({
        failed_count: i,
        locked_until: null,
      })
    }

    const fifth = await wrong()
    expect(fifth.status).toBe(429)
    await expect(bodyJson(fifth)).resolves.toEqual({
      error: {
        code: 'LOCKED',
        message: '输错太多次了，请稍后再试',
        retryAfterSeconds: 10,
      },
    })
    expect(fifth.headers.get('retry-after')).toBe('10')
    expect(await attemptRow(ip)).toEqual({
      key: await attemptKey(PEPPER, 'register', ip),
      failed_count: 5,
      locked_until: new Date(now + 10_000).toISOString(),
    })

    now += 10_000
    const sixth = await wrong()
    expect(sixth.status).toBe(429)
    await expect(bodyJson(sixth)).resolves.toMatchObject({
      error: { code: 'LOCKED', retryAfterSeconds: 60 },
    })
    now += 60_000
    const seventh = await wrong()
    expect(seventh.status).toBe(429)
    await expect(bodyJson(seventh)).resolves.toMatchObject({
      error: { code: 'LOCKED', retryAfterSeconds: 180 },
    })

    // 锁定期间码对了也拒绝，返回和登录一样的 429。
    setClock(() => now + 1_000)
    const lockedValid = await post(
      '/api/auth/register',
      {
        inviteCode: invite.code,
        username: 'newfriend',
        password: PASSWORD,
      },
      { 'cf-connecting-ip': ip },
    )
    expect(lockedValid.status).toBe(429)
    const lockedBody = await bodyJson(lockedValid)
    expect(lockedBody).toMatchObject({
      error: { code: 'LOCKED', message: '输错太多次了，请稍后再试' },
    })
    expect(lockedValid.headers.get('retry-after')).toBe(
      String((lockedBody.error as { retryAfterSeconds: number }).retryAfterSeconds),
    )
    expect(await attemptRow(ip)).toMatchObject({ failed_count: 7 })

    // 另一个地址不受影响，能正常注册。
    const otherIp = await post(
      '/api/auth/register',
      {
        inviteCode: invite.code,
        username: 'otherfriend',
        password: PASSWORD,
      },
      { 'cf-connecting-ip': '198.51.100.41' },
    )
    expect(otherIp.status).toBe(201)

    // 注册被锁不影响登录。
    setClock(() => NOW + 1_000)
    const loginRes = await post(
      '/api/auth/login',
      { username: 'loginuser', password: PASSWORD },
      { 'cf-connecting-ip': ip },
    )
    expect(loginRes.status).toBe(200)
  })

  it('同一 IPv6 的 /64 算同一个；表里没有原文地址；没有头用 unknown', async () => {
    const admin = await seedAdmin()
    const invite1 = await createInvite(admin.token)
    const invite2 = await createInvite(admin.token)
    const ip1 = '2001:db8:abcd:1234:1111:2222:3333:4444'
    const ip2 = '2001:DB8:ABCD:1234:AAAA:BBBB:CCCC:DDDD'
    const ip3 = '2001:db8:abcd:1235:1111:2222:3333:4444'

    for (let i = 0; i < 5; i++) {
      setClock(() => NOW)
      const res = await post(
        '/api/auth/register',
        { inviteCode: 'BADCODE1', username: 'ipv6user', password: PASSWORD },
        { 'cf-connecting-ip': ip1 },
      )
      expect(res.status).toBe(i === 4 ? 429 : 400)
    }
    setClock(() => NOW + 1_000)
    const same64 = await post(
      '/api/auth/register',
      {
        inviteCode: invite1.code,
        username: 'ipv6user2',
        password: PASSWORD,
      },
      { 'cf-connecting-ip': ip2 },
    )
    expect(same64.status).toBe(429)

    const other64 = await post(
      '/api/auth/register',
      {
        inviteCode: invite2.code,
        username: 'ipv6user3',
        password: PASSWORD,
      },
      { 'cf-connecting-ip': ip3 },
    )
    expect(other64.status).toBe(201)

    const rows = await queryAll<{
      key: string
      failed_count: number
      locked_until: string | null
    }>(
      `SELECT key, failed_count, locked_until FROM login_attempts`,
    )
    const expectedKey = await attemptKey(
      PEPPER,
      'register',
      '2001:db8:abcd:1234',
    )
    expect(rows).toEqual([
      expect.objectContaining({ key: expectedKey, failed_count: 5 }),
    ])
    const everything = JSON.stringify(rows)
    expect(everything).not.toContain(ip1)
    expect(everything).not.toContain(ip2)
    expect(everything).not.toContain('2001:db8')

    // 没有 CF-Connecting-IP 头时固定用 unknown。
    for (let i = 0; i < 5; i++) {
      setClock(() => NOW + 2_000)
      const res = await post('/api/auth/register', {
        inviteCode: 'BADCODE1',
        username: 'noheader',
        password: PASSWORD,
      })
      expect(res.status).toBe(i === 4 ? 429 : 400)
    }
    expect(await attemptRow('unknown')).toMatchObject({
      failed_count: 5,
    })
  })

  it('同时用同一个码注册两个名字，跑 10 遍：每遍正好成一个', async () => {
    const admin = await seedAdmin()
    for (let i = 0; i < 10; i++) {
      const invite = await createInvite(admin.token)
      const nameA = `same_code_a_${i}`
      const nameB = `same_code_b_${i}`
      const [a, b] = await Promise.all([
        post(
          '/api/auth/register',
          { inviteCode: invite.code, username: nameA, password: PASSWORD },
          { 'cf-connecting-ip': `198.51.100.${100 + i * 2}` },
        ),
        post(
          '/api/auth/register',
          { inviteCode: invite.code, username: nameB, password: PASSWORD },
          { 'cf-connecting-ip': `198.51.100.${101 + i * 2}` },
        ),
      ])
      expect([a.status, b.status].sort(), `第 ${i + 1} 遍`).toEqual([
        201, 400,
      ])
      const failed = a.status === 400 ? a : b
      await expect(bodyJson(failed)).resolves.toEqual({
        error: {
          code: 'INVITE_USED',
          message: '这个邀请码用过了，请朋友再发一个',
        },
      })
      const created = await queryAll<{ count: number }>(
        `SELECT count(*) AS count FROM users
          WHERE username IN (?, ?)`,
        [nameA, nameB],
      )
      expect(created[0].count).toBe(1)
      const rows = await queryAll<{ used_by: string | null }>(
        `SELECT used_by FROM invites WHERE id = ?`,
        [invite.id],
      )
      expect(rows[0].used_by).not.toBeNull()
    }
    const users = await queryAll<{ count: number }>(
      `SELECT count(*) AS count FROM users WHERE username LIKE 'same_code_%'`,
    )
    expect(users[0].count).toBe(10)
  })

  it('同时用两个码抢一个名字：成一个，另一个码还能用', async () => {
    const admin = await seedAdmin()
    const invite1 = await createInvite(admin.token)
    const invite2 = await createInvite(admin.token)
    const [a, b] = await Promise.all([
      post(
        '/api/auth/register',
        { inviteCode: invite1.code, username: 'raceuser1', password: PASSWORD },
        { 'cf-connecting-ip': '198.51.100.200' },
      ),
      post(
        '/api/auth/register',
        { inviteCode: invite2.code, username: 'raceuser1', password: PASSWORD },
        { 'cf-connecting-ip': '198.51.100.201' },
      ),
    ])
    expect([a.status, b.status].sort()).toEqual([201, 409])
    const failed = a.status === 409 ? a : b
    await expect(bodyJson(failed)).resolves.toEqual({
      error: {
        code: 'USERNAME_TAKEN',
        message: '这个用户名已经有人用了，换一个',
      },
    })
    const loser = a.status === 409 ? invite1 : invite2
    const loserRows = await queryAll<{
      used_by: string | null
      used_at: string | null
    }>(`SELECT used_by, used_at FROM invites WHERE id = ?`, [loser.id])
    expect(loserRows[0]).toEqual({ used_by: null, used_at: null })

    const retry = await post(
      '/api/auth/register',
      { inviteCode: loser.code, username: 'raceuser2', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.202' },
    )
    expect(retry.status).toBe(201)
  })

  it('码不对时没有算密码哈希（PBKDF2 不调用）', async () => {
    const admin = await seedAdmin()
    await seedUser(newUuidV7(), 'takenname')
    const invite = await createInvite(admin.token)
    const spy = vi.spyOn(crypto.subtle, 'deriveBits')

    const wrong = await post(
      '/api/auth/register',
      { inviteCode: 'BADCODE1', username: 'freshname', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.210' },
    )
    expect(wrong.status).toBe(400)
    expect(spy).not.toHaveBeenCalled()

    const taken = await post(
      '/api/auth/register',
      { inviteCode: invite.code, username: 'takenname', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.211' },
    )
    expect(taken.status).toBe(409)
    expect(spy).not.toHaveBeenCalled()

    const ok = await post(
      '/api/auth/register',
      { inviteCode: invite.code, username: 'goodname', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.212' },
    )
    expect(ok.status).toBe(201)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('作废：删掉没用过的行，作废后不能注册；作废已用的 409 用户还在；不存在 404', async () => {
    const admin = await seedAdmin()
    const invite = await createInvite(admin.token)
    const revoked = await deleteRequest(
      `/api/admin/invites/${invite.id}`,
      authHeader(admin.token),
    )
    expect(revoked.status).toBe(200)
    await expect(bodyJson(revoked)).resolves.toEqual({ ok: true })
    expect(
      await queryAll(`SELECT id FROM invites WHERE id = ?`, [invite.id]),
    ).toHaveLength(0)
    const afterRevoke = await post(
      '/api/auth/register',
      { inviteCode: invite.code, username: 'afterrev', password: PASSWORD },
      { 'cf-connecting-ip': '198.51.100.220' },
    )
    expect(afterRevoke.status).toBe(400)
    await expect(bodyJson(afterRevoke)).resolves.toMatchObject({
      error: { code: 'INVALID_INVITE' },
    })

    const usedInvite = await createInvite(admin.token)
    const reg = await post(
      '/api/auth/register',
      {
        inviteCode: usedInvite.code,
        username: 'keptuser',
        password: PASSWORD,
      },
      { 'cf-connecting-ip': '198.51.100.221' },
    )
    expect(reg.status).toBe(201)
    const revokeUsed = await deleteRequest(
      `/api/admin/invites/${usedInvite.id}`,
      authHeader(admin.token),
    )
    expect(revokeUsed.status).toBe(409)
    expect(
      await queryAll(
        `SELECT id FROM users WHERE username = 'keptuser'`,
      ),
    ).toHaveLength(1)

    const missing = await deleteRequest(
      `/api/admin/invites/${newUuidV7()}`,
      authHeader(admin.token),
    )
    expect(missing.status).toBe(404)
  })

  it('日志和数据库里没有邀请码、恢复码、密码、地址原文', async () => {
    const admin = await seedAdmin()
    const invite = await createInvite(admin.token)
    const invitePlain = invite.code.replace('-', '')
    const newPassword = 'secret friend password 9'
    const rawIp = '203.0.113.77'
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await post(
      '/api/auth/register',
      { inviteCode: 'BADCODE1', username: 'logger1', password: PASSWORD },
      { 'cf-connecting-ip': rawIp },
    )
    const res = await post(
      '/api/auth/register',
      {
        inviteCode: invite.code,
        username: 'logger2',
        password: newPassword,
      },
      { 'cf-connecting-ip': rawIp },
    )
    expect(res.status).toBe(201)
    const body = await bodyJson(res)
    const recoveryCodes = body.recoveryCodes as string[]
    const token = cookieValue(res)
    const reset = await post(
      `/api/admin/users/${
        (await queryAll<{ id: string }>(
          `SELECT id FROM users WHERE username = 'logger2'`,
        ))[0].id
      }/reset-password`,
      {},
      authHeader(admin.token),
    )
    expect(reset.status).toBe(200)
    const resetBody = await bodyJson(reset)
    const resetCode = resetBody.recoveryCode as string

    const secrets = [
      invite.code,
      invitePlain,
      ...recoveryCodes,
      ...recoveryCodes.map((code) => code.replace('-', '')),
      resetCode,
      resetCode.replace('-', ''),
      newPassword,
      PASSWORD,
      rawIp,
      token,
    ]
    for (const spy of [logSpy, errSpy, warnSpy]) {
      for (const call of spy.mock.calls) {
        const text = call.map(String).join(' ')
        for (const secret of secrets) {
          expect(text).not.toContain(secret)
        }
      }
    }
    const allRows = JSON.stringify(
      await queryAll(
        `SELECT u.password_hash, u.password_salt, i.code_hash,
                r.code_hash AS recovery_hash, s.token_hash,
                l.key AS attempt_key, l.failed_count
           FROM users u
           LEFT JOIN invites i ON i.used_by = u.id
           LEFT JOIN recovery_codes r ON r.user_id = u.id
           LEFT JOIN sessions s ON s.user_id = u.id
           LEFT JOIN login_attempts l ON 1 = 1
          WHERE u.username = 'logger2'`,
      ),
    )
    for (const secret of [
      invite.code,
      invitePlain,
      ...recoveryCodes,
      ...recoveryCodes.map((code) => code.replace('-', '')),
      resetCode,
      newPassword,
      rawIp,
    ]) {
      expect(allRows).not.toContain(secret)
    }
  })
})
