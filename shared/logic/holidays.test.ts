import { describe, expect, it } from 'vitest'
import holidaysJson from '../data/holidays-cn.json'
import { addDays, parseDateParts, weekdayIndexMonday } from './dateTime'
import { getHoliday, isMakeupWorkday } from './holidays'

interface ExpectedYear {
  off: Array<{ name: string; from: string; to: string }>
  work: string[]
}

// docs/07 第 3.1 节（国务院办公厅通知）原样抄在这里，核对数据文件本身。
const EXPECTED: Record<string, ExpectedYear> = {
  '2026': {
    off: [
      { name: '元旦', from: '2026-01-01', to: '2026-01-03' },
      { name: '春节', from: '2026-02-15', to: '2026-02-23' },
      { name: '清明', from: '2026-04-04', to: '2026-04-06' },
      { name: '劳动节', from: '2026-05-01', to: '2026-05-05' },
      { name: '端午', from: '2026-06-19', to: '2026-06-21' },
      { name: '中秋', from: '2026-09-25', to: '2026-09-27' },
      { name: '国庆', from: '2026-10-01', to: '2026-10-07' },
    ],
    work: [
      '2026-01-04',
      '2026-02-14',
      '2026-02-28',
      '2026-05-09',
      '2026-09-20',
      '2026-10-10',
    ],
  },
  '2027': {
    off: [
      { name: '元旦', from: '2027-01-01', to: '2027-01-03' },
      { name: '春节', from: '2027-02-05', to: '2027-02-13' },
      { name: '清明', from: '2027-04-03', to: '2027-04-05' },
      { name: '劳动节', from: '2027-05-01', to: '2027-05-05' },
      { name: '端午', from: '2027-06-09', to: '2027-06-09' },
      { name: '中秋', from: '2027-09-15', to: '2027-09-15' },
      { name: '国庆', from: '2027-10-01', to: '2027-10-07' },
    ],
    work: [
      '2027-01-31',
      '2027-02-14',
      '2027-05-08',
      '2027-09-26',
      '2027-10-09',
    ],
  },
}

const data = holidaysJson as unknown as Record<string, ExpectedYear>

describe('放假数据本身', () => {
  it('内容与 docs/07 第 3.1 节完全一致，只有 2026 和 2027 两年', () => {
    expect(Object.keys(data).sort()).toEqual(['2026', '2027'])
    expect(data).toEqual(EXPECTED)
  })

  it('日期都合法、from ≤ to、同一年内不重叠、调休上班是周六或周日且不在放假区间里', () => {
    for (const [year, entry] of Object.entries(data)) {
      const ranges = [...entry.off].sort((a, b) =>
        a.from < b.from ? -1 : a.from > b.from ? 1 : 0,
      )
      let previousTo = ''
      for (const range of ranges) {
        const from = parseDateParts(range.from)
        const to = parseDateParts(range.to)
        expect(from, `${year} ${range.name} from`).not.toBeNull()
        expect(to, `${year} ${range.name} to`).not.toBeNull()
        expect(range.from <= range.to, `${year} ${range.name}`).toBe(true)
        expect(range.from.startsWith(`${year}-`)).toBe(true)
        expect(range.to.startsWith(`${year}-`)).toBe(true)
        if (previousTo !== '') {
          expect(
            range.from > previousTo,
            `${year} 的假期重叠：${previousTo} 和 ${range.from}`,
          ).toBe(true)
        }
        previousTo = range.to
      }
      for (const date of entry.work) {
        expect(parseDateParts(date), date).not.toBeNull()
        expect(date.startsWith(`${year}-`)).toBe(true)
        const weekday = weekdayIndexMonday(date)
        expect([5, 6], `${date} 不是周六或周日`).toContain(weekday)
        expect(
          ranges.some((range) => date >= range.from && date <= range.to),
          `${date} 调休上班却在放假区间里`,
        ).toBe(false)
      }
      expect(new Set(entry.work).size).toBe(entry.work.length)
    }
  })

  it('2026 一共放 33 天，2027 一共放 29 天', () => {
    const countDays = (entry: ExpectedYear): number =>
      entry.off.reduce((sum, range) => {
        let count = 0
        for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
          count += 1
        }
        return sum + count
      }, 0)
    expect(countDays(data['2026']!)).toBe(33)
    expect(countDays(data['2027']!)).toBe(29)
  })
})

describe('getHoliday / isMakeupWorkday', () => {
  it('每个假期的第一天、最后一天、前一天、后一天', () => {
    for (const [year, entry] of Object.entries(EXPECTED)) {
      for (const range of entry.off) {
        let total = 0
        for (
          let day = range.from;
          day <= range.to;
          day = addDays(day, 1)
        ) {
          total += 1
        }
        expect(getHoliday(range.from)).toEqual({
          name: range.name,
          day: 1,
          total,
        })
        expect(getHoliday(range.to)).toEqual({
          name: range.name,
          day: total,
          total,
        })
        expect(getHoliday(addDays(range.from, -1)), year).toBeNull()
        expect(getHoliday(addDays(range.to, 1)), year).toBeNull()
      }
    }
  })

  it('假期中间的每一天，第几天、共几天都对', () => {
    for (const entry of Object.values(EXPECTED)) {
      for (const range of entry.off) {
        let total = 0
        for (
          let day = range.from;
          day <= range.to;
          day = addDays(day, 1)
        ) {
          total += 1
        }
        let index = 1
        for (
          let day = range.from;
          day <= range.to;
          day = addDays(day, 1), index += 1
        ) {
          expect(getHoliday(day)).toEqual({
            name: range.name,
            day: index,
            total,
          })
        }
      }
    }
  })

  it('调休上班的每一天都是 true，其他日子是 false', () => {
    for (const entry of Object.values(EXPECTED)) {
      for (const date of entry.work) {
        expect(isMakeupWorkday(date), date).toBe(true)
      }
      for (const range of entry.off) {
        for (
          let day = range.from;
          day <= range.to;
          day = addDays(day, 1)
        ) {
          expect(isMakeupWorkday(day), day).toBe(false)
        }
      }
    }
    expect(isMakeupWorkday('2026-01-05')).toBe(false)
    expect(isMakeupWorkday('2027-01-30')).toBe(false)
  })

  it('没有数据的年份一律返回 null / false，不报错', () => {
    for (const date of [
      '2025-10-01',
      '2028-01-01',
      '1900-01-01',
      '2100-12-31',
      '1999-05-01',
    ]) {
      expect(() => getHoliday(date)).not.toThrow()
      expect(() => isMakeupWorkday(date)).not.toThrow()
      expect(getHoliday(date)).toBeNull()
      expect(isMakeupWorkday(date)).toBe(false)
    }
  })
})
