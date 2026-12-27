import { describe, expect, it } from 'vitest'
import { recurrenceText } from './recurrenceText.ts'
import type { RecurrenceOption } from './recurrence.ts'

describe('重复选项的文字', () => {
  const date = '2026-12-15'

  it('预设选项', () => {
    expect(recurrenceText(date, { type: 'none' })).toBe('不重复')
    expect(recurrenceText(date, { type: 'daily' })).toBe('每天')
    expect(recurrenceText(date, { type: 'workday' })).toBe(
      '每个工作日（周一到周五）',
    )
    expect(recurrenceText(date, { type: 'weekly' })).toBe('每周（周二）')
    expect(recurrenceText(date, { type: 'monthly' })).toBe('每月（15日）')
    expect(recurrenceText(date, { type: 'yearly' })).toBe(
      '每年（12月15日）',
    )
  })

  it('每月、每年可以带原规则的几号', () => {
    expect(
      recurrenceText('2026-02-28', { type: 'monthly', monthday: 31 }),
    ).toBe('每月（31日）')
    expect(
      recurrenceText('2026-12-15', { type: 'yearly', monthday: 24 }),
    ).toBe('每年（12月24日）')
  })

  it('自定义按天、周、月、年写全', () => {
    expect(
      recurrenceText(date, {
        type: 'custom',
        n: 1,
        unit: 'day',
        end: { type: 'never' },
      }),
    ).toBe('每天')
    expect(
      recurrenceText(date, {
        type: 'custom',
        n: 2,
        unit: 'day',
        end: { type: 'never' },
      }),
    ).toBe('每 2 天')
    expect(
      recurrenceText(date, {
        type: 'custom',
        n: 2,
        unit: 'week',
        weekdays: ['TH', 'TU'],
        end: { type: 'never' },
      }),
    ).toBe('每 2 周（周二、周四）')
    expect(
      recurrenceText(date, {
        type: 'custom',
        n: 1,
        unit: 'month',
        end: { type: 'never' },
      }),
    ).toBe('每月（15日）')
    expect(
      recurrenceText(date, {
        type: 'custom',
        n: 2,
        unit: 'month',
        monthday: 31,
        end: { type: 'never' },
      }),
    ).toBe('每 2 个月（31日）')
  })

  it('七个星期几写每一天', () => {
    expect(
      recurrenceText(date, {
        type: 'custom',
        n: 1,
        unit: 'week',
        weekdays: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'],
        end: { type: 'never' },
      }),
    ).toBe('每周（每一天）')
  })

  it('长文字带结束日期或次数，跨年时写年份', () => {
    expect(
      recurrenceText(date, {
        type: 'custom',
        n: 2,
        unit: 'week',
        weekdays: ['TH'],
        end: { type: 'until', date: '2026-12-31' },
      }, { long: true }),
    ).toBe('每 2 周（周四），到 12月31日 周四')
    expect(
      recurrenceText(date, {
        type: 'custom',
        n: 2,
        unit: 'week',
        weekdays: ['TH'],
        end: { type: 'until', date: '2027-03-24' },
      }, { long: true }),
    ).toBe('每 2 周（周四），到 2027年3月24日 周三')
    expect(
      recurrenceText(date, {
        type: 'custom',
        n: 2,
        unit: 'week',
        weekdays: ['TH'],
        end: { type: 'count', count: 3 },
      }, { long: true }),
    ).toBe('每 2 周（周四），一共 3 次')
    expect(
      recurrenceText(date, {
        type: 'custom',
        n: 2,
        unit: 'week',
        weekdays: ['TH'],
        end: { type: 'never' },
      }, { long: true }),
    ).toBe('每 2 周（周四）')
  })

  it('短文字不带结束条件', () => {
    const option: RecurrenceOption = {
      type: 'custom',
      n: 2,
      unit: 'week',
      weekdays: ['TH'],
      end: { type: 'count', count: 3 },
    }
    expect(recurrenceText(date, option)).toBe('每 2 周（周四）')
    expect(recurrenceText(date, option, { long: true })).toBe(
      '每 2 周（周四），一共 3 次',
    )
  })
})
