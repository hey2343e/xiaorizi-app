/**
 * 「小日子」节日装扮的节日判断纯函数（docs/02 第 8.4 节）。
 *
 * 规则：
 * - 输入是北京时间的日期字符串 YYYY-MM-DD，只看公历月日和农历月日，不读取当前时间；
 * - 11 个节日各自有一个日期范围，正日子和不是正日子分开；
 * - 撞在一起：今天是谁的正日子就用谁；同一天都是正日子，农历的优先；
 *   都不是正日子，用先开始的那个（开始日期相同再按农历优先、清单顺序）；
 * - 「单身狗保护计划」开着时，情人节和七夕当作没有，再看这天有没有别的节日；
 * - 农历换算默认用 lunar.ts，也可以从参数传进来；超出 lunar.ts 范围时当作没有农历节日，不报错。
 */
import { addDays, formatDate, parseDateParts } from './dateTime.ts'
import { getLunarDay } from './lunar.ts'

/** 11 个节日，顺序和原型里的 LIFE 一致。 */
export const FESTIVAL_IDS = [
  'christmas',
  'newyear',
  'spring',
  'lantern',
  'love',
  'kids',
  'boat',
  'qixi',
  'moon',
  'nation',
  'ween',
] as const

export type FestivalId = (typeof FESTIVAL_IDS)[number]

export const FESTIVAL_FOREVER_VALUES = ['none', ...FESTIVAL_IDS] as const
export type FestivalForever = (typeof FESTIVAL_FOREVER_VALUES)[number]

/** 彩蛋里 11 个节日的名字（原型 LIFE）。 */
export const FESTIVAL_LABELS: Record<FestivalId, string> = {
  christmas: '圣诞节',
  newyear: '元旦',
  spring: '春节',
  lantern: '元宵节',
  love: '情人节',
  kids: '儿童节',
  boat: '端午节',
  qixi: '七夕',
  moon: '中秋节',
  nation: '国庆节',
  ween: '万圣节',
}

export const FESTIVAL_OPTIONS: readonly {
  value: FestivalId
  label: string
}[] = FESTIVAL_IDS.map((value) => ({
  value,
  label: FESTIVAL_LABELS[value],
}))

/** 设置页副标题里用的短名字；跨年那天写「跨年」，元旦那几天写「元旦」。 */
export function festivalDisplayName(id: FestivalId, date?: string): string {
  const short: Record<FestivalId, string> = {
    christmas: '圣诞',
    newyear: '元旦',
    spring: '春节',
    lantern: '元宵',
    love: '情人节',
    kids: '儿童节',
    boat: '端午',
    qixi: '七夕',
    moon: '中秋',
    nation: '国庆',
    ween: '万圣夜',
  }
  if (id === 'newyear' && date) {
    const parts = parseDateParts(date)
    if (parts && parts.month === 12) return '跨年'
  }
  return short[id]
}

export interface LunarLookupResult {
  month: number
  day: number
  isLeapMonth?: boolean
}

/** 传进来的农历换算：返回 null 或抛错都当作这一天没有农历节日。 */
export type LunarLookup = (date: string) => LunarLookupResult | null | undefined

export interface FestivalOptions {
  solo?: boolean
  lunar?: LunarLookup
}

export interface FestivalOccurrence {
  id: FestivalId
  /** 今天是不是这个节日的正日子 */
  positive: boolean
  /** 这个节日这一轮开始、结束的日期 */
  start: string
  end: string
  /** 是不是农历节日（撞车时农历优先） */
  lunar: boolean
}

const defaultLunar: LunarLookup = (date) => {
  try {
    const lunar = getLunarDay(date)
    return {
      month: lunar.month,
      day: lunar.day,
      isLeapMonth: lunar.isLeapMonth,
    }
  } catch {
    // 超出 lunar.ts 支持的年份当作没有农历节日。
    return null
  }
}

function lookupLunar(
  lookup: LunarLookup,
  date: string,
): LunarLookupResult | null {
  try {
    const value = lookup(date)
    if (
      !value ||
      !Number.isInteger(value.month) ||
      !Number.isInteger(value.day) ||
      value.month < 1 ||
      value.month > 12 ||
      value.day < 1 ||
      value.day > 30
    ) {
      return null
    }
    return value
  } catch {
    return null
  }
}

function fixed(
  id: FestivalId,
  start: string,
  end: string,
  positive: boolean,
): FestivalOccurrence {
  return { id, positive, start, end, lunar: false }
}

function occurrencesForDate(
  date: string,
  lunarLookup: LunarLookup,
): FestivalOccurrence[] {
  const parts = parseDateParts(date)
  if (!parts) return []
  const { year, month, day } = parts
  const out: FestivalOccurrence[] = []

  // ---------- 公历节日 ----------
  if (month === 12 && day >= 20 && day <= 26) {
    out.push(
      fixed(
        'christmas',
        formatDate(year, 12, 20),
        formatDate(year, 12, 26),
        day === 25,
      ),
    )
  }
  if (month === 12 && day >= 30) {
    out.push(
      fixed(
        'newyear',
        formatDate(year, 12, 30),
        formatDate(year + 1, 1, 3),
        day === 31,
      ),
    )
  }
  if (month === 1 && day <= 3) {
    out.push(
      fixed(
        'newyear',
        formatDate(year - 1, 12, 30),
        formatDate(year, 1, 3),
        day === 1,
      ),
    )
  }
  if (month === 2 && day === 14) {
    out.push(fixed('love', date, date, true))
  }
  if (month === 6 && day === 1) {
    out.push(fixed('kids', date, date, true))
  }
  if (month === 10 && day >= 1 && day <= 7) {
    out.push(
      fixed(
        'nation',
        formatDate(year, 10, 1),
        formatDate(year, 10, 7),
        day === 1,
      ),
    )
  }
  if (month === 10 && (day === 30 || day === 31)) {
    out.push(
      fixed(
        'ween',
        formatDate(year, 10, 30),
        formatDate(year, 10, 31),
        day === 31,
      ),
    )
  }

  // ---------- 农历节日 ----------
  const lunar = lookupLunar(lunarLookup, date)
  if (lunar) {
    if (!lunar.isLeapMonth) {
      const { month: lm, day: ld } = lunar
      if (lm === 1 && ld >= 1 && ld <= 7) {
        // 初一往前数 4 天是「除夕前 3 天」，往后数 6 天是「初七」。
        out.push({
          id: 'spring',
          positive: ld === 1,
          start: addDays(date, -(ld + 3)),
          end: addDays(date, 7 - ld),
          lunar: true,
        })
      }
      if (lm === 1 && ld >= 14 && ld <= 16) {
        out.push({
          id: 'lantern',
          positive: ld === 15,
          start: addDays(date, -(ld - 14)),
          end: addDays(date, 16 - ld),
          lunar: true,
        })
      }
      if (lm === 5 && ld >= 4 && ld <= 5) {
        out.push({
          id: 'boat',
          positive: ld === 5,
          start: addDays(date, -(ld - 4)),
          end: addDays(date, 5 - ld),
          lunar: true,
        })
      }
      if (lm === 7 && ld === 7) {
        out.push({
          id: 'qixi',
          positive: true,
          start: date,
          end: date,
          lunar: true,
        })
      }
      if (lm === 8 && ld >= 13 && ld <= 16) {
        out.push({
          id: 'moon',
          positive: ld === 15,
          start: addDays(date, -(ld - 13)),
          end: addDays(date, 16 - ld),
          lunar: true,
        })
      }
    }
    // 除夕按「初一的前一天」算：腊月只有廿九或三十，看后面 1 到 4 天哪天是正月初一。
    if (lunar.month === 12 && !lunar.isLeapMonth) {
      for (let gap = 1; gap <= 4; gap += 1) {
        const nextDate = addDays(date, gap)
        const next = lookupLunar(lunarLookup, nextDate)
        if (next && !next.isLeapMonth && next.month === 1 && next.day === 1) {
          out.push({
            id: 'spring',
            positive: gap === 1,
            start: addDays(date, gap - 4),
            end: addDays(date, gap + 6),
            lunar: true,
          })
          break
        }
      }
    }
  }

  return out
}

function sortOccurrences(
  list: readonly FestivalOccurrence[],
  positiveOnly: boolean,
): FestivalOccurrence[] {
  const order = new Map<FestivalId, number>(
    FESTIVAL_IDS.map((id, index) => [id, index]),
  )
  return [...list].sort((a, b) => {
    if (positiveOnly) {
      if (a.lunar !== b.lunar) return a.lunar ? -1 : 1
      return (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)
    }
    if (a.start !== b.start) return a.start < b.start ? -1 : 1
    if (a.lunar !== b.lunar) return a.lunar ? -1 : 1
    return (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)
  })
}

/** 这一天所有正在进行的节日（已经按优先顺序排好，第一个就是应该用的那个）。 */
export function getFestivalOccurrences(
  date: string,
  soloOrOptions: boolean | FestivalOptions = false,
  lunarArg?: LunarLookup,
): FestivalOccurrence[] {
  const options: FestivalOptions =
    typeof soloOrOptions === 'boolean'
      ? { solo: soloOrOptions, lunar: lunarArg }
      : soloOrOptions
  const lunar = options.lunar ?? lunarArg ?? defaultLunar
  let list = occurrencesForDate(date, lunar)
  if (options.solo === true) {
    list = list.filter((item) => item.id !== 'love' && item.id !== 'qixi')
  }
  if (list.length === 0) return []
  const positive = list.filter((item) => item.positive)
  if (positive.length > 0) return sortOccurrences(positive, true)
  return sortOccurrences(list, false)
}

/** 这一天应该过哪个节日；没有就返回 null。 */
export function getFestival(
  date: string,
  soloOrOptions: boolean | FestivalOptions = false,
  lunarArg?: LunarLookup,
): FestivalId | null {
  return getFestivalOccurrences(date, soloOrOptions, lunarArg)[0]?.id ?? null
}
