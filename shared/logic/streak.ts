/**
 * 连续打卡天数的纯函数。
 *
 * - 日期一律是 YYYY-MM-DD 字符串；
 * - 「今天」由调用方传入，不读系统时间；
 * - 不修改传进来的数组和对象；
 * - dates 可以乱序、重复；非法日期和晚于今天的日期直接忽略。
 */

import { addDays, isValidDateString } from './dateTime.ts'

export interface ComputeStreakInput {
  dates: readonly string[]
  restDays: readonly string[]
  today: string
}

export interface StreakResult {
  current: number
  longest: number
}

export type CheckInResult =
  | { ok: true }
  | { ok: false; message: string }

/** 过滤掉非法日期和晚于今天的日期，去重后从小到大排序。 */
function normalizeDates(dates: readonly string[], today: string): string[] {
  const unique = new Set<string>()
  for (const date of dates) {
    if (isValidDateString(date) && date <= today) unique.add(date)
  }
  return [...unique].sort()
}

/**
 * 计算当前连续天数和最长连续天数。
 * 休息日跳过：不计入天数，也不中断连续；休息日当天打了卡照样算 1 天。
 */
export function computeStreak(input: ComputeStreakInput): StreakResult {
  const { dates, restDays, today } = input
  if (!isValidDateString(today)) return { current: 0, longest: 0 }

  const checkins = normalizeDates(dates, today)
  const checkinSet = new Set(checkins)
  const restSet = new Set(normalizeDates(restDays, today))

  // 当前连续：从今天往回走。今天还没打不算断，休息日跳过。
  let current = 0
  let cursor = today
  if (!checkinSet.has(cursor) && !restSet.has(cursor)) {
    cursor = addDays(cursor, -1)
  }
  while (checkinSet.has(cursor) || restSet.has(cursor)) {
    if (checkinSet.has(cursor)) {
      current += 1
    }
    cursor = addDays(cursor, -1)
  }

  // 最长连续：按时间顺序扫一遍打卡日期，中间隔着的日子全是休息日就算连着。
  let longest = 0
  let run = 0
  let previous: string | null = null
  for (const date of checkins) {
    if (previous === null) {
      run = 1
    } else if (date === addDays(previous, 1)) {
      run += 1
    } else {
      let allRestBetween = true
      let gapDay = addDays(previous, 1)
      while (gapDay < date) {
        if (!restSet.has(gapDay)) {
          allRestBetween = false
          break
        }
        gapDay = addDays(gapDay, 1)
      }
      run = allRestBetween ? run + 1 : 1
    }
    if (run > longest) longest = run
    previous = date
  }
  if (current > longest) longest = current

  return { current, longest }
}

export interface CanCheckInOptions {
  /** 开了补打卡后能补多少天；不传或为空就是没开。 */
  makeupReach?: number | null
  reach?: number | null
  /** 第一次打卡那天；一次都没打过不传或传空。 */
  firstCheckinDate?: string | null
  firstDate?: string | null
}

/**
 * 是否可以在 date 这一天打卡。
 * - 不传补打范围：今天和昨天可以，更早不可补（和以前一字不差）；
 * - 传了补打范围：今天不用卡，往前 reach 天以内可用卡补，第一次打卡以前不能补（昨天除外）。
 */
export function canCheckIn(
  date: string,
  today: string,
  options?: CanCheckInOptions | number | null,
  firstCheckinDate?: string | null,
): CheckInResult {
  if (!isValidDateString(date) || !isValidDateString(today)) {
    return { ok: false, message: '日期不对' }
  }
  if (date > today) {
    return { ok: false, message: '还没到这一天' }
  }
  const parsedOptions =
    typeof options === 'number'
      ? { makeupReach: options, firstCheckinDate }
      : options
  const reach =
    parsedOptions?.makeupReach ?? parsedOptions?.reach ?? undefined
  if (reach === undefined || reach === null) {
    if (date === today || date === addDays(today, -1)) {
      return { ok: true }
    }
    return { ok: false, message: '只能补打前一天' }
  }
  if (date === today) return { ok: true }
  const yesterday = addDays(today, -1)
  if (date === yesterday) return { ok: true }
  if (date < addDays(today, -reach)) {
    return { ok: false, message: `只能补最近 ${reach} 天` }
  }
  const first =
    parsedOptions?.firstCheckinDate ?? parsedOptions?.firstDate ?? null
  if (first === undefined || first === null || date < first) {
    return { ok: false, message: '第一次打卡以前的不能补' }
  }
  return { ok: true }
}
