/**
 * 截止「每天提醒，直到截止」在弹窗里用到的纯函数和文字。
 * 怎么算直接用 shared/logic/dailyReminder.ts，这里只负责写成规范里的小字。
 */
import {
  DAILY_REMINDER_START_DAYS,
  DAILY_REMINDER_START_NOW,
  decodeDailyReminder,
  encodeDailyReminder,
  isValidDailyReminderValue,
  renderDailyReminderText,
  type DailyReminderSchedule,
  type DailyReminderStartDays,
} from '../../../shared/logic/dailyReminder.ts'
import { parseDateParts, addDays } from '../../../shared/logic/dateTime.ts'
import { NOTIFY_TEXT_PREFIX } from '../../../shared/logic/notifyText.ts'
import { DEFAULT_NOTIFY, type Notify } from '../../../shared/schemas/index.ts'
import type { EventFormState } from './eventForm.ts'

export const DAILY_REMINDER_DEFAULT_TIME = '20:00'
export const DAILY_REMINDER_DEFAULT_VALUE = encodeDailyReminder(
  DAILY_REMINDER_START_NOW,
  DAILY_REMINDER_DEFAULT_TIME,
)

export type DailyStartValue = 'now' | '3' | '7' | '30'

export interface DailyStartOption {
  value: DailyStartValue
  label: string
  days: DailyReminderStartDays
}

export const DAILY_START_OPTIONS: readonly DailyStartOption[] = [
  { value: 'now', label: '现在就开始', days: DAILY_REMINDER_START_NOW },
  { value: '3', label: '提前 3 天', days: 3 },
  { value: '7', label: '提前 7 天', days: 7 },
  { value: '30', label: '提前 30 天', days: 30 },
]

export function dailyStartValue(days: DailyReminderStartDays): DailyStartValue {
  if (days === DAILY_REMINDER_START_NOW) return 'now'
  return String(days) as DailyStartValue
}

export function dailyStartDays(value: DailyStartValue): DailyReminderStartDays {
  return value === 'now' ? DAILY_REMINDER_START_NOW : (Number(value) as DailyReminderStartDays)
}

export interface DailySettings {
  start: DailyStartValue
  time: string
}

/** 关着、或者存的值不对时，弹窗里显示的默认设置：现在就开始、20:00。 */
export function dailySettingsFromValue(
  value: number | null | undefined,
): DailySettings {
  const decoded = decodeDailyReminder(value)
  if (!decoded) {
    return { start: 'now', time: DAILY_REMINDER_DEFAULT_TIME }
  }
  return {
    start: dailyStartValue(decoded.startDays),
    time: decoded.time,
  }
}

export function encodeDailySettings(settings: DailySettings): number {
  return encodeDailyReminder(dailyStartDays(settings.start), settings.time)
}

function shortDate(date: string): string {
  const parts = parseDateParts(date)
  return parts ? `${parts.month}月${parts.day}日` : date
}

/** 今天、明天，或者几月几日。 */
export function dailyDayLabel(date: string, today: string): string {
  if (date === today) return '今天'
  if (date === addDays(today, 1)) return '明天'
  return shortDate(date)
}

function notifyDeadline(notify: Notify | null) {
  return notify?.deadline ?? DEFAULT_NOTIFY.deadline
}

/** 关着时开关下面那行小字。 */
export function dailyOffSubtitle(notify: Notify | null): string {
  const deadline = notifyDeadline(notify)
  if (!deadline.enabled) return '关着时不会提醒'
  return `关着时，提前 ${deadline.daysBefore} 天 ${deadline.time} 提醒一次`
}

/** 开着时第二行（以及「每天提醒」弹窗里）那行小字。 */
export function dailyOnSubtitle(params: {
  form: EventFormState
  notify: Notify | null
  schedule: DailyReminderSchedule
}): string {
  const { form, notify, schedule } = params
  if (notify && notify.master === false) {
    return '「全部提醒」关着，现在不会发'
  }
  if (form.repeat.type !== 'none') {
    return '每次截止前都这样提醒，勾了这次就停，等下一次'
  }
  if (schedule.count === 0 || schedule.firstDate === null) {
    return '到截止前没有能提醒的时间了，换个早点的钟点'
  }
  const lastDate = schedule.dates[schedule.dates.length - 1] ?? schedule.firstDate
  if (schedule.count === 1 || schedule.firstDate === lastDate) {
    return `只有${dailyDayLabel(schedule.firstDate, schedule.todayDate)}这一条，勾了完成就停`
  }
  return `从${dailyDayLabel(schedule.firstDate, schedule.todayDate)}到 ${shortDate(lastDate)}，共 ${schedule.count} 条，勾了完成就停`
}

/** 「每天提醒」弹窗里的小字：外面那行，再接上截止当天不发的话。 */
export function dailySheetSubtitle(params: {
  form: EventFormState
  notify: Notify | null
  schedule: DailyReminderSchedule
}): string {
  const { form, notify, schedule } = params
  const base = dailyOnSubtitle({ form, notify, schedule })
  const time = schedule.decoded?.time
  const late =
    time !== undefined &&
    time >= form.deadlineTime &&
    schedule.count > 0 &&
    form.repeat.type === 'none'
  if (!late) return base
  return `${base}。${shortDate(form.date)} ${form.deadlineTime} 就截止了，那天不发`
}

/** 「微信里会看到」：第一条真的会发的文字，用用户自己写过的「截止日期」文字。 */
export function dailyWechatPreview(params: {
  form: EventFormState
  notify: Notify | null
  schedule: DailyReminderSchedule
}): string | null {
  const { form, notify, schedule } = params
  if (schedule.count === 0 || schedule.firstDate === null) return null
  const text = renderDailyReminderText({
    title: form.title.trim() || '这件事',
    note: form.note,
    sendDate: schedule.firstDate,
    deadlineDate: form.date,
    deadlineTime: form.deadlineTime,
    customText: notify?.deadline.text,
  })
  return `${NOTIFY_TEXT_PREFIX}${text}`
}

/** 开了每天提醒但还没有选过时，用默认设置。 */
export function dailyValueOrLast(value: number | null | undefined): number {
  return isValidDailyReminderValue(value)
    ? (value as number)
    : DAILY_REMINDER_DEFAULT_VALUE
}

/** 重复截止弹窗里，不重复和自定义以外的那行小字。 */
export function deadlineRepeatSubtitle(date: string, repeatText: string): string {
  return `${shortDate(date)}截止一次，之后${repeatText}都有一个新的截止`
}

/** 重复截止里「改成每天提醒」那张卡片的一句话。 */
export function deadlineToDailyPrompt(date: string): string {
  return `只是想在 ${shortDate(date)} 之前，每天提醒你一次？`
}

/** 选了每天，或者自定义里按天的，才显示「改成每天提醒」。 */
export function canConvertDeadlineToDaily(
  repeatType: string,
  customUnit: string | null | undefined,
): boolean {
  return repeatType === 'daily' || (repeatType === 'custom' && customUnit === 'day')
}

export { DAILY_REMINDER_START_DAYS }
