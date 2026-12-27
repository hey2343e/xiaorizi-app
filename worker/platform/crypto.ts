// 敏感值加解密：AES-256-GCM，每次随机 12 字节 IV。
// 存储格式：v1.<iv>.<密文>（两段都是 base64url，不含 =）。
// 密钥只通过 platform/secrets.ts 的 getEncryptionKey 读取。
// 任何解不开的情况都返回 null，不抛错、不写日志。

const KEY_LENGTH = 32
const IV_LENGTH = 12
const FORMAT_VERSION = 'v1'
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/

export interface PreparedEncryptionKey {
  readonly cryptoKey: CryptoKey
}

export type EncryptionKeyLike = Uint8Array | PreparedEncryptionKey

export interface EncryptionContext {
  /** 这份密文归哪个用户用 */
  userId: string
  /** 用途，例如 push:serverchan、push:clawbot */
  purpose: string
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlToBytes(value: string): Uint8Array | null {
  if (!value || !BASE64URL_PATTERN.test(value)) return null
  // base64url 的长度模 4 不能是 1
  if (value.length % 4 === 1) return null
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  try {
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    // 再编码一次，挡住不规范的填充位写法
    if (bytesToBase64Url(bytes) !== value) return null
    return bytes
  } catch {
    return null
  }
}

function encodeContext(context: EncryptionContext): Uint8Array {
  // 用 JSON 数组做附加数据，避免用户编号和用途拼起来产生歧义。
  return new TextEncoder().encode(
    JSON.stringify([FORMAT_VERSION, context.userId, context.purpose]),
  )
}

function isValidKey(key: Uint8Array): boolean {
  return key instanceof Uint8Array && key.length === KEY_LENGTH
}

/**
 * 先把密钥导入成 CryptoKey，之后可以反复加解密。
 * 不合法或导入失败返回 null，不抛错。一次运行里只导入一次，避免每次解密都
 * 重新 importKey；调用方自己保存，不要放进全局变量。
 */
export async function importEncryptionKey(
  key: Uint8Array,
): Promise<PreparedEncryptionKey | null> {
  try {
    if (!isValidKey(key)) return null
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      key,
      { name: 'AES-GCM' },
      false,
      ['encrypt', 'decrypt'],
    )
    return { cryptoKey }
  } catch {
    return null
  }
}

async function resolveCryptoKey(
  key: EncryptionKeyLike,
): Promise<CryptoKey | null> {
  if (key instanceof Uint8Array) {
    if (!isValidKey(key)) return null
    return crypto.subtle.importKey('raw', key, { name: 'AES-GCM' }, false, [
      'encrypt',
      'decrypt',
    ])
  }
  if (typeof key === 'object' && key !== null) {
    const candidate = (key as PreparedEncryptionKey).cryptoKey
    if (candidate) return candidate
  }
  return null
}

/**
 * 加密一段文字。context 会作为 AES-GCM 的附加数据参与认证，
 * 换用户或换用途都解不开。
 * 正式调用不要传 options.iv（测试才固定 IV）。
 * 密钥/IV 不合法时返回 null，不抛错。
 */
export async function encryptText(
  key: EncryptionKeyLike,
  plaintext: string,
  context: EncryptionContext,
  options?: { iv?: Uint8Array },
): Promise<string | null> {
  try {
    const iv = options?.iv ?? crypto.getRandomValues(new Uint8Array(IV_LENGTH))
    if (!(iv instanceof Uint8Array) || iv.length !== IV_LENGTH) return null
    const cryptoKey = await resolveCryptoKey(key)
    if (!cryptoKey) return null
    const ciphertext = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: encodeContext(context),
        tagLength: 128,
      },
      cryptoKey,
      new TextEncoder().encode(plaintext),
    )
    return `${FORMAT_VERSION}.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(ciphertext))}`
  } catch {
    return null
  }
}

/**
 * 解密 `v1.<iv>.<密文>`。
 * 改过字节、换密钥、换用户/用途、格式不对、版本不认识，一律返回 null，
 * 不抛错、不写日志。
 */
export async function decryptText(
  key: EncryptionKeyLike,
  encrypted: string,
  context: EncryptionContext,
): Promise<string | null> {
  try {
    if (typeof encrypted !== 'string') return null
    const parts = encrypted.split('.')
    if (parts.length !== 3) return null
    const [version, ivText, ciphertextText] = parts
    if (version !== FORMAT_VERSION) return null
    const iv = base64UrlToBytes(ivText)
    if (!iv || iv.length !== IV_LENGTH) return null
    const ciphertext = base64UrlToBytes(ciphertextText)
    if (!ciphertext || ciphertext.length < 16) return null
    const cryptoKey = await resolveCryptoKey(key)
    if (!cryptoKey) return null
    const plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: encodeContext(context),
        tagLength: 128,
      },
      cryptoKey,
      ciphertext,
    )
    return new TextDecoder('utf-8', { fatal: true }).decode(plaintext)
  } catch {
    return null
  }
}
