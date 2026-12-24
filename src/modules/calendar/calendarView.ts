import type { PagerKind } from '../../design/assets/monthPager'
import type { StrikeKind } from '../../design/assets/strike'
import type { CalendarDateRange } from './calendarMath'
import type { CalendarItem } from './types'

export const CALENDAR_VIEW_OPTIONS = [
  { value: 'month', label: '月' },
  { value: 'week', label: '周' },
  { value: 'day', label: '日' },
  { value: 'list', label: '列表' },
  { value: 'class', label: '课表' },
] as const

export type CalendarView = (typeof CALENDAR_VIEW_OPTIONS)[number]['value']

export const NO_CALENDAR_ITEMS: readonly CalendarItem[] = []

export interface CalendarFocusRequest {
  date: string
  key: number
}

export interface MonthCalendarProps {
  items: readonly CalendarItem[]
  /** 真实数据按月份取展开好的安排；不传时按 items 过滤（展示页用）。 */
  monthItems?: (monthSerial: number) => readonly CalendarItem[]
  status: 'loading' | 'ready' | 'error'
  loadFailed?: boolean
  onRetry: () => void
  onRangesChange: (ranges: CalendarDateRange[]) => void
  onToggle: (item: CalendarItem) => void
  onEdit?: (item: CalendarItem) => void
  onDelete?: (item: CalendarItem) => void
  onAdd?: (date: string) => void
  /** 存好日程后把月历翻到这一天并选中它；key 每次变化触发一次。 */
  focusRequest?: CalendarFocusRequest | null
  online: boolean
  today: string
  monthTurn: PagerKind
  strike: StrikeKind
}
