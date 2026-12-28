/**
 * 这里的结果只在本人和被共享者的花期模式里显示，不能用来推送，不能出现在今天页。
 *
 * 月经周期、预测、易孕期和状态计算的纯函数。
 * - 日期一律是 YYYY-MM-DD 字符串，日期加减用 dateTime.ts 的 UTC 日历计算。
 * - 不读取「现在」，「今天」由调用方传入。
 * - 不修改传入的数组或对象。
 * - 不抛错：不合法的记录整条忽略。
 */

import { addDays, isValidDateString, parseDateParts } from './dateTime'

// docs/07 第 1 节 P1、docs/01「1d 月经」的「预测与估算」：只有 1 条记录时按 28 天。
export const DEFAULT_CYCLE_LENGTH = 28

// docs/01「1d 月经」的「预测与估算」：取最近 6 个周期。
// docs/11 A07 的建议默认，用户还没确认。
export const RECENT_CYCLE_COUNT = 6

// docs/01「1d 月经」的「预测与估算」：最长与最短相差超过 7 天算不规律。
// docs/11 A07 的建议默认，用户还没确认。
export const IRREGULAR_THRESHOLD_DAYS = 7

// docs/01「1d 月经」的「预测与估算」：排卵日 = 预测下次开始 − 14 天。
export const LUTEAL_PHASE_DAYS = 14

// docs/01「1d 月经」的「预测与估算」：易孕期从排卵日前 5 天开始。
export const FERTILE_DAYS_BEFORE = 5

// docs/01「1d 月经」的「预测与估算」：易孕期到排卵日后 1 天结束。
export const FERTILE_DAYS_AFTER = 1

// docs/01「1d 月经」的「记录」：经期超过 10 天未记录结束时提示确认；docs/07 第 1 节 P7。
export const ASK_ENDED_AFTER_DAYS = 10

// docs/01「1d 月经」的「预测与估算」、docs/02 第 10 节「3 个周期规则」：
// 满 3 个完整周期后才显示易孕期和排卵日。
export const MIN_FERTILE_COMPLETE_CYCLES = 3

// 经期天数含结束日：结束 − 开始 + 1（docs/11 A07 的建议默认，用户还没确认）；
// 预计结束：开始 + 平均经期长度 − 1（docs/11 A10 的建议默认，用户还没确认）。
export const INCLUSIVE_DAY_OFFSET = 1

/** 传入的周期记录：开始日期必填，结束日期可为 null（未结束）。 */
export interface PeriodCycle {
  startDate: string
  endDate: string | null
}

export interface PeriodStats {
  cycleLengths: number[]
  averageCycle: number | null
  periodLengths: number[]
  averagePeriod: number | null
  shortest: number | null
  longest: number | null
  irregular: boolean
}

export interface FertileWindow {
  ovulation: string
  from: string
  to: string
}

export interface PeriodPrediction {
  nextStart: string
  usingDefault: boolean
  nextEnd: string | null
  fertile: FertileWindow | null
}

export type PeriodStatus =
  | { kind: 'none' }
  | {
      kind: 'during'
      day: number
      expectedEnd: string | null
      askEnded: boolean
    }
  | { kind: 'before'; days: number; nextStart: string }
  | { kind: 'late'; days: number; nextStart: string }

export type PeriodDayKind = 'recorded' | 'predicted' | 'fertile' | 'ovulation'

interface NormalizedCycle {
  startDate: string
  endDate: string | null
}

interface DayRange {
  start: string
  end: string
}

interface PeriodMarks {
  recordedRanges: DayRange[]
  predictedRange: DayRange | null
  fertileRange: DayRange | null
  ovulation: string | null
}

function daysBetween(later: string, earlier: string): number {
  const laterParts = parseDateParts(later)
  const earlierParts = parseDateParts(earlier)
  if (!laterParts || !earlierParts) return 0
  const laterUtc = Date.UTC(
    laterParts.year,
    laterParts.month - 1,
    laterParts.day,
  )
  const earlierUtc = Date.UTC(
    earlierParts.year,
    earlierParts.month - 1,
    earlierParts.day,
  )
  return Math.round((laterUtc - earlierUtc) / 86_400_000)
}

/**
 * 过滤不合法记录、同一天开始只留一条、按开始日期从旧到新排序。
 * - 开始/结束日期不是真实日期、结束早于开始、开始晚于今天的整条忽略。
 * - 同一天开始时，有结束日期的优先；两条都已结束时取结束日期较晚的那条（不依赖输入顺序）。
 * - today 本身不是真实日期时无法比较先后，按没有记录处理。
 */
function normalizeCycles(
  cycles: readonly PeriodCycle[],
  today: string,
): NormalizedCycle[] {
  if (!isValidDateString(today)) return []
  const byStart = new Map<string, NormalizedCycle>()
  for (const cycle of cycles) {
    if (!cycle || typeof cycle !== 'object') continue
    const { startDate, endDate } = cycle
    if (typeof startDate !== 'string' || !isValidDateString(startDate)) continue
    if (startDate > today) continue
    if (endDate !== null) {
      if (typeof endDate !== 'string' || !isValidDateString(endDate)) continue
      if (endDate < startDate) continue
    }
    const existing = byStart.get(startDate)
    if (!existing) {
      byStart.set(startDate, { startDate, endDate })
      continue
    }
    if (existing.endDate === null) {
      if (endDate !== null) byStart.set(startDate, { startDate, endDate })
      continue
    }
    if (endDate !== null && endDate > existing.endDate) {
      byStart.set(startDate, { startDate, endDate })
    }
  }
  return [...byStart.values()].sort((first, second) =>
    first.startDate < second.startDate
      ? -1
      : first.startDate > second.startDate
        ? 1
        : 0,
  )
}

function roundHalfUp(sum: number, count: number): number {
  // 四舍五入为整数，.5 进位：floor(sum / count + 0.5)，用整数运算避免浮点误差。
  return Math.floor((sum * 2 + count) / (2 * count))
}

function averageOfRecent(lengths: readonly number[]): number | null {
  if (lengths.length === 0) return null
  const recent = lengths.slice(-RECENT_CYCLE_COUNT)
  const sum = recent.reduce((total, value) => total + value, 0)
  return roundHalfUp(sum, recent.length)
}

function buildStats(normalized: readonly NormalizedCycle[]): PeriodStats {
  const cycleLengths: number[] = []
  for (let index = 0; index + 1 < normalized.length; index += 1) {
    cycleLengths.push(
      daysBetween(
        normalized[index + 1].startDate,
        normalized[index].startDate,
      ),
    )
  }
  const periodLengths: number[] = []
  for (const cycle of normalized) {
    if (cycle.endDate === null) continue
    periodLengths.push(
      daysBetween(cycle.endDate, cycle.startDate) + INCLUSIVE_DAY_OFFSET,
    )
  }
  const recentCycles = cycleLengths.slice(-RECENT_CYCLE_COUNT)
  let shortest: number | null = null
  let longest: number | null = null
  for (const length of recentCycles) {
    shortest = shortest === null ? length : Math.min(shortest, length)
    longest = longest === null ? length : Math.max(longest, length)
  }
  const irregular =
    recentCycles.length >= 2 &&
    shortest !== null &&
    longest !== null &&
    longest - shortest > IRREGULAR_THRESHOLD_DAYS
  return {
    cycleLengths,
    averageCycle: averageOfRecent(cycleLengths),
    periodLengths,
    averagePeriod: averageOfRecent(periodLengths),
    shortest,
    longest,
    irregular,
  }
}

function buildPrediction(
  normalized: readonly NormalizedCycle[],
  stats: PeriodStats,
): PeriodPrediction | null {
  if (normalized.length === 0) return null
  const lastStart = normalized[normalized.length - 1].startDate
  const usingDefault = stats.cycleLengths.length === 0
  const averageCycle = stats.averageCycle ?? DEFAULT_CYCLE_LENGTH
  const nextStart = addDays(lastStart, averageCycle)
  const nextEnd =
    stats.averagePeriod === null
      ? null
      : addDays(nextStart, stats.averagePeriod - INCLUSIVE_DAY_OFFSET)
  let fertile: FertileWindow | null = null
  if (stats.cycleLengths.length >= MIN_FERTILE_COMPLETE_CYCLES) {
    const ovulation = addDays(nextStart, -LUTEAL_PHASE_DAYS)
    fertile = {
      ovulation,
      from: addDays(ovulation, -FERTILE_DAYS_BEFORE),
      to: addDays(ovulation, FERTILE_DAYS_AFTER),
    }
  }
  return { nextStart, usingDefault, nextEnd, fertile }
}

/** 周期统计、平均值、规律性。 */
export function periodStats(
  cycles: readonly PeriodCycle[],
  today: string,
): PeriodStats {
  return buildStats(normalizeCycles(cycles, today))
}

/** 预测下次开始、预计结束、排卵日和易孕期；没有记录返回 null。 */
export function predictPeriod(
  cycles: readonly PeriodCycle[],
  today: string,
): PeriodPrediction | null {
  const normalized = normalizeCycles(cycles, today)
  if (normalized.length === 0) return null
  return buildPrediction(normalized, buildStats(normalized))
}

/** 当前状态数据（只给数据，不写界面文字）。 */
export function periodStatus(
  cycles: readonly PeriodCycle[],
  today: string,
): PeriodStatus {
  const normalized = normalizeCycles(cycles, today)
  if (normalized.length === 0) return { kind: 'none' }
  const stats = buildStats(normalized)
  const last = normalized[normalized.length - 1]

  if (last.endDate === null) {
    const day = daysBetween(today, last.startDate) + 1
    return {
      kind: 'during',
      day,
      expectedEnd:
        stats.averagePeriod === null
          ? null
          : addDays(
              last.startDate,
              stats.averagePeriod - INCLUSIVE_DAY_OFFSET,
            ),
      askEnded: day > ASK_ENDED_AFTER_DAYS,
    }
  }

  if (today <= last.endDate) {
    return {
      kind: 'during',
      day: daysBetween(today, last.startDate) + 1,
      expectedEnd: last.endDate,
      askEnded: false,
    }
  }

  const averageCycle = stats.averageCycle ?? DEFAULT_CYCLE_LENGTH
  const nextStart = addDays(last.startDate, averageCycle)
  if (today <= nextStart) {
    return {
      kind: 'before',
      days: daysBetween(nextStart, today),
      nextStart,
    }
  }
  return {
    kind: 'late',
    days: daysBetween(today, nextStart),
    nextStart,
  }
}

function buildMarks(
  cycles: readonly PeriodCycle[],
  today: string,
): PeriodMarks {
  const normalized = normalizeCycles(cycles, today)
  const recordedRanges: DayRange[] = []
  for (let index = 0; index < normalized.length; index += 1) {
    const cycle = normalized[index]
    if (cycle.endDate !== null) {
      recordedRanges.push({ start: cycle.startDate, end: cycle.endDate })
    } else {
      // 没填结束日期：最近一次从开始标到今天；
      // 前面忘了填结束的只标开始那一天，避免看起来像记录丢了。
      recordedRanges.push({
        start: cycle.startDate,
        end: index === normalized.length - 1 ? today : cycle.startDate,
      })
    }
  }
  const stats = buildStats(normalized)
  const prediction = buildPrediction(normalized, stats)
  let predictedRange: DayRange | null = null
  let fertileRange: DayRange | null = null
  let ovulation: string | null = null
  if (prediction) {
    predictedRange = {
      start: prediction.nextStart,
      end: prediction.nextEnd ?? prediction.nextStart,
    }
    if (prediction.fertile) {
      ovulation = prediction.fertile.ovulation
      fertileRange = {
        start: prediction.fertile.from,
        end: prediction.fertile.to,
      }
    }
  }
  return { recordedRanges, predictedRange, fertileRange, ovulation }
}

function isWithin(date: string, range: DayRange | null): boolean {
  return range !== null && date >= range.start && date <= range.end
}

function resolveDayKind(marks: PeriodMarks, date: string): PeriodDayKind | null {
  if (marks.recordedRanges.some((range) => isWithin(date, range))) {
    return 'recorded'
  }
  if (marks.ovulation !== null && date === marks.ovulation) return 'ovulation'
  if (isWithin(date, marks.fertileRange)) return 'fertile'
  if (isWithin(date, marks.predictedRange)) return 'predicted'
  return null
}

/**
 * 一次算出多天（例如月历 42 格）的标记，只整理一次周期和预测。
 * 返回数组与传入的 dates 一一对应；没有标记的日子是 null。
 * 优先级：已记录 > 排卵日 > 易孕期 > 预计经期。
 */
export function periodDayKinds(
  cycles: readonly PeriodCycle[],
  today: string,
  dates: readonly string[],
): Array<PeriodDayKind | null> {
  const marks = buildMarks(cycles, today)
  return dates.map((date) => resolveDayKind(marks, date))
}

/** 单独算某一天的标记；批量算一个月历请用 periodDayKinds。 */
export function periodDayKind(
  cycles: readonly PeriodCycle[],
  today: string,
  date: string,
): PeriodDayKind | null {
  return resolveDayKind(buildMarks(cycles, today), date)
}
