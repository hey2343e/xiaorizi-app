// 页面里先按第 1 份的规则检查 SendKey 格式，不合格的不用发出去。
export const SENDKEY_ERRORS = {
  empty: '还没填 SendKey',
  max: '这是 Server酱 Max 的，发不到微信，要 SCT 开头的那种',
  shape: '不太像，SendKey 是 SCT 开头的一长串，重新复制一遍',
} as const

export function checkSendKey(raw: string): string | null {
  const key = typeof raw === 'string' ? raw.trim() : ''
  if (!key) return SENDKEY_ERRORS.empty
  if (/^(?:sctp|scx-)/i.test(key)) return SENDKEY_ERRORS.max
  if (
    !key.startsWith('SCT') ||
    key.length < 20 ||
    key.length > 128 ||
    !/^[A-Za-z0-9]+$/.test(key)
  ) {
    return SENDKEY_ERRORS.shape
  }
  return null
}
