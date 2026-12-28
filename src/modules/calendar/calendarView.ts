import type { PagerKind } from '../../design/assets/monthPager'
import type { StrikeKind } from '../../design/assets/strike'
import type {
  DayTurn,
  HolidayInk,
  HolidayPen,
  ListStyle,
} from '../../../shared/schemas/effects'
import { addDays, weekdayIndexMonday } from '../../../shared/logic/dateTime'
import { dateMonthSerial, monthRangeGroups } from './calendarMath'
import type { CalendarDateRange } from './calendarMath'
import type { RangeLoadState } from './calendarStoreTypes'
import type { CategoryDto } from './calendarApi'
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

/** 「以前没做完的」往前找多少天（含第 30 天）。 */
export const AGENDA_LATE_DAYS = 30
/** 列表最多列多少天（一年）。 */
export const AGENDA_MAX_DAYS = 365

/** 保存后的日子在列表里看不看得到（今天以前或一年以后都看不到）。 */
export function isAgendaListDate(date: string, today: string): boolean {
  return date >= today && date <= addDays(today, AGENDA_MAX_DAYS)
}

/** 只取今天前 30 天到今天附近需要的月份段；今天页传 days = 0 就是只要这一段。 */
export function agendaRangeForDays(
  today: string,
  days: number,
): CalendarDateRange[] {
  const first = dateMonthSerial(addDays(today, -AGENDA_LATE_DAYS))
  const last = dateMonthSerial(addDays(today, days))
  const months: number[] = []
  for (let serial = first; serial <= last; serial += 1) months.push(serial)
  return monthRangeGroups(months)
}


/** 日视图前后各取多少天所在的月份。 */
export const DAY_RANGE_DAYS = 7

/** 日视图要取的范围：正在看的那天、前后各一周所在的月份，按整月分组。 */
export function dayRangeForDate(date: string): CalendarDateRange[] {
  const first = dateMonthSerial(addDays(date, -DAY_RANGE_DAYS))
  const last = dateMonthSerial(addDays(date, DAY_RANGE_DAYS))
  const months: number[] = []
  for (let serial = first; serial <= last; serial += 1) months.push(serial)
  return monthRangeGroups(months)
}

/** 周视图前后各取多少天所在的月份（一周七天）。 */
export const WEEK_RANGE_DAYS = 7

/** 周视图要取的范围：正在看的那一周、前后各一周所在的月份，按整月分组。 */
export function weekRangeForDate(date: string): CalendarDateRange[] {
  const monday = addDays(date, -weekdayIndexMonday(date))
  const first = dateMonthSerial(addDays(monday, -WEEK_RANGE_DAYS))
  const last = dateMonthSerial(
    addDays(monday, 6 + WEEK_RANGE_DAYS),
  )
  const months: number[] = []
  for (let serial = first; serial <= last; serial += 1) months.push(serial)
  return monthRangeGroups(months)
}

export interface CalendarFocusRequest {
  date: string
  key: number
  /** 需要先换到哪个视图（「去看看」从列表去月历选中那一天） */
  view?: CalendarView
}

/** 从今天页「去看看」带过来的跳转要求。 */
export interface CalendarNavigationState {
  calendarFocus?: {
    date: string
    view: CalendarView
  }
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
  /** 长按拖动把这一条只改日期挪到 to；返回 false 表示现在不能挪。 */
  onMove?: (item: CalendarItem, to: string) => boolean
  onEdit?: (item: CalendarItem) => void
  onDelete?: (item: CalendarItem) => void
  onAdd?: (date: string, startTime?: string) => void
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
  /** 现有的分类，用来在日视图色块里写分类名 */
  categories?: readonly CategoryDto[]
  /** 外观 → 列表样子 */
  listStyle?: ListStyle
  /** 外观 → 日视图换天；不传按按钮 */
  dayTurn?: DayTurn
  /** 放假标记：画法（默认宽笔）和颜色（默认绿） */
  holidayPen?: HolidayPen
  holidayInk?: HolidayInk
  /** 同一个账号在应用里离开再回来时，用来记住列表停在哪一天 */
  sessionKey?: string
}
