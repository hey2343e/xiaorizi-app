/**
 * 年视图用的纯函数：显示哪些年份、某年某月哪几天放假。
 * 年份范围与 calendarMath.ts 一致：不早于 1900，不晚于 2100。
 */

import {
  daysInMonth,
  formatDate,
  parseDateParts,
} from '../../../shared/logic/dateTime'
import { getHoliday } from '../../../shared/logic/holidays'
import { MAX_MONTH_SERIAL, MIN_MONTH_SERIAL } from './calendarMath'

export const MIN_CALENDAR_YEAR = Math.floor(MIN_MONTH_SERIAL / 12)
export const MAX_CALENDAR_YEAR = Math.floor(MAX_MONTH_SERIAL / 12)

export interface YearRange {
  from: number
  to: number
}

/**
 * 今天前后各 10 年；正在看的年份更远时加长到那一年。
 * 两端都限制在 1900 到 2100 年之间。
 */
export function yearRange(today: string, viewingYear: number): YearRange {
  const parsed = parseDateParts(today)
  const rawTodayYear = parsed?.year ?? MIN_CALENDAR_YEAR
  const todayYear = Math.max(
    MIN_CALENDAR_YEAR,
    Math.min(MAX_CALENDAR_YEAR, rawTodayYear),
  )
  const viewing = Number.isFinite(viewingYear)
    ? Math.trunc(viewingYear)
    : todayYear
  return {
    from: Math.max(
      MIN_CALENDAR_YEAR,
      Math.min(todayYear - 10, viewing),
    ),
    to: Math.min(MAX_CALENDAR_YEAR, Math.max(todayYear + 10, viewing)),
  }
}

/** 某年某月里放假的日子（几号），没有公布放假数据的年份返回空数组。 */
export function holidayDaysInMonth(year: number, month: number): number[] {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    return []
  }
  const total = daysInMonth(year, month)
  const days: number[] = []
  for (let day = 1; day <= total; day += 1) {
    if (getHoliday(formatDate(year, month, day))) days.push(day)
  }
  return days
}
