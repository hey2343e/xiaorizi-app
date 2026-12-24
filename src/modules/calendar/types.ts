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
  allDay: boolean
  /** HH:mm；全天是 null */
  startTime: string | null
  /** HH:mm；全天和截止是 null。比 startTime 早表示第二天 */
  endTime: string | null
  completed: boolean
  recurring: boolean
}
