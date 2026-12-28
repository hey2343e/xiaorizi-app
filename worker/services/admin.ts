// 管理员接口的业务逻辑：用户与邀请码列表、生成/作废邀请码、重置朋友密码。
// 只读写账号相关表，不接触任何日程、打卡、月经数据。
import { eq } from 'drizzle-orm'
import {
  formatInviteCode,
  generateInviteCode,
  hashInviteCode,
  INVITE_TTL_MS,
  normalizeInviteCode,
} from '../auth/invites.ts'
import { generateOneTimeCode } from '../auth/oneTimeCode.ts'
import { hashPassword } from '../auth/password.ts'
import {
  formatRecoveryCode,
  hashRecoveryCode,
} from '../auth/recovery.ts'
import { generateSessionToken } from '../auth/session.ts'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { nowIso, nowMs } from '../platform/clock.ts'
import { batchRaw, queryRaw, type Database } from '../platform/db.ts'
import { newUuidV7 } from '../platform/id.ts'
import { invites, users } from '../platform/schema.ts'
import { parseNotify } from '../../shared/schemas/notify.ts'
import { deliver, type PushServiceDeps } from './push/service.ts'
import { attemptKey } from './loginAttempts.ts'

export interface PeopleUser {
  id: string
  username: string
  role: string
  createdAt: string
}

export interface PeopleInvite {
  id: string
  createdAt: string
  expiresAt: string
  status: 'open' | 'used' | 'expired'
  usedByUsername: string | null
}

interface UserRow {
  id: string
  username: string
  role: string
  created_at: string
}

interface InviteListRow {
  id: string
  expires_at: string
  used_at: string | null
  used_by_username: string | null
}

export async function listPeople(
  db: Database,
  adminId: string,
): Promise<{ users: PeopleUser[]; invites: PeopleInvite[] }> {
  const userRows = await queryRaw<UserRow>(
    db,
    `SELECT id, username, role, created_at FROM users`,
  )
  const sortedUsers = [...userRows].sort((a, b) => {
    const aSelf = a.id === adminId
    const bSelf = b.id === adminId
    if (aSelf !== bSelf) return aSelf ? -1 : 1
    if (a.created_at !== b.created_at) {
      return a.created_at < b.created_at ? 1 : -1
    }
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
  })
  const now = nowMs()
  const inviteRows = await queryRaw<InviteListRow>(
    db,
    `SELECT i.id AS id, i.expires_at AS expires_at, i.used_at AS used_at,
            u.username AS used_by_username
       FROM invites i
       LEFT JOIN users u ON u.id = i.used_by
      ORDER BY i.expires_at DESC, i.id DESC`,
  )
  return {
    users: sortedUsers.map((row) => ({
      id: row.id,
      username: row.username,
      role: row.role,
      createdAt: row.created_at,
    })),
    invites: inviteRows.map((row) => {
      const expiresMs = Date.parse(row.expires_at)
      const status: PeopleInvite['status'] =
        row.used_at !== null
          ? 'used'
          : expiresMs <= now
            ? 'expired'
            : 'open'
      return {
        id: row.id,
        createdAt: new Date(expiresMs - INVITE_TTL_MS).toISOString(),
        expiresAt: row.expires_at,
        status,
        usedByUsername: row.used_by_username ?? null,
      }
    }),
  }
}

export interface CreatedInvite {
  id: string
  code: string
  createdAt: string
  expiresAt: string
}

export async function createInvite(
  db: Database,
  pepper: string,
  adminId: string,
): Promise<CreatedInvite> {
  const rawCode = generateInviteCode()
  const normalized = normalizeInviteCode(rawCode)
  const codeHash = await hashInviteCode(pepper, normalized)
  const timestampMs = nowMs()
  const createdAt = new Date(timestampMs).toISOString()
  const expiresAt = new Date(timestampMs + INVITE_TTL_MS).toISOString()
  const id = newUuidV7()
  await db.insert(invites).values({
    id,
    codeHash,
    createdBy: adminId,
    expiresAt,
    usedBy: null,
    usedAt: null,
  })
  return {
    id,
    code: formatInviteCode(normalized),
    createdAt,
    expiresAt,
  }
}

export async function revokeInvite(
  db: Database,
  inviteId: string,
): Promise<void> {
  // 作废 = 删掉这一行，条件（还没用过）与删除在同一条 SQL 里。
  const results = await batchRaw(db, [
    {
      sql: `DELETE FROM invites WHERE id = ? AND used_at IS NULL RETURNING id`,
      params: [inviteId],
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length > 0) return
  const existing = await db
    .select({ id: invites.id })
    .from(invites)
    .where(eq(invites.id, inviteId))
    .get()
  if (!existing) {
    throw new ApiError(404, ERROR_CODES.NOT_FOUND, '邀请码不存在')
  }
  throw new ApiError(
    409,
    ERROR_CODES.INVITE_USED,
    '这个邀请码已经用过了，不能作废',
  )
}

export interface PasswordResetResult {
  username: string
  recoveryCode: string
  targetUserId: string
  alertId: string
}

/**
 * 重置普通用户的密码：一个 batch 里换随机密码（没人知道）、删全部会话、
 * 删全部旧恢复码、插 1 个新恢复码、清登录计数、只留一条未关掉的密码重置提醒。
 */
export async function resetUserPassword(
  db: Database,
  pepper: string,
  adminId: string,
  targetId: string,
): Promise<PasswordResetResult> {
  const target = await db
    .select({
      id: users.id,
      username: users.username,
      role: users.role,
    })
    .from(users)
    .where(eq(users.id, targetId))
    .get()
  if (!target) {
    throw new ApiError(404, ERROR_CODES.NOT_FOUND, '没有这个用户')
  }
  if (target.id === adminId || target.role !== 'user') {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '只能重置普通用户的密码',
    )
  }

  const timestamp = nowIso()
  // 随机密码没人知道，哈希后写入；以后只能靠新恢复码重新设密码。
  const randomPassword = generateSessionToken()
  const passwordHash = await hashPassword(randomPassword)
  const rawRecoveryCode = generateOneTimeCode()
  const recoveryCodeHash = await hashRecoveryCode(
    pepper,
    target.id,
    rawRecoveryCode,
  )
  const recoveryCodeId = newUuidV7()
  const alertId = newUuidV7()
  const loginKey = await attemptKey(pepper, 'login', target.username)
  const updatedUserExists = `EXISTS (SELECT 1 FROM users
    WHERE id = ? AND role = 'user' AND password_hash = ?
      AND password_salt = ? AND password_iterations = ?)`
  const guardParams = [
    target.id,
    passwordHash.hash,
    passwordHash.salt,
    passwordHash.iterations,
  ]

  const results = await batchRaw(db, [
    {
      sql: `UPDATE users
        SET password_hash = ?, password_salt = ?, password_iterations = ?,
            updated_at = ?
        WHERE id = ? AND role = 'user'
        RETURNING id`,
      params: [
        passwordHash.hash,
        passwordHash.salt,
        passwordHash.iterations,
        timestamp,
        target.id,
      ],
    },
    {
      sql: `DELETE FROM sessions WHERE user_id = ? AND ${updatedUserExists}`,
      params: [target.id, ...guardParams],
    },
    {
      sql: `DELETE FROM recovery_codes WHERE user_id = ? AND ${updatedUserExists}`,
      params: [target.id, ...guardParams],
    },
    {
      sql: `INSERT INTO recovery_codes (id, user_id, code_hash)
        SELECT ?, ?, ? WHERE ${updatedUserExists}`,
      params: [recoveryCodeId, target.id, recoveryCodeHash, ...guardParams],
    },
    {
      sql: `DELETE FROM login_attempts WHERE key = ? AND ${updatedUserExists}`,
      params: [loginKey, ...guardParams],
    },
    {
      sql: `DELETE FROM alerts
        WHERE user_id = ? AND kind = 'password_reset'
          AND dismissed_at IS NULL AND ${updatedUserExists}`,
      params: [target.id, ...guardParams],
    },
    {
      sql: `INSERT INTO alerts (id, user_id, kind, message, created_at)
        SELECT ?, ?, 'password_reset', '你的密码已被管理员重置', ?
        WHERE ${updatedUserExists}`,
      params: [alertId, target.id, timestamp, ...guardParams],
    },
  ])

  const updatedRows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (updatedRows.length === 0) {
    const stillThere = await db
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.id, target.id))
      .get()
    if (!stillThere) {
      throw new ApiError(404, ERROR_CODES.NOT_FOUND, '没有这个用户')
    }
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '只能重置普通用户的密码',
    )
  }

  return {
    username: target.username,
    recoveryCode: formatRecoveryCode(rawRecoveryCode),
    targetUserId: target.id,
    alertId,
  }
}

/**
 * 写库成功后给朋友发微信通知：绑了可用的微信渠道、总开关和「系统警告」开着才发。
 * 不抛错；发不出去不影响重置。
 */
export async function notifyPasswordReset(
  db: Database,
  input: { userId: string; alertId: string },
  deps: PushServiceDeps,
): Promise<void> {
  const rows = await queryRaw<{
    notify: string | null
    has_channel: number
  }>(
    db,
    `SELECT up.notify AS notify,
            EXISTS (
              SELECT 1 FROM push_channels p
               WHERE p.user_id = u.id
                 AND p.enabled = 1
                 AND p.provider IN ('clawbot', 'serverchan')
                 AND COALESCE(p.state, 'ok') <> 'broken'
            ) AS has_channel
       FROM users u
       LEFT JOIN user_prefs up ON up.user_id = u.id
      WHERE u.id = ?`,
    [input.userId],
  )
  const row = rows[0]
  if (!row || Number(row.has_channel) !== 1) return
  const notify = parseNotify(row.notify)
  if (!notify.master || !notify.system.enabled) return
  await deliver(
    db,
    {
      userId: input.userId,
      title: '【小日子】你的密码已被管理员重置',
      lines: [],
      kind: 'security',
      dedupeKey: `password_reset:${input.alertId}`,
      via: 'auto',
    },
    deps,
  )
}
