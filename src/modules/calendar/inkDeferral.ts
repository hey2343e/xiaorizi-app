/**
 * 日历视图切换时，等分段按钮的墨块滑完（约 600 毫秒）再做重活的小工具。
 * 只读范围键和媒体查询，不碰 DOM 尺寸。
 */
import { dateMonthSerial } from './calendarMath'
import type { CalendarDateRange } from './calendarMath'

/** 墨块 540ms，留一点余量；在这之后才换取数范围、挂前后两个月和剩下的组 */
export const INK_SETTLE_MS = 600

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  )
}

export function rangesKey(ranges: readonly CalendarDateRange[]): string {
  return ranges.map((range) => `${range.from}..${range.to}`).join(',')
}

function monthsBetween(from: string, to: string): number[] {
  const first = dateMonthSerial(from)
  const last = dateMonthSerial(to)
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) {
    return []
  }
  const result: number[] = []
  for (let serial = first; serial <= last; serial += 1) result.push(serial)
  return result
}

export function monthsInRanges(
  ranges: readonly CalendarDateRange[],
): number[] {
  const months = new Set<number>()
  for (const range of ranges) {
    for (const serial of monthsBetween(range.from, range.to)) {
      months.add(serial)
    }
  }
  return [...months]
}

export function monthsInRangesKey(key: string): number[] {
  const months = new Set<number>()
  for (const match of key.matchAll(
    /(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})/g,
  )) {
    const from = match[1]
    const to = match[2]
    if (!from || !to) continue
    for (const serial of monthsBetween(from, to)) months.add(serial)
  }
  return [...months]
}

export function rangesKnown(
  ranges: readonly CalendarDateRange[],
  rangeLoad: { key: string; status: string } | undefined,
  knownMonths: ReadonlySet<number>,
): boolean {
  if (rangeLoad === undefined) return false
  const key = rangesKey(ranges)
  if (rangeLoad.key === key && rangeLoad.status === 'loaded') return true
  const known = knownMonthsOf(rangeLoad, knownMonths)
  for (const serial of monthsInRanges(ranges)) {
    if (!known.has(serial)) return false
  }
  return true
}

function knownMonthsOf(
  rangeLoad: { key: string; status: string } | undefined,
  knownMonths: ReadonlySet<number>,
): Set<number> {
  const known = new Set(knownMonths)
  if (rangeLoad !== undefined && rangeLoad.status === 'loaded') {
    for (const serial of monthsInRangesKey(rangeLoad.key)) known.add(serial)
  }
  return known
}

/** 某个月份的数据是否已经取到过（月视图第一屏只看当前这个月）。 */
export function monthKnown(
  serial: number,
  rangeLoad: { key: string; status: string } | undefined,
  knownMonths: ReadonlySet<number>,
): boolean {
  if (rangeLoad === undefined) return false
  return knownMonthsOf(rangeLoad, knownMonths).has(serial)
}

/** 列表第一屏要的数据：今天所在的月和下个月都取到过。 */
export function agendaFirstScreenKnown(
  today: string,
  rangeLoad: { key: string; status: string } | undefined,
  knownMonths: ReadonlySet<number>,
): boolean {
  if (rangeLoad === undefined) return false
  const serial = dateMonthSerial(today)
  const known = knownMonthsOf(rangeLoad, knownMonths)
  return known.has(serial) && known.has(serial + 1)
}
