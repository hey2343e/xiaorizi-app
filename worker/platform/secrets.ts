// 唯一允许读取 SESSION_PEPPER、SETUP_TOKEN、ENCRYPTION_KEY、
// ASSISTANT_SEND_URL / ASSISTANT_SEND_KEY 的地方。
// 其余代码只能通过这里拿密钥；ESLint 的 platform-boundary 会拦住别处的
// env.SESSION_PEPPER / env.SETUP_TOKEN / env.ENCRYPTION_KEY
// / env.ASSISTANT_SEND_URL / env.ASSISTANT_SEND_KEY（含解构、变量键等写法）。

export const SESSION_PEPPER_MIN_LENGTH = 32
export const SETUP_TOKEN_MIN_LENGTH = 16
export const ASSISTANT_SEND_KEY_MIN_LENGTH = 16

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


export interface AssistantPushConfig {
  url: string
  key: string
}

/**
 * ASSISTANT_SEND_URL：微信助理代发接口的完整 https 网址。
 * 缺省、不是 https、带用户名密码或格式不对都返回 null。
 */
export function getAssistantSendUrl(
  env: Pick<Env, 'ASSISTANT_SEND_URL'>,
): string | null {
  const raw = env.ASSISTANT_SEND_URL
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length === 0 || /\s/.test(trimmed)) return null
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  if (url.username !== '' || url.password !== '') return null
  if (url.hostname.length === 0) return null
  return url.toString()
}

/**
 * ASSISTANT_SEND_KEY：微信助理代发的密钥，至少 16 个字符。
 * 缺省、不是字符串或太短返回 null。
 */
export function getAssistantSendKey(
  env: Pick<Env, 'ASSISTANT_SEND_KEY'>,
): string | null {
  const raw = env.ASSISTANT_SEND_KEY
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length < ASSISTANT_SEND_KEY_MIN_LENGTH) return null
  return trimmed
}

/** 两个密钥都配好才返回配置；缺一个或校验不过都当成没配。 */
export function getAssistantConfig(
  env: Pick<Env, 'ASSISTANT_SEND_URL' | 'ASSISTANT_SEND_KEY'>,
): AssistantPushConfig | null {
  const url = getAssistantSendUrl(env)
  if (url === null) return null
  const key = getAssistantSendKey(env)
  if (key === null) return null
  return { url, key }
}
