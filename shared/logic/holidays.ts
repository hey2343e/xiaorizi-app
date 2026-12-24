/**
 * 「小日子」法定节假日纯函数。
 *
 * 数据来自 shared/data/holidays-cn.json（docs/07 第 3.1 节，国务院办公厅通知）。
 * 没有数据的年份返回 null / false，不报错；日期不合法同样返回 null / false。
 */

import holidaysJson from '../data/holidays-cn.json'
import { parseDateParts } from './dateTime.ts'

interface HolidayRange {
  name: string
  from: string
  to: string
}

interface YearHolidays {
  off: HolidayRange[]
  work: string[]
}

export interface HolidayInfo {
  /** 假期名：元旦、春节、清明、劳动节、端午、中秋、国庆 */
  name: string
  /** 这一天是这次假期的第几天，从 1 数 */
  day: number
  /** 这次假期一共几天 */
  total: number
}

const HOLIDAYS = holidaysJson as Record<string, YearHolidays | undefined>

function dayNumber(date: string): number | null {
  const parts = parseDateParts(date)
  if (!parts) return null
  return Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000
}

function yearData(date: string): YearHolidays | undefined {
  const parts = parseDateParts(date)
  if (!parts) return undefined
  return HOLIDAYS[String(parts.year)]
}

/** 某一天是不是放假，是的话返回假期名和第几天、共几天。 */
export function getHoliday(date: string): HolidayInfo | null {
  const data = yearData(date)
  if (!data) return null
  const day = dayNumber(date)
  if (day === null) return null
  for (const range of data.off) {
    if (date < range.from || date > range.to) continue
    const from = dayNumber(range.from)
    const to = dayNumber(range.to)
    if (from === null || to === null || from > to) continue
    return { name: range.name, day: day - from + 1, total: to - from + 1 }
  }
  return null
}

/** 某一天是不是调休上班。 */
export function isMakeupWorkday(date: string): boolean {
  const data = yearData(date)
  if (!data) return false
  return data.work.includes(date)
}
