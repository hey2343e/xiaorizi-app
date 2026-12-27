import { describe, expect, it } from 'vitest'
import { addDays, formatDate, parseDateParts, weekdayIndexMonday } from './dateTime'
import { getHoliday, isMakeupWorkday } from './holidays'
import { getLunarDay } from './lunar'
import {
  buildSpecialRule,
  describeSpecialRule,
  parseSpecialRule,
  specialDatesBetween,
  specialOccurrenceAt,
  specialOccurrenceNumber,
  splitSpecialRule,
} from './specialRecurrence'
import type {
  SpecialHolidayData,
  SpecialRecurrenceOption,
  SpecialRecurrenceRule,
} from './specialRecurrence'

// ---------- 测试用的小工具 ----------

const SUPPORTED_START = '1900-01-31'
const SUPPORTED_END = '2100-12-31'

// R9 的测试专用节假日数据：off = 2026-10-01、2026-10-02，work = 2026-10-10。
const R9_HOLIDAYS: SpecialHolidayData = {
  '2026': {
    off: [{ name: '测试假期', from: '2026-10-01', to: '2026-10-02' }],
    work: ['2026-10-10'],
  },
}

const R9_DATES = [
  '2026-09-28',
  '2026-09-29',
  '2026-09-30',
  '2026-10-05',
  '2026-10-06',
  '2026-10-07',
  '2026-10-08',
  '2026-10-09',
  '2026-10-10',
]

function findDate(
  start: string,
  end: string,
  predicate: (lunar: ReturnType<typeof getLunarDay>, date: string) => boolean,
): string {
  for (let date = start; date <= end; date = addDays(date, 1)) {
    if (predicate(getLunarDay(date), date)) return date
  }
  throw new Error(`测试范围里没找到符合条件的日期：${start} 到 ${end}`)
}

function daysBetween(start: string, end: string): number {
  const from = parseDateParts(start)
  const to = parseDateParts(end)
  if (!from || !to) throw new Error('日期不对')
  return (
    (Date.UTC(to.year, to.month - 1, to.day) -
      Date.UTC(from.year, from.month - 1, from.day)) /
    86_400_000
  )
}

function isWorkdayRef(date: string): boolean {
  if (isMakeupWorkday(date)) return true
  if (getHoliday(date) !== null) return false
  return weekdayIndexMonday(date) < 5
}

// ---------- docs/07 第 2 节 R9–R11 ----------

describe('docs/07 第 2 节 R9–R11', () => {
  it('R9 法定工作日（测试用节假日数据）', () => {
    const firstDate = '2026-09-28'
    const rule = buildSpecialRule(
      firstDate,
      { type: 'workday_cn' },
      R9_HOLIDAYS,
    )
    expect(rule).toEqual({ type: 'workday_cn' })
    expect(
      specialDatesBetween(
        firstDate,
        rule,
        '2026-09-28',
        '2026-10-11',
        R9_HOLIDAYS,
      ),
    ).toEqual(R9_DATES)
  })

  it('R10 农历每年（冬月初七）', () => {
    const firstDate = '2026-12-15'
    const rule: SpecialRecurrenceRule = {
      type: 'lunar_yearly',
      lunarMonth: 11,
      lunarDay: 7,
      leap: false,
    }
    expect(parseSpecialRule(firstDate, rule)).toEqual(rule)
    expect(buildSpecialRule(firstDate, { type: 'lunar_yearly' })).toEqual(rule)
    expect(
      specialDatesBetween(firstDate, rule, '2026-01-01', '2026-12-31'),
    ).toEqual(['2026-12-15'])
  })

  it('R11 农历每月（初七）', () => {
    const firstDate = '2026-12-15'
    const rule: SpecialRecurrenceRule = {
      type: 'lunar_monthly',
      lunarDay: 7,
    }
    expect(parseSpecialRule(firstDate, rule)).toEqual(rule)
    expect(buildSpecialRule(firstDate, { type: 'lunar_monthly' })).toEqual(rule)
    expect(
      specialDatesBetween(firstDate, rule, '2026-12-01', '2026-12-31'),
    ).toEqual(['2026-12-15'])
  })
})

// ---------- 规则生成、解析、文字 ----------

describe('规则生成、解析与文字', () => {
  it('规则文字和 docs/07、recurrenceText 的写法一致', () => {
    const first = '2026-12-15'
    expect(describeSpecialRule(first, { type: 'lunar_monthly' })).toBe(
      '农历每月初七',
    )
    expect(describeSpecialRule(first, { type: 'lunar_yearly' })).toBe(
      '农历每年冬月初七',
    )
    expect(describeSpecialRule(first, { type: 'workday_cn' })).toBe(
      '法定工作日',
    )
    expect(
      describeSpecialRule(
        first,
        { type: 'lunar_monthly', until: '2026-12-31' },
        { long: true },
      ),
    ).toBe('农历每月初七，到 12月31日 周四')
    expect(
      describeSpecialRule(
        first,
        { type: 'lunar_yearly', until: '2027-03-24' },
        { long: true },
      ),
    ).toBe('农历每年冬月初七，到 2027年3月24日 周三')
    expect(
      describeSpecialRule(
        first,
        { type: 'workday_cn', count: 3 },
        { long: true },
      ),
    ).toBe('法定工作日，一共 3 次')
    expect(
      describeSpecialRule(first, { type: 'workday_cn', count: 3 }),
    ).toBe('法定工作日')
  })

  it('结束条件可以带 until 或 count，存起来再读回来不变', () => {
    const first = '2026-12-15'
    const rules: SpecialRecurrenceRule[] = [
      { type: 'lunar_monthly', lunarDay: 7, until: '2027-12-31' },
      { type: 'lunar_monthly', lunarDay: 7, count: 5 },
      { type: 'lunar_yearly', lunarMonth: 11, lunarDay: 7, leap: false, until: '2028-12-31' },
      { type: 'lunar_yearly', lunarMonth: 11, lunarDay: 7, leap: false, count: 2 },
      { type: 'workday_cn', until: '2026-12-31' },
      { type: 'workday_cn', count: 4 },
    ]
    for (const rule of rules) {
      expect(parseSpecialRule(first, rule)).toEqual(rule)
    }
    expect(
      buildSpecialRule(first, { type: 'lunar_monthly', count: 5 }),
    ).toEqual({ type: 'lunar_monthly', lunarDay: 7, count: 5 })
  })

  it('结束那天算在内，次数用完以后不再发生', () => {
    const first = '2026-09-28'
    const withUntil: SpecialRecurrenceRule = {
      type: 'workday_cn',
      until: '2026-10-10',
    }
    expect(
      specialDatesBetween(
        first,
        withUntil,
        '2026-09-28',
        '2026-12-31',
        R9_HOLIDAYS,
      ),
    ).toEqual(R9_DATES)
    const beforeLast: SpecialRecurrenceRule = {
      type: 'workday_cn',
      until: '2026-10-09',
    }
    expect(
      specialDatesBetween(
        first,
        beforeLast,
        '2026-09-28',
        '2026-12-31',
        R9_HOLIDAYS,
      ),
    ).toEqual(R9_DATES.slice(0, -1))
    const byCount: SpecialRecurrenceRule = { type: 'workday_cn', count: 3 }
    expect(
      specialDatesBetween(
        first,
        byCount,
        '2026-09-28',
        '2026-12-31',
        R9_HOLIDAYS,
      ),
    ).toEqual(R9_DATES.slice(0, 3))
  })

  it('要的第 n 次超过结束日期时返回 null', () => {
    const first = '2026-09-28'
    const rule: SpecialRecurrenceRule = {
      type: 'workday_cn',
      until: '2026-10-10',
    }
    expect(specialOccurrenceAt(first, rule, R9_DATES.length, R9_HOLIDAYS)).toBe(
      '2026-10-10',
    )
    expect(
      specialOccurrenceAt(first, rule, R9_DATES.length + 1, R9_HOLIDAYS),
    ).toBeNull()
  })

  it('第几次和第 n 次互相对得上（R9 测试数据）', () => {
    const first = '2026-09-28'
    const rule: SpecialRecurrenceRule = { type: 'workday_cn' }
    for (let index = 0; index < R9_DATES.length; index += 1) {
      const date = R9_DATES[index]
      expect(
        specialOccurrenceNumber(first, rule, date, R9_HOLIDAYS),
        date,
      ).toBe(index + 1)
      expect(
        specialOccurrenceAt(first, rule, index + 1, R9_HOLIDAYS),
        date,
      ).toBe(date)
    }
    expect(
      specialOccurrenceNumber(first, rule, '2026-10-01', R9_HOLIDAYS),
    ).toBeNull()
    expect(
      specialOccurrenceNumber(first, rule, '2026-10-03', R9_HOLIDAYS),
    ).toBeNull()
    expect(
      specialOccurrenceNumber(first, rule, '2026-09-27', R9_HOLIDAYS),
    ).toBeNull()
    expect(
      specialOccurrenceNumber(first, rule, '2026-02-30', R9_HOLIDAYS),
    ).toBeNull()
    expect(
      specialOccurrenceAt(first, rule, 0, R9_HOLIDAYS),
    ).toBeNull()
  })

  it('不支持的范围外不报错，当作没有', () => {
    const first = '2026-12-15'
    const monthly: SpecialRecurrenceRule = {
      type: 'lunar_monthly',
      lunarDay: 7,
    }
    expect(
      specialDatesBetween(first, monthly, '2101-01-01', '2101-12-31'),
    ).toEqual([])
    expect(
      specialDatesBetween(first, monthly, '1890-01-01', '1900-01-30'),
    ).toEqual([])
    const outOfRangeFirst = buildSpecialRule('1899-12-31', {
      type: 'lunar_monthly',
    })
    expect(
      specialDatesBetween(
        '1899-12-31',
        outOfRangeFirst,
        '1900-01-31',
        '1900-12-31',
      ),
    ).toEqual([])
    expect(
      specialDatesBetween(
        '2101-01-01',
        buildSpecialRule('2101-01-01', { type: 'workday_cn' }),
        '2101-01-01',
        '2101-12-31',
      ),
    ).toEqual([])
    expect(
      specialOccurrenceNumber(first, monthly, '2101-01-01'),
    ).toBeNull()
    expect(specialOccurrenceAt(first, monthly, 10_000)).toBeNull()
    const workday: SpecialRecurrenceRule = { type: 'workday_cn' }
    expect(
      specialDatesBetween(first, workday, '2101-01-01', '2101-01-31'),
    ).toEqual([])
    expect(
      specialDatesBetween(first, workday, '2100-12-01', '2101-02-28'),
    ).toEqual(
      specialDatesBetween(first, workday, '2100-12-01', '2100-12-31'),
    )
    // 跨边界查询也不抛错，结果都落在支持范围里。
    const crossing = specialDatesBetween(
      '1900-01-01',
      workday,
      '1900-01-01',
      '1900-03-01',
    )
    expect(crossing.length).toBe(0)
    expect(
      specialDatesBetween(
        SUPPORTED_START,
        workday,
        '1900-01-01',
        '1900-02-05',
      ).every((date) => date >= SUPPORTED_START && date <= SUPPORTED_END),
    ).toBe(true)
  })

  it('拆成两段：从第一次拆、从中间拆、不是发生日子会报错', () => {
    const first = '2026-09-28'
    const rule: SpecialRecurrenceRule = { type: 'workday_cn', count: 5 }
    const all = specialDatesBetween(
      first,
      rule,
      first,
      '2026-10-31',
      R9_HOLIDAYS,
    )
    expect(all).toEqual(R9_DATES.slice(0, 5))

    const fromFirst = splitSpecialRule(first, rule, first, R9_HOLIDAYS)
    expect(fromFirst.before).toBeNull()
    expect(fromFirst.after).toEqual({ firstDate: first, rule })

    const splitDate = all[2]
    const split = splitSpecialRule(first, rule, splitDate, R9_HOLIDAYS)
    expect(split.before).toEqual({
      firstDate: first,
      rule: { type: 'workday_cn', until: addDays(splitDate, -1) },
    })
    expect(split.after).toEqual({
      firstDate: splitDate,
      rule: { type: 'workday_cn', count: 3 },
    })
    const beforeDates = specialDatesBetween(
      first,
      split.before!.rule,
      first,
      '2026-10-31',
      R9_HOLIDAYS,
    )
    const afterDates = specialDatesBetween(
      split.after.firstDate,
      split.after.rule,
      first,
      '2026-10-31',
      R9_HOLIDAYS,
    )
    expect([...beforeDates, ...afterDates]).toEqual(all)
    expect(
      beforeDates.length +
        specialDatesBetween(
          splitDate,
          split.after.rule,
          splitDate,
          '2100-12-31',
          R9_HOLIDAYS,
        ).length,
    ).toBe(5)

    expect(() =>
      splitSpecialRule(first, rule, '2026-10-01', R9_HOLIDAYS),
    ).toThrow(/拆分日期/)
  })

  it('坏规则（缺字段、0、31、13 月、两个结束、多余字段）都抛中文错误', () => {
    const first = '2026-12-15'
    const badRules: Array<[string, unknown]> = [
      ['不是对象', null],
      ['缺类型', {}],
      ['未知类型', { type: 'review' }],
      ['缺 lunarDay', { type: 'lunar_monthly' }],
      ['lunarDay 0', { type: 'lunar_monthly', lunarDay: 0 }],
      ['lunarDay 31', { type: 'lunar_monthly', lunarDay: 31 }],
      ['lunarDay 不是整数', { type: 'lunar_monthly', lunarDay: 7.5 }],
      ['缺 lunarMonth', { type: 'lunar_yearly', lunarDay: 7, leap: false }],
      ['缺 leap', { type: 'lunar_yearly', lunarMonth: 11, lunarDay: 7 }],
      ['lunarMonth 0', { type: 'lunar_yearly', lunarMonth: 0, lunarDay: 7, leap: false }],
      ['lunarMonth 13', { type: 'lunar_yearly', lunarMonth: 13, lunarDay: 7, leap: false }],
      ['lunarDay 31（每年）', { type: 'lunar_yearly', lunarMonth: 11, lunarDay: 31, leap: false }],
      ['leap 不是布尔', { type: 'lunar_yearly', lunarMonth: 11, lunarDay: 7, leap: 'false' }],
      ['两个结束都有', { type: 'lunar_monthly', lunarDay: 7, until: '2027-12-31', count: 3 }],
      ['count 0', { type: 'lunar_monthly', lunarDay: 7, count: 0 }],
      ['count 不是整数', { type: 'lunar_monthly', lunarDay: 7, count: 1.5 }],
      ['多余字段', { type: 'lunar_monthly', lunarDay: 7, foo: 1 }],
      ['workday 多余字段', { type: 'workday_cn', lunarDay: 7 }],
      ['结束日期不合法', { type: 'workday_cn', until: '2026-02-30' }],
      ['结束日期早于首次日期', { type: 'workday_cn', until: '2026-12-14' }],
    ]
    for (const [name, bad] of badRules) {
      let caught: unknown
      try {
        parseSpecialRule(first, bad)
      } catch (error) {
        caught = error
      }
      expect(caught, name).toBeInstanceOf(RangeError)
      expect((caught as Error).message, name).toMatch(/[\u4e00-\u9fff]/)
    }
  })

  it('首次日期不是规则会发生的日子时，新建不合格；农历读规则也校验', () => {
    expect(() =>
      parseSpecialRule('2026-12-16', {
        type: 'lunar_monthly',
        lunarDay: 7,
      }),
    ).toThrow(/对不上/)
    expect(() =>
      parseSpecialRule('2026-12-15', {
        type: 'lunar_monthly',
        lunarDay: 8,
      }),
    ).toThrow(/对不上/)
    expect(() =>
      parseSpecialRule('2026-12-15', {
        type: 'lunar_yearly',
        lunarMonth: 12,
        lunarDay: 7,
        leap: false,
      }),
    ).toThrow(/对不上/)
    // 放假数据后来更新、首次日期变成放假时，读已存规则不报错。
    expect(
      parseSpecialRule('2026-10-01', { type: 'workday_cn' }, R9_HOLIDAYS),
    ).toEqual({ type: 'workday_cn' })
    expect(() =>
      buildSpecialRule('2026-10-01', { type: 'workday_cn' }, R9_HOLIDAYS),
    ).toThrow(/对不上/)
    expect(() =>
      buildSpecialRule('2026-10-03', { type: 'workday_cn' }, R9_HOLIDAYS),
    ).toThrow(/对不上/)
  })
})

// ---------- 农历规则的性质（期望值都由 getLunarDay 反过来验） ----------

describe('农历每月（性质校验）', () => {
  it('每个结果的农历日都是那天；相邻两次中间没有漏掉的月；闰月也发生', () => {
    const first = '2026-12-15'
    const rule = buildSpecialRule(first, { type: 'lunar_monthly' })
    expect(rule).toEqual({ type: 'lunar_monthly', lunarDay: 7 })
    const dates = specialDatesBetween(
      first,
      rule,
      '2026-01-01',
      '2030-12-31',
    )
    expect(dates[0]).toBe(first)
    expect(dates.length).toBeGreaterThan(40)
    for (const date of dates) {
      expect(getLunarDay(date).day, date).toBe(7)
    }
    for (let index = 1; index < dates.length; index += 1) {
      for (
        let date = addDays(dates[index - 1], 1);
        date < dates[index];
        date = addDays(date, 1)
      ) {
        expect(getLunarDay(date).day, date).not.toBe(7)
      }
    }
    const leapDay7 = findDate(
      first,
      '2030-12-31',
      (lunar) => lunar.isLeapMonth && lunar.day === 7,
    )
    expect(dates).toContain(leapDay7)
  })

  it('农历三十碰到只有 29 天的月份改到廿九，那个月真的没有三十', () => {
    const first = findDate(
      '2025-01-01',
      '2026-12-31',
      (lunar) => lunar.day === 30 && !lunar.isLeapMonth,
    )
    const rule = buildSpecialRule(first, { type: 'lunar_monthly' })
    expect(rule).toEqual({ type: 'lunar_monthly', lunarDay: 30 })
    const dates = specialDatesBetween(first, rule, first, '2030-12-31')
    expect(dates[0]).toBe(first)
    let clamped = 0
    for (const date of dates) {
      const lunar = getLunarDay(date)
      if (lunar.day === 30) continue
      expect(lunar.day, date).toBe(29)
      // 下一天就是下个月初一，说明这个月没有三十。
      expect(getLunarDay(addDays(date, 1)).day, date).toBe(1)
      clamped += 1
    }
    expect(clamped).toBeGreaterThan(0)

    // 首次日期正好落在只有 29 天的那个月最后一天，也能直接建三十的规则。
    const lastDay29 = findDate(
      '2025-01-01',
      '2026-12-31',
      (lunar, date) =>
        lunar.day === 29 && getLunarDay(addDays(date, 1)).day === 1,
    )
    expect(
      buildSpecialRule(lastDay29, {
        type: 'lunar_monthly',
        lunarDay: 30,
      }),
    ).toEqual({ type: 'lunar_monthly', lunarDay: 30 })
    expect(
      specialDatesBetween(
        lastDay29,
        { type: 'lunar_monthly', lunarDay: 30 },
        lastDay29,
        lastDay29,
      ),
    ).toEqual([lastDay29])
  })
})

describe('农历每年（性质校验）', () => {
  it('每年一次，平月不因闰月多发生一次，也不在闰月里发生', () => {
    const first = '2026-12-15'
    const rule = buildSpecialRule(first, { type: 'lunar_yearly' })
    expect(rule).toEqual({
      type: 'lunar_yearly',
      lunarMonth: 11,
      lunarDay: 7,
      leap: false,
    })
    const dates = specialDatesBetween(
      first,
      rule,
      '2026-01-01',
      '2040-12-31',
    )
    expect(dates[0]).toBe(first)
    for (const date of dates) {
      const lunar = getLunarDay(date)
      expect(lunar.month, date).toBe(11)
      expect(lunar.day, date).toBe(7)
      expect(lunar.isLeapMonth, date).toBe(false)
    }
    for (let index = 1; index < dates.length; index += 1) {
      const gap = daysBetween(dates[index - 1], dates[index])
      expect(gap, dates[index]).toBeGreaterThan(300)
      expect(gap, dates[index]).toBeLessThan(420)
    }
    const leapEleven = findDate(
      first,
      '2040-12-31',
      (lunar) => lunar.month === 11 && lunar.day === 7 && lunar.isLeapMonth,
    )
    expect(dates).not.toContain(leapEleven)
  })

  it('首次在闰月的规则：以后有同月闰月就在闰月，没有就在同名平月，每年仍只有一次', () => {
    const first = findDate(
      '2020-01-01',
      '2040-12-31',
      (lunar) => lunar.isLeapMonth && lunar.day === 7,
    )
    const lunarFirst = getLunarDay(first)
    const rule = buildSpecialRule(first, { type: 'lunar_yearly' })
    expect(rule).toEqual({
      type: 'lunar_yearly',
      lunarMonth: lunarFirst.month,
      lunarDay: 7,
      leap: true,
    })
    const dates = specialDatesBetween(first, rule, first, '2050-12-31')
    expect(dates[0]).toBe(first)
    let hasLeap = false
    let hasRegular = false
    for (const date of dates) {
      const lunar = getLunarDay(date)
      expect(lunar.month, date).toBe(lunarFirst.month)
      expect(lunar.day, date).toBe(7)
      if (lunar.isLeapMonth) hasLeap = true
      else hasRegular = true
    }
    expect(hasLeap).toBe(true)
    expect(hasRegular).toBe(true)
    for (let index = 1; index < dates.length; index += 1) {
      // 同一年里闰月和同名平月不会各发生一次。
      expect(
        daysBetween(dates[index - 1], dates[index]),
        dates[index],
      ).toBeGreaterThan(300)
    }
    expect(() =>
      parseSpecialRule(first, {
        type: 'lunar_yearly',
        lunarMonth: lunarFirst.month,
        lunarDay: 7,
        leap: false,
      }),
    ).toThrow(/对不上/)
  })

  it('农历每年三十碰到小月也改到廿九', () => {
    const first = findDate(
      '2025-01-01',
      '2026-12-31',
      (lunar) => lunar.day === 30 && !lunar.isLeapMonth,
    )
    const lunarFirst = getLunarDay(first)
    const rule = buildSpecialRule(first, { type: 'lunar_yearly' })
    expect(rule).toEqual({
      type: 'lunar_yearly',
      lunarMonth: lunarFirst.month,
      lunarDay: 30,
      leap: false,
    })
    const dates = specialDatesBetween(first, rule, first, '2045-12-31')
    expect(dates[0]).toBe(first)
    let clamped = 0
    for (const date of dates) {
      const lunar = getLunarDay(date)
      expect(lunar.month, date).toBe(lunarFirst.month)
      if (lunar.day === 30) continue
      expect(lunar.day, date).toBe(29)
      expect(getLunarDay(addDays(date, 1)).day, date).toBe(1)
      clamped += 1
    }
    expect(clamped).toBeGreaterThan(0)
  })
})

describe('支持范围的两头', () => {
  it('1900 年和 2100 年的农历规则都算得对，结果不超过 2100-12-31', () => {
    const first1900 = findDate(
      '1900-01-31',
      '1900-03-31',
      (lunar) => lunar.day === 7 && !lunar.isLeapMonth,
    )
    const monthly = buildSpecialRule(first1900, { type: 'lunar_monthly' })
    const monthlyDates = specialDatesBetween(
      first1900,
      monthly,
      '1900-01-31',
      '1900-04-30',
    )
    expect(monthlyDates[0]).toBe(first1900)
    for (const date of monthlyDates) {
      expect(getLunarDay(date).day, date).toBe(7)
    }

    const first2100 = findDate(
      '2100-01-01',
      '2100-12-31',
      (lunar) => lunar.day === 7 && !lunar.isLeapMonth,
    )
    const yearly = buildSpecialRule(first2100, { type: 'lunar_yearly' })
    const yearlyDates = specialDatesBetween(
      first2100,
      yearly,
      '2100-01-01',
      '2160-12-31',
    )
    expect(yearlyDates[0]).toBe(first2100)
    for (const date of yearlyDates) {
      expect(date >= first2100 && date <= SUPPORTED_END, date).toBe(true)
      expect(getLunarDay(date).day, date).toBe(7)
    }
  })
})

// ---------- 法定工作日（默认真实数据） ----------

describe('法定工作日（默认真实节假日数据）', () => {
  it('有数据的年份按放假和调休算，没数据的年份按周一到周五', () => {
    let first = '2026-01-01'
    while (!isWorkdayRef(first)) first = addDays(first, 1)
    const rule = buildSpecialRule(first, { type: 'workday_cn' })
    const dates = specialDatesBetween(first, rule, first, '2027-12-31')
    expect(dates[0]).toBe(first)
    for (const date of dates) {
      expect(isWorkdayRef(date), date).toBe(true)
    }
    // 2026、2027 年每一个应该上班的日子都在结果里，放假和普通周末都不在。
    const expected: string[] = []
    for (let date = first; date <= '2027-12-31'; date = addDays(date, 1)) {
      if (isWorkdayRef(date)) expected.push(date)
    }
    expect(dates).toEqual(expected)
    // 2028 年没有数据，按周一到周五。
    const first2028 = '2028-01-03'
    expect(weekdayIndexMonday(first2028)).toBe(0)
    const dates2028 = specialDatesBetween(
      first2028,
      rule,
      '2028-01-01',
      '2028-01-10',
    )
    expect(dates2028.length).toBeGreaterThan(0)
    for (const date of dates2028) {
      expect(weekdayIndexMonday(date), date).toBeLessThan(5)
      expect(isWorkdayRef(date), date).toBe(true)
    }
  })
})

describe('法定工作日：放假数据更新后首次日期变化', () => {
  const NO_HOLIDAYS: SpecialHolidayData = {}
  // 先按没有 2028 年放假数据建规则，后来补上的数据显示首次日期 2028-01-03（周一）放假。
  const FIRST_DAY_OFF: SpecialHolidayData = {
    '2028': {
      off: [{ name: '测试假期', from: '2028-01-03', to: '2028-01-03' }],
      work: [],
    },
  }
  // 再更新一次数据，让拆出来的后一段首次日期 2028-01-06 也放假。
  const FIRST_DAY_AND_AFTER_SPLIT_OFF: SpecialHolidayData = {
    '2028': {
      off: [
        { name: '测试假期', from: '2028-01-03', to: '2028-01-03' },
        { name: '测试假期', from: '2028-01-06', to: '2028-01-06' },
      ],
      work: [],
    },
  }
  const FIRST_DATE = '2028-01-03'

  it('不带结束：首次日期放假就当那天不发生，读、展开、数第几次、拆开、描述都不抛错', () => {
    const rule = buildSpecialRule(
      FIRST_DATE,
      { type: 'workday_cn' },
      NO_HOLIDAYS,
    )
    expect(rule).toEqual({ type: 'workday_cn' })
    expect(parseSpecialRule(FIRST_DATE, rule, FIRST_DAY_OFF)).toEqual(rule)

    const dates = specialDatesBetween(
      FIRST_DATE,
      rule,
      FIRST_DATE,
      '2028-01-12',
      FIRST_DAY_OFF,
    )
    expect(dates).toEqual([
      '2028-01-04',
      '2028-01-05',
      '2028-01-06',
      '2028-01-07',
      '2028-01-10',
      '2028-01-11',
      '2028-01-12',
    ])
    expect(
      specialOccurrenceNumber(FIRST_DATE, rule, FIRST_DATE, FIRST_DAY_OFF),
    ).toBeNull()
    expect(
      specialOccurrenceNumber(FIRST_DATE, rule, '2028-01-04', FIRST_DAY_OFF),
    ).toBe(1)
    expect(
      specialOccurrenceNumber(FIRST_DATE, rule, '2028-01-10', FIRST_DAY_OFF),
    ).toBe(5)
    expect(
      specialOccurrenceAt(FIRST_DATE, rule, 1, FIRST_DAY_OFF),
    ).toBe('2028-01-04')
    expect(
      specialOccurrenceAt(FIRST_DATE, rule, 3, FIRST_DAY_OFF),
    ).toBe('2028-01-06')
    expect(describeSpecialRule(FIRST_DATE, { type: 'workday_cn' })).toBe(
      '法定工作日',
    )

    const fromFirstActual = splitSpecialRule(
      FIRST_DATE,
      rule,
      '2028-01-04',
      FIRST_DAY_OFF,
    )
    expect(fromFirstActual).toEqual({
      before: null,
      after: { firstDate: '2028-01-04', rule },
    })

    const split = splitSpecialRule(
      FIRST_DATE,
      rule,
      '2028-01-06',
      FIRST_DAY_OFF,
    )
    expect(split).toEqual({
      before: {
        firstDate: FIRST_DATE,
        rule: { type: 'workday_cn', until: '2028-01-05' },
      },
      after: { firstDate: '2028-01-06', rule: { type: 'workday_cn' } },
    })
    const beforeDates = specialDatesBetween(
      FIRST_DATE,
      split.before!.rule,
      FIRST_DATE,
      '2028-01-12',
      FIRST_DAY_OFF,
    )
    const afterDates = specialDatesBetween(
      split.after.firstDate,
      split.after.rule,
      split.after.firstDate,
      '2028-01-12',
      FIRST_DAY_OFF,
    )
    expect([...beforeDates, ...afterDates]).toEqual(dates)

    // 后一段的首次日期后来也变成放假，同样不抛错，两段合起来和原来一样。
    expect(
      parseSpecialRule(
        split.after.firstDate,
        split.after.rule,
        FIRST_DAY_AND_AFTER_SPLIT_OFF,
      ),
    ).toEqual(split.after.rule)
    const beforeAfterUpdate = specialDatesBetween(
      FIRST_DATE,
      split.before!.rule,
      FIRST_DATE,
      '2028-01-12',
      FIRST_DAY_AND_AFTER_SPLIT_OFF,
    )
    const afterAfterUpdate = specialDatesBetween(
      split.after.firstDate,
      split.after.rule,
      split.after.firstDate,
      '2028-01-12',
      FIRST_DAY_AND_AFTER_SPLIT_OFF,
    )
    const allAfterUpdate = specialDatesBetween(
      FIRST_DATE,
      rule,
      FIRST_DATE,
      '2028-01-12',
      FIRST_DAY_AND_AFTER_SPLIT_OFF,
    )
    expect([...beforeAfterUpdate, ...afterAfterUpdate]).toEqual(allAfterUpdate)
  })

  it('带 count：首次日期放假时，第一次是后面第一个工作日，拆开总数不变', () => {
    const rule = buildSpecialRule(
      FIRST_DATE,
      { type: 'workday_cn', count: 3 },
      NO_HOLIDAYS,
    )
    expect(parseSpecialRule(FIRST_DATE, rule, FIRST_DAY_OFF)).toEqual(rule)
    expect(
      specialDatesBetween(
        FIRST_DATE,
        rule,
        FIRST_DATE,
        '2028-01-31',
        FIRST_DAY_OFF,
      ),
    ).toEqual(['2028-01-04', '2028-01-05', '2028-01-06'])
    expect(
      specialOccurrenceNumber(FIRST_DATE, rule, '2028-01-04', FIRST_DAY_OFF),
    ).toBe(1)
    expect(
      specialOccurrenceNumber(FIRST_DATE, rule, '2028-01-06', FIRST_DAY_OFF),
    ).toBe(3)
    expect(
      specialOccurrenceNumber(FIRST_DATE, rule, '2028-01-07', FIRST_DAY_OFF),
    ).toBeNull()
    expect(specialOccurrenceAt(FIRST_DATE, rule, 1, FIRST_DAY_OFF)).toBe(
      '2028-01-04',
    )
    expect(specialOccurrenceAt(FIRST_DATE, rule, 3, FIRST_DAY_OFF)).toBe(
      '2028-01-06',
    )
    expect(specialOccurrenceAt(FIRST_DATE, rule, 4, FIRST_DAY_OFF)).toBeNull()
    expect(
      describeSpecialRule(
        FIRST_DATE,
        { type: 'workday_cn', count: 3 },
        { long: true },
      ),
    ).toBe('法定工作日，一共 3 次')

    const split = splitSpecialRule(
      FIRST_DATE,
      rule,
      '2028-01-05',
      FIRST_DAY_OFF,
    )
    expect(split).toEqual({
      before: {
        firstDate: FIRST_DATE,
        rule: { type: 'workday_cn', until: '2028-01-04' },
      },
      after: { firstDate: '2028-01-05', rule: { type: 'workday_cn', count: 2 } },
    })
    const beforeDates = specialDatesBetween(
      FIRST_DATE,
      split.before!.rule,
      FIRST_DATE,
      '2028-01-31',
      FIRST_DAY_OFF,
    )
    const afterDates = specialDatesBetween(
      split.after.firstDate,
      split.after.rule,
      split.after.firstDate,
      '2028-01-31',
      FIRST_DAY_OFF,
    )
    expect(beforeDates).toEqual(['2028-01-04'])
    expect(afterDates).toEqual(['2028-01-05', '2028-01-06'])
    expect(beforeDates.length + afterDates.length).toBe(3)
  })

  it('带 until：首次日期放假时照常算到结束日期', () => {
    const rule = buildSpecialRule(
      FIRST_DATE,
      { type: 'workday_cn', until: '2028-01-07' },
      NO_HOLIDAYS,
    )
    expect(parseSpecialRule(FIRST_DATE, rule, FIRST_DAY_OFF)).toEqual(rule)
    expect(
      specialDatesBetween(
        FIRST_DATE,
        rule,
        FIRST_DATE,
        '2028-01-31',
        FIRST_DAY_OFF,
      ),
    ).toEqual(['2028-01-04', '2028-01-05', '2028-01-06', '2028-01-07'])
    expect(
      specialOccurrenceNumber(FIRST_DATE, rule, '2028-01-04', FIRST_DAY_OFF),
    ).toBe(1)
    expect(
      specialOccurrenceNumber(FIRST_DATE, rule, '2028-01-07', FIRST_DAY_OFF),
    ).toBe(4)
    expect(
      specialOccurrenceNumber(FIRST_DATE, rule, '2028-01-10', FIRST_DAY_OFF),
    ).toBeNull()
    expect(specialOccurrenceAt(FIRST_DATE, rule, 1, FIRST_DAY_OFF)).toBe(
      '2028-01-04',
    )
    expect(specialOccurrenceAt(FIRST_DATE, rule, 4, FIRST_DAY_OFF)).toBe(
      '2028-01-07',
    )
    expect(specialOccurrenceAt(FIRST_DATE, rule, 5, FIRST_DAY_OFF)).toBeNull()
    expect(
      describeSpecialRule(
        FIRST_DATE,
        { type: 'workday_cn', until: '2028-01-07' },
        { long: true },
      ),
    ).toBe('法定工作日，到 1月7日 周五')

    const split = splitSpecialRule(
      FIRST_DATE,
      rule,
      '2028-01-06',
      FIRST_DAY_OFF,
    )
    expect(split).toEqual({
      before: {
        firstDate: FIRST_DATE,
        rule: { type: 'workday_cn', until: '2028-01-05' },
      },
      after: {
        firstDate: '2028-01-06',
        rule: { type: 'workday_cn', until: '2028-01-07' },
      },
    })
    const beforeDates = specialDatesBetween(
      FIRST_DATE,
      split.before!.rule,
      FIRST_DATE,
      '2028-01-31',
      FIRST_DAY_OFF,
    )
    const afterDates = specialDatesBetween(
      split.after.firstDate,
      split.after.rule,
      split.after.firstDate,
      '2028-01-31',
      FIRST_DAY_OFF,
    )
    expect(beforeDates).toEqual(['2028-01-04', '2028-01-05'])
    expect(afterDates).toEqual(['2028-01-06', '2028-01-07'])
  })

  it('反过来：数据更新后首次日期（周六）变成调休上班，就算第一次和发生日', () => {
    const saturday = '2028-01-08'
    expect(() =>
      buildSpecialRule(saturday, { type: 'workday_cn' }, NO_HOLIDAYS),
    ).toThrow(/对不上/)

    const MAKEUP_HOLIDAYS: SpecialHolidayData = {
      '2028': { off: [], work: [saturday] },
    }
    const rule = buildSpecialRule(
      saturday,
      { type: 'workday_cn' },
      MAKEUP_HOLIDAYS,
    )
    expect(rule).toEqual({ type: 'workday_cn' })
    expect(parseSpecialRule(saturday, rule, MAKEUP_HOLIDAYS)).toEqual(rule)
    expect(parseSpecialRule(saturday, rule, NO_HOLIDAYS)).toEqual(rule)
    expect(
      specialDatesBetween(saturday, rule, saturday, '2028-01-10', NO_HOLIDAYS),
    ).toEqual(['2028-01-10'])
    expect(
      specialDatesBetween(
        saturday,
        rule,
        saturday,
        '2028-01-10',
        MAKEUP_HOLIDAYS,
      ),
    ).toEqual(['2028-01-08', '2028-01-10'])
    expect(
      specialOccurrenceNumber(saturday, rule, saturday, MAKEUP_HOLIDAYS),
    ).toBe(1)
    expect(
      specialOccurrenceNumber(saturday, rule, '2028-01-10', MAKEUP_HOLIDAYS),
    ).toBe(2)
    expect(
      specialOccurrenceNumber(saturday, rule, saturday, NO_HOLIDAYS),
    ).toBeNull()
    expect(specialOccurrenceAt(saturday, rule, 1, MAKEUP_HOLIDAYS)).toBe(
      saturday,
    )
    expect(
      describeSpecialRule(saturday, { type: 'workday_cn' }),
    ).toBe('法定工作日')
    expect(
      splitSpecialRule(saturday, rule, '2028-01-10', MAKEUP_HOLIDAYS),
    ).toEqual({
      before: {
        firstDate: saturday,
        rule: { type: 'workday_cn', until: '2028-01-09' },
      },
      after: { firstDate: '2028-01-10', rule: { type: 'workday_cn' } },
    })
  })
})

// ---------- 固定种子随机对照 ----------

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
}

function randomInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

function lunarDayMatches(
  lunar: ReturnType<typeof getLunarDay>,
  date: string,
  ruleDay: number,
): boolean {
  if (lunar.day === ruleDay) return true
  if (ruleDay === 30 && lunar.day === 29) {
    return getLunarDay(addDays(date, 1)).day === 1
  }
  return false
}

/** 同一年里，这个平月后面是不是紧跟着同名闰月。 */
function hasLeapMonthAfter(date: string, month: number): boolean {
  for (let offset = 1; offset <= 32; offset += 1) {
    const lunar = getLunarDay(addDays(date, offset))
    if (lunar.day !== 1) continue
    return lunar.month === month && lunar.isLeapMonth
  }
  return false
}

function matchesRef(date: string, rule: SpecialRecurrenceRule): boolean {
  if (rule.type === 'workday_cn') return isWorkdayRef(date)
  const lunar = getLunarDay(date)
  if (rule.type === 'lunar_monthly') {
    return lunarDayMatches(lunar, date, rule.lunarDay)
  }
  if (lunar.month !== rule.lunarMonth) return false
  if (!lunarDayMatches(lunar, date, rule.lunarDay)) return false
  if (!rule.leap) return !lunar.isLeapMonth
  if (lunar.isLeapMonth) return true
  return !hasLeapMonthAfter(date, rule.lunarMonth)
}

function bruteOccurrences(
  firstDate: string,
  rule: SpecialRecurrenceRule,
  rangeStart: string,
  rangeEnd: string,
): { dates: string[]; ordinalByDate: Map<string, number> } {
  let lastDate = rangeEnd < SUPPORTED_END ? rangeEnd : SUPPORTED_END
  if (rule.until !== undefined && rule.until < lastDate) lastDate = rule.until
  let ordinal = 0
  const dates: string[] = []
  const ordinalByDate = new Map<string, number>()
  for (
    let date = firstDate;
    date <= lastDate;
    date = addDays(date, 1)
  ) {
    if (!matchesRef(date, rule)) continue
    ordinal += 1
    if (rule.count !== undefined && ordinal > rule.count) break
    if (date >= rangeStart && date >= firstDate) {
      dates.push(date)
      ordinalByDate.set(date, ordinal)
    }
  }
  return { dates, ordinalByDate }
}

describe('固定种子随机对照', () => {
  it(
    '2000 组：和一天一天数过去的笨办法比，三种规则、三种结束、随机范围',
    () => {
      const rng = mulberry32(0x1f041024)
      const groupCount = 2000
      const counts = {
        lunar_monthly: 0,
        lunar_yearly: 0,
        workday_cn: 0,
        never: 0,
        until: 0,
        count: 0,
      }

      for (let group = 0; group < groupCount; group += 1) {
        const typeRoll = rng()
        const type: SpecialRecurrenceRule['type'] =
          typeRoll < 1 / 3
            ? 'lunar_monthly'
            : typeRoll < 2 / 3
              ? 'lunar_yearly'
              : 'workday_cn'
        counts[type] += 1

        let firstDate: string
        let option: SpecialRecurrenceOption
        if (type === 'workday_cn') {
          const year =
            rng() < 0.3
              ? rng() < 0.5
                ? 2026
                : 2027
              : randomInt(rng, 1990, 2045)
          let candidate = addDays(formatDate(year, 1, 1), randomInt(rng, 0, 364))
          for (let tries = 0; tries < 60 && !isWorkdayRef(candidate); tries += 1) {
            candidate = addDays(candidate, 1)
          }
          firstDate = candidate
          option = { type: 'workday_cn' }
        } else if (type === 'lunar_monthly') {
          const candidate = addDays(
            '1995-01-01',
            randomInt(rng, 0, 16_000),
          )
          const lunar = getLunarDay(candidate)
          if (rng() < 0.25) {
            const next = getLunarDay(addDays(candidate, 1))
            const isLastDay =
              lunar.day === 30 || (lunar.day === 29 && next.day === 1)
            firstDate = candidate
            option = isLastDay
              ? { type: 'lunar_monthly', lunarDay: 30 }
              : { type: 'lunar_monthly' }
          } else {
            firstDate = candidate
            option = { type: 'lunar_monthly' }
          }
        } else {
          let candidate: string
          if (rng() < 0.2) {
            // 找一天在闰月里的，覆盖 leap: true。
            const year = randomInt(rng, 1990, 2040)
            candidate = formatDate(year, 1, 1)
            let offset = 0
            while (offset < 366 && !getLunarDay(candidate).isLeapMonth) {
              candidate = addDays(candidate, 1)
              offset += 1
            }
            if (offset >= 366) {
              candidate = addDays('1995-01-01', randomInt(rng, 0, 16_000))
            }
          } else {
            candidate = addDays('1995-01-01', randomInt(rng, 0, 16_000))
          }
          firstDate = candidate
          const lunar = getLunarDay(firstDate)
          const next = getLunarDay(addDays(firstDate, 1))
          const isLastDay =
            lunar.day === 30 || (lunar.day === 29 && next.day === 1)
          option =
            rng() < 0.15 && isLastDay
              ? { type: 'lunar_yearly', lunarDay: 30 }
              : { type: 'lunar_yearly' }
        }

        const endRoll = rng()
        if (endRoll < 1 / 3) {
          counts.never += 1
        } else if (endRoll < 2 / 3) {
          counts.until += 1
          ;(option as { until?: string }).until = addDays(
            firstDate,
            randomInt(rng, 0, 450),
          )
        } else {
          counts.count += 1
          ;(option as { count?: number }).count = randomInt(rng, 1, 8)
        }

        const rule = buildSpecialRule(firstDate, option)
        expect(parseSpecialRule(firstDate, rule)).toEqual(rule)

        const rangeStart = addDays(firstDate, randomInt(rng, -120, 120))
        const rangeEnd = addDays(rangeStart, randomInt(rng, 0, 400))
        const expected = bruteOccurrences(
          firstDate,
          rule,
          rangeStart,
          rangeEnd,
        )
        const actual = specialDatesBetween(
          firstDate,
          rule,
          rangeStart,
          rangeEnd,
        )
        expect(actual, `第 ${group + 1} 组 ${JSON.stringify(rule)}`).toEqual(
          expected.dates,
        )

        // 第几次和第 n 次互相对得上（每组的首、中、尾抽样）。
        const sampleIndexes = new Set<number>()
        if (expected.dates.length > 0) {
          sampleIndexes.add(0)
          sampleIndexes.add(Math.floor(expected.dates.length / 2))
          sampleIndexes.add(expected.dates.length - 1)
        }
        for (const index of sampleIndexes) {
          const date = expected.dates[index]
          const ordinal = expected.ordinalByDate.get(date)
          expect(ordinal, date).toBeDefined()
          expect(
            specialOccurrenceNumber(firstDate, rule, date),
            `第 ${group + 1} 组 ${date}`,
          ).toBe(ordinal)
          expect(
            specialOccurrenceAt(firstDate, rule, ordinal!),
            `第 ${group + 1} 组 ${date}`,
          ).toBe(date)
        }

        // 不在结果里的日子，第几次返回 null。
        for (const offset of [0, 1, 17, 63]) {
          const date = addDays(rangeStart, offset)
          if (date < firstDate || date > rangeEnd || date > SUPPORTED_END) {
            continue
          }
          if (expected.dates.includes(date)) continue
          expect(
            specialOccurrenceNumber(firstDate, rule, date),
            `第 ${group + 1} 组 ${date} 不是发生日`,
          ).toBeNull()
          break
        }

        // 拆成两段：合起来和没拆一样，次数也对。
        let splitDate = firstDate
        if (expected.dates.length >= 2) {
          splitDate =
            expected.dates[randomInt(rng, 1, expected.dates.length - 1)]
        } else if (expected.dates.length === 1) {
          splitDate = expected.dates[0]
        }
        const split = splitSpecialRule(firstDate, rule, splitDate)
        const beforeDates =
          split.before === null
            ? []
            : specialDatesBetween(
                firstDate,
                split.before.rule,
                rangeStart,
                rangeEnd,
              )
        const afterDates = specialDatesBetween(
          split.after.firstDate,
          split.after.rule,
          rangeStart,
          rangeEnd,
        )
        expect(
          [...beforeDates, ...afterDates],
          `第 ${group + 1} 组拆分 ${JSON.stringify(rule)} @ ${splitDate}`,
        ).toEqual(actual)

        if (split.before === null) {
          expect(split.after.firstDate).toBe(splitDate)
          expect(split.after.rule).toEqual(rule)
        } else {
          expect(split.before.firstDate).toBe(firstDate)
          expect(split.before.rule.until).toBe(addDays(splitDate, -1))
          expect(split.before.rule.count).toBeUndefined()
        }
        const splitOrdinal =
          expected.ordinalByDate.get(splitDate) ??
          specialOccurrenceNumber(firstDate, rule, splitDate)
        if (splitOrdinal !== null) {
          if (rule.count !== undefined) {
            expect(split.after.rule.count).toBe(
              rule.count - (splitOrdinal - 1),
            )
          } else {
            expect(split.after.rule.count).toBeUndefined()
            expect(split.after.rule.until).toBe(rule.until)
          }
        }
        if (split.before !== null) {
          const beforeAll = specialDatesBetween(
            firstDate,
            split.before.rule,
            firstDate,
            SUPPORTED_END,
          ).length
          const afterAll = specialDatesBetween(
            splitDate,
            split.after.rule,
            splitDate,
            SUPPORTED_END,
          ).length
          if (rule.count !== undefined) {
            expect(beforeAll + afterAll, `第 ${group + 1} 组总次数`).toBe(
              rule.count,
            )
          }
        }
      }

      expect(counts.lunar_monthly).toBeGreaterThan(0)
      expect(counts.lunar_yearly).toBeGreaterThan(0)
      expect(counts.workday_cn).toBeGreaterThan(0)
      expect(counts.never).toBeGreaterThan(0)
      expect(counts.until).toBeGreaterThan(0)
      expect(counts.count).toBeGreaterThan(0)
    },
    30_000,
  )
})
