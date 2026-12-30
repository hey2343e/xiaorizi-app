/**
 * 这里的结果只在本人和被共享者的花期模式里显示：
 * 易孕期、排卵日不能用来推送、不能出现在今天页；
 * 预计哪天来可以用来发「特殊日子」提醒，文案不能写月经。
 *
 * 月经周期、预测、易孕期和状态计算的纯函数。
 * - 日期一律是 YYYY-MM-DD 字符串，日期加减用 dateTime.ts 的 UTC 日历计算。
 * - 不读取「现在」，「今天」由调用方传入。
 * - 不修改传入的数组或对象。
 * - 不抛错：不合法的记录整条忽略。
 */

import { addDays, isValidDateString, parseDateParts } from './dateTime.ts'

// docs/07 第 1 节 P1、docs/01「1d 月经」的「预测与估算」：只有 1 条记录时按 28 天。
export const DEFAULT_CYCLE_LENGTH = 28

// docs/01「1d 月经」的「预测与估算」：取最近 6 个周期。
// docs/11 A07 的建议默认，用户 2026-12-29 定稿见 docs/07 第 1 节。
export const RECENT_CYCLE_COUNT = 6

// docs/01「1d 月经」的「预测与估算」：最长与最短相差超过 7 天算不规律。
// docs/11 A07 的建议默认，用户 2026-12-29 定稿见 docs/07 第 1 节。
export const IRREGULAR_THRESHOLD_DAYS = 7

// docs/01「1d 月经」的「预测与估算」：排卵日 = 预测下次开始 − 14 天。
export const LUTEAL_PHASE_DAYS = 14

// docs/01「1d 月经」的「预测与估算」：易孕期从排卵日前 5 天开始。
export const FERTILE_DAYS_BEFORE = 5

// docs/01「1d 月经」的「预测与估算」：易孕期到排卵日后 1 天结束。
export const FERTILE_DAYS_AFTER = 1

// docs/07 第 1 节：没记哪天走的，最多涂到第 10 天；第 11 天起问走了没。
export const MAX_UNENDED_MARK_DAYS = 10
// 经期超过 10 天未记录结束时提示确认；docs/07 第 1 节 P7、P12。
export const ASK_ENDED_AFTER_DAYS = 10

// docs/07 第 1 节：新的开始离另一次开始不到 10 天要先问；正好 10 天不问。
export const MIN_START_GAP_DAYS = 10

// docs/07 第 1 节：两次开始相隔超过 60 天不算完整周期；正好 60 天照算。
export const MAX_COUNTED_CYCLE_DAYS = 60
// docs/07 第 1 节：离最近一次开始超过 60 天先不预测；正好 60 天照旧预测。
export const NO_PREDICTION_AFTER_DAYS = 60

// docs/01「1d 月经」的「预测与估算」、docs/02 第 10 节「3 个周期规则」：
// 满 3 个完整周期后才显示易孕期和排卵日。
export const MIN_FERTILE_COMPLETE_CYCLES = 3

// 经期天数含结束日：结束 − 开始 + 1（docs/11 A07 已定稿）；
// 预计结束：开始 + 平均经期长度 − 1（docs/11 A10 的建议默认）。
export const INCLUSIVE_DAY_OFFSET = 1

// 用户填的天数只接受 1 到 3650 的整数（约 10 年），其余当作没填，避免算出离谱日期。
export const MAX_USER_FILLED_DAYS = 3650

/** 传入的周期记录：开始日期必填，结束日期可为 null（未结束）。 */
export interface PeriodCycle {
  startDate: string
  endDate: string | null
}

/** 用户第一次用或在设置里填的「多久来一次」「一次来几天」，两样可以只填一样。 */
export interface PeriodPreferences {
  cycleDays: number | null
  periodDays: number | null
}

export interface PeriodStats {
  /** 全部间隔，包括超过 60 天没算数的，和每一次开始对得上。 */
  cycleLengths: number[]
  /** 算数的间隔：去掉了超过 60 天的，顺序和 cycleLengths 里保留下来的一致。 */
  validCycleLengths: number[]
  /** 平均、最短、最长、不规律实际按最近几段算的（最多 6 段）。 */
  recentCycleCount: number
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

/** 预测用的天数从哪来：实际平均、用户填的、默认 28 天。 */
export type PredictionCycleSource = 'actual' | 'filled' | 'default'
/** 每次来几天的来源：实际平均、用户填的；都没有就是 null。 */
export type PredictionPeriodSource = 'actual' | 'filled' | null

export interface PeriodPrediction {
  nextStart: string
  /** 预测用的周期天数。 */
  cycleDays: number
  cycleSource: PredictionCycleSource
  /** 兼容旧页面：只有用默认 28 天时为 true。 */
  usingDefault: boolean
  nextEnd: string | null
  periodDays: number | null
  periodSource: PredictionPeriodSource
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
  | { kind: 'tooLong'; lastStart: string }
  | { kind: 'before'; days: number; nextStart: string }
  | { kind: 'late'; days: number; nextStart: string }

export type PeriodDayKind = 'recorded' | 'predicted' | 'fertile' | 'ovulation'

interface NormalizedCycle {
  startDate: string
  endDate: string | null
}

interface NormalizedPreferences {
  cycleDays: number | null
  periodDays: number | null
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

function isValidCycleRecord(cycle: PeriodCycle): boolean {
  if (!cycle || typeof cycle !== 'object') return false
  const { startDate, endDate } = cycle
  if (typeof startDate !== 'string' || !isValidDateString(startDate)) {
    return false
  }
  if (endDate === null) return true
  if (typeof endDate !== 'string' || !isValidDateString(endDate)) return false
  return endDate >= startDate
}

function normalizeFilledDays(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null
  if (value < 1 || value > MAX_USER_FILLED_DAYS) return null
  return value
}

function normalizePreferences(
  preferences: PeriodPreferences | null | undefined,
): NormalizedPreferences {
  if (!preferences || typeof preferences !== 'object') {
    return { cycleDays: null, periodDays: null }
  }
  return {
    cycleDays: normalizeFilledDays(preferences.cycleDays),
    periodDays: normalizeFilledDays(preferences.periodDays),
  }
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
  const validCycleLengths = cycleLengths.filter(
    (length) => length <= MAX_COUNTED_CYCLE_DAYS,
  )
  const periodLengths: number[] = []
  for (const cycle of normalized) {
    if (cycle.endDate === null) continue
    periodLengths.push(
      daysBetween(cycle.endDate, cycle.startDate) + INCLUSIVE_DAY_OFFSET,
    )
  }
  const recentCycles = validCycleLengths.slice(-RECENT_CYCLE_COUNT)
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
    validCycleLengths,
    recentCycleCount: recentCycles.length,
    averageCycle: averageOfRecent(validCycleLengths),
    periodLengths,
    averagePeriod: averageOfRecent(periodLengths),
    shortest,
    longest,
    irregular,
  }
}

function resolveCycleDays(
  stats: PeriodStats,
  preferences: NormalizedPreferences,
): { days: number; source: PredictionCycleSource } {
  if (stats.averageCycle !== null) {
    return { days: stats.averageCycle, source: 'actual' }
  }
  if (preferences.cycleDays !== null) {
    return { days: preferences.cycleDays, source: 'filled' }
  }
  return { days: DEFAULT_CYCLE_LENGTH, source: 'default' }
}

function resolvePeriodDays(
  stats: PeriodStats,
  preferences: NormalizedPreferences,
): { days: number | null; source: PredictionPeriodSource } {
  if (stats.averagePeriod !== null) {
    return { days: stats.averagePeriod, source: 'actual' }
  }
  if (preferences.periodDays !== null) {
    return { days: preferences.periodDays, source: 'filled' }
  }
  return { days: null, source: null }
}

function buildPrediction(
  normalized: readonly NormalizedCycle[],
  stats: PeriodStats,
  today: string,
  preferences: PeriodPreferences | null | undefined,
): PeriodPrediction | null {
  if (normalized.length === 0) return null
  const last = normalized[normalized.length - 1]
  // 离最近一次开始超过 60 天：先不预测；正好 60 天照旧预测。
  if (daysBetween(today, last.startDate) > NO_PREDICTION_AFTER_DAYS) {
    return null
  }
  const resolvedPreferences = normalizePreferences(preferences)
  const cycle = resolveCycleDays(stats, resolvedPreferences)
  const period = resolvePeriodDays(stats, resolvedPreferences)
  const nextStart = addDays(last.startDate, cycle.days)
  const nextEnd =
    period.days === null
      ? null
      : addDays(nextStart, period.days - INCLUSIVE_DAY_OFFSET)
  let fertile: FertileWindow | null = null
  // 易孕期只按实际完整周期算，用户填的天数永远不能让易孕期、排卵日出现。
  if (stats.validCycleLengths.length >= MIN_FERTILE_COMPLETE_CYCLES) {
    const ovulation = addDays(nextStart, -LUTEAL_PHASE_DAYS)
    fertile = {
      ovulation,
      from: addDays(ovulation, -FERTILE_DAYS_BEFORE),
      to: addDays(ovulation, FERTILE_DAYS_AFTER),
    }
  }
  return {
    nextStart,
    cycleDays: cycle.days,
    cycleSource: cycle.source,
    usingDefault: cycle.source === 'default',
    nextEnd,
    periodDays: period.days,
    periodSource: period.source,
    fertile,
  }
}

/** 周期统计、平均值、规律性。只用实际记录，不看用户填的天数。 */
export function periodStats(
  cycles: readonly PeriodCycle[],
  today: string,
): PeriodStats {
  return buildStats(normalizeCycles(cycles, today))
}

/** 预测下次开始、预计结束、排卵日和易孕期；没有记录或隔太久返回 null。 */
export function predictPeriod(
  cycles: readonly PeriodCycle[],
  today: string,
  preferences?: PeriodPreferences | null,
): PeriodPrediction | null {
  const normalized = normalizeCycles(cycles, today)
  if (normalized.length === 0) return null
  return buildPrediction(
    normalized,
    buildStats(normalized),
    today,
    preferences,
  )
}

/** 当前状态数据（只给数据，不写界面文字）。 */
export function periodStatus(
  cycles: readonly PeriodCycle[],
  today: string,
  preferences?: PeriodPreferences | null,
): PeriodStatus {
  const normalized = normalizeCycles(cycles, today)
  if (normalized.length === 0) return { kind: 'none' }
  const last = normalized[normalized.length - 1]

  // 离最近一次开始超过 60 天：先不预测，不是「经期第 61 天」。
  if (daysBetween(today, last.startDate) > NO_PREDICTION_AFTER_DAYS) {
    return { kind: 'tooLong', lastStart: last.startDate }
  }

  const stats = buildStats(normalized)
  const resolvedPreferences = normalizePreferences(preferences)
  const period = resolvePeriodDays(stats, resolvedPreferences)

  if (last.endDate === null) {
    const day = daysBetween(today, last.startDate) + 1
    return {
      kind: 'during',
      day,
      expectedEnd:
        period.days === null
          ? null
          : addDays(last.startDate, period.days - INCLUSIVE_DAY_OFFSET),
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

  const cycle = resolveCycleDays(stats, resolvedPreferences)
  const nextStart = addDays(last.startDate, cycle.days)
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
  preferences: PeriodPreferences | null | undefined,
): PeriodMarks {
  const normalized = normalizeCycles(cycles, today)
  const recordedRanges: DayRange[] = []
  for (let index = 0; index < normalized.length; index += 1) {
    const cycle = normalized[index]
    if (cycle.endDate !== null) {
      recordedRanges.push({ start: cycle.startDate, end: cycle.endDate })
    } else if (index === normalized.length - 1) {
      // 没填结束日期：最近一次从开始标到今天，最多涂到第 10 天。
      const maxEnd = addDays(
        cycle.startDate,
        MAX_UNENDED_MARK_DAYS - INCLUSIVE_DAY_OFFSET,
      )
      recordedRanges.push({
        start: cycle.startDate,
        end: today <= maxEnd ? today : maxEnd,
      })
    } else {
      // 前面忘了填结束的只标开始那一天，避免看起来像记录丢了。
      recordedRanges.push({
        start: cycle.startDate,
        end: cycle.startDate,
      })
    }
  }
  const stats = buildStats(normalized)
  const prediction = buildPrediction(normalized, stats, today, preferences)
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
  preferences?: PeriodPreferences | null,
): Array<PeriodDayKind | null> {
  const marks = buildMarks(cycles, today, preferences)
  return dates.map((date) => resolveDayKind(marks, date))
}

/** 单独算某一天的标记；批量算一个月历请用 periodDayKinds。 */
export function periodDayKind(
  cycles: readonly PeriodCycle[],
  today: string,
  date: string,
  preferences?: PeriodPreferences | null,
): PeriodDayKind | null {
  return resolveDayKind(buildMarks(cycles, today, preferences), date)
}

/**
 * 第一次用填的三样（最近一次哪天来的、多久来一次、一次来几天）里的
 * 开始日期和一次来几天，变成一条周期记录：
 * - 结束 = 开始 + 几天 − 1（头尾两天都算）；
 * - 算下来的结束是今天或以后的，结束留空，当作还没走；
 * - 没填一次来几天时结束留空；
 * - 日期或天数不合法时返回 null，不抛错。
 * 填的「多久来一次」请一起传给预测函数的 preferences。
 */
export function createFirstCycle(
  startDate: string,
  periodDays: number | null,
  today: string,
): PeriodCycle | null {
  if (typeof startDate !== 'string' || !isValidDateString(startDate)) {
    return null
  }
  if (typeof today !== 'string' || !isValidDateString(today)) return null
  const days = normalizeFilledDays(periodDays)
  if (days === null) return { startDate, endDate: null }
  const endDate = addDays(startDate, days - INCLUSIVE_DAY_OFFSET)
  return { startDate, endDate: endDate >= today ? null : endDate }
}

/**
 * 某天开始会不会离别的一次开始不到 10 天（前后都看）。
 * - 正好 10 天不用问；同一天也小于 10 天，返回 true。
 * - 可以传 excludeIndex 排除正在修改的那一条（传入数组里的下标）。
 * - 不合法的那条记录整条忽略；候选日期不合法返回 false。
 */
export function isStartTooSoon(
  cycles: readonly PeriodCycle[],
  startDate: string,
  excludeIndex = -1,
): boolean {
  if (typeof startDate !== 'string' || !isValidDateString(startDate)) {
    return false
  }
  for (let index = 0; index < cycles.length; index += 1) {
    if (index === excludeIndex) continue
    const cycle = cycles[index]
    if (!isValidCycleRecord(cycle)) continue
    const gap = Math.abs(daysBetween(startDate, cycle.startDate))
    if (gap < MIN_START_GAP_DAYS) return true
  }
  return false
}

/**
 * 一条记录会不会和别的重叠：
 * - 同一天不能有两次开始；
 * - 开始不能落在别的一次的开始到结束之间（含头尾）；
 * - 有结束的，结束必须早于下一次开始；
 * - 前一次没有结束日的，只要开始更早就不算重叠。
 * 可以传 excludeIndex 排除正在修改的那一条（传入数组里的下标）。
 * 不合法的记录整条忽略；候选记录不合法返回 false。
 */
export function hasCycleOverlap(
  cycles: readonly PeriodCycle[],
  candidate: PeriodCycle,
  excludeIndex = -1,
): boolean {
  if (!isValidCycleRecord(candidate)) return false
  for (let index = 0; index < cycles.length; index += 1) {
    if (index === excludeIndex) continue
    const other = cycles[index]
    if (!isValidCycleRecord(other)) continue
    if (other.startDate === candidate.startDate) return true
    if (other.startDate < candidate.startDate) {
      if (other.endDate !== null && other.endDate >= candidate.startDate) {
        return true
      }
    } else if (
      candidate.endDate !== null &&
      candidate.endDate >= other.startDate
    ) {
      return true
    }
  }
  return false
}
