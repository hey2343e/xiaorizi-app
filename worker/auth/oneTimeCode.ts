// 一次性码（恢复码、邀请码）共用的字母表、随机来源、规范化与展示格式。
// 去掉 0 O 1 I L U 后：22 个字母 + 8 个数字 = 30 个字符。
import { randomBytes } from './crypto.ts'

export const ONE_TIME_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'
export const ONE_TIME_CODE_LENGTH = 8

/**
 * 规范化一次性码：去掉空格、横线（含全角横线、各种破折号），转大写。
 * 注册邀请码与用恢复码重设密码共用这一份规则。
 */
export function normalizeOneTimeCode(input: string): string {
  return input
    .replace(/[\s\-\u2010-\u2015\uFF0D]/g, '')
    .toUpperCase()
}

/** 无取模偏差：拒绝 >=240 的字节（240 是 30 的最大整数倍），其余 % 30。 */
function randomIndex(): number {
  for (;;) {
    const bytes = randomBytes(1)
    if (bytes[0] < 240) return bytes[0] % ONE_TIME_CODE_ALPHABET.length
  }
}

export function generateOneTimeCode(): string {
  let code = ''
  for (let i = 0; i < ONE_TIME_CODE_LENGTH; i++) {
    code += ONE_TIME_CODE_ALPHABET[randomIndex()]
  }
  return code
}

/** 生成 count 个互不相同的码。 */
export function generateDistinctOneTimeCodes(count: number): string[] {
  const codes = new Set<string>()
  while (codes.size < count) codes.add(generateOneTimeCode())
  return [...codes]
}

/** 展示用：写成 XXXX-XXXX。 */
export function formatOneTimeCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`
}
