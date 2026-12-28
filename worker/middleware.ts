// /api/ 的中间件链：no-store → pepper 守卫 → 安全（体积/Origin/内容类型）→ 鉴权。
import { getCookie } from 'hono/cookie'
import type { MiddlewareHandler } from 'hono'
import { hashSessionToken, sessionCookieName } from './auth/session.ts'
import { ApiError, ERROR_CODES } from './errors.ts'
import { nowIso } from './platform/clock.ts'
import { createDb } from './platform/db.ts'
import { getSessionPepper } from './platform/secrets.ts'
import { getSessionUser, touchSessionLastSeen } from './services/auth.ts'
import type { AuthUser } from './services/auth.ts'

export interface AppVariables {
  pepper: string
  authUser: AuthUser
  sessionId: string
}

const MAX_BODY_BYTES = 16 * 1024

const AUTH_WHITELIST: ReadonlyArray<readonly [string, string]> = [
  ['GET', '/api/health'],
  ['HEAD', '/api/health'],
  ['GET', '/api/setup/status'],
  ['POST', '/api/setup'],
  ['POST', '/api/auth/login'],
  ['POST', '/api/auth/logout'],
  ['POST', '/api/auth/recover'],
  ['POST', '/api/auth/register'],
]

/** 所有 /api/ 响应加 Cache-Control: no-store 和 nosniff。 */
export const noStore: MiddlewareHandler = async (c, next) => {
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  await next()
}

/**
 * SESSION_PEPPER 缺省或过短时，除 /api/health 外所有 /api/ 返回 503，
 * 不能带着空密钥继续。
 */
export const pepperGuard: MiddlewareHandler = async (c, next) => {
  if (c.req.path === '/api/health') {
    await next()
    return
  }
  const pepper = getSessionPepper(c.env)
  if (!pepper) {
    throw new ApiError(
      503,
      ERROR_CODES.NOT_CONFIGURED,
      '服务器还没配置好，请稍后再试',
    )
  }
  c.set('pepper', pepper)
  await next()
}

async function readBodyLimited(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<Uint8Array> {
  if (!body) return new Uint8Array(0)
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      if (total + value.byteLength > limit) {
        await reader.cancel().catch(() => undefined)
        throw new ApiError(
          413,
          ERROR_CODES.BODY_TOO_LARGE,
          '请求内容太大了',
        )
      }
      total += value.byteLength
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/**
 * 请求体上限 16 KB；非 GET/HEAD/OPTIONS 先校验 Origin，再边读边数校验大小
 * 与 JSON 内容类型。没有 Content-Length 时也不会把超大请求整个读进内存。
 */
export const security: MiddlewareHandler = async (c, next) => {
  const method = c.req.method
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    await next()
    return
  }

  // 先查 Origin，再碰请求体。
  const origin = c.req.header('origin')
  const requestOrigin = new URL(c.req.url).origin
  if (origin !== requestOrigin) {
    throw new ApiError(
      403,
      ERROR_CODES.INVALID_ORIGIN,
      '请求来源不被允许',
    )
  }

  // 先按 Content-Length 快速拒绝超大请求，避免把超大 body 整个读进内存。
  const contentLength = c.req.header('content-length')
  if (contentLength !== undefined) {
    const declared = Number(contentLength)
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      throw new ApiError(
        413,
        ERROR_CODES.BODY_TOO_LARGE,
        '请求内容太大了',
      )
    }
  }

  const original = c.req.raw
  const hadBody = original.body !== null
  const bodyBytes = await readBodyLimited(original.body, MAX_BODY_BYTES)

  if (bodyBytes.byteLength > 0) {
    const contentType = c.req.header('content-type') ?? ''
    const mime = contentType.split(';')[0]?.trim().toLowerCase()
    if (mime !== 'application/json') {
      throw new ApiError(
        415,
        ERROR_CODES.INVALID_CONTENT_TYPE,
        '请求内容必须是 JSON 格式',
      )
    }
  }

  if (hadBody) {
    const headers = new Headers(original.headers)
    headers.delete('content-length')
    c.req.raw = new Request(original.url, {
      method: original.method,
      headers,
      body: bodyBytes.byteLength > 0 ? bodyBytes : undefined,
      redirect: original.redirect,
      signal: original.signal,
    })
  }

  await next()
}

/** 默认都要登录；白名单见 AUTH_WHITELIST。 */
export const auth: MiddlewareHandler = async (c, next) => {
  const method = c.req.method
  const path = c.req.path
  if (
    AUTH_WHITELIST.some(([m, p]) => m === method && p === path)
  ) {
    await next()
    return
  }

  const db = createDb(c.env)
  const url = new URL(c.req.url)
  const token = getCookie(c, sessionCookieName(url))
  if (!token) {
    throw new ApiError(401, 'UNAUTHORIZED', '请先登录')
  }

  const pepper = c.get('pepper')
  const tokenHash = await hashSessionToken(pepper, token)
  const result = await getSessionUser(db, tokenHash, nowIso())
  if (!result) {
    // 只回 401，不在这里清 Cookie：旧页面晚到的请求可能带着已经作废的旧凭证，
    // 若顺手清 Cookie，会把浏览器里刚登录的新凭证一起清掉。退出、改密码、
    // 恢复账号这些主动操作仍由各自路由负责清 Cookie。
    throw new ApiError(401, 'UNAUTHORIZED', '请先登录')
  }

  await touchSessionLastSeen(db, result.session.id, result.session.lastSeenAt)
  c.set('authUser', result.user)
  c.set('sessionId', result.session.id)
  await next()
}

/** 给以后的管理员接口用：普通用户 403。 */
export function requireAdmin(c: {
  get: (key: 'authUser') => AuthUser | undefined
}): void {
  const user = c.get('authUser')
  if (!user || user.role !== 'admin') {
    throw new ApiError(403, ERROR_CODES.FORBIDDEN, '没有权限')
  }
}

/** /api/admin/* 的统一守卫：先由 auth 中间件保证已登录（401），这里再查管理员（403）。 */
export const adminOnly: MiddlewareHandler = async (c, next) => {
  requireAdmin(c)
  await next()
}
