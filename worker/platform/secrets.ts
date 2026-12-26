// 唯一允许读取 SESSION_PEPPER、SETUP_TOKEN、ENCRYPTION_KEY 的地方。
// 其余代码只能通过这里拿密钥；ESLint 的 platform-boundary 会拦住别处的
// env.SESSION_PEPPER / env.SETUP_TOKEN / env.ENCRYPTION_KEY（含解构、变量键等写法）。

export const SESSION_PEPPER_MIN_LENGTH = 32
export const SETUP_TOKEN_MIN_LENGTH = 16

/** SESSION_PEPPER：会话令牌与恢复码的哈希附加值。缺省或过短返回 null。 */
export function getSessionPepper(
  env: Pick<Env, 'SESSION_PEPPER'>,
): string | null {
  const value = env.SESSION_PEPPER
  if (!value || value.length < SESSION_PEPPER_MIN_LENGTH) return null
  return value
}

/** SETUP_TOKEN：初始化口令。缺省或过短返回 null。 */
export function getSetupToken(env: Pick<Env, 'SETUP_TOKEN'>): string | null {
  const value = env.SETUP_TOKEN
  if (!value || value.length < SETUP_TOKEN_MIN_LENGTH) return null
  return value
}

const BASE64_STANDARD_32_BYTES = /^[A-Za-z0-9+/]{43}=$/

/**
 * ENCRYPTION_KEY：base64 的 32 字节，用于 AES-256-GCM。
 * 没配、长度不对或不是 base64 都返回 null，不抛带内容的错。
 */
export function getEncryptionKey(
  env: Pick<Env, 'ENCRYPTION_KEY'>,
): Uint8Array | null {
  const raw = env.ENCRYPTION_KEY
  if (typeof raw !== 'string' || raw.length !== 44) return null
  if (!BASE64_STANDARD_32_BYTES.test(raw)) return null
  try {
    const binary = atob(raw)
    if (binary.length !== 32) return null
    const bytes = new Uint8Array(32)
    for (let i = 0; i < 32; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    return bytes
  } catch {
    return null
  }
}
