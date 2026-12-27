import { describe, expect, it } from 'vitest'
import {
  DEFAULT_COMMON_TIMES,
  MAX_CUSTOM_DATES,
  MAX_CUSTOM_TIMES,
  addCustomDate,
  addCustomTime,
  addDays,
  addMonths,
  areCustomDatesAlwaysEqual,
  canAddCustomDate,
  canAddCustomTime,
  currentHourTime,
  customDateLabel,
  customDateToDate,
  customDateUnitSuffix,
  daysInMonth,
  formatDateLabel,
  formatTodayLabel,
  hasCustomDate,
  isValidDateString,
  localClock,
  localToday,
  mergeCommonTimes,
  monthCalendar,
  nextLocalMidnight,
  normalizeCustomDates,
  removeCustomDate,
  removeCustomTime,
  sortCustomDates,
  weekdayIndexMonday,
} from './dateTime'
import type { CustomDate } from './dateTime'

describe('日期加减', () => {
  it('跨年', () => {
    expect(addDays('2025-12-31', 1)).toBe('2026-01-01')
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
    expect(addMonths('2025-12-15', 1)).toBe('2026-01-15')
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15')
    expect(formatDateLabel('2025-12-31', '2026-01-01')).toBe(
      '2025年12月31日 周三',
    )
    expect(formatDateLabel('2026-12-24', '2026-01-01')).toBe('12月24日 周四')
  })

  it('闰年二月和非闰年二月', () => {
    expect(daysInMonth(2024, 2)).toBe(29)
    expect(daysInMonth(2025, 2)).toBe(28)
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(addDays('2024-02-28', 2)).toBe('2024-03-01')
    expect(addDays('2025-02-28', 1)).toBe('2025-03-01')
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29')
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28')
    expect(addMonths('2024-02-29', 12)).toBe('2025-02-28')
    expect(isValidDateString('2024-02-29')).toBe(true)
    expect(isValidDateString('2025-02-29')).toBe(false)
  })

  it('不受夏令时影响（用美国夏令时切换日测试）', () => {
    // 2026-03-08 是美西夏令时开始；纯 UTC 日历计算应仍是连续日期。
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08')
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09')
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02')
  })

  it('周末和星期', () => {
    expect(weekdayIndexMonday('2026-02-01')).toBe(6) // 周日
    expect(weekdayIndexMonday('2026-02-02')).toBe(0) // 周一
    expect(formatDateLabel('2026-12-24', '2026-01-01')).toBe('12月24日 周四')
    expect(formatDateLabel('2026-02-01', '2026-01-01')).toBe('2月1日 周日')
  })
})

describe('今天页日期文字（北京时间）', () => {
  it('同一时刻的 UTC 日期和北京日期不同时，用北京日期', () => {
    // UTC 2026-12-23 16:30 = 北京时间 2026-12-24 00:30
    const instant = Date.parse('2026-12-23T16:30:00Z')
    const shanghai = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(instant))
    const utc = new Date(instant).toISOString().slice(0, 10)
    expect(shanghai).not.toBe(utc)
    expect(shanghai).toBe('2026-12-24')
    expect(formatTodayLabel(instant, 'Asia/Shanghai')).toBe('12月24日 周四')
  })

  it('北京零点前一分钟仍是前一天', () => {
    // UTC 2026-12-23 15:59 = 北京时间 2026-12-23 23:59
    expect(
      formatTodayLabel(Date.parse('2026-12-23T15:59:00Z'), 'Asia/Shanghai'),
    ).toBe(
      '12月23日 周三',
    )
  })

  it('接受 Date 对象', () => {
    expect(
      formatTodayLabel(new Date('2026-02-01T04:00:00Z'), 'Asia/Shanghai'),
    ).toBe(
      '2月1日 周日',
    )
  })
})

describe('月历格子', () => {
  it('固定 6 行 42 格，周一开始', () => {
    const cells = monthCalendar(2026, 2)
    expect(cells).toHaveLength(42)
    // 2026 年 2 月 1 日是周日，前面空 6 格
    expect(cells.slice(0, 6).every((cell) => cell === null)).toBe(true)
    expect(cells[6]?.date).toBe('2026-02-01')
    expect(cells[6]?.weekend).toBe(true)
    expect(cells[7]?.date).toBe('2026-02-02')
    expect(cells[7]?.weekend).toBe(false)
    expect(cells[33]?.date).toBe('2026-02-28')
    expect(cells.slice(34).every((cell) => cell === null)).toBe(true)
  })

  it('周日开始的月份和六行月份都保持 42 格', () => {
    const sundayStart = monthCalendar(2026, 3)
    expect(sundayStart[6]?.date).toBe('2026-03-01')
    const sixRows = monthCalendar(2026, 8)
    expect(sixRows).toHaveLength(42)
    // 2026-08-01 是周六，31 天，占满 6 行
    expect(sixRows[5]?.date).toBe('2026-08-01')
    expect(sixRows[35]?.date).toBe('2026-08-31')
    expect(sixRows.slice(36).every((cell) => cell === null)).toBe(true)
  })
})

describe('自定义常用日期', () => {
  it('天、周、月换算与标签', () => {
    const today = '2026-12-22'
    expect(customDateToDate({ n: 1, unit: 'day' }, today)).toBe('2026-12-23')
    expect(customDateToDate({ n: 30, unit: 'day' }, today)).toBe('2027-01-21')
    expect(customDateToDate({ n: 1, unit: 'week' }, today)).toBe(
      '2026-12-29',
    )
    expect(customDateToDate({ n: 2, unit: 'week' }, today)).toBe(
      '2027-01-05',
    )
    expect(customDateToDate({ n: 1, unit: 'month' }, today)).toBe(
      '2027-01-22',
    )
    expect(customDateToDate({ n: 2, unit: 'month' }, today)).toBe(
      '2027-02-22',
    )
    expect(customDateLabel({ n: 3, unit: 'day' })).toBe('3 天后')
    expect(customDateLabel({ n: 1, unit: 'week' })).toBe('1 周后')
    expect(customDateLabel({ n: 2, unit: 'month' })).toBe('2 个月后')
    expect(customDateUnitSuffix('day')).toBe('天后')
    expect(customDateUnitSuffix('week')).toBe('周后')
    expect(customDateUnitSuffix('month')).toBe('个月后')
  })

  it('月底没有的日子用最后一天', () => {
    expect(customDateToDate({ n: 1, unit: 'month' }, '2026-01-31')).toBe(
      '2026-02-28',
    )
    expect(customDateToDate({ n: 1, unit: 'month' }, '2024-01-31')).toBe(
      '2024-02-29',
    )
    expect(customDateToDate({ n: 1, unit: 'month' }, '2026-03-31')).toBe(
      '2026-04-30',
    )
    expect(customDateToDate({ n: 1, unit: 'month' }, '2026-05-31')).toBe(
      '2026-06-30',
    )
    expect(customDateToDate({ n: 6, unit: 'month' }, '2026-08-31')).toBe(
      '2027-02-28',
    )
  })

  it('跨年、闰年', () => {
    expect(customDateToDate({ n: 1, unit: 'week' }, '2025-12-29')).toBe(
      '2026-01-05',
    )
    expect(customDateToDate({ n: 2, unit: 'month' }, '2026-12-31')).toBe(
      '2027-02-28',
    )
    expect(customDateToDate({ n: 1, unit: 'month' }, '2024-01-29')).toBe(
      '2024-02-29',
    )
    expect(customDateToDate({ n: 1, unit: 'month' }, '2024-02-29')).toBe(
      '2024-03-29',
    )
    expect(customDateToDate({ n: 1, unit: 'month' }, '2025-02-28')).toBe(
      '2025-03-28',
    )
  })

  it('去重只认始终相等的日期：天与周按总天数，月与天不互相去重', () => {
    expect(
      areCustomDatesAlwaysEqual(
        { n: 7, unit: 'day' },
        { n: 1, unit: 'week' },
      ),
    ).toBe(true)
    expect(
      areCustomDatesAlwaysEqual(
        { n: 14, unit: 'day' },
        { n: 2, unit: 'week' },
      ),
    ).toBe(true)
    expect(
      areCustomDatesAlwaysEqual(
        { n: 8, unit: 'day' },
        { n: 1, unit: 'week' },
      ),
    ).toBe(false)
    // 2026-11-25 的 1 个月后恰好和 30 天后同为 2026-12-25，但换一天就不同。
    expect(
      customDateToDate({ n: 1, unit: 'month' }, '2026-11-25'),
    ).toBe(customDateToDate({ n: 30, unit: 'day' }, '2026-11-25'))
    expect(
      areCustomDatesAlwaysEqual(
        { n: 1, unit: 'month' },
        { n: 30, unit: 'day' },
      ),
    ).toBe(false)
    expect(hasCustomDate([], { n: 1, unit: 'day' })).toBe(true) // 明天已经有了
    expect(hasCustomDate([], { n: 7, unit: 'day' })).toBe(false)
    const stored: CustomDate[] = [{ n: 1, unit: 'week' }]
    expect(hasCustomDate(stored, { n: 7, unit: 'day' })).toBe(true)
    expect(hasCustomDate(stored, { n: 1, unit: 'month' })).toBe(false)
    const storedMonth: CustomDate[] = [{ n: 1, unit: 'month' }]
    expect(hasCustomDate(storedMonth, { n: 30, unit: 'day' })).toBe(false)
  })

  it('排序按算出来的日期，今天、明天由界面固定放在最前', () => {
    const today = '2026-12-22'
    const sorted = sortCustomDates(
      [
        { n: 2, unit: 'month' },
        { n: 1, unit: 'week' },
        { n: 2, unit: 'day' },
        { n: 1, unit: 'month' },
      ],
      today,
    )
    expect(sorted).toEqual([
      { n: 2, unit: 'day' },
      { n: 1, unit: 'week' },
      { n: 1, unit: 'month' },
      { n: 2, unit: 'month' },
    ])
    expect(
      customDateToDate({ n: 2, unit: 'day' }, today) <
        customDateToDate({ n: 1, unit: 'week' }, today),
    ).toBe(true)
  })

  it('去重、过滤非法值、最多 8 个', () => {
    const today = '2026-12-22'
    expect(
      normalizeCustomDates(
        [
          { n: 1, unit: 'week' },
          { n: 7, unit: 'day' },
          { n: 2, unit: 'week' },
          { n: 14, unit: 'day' },
          { n: 0, unit: 'day' },
          { n: 31, unit: 'day' },
          { n: 1, unit: 'year' as never },
        ],
        today,
      ),
    ).toEqual([
      { n: 1, unit: 'week' },
      { n: 2, unit: 'week' },
    ])
    expect(canAddCustomDate([], { n: 1, unit: 'day' }, today)).toBe(false)
    expect(
      addCustomDate([], { n: 1, unit: 'day' }, today),
    ).toEqual([])
    expect(
      canAddCustomDate(
        [{ n: 1, unit: 'week' }],
        { n: 7, unit: 'day' },
        today,
      ),
    ).toBe(false)
    expect(
      addCustomDate(
        [{ n: 1, unit: 'week' }],
        { n: 7, unit: 'day' },
        today,
      ),
    ).toEqual([{ n: 1, unit: 'week' }])

    const eight: CustomDate[] = [
      { n: 1, unit: 'day' },
      { n: 2, unit: 'day' },
      { n: 3, unit: 'day' },
      { n: 4, unit: 'day' },
      { n: 5, unit: 'day' },
      { n: 6, unit: 'day' },
      { n: 7, unit: 'day' },
      { n: 8, unit: 'day' },
    ]
    // 1 天后等于明天，非法，故从 2 天后开始取 8 个。
    const validEight: CustomDate[] = Array.from(
      { length: MAX_CUSTOM_DATES },
      (_, index) => ({ n: index + 2, unit: 'day' as const }),
    )
    expect(normalizeCustomDates(eight, today)).toHaveLength(7)
    expect(validEight).toHaveLength(8)
    expect(canAddCustomDate(validEight, { n: 20, unit: 'day' }, today)).toBe(
      false,
    )
    expect(addCustomDate(validEight, { n: 20, unit: 'day' }, today)).toEqual(
      validEight,
    )
    expect(
      normalizeCustomDates([...validEight, { n: 30, unit: 'day' }], today),
    ).toHaveLength(8)

    const withDuplicates: CustomDate[] = [
      { n: 3, unit: 'day' },
      { n: 3, unit: 'day' },
    ]
    expect(removeCustomDate(withDuplicates, { n: 3, unit: 'day' })).toEqual([])
  })
})

describe('上海时区', () => {
  it('手机在洛杉矶时，今天仍按上海算', () => {
    // UTC 2026-12-23 16:30 = 上海 12-24 00:30 = 洛杉矶 12-23 08:30
    const instant = Date.UTC(2026, 11, 23, 16, 30)
    expect(localToday(instant, 'Asia/Shanghai')).toBe('2026-12-24')
    expect(localClock(instant, 'Asia/Shanghai')).toEqual({
      date: '2026-12-24',
      time: '00:30',
      hour: 0,
      minute: 30,
    })
    expect(
      formatDateLabel('2026-12-24', localToday(instant, 'Asia/Shanghai')),
    ).toBe('12月24日 周四')
  })

  it('跨年和午夜整点', () => {
    const instant = Date.UTC(2025, 11, 31, 16, 5) // 上海 2026-01-01 00:05
    expect(localToday(instant, 'Asia/Shanghai')).toBe('2026-01-01')
    expect(currentHourTime(instant, 'Asia/Shanghai')).toBe('00:00')
    expect(
      currentHourTime(Date.UTC(2026, 0, 1, 9, 45), 'Asia/Shanghai'),
    ).toBe('17:00')
  })
})

describe('按手机当地时区换算和下一个零点', () => {
  it('同一刻在洛杉矶比上海晚一天', () => {
    const instant = Date.UTC(2026, 11, 23, 16, 30)
    expect(localToday(instant, 'Asia/Shanghai')).toBe('2026-12-24')
    expect(localToday(instant, 'America/Los_Angeles')).toBe('2026-12-23')
    expect(localClock(instant, 'America/Los_Angeles')).toEqual({
      date: '2026-12-23',
      time: '08:30',
      hour: 8,
      minute: 30,
    })
  })

  it('夏令时开始那天只有 23 小时，下一个零点不是加 24 小时', () => {
    const midnight = Date.parse('2027-03-14T08:00:00Z') // 洛杉矶 03-14 00:00
    expect(
      nextLocalMidnight(midnight, 'America/Los_Angeles'),
    ).toBe(Date.parse('2027-03-15T07:00:00Z'))
    expect(
      nextLocalMidnight(midnight, 'America/Los_Angeles') - midnight,
    ).toBe(23 * 60 * 60 * 1000)
  })

  it('夏令时结束那天有 25 小时，下一个零点不是加 24 小时', () => {
    const midnight = Date.parse('2027-11-07T07:00:00Z') // 洛杉矶 11-07 00:00
    expect(
      nextLocalMidnight(midnight, 'America/Los_Angeles'),
    ).toBe(Date.parse('2027-11-08T08:00:00Z'))
    expect(
      nextLocalMidnight(midnight, 'America/Los_Angeles') - midnight,
    ).toBe(25 * 60 * 60 * 1000)
  })
})

describe('常用时间', () => {
  it('合并、排序、去重', () => {
    const merged = mergeCommonTimes(['18:00', '07:30', '07:30', 'bad', '23:59'])
    expect(merged).toEqual(['07:30', '08:00', '12:00', '18:00', '23:59'])
    expect(merged).toHaveLength(5)
    expect(new Set(merged).size).toBe(merged.length)
  })

  it('去重：默认已有的和自定义已有的都不能重复存', () => {
    expect(canAddCustomTime([], '08:00')).toBe(false)
    expect(addCustomTime([], '08:00')).toEqual([])
    expect(canAddCustomTime(['09:30'], '09:30')).toBe(false)
    expect(addCustomTime(['09:30'], '09:30')).toEqual(['09:30'])
    const added = addCustomTime(['10:00', '09:30'], '07:45')
    expect(added).toEqual(['07:45', '09:30', '10:00'])
    expect(removeCustomTime(added, '09:30')).toEqual(['07:45', '10:00'])
  })

  it('自定义最多 8 个', () => {
    const times = Array.from({ length: MAX_CUSTOM_TIMES }, (_, index) =>
      `${String(index + 1).padStart(2, '0')}:15`,
    )
    expect(times).toHaveLength(8)
    expect(canAddCustomTime(times, '10:30')).toBe(false)
    expect(addCustomTime(times, '10:30')).toEqual(times)
    expect(canAddCustomTime(times.slice(0, 7), '10:30')).toBe(true)
    const merged = mergeCommonTimes(times)
    expect(merged).toEqual([...times, ...DEFAULT_COMMON_TIMES].sort())
  })

  it('非法时间不加入', () => {
    expect(canAddCustomTime([], '24:00')).toBe(false)
    expect(canAddCustomTime([], '8:00')).toBe(false)
    expect(addCustomTime([], '99:99')).toEqual([])
  })
})
