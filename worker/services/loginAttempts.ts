// 登录/恢复码等口令类操作的错误计数与锁定。
// 计数存在 login_attempts 表，key 是 HMAC-SHA256(SESSION_PEPPER, "scope:" + 规范化标识)，
// 不存用户名等原文。登录和恢复码共用同一个 scope 和计数（docs/07 A15）。
// 邀请码注册用单独的 scope "register"，标识是网络地址（CF-Connecting-IP，
// IPv6 取前 64 位，缺省用 unknown），不与登录的计数混在一起。
import { and, eq, isNull, lte, lt, or } from 'drizzle-orm'
import { sql } from 'drizzle-orm'
import { hmacSha256Hex } from '../auth/crypto.ts'
import { batchRaw } from '../platform/db.ts'
import type { Database } from '../platform/db.ts'
import { loginAttempts } from '../platform/schema.ts'

/**
 * 连续失败次数到达 minFailedCount 时锁多少秒；最后一项表示该次数及以上。
 * SQL 的 CASE 和兜底秒数都由这张表生成，不要另写一份。
 */
export const ATTEMPT_LOCK_SECONDS: ReadonlyArray<{
  minFailedCount: number
  seconds: number
}> = [
  { minFailedCount: 5, seconds: 10 },
  { minFailedCount: 6, seconds: 60 },
  { minFailedCount: 7, seconds: 180 },
]

export const ATTEMPT_LOCK_THRESHOLD = ATTEMPT_LOCK_SECONDS[0].minFailedCount
export const ATTEMPT_RETENTION_MS = 24 * 60 * 60 * 1000

/** 生成计数用的键；登录/恢复码用 "login"，邀请码注册用 "register"。 */
export async function attemptKey(
  pepper: string,
  scope: string,
  normalizedIdentifier: string,
): Promise<string> {
  return hmacSha256Hex(pepper, `${scope}:${normalizedIdentifier}`)
}

export type AttemptIncrementResult =
  | {
      allowed: true
      failedCount: number
      lockedUntil: string | null
    }
  | {
      allowed: false
      retryAfterSeconds: number
    }

async function selectRetryAfterSeconds(
  db: Database,
  key: string,
  nowMs: number,
): Promise<number> {
  const rows = await db.all<{ locked_until: string | null }>(
    sql`SELECT locked_until FROM login_attempts WHERE key = ${key}`,
  )
  const lockedUntil = rows[0]?.locked_until ?? null
  if (lockedUntil === null) {
    return ATTEMPT_LOCK_SECONDS[0].seconds
  }
  return retryAfterSecondsUntil(lockedUntil, nowMs)
}

/** 距离某个锁定到期时刻还剩多少秒（向上取整，至少 1 秒）。 */
export function retryAfterSecondsUntil(
  lockedUntil: string,
  nowMs: number,
): number {
  return Math.max(1, Math.ceil((Date.parse(lockedUntil) - nowMs) / 1000))
}

const NEXT_FAILED_COUNT_SQL = 'login_attempts.failed_count + 1'
const LOCK_TIERS_DESC = [...ATTEMPT_LOCK_SECONDS].sort(
  (a, b) => b.minFailedCount - a.minFailedCount,
)
const LOCK_UNTIL_CASE_SQL = LOCK_TIERS_DESC.map(
  (tier) =>
    `WHEN ${NEXT_FAILED_COUNT_SQL} >= ${tier.minFailedCount} THEN ?`,
).join(' ')

function lockUntilForTier(nowMs: number, seconds: number): string {
  return new Date(nowMs + seconds * 1000).toISOString()
}

/**
 * 一次失败尝试的计数：用一条原子 INSERT ... ON CONFLICT DO UPDATE ... RETURNING
 * 完成加 1 和写入锁定；锁已过期时次数不归零，继续往上加并按表中下一档锁定。
 * WHERE 排除了正在锁定中的行，此时不修改次数和锁定时间，只查剩余秒数。
 * 写入时顺手清理一天前且未锁定的行。
 */
export async function incrementAttempt(
  db: Database,
  key: string,
  nowMs: number,
): Promise<AttemptIncrementResult> {
  const now = new Date(nowMs).toISOString()
  const cutoff = new Date(nowMs - ATTEMPT_RETENTION_MS).toISOString()
  const lockUntilParams = LOCK_TIERS_DESC.map((tier) =>
    lockUntilForTier(nowMs, tier.seconds),
  )

  const results = await batchRaw(db, [
    {
      sql: `DELETE FROM login_attempts
        WHERE updated_at < ?
          AND (locked_until IS NULL OR locked_until <= ?)`,
      params: [cutoff, now],
    },
    {
      sql: `INSERT INTO login_attempts (key, failed_count, locked_until, updated_at)
        VALUES (?, 1, NULL, ?)
        ON CONFLICT(key) DO UPDATE SET
          failed_count = ${NEXT_FAILED_COUNT_SQL},
          locked_until = CASE ${LOCK_UNTIL_CASE_SQL} ELSE NULL END,
          updated_at = ?
        WHERE login_attempts.locked_until IS NULL
          OR login_attempts.locked_until <= ?
        RETURNING failed_count, locked_until`,
      params: [
        key,
        now,
        ...lockUntilParams,
        now,
        now,
      ],
    },
  ])

  const rows = (results[1]?.results ?? []) as Array<{
    failed_count: number
    locked_until: string | null
  }>
  const row = rows[0]
  if (!row) {
    return {
      allowed: false,
      retryAfterSeconds: await selectRetryAfterSeconds(db, key, nowMs),
    }
  }
  return {
    allowed: true,
    failedCount: row.failed_count,
    lockedUntil: row.locked_until,
  }
}

/** 查询某个键当前还要等多少秒（没有锁时返回完整锁定时长）。 */
export async function getAttemptRetryAfterSeconds(
  db: Database,
  key: string,
  nowMs: number,
): Promise<number> {
  return selectRetryAfterSeconds(db, key, nowMs)
}

/** 清除某个键的计数（例如密码正确、或恢复码正确时）。 */
export async function clearAttempts(
  db: Database,
  key: string,
): Promise<void> {
  await db.delete(loginAttempts).where(eq(loginAttempts.key, key))
}

/**
 * 撤销刚刚成功记上的一次尝试（只用于「邀请码对了但用户名被占」：
 * 这次不算失败次数）。只把次数减 1、清掉本次写入的锁定；从 1 减到 0 就删行。
 * 调用前的那一次 incrementAttempt 必须是 allowed: true，所以原来的状态一定
 * 是未锁定的；恢复成 locked_until = NULL、次数减 1 即可。
 */
export async function revertAttemptIncrement(
  db: Database,
  key: string,
  nowMs: number,
): Promise<void> {
  const now = new Date(nowMs).toISOString()
  await batchRaw(db, [
    {
      sql: `DELETE FROM login_attempts
        WHERE key = ? AND failed_count <= 1`,
      params: [key],
    },
    {
      sql: `UPDATE login_attempts
        SET failed_count = failed_count - 1, locked_until = NULL, updated_at = ?
        WHERE key = ? AND failed_count > 1`,
      params: [now, key],
    },
  ])
}

/** 清理一天前更新、且当前没在锁定中的行。 */
export async function cleanupExpiredAttempts(
  db: Database,
  nowMs: number,
): Promise<void> {
  const now = new Date(nowMs).toISOString()
  const cutoff = new Date(nowMs - ATTEMPT_RETENTION_MS).toISOString()
  await db
    .delete(loginAttempts)
    .where(
      and(
        lt(loginAttempts.updatedAt, cutoff),
        or(
          isNull(loginAttempts.lockedUntil),
          lte(loginAttempts.lockedUntil, now),
        ),
      ),
    )
}
