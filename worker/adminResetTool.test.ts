/// <reference types="vite/client" />
import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import html from '../tools/重设管理员密码.html?raw'
import app from './index.ts'
import { hashPassword, verifyPassword, PBKDF2_ITERATIONS } from './auth/password.ts'
import { hashRecoveryCode } from './auth/recovery.ts'
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_COOKIE_PROD,
} from './auth/session.ts'
import { resetClock, setClock } from './platform/clock.ts'
import { newUuidV7 } from './platform/id.ts'
import { execSql, prepareDatabase, queryAll } from './platform/test-utils.ts'

const PEPPER = 'x'.repeat(43)
const BASE = 'https://example.com'
const NOW = Date.UTC(2026, 11, 15, 4, 0, 0)
const OLD_PASSWORD = 'old admin password 123'
const NEW_PASSWORD = 'new admin password 456'
const OTHER_PASSWORD = 'other user password 789'

interface ResetRecord {
  username: string
  hash: string
  salt: string
  iterations: number
  sql: string
}

interface AdminResetApi {
  USERNAME_MIN_LENGTH: number
  USERNAME_MAX_LENGTH: number
  PASSWORD_MIN_LENGTH: number
  PASSWORD_MAX_LENGTH: number
  PBKDF2_ITERATIONS: number
  SALT_BYTES: number
  HASH_BYTES: number
  normalizeUsername(raw: string): string
  passwordCodePointLength(password: string): number
  validateUsername(raw: string): { username: string; error: string }
  validatePassword(password: string): string
  hashPasswordForSql(password: string): Promise<{
    hash: string
    salt: string
    iterations: number
  }>
  quoteSqlString(value: string): string
  createReset(username: string, password: string): Promise<ResetRecord>
  generateResetSql(username: string, password: string): Promise<string>
}

function testEnv(overrides: Record<string, unknown> = {}): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    SESSION_PEPPER: PEPPER,
    SETUP_TOKEN: 'setup-token-12345',
    ...overrides,
  } as Env
}

function extractScript(): string {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  expect(scripts).toHaveLength(1)
  return scripts[0]?.[1] ?? ''
}

function loadPageApi(): AdminResetApi {
  const script = extractScript()
  const factory = new Function(
    `${script}\nreturn globalThis.AdminResetPage`,
  ) as () => AdminResetApi
  const api = factory()
  expect(api).toBeDefined()
  return api
}

function splitStatements(sql: string): string[] {
  return sql
    .split(';')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0)
}

async function runSqlAndReadResult(sql: string): Promise<string> {
  const statements = splitStatements(sql)
  expect(statements).toHaveLength(4)
  expect(statements[3]?.toUpperCase().startsWith('SELECT')).toBe(true)
  for (const statement of statements.slice(0, 3)) {
    await execSql(statement)
  }
  const rows = await queryAll<{ result: string }>(statements[3] ?? '')
  expect(rows).toHaveLength(1)
  return rows[0]?.result ?? ''
}

async function post(
  path: string,
  body: unknown,
): Promise<Response> {
  return app.request(
    `${BASE}${path}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE,
      },
      body: JSON.stringify(body),
    },
    testEnv(),
  )
}

async function getMe(token: string): Promise<Response> {
  return app.request(
    `${BASE}/api/auth/me`,
    {
      method: 'GET',
      headers: { cookie: `${SESSION_COOKIE_PROD}=${token}` },
    },
    testEnv(),
  )
}

async function login(
  username: string,
  password: string,
): Promise<Response> {
  return post('/api/auth/login', { username, password })
}

async function seedUser(
  id: string,
  username: string,
  options: {
    password?: string
    role?: 'admin' | 'user'
    codes?: string[]
  } = {},
): Promise<void> {
  const hash = await hashPassword(options.password ?? OLD_PASSWORD)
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
      '2026-12-01T00:00:00.000Z',
      '2026-12-01T00:00:00.000Z',
    ],
  )
  const codes = options.codes ?? ['AAAA-BBBB', 'CCCC-DDDD']
  for (const code of codes) {
    await execSql(
      `INSERT INTO recovery_codes (id, user_id, code_hash) VALUES (?, ?, ?)`,
      [newUuidV7(), id, await hashRecoveryCode(PEPPER, id, code)],
    )
  }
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
      '2026-12-15T00:00:00.000Z',
    ],
  )
  return token
}

interface AccountSnapshot {
  user: unknown[]
  sessions: unknown[]
  codes: unknown[]
}

async function snapshotUser(userId: string): Promise<AccountSnapshot> {
  const user = await queryAll(
    `SELECT id, username, nickname, password_hash, password_salt,
            password_iterations, role, created_at, updated_at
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
  return { user, sessions, codes }
}

async function fullSnapshot(): Promise<{
  users: unknown[]
  sessions: unknown[]
  codes: unknown[]
}> {
  const users = await queryAll(
    `SELECT id, username, nickname, password_hash, password_salt,
            password_iterations, role, created_at, updated_at
     FROM users ORDER BY id`,
  )
  const sessions = await queryAll(
    `SELECT id, user_id, token_hash, expires_at, created_at, last_seen_at,
            user_agent
     FROM sessions ORDER BY id`,
  )
  const codes = await queryAll(
    `SELECT id, user_id, code_hash, used_at FROM recovery_codes ORDER BY id`,
  )
  return { users, sessions, codes }
}

beforeEach(async () => {
  await prepareDatabase()
  setClock(() => NOW)
})

afterEach(() => {
  resetClock()
})

describe('tools/重设管理员密码.html', () => {
  it('网页脚本生成的 SQL 在真的 D1 上执行：新密码能登录，旧密码不行，旧会话失效，旧恢复码不能用，别的用户一点没变', async () => {
    const api = loadPageApi()
    const adminCodes = ['AAAA-BBBB', 'CCCC-DDDD', 'EEEE-FFFF']
    await seedUser('u-admin', 'alice', {
      password: OLD_PASSWORD,
      role: 'admin',
      codes: adminCodes,
    })
    const oldSession = await createSession('u-admin')
    expect((await getMe(oldSession)).status).toBe(200)

    await seedUser('u-other', 'bob', {
      password: OTHER_PASSWORD,
      role: 'user',
      codes: ['GGGG-HHHH', 'JJJJ-KKKK'],
    })
    await createSession('u-other')
    await seedUser('u-admin-2', 'root', {
      password: OTHER_PASSWORD,
      role: 'admin',
      codes: ['MMMM-NNNN'],
    })
    await createSession('u-admin-2')

    const beforeBob = await snapshotUser('u-other')
    const beforeRoot = await snapshotUser('u-admin-2')

    const reset = await api.createReset('alice', NEW_PASSWORD)
    expect(reset.username).toBe('alice')
    expect(reset.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(reset.salt).toMatch(/^[0-9a-f]{32}$/)
    expect(reset.iterations).toBe(PBKDF2_ITERATIONS)
    expect(reset.sql).not.toContain(NEW_PASSWORD)

    const message = await runSqlAndReadResult(reset.sql)
    expect(message).toBe('改好了，请用新密码登录')

    // 旧会话失效
    expect((await getMe(oldSession)).status).toBe(401)
    const sessions = await queryAll(
      'SELECT id FROM sessions WHERE user_id = ?',
      ['u-admin'],
    )
    expect(sessions).toHaveLength(0)

    // 新密码能通过现有的登录接口，旧密码不行
    expect((await login('alice', OLD_PASSWORD)).status).toBe(401)
    expect((await login('alice', NEW_PASSWORD)).status).toBe(200)

    // 旧恢复码不能用
    for (const code of adminCodes) {
      const res = await post('/api/auth/recover', {
        username: 'alice',
        recoveryCode: code,
        newPassword: 'another new password 000',
      })
      expect(res.status).toBe(401)
    }
    const unusedCodes = await queryAll(
      'SELECT id FROM recovery_codes WHERE user_id = ? AND used_at IS NULL',
      ['u-admin'],
    )
    expect(unusedCodes).toHaveLength(0)

    // 别的用户（普通用户和另一个管理员）一点没变
    await expect(snapshotUser('u-other')).resolves.toEqual(beforeBob)
    await expect(snapshotUser('u-admin-2')).resolves.toEqual(beforeRoot)
  })

  it('用户名不存在、用户名是普通用户：什么都没改，最后一句说没找到', async () => {
    const api = loadPageApi()
    await seedUser('u-admin', 'alice', {
      password: OLD_PASSWORD,
      role: 'admin',
      codes: ['AAAA-BBBB'],
    })
    await seedUser('u-bob', 'bob', {
      password: OTHER_PASSWORD,
      role: 'user',
      codes: ['CCCC-DDDD'],
    })
    await createSession('u-admin')
    await createSession('u-bob')

    const before = await fullSnapshot()

    const missingSql = await api.generateResetSql('nobody', NEW_PASSWORD)
    expect(await runSqlAndReadResult(missingSql)).toBe(
      '没找到这个管理员，什么都没改',
    )
    await expect(fullSnapshot()).resolves.toEqual(before)

    const normalUserSql = await api.generateResetSql('bob', NEW_PASSWORD)
    expect(await runSqlAndReadResult(normalUserSql)).toBe(
      '没找到这个管理员，什么都没改',
    )
    await expect(fullSnapshot()).resolves.toEqual(before)

    // 普通用户的旧密码照常能登录
    expect((await login('bob', OTHER_PASSWORD)).status).toBe(200)
  })

  it('用户名大小写、中文/表情/单引号/全角密码、NFC 都正确，单引号拼不坏 SQL', async () => {
    const api = loadPageApi()
    await seedUser('u-admin', 'alice', {
      password: OLD_PASSWORD,
      role: 'admin',
      codes: ['AAAA-BBBB'],
    })

    const trickyPassword = "中文密码😀'全角ＡＢＣ１２３——"
    expect(api.passwordCodePointLength(trickyPassword)).toBeGreaterThanOrEqual(
      10,
    )
    const reset = await api.createReset('  ALICE  ', trickyPassword)
    expect(reset.username).toBe('alice')
    expect(reset.sql).toContain("username = 'alice' AND role = 'admin'")
    expect(reset.sql).not.toContain(trickyPassword)
    expect(await runSqlAndReadResult(reset.sql)).toBe(
      '改好了，请用新密码登录',
    )
    expect((await login('alice', trickyPassword)).status).toBe(200)
    expect((await login('alice', OLD_PASSWORD)).status).toBe(401)

    // 单引号：密码不进 SQL，拼接函数也会转义
    expect(api.quoteSqlString("a'b")).toBe("'a''b'")
    const badUsername = api.validateUsername("a'b")
    expect(badUsername.error).toBe('用户名只能包含小写字母、数字和下划线')

    // NFC：拆开的 e + 组合音标与合成的 é 视为同一个密码
    const decomposed = 'abcdefghij' + 'e\u0301'
    const composed = 'abcdefghijé'
    const nfcReset = await api.createReset('alice', decomposed)
    expect(await runSqlAndReadResult(nfcReset.sql)).toBe(
      '改好了，请用新密码登录',
    )
    expect((await login('alice', composed)).status).toBe(200)
  })

  it('同一段 SQL 贴两次，结果一样', async () => {
    const api = loadPageApi()
    await seedUser('u-admin', 'alice', {
      password: OLD_PASSWORD,
      role: 'admin',
      codes: ['AAAA-BBBB', 'CCCC-DDDD'],
    })
    await createSession('u-admin')

    const sql = await api.generateResetSql('alice', NEW_PASSWORD)
    const firstMessage = await runSqlAndReadResult(sql)
    const afterFirst = await snapshotUser('u-admin')
    expect(firstMessage).toBe('改好了，请用新密码登录')
    expect(afterFirst.user).toHaveLength(1)
    expect(afterFirst.sessions).toHaveLength(0)
    expect(afterFirst.codes).toHaveLength(0)

    const secondMessage = await runSqlAndReadResult(sql)
    const afterSecond = await snapshotUser('u-admin')
    expect(secondMessage).toBe(firstMessage)
    expect(afterSecond).toEqual(afterFirst)

    expect((await login('alice', NEW_PASSWORD)).status).toBe(200)
    expect((await login('alice', OLD_PASSWORD)).status).toBe(401)
  })

  it('网页是单文件、离线、无外链无请求无本地存储，带严格 CSP，步骤文字齐全', () => {
    const csp = html.match(
      /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i,
    )?.[1]
    expect(csp).toBeDefined()
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("script-src 'unsafe-inline'")
    expect(csp).toContain("style-src 'unsafe-inline'")
    expect(csp).toContain("connect-src 'none'")
    expect(csp).not.toContain('http')

    expect(html).not.toMatch(/https?:\/\//i)
    expect(html).not.toMatch(/\bfetch\b/i)
    expect(html).not.toMatch(/XMLHttpRequest/i)
    expect(html).not.toMatch(/WebSocket/i)
    expect(html).not.toMatch(/localStorage/i)
    expect(html).not.toMatch(/sessionStorage/i)
    expect(html).not.toMatch(/indexedDB/i)
    expect(html).not.toMatch(/document\.cookie/i)
    expect(html).not.toMatch(/<script[^>]*\bsrc=/i)
    expect(html).not.toMatch(/<link\b/i)
    expect(html).not.toMatch(/@import/i)
    expect(html).not.toMatch(/url\s*\(/i)
    expect(extractScript()).not.toMatch(/console\.log/i)

    const requiredTexts = [
      '生成',
      '复制',
      '打开 Cloudflare 的 D1 数据库',
      '控制台',
      '把 SQL 贴进去执行',
      '我的 → 账号与安全',
      '重新生成 8 个恢复码',
      '刚才输错太多次的话，等 3 分钟再登录',
      '这段字里没有密码原文，但也别发给别人',
      '改好了，请用新密码登录',
      '没找到这个管理员，什么都没改',
    ]
    for (const text of requiredTexts) {
      expect(html).toContain(text)
    }

    const api = loadPageApi()
    // 生成后清空两个密码框由页面事件处理；这里检查输入框和按钮都存在
    expect(html).toContain('id="username"')
    expect(html).toContain('id="new-password"')
    expect(html).toContain('id="repeat-password"')
    expect(api.validateUsername('Alice').username).toBe('alice')
    expect(api.validatePassword('short')).toBe('密码至少 10 个字符')
  })

  it('网页里的 PBKDF2 次数、盐长度、结果长度与 password.ts 一致', async () => {
    const api = loadPageApi()
    expect(api.PBKDF2_ITERATIONS).toBe(PBKDF2_ITERATIONS)
    expect(api.SALT_BYTES).toBe(16)
    expect(api.HASH_BYTES).toBe(32)

    const password = 'consistent password 123'
    const record = await api.hashPasswordForSql(password)
    expect(record.iterations).toBe(PBKDF2_ITERATIONS)
    expect(record.salt).toMatch(/^[0-9a-f]{32}$/)
    expect(record.hash).toMatch(/^[0-9a-f]{64}$/)
    await expect(
      verifyPassword(password, record.hash, record.salt, record.iterations),
    ).resolves.toBe(true)
  })
})
