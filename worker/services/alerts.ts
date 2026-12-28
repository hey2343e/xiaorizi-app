// 首页警告条（alerts）：只读写当前登录用户自己的提示。
import { ApiError, ERROR_CODES } from '../errors.ts'
import { nowIso } from '../platform/clock.ts'
import { batchRaw, queryRaw, type Database } from '../platform/db.ts'

export interface AlertDto {
  id: string
  kind: string
  message: string
  createdAt: string
}

export async function listAlerts(
  db: Database,
  userId: string,
): Promise<{ alerts: AlertDto[] }> {
  const rows = await queryRaw<{
    id: string
    kind: string
    message: string
    created_at: string
  }>(
    db,
    `SELECT id, kind, message, created_at
       FROM alerts
      WHERE user_id = ? AND dismissed_at IS NULL
      ORDER BY created_at DESC, id DESC`,
    [userId],
  )
  return {
    alerts: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      message: row.message,
      createdAt: row.created_at,
    })),
  }
}

/** 关掉自己的一条；别人的 id（含不存在）都按 404。已经关掉的重复点也算成功。 */
export async function dismissAlert(
  db: Database,
  userId: string,
  alertId: string,
): Promise<void> {
  const results = await batchRaw(db, [
    {
      sql: `UPDATE alerts SET dismissed_at = ?
        WHERE id = ? AND user_id = ? AND dismissed_at IS NULL
        RETURNING id`,
      params: [nowIso(), alertId, userId],
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length > 0) return
  const existing = await queryRaw<{ id: string }>(
    db,
    `SELECT id FROM alerts WHERE id = ? AND user_id = ?`,
    [alertId, userId],
  )
  if (existing.length > 0) return
  throw new ApiError(404, ERROR_CODES.NOT_FOUND, '提示不存在')
}
