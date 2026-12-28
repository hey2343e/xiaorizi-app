import { describe, expect, it } from 'vitest'
import {
  formatLocalDate,
  formatLocalDateTime,
  inviteExpiryText,
  inviteListSubtitle,
  inviteShareText,
  resetShareText,
  userRegisteredText,
} from './adminFormat'

function localIso(
  year: number,
  month: number,
  day: number,
  hour = 12,
  minute = 0,
): string {
  return new Date(year, month - 1, day, hour, minute).toISOString()
}

describe('管理员页的日期和复制文案', () => {
  const now = new Date(2026, 11, 28, 15, 20)

  it('当地的日期和钟点；不是今年的带上年份', () => {
    expect(formatLocalDateTime(localIso(2026, 12, 26, 20, 41), now)).toBe(
      '12月26日 20:41',
    )
    expect(formatLocalDateTime(localIso(2025, 12, 30, 8, 5), now)).toBe(
      '2025年12月30日 08:05',
    )
    expect(formatLocalDate(localIso(2026, 1, 2, 0, 0), now)).toBe('1月2日')
    expect(formatLocalDate(localIso(2027, 1, 2, 0, 0), now)).toBe(
      '2027年1月2日',
    )
  })

  it('邀请码卡片、列表和复制整段话', () => {
    const expires = localIso(2026, 1, 4, 15, 20)
    expect(inviteExpiryText(expires, now)).toBe(
      '1月4日 15:20 前有效，只能用一次',
    )
    expect(
      inviteListSubtitle(localIso(2026, 12, 26, 20, 41), expires, now),
    ).toBe('12月26日 20:41 生成，1月4日前有效')
    expect(
      inviteShareText('R6KW-3TYP', expires, 'https://example.test', now),
    ).toBe(
      '小日子的邀请码：R6KW-3TYP\n' +
        '点这里注册：https://example.test/register#R6KW-3TYP\n' +
        '1月4日 15:20 前有效，只能用一次。',
    )
  })

  it('朋友注册日期和重置密码整段话', () => {
    expect(userRegisteredText(localIso(2026, 12, 20, 9, 0), now)).toBe(
      '12月20日 注册',
    )
    expect(
      resetShareText('dandan', 'H4NB-8QXD', 'https://example.test'),
    ).toBe(
      '小日子的密码重置好了。\n' +
        '打开 https://example.test/recover\n' +
        '用户名：dandan\n' +
        '恢复码：H4NB-8QXD\n' +
        '填好就能设新密码，恢复码只能用一次。',
    )
  })
})
