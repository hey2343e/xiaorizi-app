// 账号与权限的业务逻辑：setup、login、logout、会话校验。
// 只依赖 platform/ 的适配层与 shared/schemas，不直接接触 D1。
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import {
  normalizeUsername,
  passwordCodePointLength,
  passwordSchema,
  usernameSchema,
  PASSWORD_MAX_LENGTH,
} from '../../shared/schemas/index.ts'
import { sha256Bytes, timingSafeEqualBytes } from '../auth/crypto.ts'
import {
  burnPbkdf2,
  hashPassword,
  verifyPassword,
} from '../auth/password.ts'
import {
  formatRecoveryCode,
  generateRecoveryCodes,
  hashRecoveryCode,
} from '../auth/recovery.ts'
import { hashInviteCode, normalizeInviteCode } from '../auth/invites.ts'
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_MAX_AGE_SECONDS,
} from '../auth/session.ts'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { nowIso, nowMs } from '../platform/clock.ts'
import { batchRaw, type Database } from '../platform/db.ts'
import type { RawBatchStatement } from '../platform/db.ts'
import { newUuidV7 } from '../platform/id.ts'
import { invites, recoveryCodes, sessions, users } from '../platform/schema.ts'
import {
  ATTEMPT_RETENTION_MS,
  attemptKey,
  incrementAttempt,
  revertAttemptIncrement,
  retryAfterSecondsUntil,
} from './loginAttempts.ts'

const USER_AGENT_MAX_LENGTH = 200

function truncateUserAgent(userAgent: string | null): string | null {
  if (userAgent === null) return null
  return userAgent.slice(0, USER_AGENT_MAX_LENGTH)
}

export interface AuthUser {
  id: string
  username: string
  nickname: string
  role: 'admin' | 'user'
}

export interface SessionRecord {
  id: string
  lastSeenAt: string
}

const INVALID_CREDENTIALS = '用户名或密码不对，再试一次'
const INVALID_RECOVERY = '用户名或恢复码不对，再试一次'
const WRONG_PASSWORD = '当前密码不对'
const SAME_PASSWORD = '新密码和现在的一样'
const LOCKED_MESSAGE = '输错太多次了，请稍后再试'
const INVITE_INVALID_MESSAGE = '邀请码不对，看看有没有漏字'
const INVITE_EXPIRED_MESSAGE = '这个邀请码过期了，请朋友再发一个'
const INVITE_USED_MESSAGE = '这个邀请码用过了，请朋友再发一个'
const REGISTER_USERNAME_TAKEN_MESSAGE = '这个用户名已经有人用了，换一个'

/** 用户名不存在时也用它算一次恢复码 HMAC 并查一次，操作数与真实用户一致。 */
const FAKE_RECOVERY_USER_ID = '00000000-0000-0000-0000-000000000000'

function invalidCredentials(): ApiError {
  return new ApiError(401, ERROR_CODES.INVALID_CREDENTIALS, INVALID_CREDENTIALS)
}

function invalidRecovery(): ApiError {
  return new ApiError(401, ERROR_CODES.INVALID_RECOVERY, INVALID_RECOVERY)
}

function wrongPassword(): ApiError {
  return new ApiError(401, ERROR_CODES.WRONG_PASSWORD, WRONG_PASSWORD)
}

function lockedError(retryAfterSeconds: number): ApiError {
  return new ApiError(429, ERROR_CODES.LOCKED, LOCKED_MESSAGE, {
    retryAfterSeconds,
  })
}

function inviteInvalid(): ApiError {
  return new ApiError(400, ERROR_CODES.INVALID_INVITE, INVITE_INVALID_MESSAGE)
}

function inviteExpired(): ApiError {
  return new ApiError(400, ERROR_CODES.INVITE_EXPIRED, INVITE_EXPIRED_MESSAGE)
}

function inviteUsed(): ApiError {
  return new ApiError(400, ERROR_CODES.INVITE_USED, INVITE_USED_MESSAGE)
}

function registerUsernameTaken(): ApiError {
  return new ApiError(
    409,
    ERROR_CODES.USERNAME_TAKEN,
    REGISTER_USERNAME_TAKEN_MESSAGE,
  )
}

function validateNewPassword(password: string): void {
  const result = passwordSchema.safeParse(password)
  if (!result.success) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_PASSWORD,
      result.error.issues[0]?.message ?? '密码不符合要求',
    )
  }
}

function isPasswordTooLong(password: string): boolean {
  return passwordCodePointLength(password) > PASSWORD_MAX_LENGTH
}

/** 是否还没有管理员（用于 /api/setup/status）。 */
export async function hasAdmin(db: Database): Promise<boolean> {
  const row = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'admin'))
    .limit(1)
    .get()
  return row !== undefined
}

/** 口令比较：两边先 SHA-256 再固定时间比较。 */
export async function verifySetupToken(
  provided: string,
  expected: string,
): Promise<boolean> {
  const a = await sha256Bytes(provided)
  const b = await sha256Bytes(expected)
  return timingSafeEqualBytes(a, b)
}

export interface SetupResult {
  user: AuthUser
  recoveryCodes: string[]
  sessionToken: string
}

/**
 * 创建第一个管理员：用户、8 个恢复码、会话在同一个 D1 batch 里，
 * 用户用「不存在管理员才插入」的条件语句，并发时只能成功一个。
 */
export async function createAdmin(
  db: Database,
  pepper: string,
  input: { username: string; password: string },
  userAgent: string | null,
): Promise<SetupResult> {
  const userId = newUuidV7()
  const passwordHash = await hashPassword(input.password)
  const storedUserAgent = truncateUserAgent(userAgent)
  const timestamp = nowIso()
  const codes = generateRecoveryCodes()
  const sessionToken = generateSessionToken()
  const sessionTokenHash = await hashSessionToken(pepper, sessionToken)
  const sessionId = newUuidV7()
  const expiresAt = new Date(
    nowMs() + SESSION_MAX_AGE_SECONDS * 1000,
  ).toISOString()

  const recoveryRows = await Promise.all(
    codes.map(async (code) => ({
      id: newUuidV7(),
      userId,
      codeHash: await hashRecoveryCode(pepper, userId, code),
    })),
  )

  // 条件插入：只有在还没有管理员时才插入用户；恢复码与会话也只在用户确实
  // 插入后才写（WHERE EXISTS），这样并发时另一个请求会得到 0 行而不是半截数据。
  const statements: RawBatchStatement[] = [
    {
      sql: `INSERT INTO users (
          id, username, nickname, password_hash, password_salt,
          password_iterations, role, created_at, updated_at
        )
        SELECT ?, ?, '', ?, ?, ?, 'admin', ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
          AND NOT EXISTS (SELECT 1 FROM users WHERE username = ?)
        RETURNING id`,
      params: [
        userId,
        input.username,
        passwordHash.hash,
        passwordHash.salt,
        passwordHash.iterations,
        timestamp,
        timestamp,
        input.username,
      ],
    },
    ...recoveryRows.map((row) => ({
      sql: `INSERT INTO recovery_codes (id, user_id, code_hash)
        SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)`,
      params: [row.id, row.userId, row.codeHash, row.userId],
    })),
    {
      sql: `INSERT INTO sessions (
          id, user_id, token_hash, expires_at, created_at, last_seen_at, user_agent
        )
        SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)`,
      params: [
        sessionId,
        userId,
        sessionTokenHash,
        expiresAt,
        timestamp,
        timestamp,
        storedUserAgent,
        userId,
      ],
    },
  ]

  const results = await batchRaw(db, statements)
  const userRows = results[0].results as Array<{ id: string }>
  if (userRows.length === 0) {
    if (!(await hasAdmin(db))) {
      const taken = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, input.username))
        .limit(1)
        .get()
      if (taken) {
        throw new ApiError(
          409,
          ERROR_CODES.USERNAME_TAKEN,
          '这个用户名已经有人用了',
        )
      }
    }
    throw new ApiError(
      409,
      ERROR_CODES.SETUP_CLOSED,
      '已经有管理员了，设置已关闭',
    )
  }

  return {
    user: { id: userId, username: input.username, nickname: '', role: 'admin' },
    recoveryCodes: codes.map(formatRecoveryCode),
    sessionToken,
  }
}

function parseIpv6Groups(raw: string): string[] | null {
  let text = raw.trim().toLowerCase()
  if (text.startsWith('[') && text.endsWith(']')) {
    text = text.slice(1, -1)
  }
  const zone = text.indexOf('%')
  if (zone >= 0) text = text.slice(0, zone)
  // 末尾可能是点分 IPv4（如 ::ffff:192.0.2.1），先换成两个 16 位分组。
  const lastColon = text.lastIndexOf(':')
  if (lastColon >= 0) {
    const last = text.slice(lastColon + 1)
    if (last.includes('.')) {
      const parts = last.split('.').map((part) => Number(part))
      if (
        parts.length !== 4 ||
        parts.some(
          (part) =>
            !Number.isInteger(part) || part < 0 || part > 255,
        )
      ) {
        return null
      }
      const hi = ((parts[0] << 8) | parts[1]).toString(16)
      const lo = ((parts[2] << 8) | parts[3]).toString(16)
      text = `${text.slice(0, lastColon + 1)}${hi}:${lo}`
    }
  }
  if (!text.includes(':')) return null
  const halves = text.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const validGroup = (group: string): boolean =>
    /^[0-9a-f]{1,4}$/.test(group)
  if (!head.every(validGroup) || !tail.every(validGroup)) return null
  let groups: string[]
  if (halves.length === 2) {
    const fill = 8 - head.length - tail.length
    if (fill < 1) return null
    groups = [...head, ...Array<string>(fill).fill('0'), ...tail]
  } else {
    if (head.length !== 8) return null
    groups = head
  }
  return groups.map((group) => parseInt(group, 16).toString(16))
}

/**
 * 计数用的网络地址标识：取 CF-Connecting-IP，IPv6 只取前 64 位（前 4 组），
 * 没有这个头（或为空）时固定用 unknown。返回的内容只用来算 HMAC，不存原文。
 */
export function clientAddressIdentifier(
  header: string | null | undefined,
): string {
  const raw = (header ?? '').split(',')[0]?.trim() ?? ''
  if (raw === '') return 'unknown'
  if (raw.includes(':')) {
    const groups = parseIpv6Groups(raw)
    if (groups) return groups.slice(0, 4).join(':')
  }
  return raw
}

/**
 * 邀请码注册。顺序：先查用户名/密码格式 → 按网络地址计数（scope register）
 * → 核对邀请码 → 用户名是否被占 → 才算密码哈希 → 一个 batch 条件写入。
 * 用户名被占时撤销本次计数，邀请码不算用掉。
 */
export async function register(
  db: Database,
  pepper: string,
  input: {
    inviteCode: string
    username: string
    password: string
  },
  clientAddressHeader: string | null | undefined,
  oldTokenHash: string | null,
  userAgent: string | null,
): Promise<SetupResult> {
  const username = normalizeUsername(input.username)
  const usernameResult = usernameSchema.safeParse(username)
  if (!usernameResult.success) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_USERNAME,
      usernameResult.error.issues[0]?.message ?? '用户名不符合要求',
    )
  }
  const passwordResult = passwordSchema.safeParse(input.password)
  if (!passwordResult.success) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_PASSWORD,
      passwordResult.error.issues[0]?.message ?? '密码不符合要求',
    )
  }

  const timestampMs = nowMs()
  const timestamp = new Date(timestampMs).toISOString()
  const addressId = clientAddressIdentifier(clientAddressHeader)
  const key = await attemptKey(pepper, 'register', addressId)
  const attempt = await incrementAttempt(db, key, timestampMs)
  if (!attempt.allowed) {
    throw lockedError(attempt.retryAfterSeconds)
  }

  const inviteCode = normalizeInviteCode(input.inviteCode)
  const codeHash = await hashInviteCode(pepper, inviteCode)
  const invite = await db
    .select({
      id: invites.id,
      expiresAt: invites.expiresAt,
      usedAt: invites.usedAt,
    })
    .from(invites)
    .where(eq(invites.codeHash, codeHash))
    .get()

  const inviteFailure = (
    error: ApiError,
    lockedUntil: string | null,
  ): ApiError => {
    if (lockedUntil !== null) {
      return lockedError(retryAfterSecondsUntil(lockedUntil, timestampMs))
    }
    return error
  }

  if (!invite) {
    throw inviteFailure(inviteInvalid(), attempt.lockedUntil)
  }
  if (invite.usedAt !== null) {
    throw inviteFailure(inviteUsed(), attempt.lockedUntil)
  }
  if (Date.parse(invite.expiresAt) <= timestampMs) {
    throw inviteFailure(inviteExpired(), attempt.lockedUntil)
  }

  const taken = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, username))
    .limit(1)
    .get()
  if (taken) {
    await revertAttemptIncrement(db, key, timestampMs)
    throw registerUsernameTaken()
  }

  const userId = newUuidV7()
  const passwordHash = await hashPassword(input.password)
  const storedUserAgent = truncateUserAgent(userAgent)
  const codes = generateRecoveryCodes()
  const sessionToken = generateSessionToken()
  const sessionTokenHash = await hashSessionToken(pepper, sessionToken)
  const sessionId = newUuidV7()
  const expiresAt = new Date(
    timestampMs + SESSION_MAX_AGE_SECONDS * 1000,
  ).toISOString()
  const recoveryRows = await Promise.all(
    codes.map(async (code) => ({
      id: newUuidV7(),
      userId,
      codeHash: await hashRecoveryCode(pepper, userId, code),
    })),
  )

  const userInserted = `EXISTS (SELECT 1 FROM users WHERE id = ?)`
  const statements: RawBatchStatement[] = [
    {
      sql: `INSERT INTO users (
          id, username, nickname, password_hash, password_salt,
          password_iterations, role, created_at, updated_at
        )
        SELECT ?, ?, '', ?, ?, ?, 'user', ?, ?
        WHERE EXISTS (
            SELECT 1 FROM invites
            WHERE id = ? AND used_at IS NULL AND expires_at > ?
          )
          AND NOT EXISTS (SELECT 1 FROM users WHERE username = ?)
        RETURNING id`,
      params: [
        userId,
        username,
        passwordHash.hash,
        passwordHash.salt,
        passwordHash.iterations,
        timestamp,
        timestamp,
        invite.id,
        timestamp,
        username,
      ],
    },
    {
      sql: `UPDATE invites
        SET used_by = ?, used_at = ?
        WHERE id = ? AND used_at IS NULL AND ${userInserted}`,
      params: [userId, timestamp, invite.id, userId],
    },
    ...recoveryRows.map((row) => ({
      sql: `INSERT INTO recovery_codes (id, user_id, code_hash)
        SELECT ?, ?, ? WHERE ${userInserted}`,
      params: [row.id, row.userId, row.codeHash, userId],
    })),
    {
      sql: `INSERT INTO sessions (
          id, user_id, token_hash, expires_at, created_at, last_seen_at,
          user_agent
        )
        SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${userInserted}`,
      params: [
        sessionId,
        userId,
        sessionTokenHash,
        expiresAt,
        timestamp,
        timestamp,
        storedUserAgent,
        userId,
      ],
    },
    {
      sql: `DELETE FROM login_attempts WHERE key = ? AND ${userInserted}`,
      params: [key, userId],
    },
  ]
  if (oldTokenHash) {
    statements.push({
      sql: `DELETE FROM sessions WHERE token_hash = ? AND ${userInserted}`,
      params: [oldTokenHash, userId],
    })
  }

  const results = await batchRaw(db, statements)
  const userRows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (userRows.length === 0) {
    const inviteAfter = await db
      .select({
        usedAt: invites.usedAt,
        expiresAt: invites.expiresAt,
      })
      .from(invites)
      .where(eq(invites.id, invite.id))
      .get()
    if (!inviteAfter) {
      throw inviteFailure(inviteInvalid(), attempt.lockedUntil)
    }
    if (inviteAfter.usedAt !== null) {
      throw inviteFailure(inviteUsed(), attempt.lockedUntil)
    }
    if (Date.parse(inviteAfter.expiresAt) <= timestampMs) {
      throw inviteFailure(inviteExpired(), attempt.lockedUntil)
    }
    const takenAfter = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, username))
      .limit(1)
      .get()
    if (takenAfter) {
      await revertAttemptIncrement(db, key, timestampMs)
      throw registerUsernameTaken()
    }
    // 条件失败但原因已变化（极少见），按邀请码不对处理，不泄露别的信息。
    throw inviteFailure(inviteInvalid(), attempt.lockedUntil)
  }

  return {
    user: { id: userId, username, nickname: '', role: 'user' },
    recoveryCodes: codes.map(formatRecoveryCode),
    sessionToken,
  }
}

export interface LoginResult {
  user: AuthUser
  sessionToken: string
}

/**
 * 登录。先用一条原子语句把计数加 1（并可能写入锁定），再核对密码。
 * oldTokenHash 是请求里带来的旧会话哈希（若有），登录成功后一并删除。
 */
export async function login(
  db: Database,
  pepper: string,
  input: { username: string; password: string },
  oldTokenHash: string | null,
  userAgent: string | null,
): Promise<LoginResult> {
  const username = normalizeUsername(input.username)
  const timestampMs = nowMs()
  const timestamp = new Date(timestampMs).toISOString()
  const storedUserAgent = truncateUserAgent(userAgent)

  // 格式不对或不存在：都做一次同迭代次数的假 PBKDF2，响应一致。
  if (!usernameSchema.safeParse(username).success) {
    await burnPbkdf2()
    throw invalidCredentials()
  }

  // 密码超过 128 个字符直接按「用户名或密码不对」处理。
  if (passwordCodePointLength(input.password) > PASSWORD_MAX_LENGTH) {
    throw invalidCredentials()
  }

  // 用户名存不存在都先写计数表；一条原子语句完成加 1 和锁定。
  const key = await attemptKey(pepper, 'login', username)
  const attempt = await incrementAttempt(db, key, timestampMs)
  if (!attempt.allowed) {
    throw lockedError(attempt.retryAfterSeconds)
  }

  const user = await db
    .select({
      id: users.id,
      username: users.username,
      nickname: users.nickname,
      role: users.role,
      passwordHash: users.passwordHash,
      passwordSalt: users.passwordSalt,
      passwordIterations: users.passwordIterations,
    })
    .from(users)
    .where(eq(users.username, username))
    .get()

  let ok = false
  if (user) {
    ok = await verifyPassword(
      input.password,
      user.passwordHash,
      user.passwordSalt,
      user.passwordIterations,
    )
  } else {
    await burnPbkdf2()
  }

  if (ok && user) {
    const sessionToken = generateSessionToken()
    const tokenHash = await hashSessionToken(pepper, sessionToken)
    const sessionId = newUuidV7()
    const expiresAt = new Date(
      timestampMs + SESSION_MAX_AGE_SECONDS * 1000,
    ).toISOString()
    const attemptCutoff = new Date(
      timestampMs - ATTEMPT_RETENTION_MS,
    ).toISOString()

    // 插入会话前再次确认密码哈希和盐仍是刚才核对的那份：
    // 如果核对之后密码被改过（或恢复码重设），这次登录不能重新建会话。
    const sessionInserted = `EXISTS (SELECT 1 FROM sessions
      WHERE id = ? AND token_hash = ?)`
    const sessionGuardParams = [sessionId, tokenHash]
    const statements: RawBatchStatement[] = [
      {
        sql: `INSERT INTO sessions (
            id, user_id, token_hash, expires_at, created_at, last_seen_at,
            user_agent
          )
          SELECT ?, ?, ?, ?, ?, ?, ?
          WHERE EXISTS (SELECT 1 FROM users
            WHERE id = ? AND password_hash = ? AND password_salt = ?
              AND password_iterations = ?)
          RETURNING id`,
        params: [
          sessionId,
          user.id,
          tokenHash,
          expiresAt,
          timestamp,
          timestamp,
          storedUserAgent,
          user.id,
          user.passwordHash,
          user.passwordSalt,
          user.passwordIterations,
        ],
      },
      {
        sql: `DELETE FROM login_attempts
          WHERE key = ? AND ${sessionInserted}`,
        params: [key, ...sessionGuardParams],
      },
      {
        sql: `DELETE FROM login_attempts
          WHERE updated_at < ?
            AND (locked_until IS NULL OR locked_until <= ?)
            AND ${sessionInserted}`,
        params: [attemptCutoff, timestamp, ...sessionGuardParams],
      },
      {
        sql: `DELETE FROM sessions
          WHERE user_id = ? AND expires_at <= ? AND ${sessionInserted}`,
        params: [user.id, timestamp, ...sessionGuardParams],
      },
    ]
    if (oldTokenHash) {
      statements.push(
        {
          sql: `DELETE FROM sessions
            WHERE token_hash = ? AND ${sessionInserted}`,
          params: [oldTokenHash, ...sessionGuardParams],
        },
      )
    }
    const results = await batchRaw(db, statements)
    const insertedRows = (results[0]?.results ?? []) as Array<{ id: string }>
    if (insertedRows.length === 0) {
      throw invalidCredentials()
    }

    return {
      user: {
        id: user.id,
        username: user.username,
        nickname: user.nickname,
        role: user.role as 'admin' | 'user',
      },
      sessionToken,
    }
  }

  if (attempt.lockedUntil !== null) {
    throw lockedError(
      retryAfterSecondsUntil(attempt.lockedUntil, timestampMs),
    )
  }
  throw invalidCredentials()
}

/** 按令牌哈希查有效会话，返回用户与会话；过期或不存在返回 null。 */
export async function getSessionUser(
  db: Database,
  tokenHash: string,
  now: string,
): Promise<{ user: AuthUser; session: SessionRecord } | null> {
  const row = await db
    .select({
      userId: sessions.userId,
      sessionId: sessions.id,
      lastSeenAt: sessions.lastSeenAt,
      username: users.username,
      nickname: users.nickname,
      role: users.role,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .get()

  if (!row) return null
  return {
    user: {
      id: row.userId,
      username: row.username,
      nickname: row.nickname,
      role: row.role as 'admin' | 'user',
    },
    session: { id: row.sessionId, lastSeenAt: row.lastSeenAt },
  }
}

/** last_seen_at 最多一小时更新一次。 */
export async function touchSessionLastSeen(
  db: Database,
  sessionId: string,
  lastSeenAt: string,
): Promise<void> {
  const lastSeenMs = Date.parse(lastSeenAt)
  const now = nowMs()
  if (
    Number.isFinite(lastSeenMs) &&
    now - lastSeenMs < 60 * 60 * 1000
  ) {
    return
  }
  await db
    .update(sessions)
    .set({ lastSeenAt: nowIso() })
    .where(eq(sessions.id, sessionId))
}

export async function deleteSession(
  db: Database,
  tokenHash: string,
): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash))
}

export interface RecoverResult {
  remaining: number
}

interface UserPasswordRecord {
  id: string
  username: string
  passwordHash: string
  passwordSalt: string
  passwordIterations: number
}

async function loadUserForPasswordCheck(
  db: Database,
  userId: string,
): Promise<UserPasswordRecord | undefined> {
  return db
    .select({
      id: users.id,
      username: users.username,
      passwordHash: users.passwordHash,
      passwordSalt: users.passwordSalt,
      passwordIterations: users.passwordIterations,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get()
}

/**
 * 用恢复码重设密码。计数与登录共用同一个 login key；先计数再核对。
 * 恢复码正确后才计算新密码 PBKDF2；随后在一个 batch 里按顺序：
 * ① 条件更新密码（恢复码未用过）② 条件删除全部会话 ③ 条件标记恢复码已用
 * ④ 条件清计数（仅在 ① 确实成功时）⑤ 统计剩余未用码。
 */
export async function recoverAccount(
  db: Database,
  pepper: string,
  input: {
    username: string
    recoveryCode: string
    newPassword: string
  },
): Promise<RecoverResult> {
  validateNewPassword(input.newPassword)

  const username = normalizeUsername(input.username)
  if (!usernameSchema.safeParse(username).success) {
    // 用户名格式不对不写计数表，但返回与其它恢复码失败完全相同的 401。
    throw invalidRecovery()
  }

  const timestampMs = nowMs()
  const timestamp = new Date(timestampMs).toISOString()
  const key = await attemptKey(pepper, 'login', username)
  const attempt = await incrementAttempt(db, key, timestampMs)
  if (!attempt.allowed) {
    throw lockedError(attempt.retryAfterSeconds)
  }

  const user = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, username))
    .get()
  const userId = user?.id ?? FAKE_RECOVERY_USER_ID
  const codeHash = await hashRecoveryCode(pepper, userId, input.recoveryCode)
  const codeRow = await db
    .select({ id: recoveryCodes.id })
    .from(recoveryCodes)
    .where(
      and(
        eq(recoveryCodes.userId, userId),
        eq(recoveryCodes.codeHash, codeHash),
        isNull(recoveryCodes.usedAt),
      ),
    )
    .limit(1)
    .get()

  if (!user || !codeRow) {
    if (attempt.lockedUntil !== null) {
      throw lockedError(
        retryAfterSecondsUntil(attempt.lockedUntil, timestampMs),
      )
    }
    throw invalidRecovery()
  }

  // 恢复码对了才计算新密码的哈希。
  const passwordHash = await hashPassword(input.newPassword)

  const codeUnusedExists = `EXISTS (SELECT 1 FROM recovery_codes
    WHERE id = ? AND user_id = ? AND used_at IS NULL)`
  const updatedPasswordExists = `EXISTS (SELECT 1 FROM users
    WHERE id = ? AND password_hash = ? AND password_salt = ?
      AND password_iterations = ?)`

  const results = await batchRaw(db, [
    {
      sql: `UPDATE users
        SET password_hash = ?, password_salt = ?, password_iterations = ?,
            updated_at = ?
        WHERE id = ? AND ${codeUnusedExists}
        RETURNING id`,
      params: [
        passwordHash.hash,
        passwordHash.salt,
        passwordHash.iterations,
        timestamp,
        user.id,
        codeRow.id,
        user.id,
      ],
    },
    {
      sql: `DELETE FROM sessions
        WHERE user_id = ? AND ${codeUnusedExists}`,
      params: [user.id, codeRow.id, user.id],
    },
    {
      sql: `UPDATE recovery_codes
        SET used_at = ?
        WHERE id = ? AND user_id = ? AND used_at IS NULL`,
      params: [timestamp, codeRow.id, user.id],
    },
    {
      sql: `DELETE FROM login_attempts
        WHERE key = ? AND ${updatedPasswordExists}`,
      params: [
        key,
        user.id,
        passwordHash.hash,
        passwordHash.salt,
        passwordHash.iterations,
      ],
    },
    {
      sql: `SELECT count(*) AS remaining FROM recovery_codes
        WHERE user_id = ? AND used_at IS NULL`,
      params: [user.id],
    },
  ])

  const updatedRows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (updatedRows.length === 0) {
    // 同一个码被另一个请求先用了，或并发重新生成把它删掉了。
    throw invalidRecovery()
  }
  const remainingRows = (results[4]?.results ?? []) as Array<{
    remaining: number | string
  }>
  const remaining = Number(remainingRows[0]?.remaining ?? 0)
  return { remaining }
}

/** 修改密码：先核对当前密码（与登录共用计数），再条件更新并删全部会话。 */
export async function changePassword(
  db: Database,
  pepper: string,
  input: {
    userId: string
    username: string
    currentPassword: string
    newPassword: string
  },
): Promise<void> {
  validateNewPassword(input.newPassword)

  if (
    input.currentPassword.normalize('NFC') ===
    input.newPassword.normalize('NFC')
  ) {
    throw new ApiError(400, ERROR_CODES.SAME_PASSWORD, SAME_PASSWORD)
  }

  const timestampMs = nowMs()
  const timestamp = new Date(timestampMs).toISOString()
  const key = await attemptKey(pepper, 'login', normalizeUsername(input.username))
  const attempt = await incrementAttempt(db, key, timestampMs)
  if (!attempt.allowed) {
    throw lockedError(attempt.retryAfterSeconds)
  }

  const user = await loadUserForPasswordCheck(db, input.userId)
  let ok = false
  if (user && !isPasswordTooLong(input.currentPassword)) {
    ok = await verifyPassword(
      input.currentPassword,
      user.passwordHash,
      user.passwordSalt,
      user.passwordIterations,
    )
  }
  if (!ok || !user) {
    if (attempt.lockedUntil !== null) {
      throw lockedError(
        retryAfterSecondsUntil(attempt.lockedUntil, timestampMs),
      )
    }
    throw wrongPassword()
  }

  const passwordHash = await hashPassword(input.newPassword)
  const updatedPasswordExists = `EXISTS (SELECT 1 FROM users
    WHERE id = ? AND password_hash = ? AND password_salt = ?
      AND password_iterations = ?)`
  const guardParams = [
    user.id,
    passwordHash.hash,
    passwordHash.salt,
    passwordHash.iterations,
  ]

  const results = await batchRaw(db, [
    {
      sql: `UPDATE users
        SET password_hash = ?, password_salt = ?, password_iterations = ?,
            updated_at = ?
        WHERE id = ? AND password_hash = ? AND password_salt = ?
          AND password_iterations = ?
        RETURNING id`,
      params: [
        passwordHash.hash,
        passwordHash.salt,
        passwordHash.iterations,
        timestamp,
        user.id,
        user.passwordHash,
        user.passwordSalt,
        user.passwordIterations,
      ],
    },
    {
      sql: `DELETE FROM sessions
        WHERE user_id = ? AND ${updatedPasswordExists}`,
      params: [user.id, ...guardParams],
    },
    {
      sql: `DELETE FROM login_attempts
        WHERE key = ? AND ${updatedPasswordExists}`,
      params: [key, ...guardParams],
    },
  ])

  const updatedRows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (updatedRows.length === 0) {
    throw wrongPassword()
  }
}

/** 还剩几个没用过的恢复码。 */
export async function countRemainingRecoveryCodes(
  db: Database,
  userId: string,
): Promise<number> {
  const rows = await db.all<{ remaining: number | string }>(
    sql`SELECT count(*) AS remaining FROM recovery_codes
      WHERE user_id = ${userId} AND used_at IS NULL`,
  )
  return Number(rows[0]?.remaining ?? 0)
}

/** 重新生成 8 个恢复码：同一 batch 删旧码、插新码、清计数；会话不受影响。 */
export async function regenerateRecoveryCodes(
  db: Database,
  pepper: string,
  input: {
    userId: string
    username: string
    currentPassword: string
  },
): Promise<{ recoveryCodes: string[] }> {
  const timestampMs = nowMs()
  const key = await attemptKey(pepper, 'login', normalizeUsername(input.username))
  const attempt = await incrementAttempt(db, key, timestampMs)
  if (!attempt.allowed) {
    throw lockedError(attempt.retryAfterSeconds)
  }

  const user = await loadUserForPasswordCheck(db, input.userId)
  let ok = false
  if (user && !isPasswordTooLong(input.currentPassword)) {
    ok = await verifyPassword(
      input.currentPassword,
      user.passwordHash,
      user.passwordSalt,
      user.passwordIterations,
    )
  }
  if (!ok || !user) {
    if (attempt.lockedUntil !== null) {
      throw lockedError(
        retryAfterSecondsUntil(attempt.lockedUntil, timestampMs),
      )
    }
    throw wrongPassword()
  }

  const codes = generateRecoveryCodes()
  const rows = await Promise.all(
    codes.map(async (code) => ({
      id: newUuidV7(),
      codeHash: await hashRecoveryCode(pepper, user.id, code),
    })),
  )

  const passwordGuard = `EXISTS (SELECT 1 FROM users
    WHERE id = ? AND password_hash = ? AND password_salt = ?
      AND password_iterations = ?)`
  const guardParams = [
    user.id,
    user.passwordHash,
    user.passwordSalt,
    user.passwordIterations,
  ]
  const statements: RawBatchStatement[] = [
    {
      sql: `SELECT id FROM users
        WHERE id = ? AND password_hash = ? AND password_salt = ?
          AND password_iterations = ?`,
      params: guardParams,
    },
    {
      sql: `DELETE FROM recovery_codes
        WHERE user_id = ? AND ${passwordGuard}`,
      params: [user.id, ...guardParams],
    },
    ...rows.map((row) => ({
      sql: `INSERT INTO recovery_codes (id, user_id, code_hash)
        SELECT ?, ?, ? WHERE ${passwordGuard}`,
      params: [row.id, user.id, row.codeHash, ...guardParams],
    })),
    {
      sql: `DELETE FROM login_attempts WHERE key = ? AND ${passwordGuard}`,
      params: [key, ...guardParams],
    },
  ]
  const results = await batchRaw(db, statements)
  const guardRows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (guardRows.length === 0) {
    throw wrongPassword()
  }

  return { recoveryCodes: codes.map(formatRecoveryCode) }
}

export function validateSetupPassword(password: string): void {
  const result = passwordSchema.safeParse(password)
  if (!result.success) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_PASSWORD,
      result.error.issues[0]?.message ?? '密码不符合要求',
    )
  }
}

export function validateSetupUsername(username: string): void {
  const result = usernameSchema.safeParse(username)
  if (!result.success) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_USERNAME,
      result.error.issues[0]?.message ?? '用户名不符合要求',
    )
  }
}
