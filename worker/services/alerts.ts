// 首页警告条（alerts）：只读写当前登录用户自己的提示。
import { ApiError, ERROR_CODES } from '../errors.ts'
import { parseNotify } from '../../shared/schemas/notify.ts'
import { nowIso } from '../platform/clock.ts'
import { newUuidV7 } from '../platform/id.ts'
import { batchRaw, queryRaw, type Database } from '../platform/db.ts'
import { deliver, type PushServiceDeps } from './push/service.ts'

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

/** 给每个管理员写一条警告条（系统类提醒，只有管理员收到）。 */
export async function createBackupFailedAlerts(
  db: Database,
  input: { kind: string; message: string; createdAt: string },
): Promise<void> {
  const admins = await queryRaw<{ id: string }>(
    db,
    `SELECT id FROM users WHERE role = 'admin' ORDER BY id`,
  )
  if (admins.length === 0) return
  await batchRaw(
    db,
    admins.map((admin) => ({
      sql: `INSERT INTO alerts (id, user_id, kind, message, created_at)
            VALUES (?, ?, ?, ?, ?)`,
      params: [
        newUuidV7(),
        admin.id,
        input.kind,
        input.message,
        input.createdAt,
      ],
    })),
  )
}

/** 自动备份后来成功了，把还没关掉的同种警告条都关掉。 */
export async function dismissBackupFailedAlerts(
  db: Database,
  dismissedAt: string,
): Promise<void> {
  await batchRaw(db, [
    {
      sql: `UPDATE alerts SET dismissed_at = ?
             WHERE kind = 'backup_failed' AND dismissed_at IS NULL`,
      params: [dismissedAt],
    },
  ])
}

/** 用现有推送服务给管理员发备份失败微信提醒；只发管理员，朋友不发。 */
export async function notifyAdminsBackupFailed(
  db: Database,
  input: { dedupeKey: string; text: string },
  deps: PushServiceDeps,
): Promise<void> {
  const rows = await queryRaw<{
    id: string
    notify: string | null
    has_channel: number
  }>(
    db,
    `SELECT u.id AS id, up.notify AS notify,
            EXISTS (
              SELECT 1 FROM push_channels p
               WHERE p.user_id = u.id
                 AND p.enabled = 1
                 AND p.provider IN ('clawbot', 'serverchan')
                 AND COALESCE(p.state, 'ok') <> 'broken'
            ) AS has_channel
       FROM users u
       LEFT JOIN user_prefs up ON up.user_id = u.id
      WHERE u.role = 'admin'
      ORDER BY u.id`,
  )
  const adminDeps: PushServiceDeps = { ...deps, role: 'admin' }
  for (const row of rows) {
    if (Number(row.has_channel) !== 1) continue
    const notify = parseNotify(row.notify)
    if (!notify.master || !notify.system.enabled) continue
    try {
      await deliver(
        db,
        {
          userId: row.id,
          title: input.text,
          lines: [],
          kind: 'alert',
          dedupeKey: input.dedupeKey,
          via: 'auto',
        },
        adminDeps,
      )
    } catch {
      // 一个人发不出去不影响其他管理员，也不影响备份。
    }
  }
}
