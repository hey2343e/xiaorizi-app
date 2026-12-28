import { describe, expect, it } from 'vitest'
import {
  inviteFromHash,
  INVITE_INPUT_MAX_LENGTH,
  isInviteBlank,
} from './inviteCode'

describe('邀请码链接 # 后面的内容', () => {
  it('只当文字填进框，超长的截掉', () => {
    expect(inviteFromHash('#R6KW-3TYP')).toBe('R6KW-3TYP')
    expect(inviteFromHash('R6KW-3TYP')).toBe('R6KW-3TYP')
    const long = 'A'.repeat(200)
    expect(inviteFromHash(`#${long}`)).toBe(
      long.slice(0, INVITE_INPUT_MAX_LENGTH),
    )
    expect(inviteFromHash(`#${long}`).length).toBe(INVITE_INPUT_MAX_LENGTH)
    expect(inviteFromHash('#r6kw%203typ')).toBe('r6kw 3typ')
    expect(inviteFromHash('#100%')).toBe('100%')
  })

  it('?from=…、&…、再一个 # 的尾巴都不带；# 前面的 ?from=… 照样认得出', () => {
    expect(inviteFromHash('#R6KW-3TYP?from=wechat')).toBe('R6KW-3TYP')
    expect(inviteFromHash('#R6KW-3TYP?from=wechat&scene=1')).toBe(
      'R6KW-3TYP',
    )
    expect(inviteFromHash('#R6KW-3TYP&from=wechat')).toBe('R6KW-3TYP')
    expect(inviteFromHash('#R6KW-3TYP#frag')).toBe('R6KW-3TYP')
    expect(inviteFromHash('#R6KW-3TYP?from=wechat#frag')).toBe('R6KW-3TYP')
    expect(inviteFromHash('?from=wechat#R6KW-3TYP')).toBe('R6KW-3TYP')
    expect(inviteFromHash('?from=wechat&scene=1#R6KW-3TYP')).toBe(
      'R6KW-3TYP',
    )
    expect(
      inviteFromHash('https://example.test/register?from=wechat#R6KW-3TYP'),
    ).toBe('R6KW-3TYP')
    expect(inviteFromHash('R6KW-3TYP?from=wechat')).toBe('R6KW-3TYP')
    expect(inviteFromHash('#R6KW-3TYP%3Ffrom%3Dwechat')).toBe('R6KW-3TYP')
    expect(inviteFromHash('#r6kw%203typ?from=wechat')).toBe('r6kw 3typ')
  })

  it('空格、横线都不算填了内容', () => {
    expect(isInviteBlank('   ')).toBe(true)
    expect(isInviteBlank(' - — ')).toBe(true)
    expect(isInviteBlank('R6KW-3TYP')).toBe(false)
    expect(isInviteBlank('r6kw 3typ')).toBe(false)
  })
})
