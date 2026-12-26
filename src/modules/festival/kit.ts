/**
 * 节日装扮用哪一套、哪一天跨年：纯计算放在这里，套的创建带缓存，
 * 保证同一段跨年时间用的是同一个对象，不会每次渲染都新建。
 */
import type { HolidayKit } from '../../design/assets/holiday/kits'
import { getFestival, type FestivalId } from '../../../shared/logic/festival'
import { parseDateParts } from '../../../shared/logic/dateTime'
import type { Effects } from '../../../shared/schemas/index'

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
}

export function planFestival({
  date,
  effects,
  settingsPage,
  pin,
  userKey,
  path,
}: PlanInput): FestivalPlan | null {
  if (!effects.festival) return null
  let baseId: FestivalId | null
  if (effects.festivalForever !== 'none') {
    baseId = effects.festivalForever
  } else {
    const todayId = getFestival(date, { solo: effects.festivalSolo })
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
