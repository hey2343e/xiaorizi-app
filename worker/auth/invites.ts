// 邀请码：与恢复码共用同一套 8 位字母表、随机来源、规范化和 XXXX-XXXX 展示；
// 数据库只存 HMAC-SHA256(SESSION_PEPPER, "invite:" + 规范化码)，
// 前缀与恢复码不同，两边的哈希不能混用。
import { hmacSha256Hex } from './crypto.ts'
import {
  formatOneTimeCode,
  generateOneTimeCode,
  normalizeOneTimeCode,
} from './oneTimeCode.ts'

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

export function normalizeInviteCode(input: string): string {
  return normalizeOneTimeCode(input)
}

export function generateInviteCode(): string {
  return generateOneTimeCode()
}

export function formatInviteCode(code: string): string {
  return formatOneTimeCode(code)
}

export async function hashInviteCode(
  pepper: string,
  code: string,
): Promise<string> {
  return hmacSha256Hex(pepper, `invite:${normalizeInviteCode(code)}`)
}
