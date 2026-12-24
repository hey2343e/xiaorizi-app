// 密码哈希与校验：PBKDF2-SHA256，16 字节盐，32 字节结果，迭代次数存入 users。
import {
  bytesToHex,
  hexToBytes,
  pbkdf2Sha256,
  randomBytes,
  timingSafeEqualBytes,
} from './crypto.ts'

export const PBKDF2_ITERATIONS = 25000

const SALT_BYTES = 16
const HASH_BYTES = 32

/** 固定的假盐（全 0），用户名不存在时也照算一次，掩盖账号是否存在。 */
const FAKE_SALT = new Uint8Array(SALT_BYTES)

export interface PasswordHash {
  hash: string
  salt: string
  iterations: number
}

/** 先 NFC 规范化，不去空格。 */
function normalizePassword(password: string): string {
  return password.normalize('NFC')
}

export async function hashPassword(
  password: string,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<PasswordHash> {
  const salt = randomBytes(SALT_BYTES)
  const hash = await pbkdf2Sha256(
    normalizePassword(password),
    salt,
    iterations,
    HASH_BYTES,
  )
  return { hash: bytesToHex(hash), salt: bytesToHex(salt), iterations }
}

/**
 * 校验密码。任何异常（十六进制损坏、长度不符、迭代次数非法）都返回 false，
 * 不抛错；比较用固定时间比较。
 */
export async function verifyPassword(
  password: string,
  storedHash: string,
  storedSalt: string,
  iterations: number,
): Promise<boolean> {
  try {
    const expected = hexToBytes(storedHash)
    const salt = hexToBytes(storedSalt)
    if (salt.length !== SALT_BYTES || expected.length === 0) return false
    const actual = await pbkdf2Sha256(
      normalizePassword(password),
      salt,
      iterations,
      expected.length,
    )
    return timingSafeEqualBytes(actual, expected)
  } catch {
    return false
  }
}

/** 用户名不存在或格式不对时，做一次同样迭代次数的 PBKDF2（结果丢弃）。 */
export async function burnPbkdf2(): Promise<void> {
  await pbkdf2Sha256('', FAKE_SALT, PBKDF2_ITERATIONS, HASH_BYTES)
}
