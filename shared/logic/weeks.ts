/**
 * 教学周与周次解析的纯函数。
 *
 * 周次写法宽容：中文/阿拉伯数字、全角数字、各种横线和逗号、
 * 「第…周」「…单」「…双」「（单）」「(双)」「1-16周(单)」「1周-16周」等。
 * 任何错误都返回 ok: false 和一句给用户看的提示，不抛错。
 */

import { isValidDateString, parseDateParts } from './dateTime'

export interface SemesterWindow {
  startDate: string
  weeks: number
}

export type ParseWeeksResult =
  | { ok: true; weeks: number[] }
  | { ok: false; message: string }

type WeekMode = 'single' | 'double' | null

const INVISIBLE_CHAR_PATTERN = /\u200B|\u200C|\u200D|\u2060|\uFEFF/g

function stripInvisibleChars(value: string): string {
  return value.replace(INVISIBLE_CHAR_PATTERN, '')
}

function toHalfWidthDigits(value: string): string {
  return value.replace(/[０-９]/g, (char) =>
    String.fromCharCode(char.charCodeAt(0) - 0xfee0),
  )
}

function isDigitChar(char: string | undefined): boolean {
  return char !== undefined && char >= '0' && char <= '9'
}

/**
 * 去掉不是夹在两个数字之间的空白；夹在两个数字之间的空白原样保留，
 * 这样「1  2」「1\t2」「1\u30002」都不会被拼成 12。
 * 用单次扫描的空白段匹配，不回头反复试。
 */
function cleanSpaces(value: string): string {
  return value.replace(
    /\s+/g,
    (match: string, offset: number, source: string): string => {
      const before = source[offset - 1]
      const after = source[offset + match.length]
      if (isDigitChar(before) && isDigitChar(after)) return match
      return ''
    },
  )
}

function normalizeSegment(value: string): string {
  let normalized = toHalfWidthDigits(value)
  normalized = normalized.replace(/[至到]/g, '-')
  normalized = normalized.replace(/[－–—~～‐−‑-]+/g, '-')
  normalized = cleanSpaces(normalized)
  return normalized
}

/** 去掉包住整段的一对括号，例如「(1-16)」「（1-16周）」。只去一层，避免长串反复扫描。 */
function stripOuterParens(segment: string): string {
  if (segment.length < 2) return segment
  const first = segment[0]
  const last = segment[segment.length - 1]
  if (
    (first !== '(' && first !== '（') ||
    (last !== ')' && last !== '）')
  ) {
    return segment
  }
  let depth = 0
  for (let index = 0; index < segment.length; index += 1) {
    const char = segment[index]
    if (char === '(' || char === '（') {
      depth += 1
    } else if (char === ')' || char === '）') {
      depth -= 1
      if (depth === 0) {
        if (index === segment.length - 1) {
          return segment.slice(1, -1)
        }
        return segment
      }
      if (depth < 0) return segment
    }
  }
  return segment
}

/** 取出段尾的「单」「双」「单周」「双周」或带括号的写法。 */
function extractMode(segment: string): { body: string; mode: WeekMode } {
  // 括号里的单双周，后面可以再跟一个「周」：1-15(单)周、1-15（单周）周
  const parenMatch = /[（(](单周?|双周?)[)）](周?)$/.exec(segment)
  if (parenMatch) {
    return {
      body: segment.slice(0, parenMatch.index),
      mode: (parenMatch[1] ?? '').startsWith('单') ? 'single' : 'double',
    }
  }

  const plainModes: Array<[string, WeekMode]> = [
    ['单周', 'single'],
    ['双周', 'double'],
    ['单', 'single'],
    ['双', 'double'],
  ]
  for (const [suffix, mode] of plainModes) {
    if (segment.endsWith(suffix)) {
      return { body: segment.slice(0, -suffix.length), mode }
    }
  }
  return { body: segment, mode: null }
}

function rangeError(raw: string, start: number, end: number): string | null {
  if (start < 1 || start > 60 || end < 1 || end > 60) {
    return `周次「${raw}」超出范围，只能是 1 到 60`
  }
  if (start > end) {
    return `周次「${raw}」前后写反了`
  }
  return null
}

/**
 * 解析周次文字，例如「1-16」「1-8,10-16」「1-15单」「第3周」。
 */
export function parseWeeks(text: string): ParseWeeksResult {
  const original = text.trim()
  const cleaned = stripInvisibleChars(original).trim()
  if (cleaned === '') return { ok: false, message: '周次不能为空' }

  const rawSegments = cleaned.split(/[，,、]/)
  if (rawSegments.every((segment) => segment.trim() === '')) {
    return { ok: false, message: `周次「${original}」格式不对` }
  }
  if (rawSegments.some((segment) => segment.trim() === '')) {
    return { ok: false, message: `周次「${original}」中间多了逗号` }
  }

  const weeks = new Set<number>()
  for (const rawSegment of rawSegments) {
    const raw = rawSegment.trim()
    const normalized = normalizeSegment(raw)
    const unwrapped = stripOuterParens(normalized)
    const { body: modeBody, mode } = extractMode(unwrapped)
    let body = stripOuterParens(modeBody)
    body = body.replace(/[（(]周[)）]$/, '')

    if (body === '') {
      return { ok: false, message: `周次「${raw}」格式不对` }
    }
    if (/^-\d+$/.test(body)) {
      return { ok: false, message: `周次「${raw}」不能是负数` }
    }
    if (/\d\.\d/.test(body)) {
      return { ok: false, message: `周次「${raw}」不是整数` }
    }

    const numberMatch = /^第?(\d+)周?(?:-第?(\d+)周?)?$/.exec(body)
    if (!numberMatch) {
      return { ok: false, message: `周次「${raw}」无法识别` }
    }
    const start = Number(numberMatch[1])
    const end = numberMatch[2] === undefined ? start : Number(numberMatch[2])

    const error = rangeError(raw, start, end)
    if (error) return { ok: false, message: error }

    let added = 0
    for (let week = start; week <= end; week += 1) {
      if (mode === 'single' && week % 2 === 0) continue
      if (mode === 'double' && week % 2 === 1) continue
      weeks.add(week)
      added += 1
    }
    if (added === 0) {
      return {
        ok: false,
        message: `周次「${raw}」按单双周筛选后没有周次`,
      }
    }
  }

  return { ok: true, weeks: [...weeks].sort((a, b) => a - b) }
}

function dayNumber(date: string): number | null {
  const parts = parseDateParts(date)
  if (!parts) return null
  return Math.round(
    Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000,
  )
}

/** 返回 date 是学期第几周；不在学期内（或参数不对）返回 null。 */
export function teachingWeek(
  date: string,
  semester: SemesterWindow,
): number | null {
  const { startDate, weeks } = semester
  if (!Number.isInteger(weeks) || weeks < 1) return null
  if (!isValidDateString(date) || !isValidDateString(startDate)) return null
  const target = dayNumber(date)
  const start = dayNumber(startDate)
  if (target === null || start === null) return null
  const offset = target - start
  if (offset < 0 || offset >= weeks * 7) return null
  return Math.floor(offset / 7) + 1
}

/** 返回超出学期总周数的周次，没有就是空数组。 */
export function weeksBeyond(
  weeks: readonly number[],
  total: number,
): number[] {
  return weeks.filter((week) => week > total)
}
