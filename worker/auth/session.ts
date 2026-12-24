// 会话令牌与 Cookie。令牌 32 字节随机 base64url；数据库只存
// HMAC-SHA256(SESSION_PEPPER, "session:" + 令牌)。
import { bytesToBase64Url, hmacSha256Hex, randomBytes } from './crypto.ts'

export const SESSION_COOKIE_PROD = '__Host-xrz_session'
export const SESSION_COOKIE_LOCAL = 'xrz_session'
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60
const TOKEN_BYTES = 32

export function generateSessionToken(): string {
  return bytesToBase64Url(randomBytes(TOKEN_BYTES))
}

export async function hashSessionToken(
  pepper: string,
  token: string,
): Promise<string> {
  return hmacSha256Hex(pepper, `session:${token}`)
}

/** 只有 http 且主机是 localhost / 127.0.0.1 时算本机开发。 */
export function isLocalHost(url: URL): boolean {
  return (
    url.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
  )
}

/** 读取时只认对应环境的那个 Cookie 名。 */
export function sessionCookieName(url: URL): string {
  return isLocalHost(url) ? SESSION_COOKIE_LOCAL : SESSION_COOKIE_PROD
}

export function setSessionCookie(
  headers: Headers,
  url: URL,
  token: string,
  maxAge: number = SESSION_MAX_AGE_SECONDS,
): void {
  const local = isLocalHost(url)
  const parts = [
    `${local ? SESSION_COOKIE_LOCAL : SESSION_COOKIE_PROD}=${token}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAge}`,
  ]
  // 线上（https 或非本机主机）带 Secure；本机开发不带，否则 Safari 不收。
  if (!local) parts.push('Secure')
  headers.append('Set-Cookie', parts.join('; '))
}

export function clearSessionCookie(headers: Headers, url: URL): void {
  const local = isLocalHost(url)
  const name = local ? SESSION_COOKIE_LOCAL : SESSION_COOKIE_PROD
  const parts = [`${name}=`, 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=0']
  if (!local) parts.push('Secure')
  headers.append('Set-Cookie', parts.join('; '))
}
