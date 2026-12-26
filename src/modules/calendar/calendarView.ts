import type { PagerKind } from '../../design/assets/monthPager'
import type { StrikeKind } from '../../design/assets/strike'
import type { CalendarDateRange } from './calendarMath'
import type { RangeLoadState } from './calendarStoreTypes'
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
  /** 需要先换到哪个视图（「去看看」从列表去月历选中那一天） */
  view?: CalendarView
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
  /** 仓库快照的版本号；状态没变但数据悄悄更新时用来触发重算和收起加载态 */
  dataVersion?: number
  /** 现在要的这些段的取数情况；不传时（演示页）按已取好处理 */
  rangeLoad?: RangeLoadState
  /** 视图变了（月/周/日/列表/课表），外面需要知道当前是不是列表 */
  onViewChange?: (view: CalendarView) => void
  online: boolean
  today: string
  monthTurn: PagerKind
  strike: StrikeKind
}
