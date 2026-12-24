// 登录、退出、当前用户。
import { getCookie } from 'hono/cookie'
import type { Context } from 'hono'
import {
  changePasswordBodySchema,
  loginBodySchema,
  recoverBodySchema,
  regenerateRecoveryCodesBodySchema,
} from '../../shared/schemas/index.ts'
import {
  clearSessionCookie,
  hashSessionToken,
  sessionCookieName,
  setSessionCookie,
} from '../auth/session.ts'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { createDb } from '../platform/db.ts'
import {
  changePassword,
  countRemainingRecoveryCodes,
  deleteSession,
  login,
  recoverAccount,
  regenerateRecoveryCodes,
} from '../services/auth.ts'
import { getAuthPrefs } from '../services/prefs.ts'

function publicUser(user: {
  username: string
  nickname: string
  role: string
}): { username: string; nickname: string; role: string } {
  return {
    username: user.username,
    nickname: user.nickname,
    role: user.role,
  }
}

export async function loginHandler(c: Context): Promise<Response> {
  const db = createDb(c.env)
  const url = new URL(c.req.url)

  const body: unknown = await c.req.json().catch(() => null)
  const parsed = loginBodySchema.safeParse(body)
  if (!parsed.success) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '请求内容不完整或格式不对',
    )
  }

  const oldToken = getCookie(c, sessionCookieName(url))
  const oldTokenHash = oldToken
    ? await hashSessionToken(c.get('pepper'), oldToken)
    : null

  const result = await login(
    db,
    c.get('pepper'),
    { username: parsed.data.username, password: parsed.data.password },
    oldTokenHash,
    c.req.header('user-agent') ?? null,
  )

  setSessionCookie(c.res.headers, url, result.sessionToken)
  const prefs = await getAuthPrefs(db, result.user.id)
  return c.json({ user: publicUser(result.user), prefs })
}

export async function logoutHandler(c: Context): Promise<Response> {
  const db = createDb(c.env)
  const url = new URL(c.req.url)
  const token = getCookie(c, sessionCookieName(url))
  if (token) {
    const tokenHash = await hashSessionToken(c.get('pepper'), token)
    await deleteSession(db, tokenHash)
  }
  clearSessionCookie(c.res.headers, url)
  return c.json({ ok: true })
}

export async function meHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const prefs = await getAuthPrefs(db, user.id)
  return c.json({ user: publicUser(user), prefs })
}
export async function recoverHandler(c: Context): Promise<Response> {
  const db = createDb(c.env)
  const url = new URL(c.req.url)
  const body: unknown = await c.req.json().catch(() => null)
  const parsed = recoverBodySchema.safeParse(body)
  if (!parsed.success) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '请求内容不完整或格式不对',
    )
  }

  const result = await recoverAccount(db, c.get('pepper'), {
    username: parsed.data.username,
    recoveryCode: parsed.data.recoveryCode,
    newPassword: parsed.data.newPassword,
  })
  // 不自动登录，并清掉请求带来的会话 Cookie。
  clearSessionCookie(c.res.headers, url)
  return c.json({ remaining: result.remaining })
}

export async function changePasswordHandler(c: Context): Promise<Response> {
  const db = createDb(c.env)
  const url = new URL(c.req.url)
  const user = c.get('authUser')
  const body: unknown = await c.req.json().catch(() => null)
  const parsed = changePasswordBodySchema.safeParse(body)
  if (!parsed.success) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '请求内容不完整或格式不对',
    )
  }

  await changePassword(db, c.get('pepper'), {
    userId: user.id,
    username: user.username,
    currentPassword: parsed.data.currentPassword,
    newPassword: parsed.data.newPassword,
  })
  clearSessionCookie(c.res.headers, url)
  return c.json({ ok: true })
}

export async function recoveryCodesStatusHandler(c: Context): Promise<Response> {
  const db = createDb(c.env)
  const user = c.get('authUser')
  const remaining = await countRemainingRecoveryCodes(db, user.id)
  return c.json({ remaining })
}

export async function regenerateRecoveryCodesHandler(
  c: Context,
): Promise<Response> {
  const db = createDb(c.env)
  const user = c.get('authUser')
  const body: unknown = await c.req.json().catch(() => null)
  const parsed = regenerateRecoveryCodesBodySchema.safeParse(body)
  if (!parsed.success) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '请求内容不完整或格式不对',
    )
  }

  const result = await regenerateRecoveryCodes(db, c.get('pepper'), {
    userId: user.id,
    username: user.username,
    currentPassword: parsed.data.currentPassword,
  })
  return c.json({ recoveryCodes: result.recoveryCodes })
}
