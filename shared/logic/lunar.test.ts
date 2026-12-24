import { describe, expect, it } from 'vitest'
import { addDays, parseDateParts } from './dateTime'
import {
  LUNAR_CACHE_LIMIT,
  getCalendarCellNote,
  getFestivals,
  getIsoWeek,
  getLunarDay,
  getSolarTerm,
  lunarCacheSize,
} from './lunar'
import type { Festival, LunarDay } from './lunar'

const TRADITIONAL_NAMES = [
  '除夕',
  '春节',
  '元宵',
  '端午',
  '七夕',
  '中秋',
  '重阳',
  '腊八',
] as const

const MODERN_NAMES = [
  '元旦',
  '情人节',
  '妇女节',
  '劳动节',
  '青年节',
  '儿童节',
  '教师节',
  '国庆',
  '万圣夜',
  '平安夜',
  '圣诞节',
  '母亲节',
  '父亲节',
  '感恩节',
] as const

const ALL_FESTIVAL_NAMES = [...TRADITIONAL_NAMES, ...MODERN_NAMES]
const TRADITIONAL_SET = new Set<string>(TRADITIONAL_NAMES)

const TERM_ORDER = [
  '小寒',
  '大寒',
  '立春',
  '雨水',
  '惊蛰',
  '春分',
  '清明',
  '谷雨',
  '立夏',
  '小满',
  '芒种',
  '夏至',
  '小暑',
  '大暑',
  '立秋',
  '处暑',
  '白露',
  '秋分',
  '寒露',
  '霜降',
  '立冬',
  '小雪',
  '大雪',
  '冬至',
] as const

const MONTH_NAMES = [
  '',
  '正月',
  '二月',
  '三月',
  '四月',
  '五月',
  '六月',
  '七月',
  '八月',
  '九月',
  '十月',
  '冬月',
  '腊月',
] as const

const DAY_NAMES = [
  '',
  '初一',
  '初二',
  '初三',
  '初四',
  '初五',
  '初六',
  '初七',
  '初八',
  '初九',
  '初十',
  '十一',
  '十二',
  '十三',
  '十四',
  '十五',
  '十六',
  '十七',
  '十八',
  '十九',
  '二十',
  '廿一',
  '廿二',
  '廿三',
  '廿四',
  '廿五',
  '廿六',
  '廿七',
  '廿八',
  '廿九',
  '三十',
] as const

interface ScannedDay {
  date: string
  lunar: LunarDay
  term: string
  festivals: Festival[]
}

let scanCache: ScannedDay[] | null = null

/** 一次扫描 2020–2100 每天的数据，避免每个关系测试重复调用。 */
function scanDays(): ScannedDay[] {
  if (!scanCache) {
    const days: ScannedDay[] = []
    for (
      let date = '2020-01-01';
      date <= '2100-12-31';
      date = addDays(date, 1)
    ) {
      days.push({
        date,
        lunar: getLunarDay(date),
        term: getSolarTerm(date),
        festivals: getFestivals(date),
      })
    }
    scanCache = days
  }
  return scanCache
}

function scan2020to2060(): ScannedDay[] {
  return scanDays().filter((day) => day.date <= '2060-12-31')
}

function dayDiff(earlier: string, later: string): number {
  const first = parseDateParts(earlier)
  const second = parseDateParts(later)
  if (!first || !second) throw new Error('测试用日期不合法')
  return Math.round(
    (Date.UTC(second.year, second.month - 1, second.day) -
      Date.UTC(first.year, first.month - 1, first.day)) /
      86_400_000,
  )
}

function bruteNthWeekday(
  year: number,
  month: number,
  targetUtcDay: number,
  nth: number,
): string {
  let count = 0
  for (let day = 1; ; day += 1) {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    if (!parseDateParts(date)) break
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
    if (weekday === targetUtcDay) {
      count += 1
      if (count === nth) return date
    }
  }
  throw new Error('测试用日期不合法')
}

function bruteIsoWeek(date: string): { year: number; week: number } {
  const parts = parseDateParts(date)
  if (!parts) throw new Error('测试用日期不合法')
  const utc = Date.UTC(parts.year, parts.month - 1, parts.day)
  const weekday = new Date(utc).getUTCDay()
  const mondayOffset = (weekday + 6) % 7
  const thursdayUtc = utc + (3 - mondayOffset) * 86_400_000
  const isoYear = new Date(thursdayUtc).getUTCFullYear()
  let count = 0
  for (
    let cursor = Date.UTC(isoYear, 0, 1);
    cursor <= thursdayUtc;
    cursor += 86_400_000
  ) {
    if (new Date(cursor).getUTCDay() === 4) count += 1
  }
  return { year: isoYear, week: count }
}

describe('docs/07 第 3 节与第 2 节标准答案', () => {
  it('格子里的小字 9 个（2026-12 至 2027-01）', () => {
    const cases: Array<[string, string]> = [
      ['2026-12-01', '廿三'],
      ['2026-12-07', '大雪'],
      ['2026-12-08', '三十'],
      ['2026-12-09', '冬月'],
      ['2026-12-10', '初二'],
      ['2026-12-22', '冬至'],
      ['2026-12-24', '平安夜'],
      ['2026-12-25', '圣诞节'],
      ['2027-01-01', '元旦'],
    ]
    for (const [date, text] of cases) {
      expect(getCalendarCellNote(date).text).toBe(text)
    }
    expect(getCalendarCellNote('2026-12-01')).toEqual({
      text: '廿三',
      kind: 'lunar',
    })
    expect(getCalendarCellNote('2026-12-07')).toEqual({
      text: '大雪',
      kind: 'term',
    })
    expect(getCalendarCellNote('2026-12-24')).toEqual({
      text: '平安夜',
      kind: 'festival',
    })
    expect(getCalendarCellNote('2026-12-25')).toEqual({
      text: '圣诞节',
      kind: 'festival',
    })
    expect(getCalendarCellNote('2026-12-09')).toEqual({
      text: '冬月',
      kind: 'lunar',
    })
  })

  it('2026-12-15 是冬月初七', () => {
    expect(getLunarDay('2026-12-15')).toEqual({
      month: 11,
      day: 7,
      isLeapMonth: false,
      monthText: '冬月',
      dayText: '初七',
    })
    expect(getCalendarCellNote('2026-12-15').text).toBe('初七')
  })

  it('年周数 7 个', () => {
    const cases: Array<[string, number, number]> = [
      ['2026-10-01', 2026, 40],
      ['2026-11-30', 2026, 49],
      ['2026-12-07', 2026, 50],
      ['2026-12-14', 2026, 51],
      ['2026-12-21', 2026, 52],
      ['2026-12-28', 2026, 53],
      ['2027-01-04', 2027, 1],
    ]
    for (const [date, year, week] of cases) {
      expect(getIsoWeek(date)).toEqual({ year, week })
    }
  })
})

describe('农历关系（2020–2060 年每天检查）', () => {
  it('农历日前后连续，每个农历月是 29 或 30 天', () => {
    const days = scan2020to2060()
    const violations: string[] = []
    let previous = days[0].lunar
    let currentMonthLength: number | null =
      previous.day === 1 ? 1 : null

    for (let index = 1; index < days.length; index += 1) {
      const current = days[index].lunar
      if (
        current.month < 1 ||
        current.month > 12 ||
        current.day < 1 ||
        current.day > 30
      ) {
        violations.push(`${days[index].date} 农历字段超出范围`)
      }
      if (current.day === 1) {
        if (
          current.month === previous.month &&
          current.isLeapMonth === previous.isLeapMonth
        ) {
          violations.push(`${days[index].date} 初一但月份没有变化`)
        }
        if (previous.day !== 29 && previous.day !== 30) {
          violations.push(
            `${days[index].date} 上个月最后一天是 ${previous.day}`,
          )
        }
        if (
          currentMonthLength !== null &&
          currentMonthLength !== 29 &&
          currentMonthLength !== 30
        ) {
          violations.push(
            `${days[index].date} 上个月有 ${currentMonthLength} 天`,
          )
        }
        currentMonthLength = 1
      } else {
        if (
          current.month !== previous.month ||
          current.isLeapMonth !== previous.isLeapMonth
        ) {
          violations.push(`${days[index].date} 非初一时月份变了`)
        }
        if (current.day !== previous.day + 1) {
          violations.push(
            `${days[index].date} 农历日是 ${current.day}，前一天是 ${previous.day}`,
          )
        }
        if (currentMonthLength !== null) currentMonthLength += 1
      }
      previous = current
      if (violations.length >= 10) break
    }

    expect(violations).toEqual([])
  })

  it('农历中文写法：初一至三十、正月到腊月、闰月带闰字', () => {
    const days = scan2020to2060()
    const violations: string[] = []
    for (const day of days) {
      const expectedMonth = `${day.lunar.isLeapMonth ? '闰' : ''}${MONTH_NAMES[day.lunar.month]}`
      const expectedDay = DAY_NAMES[day.lunar.day]
      if (day.lunar.monthText !== expectedMonth) {
        violations.push(
          `${day.date} 月名是 ${day.lunar.monthText}，应为 ${expectedMonth}`,
        )
      }
      if (day.lunar.dayText !== expectedDay) {
        violations.push(
          `${day.date} 日名是 ${day.lunar.dayText}，应为 ${expectedDay}`,
        )
      }
      if (violations.length >= 10) break
    }
    expect(violations).toEqual([])
  })

  it('每年 24 个节气，每个正好一次、顺序正确、相邻 14 到 16 天', () => {
    const days = scan2020to2060()
    const byYear = new Map<number, Array<{ date: string; name: string }>>()
    for (const day of days) {
      if (!day.term) continue
      const year = Number(day.date.slice(0, 4))
      const list = byYear.get(year) ?? []
      list.push({ date: day.date, name: day.term })
      byYear.set(year, list)
    }

    const violations: string[] = []
    let previousYearLast: { date: string; name: string } | null = null
    for (let year = 2020; year <= 2060; year += 1) {
      const terms = byYear.get(year) ?? []
      if (terms.length !== 24) {
        violations.push(`${year} 年有 ${terms.length} 个节气`)
      }
      const names = terms.map((item) => item.name).join(',')
      if (names !== TERM_ORDER.join(',')) {
        violations.push(`${year} 年节气顺序不对：${names}`)
      }
      for (let index = 1; index < terms.length; index += 1) {
        const gap = dayDiff(terms[index - 1].date, terms[index].date)
        if (gap < 14 || gap > 16) {
          violations.push(
            `${terms[index - 1].date} 到 ${terms[index].date} 相隔 ${gap} 天`,
          )
        }
      }
      if (previousYearLast && terms[0]) {
        const gap = dayDiff(previousYearLast.date, terms[0].date)
        if (gap < 14 || gap > 16) {
          violations.push(
            `${previousYearLast.date} 到 ${terms[0].date} 相隔 ${gap} 天`,
          )
        }
      }
      if (terms.length > 0) previousYearLast = terms[terms.length - 1]
      if (violations.length >= 10) break
    }
    expect(violations).toEqual([])
  })

  it('春节每年正好一次且在 1 月 21 日到 2 月 21 日；除夕前一天；元宵后 14 天', () => {
    const days = scan2020to2060()
    const violations: string[] = []
    for (let year = 2020; year <= 2060; year += 1) {
      const yearDays = days.filter((day) =>
        day.date.startsWith(`${year}-`),
      )
      const spring = yearDays
        .filter((day) =>
          day.festivals.some((festival) => festival.name === '春节'),
        )
        .map((day) => day.date)
      const eve = yearDays
        .filter((day) =>
          day.festivals.some((festival) => festival.name === '除夕'),
        )
        .map((day) => day.date)
      const lantern = yearDays
        .filter((day) =>
          day.festivals.some((festival) => festival.name === '元宵'),
        )
        .map((day) => day.date)

      if (spring.length !== 1) {
        violations.push(`${year} 年春节有 ${spring.length} 次`)
      }
      if (eve.length !== 1) {
        violations.push(`${year} 年除夕有 ${eve.length} 次`)
      }
      if (lantern.length !== 1) {
        violations.push(`${year} 年元宵有 ${lantern.length} 次`)
      }
      if (spring.length === 1) {
        const cny = spring[0]
        if (cny < `${year}-01-21` || cny > `${year}-02-21`) {
          violations.push(`${year} 年春节在 ${cny}`)
        }
        if (eve.length === 1 && eve[0] !== addDays(cny, -1)) {
          violations.push(`${year} 年除夕在 ${eve[0]}，应为 ${addDays(cny, -1)}`)
        }
        if (lantern.length === 1 && lantern[0] !== addDays(cny, 14)) {
          violations.push(
            `${year} 年元宵在 ${lantern[0]}，应为 ${addDays(cny, 14)}`,
          )
        }
      }
      if (violations.length >= 10) break
    }
    expect(violations).toEqual([])
  })

  it('端午、七夕、中秋、重阳、腊八每年农历里正好一次；闰月不算', () => {
    const days = scan2020to2060()
    const cnyDates = days
      .filter((day) =>
        day.festivals.some((festival) => festival.name === '春节'),
      )
      .map((day) => day.date)
    const violations: string[] = []
    let yearsWith12Months = 0
    let yearsWith13Months = 0
    const lunarNames = ['端午', '七夕', '中秋', '重阳', '腊八']
    const plainMonthOrder = Array.from(
      { length: 12 },
      (_, index) => index + 1,
    ).join(',')

    for (let index = 0; index + 1 < cnyDates.length; index += 1) {
      const start = cnyDates[index]
      const end = cnyDates[index + 1]
      const lunarYearDays = days.filter(
        (day) => day.date >= start && day.date < end,
      )
      for (const name of lunarNames) {
        const count = lunarYearDays.filter((day) =>
          day.festivals.some((festival) => festival.name === name),
        ).length
        if (count !== 1) {
          violations.push(`${start} 开始的农历年里 ${name} 出现 ${count} 次`)
        }
      }

      const monthStarts = lunarYearDays.filter(
        (day) => day.lunar.day === 1,
      )
      const normalMonths = monthStarts
        .filter((day) => !day.lunar.isLeapMonth)
        .map((day) => day.lunar.month)
      if (normalMonths.join(',') !== plainMonthOrder) {
        violations.push(
          `${start} 开始的农历年正常月份是 ${normalMonths.join(',')}`,
        )
      }
      const leapMonths = monthStarts.filter(
        (day) => day.lunar.isLeapMonth,
      )
      if (leapMonths.length > 1) {
        violations.push(`${start} 开始的农历年有 ${leapMonths.length} 个闰月`)
      }
      if (leapMonths.length === 1) {
        const leapIndex = monthStarts.indexOf(leapMonths[0])
        const previous = monthStarts[leapIndex - 1]
        if (
          !previous ||
          previous.lunar.isLeapMonth ||
          previous.lunar.month !== leapMonths[0].lunar.month
        ) {
          violations.push(
            `${start} 开始的农历年闰月位置不对：${leapMonths[0].date}`,
          )
        }
      }
      const expectedMonthCount = leapMonths.length === 1 ? 13 : 12
      if (monthStarts.length !== expectedMonthCount) {
        violations.push(
          `${start} 开始的农历年有 ${monthStarts.length} 个月，应为 ${expectedMonthCount}`,
        )
      }
      if (monthStarts.length === 12) yearsWith12Months += 1
      if (monthStarts.length === 13) yearsWith13Months += 1
      if (violations.length >= 10) break
    }

    expect(yearsWith12Months).toBeGreaterThan(0)
    expect(yearsWith13Months).toBeGreaterThan(0)
    expect(violations).toEqual([])

    const leapFifthDays = days.filter(
      (day) =>
        day.lunar.isLeapMonth &&
        day.lunar.month === 5 &&
        day.lunar.day === 5,
    )
    const leapEighthDays = days.filter(
      (day) =>
        day.lunar.isLeapMonth &&
        day.lunar.month === 8 &&
        day.lunar.day === 15,
    )
    expect(leapFifthDays.length).toBeGreaterThan(0)
    expect(leapEighthDays.length).toBeGreaterThan(0)
    for (const day of leapFifthDays) {
      expect(day.festivals.map((festival) => festival.name)).not.toContain(
        '端午',
      )
    }
    for (const day of leapEighthDays) {
      expect(day.festivals.map((festival) => festival.name)).not.toContain(
        '中秋',
      )
    }
  })

  it('2020–2060 年每天双向对照七个传统节日的农历日期（规则表写在测试里）', () => {
    const rules: Array<{ month: number; day: number; name: string }> = [
      { month: 1, day: 1, name: '春节' },
      { month: 1, day: 15, name: '元宵' },
      { month: 5, day: 5, name: '端午' },
      { month: 7, day: 7, name: '七夕' },
      { month: 8, day: 15, name: '中秋' },
      { month: 9, day: 9, name: '重阳' },
      { month: 12, day: 8, name: '腊八' },
    ]
    const ruleNames = new Set(rules.map((rule) => rule.name))
    const counts = new Map<string, number>(
      rules.map((rule) => [rule.name, 0]),
    )
    const violations: string[] = []

    for (const day of scan2020to2060()) {
      const matchedRule = day.lunar.isLeapMonth
        ? undefined
        : rules.find(
            (rule) =>
              rule.month === day.lunar.month && rule.day === day.lunar.day,
          )
      const expectedNames = matchedRule ? [matchedRule.name] : []
      const actualNames = day.festivals
        .filter((festival) => ruleNames.has(festival.name))
        .map((festival) => festival.name)

      for (const name of actualNames) {
        counts.set(name, (counts.get(name) ?? 0) + 1)
      }

      if (
        actualNames.length !== expectedNames.length ||
        actualNames.some((name, index) => name !== expectedNames[index])
      ) {
        violations.push(
          `${day.date} 农历${day.lunar.monthText}${day.lunar.dayText} 节日是 [${actualNames.join(',')}]，应为 [${expectedNames.join(',')}]`,
        )
      }
      if (violations.length >= 10) break
    }

    expect(violations).toEqual([])
    for (const rule of rules) {
      expect(counts.get(rule.name) ?? 0).toBeGreaterThan(0)
    }
  })
})

describe('公历节日与清单', () => {
  it('固定日期的公历节日逐项测试，前一天和后一天没有该节日', () => {
    const cases: Array<[string, string]> = [
      ['2026-01-01', '元旦'],
      ['2026-02-14', '情人节'],
      ['2026-03-08', '妇女节'],
      ['2026-05-01', '劳动节'],
      ['2026-05-04', '青年节'],
      ['2026-06-01', '儿童节'],
      ['2026-09-10', '教师节'],
      ['2026-10-01', '国庆'],
      ['2026-10-31', '万圣夜'],
      ['2026-12-24', '平安夜'],
      ['2026-12-25', '圣诞节'],
    ]
    for (const [date, name] of cases) {
      expect(getFestivals(date)).toContainEqual({
        name,
        kind: 'modern',
      })
      expect(
        getFestivals(addDays(date, -1)).map((festival) => festival.name),
      ).not.toContain(name)
      expect(
        getFestivals(addDays(date, 1)).map((festival) => festival.name),
      ).not.toContain(name)
    }
  })

  it('母亲节、父亲节、感恩节按第几个星期几算（2026–2030 笨办法对照）', () => {
    const rules = [
      { name: '母亲节', month: 5, utcDay: 0, nth: 2 },
      { name: '父亲节', month: 6, utcDay: 0, nth: 3 },
      { name: '感恩节', month: 11, utcDay: 4, nth: 4 },
    ]
    for (let year = 2026; year <= 2030; year += 1) {
      for (const rule of rules) {
        const expectedDate = bruteNthWeekday(
          year,
          rule.month,
          rule.utcDay,
          rule.nth,
        )
        const found: Array<{ date: string; festival: Festival }> = []
        for (let day = 1; day <= 31; day += 1) {
          const date = `${year}-${String(rule.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
          if (!parseDateParts(date)) break
          for (const festival of getFestivals(date)) {
            if (festival.name === rule.name) found.push({ date, festival })
          }
        }
        expect(found.map((item) => item.date)).toEqual([expectedDate])
        expect(found[0]?.festival).toEqual({
          name: rule.name,
          kind: 'modern',
        })
        expect(
          getFestivals(addDays(expectedDate, -1)).map(
            (festival) => festival.name,
          ),
        ).not.toContain(rule.name)
        expect(
          getFestivals(addDays(expectedDate, 1)).map(
            (festival) => festival.name,
          ),
        ).not.toContain(rule.name)
      }
    }
  })

  it('2020–2060 年只出现清单里的节日名，不多不少', () => {
    const days = scan2020to2060()
    const seen = new Set<string>()
    const violations: string[] = []
    for (const day of days) {
      for (const festival of day.festivals) {
        seen.add(festival.name)
        const expectedKind = TRADITIONAL_SET.has(festival.name)
          ? 'traditional'
          : 'modern'
        if (festival.kind !== expectedKind) {
          violations.push(
            `${day.date} ${festival.name} 类别是 ${festival.kind}`,
          )
        }
      }
      if (violations.length >= 10) break
    }
    expect(violations).toEqual([])
    expect([...seen].sort()).toEqual([...ALL_FESTIVAL_NAMES].sort())
  })

  it('2020–2100 年两个节日同一天时传统在前，且至少找到一天', () => {
    const days = scanDays()
    const dualDays = days.filter((day) => day.festivals.length >= 2)
    expect(dualDays.length).toBeGreaterThan(0)
    const violations: string[] = []
    for (const day of dualDays) {
      let seenModern = false
      for (const festival of day.festivals) {
        if (festival.kind === 'traditional') {
          if (seenModern) {
            violations.push(`${day.date} 传统节日排在公历节日后面`)
          }
        } else {
          seenModern = true
        }
      }
      const note = getCalendarCellNote(day.date)
      if (
        note.kind !== 'festival' ||
        note.text !== day.festivals[0].name
      ) {
        violations.push(
          `${day.date} 格内小字 ${note.text}（${note.kind}）不是第一个节日`,
        )
      }
      if (violations.length >= 10) break
    }
    expect(violations).toEqual([])
  })

  it('节日和节气同一天时，格子里写节日', () => {
    const days = scanDays()
    const bothDays = days.filter(
      (day) => day.festivals.length > 0 && day.term !== '',
    )
    expect(bothDays.length).toBeGreaterThan(0)
    const violations: string[] = []
    for (const day of bothDays) {
      const note = getCalendarCellNote(day.date)
      if (
        note.kind !== 'festival' ||
        note.text !== day.festivals[0].name
      ) {
        violations.push(
          `${day.date} 节日 ${day.festivals[0].name} 与节气 ${day.term} 同日，格内小字是 ${note.text}（${note.kind}）`,
        )
      }
      if (violations.length >= 10) break
    }
    expect(violations).toEqual([])
  })
})

describe('年周数关系', () => {
  it('2020–2060 年每天与笨办法（找周四再数第几个周四）一致', () => {
    const violations: string[] = []
    for (
      let date = '2020-01-01';
      date <= '2060-12-31';
      date = addDays(date, 1)
    ) {
      const actual = getIsoWeek(date)
      const expected = bruteIsoWeek(date)
      if (actual.year !== expected.year || actual.week !== expected.week) {
        violations.push(
          `${date} 得到 ${actual.year} 年第 ${actual.week} 周，应为 ${expected.year} 年第 ${expected.week} 周`,
        )
      }
      if (violations.length >= 10) break
    }
    expect(violations).toEqual([])
  })
})

describe('日期范围与报错', () => {
  const functions: Array<(date: string) => unknown> = [
    getLunarDay,
    getSolarTerm,
    getFestivals,
    getCalendarCellNote,
    getIsoWeek,
  ]

  it('范围头尾 1900-01-31 和 2100-12-31 可以使用', () => {
    for (const fn of functions) {
      expect(() => fn('1900-01-31')).not.toThrow()
      expect(() => fn('2100-12-31')).not.toThrow()
    }
    expect(['festival', 'term', 'lunar']).toContain(
      getCalendarCellNote('1900-01-31').kind,
    )
    expect(['festival', 'term', 'lunar']).toContain(
      getCalendarCellNote('2100-12-31').kind,
    )
  })

  it('范围外和不合法日期抛带中文说明的错误', () => {
    const badDates = [
      '1900-01-30',
      '2101-01-01',
      '2026-02-29',
      '2026-13-01',
      '2026-00-10',
      '2026-04-31',
      '2026-12-32',
      '2026-1-1',
      'abc',
      '',
    ]
    for (const fn of functions) {
      for (const date of badDates) {
        expect(() => fn(date)).toThrow(/[\u4e00-\u9fff]/)
      }
    }
  })
})

describe('缓存', () => {
  it('打乱顺序算一遍与按顺序算的一样，缓存大小有上限', () => {
    const dates: string[] = ['1900-01-31', '2100-12-31']
    for (let year = 1900; year <= 2100; year += 1) {
      dates.push(
        `${year}-02-04`,
        `${year}-06-15`,
        `${year}-12-22`,
      )
    }
    const snapshot = (date: string) => ({
      lunar: getLunarDay(date),
      term: getSolarTerm(date),
      festivals: getFestivals(date),
      note: getCalendarCellNote(date),
      week: getIsoWeek(date),
    })

    const sequential = new Map<string, ReturnType<typeof snapshot>>()
    for (const date of dates) {
      sequential.set(date, snapshot(date))
    }
    expect(lunarCacheSize()).toBeGreaterThan(0)
    expect(lunarCacheSize()).toBeLessThanOrEqual(LUNAR_CACHE_LIMIT)

    let seed = 20261215
    const shuffled = [...dates]
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const target = seed % (index + 1)
      const temp = shuffled[index]
      shuffled[index] = shuffled[target]
      shuffled[target] = temp
    }

    const shuffledResults = new Map<string, ReturnType<typeof snapshot>>()
    for (const date of shuffled) {
      shuffledResults.set(date, snapshot(date))
    }
    expect(shuffledResults.size).toBe(dates.length)
    for (const date of dates) {
      expect(shuffledResults.get(date)).toEqual(sequential.get(date))
    }
    expect(lunarCacheSize()).toBeLessThanOrEqual(LUNAR_CACHE_LIMIT)
  })
})
