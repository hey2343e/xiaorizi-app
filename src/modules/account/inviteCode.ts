// 邀请码注册：网址 # 后面的邀请码填进框，后面的尾巴不带，超长的截掉。
export const INVITE_INPUT_MAX_LENGTH = 32

/**
 * 从网址的 # 后面取邀请码那一段：
 * - 只看第一个 # 后面的内容，所以加在 # 前面的 ?from=… 不受影响；
 * - 按网址编码还原成文字（能和服务器那边一样认空格、横线、大小写）；
 * - 遇到 ?from=…、&… 或再一个 # 就截断，只留码；
 * - 最长留 INVITE_INPUT_MAX_LENGTH 个字符。
 */
export function inviteFromHash(hash: string): string {
  const input = typeof hash === 'string' ? hash : ''
  const hashIndex = input.indexOf('#')
  const raw = hashIndex >= 0 ? input.slice(hashIndex + 1) : input
  let text = raw
  try {
    text = decodeURIComponent(raw)
  } catch {
    // 不是合法的网址编码就原样当文字。
  }
  const tailIndex = text.search(/[?&#]/)
  if (tailIndex >= 0) text = text.slice(0, tailIndex)
  return text.slice(0, INVITE_INPUT_MAX_LENGTH)
}

/** 填的时候空格、横线都不管：只剩这些符号时算没填。 */
export function isInviteBlank(value: string): boolean {
  return value.replace(/[\s\-\u2010-\u2015\uFF0D]/g, '') === ''
}
