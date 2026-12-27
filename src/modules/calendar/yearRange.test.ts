import { describe, expect, it } from 'vitest'
import { holidayDaysInMonth, yearRange } from './yearRange'

describe('年历显示的年份范围', () => {
  it('平时是今天前后各 10 年', () => {
    expect(yearRange('2026-12-24', 2026)).toEqual({
      from: 2016,
      to: 2036,
    })
  })

  it('正在看的年份更远时，加长到那一年', () => {
    expect(yearRange('2026-12-24', 2060)).toEqual({
      from: 2016,
      to: 2060,
    })
    expect(yearRange('2026-12-24', 2008)).toEqual({
      from: 2008,
      to: 2036,
    })
  })

  it('不早于 1900，不晚于 2100', () => {
    expect(yearRange('2026-12-24', 1900)).toEqual({
      from: 1900,
      to: 2036,
    })
    expect(yearRange('2026-12-24', 2100)).toEqual({
      from: 2016,
      to: 2100,
    })
    expect(yearRange('2026-12-24', 1800)).toEqual({
      from: 1900,
      to: 2036,
    })
    expect(yearRange('2026-12-24', 2200)).toEqual({
      from: 2016,
      to: 2100,
    })
    expect(yearRange('1900-01-01', 1900)).toEqual({
      from: 1900,
      to: 1910,
    })
    expect(yearRange('2100-12-31', 2100)).toEqual({
      from: 2090,
      to: 2100,
    })
  })
})

describe('某年某月哪几天放假', () => {
  it('2026 年 10 月是 1 到 7 日', () => {
    expect(holidayDaysInMonth(2026, 10)).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ])
  })

  it('2026 年 2 月是 15 到 23 日', () => {
    expect(holidayDaysInMonth(2026, 2)).toEqual([
      15, 16, 17, 18, 19, 20, 21, 22, 23,
    ])
  })

  it('没公布放假安排的年份返回空', () => {
    expect(holidayDaysInMonth(2030, 10)).toEqual([])
    expect(holidayDaysInMonth(2025, 1)).toEqual([])
  })
})
