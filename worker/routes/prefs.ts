// 当前登录用户的偏好设置接口。所有读写只用会话里的用户 id。
import type { Context } from 'hono'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { createDb } from '../platform/db.ts'
import { getClientPrefs, patchClientPrefs } from '../services/prefs.ts'

export async function getPrefsHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const prefs = await getClientPrefs(db, user.id)
  return c.json(prefs)
}

export async function patchPrefsHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body: unknown = await c.req.json().catch(() => null)
  if (body === null) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '请求内容不完整或格式不对',
    )
  }
  const prefs = await patchClientPrefs(db, user.id, body)
  return c.json(prefs)
}
