import { describe, expect, it } from 'vitest'
import { scopeHintText } from './calendarScope.ts'

describe('「删哪几次」「改哪几次」下面那行小字（02 第 9.4 节）', () => {
  it('删除三种范围', () => {
    expect(scopeHintText({ mode: 'delete', scope: 'one', date: '2026-12-06' })).toBe(
      '只删掉 12月6日 这一次，其他的不动',
    )
    expect(
      scopeHintText({ mode: 'delete', scope: 'after', date: '2026-12-06' }),
    ).toBe('从 12月6日 起都删掉，之前的不动')
    expect(scopeHintText({ mode: 'delete', scope: 'all', date: '2026-12-06' })).toBe(
      '每一次都删掉，以前的也算',
    )
  })

  it('修改三种范围', () => {
    expect(scopeHintText({ mode: 'edit', scope: 'one', date: '2026-12-06' })).toBe(
      '只改 12月6日 这一次，其他的不动',
    )
    expect(
      scopeHintText({ mode: 'edit', scope: 'after', date: '2026-12-06' }),
    ).toBe('从 12月6日 起都改，之前的不动')
    expect(scopeHintText({ mode: 'edit', scope: 'all', date: '2026-12-06' })).toBe(
      '每一次都改，以前的也算',
    )
  })

  it('多选星期几又改了日期时的补充说明', () => {
    const base = { mode: 'edit' as const, date: '2026-12-06', multiWeekday: true }
    expect(scopeHintText({ ...base, scope: 'after' })).toBe(
      '从 12月6日 起都改，之前的不动。日期只挪这一次',
    )
    expect(scopeHintText({ ...base, scope: 'all' })).toBe(
      '每一次都改，以前的也算。日期只挪这一次',
    )
    expect(scopeHintText({ ...base, scope: 'one' })).toBe(
      '只改 12月6日 这一次，其他的不动',
    )
    const dateOnly = { ...base, dateOnly: true }
    expect(scopeHintText({ ...dateOnly, scope: 'after' })).toBe(
      '日期只挪 12月6日 这一次，其他的不动',
    )
    expect(scopeHintText({ ...dateOnly, scope: 'all' })).toBe(
      '日期只挪 12月6日 这一次，其他的不动',
    )
    // 删除不受多选星期影响
    expect(
      scopeHintText({
        mode: 'delete',
        scope: 'all',
        date: '2026-12-06',
        multiWeekday: true,
        dateOnly: true,
      }),
    ).toBe('每一次都删掉，以前的也算')
  })
})
