/**
 * 课表文字解析的纯函数。
 *
 * 输入是用户粘贴的整段文字，任何内容都不能抛错。
 * 每一行按第一栏判断类型：学期、作息、课程、备注；都不是的放进 unknown。
 * 一行有几处错就列几处，认不出来的栏留空（或 null）。
 */

import { daysInMonth, formatDate, weekdayIndexMonday } from './dateTime'
import { parseWeeks } from './weeks'

export type TimetableField =
  | 'name'
  | 'weekday'
  | 'slots'
  | 'location'
  | 'teacher'
  | 'weeks'
  | 'startDate'
  | 'weekCount'
  | 'slotNo'
  | 'startTime'
  | 'endTime'
  | 'line'

export interface TimetableProblem {
  field: TimetableField
  message: string
}

export interface ParsedRow {
  lineNo: number
  raw: string
  problems: TimetableProblem[]
}

export interface ParsedCourse extends ParsedRow {
  name: string
  weekday: number | null
  slotStart: number | null
  slotEnd: number | null
  location: string
  teacher: string
  weeksText: string
  weeks: number[] | null
}

export interface ParsedSlot extends ParsedRow {
  slotNo: number | null
  start: string | null
  end: string | null
}

export interface ParsedSemester extends ParsedRow {
  name: string
  startDate: string | null
  weeks: number | null
}

export interface ParsedNote {
  lineNo: number
  text: string
}

export interface ParsedTimetable {
  versionFound: boolean
  semester: ParsedSemester | null
  slots: ParsedSlot[]
  courses: ParsedCourse[]
  notes: ParsedNote[]
  unknown: ParsedRow[]
  warnings: string[]
}

const SEPARATOR_PATTERN = /[|｜]/
const WHITESPACE_CHAR_PATTERN = /\s/
const INVISIBLE_CHAR_PATTERN = /\u200B|\u200C|\u200D|\u2060|\uFEFF/g
const CODE_FENCE_ONLY_PATTERN = /^`{3,}[A-Za-z0-9_+-]*$/
const LEADING_BACKTICKS_PATTERN = /^`{3,}/
const TRAILING_BACKTICKS_PATTERN = /`{3,}$/
const WEEKDAY_BY_TEXT: Record<string, number> = {
  周一: 1,
  星期一: 1,
  礼拜一: 1,
  周二: 2,
  星期二: 2,
  礼拜二: 2,
  周三: 3,
  星期三: 3,
  礼拜三: 3,
  周四: 4,
  星期四: 4,
  礼拜四: 4,
  周五: 5,
  星期五: 5,
  礼拜五: 5,
  周六: 6,
  星期六: 6,
  礼拜六: 6,
  周日: 7,
  周天: 7,
  星期日: 7,
  星期天: 7,
  礼拜日: 7,
  礼拜天: 7,
}
const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']

function trimField(value: string): string {
  return value.trim()
}

function hasQuestionMark(value: string): boolean {
  return value.includes('?') || value.includes('？')
}

function stripInvisibleChars(value: string): string {
  return value.replace(INVISIBLE_CHAR_PATTERN, '')
}

/** 整行只有三个以上反引号加可选语言名时，才是代码块围栏行。 */
function isCodeFenceOnly(line: string): boolean {
  return CODE_FENCE_ONLY_PATTERN.test(line)
}

/** 去掉行首、行尾粘着的三个以上反引号，中间内容照常读。 */
function stripFenceBackticks(line: string): string {
  let result = line
  const leading = LEADING_BACKTICKS_PATTERN.exec(result)
  if (leading) result = result.slice(leading[0].length)
  const trailing = TRAILING_BACKTICKS_PATTERN.exec(result)
  if (trailing) result = result.slice(0, result.length - trailing[0].length)
  return result.trim()
}

function toHalfWidthDigits(value: string): string {
  return value.replace(/[０-９]/g, (char) =>
    String.fromCharCode(char.charCodeAt(0) - 0xfee0),
  )
}

function isWhitespaceChar(char: string | undefined): boolean {
  return char !== undefined && WHITESPACE_CHAR_PATTERN.test(char)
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

/** 手动逐字扫描格式行，避免一串 \s* 在失败时反复回头尝试。 */
function parseFormatVersion(line: string): string | null {
  let index = 0
  const first = line[index]
  if (first !== '#' && first !== '＃') return null
  index += 1

  const skipWhitespace = (start: number): number => {
    let cursor = start
    while (cursor < line.length && isWhitespaceChar(line[cursor])) {
      cursor += 1
    }
    return cursor
  }

  for (const expected of ['课', '表', '格', '式']) {
    index = skipWhitespace(index)
    if (line[index] !== expected) return null
    index += 1
  }

  index = skipWhitespace(index)
  if (line[index] === 'v' || line[index] === 'V') index += 1
  index = skipWhitespace(index)

  const digitStart = index
  while (index < line.length) {
    const code = line.charCodeAt(index)
    if (code < 48 || code > 57) break
    index += 1
  }
  if (index === digitStart) return null
  const version = line.slice(digitStart, index)
  index = skipWhitespace(index)
  return index === line.length ? version : null
}

/** 去掉整行最前面的一个竖线（表格写法），保留其余原文。 */
function stripLeadingPipe(line: string): string {
  let index = 0
  while (index < line.length && isWhitespaceChar(line[index])) {
    index += 1
  }
  const char = line[index]
  if (char !== '|' && char !== '｜') return line
  return `${line.slice(0, index)}${line.slice(index + 1)}`
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** 检查栏数。结尾多出来的空栏不算多。 */
function checkColumnCount(
  parts: readonly string[],
  expected: number,
  label: string,
): string | null {
  if (parts.length < expected) {
    return `${label}应有 ${expected} 栏，现在有 ${parts.length} 栏`
  }
  if (parts.length > expected) {
    const extra = parts.slice(expected)
    if (extra.some((part) => trimField(part) !== '')) {
      return `${label}应有 ${expected} 栏，现在有 ${parts.length} 栏`
    }
  }
  return null
}

interface FieldResult<T> {
  value: T
  problem: TimetableProblem | null
}

function parseWeekday(raw: string): FieldResult<number | null> {
  if (raw === '') {
    return {
      value: null,
      problem: { field: 'weekday', message: '星期不能为空' },
    }
  }
  if (hasQuestionMark(raw)) {
    return {
      value: null,
      problem: { field: 'weekday', message: `星期「${raw}」无法识别` },
    }
  }
  const normalized = cleanSpaces(toHalfWidthDigits(raw))
  const byText = WEEKDAY_BY_TEXT[normalized]
  if (typeof byText === 'number') return { value: byText, problem: null }
  const numericWeekday = /^(?:周|星期|礼拜)([1-7])$/.exec(normalized)
  if (numericWeekday) {
    return { value: Number(numericWeekday[1]), problem: null }
  }
  if (/^[1-7]$/.test(normalized)) {
    return { value: Number(normalized), problem: null }
  }
  return {
    value: null,
    problem: { field: 'weekday', message: `星期「${raw}」无法识别` },
  }
}

function parseSlotRange(raw: string): FieldResult<{
  start: number | null
  end: number | null
}> {
  if (raw === '') {
    return {
      value: { start: null, end: null },
      problem: { field: 'slots', message: '节次不能为空' },
    }
  }
  if (hasQuestionMark(raw)) {
    return {
      value: { start: null, end: null },
      problem: { field: 'slots', message: `节次「${raw}」无法识别` },
    }
  }
  let normalized = toHalfWidthDigits(raw)
  normalized = normalized.replace(/[至到]/g, '-')
  normalized = normalized.replace(/[－–—~～‐−‑-]+/g, '-')
  normalized = cleanSpaces(normalized)
  normalized = normalized.replace(/小节/g, '节')
  if (normalized.includes('.')) {
    return {
      value: { start: null, end: null },
      problem: { field: 'slots', message: `节次「${raw}」不是整数` },
    }
  }

  if (/[,，、]/.test(normalized)) {
    const segments = normalized.split(/[,，、]/)
    const values: number[] = []
    for (const segment of segments) {
      let token = segment
      if (token.startsWith('第')) token = token.slice(1)
      if (token.endsWith('节')) token = token.slice(0, -1)
      if (!/^\d+$/.test(token)) {
        return {
          value: { start: null, end: null },
          problem: { field: 'slots', message: `节次「${raw}」无法识别` },
        }
      }
      values.push(Number(token))
    }
    for (const value of values) {
      if (value < 1 || value > 30) {
        return {
          value: { start: null, end: null },
          problem: {
            field: 'slots',
            message: `节次「${raw}」超出范围，只能是 1 到 30`,
          },
        }
      }
    }
    for (let index = 1; index < values.length; index += 1) {
      if (values[index] !== (values[index - 1] ?? 0) + 1) {
        return {
          value: { start: null, end: null },
          problem: {
            field: 'slots',
            message: `节次「${raw}」不是连着的，请分成两行`,
          },
        }
      }
    }
    const start = values[0] ?? 0
    const end = values[values.length - 1] ?? start
    return { value: { start, end }, problem: null }
  }

  const match = /^第?(\d+)节?(?:-第?(\d+)节?)?$/.exec(normalized)
  if (!match) {
    return {
      value: { start: null, end: null },
      problem: { field: 'slots', message: `节次「${raw}」无法识别` },
    }
  }

  const start = Number(match[1])
  const end = match[2] === undefined ? start : Number(match[2])
  if (start < 1 || start > 30 || end < 1 || end > 30) {
    return {
      value: { start: null, end: null },
      problem: {
        field: 'slots',
        message: `节次「${raw}」超出范围，只能是 1 到 30`,
      },
    }
  }
  if (start > end) {
    return {
      value: { start: null, end: null },
      problem: {
        field: 'slots',
        message: `节次「${raw}」前后写反了`,
      },
    }
  }
  return { value: { start, end }, problem: null }
}

function parseOptionalText(
  raw: string,
  field: 'location' | 'teacher',
  label: string,
): FieldResult<string> {
  if (raw === '') return { value: '', problem: null }
  if (hasQuestionMark(raw)) {
    return {
      value: '',
      problem: { field, message: `${label}「${raw}」无法识别` },
    }
  }
  return { value: raw, problem: null }
}

function parseSlotNo(raw: string): FieldResult<number | null> {
  if (raw === '') {
    return {
      value: null,
      problem: { field: 'slotNo', message: '节次不能为空' },
    }
  }
  if (hasQuestionMark(raw)) {
    return {
      value: null,
      problem: { field: 'slotNo', message: `节次「${raw}」无法识别` },
    }
  }
  const normalizedFull = cleanSpaces(toHalfWidthDigits(raw))
  if (normalizedFull.includes('.')) {
    return {
      value: null,
      problem: { field: 'slotNo', message: `节次「${raw}」不是整数` },
    }
  }
  let normalized = normalizedFull
  if (normalized.startsWith('第')) normalized = normalized.slice(1)
  if (normalized.endsWith('节')) normalized = normalized.slice(0, -1)
  if (!/^-?\d+$/.test(normalized)) {
    return {
      value: null,
      problem: { field: 'slotNo', message: `节次「${raw}」无法识别` },
    }
  }
  const value = Number(normalized)
  if (value < 1 || value > 30) {
    return {
      value: null,
      problem: {
        field: 'slotNo',
        message: `节次「${raw}」超出范围，只能是 1 到 30`,
      },
    }
  }
  return { value, problem: null }
}

function parseTime(
  raw: string,
  field: 'startTime' | 'endTime',
  label: string,
): FieldResult<string | null> {
  if (raw === '') {
    return {
      value: null,
      problem: { field, message: `${label}不能为空` },
    }
  }
  if (hasQuestionMark(raw)) {
    return {
      value: null,
      problem: { field, message: `${label}「${raw}」无法识别` },
    }
  }
  let normalized = toHalfWidthDigits(raw).replace(/：/g, ':')
  normalized = cleanSpaces(normalized)
  const match = /^(\d{1,2}):(\d{2})$/.exec(normalized)
  if (!match) {
    return {
      value: null,
      problem: { field, message: `${label}「${raw}」无法识别` },
    }
  }
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) {
    return {
      value: null,
      problem: { field, message: `${label}「${raw}」无法识别` },
    }
  }
  return { value: `${pad2(hour)}:${pad2(minute)}`, problem: null }
}

function parseWeekCount(raw: string): FieldResult<number | null> {
  if (raw === '') {
    return {
      value: null,
      problem: { field: 'weekCount', message: '总周数不能为空' },
    }
  }
  if (hasQuestionMark(raw)) {
    return {
      value: null,
      problem: { field: 'weekCount', message: `总周数「${raw}」无法识别` },
    }
  }
  const normalized = cleanSpaces(toHalfWidthDigits(raw))
  if (normalized.includes('.')) {
    return {
      value: null,
      problem: { field: 'weekCount', message: `总周数「${raw}」不是整数` },
    }
  }
  const match = /^共?(-?\d+)周?$/.exec(normalized)
  if (!match) {
    return {
      value: null,
      problem: { field: 'weekCount', message: `总周数「${raw}」无法识别` },
    }
  }
  const value = Number(match[1])
  if (value < 1 || value > 60) {
    return {
      value: null,
      problem: {
        field: 'weekCount',
        message: `总周数「${raw}」超出范围，只能是 1 到 60`,
      },
    }
  }
  return { value, problem: null }
}

function parseStartDate(raw: string): FieldResult<string | null> {
  if (raw === '') {
    return {
      value: null,
      problem: { field: 'startDate', message: '开始日期不能为空' },
    }
  }
  const normalized = toHalfWidthDigits(raw)
    .replace(/／/g, '/')
    .replace(/．/g, '.')
    .replace(/－/g, '-')
  const numericMatch = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(normalized)
  const chineseMatch = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(normalized)
  let year: number
  let month: number
  let day: number
  if (numericMatch) {
    year = Number(numericMatch[1])
    month = Number(numericMatch[3])
    day = Number(numericMatch[4])
  } else if (chineseMatch) {
    year = Number(chineseMatch[1])
    month = Number(chineseMatch[2])
    day = Number(chineseMatch[3])
  } else {
    return {
      value: null,
      problem: {
        field: 'startDate',
        message: `开始日期「${raw}」看不懂，请写成 2026-09-07 这样`,
      },
    }
  }
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month)
  ) {
    return {
      value: null,
      problem: {
        field: 'startDate',
        message: `开始日期「${raw}」不是真实日期`,
      },
    }
  }
  const date = formatDate(year, month, day)
  const weekday = weekdayIndexMonday(date)
  if (weekday !== 0) {
    return {
      value: date,
      problem: {
        field: 'startDate',
        message: `开始日期「${date}」是周${WEEKDAY_LABELS[weekday]}，不是周一`,
      },
    }
  }
  return { value: date, problem: null }
}

/**
 * 解析整段课表文字。任何输入都返回完整结构，不抛错。
 */
export function parseTimetable(text: string): ParsedTimetable {
  const source = typeof text === 'string' ? text : ''
  const lines = source.split(/\r\n|\r|\n/)

  let versionFound = false
  let formatVersionText = '1'
  let semester: ParsedSemester | null = null
  const slots: ParsedSlot[] = []
  const courses: ParsedCourse[] = []
  const notes: ParsedNote[] = []
  const unknown: ParsedRow[] = []
  const warnings: string[] = []
  const seenSlotNos = new Set<number>()

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const lineNo = index + 1
    const raw = line
    let workLine = stripInvisibleChars(line).trim()

    if (workLine === '') continue
    if (isCodeFenceOnly(workLine)) continue
    workLine = stripFenceBackticks(workLine)
    if (workLine === '') continue

    const formatVersion = parseFormatVersion(workLine)
    if (formatVersion !== null) {
      if (!versionFound) {
        versionFound = true
        formatVersionText = formatVersion
      }
      continue
    }

    const contentLine = stripLeadingPipe(workLine)
    const firstSeparator = SEPARATOR_PATTERN.exec(contentLine)
    const head = trimField(
      firstSeparator
        ? contentLine.slice(0, firstSeparator.index)
        : contentLine,
    )
    if (head === '备注') {
      const content = firstSeparator
        ? trimField(
            contentLine.slice(
              firstSeparator.index + firstSeparator[0].length,
            ),
          )
        : ''
      if (content !== '') notes.push({ lineNo, text: content })
      continue
    }

    if (head !== '学期' && head !== '作息' && head !== '课程') {
      unknown.push({
        lineNo,
        raw,
        problems: [{ field: 'line', message: '看不懂这一行' }],
      })
      continue
    }

    const parts = contentLine.split(/[|｜]/)
    const fields = parts.map(trimField)
    const get = (fieldIndex: number): string => fields[fieldIndex] ?? ''

    if (head === '学期') {
      if (semester !== null) {
        unknown.push({
          lineNo,
          raw,
          problems: [{ field: 'line', message: '学期重复，只使用第一个学期' }],
        })
        continue
      }
      const problems: TimetableProblem[] = []
      const lineProblem = checkColumnCount(parts, 4, '学期')
      if (lineProblem) problems.push({ field: 'line', message: lineProblem })

      const nameRaw = get(1)
      let name = ''
      if (parts.length > 1) {
        if (hasQuestionMark(nameRaw)) {
          problems.push({ field: 'name', message: '学期名称无法识别' })
        } else if (nameRaw === '') {
          problems.push({ field: 'name', message: '学期名称不能为空' })
        } else {
          name = nameRaw
        }
      }

      const startDateResult: FieldResult<string | null> =
        parts.length > 2
          ? parseStartDate(get(2))
          : { value: null, problem: null }
      if (startDateResult.problem) problems.push(startDateResult.problem)
      const weekCountResult: FieldResult<number | null> =
        parts.length > 3
          ? parseWeekCount(get(3))
          : { value: null, problem: null }
      if (weekCountResult.problem) problems.push(weekCountResult.problem)

      semester = {
        lineNo,
        raw,
        problems,
        name,
        startDate: startDateResult.value,
        weeks: weekCountResult.value,
      }
      continue
    }

    if (head === '作息') {
      const problems: TimetableProblem[] = []
      const lineProblem = checkColumnCount(parts, 4, '作息')
      if (lineProblem) problems.push({ field: 'line', message: lineProblem })

      const slotNoResult: FieldResult<number | null> =
        parts.length > 1
          ? parseSlotNo(get(1))
          : { value: null, problem: null }
      if (slotNoResult.problem) {
        problems.push(slotNoResult.problem)
      } else if (slotNoResult.value !== null) {
        if (seenSlotNos.has(slotNoResult.value)) {
          problems.push({
            field: 'slotNo',
            message: `第 ${slotNoResult.value} 节已经写过一次了`,
          })
        } else {
          seenSlotNos.add(slotNoResult.value)
        }
      }

      const startResult: FieldResult<string | null> =
        parts.length > 2
          ? parseTime(get(2), 'startTime', '开始时间')
          : { value: null, problem: null }
      if (startResult.problem) problems.push(startResult.problem)
      const endResult: FieldResult<string | null> =
        parts.length > 3
          ? parseTime(get(3), 'endTime', '结束时间')
          : { value: null, problem: null }
      if (endResult.problem) problems.push(endResult.problem)

      if (
        startResult.value !== null &&
        endResult.value !== null &&
        endResult.value <= startResult.value
      ) {
        problems.push({
          field: 'endTime',
          message: '结束时间要晚于开始时间',
        })
      }

      slots.push({
        lineNo,
        raw,
        problems,
        slotNo: slotNoResult.value,
        start: startResult.value,
        end: endResult.value,
      })
      continue
    }

    // head === '课程'
    const problems: TimetableProblem[] = []
    const lineProblem = checkColumnCount(parts, 7, '课程')
    if (lineProblem) problems.push({ field: 'line', message: lineProblem })

    const nameRaw = get(1)
    let name = ''
    if (parts.length > 1) {
      if (hasQuestionMark(nameRaw)) {
        problems.push({ field: 'name', message: '课程名无法识别' })
      } else if (nameRaw === '') {
        problems.push({ field: 'name', message: '课程名不能为空' })
      } else {
        name = nameRaw
      }
    }

    const weekdayResult: FieldResult<number | null> =
      parts.length > 2
        ? parseWeekday(get(2))
        : { value: null, problem: null }
    if (weekdayResult.problem) problems.push(weekdayResult.problem)
    const slotResult: FieldResult<{ start: number | null; end: number | null }> =
      parts.length > 3
        ? parseSlotRange(get(3))
        : { value: { start: null, end: null }, problem: null }
    if (slotResult.problem) problems.push(slotResult.problem)
    const locationResult: FieldResult<string> =
      parts.length > 4
        ? parseOptionalText(get(4), 'location', '地点')
        : { value: '', problem: null }
    if (locationResult.problem) problems.push(locationResult.problem)
    const teacherResult: FieldResult<string> =
      parts.length > 5
        ? parseOptionalText(get(5), 'teacher', '老师')
        : { value: '', problem: null }
    if (teacherResult.problem) problems.push(teacherResult.problem)

    const weeksText = get(6)
    let weeks: number[] | null = null
    if (parts.length > 6) {
      const weeksResult = parseWeeks(weeksText)
      if (weeksResult.ok) {
        weeks = weeksResult.weeks
      } else {
        problems.push({ field: 'weeks', message: weeksResult.message })
      }
    }

    courses.push({
      lineNo,
      raw,
      problems,
      name,
      weekday: weekdayResult.value,
      slotStart: slotResult.value.start,
      slotEnd: slotResult.value.end,
      location: locationResult.value,
      teacher: teacherResult.value,
      weeksText,
      weeks,
    })
  }

  if (!versionFound) {
    warnings.push('未检测到格式版本')
  } else if (Number(formatVersionText) !== 1) {
    warnings.push(`格式版本是 v${formatVersionText}，可能读不全`)
  }

  return {
    versionFound,
    semester,
    slots,
    courses,
    notes,
    unknown,
    warnings,
  }
}
