/**
 * 日历页在同一次打开应用期间的临时记忆：从日历去外观改设置，再回来时
 * 还停在原来的列表位置，展开的「以前没做完的」不收起。只存在内存里，
 * 刷新就没了；按账号区分，换人不会带过去。
 */
import type { CalendarView } from './calendarView'

export interface CalendarSessionState {
  view: CalendarView
  agendaDays: number
  agendaDate: string | null
  lateExpanded: boolean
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
