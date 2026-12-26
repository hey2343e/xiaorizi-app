/**
 * 节日装扮用哪一套、哪一天跨年：纯计算放在这里，套的创建带缓存，
 * 保证同一段跨年时间用的是同一个对象，不会每次渲染都新建。
 */
import type { HolidayKit } from '../../design/assets/holiday/kits'
import type { FestivalId } from '../../../shared/logic/festival'
import { parseDateParts } from '../../../shared/logic/dateTime'
import type { Effects } from '../../../shared/schemas/index'

/**
 * 不用农历就能判断的公历节日。农历节日（以及和公历撞车）由内核在
 * 可能的日期窗口里再动态加载 shared/logic/festival.ts 算。
 */
export function getFixedFestivalId(
  date: string,
  solo: boolean,
): FestivalId | null {
  const parts = parseDateParts(date)
  if (!parts) return null
  const { month, day } = parts
  if (month === 12 && day >= 20 && day <= 26) return 'christmas'
  if ((month === 12 && day >= 30) || (month === 1 && day <= 3)) {
    return 'newyear'
  }
  if (month === 2 && day === 14 && !solo) return 'love'
  if (month === 6 && day === 1) return 'kids'
  if (month === 10 && day >= 1 && day <= 7) return 'nation'
  if (month === 10 && (day === 30 || day === 31)) return 'ween'
  return null
}

/** 农历节日的日期窗口放得足够宽：春节/元宵在 1/15–3/12，端午/七夕/中秋在 5/15–10/20。 */
export function mightHaveLunarFestival(date: string): boolean {
  const parts = parseDateParts(date)
  if (!parts) return false
  const span = parts.month * 100 + parts.day
  return (span >= 115 && span <= 312) || (span >= 515 && span <= 1020)
}

export type NewYearPhase =
  | 'before'
  | 'afterFirst'
  | 'afterPlayed'
  | 'pinned'
  | 'plain'

export interface FestivalPlan {
  id: FestivalId
  kitKey: string
  newYearPhase: NewYearPhase | null
  from?: number
  to?: number
  /** 第一次看到元旦时要放的年份 */
  celebrateYear?: number
}

export interface NewYearPin {
  userKey: string
  year: number
  kitKey: string
  /** 放完的那一刻在哪个页面；离开这个页面再回来就换成 newYear(今年)。 */
  path: string
}

export interface PlanInput {
  date: string
  effects: Effects
  settingsPage: boolean
  pin: NewYearPin | null
  userKey: string
  path: string
  /** 今天是什么节（已经按保护计划去掉情人节和七夕）；没有就是 null。 */
  todayId: FestivalId | null
}

export function planFestival({
  date,
  effects,
  settingsPage,
  pin,
  userKey,
  path,
  todayId,
}: PlanInput): FestivalPlan | null {
  if (!effects.festival) return null
  let baseId: FestivalId | null
  if (effects.festivalForever !== 'none') {
    baseId = effects.festivalForever
  } else {
    baseId = todayId ?? (settingsPage ? 'christmas' : null)
  }
  if (!baseId) return null

  if (baseId === 'newyear') {
    const parts = parseDateParts(date)
    if (!parts) return null
    const { year, month, day } = parts
    if (month === 12 && day >= 30) {
      return {
        id: 'newyear',
        kitKey: `newyear:${year}:${year + 1}`,
        newYearPhase: 'before',
        from: year,
        to: year + 1,
      }
    }
    if (month === 1 && day <= 3) {
      if (
        pin &&
        pin.userKey === userKey &&
        pin.year === year &&
        pin.path === path
      ) {
        return {
          id: 'newyear',
          kitKey: pin.kitKey,
          newYearPhase: 'pinned',
          from: year - 1,
          to: year,
        }
      }
      if (effects.festivalNewYear >= year) {
        return {
          id: 'newyear',
          kitKey: `newyear:${year}:${year}`,
          newYearPhase: 'afterPlayed',
          from: year,
          to: year,
        }
      }
      return {
        id: 'newyear',
        kitKey: `newyear:${year - 1}:${year}`,
        newYearPhase: 'afterFirst',
        from: year - 1,
        to: year,
        celebrateYear: year,
      }
    }
    // 选「过元旦一辈子」时，别的日子用 newYear(今年)。
    return {
      id: 'newyear',
      kitKey: `newyear:${year}:${year}`,
      newYearPhase: 'plain',
      from: year,
      to: year,
    }
  }

  return { id: baseId, kitKey: baseId, newYearPhase: null }
}

type KitsModule = typeof import('../../design/assets/holiday/kits')

const kitCache = new Map<string, HolidayKit>()

/** 每套只建一次；newYear 也按「从哪年翻到哪年」缓存成同一个对象。 */
export function getCachedKit(
  plan: FestivalPlan,
  kits: KitsModule,
): HolidayKit {
  const hit = kitCache.get(plan.kitKey)
  if (hit) return hit
  let kit: HolidayKit
  if (plan.id === 'newyear') {
    const from = plan.from ?? 0
    kit = kits.newYear(from, plan.to ?? from)
  } else {
    const pickers: Record<Exclude<FestivalId, 'newyear'>, HolidayKit> = {
      christmas: kits.christmas,
      spring: kits.springFestival,
      lantern: kits.lanternFestival,
      love: kits.valentine,
      kids: kits.childrensDay,
      boat: kits.dragonBoat,
      qixi: kits.qixi,
      moon: kits.midAutumn,
      nation: kits.nationalDay,
      ween: kits.halloween,
    }
    kit = pickers[plan.id]
  }
  kitCache.set(plan.kitKey, kit)
  return kit
}
