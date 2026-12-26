import { describe, expect, it } from 'vitest'
import { addDays } from './dateTime.ts'
import {
  FESTIVAL_IDS,
  FESTIVAL_LABELS,
  festivalDisplayName,
  getFestival,
  getFestivalOccurrences,
} from './festival.ts'
import type { FestivalId, LunarLookup } from './festival.ts'
import { getFestivals, getLunarDay } from './lunar.ts'

const noLunar: LunarLookup = () => null

function fakeLunar(
  table: Record<string, { month: number; day: number; isLeapMonth?: boolean }>,
): LunarLookup {
  return (date) => table[date] ?? null
}

/** 用造出来的农历表检查范围：从 start 开始连续给农历月日。 */
function sequentialLunar(
  startDate: string,
  first: { month: number; day: number; days: number },
): LunarLookup {
  const table: Record<string, { month: number; day: number }> = {}
  for (let i = 0; i < first.days; i += 1) {
    table[addDays(startDate, i)] = { month: first.month, day: first.day + i }
  }
  return fakeLunar(table)
}

describe('11 个节日的名字', () => {
  it('清单里 11 个，名字和原型 LIFE 一致', () => {
    expect(FESTIVAL_IDS).toHaveLength(11)
    expect(FESTIVAL_IDS.map((id) => FESTIVAL_LABELS[id])).toEqual([
      '圣诞节',
      '元旦',
      '春节',
      '元宵节',
      '情人节',
      '儿童节',
      '端午节',
      '七夕',
      '中秋节',
      '国庆节',
      '万圣节',
    ])
    expect(festivalDisplayName('christmas', '2026-12-25')).toBe('圣诞')
    expect(festivalDisplayName('newyear', '2026-12-31')).toBe('跨年')
    expect(festivalDisplayName('newyear', '2027-01-01')).toBe('元旦')
    expect(festivalDisplayName('spring')).toBe('春节')
  })
})

describe('公历节日的范围与正日子', () => {
  it('圣诞：12月20日到26日，25日正日子', () => {
    const options = { lunar: noLunar }
    expect(getFestival('2026-12-19', options)).toBeNull()
    expect(getFestival('2026-12-20', options)).toBe('christmas')
    expect(getFestival('2026-12-24', options)).toBe('christmas')
    expect(getFestival('2026-12-25', options)).toBe('christmas')
    expect(getFestival('2026-12-26', options)).toBe('christmas')
    expect(getFestival('2026-12-27', options)).toBeNull()
    expect(
      getFestivalOccurrences('2026-12-25', options)[0]?.positive,
    ).toBe(true)
    expect(
      getFestivalOccurrences('2026-12-20', options)[0]?.positive,
    ).toBe(false)
  })

  it('跨年元旦：12月30日到1月3日，12月31日和1月1日正日子', () => {
    const options = { lunar: noLunar }
    expect(getFestival('2026-12-29', options)).toBeNull()
    expect(getFestival('2026-12-30', options)).toBe('newyear')
    expect(getFestival('2026-12-31', options)).toBe('newyear')
    expect(getFestival('2027-01-01', options)).toBe('newyear')
    expect(getFestival('2027-01-02', options)).toBe('newyear')
    expect(getFestival('2027-01-03', options)).toBe('newyear')
    expect(getFestival('2027-01-04', options)).toBeNull()
    expect(
      getFestivalOccurrences('2026-12-31', options)[0]?.positive,
    ).toBe(true)
    expect(
      getFestivalOccurrences('2027-01-01', options)[0]?.positive,
    ).toBe(true)
    expect(
      getFestivalOccurrences('2026-12-30', options)[0]?.positive,
    ).toBe(false)
    expect(
      getFestivalOccurrences('2027-01-02', options)[0]?.positive,
    ).toBe(false)
    expect(getFestivalOccurrences('2026-12-30', options)[0]).toMatchObject({
      start: '2026-12-30',
      end: '2027-01-03',
    })
    expect(getFestivalOccurrences('2027-01-02', options)[0]).toMatchObject({
      start: '2026-12-30',
      end: '2027-01-03',
    })
  })

  it('情人节、儿童节只有当天', () => {
    const options = { lunar: noLunar }
    expect(getFestival('2026-02-13', options)).toBeNull()
    expect(getFestival('2026-02-14', options)).toBe('love')
    expect(getFestival('2026-02-15', options)).toBeNull()
    expect(getFestival('2026-05-31', options)).toBeNull()
    expect(getFestival('2026-06-01', options)).toBe('kids')
    expect(getFestival('2026-06-02', options)).toBeNull()
    expect(getFestivalOccurrences('2026-02-14', options)[0]?.positive).toBe(
      true,
    )
  })

  it('国庆 10月1日到7日，10月1日正日子', () => {
    const options = { lunar: noLunar }
    expect(getFestival('2026-09-30', options)).toBeNull()
    expect(getFestival('2026-10-01', options)).toBe('nation')
    expect(getFestival('2026-10-07', options)).toBe('nation')
    expect(getFestival('2026-10-08', options)).toBeNull()
    expect(getFestivalOccurrences('2026-10-01', options)[0]?.positive).toBe(
      true,
    )
    expect(getFestivalOccurrences('2026-10-06', options)[0]?.positive).toBe(
      false,
    )
  })

  it('万圣夜 10月30日到31日，31日正日子', () => {
    const options = { lunar: noLunar }
    expect(getFestival('2026-10-29', options)).toBeNull()
    expect(getFestival('2026-10-30', options)).toBe('ween')
    expect(getFestival('2026-10-31', options)).toBe('ween')
    expect(getFestival('2026-11-01', options)).toBeNull()
    expect(getFestivalOccurrences('2026-10-31', options)[0]?.positive).toBe(
      true,
    )
    expect(getFestivalOccurrences('2026-10-30', options)[0]?.positive).toBe(
      false,
    )
  })
})

describe('春节：除夕前 3 天到初七，除夕按初一前一天算', () => {
  it('除夕在腊月廿九：2026-02-10 除夕，2026-02-11 初一', () => {
    const table: Record<string, { month: number; day: number }> = {}
    // 造一段假的农历：02-06 腊月廿五 … 02-10 廿九，02-11 正月初一 …
    for (let day = 6; day <= 10; day += 1) {
      table[`2026-02-${String(day).padStart(2, '0')}`] = {
        month: 12,
        day: day + 19,
      }
    }
    for (let day = 11; day <= 18; day += 1) {
      table[`2026-02-${String(day).padStart(2, '0')}`] = {
        month: 1,
        day: day - 10,
      }
    }
    const lunar = fakeLunar(table)
    expect(getFestival('2026-02-06', { lunar })).toBeNull()
    expect(getFestival('2026-02-07', { lunar })).toBe('spring')
    expect(getFestival('2026-02-10', { lunar })).toBe('spring')
    expect(getFestival('2026-02-11', { lunar })).toBe('spring')
    expect(getFestival('2026-02-17', { lunar })).toBe('spring')
    expect(getFestival('2026-02-18', { lunar })).toBeNull()
    expect(
      getFestivalOccurrences('2026-02-07', { lunar })[0],
    ).toMatchObject({ id: 'spring', positive: false, start: '2026-02-07' })
    expect(
      getFestivalOccurrences('2026-02-10', { lunar })[0],
    ).toMatchObject({ id: 'spring', positive: true })
    expect(
      getFestivalOccurrences('2026-02-11', { lunar })[0],
    ).toMatchObject({ id: 'spring', positive: true })
    expect(
      getFestivalOccurrences('2026-02-17', { lunar })[0],
    ).toMatchObject({ id: 'spring', positive: false, end: '2026-02-17' })
  })

  it('除夕在腊月三十：2027-02-05 除夕，2027-02-06 初一', () => {
    const table: Record<string, { month: number; day: number }> = {}
    for (let day = 1; day <= 5; day += 1) {
      table[`2027-02-${String(day).padStart(2, '0')}`] = {
        month: 12,
        day: day + 25,
      }
    }
    for (let day = 6; day <= 13; day += 1) {
      table[`2027-02-${String(day).padStart(2, '0')}`] = {
        month: 1,
        day: day - 5,
      }
    }
    const lunar = fakeLunar(table)
    expect(getFestival('2027-02-01', { lunar })).toBeNull()
    expect(getFestival('2027-02-02', { lunar })).toBe('spring')
    expect(getFestival('2027-02-05', { lunar })).toBe('spring')
    expect(getFestival('2027-02-06', { lunar })).toBe('spring')
    expect(getFestival('2027-02-12', { lunar })).toBe('spring')
    expect(getFestival('2027-02-13', { lunar })).toBeNull()
    expect(
      getFestivalOccurrences('2027-02-05', { lunar })[0]?.positive,
    ).toBe(true)
    expect(
      getFestivalOccurrences('2027-02-06', { lunar })[0]?.positive,
    ).toBe(true)
    expect(
      getFestivalOccurrences('2027-02-02', { lunar })[0]?.start,
    ).toBe('2027-02-02')
  })
})

describe('农历节日的范围与正日子（造出来的农历数据）', () => {
  it('元宵：正月十四到十六，十五正日子', () => {
    const lunar = sequentialLunar('2026-03-01', {
      month: 1,
      day: 13,
      days: 5,
    })
    expect(getFestival('2026-03-01', { lunar })).toBeNull()
    expect(getFestival('2026-03-02', { lunar })).toBe('lantern')
    expect(getFestival('2026-03-03', { lunar })).toBe('lantern')
    expect(getFestival('2026-03-04', { lunar })).toBe('lantern')
    expect(getFestival('2026-03-05', { lunar })).toBeNull()
    expect(
      getFestivalOccurrences('2026-03-03', { lunar })[0]?.positive,
    ).toBe(true)
    expect(
      getFestivalOccurrences('2026-03-02', { lunar })[0]?.positive,
    ).toBe(false)
  })

  it('端午：五月初四到初五', () => {
    const lunar = sequentialLunar('2026-06-10', {
      month: 5,
      day: 3,
      days: 4,
    })
    expect(getFestival('2026-06-10', { lunar })).toBeNull()
    expect(getFestival('2026-06-11', { lunar })).toBe('boat')
    expect(getFestival('2026-06-12', { lunar })).toBe('boat')
    expect(getFestival('2026-06-13', { lunar })).toBeNull()
    expect(
      getFestivalOccurrences('2026-06-12', { lunar })[0]?.positive,
    ).toBe(true)
    expect(
      getFestivalOccurrences('2026-06-11', { lunar })[0]?.positive,
    ).toBe(false)
  })

  it('七夕：只有当天', () => {
    const lunar = sequentialLunar('2026-08-01', {
      month: 7,
      day: 6,
      days: 3,
    })
    expect(getFestival('2026-08-01', { lunar })).toBeNull()
    expect(getFestival('2026-08-02', { lunar })).toBe('qixi')
    expect(getFestival('2026-08-03', { lunar })).toBeNull()
    expect(getFestivalOccurrences('2026-08-02', { lunar })[0]?.positive).toBe(
      true,
    )
  })

  it('中秋：前 2 天到后 1 天，十五正日子', () => {
    const lunar = sequentialLunar('2026-09-20', {
      month: 8,
      day: 12,
      days: 6,
    })
    expect(getFestival('2026-09-20', { lunar })).toBeNull()
    expect(getFestival('2026-09-21', { lunar })).toBe('moon')
    expect(getFestival('2026-09-22', { lunar })).toBe('moon')
    expect(getFestival('2026-09-23', { lunar })).toBe('moon')
    expect(getFestival('2026-09-24', { lunar })).toBe('moon')
    expect(getFestival('2026-09-25', { lunar })).toBeNull()
    expect(
      getFestivalOccurrences('2026-09-23', { lunar })[0]?.positive,
    ).toBe(true)
    expect(
      getFestivalOccurrences('2026-09-24', { lunar })[0]?.positive,
    ).toBe(false)
  })

  it('闰月不算农历节日', () => {
    const lunar = fakeLunar({
      '2026-09-20': { month: 8, day: 13, isLeapMonth: true },
      '2026-09-22': { month: 8, day: 15, isLeapMonth: true },
    })
    expect(getFestival('2026-09-20', { lunar })).toBeNull()
    expect(getFestival('2026-09-22', { lunar })).toBeNull()
  })

  it('默认农历换算保留闰月标记：闰五月初四不算端午', () => {
    expect(getLunarDay('2028-06-26')).toMatchObject({
      month: 5,
      day: 4,
      isLeapMonth: true,
    })
    expect(getFestival('2028-06-26')).toBeNull()
  })
})

describe('撞在一起时的规则', () => {
  it('情人节撞春节：同一天都是正日子，农历春节优先；保护计划开着就没有情人节', () => {
    const lunar = fakeLunar({
      '2026-02-13': { month: 12, day: 29 },
      '2026-02-14': { month: 1, day: 1 },
    })
    expect(getFestival('2026-02-14', { lunar })).toBe('spring')
    expect(getFestival('2026-02-14', { lunar, solo: true })).toBe('spring')
  })

  it('情人节撞元宵：情人节正日子、元宵不是正日子时用情人节；元宵是正日子时农历优先', () => {
    const day14 = fakeLunar({ '2026-02-14': { month: 1, day: 14 } })
    expect(getFestival('2026-02-14', { lunar: day14 })).toBe('love')
    const day15 = fakeLunar({ '2026-02-14': { month: 1, day: 15 } })
    expect(getFestival('2026-02-14', { lunar: day15 })).toBe('lantern')
    expect(getFestival('2026-02-14', { lunar: day15, solo: true })).toBe(
      'lantern',
    )
  })

  it('儿童节撞端午：都是正日子，端午优先', () => {
    const lunar = fakeLunar({ '2026-06-01': { month: 5, day: 5 } })
    expect(getFestival('2026-06-01', { lunar })).toBe('boat')
  })

  it('中秋撞国庆：都是正日子，中秋优先', () => {
    const lunar = fakeLunar({ '2026-10-01': { month: 8, day: 15 } })
    expect(getFestival('2026-10-01', { lunar })).toBe('moon')
  })

  it('都不是正日子时用先开始的那个', () => {
    // 国庆 10-01 开始；中秋 8/16 是 10-03，往前数 3 天是 9-30 开始，比国庆早。
    const lunar = fakeLunar({
      '2026-10-03': { month: 8, day: 16 },
      '2026-10-04': { month: 8, day: 17 },
    })
    expect(getFestival('2026-10-03', { lunar })).toBe('moon')
    // 中秋 8/13 是 10-02（这一天开始），国庆 10-01 开始得更早。
    const lunar2 = fakeLunar({
      '2026-10-02': { month: 8, day: 13 },
      '2026-10-03': { month: 8, day: 14 },
    })
    expect(getFestival('2026-10-02', { lunar: lunar2 })).toBe('nation')
    expect(getFestival('2026-10-03', { lunar: lunar2 })).toBe('nation')
  })

  it('同一天一个正日子一个不是：用正日子那个', () => {
    // 10月2日国庆不是正日子，中秋十五是正日子。
    const lunar = fakeLunar({ '2026-10-02': { month: 8, day: 15 } })
    expect(getFestival('2026-10-02', { lunar })).toBe('moon')
    // 10月1日国庆正日子，中秋十四不是正日子。
    const lunar2 = fakeLunar({ '2026-10-01': { month: 8, day: 14 } })
    expect(getFestival('2026-10-01', { lunar: lunar2 })).toBe('nation')
  })

  it('单身狗保护计划：情人节和七夕当作没有，再看有没有别的节日', () => {
    expect(getFestival('2026-02-14', { solo: false, lunar: noLunar })).toBe(
      'love',
    )
    expect(getFestival('2026-02-14', { solo: true, lunar: noLunar })).toBeNull()
    expect(getFestival('2026-08-02', { solo: false, lunar: noLunar })).toBeNull()
    const qixiLunar = fakeLunar({ '2026-08-02': { month: 7, day: 7 } })
    expect(getFestival('2026-08-02', { lunar: qixiLunar })).toBe('qixi')
    expect(
      getFestival('2026-08-02', { lunar: qixiLunar, solo: true }),
    ).toBeNull()
    // 情人节撞元宵：保护计划去掉情人节后，元宵还在。
    const lanternLunar = fakeLunar({
      '2026-02-14': { month: 1, day: 15 },
    })
    expect(
      getFestival('2026-02-14', { lunar: lanternLunar, solo: true }),
    ).toBe('lantern')
  })
})

describe('默认农历换算（lunar.ts）', () => {
  it('docs/07 的端午、中秋（2026、2027）当天能认出来', () => {
    expect(getFestival('2026-06-19')).toBe('boat')
    expect(getFestival('2026-09-25')).toBe('moon')
    expect(getFestival('2027-06-09')).toBe('boat')
    expect(getFestival('2027-09-15')).toBe('moon')
  })

  it('超出 lunar.ts 范围不报错，当作没有农历节日', () => {
    expect(getFestival('2101-02-15')).toBeNull()
    expect(getFestival('2101-06-01')).toBe('kids')
    expect(getFestival('1899-12-15')).toBeNull()
    expect(getFestival('1899-02-14')).toBe('love')
    // 自己传进来的农历换算抛错也不报错
    expect(
      getFestival('2026-02-15', {
        lunar: () => {
          throw new Error('不在范围')
        },
      }),
    ).toBeNull()
  })

  it('2026 到 2040 年每一年的正日子都和 getFestivals 对得上', () => {
    const lunarNames: Record<string, FestivalId> = {
      除夕: 'spring',
      春节: 'spring',
      元宵: 'lantern',
      端午: 'boat',
      七夕: 'qixi',
      中秋: 'moon',
    }
    const fixedPositive: Record<string, FestivalId> = {
      '02-14': 'love',
      '06-01': 'kids',
      '10-01': 'nation',
      '10-31': 'ween',
      '12-25': 'christmas',
    }
    const lunarIds = new Set<FestivalId>([
      'spring',
      'lantern',
      'boat',
      'qixi',
      'moon',
    ])
    // 2026 到 2040 年，不是任何节日正日子、但有两个节日撞在一起的日期。
    const collisionDates: Record<string, FestivalId> = {
      '2028-10-02': 'moon',
      '2028-10-04': 'moon',
      '2031-10-02': 'moon',
      '2036-10-02': 'nation',
      '2036-10-03': 'nation',
      '2036-10-05': 'nation',
      '2039-10-03': 'moon',
    }
    const seen = new Set<FestivalId>()
    let eve29 = false
    let eve30 = false
    for (
      let date = '2026-01-01';
      date <= '2040-12-31';
      date = addDays(date, 1)
    ) {
      const names = getFestivals(date).map((item) => item.name)
      const positive = new Set<FestivalId>()
      for (const name of names) {
        const id = lunarNames[name]
        if (id) positive.add(id)
      }
      const monthDay = date.slice(5)
      const fixedId = fixedPositive[monthDay]
      if (fixedId) positive.add(fixedId)
      if (monthDay === '12-31' || monthDay === '01-01') {
        positive.add('newyear')
      }
      // 除夕当天 lunar.ts 也会给出「除夕」；检查它真的是初一的头一天。
      if (names.includes('除夕')) {
        const lunar = getLunarDay(date)
        if (lunar.day === 29) eve29 = true
        if (lunar.day === 30) eve30 = true
      }
      if (positive.size > 0) {
        for (const id of positive) seen.add(id)
        const lunarOnes = [...positive].filter((id) => lunarIds.has(id))
        const expected: FestivalId =
          lunarOnes.length > 0 ? lunarOnes[0]! : [...positive][0]!
        expect(getFestival(date), date).toBe(expected)
      } else {
        const occurrences = getFestivalOccurrences(date)
        const expectedCollision = collisionDates[date]
        if (occurrences.length > 1) {
          expect(expectedCollision, date).toBeDefined()
        }
        if (expectedCollision !== undefined) {
          expect(getFestival(date), date).toBe(expectedCollision)
        } else if (occurrences.length === 1) {
          expect(getFestival(date), date).toBe(occurrences[0]!.id)
        } else {
          expect(getFestival(date), date).toBeNull()
        }
      }
      if (date.slice(5) === '12-25') expect(getFestival(date), date).toBe('christmas')
      if (date.slice(5) === '12-20') expect(getFestival(date), date).toBe('christmas')
      if (date.slice(5) === '12-27') expect(getFestival(date), date).toBeNull()
    }
    expect(seen.size).toBe(11)
    expect(eve29).toBe(true)
    expect(eve30).toBe(true)
  })
})
