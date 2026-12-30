// 补打卡的纯逻辑：学习页「补打以前的」列哪些天、哪些能点、还差几天送卡。
// 能不能补的规矩和后台（shared/logic/streak.ts 的 canCheckIn，worker/services/habits.ts 调用）一致。
import { addDays, formatDateLabel } from '../../../shared/logic/dateTime.ts'
import { canCheckIn, computeStreak } from '../../../shared/logic/streak.ts'
import {
  MAKEUP_TASK_OPEN,
  MAKEUP_TASK_MAX_LENGTH,
  countMakeupTaskChars,
  makeupSchema,
  normalizeMakeupTask,
} from '../../../shared/schemas/makeup.ts'
import type {
  MakeupCards,
  MakeupSettings,
} from '../../../shared/schemas/makeup.ts'
import type { HabitDto } from '../../../shared/schemas/habit.ts'
import { isCreatedOnLocalDay } from './yesterday.ts'

export interface MakeupDayItem {
  habit: HabitDto
  date: string
  done: boolean
  /** 这一条是今天才补打的（按手机当地的今天），勾着、能取消 */
  madeToday: boolean
  canToggle: boolean
}

export interface MakeupDayGroup {
  date: string
  label: string
  items: MakeupDayItem[]
}

export interface MakeupSection {
  days: MakeupDayGroup[]
  /** 只数还没打的 */
  left: number
  reach: number
}

export interface MakeupAwardHint {
  habit: HabitDto
  daysLeft: number
}

/** 第一次打卡是哪天；一次都没打过是 null。 */
export function firstCheckinDate(
  habit: Pick<HabitDto, 'dates'>,
): string | null {
  let first: string | null = null
  for (const date of habit.dates) {
    if (first === null || date < first) first = date
  }
  return first
}

/** 补打卡时这一天的打卡规则和后台一致：今天不用卡，昨天永远能补，更早看范围与第一次打卡。 */
export function makeupDateAllowed(
  date: string,
  today: string,
  habit: Pick<HabitDto, 'dates'>,
  makeup: MakeupSettings,
): { ok: boolean; message?: string } {
  if (date === today) return { ok: true }
  if (!makeup.on) return canCheckIn(date, today)
  return canCheckIn(date, today, {
    makeupReach: makeup.reach,
    firstCheckinDate: firstCheckinDate(habit),
  })
}

/** 这一行现在能不能点（手机先按后台同样的规矩算；真正行不行还以后台回答为准）。 */
export function canToggleMakeupDay(input: {
  habit: HabitDto
  date: string
  today: string
  makeup: MakeupSettings
  cards: MakeupCards | null
  online: boolean
  done: boolean
}): boolean {
  const { habit, date, today, makeup, cards, online, done } = input
  if (!online || habit.status !== 'active') return false
  const yesterday = addDays(today, -1)
  if (done) {
    if (date === today || date === yesterday) return true
    return makeup.on
  }
  if (date === today) return true
  if (!makeup.on) return date === yesterday
  if (!makeupDateAllowed(date, today, habit, makeup).ok) return false
  return (cards?.left ?? 0) > 0
}

/**
 * 「补打以前的」要列哪些天、哪些习惯：
 * - 只看进行中的习惯，暂停的不列；
 * - 在能补的最近 reach 天里（昨天往前数 reach 天），昨天一定列；
 * - 更早的第一次打卡以前不列；一次都没打过的只列昨天；
 * - 已经打过的只保留今天才补的（勾着、能取消）。
 */
export function makeupSection(input: {
  habits: readonly HabitDto[]
  cards: MakeupCards | null
  makeup: MakeupSettings
  today: string
  timeZone: string
  online?: boolean
}): MakeupSection {
  const { habits, cards, makeup, today, timeZone } = input
  const online = input.online ?? true
  const yesterday = addDays(today, -1)
  const reach = makeup.reach
  const days: MakeupDayGroup[] = []
  for (let offset = 1; offset <= reach; offset += 1) {
    const date = addDays(today, -offset)
    const items: MakeupDayItem[] = []
    for (const habit of habits) {
      if (habit.status !== 'active') continue
      const done = habit.dates.includes(date)
      const madeToday =
        done &&
        habit.recent.some(
          (entry) =>
            entry.date === date &&
            isCreatedOnLocalDay(entry.createdAt, today, timeZone),
        )
      if (done) {
        if (!madeToday) continue
      } else {
        if (!makeupDateAllowed(date, today, habit, makeup).ok) continue
      }
      items.push({
        habit,
        date,
        done,
        madeToday,
        canToggle: canToggleMakeupDay({
          habit,
          date,
          today,
          makeup,
          cards,
          online,
          done,
        }),
      })
    }
    if (items.length > 0) {
      days.push({
        date,
        label: date === yesterday ? '昨天' : formatDateLabel(date, today),
        items,
      })
    }
  }
  const left = days.reduce(
    (count, day) =>
      count + day.items.filter((item) => !item.done).length,
    0,
  )
  return { days, left, reach }
}

/** 下一个快打满的习惯：还差几天送卡。 */
export function nextMakeupAward(
  habits: readonly HabitDto[],
  every: number,
  today: string,
): MakeupAwardHint | null {
  if (!every || every <= 0) return null
  let best: MakeupAwardHint | null = null
  for (const habit of habits) {
    if (habit.status !== 'active') continue
    const current = computeStreak({
      dates: habit.dates,
      restDays: [],
      today,
    }).current
    if (current <= 0) continue
    const daysLeft = every - (current % every)
    if (best === null || daysLeft < best.daysLeft) {
      best = { habit, daysLeft }
    }
  }
  return best
}

/** 「做完了」现在能不能领：开关开着、补打卡开着、写了那件事、今天还没领过。 */
export function canClaimTask(
  makeup: MakeupSettings,
  cards: MakeupCards | null,
  today: string,
  taskOpen: boolean = MAKEUP_TASK_OPEN,
): boolean {
  if (!taskOpen) return false
  if (!makeup.on) return false
  if (normalizeMakeupTask(makeup.task) === '') return false
  return cards?.lastClaimDate !== today
}

/** 超过 10 个字的提示直接用共享 schema 的原话。 */
export const MAKEUP_TASK_TOO_LONG_MESSAGE = (() => {
  const result = makeupSchema.safeParse({
    on: true,
    task: 'x'.repeat(MAKEUP_TASK_MAX_LENGTH + 1),
    minutes: 30,
    every: 7,
    reach: 7,
  })
  return result.success ? '' : (result.error.issues[0]?.message ?? '')
})()

export interface MakeupTaskInputResult {
  value: string
  overLimit: boolean
}

/** 按 Unicode 码点截断输入（一个表情算一个字），输入法组字期间由调用方先不截。 */
export function clampMakeupTaskInput(raw: string): MakeupTaskInputResult {
  if (countMakeupTaskChars(raw) <= MAKEUP_TASK_MAX_LENGTH) {
    return { value: raw, overLimit: false }
  }
  const withoutLeading = raw.trimStart()
  return {
    value: Array.from(withoutLeading).slice(0, MAKEUP_TASK_MAX_LENGTH).join(''),
    overLimit: true,
  }
}

/** 设置在弹窗里改了但还没保存。 */
export function isMakeupDirty(
  initial: MakeupSettings,
  draft: MakeupSettings,
): boolean {
  return (
    initial.on !== draft.on ||
    normalizeMakeupTask(initial.task) !== normalizeMakeupTask(draft.task) ||
    initial.minutes !== draft.minutes ||
    initial.every !== draft.every ||
    initial.reach !== draft.reach
  )
}

/** 两样都没有（开着又不送、也没写那件事）不能存；关着自己挣时不适用。 */
export function makeupHasNothing(
  draft: MakeupSettings,
  taskOpen: boolean = MAKEUP_TASK_OPEN,
): boolean {
  if (!taskOpen) return false
  return normalizeMakeupTask(draft.task) === '' && draft.every === 0
}
