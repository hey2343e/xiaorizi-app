// 恢复码：生成 8 个互不相同的 8 位码，去易混字符，无取模偏差；
// 数据库只存 HMAC-SHA256(SESSION_PEPPER, "recovery:" + 用户 id + ":" + 规范化码)。
import { hmacSha256Hex } from './crypto.ts'

// 去掉 0 O 1 I L U 后：22 个字母 + 8 个数字 = 30 个字符。
export const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'

const CODE_LENGTH = 8
export const RECOVERY_CODE_COUNT = 8

/** 规范化恢复码：去空格、横线，转大写。0-09 用恢复码重设密码时也用它。 */
export function normalizeRecoveryCode(input: string): string {
  return input.replace(/[\s-]/g, '').toUpperCase()
}

/** 无取模偏差：拒绝 >=240 的字节（240 是 30 的最大整数倍），其余 % 30。 */
function randomIndex(): number {
  const bytes = new Uint8Array(1)
  for (;;) {
    crypto.getRandomValues(bytes)
    if (bytes[0] < 240) return bytes[0] % RECOVERY_ALPHABET.length
  }
}

function generateCode(): string {
  let code = ''
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += RECOVERY_ALPHABET[randomIndex()]
  }
  return code
}

/** 生成 8 个互不相同的恢复码。 */
export function generateRecoveryCodes(): string[] {
  const codes = new Set<string>()
  while (codes.size < RECOVERY_CODE_COUNT) codes.add(generateCode())
  return [...codes]
}

/** 展示用：写成 XXXX-XXXX。 */
export function formatRecoveryCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`
}

export async function hashRecoveryCode(
  pepper: string,
  userId: string,
  code: string,
): Promise<string> {
  return hmacSha256Hex(pepper, `recovery:${userId}:${normalizeRecoveryCode(code)}`)
}
