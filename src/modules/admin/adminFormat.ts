// 「邀请码和用户」页的日期写法：一律按手机当地时间，不是今年的带上年份。

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function validDate(iso: string): Date | null {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

/** 例：12月26日；不是今年的写 2025年12月26日。 */
export function formatLocalDate(iso: string, now: Date): string {
  const date = validDate(iso)
  if (!date) return ''
  const year =
    date.getFullYear() === now.getFullYear()
      ? ''
      : `${date.getFullYear()}年`
  return `${year}${date.getMonth() + 1}月${date.getDate()}日`
}

/** 例：12月26日 20:41；不是今年的写 2025年12月26日 20:41。 */
export function formatLocalDateTime(iso: string, now: Date): string {
  const date = validDate(iso)
  if (!date) return ''
  return `${formatLocalDate(iso, now)} ${pad2(date.getHours())}:${pad2(
    date.getMinutes(),
  )}`
}

export function inviteExpiryText(expiresAt: string, now: Date): string {
  return `${formatLocalDateTime(expiresAt, now)} 前有效，只能用一次`
}

export function inviteListSubtitle(
  createdAt: string,
  expiresAt: string,
  now: Date,
): string {
  return `${formatLocalDateTime(createdAt, now)} 生成，${formatLocalDate(
    expiresAt,
    now,
  )}前有效`
}

export function inviteCreatedText(createdAt: string, now: Date): string {
  return `${formatLocalDateTime(createdAt, now)} 生成`
}

export function userRegisteredText(createdAt: string, now: Date): string {
  return `${formatLocalDate(createdAt, now)} 注册`
}

export function inviteShareText(
  code: string,
  expiresAt: string,
  origin: string,
  now: Date,
): string {
  return [
    `小日子的邀请码：${code}`,
    `点这里注册：${origin}/register#${code}`,
    `${inviteExpiryText(expiresAt, now)}。`,
  ].join('\n')
}

export function resetShareText(
  username: string,
  recoveryCode: string,
  origin: string,
): string {
  return [
    '小日子的密码重置好了。',
    `打开 ${origin}/recover`,
    `用户名：${username}`,
    `恢复码：${recoveryCode}`,
    '填好就能设新密码，恢复码只能用一次。',
  ].join('\n')
}
