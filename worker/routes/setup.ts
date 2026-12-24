// 第一次设置（创建第一个管理员）与设置状态。
import type { Context } from 'hono'
import {
  normalizeUsername,
  setupBodySchema,
} from '../../shared/schemas/index.ts'
import { setSessionCookie } from '../auth/session.ts'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { createDb } from '../platform/db.ts'
import { getSetupToken } from '../platform/secrets.ts'
import {
  createAdmin,
  hasAdmin,
  validateSetupPassword,
  validateSetupUsername,
  verifySetupToken,
} from '../services/auth.ts'
import { getAuthPrefs } from '../services/prefs.ts'

export async function setupStatus(c: Context): Promise<Response> {
  const db = createDb(c.env)
  const needed = !(await hasAdmin(db))
  return c.json({ needed })
}

export async function setup(c: Context): Promise<Response> {
  const db = createDb(c.env)

  if (await hasAdmin(db)) {
    throw new ApiError(
      409,
      ERROR_CODES.SETUP_CLOSED,
      '已经有管理员了，设置已关闭',
    )
  }

  const setupToken = getSetupToken(c.env)
  if (!setupToken) {
    throw new ApiError(
      503,
      ERROR_CODES.SETUP_NOT_CONFIGURED,
      '初始化口令还没在 Cloudflare 里设好',
    )
  }

  const body: unknown = await c.req.json().catch(() => null)
  const parsed = setupBodySchema.safeParse(body)
  if (!parsed.success) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '请求内容不完整或格式不对',
    )
  }

  const username = normalizeUsername(parsed.data.username)
  validateSetupUsername(username)
  validateSetupPassword(parsed.data.password)

  const tokenOk = await verifySetupToken(parsed.data.setupToken, setupToken)
  if (!tokenOk) {
    throw new ApiError(
      401,
      ERROR_CODES.SETUP_TOKEN_INVALID,
      '口令不对，看看有没有漏字',
    )
  }

  // 以上全部通过才计算密码哈希并创建。
  const result = await createAdmin(
    db,
    c.get('pepper'),
    { username, password: parsed.data.password },
    c.req.header('user-agent') ?? null,
  )

  setSessionCookie(c.res.headers, new URL(c.req.url), result.sessionToken)
  const prefs = await getAuthPrefs(db, result.user.id)
  return c.json(
    {
      user: {
        username: result.user.username,
        nickname: result.user.nickname,
        role: result.user.role,
      },
      recoveryCodes: result.recoveryCodes,
      prefs,
    },
    201,
  )
}
