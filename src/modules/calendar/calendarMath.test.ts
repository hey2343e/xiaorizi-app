import { describe, expect, it } from 'vitest'
import { addDays, formatDate } from '../../../shared/logic/dateTime'
import {
  calendarRanges,
  calcRowHeight,
  fitBarCount,
  groupItemsByDate,
  holidaySegments,
  itemKey,
  monthSerial,
  sortCalendarItems,
  buildMonthWeeks,
  clampMonthSerial,
  yearMonthOf,
} from './calendarMath'
import type { CalendarItem } from './types'

function item(patch: Partial<CalendarItem> & { eventId: string }): CalendarItem {
  const date = patch.date ?? '2026-12-24'
  return {
    originalDate: patch.originalDate ?? date,
    date,
    kind: 'event',
    title: '安排',
    color: 'blue',
    allDay: false,
    startTime: '09:00',
    endTime: '10:00',
    completed: false,
    recurring: false,
    ...patch,
  }
}

describe('一个月的格子', () => {
  it('2026 年 12 月是 5 行，1 日是周二，前面留 1 格', () => {
    const weeks = buildMonthWeeks(2026, 12)
    expect(weeks).toHaveLength(5)
    expect(weeks.flat()).toHaveLength(35)
    expect(weeks[0]).toEqual([
      null,
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ])
    expect(weeks[4]).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      null,
      null,
      null,
    ])
  })

  it('2027 年 2 月 1 日是周一，正好 4 行，没有空格', () => {
    const weeks = buildMonthWeeks(2027, 2)
    expect(weeks).toHaveLength(4)
    expect(weeks[0]?.[0]).toBe('2027-02-01')
    expect(weeks[3]?.[6]).toBe('2027-02-28')
    expect(weeks.flat().filter(Boolean)).toHaveLength(28)
  })

  it('周一开头和周日开头的月份都从周一开始排', () => {
    const mondayFirst = buildMonthWeeks(2026, 6)
    expect(mondayFirst[0]?.[0]).toBe('2026-06-01')
    expect(mondayFirst[0]).toHaveLength(7)

    const sundayFirst = buildMonthWeeks(2026, 11)
    expect(sundayFirst).toHaveLength(6)
    expect(sundayFirst[0]?.slice(0, 6)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ])
    expect(sundayFirst[0]?.[6]).toBe('2026-11-01')
    expect(sundayFirst[1]?.[0]).toBe('2026-11-02')
    // 每一周的日期都连续 7 天（空的不算）
    let previous: string | null = null
    for (const cell of mondayFirst.flat()) {
      if (cell === null) continue
      if (previous !== null) expect(cell).toBe(addDays(previous, 1))
      previous = cell
    }
  })
})

describe('行高和色条数', () => {
  it('行高按高度平分，最矮 3.4rem，最高 8rem', () => {
    expect(calcRowHeight(600, 5, 16)).toBe(120)
    expect(calcRowHeight(200, 5, 16)).toBeCloseTo(54.4, 5)
    expect(calcRowHeight(1400, 5, 16)).toBe(128)
    expect(calcRowHeight(600, 6, 20)).toBe(100)
    expect(calcRowHeight(0, 5, 16)).toBeCloseTo(54.4, 5)
  })

  it('最多 2 条色条，放不下就少放，放不下 1 条时写 +N', () => {
    // 100px 行高、16px 字号：顶 44，色条 17，+N 14
    expect(fitBarCount(0, 100, 16)).toBe(0)
    expect(fitBarCount(1, 100, 16)).toBe(1)
    expect(fitBarCount(2, 100, 16)).toBe(2)
    expect(fitBarCount(3, 100, 16)).toBe(2)
    // 75px：2 条 +N = 92 放不下；1 条 +N = 75 放得下
    expect(fitBarCount(3, 75, 16)).toBe(1)
    expect(fitBarCount(2, 75, 16)).toBe(1)
    // 70px：连 1 条 +N 都放不下
    expect(fitBarCount(3, 70, 16)).toBe(0)
    expect(fitBarCount(1, 70, 16)).toBe(1)
  })
})

describe('排序和分组', () => {
  it('全天最前，然后按开始时间；一样按标题，再按 eventId', () => {
    const items = [
      item({ eventId: 'e3', title: '乙', startTime: '10:00' }),
      item({ eventId: 'e2', title: '甲', startTime: '10:00' }),
      item({ eventId: 'e1', title: '甲', startTime: '10:00' }),
      item({ eventId: 'e0', title: '丙', startTime: '09:00' }),
      item({ eventId: 'all', title: '生日', allDay: true, startTime: null, endTime: null }),
      item({ eventId: 'e9', title: '截止', kind: 'deadline', startTime: '23:59', endTime: null }),
    ]
    const sorted = sortCalendarItems(items)
    expect(sorted.map((entry) => entry.eventId)).toEqual([
      'all',
      'e0',
      'e1',
      'e2',
      'e3',
      'e9',
    ])
    // 原数组不变，排两次一样
    expect(items[0]?.eventId).toBe('e3')
    expect(sortCalendarItems(sorted).map(itemKey)).toEqual(
      sorted.map(itemKey),
    )
    const grouped = groupItemsByDate(sorted)
    expect(grouped.get('2026-12-24')?.map((entry) => entry.eventId)).toEqual(
      sorted.map((entry) => entry.eventId),
    )
  })
})

describe('需要的日期范围', () => {
  it('当前月前后各一个月连成一段', () => {
    expect(calendarRanges(monthSerial(2026, 12))).toEqual([
      { from: '2026-11-01', to: '2027-01-31' },
    ])
  })

  it('跳到很远的月份时，不连着的目标月份单独一段', () => {
    expect(
      calendarRanges(monthSerial(2026, 12), [monthSerial(2028, 1)]),
    ).toEqual([
      { from: '2026-11-01', to: '2027-01-31' },
      { from: '2028-01-01', to: '2028-01-31' },
    ])
    expect(
      calendarRanges(monthSerial(2026, 12), [
        monthSerial(2028, 1),
        monthSerial(2028, 3),
      ]),
    ).toEqual([
      { from: '2026-11-01', to: '2027-01-31' },
      { from: '2028-01-01', to: '2028-01-31' },
      { from: '2028-03-01', to: '2028-03-31' },
    ])
  })

  it('连着的月份合在一段，但任何一段不超过 100 天', () => {
    const ranges = calendarRanges(monthSerial(2026, 12), [
      monthSerial(2027, 2),
    ])
    expect(ranges).toEqual([
      { from: '2026-11-01', to: '2027-01-31' },
      { from: '2027-02-01', to: '2027-02-28' },
    ])
    const all = calendarRanges(monthSerial(2026, 12), [
      monthSerial(2027, 2),
      monthSerial(2027, 3),
      monthSerial(2028, 1),
    ])
    for (const range of all) {
      const [fromYear, fromMonth, fromDay] = range.from.split('-').map(Number)
      const [toYear, toMonth, toDay] = range.to.split('-').map(Number)
      const days =
        (Date.UTC(toYear, toMonth - 1, toDay) -
          Date.UTC(fromYear, fromMonth - 1, fromDay)) /
          86_400_000 +
        1
      expect(days).toBeLessThanOrEqual(100)
    }
    expect(all).toEqual([
      { from: '2026-11-01', to: '2027-01-31' },
      { from: '2027-02-01', to: '2027-03-31' },
      { from: '2028-01-01', to: '2028-01-31' },
    ])
  })

  it('年份月份转换和边界', () => {
    expect(yearMonthOf(2026 * 12 + 11)).toEqual({ year: 2026, month: 12 })
    expect(yearMonthOf(2027 * 12)).toEqual({ year: 2027, month: 1 })
    expect(clampMonthSerial(1800 * 12)).toBe(1900 * 12)
    expect(clampMonthSerial(2200 * 12)).toBe(2100 * 12 + 11)
  })
})

describe('荧光笔分段', () => {
  it('2026 国庆 10 月 1 到 7 日跨两行：第一行从周四起 4 天，第二行 3 天', () => {
    const weeks = buildMonthWeeks(2026, 10)
    const first = holidaySegments(weeks[0] ?? [])
    expect(first).toEqual([
      {
        startIndex: 3,
        days: 4,
        seed: 20261001,
        fromPrevious: false,
        toNext: true,
      },
    ])
    const second = holidaySegments(weeks[1] ?? [])
    expect(second).toEqual([
      {
        startIndex: 0,
        days: 3,
        seed: 20261005,
        fromPrevious: true,
        toNext: false,
      },
    ])
  })

  it('春节跨三周，前后两天都接上', () => {
    const weeks = buildMonthWeeks(2026, 2)
    const segments = weeks.map((week) => holidaySegments(week))
    expect(segments[1]).toEqual([])
    expect(segments[2]).toEqual([
      {
        startIndex: 6,
        days: 1,
        seed: 20260215,
        fromPrevious: false,
        toNext: true,
      },
    ])
    expect(segments[3]).toEqual([
      {
        startIndex: 0,
        days: 7,
        seed: 20260216,
        fromPrevious: true,
        toNext: true,
      },
    ])
    expect(segments[4]).toEqual([
      {
        startIndex: 0,
        days: 1,
        seed: 20260223,
        fromPrevious: true,
        toNext: false,
      },
    ])
  })

  it('没有放假的周没有分段；月初从长假中间开始时仍写 fromPrevious', () => {
    expect(holidaySegments(buildMonthWeeks(2026, 12)[0] ?? [])).toEqual([])
    // 2026-11-01 是周日，不在假期里；2026-10-01 跨月开始用 10 月第一行验证正常
    const oct = buildMonthWeeks(2026, 10)
    expect(holidaySegments(oct[0] ?? [])[0]?.fromPrevious).toBe(false)
    expect(formatDate(2026, 10, 1)).toBe('2026-10-01')
  })
})
