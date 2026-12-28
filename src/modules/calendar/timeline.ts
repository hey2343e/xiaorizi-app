/**
 * 日视图的纯计算：某一天画哪些安排（全天、截止、按天切开的跨半夜）、
 * 同一时间怎么并排、标题文字要用的日期。不读写 DOM，不依赖当前时间。
 */
import {
  addDays,
  parseTimeParts,
  weekdayIndexMonday,
} from '../../../shared/logic/dateTime'
import { sortCalendarItems } from './calendarMath'
import type { CalendarItem } from './types'

/** 一天按 0:00 到 24:00 画，共 1440 分钟；夏令时那天也一样。 */
export const DAY_MINUTES = 1440

/** HH:mm 转成从 0 点起第几分钟；格式不对当 0。 */
export function toMinutes(time: string | null | undefined): number {
  if (typeof time !== 'string') return 0
  const parts = parseTimeParts(time)
  if (!parts) return 0
  return parts.hour * 60 + parts.minute
}

/** 从 0 点起第几分钟写成 HH:mm（0 到 1439，超过按一天取模）。 */
export function fromMinutes(minutes: number): string {
  const total = ((Math.floor(minutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** 从 start 到 end 隔了多少分钟；end 比 start 早就当过了一天。 */
export function minutesBetween(start: string, end: string): number {
  return (toMinutes(end) - toMinutes(start) + DAY_MINUTES) % DAY_MINUTES
}

/** 一共多久：45 分钟 / 1 小时 30 分 / 2 小时。 */
export function howLong(minutes: number): string {
  if (minutes < 60) return `${minutes} 分钟`
  if (minutes % 60 !== 0) return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`
  return `${minutes / 60} 小时`
}

/** 周一开头那一周的第一天。 */
export function mondayOf(date: string): string {
  return addDays(date, -weekdayIndexMonday(date))
}

/** 从 date 所在的周一到周日七天。 */
export function weekOf(date: string): string[] {
  const monday = mondayOf(date)
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index))
}

export interface TimelineEntry {
  item: CalendarItem
  /** 勾、改、删都用开始那天：头一天和第二天同属这一条。 */
  at: string
  /** 从 0 点起第几分钟 */
  from: number
  to: number
  part: 'whole' | 'head' | 'tail'
  /** 全天的和截止的放在最上面，不按钟点画 */
  top: boolean
}

export interface LaidEntry extends TimelineEntry {
  /** 第几列，从 0 数 */
  lane: number
  /** 这一组一共几列 */
  lanes: number
  /** 这一组从第几分钟开始 */
  group: number
  /** 这一组一共几条 */
  groupSize: number
  /** 第几组（从 0 数，只在同一次排出里唯一） */
  groupSeq: number
}

export interface WeekLaidEntry extends LaidEntry {
  /** 三条及以上挤在一起：画竖线，不画色块 */
  lines: boolean
}

/** 跨过半夜的一条：开始那天画头一段，第二天画尾一段。 */
export function isCrossMidnightItem(item: CalendarItem): boolean {
  if (item.kind !== 'event' || item.allDay) return false
  if (item.startTime === null || item.endTime === null) return false
  return toMinutes(item.endTime) < toMinutes(item.startTime)
}

/**
 * 某一天要画的安排：全天和截止放最上面，跨过半夜的按天切开。
 * items 是已经展开成单次的安排（同一个月里的每一次分开）。
 */
export function entriesOf(
  items: readonly CalendarItem[],
  date: string,
): TimelineEntry[] {
  const previous = addDays(date, -1)
  const out: TimelineEntry[] = []
  const own = sortCalendarItems(
    items.filter((item) => item.date === date),
  )
  for (const item of own) {
    if (item.allDay) {
      out.push({ item, at: date, from: 0, to: 0, part: 'whole', top: true })
      continue
    }
    const from = toMinutes(item.startTime)
    if (item.kind === 'deadline') {
      out.push({ item, at: date, from, to: from, part: 'whole', top: true })
      continue
    }
    const end = toMinutes(item.endTime)
    const cross = end < from
    out.push({
      item,
      at: date,
      from,
      to: cross ? DAY_MINUTES : end,
      part: cross && end > 0 ? 'head' : 'whole',
      top: false,
    })
  }
  const yesterday = sortCalendarItems(
    items.filter((item) => item.date === previous),
  )
  for (const item of yesterday) {
    if (item.kind !== 'event' || item.allDay) continue
    if (item.startTime === null || item.endTime === null) continue
    const start = toMinutes(item.startTime)
    const end = toMinutes(item.endTime)
    if (end < start && end > 0) {
      out.push({
        item,
        at: previous,
        from: 0,
        to: end,
        part: 'tail',
        top: false,
      })
    }
  }
  return out
}

/**
 * 同一时间的一组怎么并排。least：最矮的色块占几分钟，看起来会碰到的也算同时。
 * 排法照原型：先按开始、再按结束排；只挨着不算同一组（结束那一刻等于开始那一刻）。
 */
export function lay(
  list: readonly TimelineEntry[],
  least = 0,
): LaidEntry[] {
  const span = (entry: TimelineEntry): [number, number] => [
    entry.from,
    Math.max(entry.to, entry.from + least),
  ]
  const sorted = [...list].sort(
    (first, second) =>
      span(first)[0] - span(second)[0] ||
      span(second)[1] - span(first)[1],
  )
  const out: LaidEntry[] = []
  let group: LaidEntry[] = []
  let ends: number[] = []
  let last = -1
  let groupSeq = 0
  const flush = (): void => {
    if (group.length === 0) return
    const from = Math.min(...group.map((entry) => entry.from))
    const size = group.length
    for (const entry of group) {
      entry.lanes = ends.length
      entry.group = from
      entry.groupSize = size
      entry.groupSeq = groupSeq
    }
    groupSeq += 1
    out.push(...group)
    group = []
    ends = []
  }
  for (const entry of sorted) {
    const [start, end] = span(entry)
    if (start >= last) {
      flush()
      last = -1
    }
    let lane = ends.findIndex((value) => value <= start)
    if (lane < 0) lane = ends.length
    ends[lane] = end
    last = Math.max(last, end)
    group.push({
      ...entry,
      lane,
      lanes: 1,
      group: 0,
      groupSize: 1,
      groupSeq: 0,
    })
  }
  flush()
  return out
}

/**
 * 周视图的排法：只按真正重叠的算一组（只挨着的不算同一组）。
 * 一组正好两条：两条并排；三条及以上：不画色块，每条画一根竖线，整组一个按钮。
 */
export function weekLay(list: readonly TimelineEntry[]): WeekLaidEntry[] {
  const laid = lay(list, 0)
  const out: WeekLaidEntry[] = []
  let index = 0
  while (index < laid.length) {
    const seq = laid[index]!.groupSeq
    let end = index + 1
    while (end < laid.length && laid[end]!.groupSeq === seq) end += 1
    const group = laid.slice(index, end)
    const lines = group.length >= 3
    group.forEach((entry, position) => {
      out.push({
        ...entry,
        lines,
        // 竖线组每条各占一列，三条连环也排得开
        lane: lines ? position : entry.lane,
        lanes: lines ? group.length : entry.lanes,
      })
    })
    index = end
  }
  return out
}

/** 换到别的周选中周一，回到本周选中今天。 */
export function weekSelectionFor(date: string, today: string): string {
  return weekOf(date).includes(today) ? today : mondayOf(date)
}

/** 周视图日期下面最多露几条色条：一天最多两条，多了只露一条，下面写 +N。 */
export function weekTopBars(count: number): { shown: number; more: number } {
  const total = Math.max(0, Math.floor(count))
  if (total === 0) return { shown: 0, more: 0 }
  if (total <= 2) return { shown: total, more: 0 }
  return { shown: 1, more: total - 1 }
}

/** 截止过没过：以前的日子，或今天过了截止那一分钟（正好到点不算）。 */
export function isLateDeadline(
  entry: TimelineEntry,
  today: string,
  nowMin: number,
): boolean {
  if (entry.item.kind !== 'deadline' || entry.item.completed) return false
  if (entry.at < today) return true
  if (entry.at > today) return false
  // 全天的截止到第二天才算过期
  if (entry.item.allDay) return false
  return entry.to < nowMin
}

/** 一条安排的读屏/文字说的钟点。 */
export function entryWhen(entry: TimelineEntry): string {
  const { item, part } = entry
  const start = item.startTime ?? ''
  const end = item.endTime ?? ''
  if (item.allDay) return ''
  if (item.kind === 'deadline') return `${start} 截止`
  if (part === 'head') return `${start} 到第二天 ${end}`
  if (part === 'tail') return `昨天 ${start} 到 ${end}`
  return `${start}–${end}`
}
