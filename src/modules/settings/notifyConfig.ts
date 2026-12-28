import type { Notify } from '../../../shared/schemas/index.ts'
import type { NotifyTextKey } from '../../../shared/logic/notifyText.ts'
import { NOTIFY_TEXT_META } from '../../../shared/logic/notifyText.ts'

export type EditableKey =
  | 'summary'
  | 'habit'
  | 'deadline'
  | 'itemReminder'
  | 'course'
  | 'period'
  | 'wish'

export interface EditDef {
  key: EditableKey
  title: string
  textKey?: NotifyTextKey
  daysOptions?: readonly number[]
  hasTime: boolean
  quickTimes: boolean
}

export const EDIT_DEFS: Record<EditableKey, EditDef> = {
  summary: {
    key: 'summary',
    title: '每日汇总',
    textKey: 'summary',
    hasTime: true,
    quickTimes: true,
  },
  habit: {
    key: 'habit',
    title: '打卡',
    textKey: 'habit',
    hasTime: true,
    quickTimes: true,
  },
  deadline: {
    key: 'deadline',
    title: '截止日期',
    textKey: 'deadline',
    daysOptions: [1, 2, 3, 7],
    hasTime: true,
    quickTimes: false,
  },
  itemReminder: {
    key: 'itemReminder',
    title: '日程',
    textKey: 'itemReminder',
    hasTime: false,
    quickTimes: false,
  },
  course: {
    key: 'course',
    title: '课程',
    textKey: 'course',
    hasTime: false,
    quickTimes: false,
  },
  period: {
    key: 'period',
    title: '特殊日子',
    textKey: 'period',
    daysOptions: [1, 2, 3, 5, 7],
    hasTime: false,
    quickTimes: false,
  },
  wish: {
    key: 'wish',
    title: '节日祝福',
    hasTime: false,
    quickTimes: false,
  },
}

export const WISH_KIND_OPTIONS = [
  { value: 'traditional', label: '春节、中秋这些' },
  { value: 'modern', label: '元旦、圣诞这些' },
] as const

export function defaultNotifyTime(key: EditableKey): string {
  if (key === 'summary') return '07:30'
  if (key === 'habit') return '21:00'
  if (key === 'deadline') return '20:00'
  return '00:00'
}

export function defaultNotifyDays(key: EditableKey): number {
  if (key === 'deadline') return 1
  if (key === 'period') return 2
  return 1
}

export interface NotifyDraft {
  enabled: boolean
  time: string
  daysBefore: number
  text?: string
  kinds: ('traditional' | 'modern')[]
}

export function draftFromNotify(key: EditableKey, notify: Notify): NotifyDraft {
  switch (key) {
    case 'summary':
      return {
        enabled: notify.summary.enabled,
        time: notify.summary.time,
        daysBefore: defaultNotifyDays(key),
        text: notify.summary.text,
        kinds: [],
      }
    case 'habit':
      return {
        enabled: notify.habit.enabled,
        time: notify.habit.time,
        daysBefore: defaultNotifyDays(key),
        text: notify.habit.text,
        kinds: [],
      }
    case 'deadline':
      return {
        enabled: notify.deadline.enabled,
        time: notify.deadline.time,
        daysBefore: notify.deadline.daysBefore,
        text: notify.deadline.text,
        kinds: [],
      }
    case 'itemReminder':
      return {
        enabled: notify.itemReminder.enabled,
        time: defaultNotifyTime(key),
        daysBefore: defaultNotifyDays(key),
        text: notify.itemReminder.text,
        kinds: [],
      }
    case 'course':
      return {
        enabled: notify.course.enabled,
        time: defaultNotifyTime(key),
        daysBefore: defaultNotifyDays(key),
        text: notify.course.text,
        kinds: [],
      }
    case 'period':
      return {
        enabled: notify.period.enabled,
        time: defaultNotifyTime(key),
        daysBefore: notify.period.daysBefore,
        text: notify.period.text,
        kinds: [],
      }
    case 'wish':
      return {
        enabled: notify.wish.enabled,
        time: defaultNotifyTime(key),
        daysBefore: defaultNotifyDays(key),
        kinds: [...notify.wish.kinds],
      }
  }
}

export function textKeyOf(def: EditDef): NotifyTextKey | null {
  return def.textKey ?? null
}

export function defaultTextOf(def: EditDef): string {
  const key = textKeyOf(def)
  return key ? NOTIFY_TEXT_META[key].defaultText : ''
}
