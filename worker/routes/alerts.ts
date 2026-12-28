// 首页警告条接口：只处理当前登录用户自己的提示。
import type { Context } from 'hono'
import { createDb } from '../platform/db.ts'
import { dismissAlert, listAlerts } from '../services/alerts.ts'

export async function listAlertsHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(await listAlerts(db, user.id))
}

export async function dismissAlertHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  await dismissAlert(db, user.id, c.req.param('id') ?? '')
  return c.json({ ok: true })
}
