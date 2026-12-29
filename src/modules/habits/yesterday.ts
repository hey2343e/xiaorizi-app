// 学习页「补打昨天的」要列谁：只看进行中的习惯，补过今天的昨天打卡要留着能取消。
import { addDays, localToday } from '../../../shared/logic/dateTime.ts'
import type { HabitDto } from '../../../shared/schemas/habit.ts'

export interface YesterdayItem {
  habit: HabitDto
  /** 昨天已经打了（包括今天补打的） */
  done: boolean
  /** 昨天那条打卡是今天才打的（按手机当地的今天算） */
  madeToday: boolean
}

export interface YesterdaySection {
  yday: string
  items: YesterdayItem[]
  /** 只数昨天还没打的 */
  left: number
}

/** 某条打卡的创建时刻是不是手机当地的某一天。时间解析不了就当不是。 */
export function isCreatedOnLocalDay(
  createdAt: string,
  day: string,
  timeZone: string,
): boolean {
  const instant = Date.parse(createdAt)
  if (!Number.isFinite(instant)) return false
  try {
    return localToday(instant, timeZone) === day
  } catch {
    return false
  }
}

/**
 * 昨天这一块：
 * - 昨天没打的都列出来（包括昨天才建、一次都没打过的习惯）；
 * - 昨天打了、但是今天才补的也留着，勾着、能取消；
 * - 昨天当天打的、暂停的不列；
 * - 过了零点按新的今天重新算；创建时刻按手机时区判断。
 */
export function yesterdaySection(
  habits: readonly HabitDto[],
  today: string,
  timeZone: string,
): YesterdaySection {
  const yday = addDays(today, -1)
  const items: YesterdayItem[] = []
  for (const habit of habits) {
    if (habit.status !== 'active') continue
    const done = habit.dates.includes(yday)
    const madeToday = done
      ? habit.recent.some(
          (entry) =>
            entry.date === yday &&
            isCreatedOnLocalDay(entry.createdAt, today, timeZone),
        )
      : false
    if (!done || madeToday) items.push({ habit, done, madeToday })
  }
  return {
    yday,
    items,
    left: items.filter((item) => !item.done).length,
  }
}
