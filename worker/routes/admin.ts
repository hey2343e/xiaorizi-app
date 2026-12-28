// 管理员接口：邀请码和用户、重置朋友密码。全部由 /api/admin/* 中间件先挡。
import type { Context } from 'hono'
import { nowMs } from '../platform/clock.ts'
import { createDb } from '../platform/db.ts'
import { getEncryptionKey } from '../platform/secrets.ts'
import {
  createInvite,
  listPeople,
  notifyPasswordReset,
  resetUserPassword,
  revokeInvite,
} from '../services/admin.ts'

export async function listPeopleHandler(c: Context): Promise<Response> {
  const admin = c.get('authUser')
  const db = createDb(c.env)
  return c.json(await listPeople(db, admin.id))
}

export async function createInviteHandler(c: Context): Promise<Response> {
  const admin = c.get('authUser')
  const db = createDb(c.env)
  return c.json(await createInvite(db, c.get('pepper'), admin.id), 201)
}

export async function revokeInviteHandler(c: Context): Promise<Response> {
  const db = createDb(c.env)
  await revokeInvite(db, c.req.param('id') ?? '')
  return c.json({ ok: true })
}

/** 微信通知放到 waitUntil 里，不影响页面拿到恢复码；发不出去也不影响重置。 */
function schedulePasswordResetPush(
  c: Context,
  db: ReturnType<typeof createDb>,
  targetUserId: string,
  alertId: string,
): void {
  const user = c.get('authUser')
  // 只有普通朋友会被重置，微信助理不适用于这种通知。
  if (user?.role !== 'admin') return
  const task = notifyPasswordReset(
    db,
    { userId: targetUserId, alertId },
    {
      key: getEncryptionKey(c.env),
      assistant: null,
      role: 'user',
      fetch: (input, init) => globalThis.fetch(input, init),
      now: nowMs,
      random: () => Math.floor(Math.random() * 0x1_0000_0000),
    },
  ).catch(() => undefined)
  let waitUntil: ((promise: Promise<unknown>) => void) | undefined
  try {
    const ctx = c.executionCtx as {
      waitUntil?: (promise: Promise<unknown>) => void
    }
    if (typeof ctx.waitUntil === 'function') {
      waitUntil = (promise) => ctx.waitUntil?.(promise)
    }
  } catch {
    waitUntil = undefined
  }
  if (waitUntil) {
    waitUntil(task)
  } else {
    // 单元测试直接调 app.request 时没有 ExecutionContext；照常发起，不阻塞响应。
    void task
  }
}

export async function resetPasswordHandler(c: Context): Promise<Response> {
  const admin = c.get('authUser')
  const db = createDb(c.env)
  const result = await resetUserPassword(
    db,
    c.get('pepper'),
    admin.id,
    c.req.param('id') ?? '',
  )
  schedulePasswordResetPush(c, db, result.targetUserId, result.alertId)
  return c.json({
    username: result.username,
    recoveryCode: result.recoveryCode,
  })
}
