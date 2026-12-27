import { describe, expect, it, vi } from 'vitest'
import { getEncryptionKey } from './secrets.ts'
import { decryptText, encryptText } from './crypto.ts'

// 假密钥：字面上就能看出不是真密钥，解码后是 32 字节。
const FAKE_KEY_BASE64 = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const CONTEXT = { userId: 'user-fake-1', purpose: 'push:serverchan' }
const OTHER_USER = { userId: 'user-fake-2', purpose: 'push:serverchan' }
const OTHER_PURPOSE = { userId: 'user-fake-1', purpose: 'push:clawbot' }
const PLAINTEXT = 'SCTFAKEKEYFORTEST0000'

// 固定钥匙、固定 IV（00 01 ... 0b）、固定附加数据算出来的已知答案。
// 以后改代码必须还能解开这一条，保证旧的加密数据不失效。
const KNOWN_TOKEN =
  'v1.AAECAwQFBgcICQoL.jFhila0Cc2FIZmlYr6pTPOZCxX0FtiHXiE4P872iVzWcjm1jfw'
const KNOWN_IV = Uint8Array.from({ length: 12 }, (_, index) => index)

async function fakeKey(): Promise<Uint8Array> {
  const key = getEncryptionKey({ ENCRYPTION_KEY: FAKE_KEY_BASE64 })
  if (!key) throw new Error('测试用假密钥应当能解析')
  return key
}

describe('getEncryptionKey 读取 ENCRYPTION_KEY', () => {
  it('合格的标准 base64 32 字节返回密钥字节', async () => {
    const key = getEncryptionKey({ ENCRYPTION_KEY: FAKE_KEY_BASE64 })
    expect(key).toBeInstanceOf(Uint8Array)
    expect(key?.length).toBe(32)
  })

  it('没配、空串、长度不对、不是 base64 都返回 null，不抛错', () => {
    const badValues: Array<string | undefined> = [
      undefined,
      '',
      'short',
      'A'.repeat(43),
      'A'.repeat(44),
      'A'.repeat(43) + '==',
      'A'.repeat(45),
      'FAKEKEYFORENCRYPTIONTEST0000000000000000000', // 少了 =
      'FAKEKEYFORENCRYPTIONTEST000000000000000000?=', // 非 base64 字符
      'FAKEKEYFORENCRYPTIONTEST0000000000000000-_=', // base64url 字符
      'FAKEKEYFORENCRYPTIONTEST0000000000000000000=\n',
    ]
    for (const value of badValues) {
      expect(() => getEncryptionKey({ ENCRYPTION_KEY: value }), String(value)).not.toThrow()
      expect(getEncryptionKey({ ENCRYPTION_KEY: value }), String(value)).toBeNull()
    }
    expect(getEncryptionKey({})).toBeNull()
  })
})

describe('encryptText / decryptText（AES-256-GCM）', () => {
  it('固定钥匙和 IV 的已知答案：能解开旧密文，也能算出同一条密文', async () => {
    const key = await fakeKey()
    expect(await decryptText(key, KNOWN_TOKEN, CONTEXT)).toBe(PLAINTEXT)
    expect(await encryptText(key, PLAINTEXT, CONTEXT, { iv: KNOWN_IV })).toBe(
      KNOWN_TOKEN,
    )
  })

  it('密文格式是 v1.<iv>.<密文>，两段都是 base64url', async () => {
    const key = await fakeKey()
    const token = await encryptText(key, PLAINTEXT, CONTEXT)
    expect(token).not.toBeNull()
    const parts = token!.split('.')
    expect(parts).toHaveLength(3)
    expect(parts[0]).toBe('v1')
    expect(parts[1]).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(parts[2]).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(parts[1]).not.toContain('=')
    expect(parts[2]).not.toContain('=')
  })

  it('同一段话加密两次不一样（每次随机 IV）', async () => {
    const key = await fakeKey()
    const first = await encryptText(key, PLAINTEXT, CONTEXT)
    const second = await encryptText(key, PLAINTEXT, CONTEXT)
    expect(first).not.toBeNull()
    expect(second).not.toBeNull()
    expect(first).not.toBe(second)
    expect(await decryptText(key, first!, CONTEXT)).toBe(PLAINTEXT)
    expect(await decryptText(key, second!, CONTEXT)).toBe(PLAINTEXT)
  })

  it('甲用户的密文放到乙用户名下解不开', async () => {
    const key = await fakeKey()
    const token = await encryptText(key, PLAINTEXT, CONTEXT)
    expect(await decryptText(key, token!, OTHER_USER)).toBeNull()
  })

  it('换个用途解不开', async () => {
    const key = await fakeKey()
    const token = await encryptText(key, PLAINTEXT, CONTEXT)
    expect(await decryptText(key, token!, OTHER_PURPOSE)).toBeNull()
  })

  it('改过密文里的一个字节解不开', async () => {
    const key = await fakeKey()
    const token = await encryptText(key, PLAINTEXT, CONTEXT)
    const parts = token!.split('.')
    const ciphertext = Uint8Array.from(
      atob(parts[2].replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (parts[2].length % 4)) % 4)),
      (char) => char.charCodeAt(0),
    )
    ciphertext[0] ^= 1
    let binary = ''
    for (const byte of ciphertext) binary += String.fromCharCode(byte)
    const changed = btoa(binary)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    const tampered = `${parts[0]}.${parts[1]}.${changed}`
    expect(await decryptText(key, tampered, CONTEXT)).toBeNull()
  })

  it('换了钥匙解不开', async () => {
    const key = await fakeKey()
    const token = await encryptText(key, PLAINTEXT, CONTEXT)
    const otherKey = new Uint8Array(32).fill(7)
    expect(await decryptText(otherKey, token!, CONTEXT)).toBeNull()
  })

  it('格式不对、版本不认识、空串、非字符串都返回 null，不抛错、不写日志', async () => {
    const key = await fakeKey()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
    const badTokens: unknown[] = [
      '',
      'v1',
      'v1.abc',
      'v1.abc.def.ghi',
      'v2.AAECAwQFBgcICQoL.jFhila0Cc2FIZmlYr6pTPOZCxX0FtiHXiE4P872iVzWcjm1jfw',
      'v1.AAECAwQFBgcICQoL',
      'v1.AAECAwQFBgcICQoL.',
      'v1..AAECAwQFBgcICQoL',
      'v1.AAECAwQFBgcICQo.jFhila0Cc2FIZmlYr6pTPOZCxX0FtiHXiE4P872iVzWcjm1jfw',
      'v1.AAECAwQFBgcICQoL.!notbase64!',
      'v1.AAECAwQFBgcICQoL.jFhila0Cc2FIZmlYr6pTPOZCxX0FtiHXiE4P872iVzWcjm1jfw=',
      null,
      42,
    ]
    for (const bad of badTokens) {
      await expect(decryptText(key, bad as string, CONTEXT), String(bad)).resolves.toBeNull()
    }
    expect(consoleError).not.toHaveBeenCalled()
    expect(consoleWarn).not.toHaveBeenCalled()
    expect(consoleLog).not.toHaveBeenCalled()
    consoleError.mockRestore()
    consoleWarn.mockRestore()
    consoleLog.mockRestore()
  })

  it('密钥长度不对、IV 长度不对时加密返回 null，不抛错', async () => {
    expect(await encryptText(new Uint8Array(31), PLAINTEXT, CONTEXT)).toBeNull()
    expect(
      await encryptText(await fakeKey(), PLAINTEXT, CONTEXT, {
        iv: new Uint8Array(11),
      }),
    ).toBeNull()
    expect(await decryptText(new Uint8Array(16), KNOWN_TOKEN, CONTEXT)).toBeNull()
  })
})
