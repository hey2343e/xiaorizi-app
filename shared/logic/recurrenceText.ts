/**
 * 重复选项的文字（纯函数）。预设规则沿用 recurrence.ts 的写法，
 * 自定义规则把间隔、星期几、几号、结束条件都写全（02 第 9.4 节）。
 */
import {
  formatDateLabel,
  parseDateParts,
  weekdayIndexMonday,
} from './dateTime.ts'
import type { RecurrenceOption } from './recurrence.ts'
import { WEEKDAYS } from './recurrence.ts'

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const
const UNIT_TEXT = {
  day: '天',
  week: '周',
  month: '个月',
  year: '年',
} as const

function weekdayText(code: string): string {
  const index = (WEEKDAYS as readonly string[]).indexOf(code)
  return index >= 0 ? `周${WEEKDAY_LABELS[index]}` : code
}

function monthdayOf(
  option: RecurrenceOption,
  date: string,
): number | undefined {
  if (
    option.type === 'monthly' ||
    option.type === 'yearly' ||
    (option.type === 'custom' &&
      (option.unit === 'month' || option.unit === 'year'))
  ) {
    return option.monthday ?? parseDateParts(date)?.day
  }
  return undefined
}

export interface RecurrenceTextOptions {
  long?: boolean
  /** 用来判断是否要写年份；不传时用 date。 */
  today?: string
}

/** 重复选项的文字。自定义规则传入 long 时补上结束日期或次数。 */
export function recurrenceText(
  date: string,
  option: RecurrenceOption,
  options: RecurrenceTextOptions = {},
): string {
  const parts = parseDateParts(date)
  if (!parts) return ''
  if (option.type === 'none') return '不重复'
  if (option.type === 'daily') return '每天'
  if (option.type === 'workday') return '每个工作日（周一到周五）'
  if (option.type === 'weekly') {
    const label = WEEKDAY_LABELS[weekdayIndexMonday(date)]
    return `每周（${label ? `周${label}` : ''}）`
  }
  if (option.type === 'monthly') {
    const day = monthdayOf(option, date) ?? parts.day
    return `每月（${day}日）`
  }
  if (option.type === 'yearly') {
    const day = monthdayOf(option, date) ?? parts.day
    return `每年（${parts.month}月${day}日）`
  }

  const unit = option.unit
  let suffix = ''
  if (unit === 'week') {
    const weekdays = [...(option.weekdays ?? [])].sort(
      (a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b),
    )
    const days =
      weekdays.length === 7
        ? '每一天'
        : weekdays.map(weekdayText).join('、')
    suffix = `（${days}）`
  } else if (unit === 'month') {
    suffix = `（${monthdayOf(option, date) ?? parts.day}日）`
  } else if (unit === 'year') {
    suffix = `（${parts.month}月${monthdayOf(option, date) ?? parts.day}日）`
  }
  const head =
    option.n === 1
      ? unit === 'month'
        ? '每月'
        : `每${UNIT_TEXT[unit]}`
      : `每 ${option.n} ${UNIT_TEXT[unit]}`
  if (!options.long) return head + suffix
  const end = option.end
  if (end.type === 'until') {
    return `${head}${suffix}，到 ${formatDateLabel(end.date, options.today ?? date)}`
  }
  if (end.type === 'count') {
    return `${head}${suffix}，一共 ${end.count} 次`
  }
  return head + suffix
}
