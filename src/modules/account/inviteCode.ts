// 邀请码注册：网址 # 后面的内容只当文字填进框，超长的截掉。
export const INVITE_INPUT_MAX_LENGTH = 32

/** 去掉开头的 #（如果有），按网址编码还原成文字，再取前 INVITE_INPUT_MAX_LENGTH 个字符。 */
export function inviteFromHash(hash: string): string {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash
  let text = raw
  try {
    text = decodeURIComponent(raw)
  } catch {
    // 不是合法的网址编码就原样当文字。
  }
  return text.slice(0, INVITE_INPUT_MAX_LENGTH)
}

/** 填的时候空格、横线都不管：只剩这些符号时算没填。 */
export function isInviteBlank(value: string): boolean {
  return value.replace(/[\s\-\u2010-\u2015\uFF0D]/g, '') === ''
}
