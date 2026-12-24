/**
 * 课表文字解析的纯函数。
 *
 * 输入是用户粘贴的整段文字，任何内容都不能抛错。
 * 每一行按第一栏判断类型：学期、作息、课程、备注；都不是的放进 unknown。
 * 一行有几处错就列几处，认不出来的栏留空（或 null）。
 */

import { isValidDateString, weekdayIndexMonday } from './dateTime'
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

const FORMAT_LINE_PATTERN = /^[#＃]\s*课\s*表\s*格\s*式\s*[vV]?\s*(\d+)\s*$/
const SEPARATOR_PATTERN = /[|｜]/
const WEEKDAY_BY_TEXT: Record<string, number> = {
  周一: 1,
  星期一: 1,
  周二: 2,
  星期二: 2,
  周三: 3,
  星期三: 3,
  周四: 4,
  星期四: 4,
  周五: 5,
  星期五: 5,
  周六: 6,
  星期六: 6,
  周日: 7,
  周天: 7,
  星期日: 7,
  星期天: 7,
}
const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']

function trimField(value: string): string {
  return value.trim()
}

function hasQuestionMark(value: string): boolean {
  return value.includes('?') || value.includes('？')
}

function toHalfWidthDigits(value: string): string {
  return value.replace(/[０-９]/g, (char) =>
    String.fromCharCode(char.charCodeAt(0) - 0xfee0),
  )
}

/** 去掉不是夹在两个数字之间的空格；全角空格也算空白。 */
function cleanSpaces(value: string): string {
  return value.replace(/(?<!\d)\s+|\s+(?!\d)/g, '')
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
  const normalized = toHalfWidthDigits(raw).replace(/\s+/g, '')
  const byText = WEEKDAY_BY_TEXT[normalized]
  if (typeof byText === 'number') return { value: byText, problem: null }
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
  normalized = normalized.replace(/[－–—~～]/g, '-')
  normalized = cleanSpaces(normalized)
  if (normalized.startsWith('第')) normalized = normalized.slice(1)
  if (normalized.endsWith('节')) normalized = normalized.slice(0, -1)

  if (normalized === '') {
    return {
      value: { start: null, end: null },
      problem: { field: 'slots', message: `节次「${raw}」无法识别` },
    }
  }
  if (normalized.includes('.')) {
    return {
      value: { start: null, end: null },
      problem: { field: 'slots', message: `节次「${raw}」不是整数` },
    }
  }

  let start: number
  let end: number
  if (/^\d+$/.test(normalized)) {
    start = Number(normalized)
    end = start
  } else {
    const rangeMatch = /^(\d+)-(\d+)$/.exec(normalized)
    if (!rangeMatch) {
      return {
        value: { start: null, end: null },
        problem: { field: 'slots', message: `节次「${raw}」无法识别` },
      }
    }
    start = Number(rangeMatch[1])
    end = Number(rangeMatch[2])
  }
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
  const normalized = cleanSpaces(toHalfWidthDigits(raw))
  if (normalized.includes('.')) {
    return {
      value: null,
      problem: { field: 'slotNo', message: `节次「${raw}」不是整数` },
    }
  }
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
  if (!/^-?\d+$/.test(normalized)) {
    return {
      value: null,
      problem: { field: 'weekCount', message: `总周数「${raw}」无法识别` },
    }
  }
  const value = Number(normalized)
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
  if (hasQuestionMark(raw)) {
    return {
      value: null,
      problem: { field: 'startDate', message: `开始日期「${raw}」无法识别` },
    }
  }
  if (!isValidDateString(raw)) {
    return {
      value: null,
      problem: {
        field: 'startDate',
        message: `开始日期「${raw}」不是真实日期`,
      },
    }
  }
  const weekday = weekdayIndexMonday(raw)
  if (weekday !== 0) {
    return {
      value: raw,
      problem: {
        field: 'startDate',
        message: `开始日期「${raw}」是周${WEEKDAY_LABELS[weekday]}，不是周一`,
      },
    }
  }
  return { value: raw, problem: null }
}

/**
 * 解析整段课表文字。任何输入都返回完整结构，不抛错。
 */
export function parseTimetable(text: string): ParsedTimetable {
  const source =
    typeof text === 'string' ? text.replace(/^\uFEFF+/, '') : ''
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
    const trimmedLine = line.trim()

    if (trimmedLine === '') continue
    if (trimmedLine.startsWith('```')) continue

    const formatMatch = FORMAT_LINE_PATTERN.exec(trimmedLine)
    if (formatMatch) {
      if (!versionFound) {
        versionFound = true
        formatVersionText = formatMatch[1] ?? '1'
      }
      continue
    }

    const firstSeparator = SEPARATOR_PATTERN.exec(line)
    const head = trimField(
      firstSeparator ? line.slice(0, firstSeparator.index) : line,
    )
    const raw = line

    if (head === '备注') {
      const content = firstSeparator
        ? trimField(
            line.slice(firstSeparator.index + firstSeparator[0].length),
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

    const parts = line.split(/[|｜]/)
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
