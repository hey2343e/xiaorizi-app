/**
 * 日历页在同一次打开应用期间的临时记忆：从日历去外观改设置，再回来时
 * 还停在原来的列表位置，展开的「以前没做完的」不收起。只存在内存里，
 * 刷新就没了；按账号区分，换人不会带过去。
 */
import { restoreDayDate } from './calendarMath'
import { weekSelectionFor } from './timeline'
import type { CalendarView } from './calendarView'

export interface CalendarSessionState {
  view: CalendarView
  agendaDays: number
  agendaDate: string | null
  lateExpanded: boolean
  /** 日视图正在看的那天，回来时回到原来那天 */
  dayDate?: string | null
  /** 周视图正在看的那一周，回来时回到原来那一周 */
  weekDate?: string | null
  /** 月视图正在看的那一个月（从花期回来也还停在这个月） */
  monthSerial?: number | null
  /** 月视图当时选中的那一天 */
  selectedDate?: string | null
}

let current: { key: string; state: CalendarSessionState } | null = null

export function loadCalendarSession(
  key: string,
): CalendarSessionState | null {
  return current?.key === key ? current.state : null
}

export function saveCalendarSession(
  key: string,
  state: CalendarSessionState,
): void {
  current = { key, state }
}

/** 日视图回来时停在哪天：记住的日子有效就用它，否则用今天。 */
export function sessionDayDate(
  state: CalendarSessionState | null,
  today: string,
): string {
  if (!state || state.view !== 'day') return today
  return restoreDayDate(state.dayDate, today)
}


/** 周视图回来时停在哪一周：原来那一周还在就回去，跨了零点、周日也不出错。 */
export function sessionWeekDate(
  state: CalendarSessionState | null,
  today: string,
): string {
  if (!state || state.view !== 'week') return today
  const restored = restoreDayDate(state.weekDate, today)
  return weekSelectionFor(restored, today)
}
