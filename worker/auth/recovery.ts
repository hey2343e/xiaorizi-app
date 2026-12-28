// 恢复码：生成 8 个互不相同的 8 位码，去易混字符，无取模偏差；
// 数据库只存 HMAC-SHA256(SESSION_PEPPER, "recovery:" + 用户 id + ":" + 规范化码)。
// 字母表、随机来源、规范化和展示格式与邀请码共用 oneTimeCode.ts。
import { hmacSha256Hex } from './crypto.ts'
import {
  ONE_TIME_CODE_ALPHABET,
  formatOneTimeCode,
  generateDistinctOneTimeCodes,
  normalizeOneTimeCode,
} from './oneTimeCode.ts'

export const RECOVERY_ALPHABET = ONE_TIME_CODE_ALPHABET
export const RECOVERY_CODE_COUNT = 8

/** 规范化恢复码：去空格、横线，转大写。0-09 用恢复码重设密码时也用它。 */
export function normalizeRecoveryCode(input: string): string {
  return normalizeOneTimeCode(input)
}

/** 生成 8 个互不相同的恢复码。 */
export function generateRecoveryCodes(): string[] {
  return generateDistinctOneTimeCodes(RECOVERY_CODE_COUNT)
}

/** 展示用：写成 XXXX-XXXX。 */
export function formatRecoveryCode(code: string): string {
  return formatOneTimeCode(code)
}

export async function hashRecoveryCode(
  pepper: string,
  userId: string,
  code: string,
): Promise<string> {
  return hmacSha256Hex(pepper, `recovery:${userId}:${normalizeRecoveryCode(code)}`)
}
