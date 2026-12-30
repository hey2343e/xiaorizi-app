export type CategoryColor = 'blue' | 'sky' | 'teal' | 'green' | 'lime' | 'amber'
  | 'orange' | 'red' | 'pink' | 'purple' | 'indigo' | 'gray'

/** 某一天的一条安排。重复的日程每一次是一条。 */
export interface CalendarItem {
  eventId: string
  /** 重复日程这一次原来的日期；不重复的和 date 一样 */
  originalDate: string
  date: string
  kind: 'event' | 'deadline'
  title: string
  color: CategoryColor
  /** 备注；没有是空字符串 */
  note?: string
  /** 分类编号；没选或分类已删是 null */
  categoryId?: string | null
  allDay: boolean
  /** HH:mm；全天是 null */
  startTime: string | null
  /** HH:mm；全天和截止是 null。比 startTime 早表示第二天 */
  endTime: string | null
  completed: boolean
  recurring: boolean
  /** 这一条的提醒分钟数；今天页的「每天提醒」截止用得到。 */
  remindMinutes?: number | null
}

/** 正在拖的那一条：原来在哪天、松开准备放哪天。 */
export interface DragGhost {
  eventId: string
  occurrenceDate: string
  from: string
  shown: boolean
  item: CalendarItem
}

/** 正在拖的那一条在原来那天的标记。 */
export interface LiftedMark {
  eventId: string
  occurrenceDate: string
  from: string
}

/** 刚放下的那一条的标记。 */
export interface PlacedMark {
  eventId: string
  originalDate: string
  date: string
}
