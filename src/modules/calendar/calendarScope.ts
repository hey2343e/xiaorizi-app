import { parseDateParts } from '../../../shared/logic/dateTime.ts'
import type { DeleteScope } from './calendarApi.ts'

export type ScopeMode = 'edit' | 'delete'

export interface ScopeHintOptions {
  mode: ScopeMode
  scope: DeleteScope
  date: string
  /** 改日程：只改了日期（多选星期时日期只挪一次）。 */
  dateOnly?: boolean
  /** 改日程：规则选了多个星期几（含每个工作日）。 */
  multiWeekday?: boolean
}

function monthDay(date: string): string {
  const parts = parseDateParts(date)
  return parts ? `${parts.month}月${parts.day}日` : date
}

/** 02 第 9.4 节「改哪几次 / 删哪几次」下面那一行小字。 */
export function scopeHintText(options: ScopeHintOptions): string {
  const { mode, scope, date } = options
  const day = monthDay(date)
  const verb = mode === 'delete' ? '删掉' : '改'
  let text: string
  if (scope === 'one') {
    text =
      mode === 'delete'
        ? `只删掉 ${day} 这一次，其他的不动`
        : `只改 ${day} 这一次，其他的不动`
  } else if (scope === 'after') {
    text = `从 ${day} 起都${verb}，之前的不动`
  } else {
    text = `每一次都${verb}，以前的也算`
  }
  if (mode !== 'edit' || !options.multiWeekday) return text
  if (options.dateOnly) {
    if (scope === 'one') return text
    return `日期只挪 ${day} 这一次，其他的不动`
  }
  if (scope === 'one') return text
  return `${text}。日期只挪这一次`
}
