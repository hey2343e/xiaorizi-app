// 习惯名字的校验和计数：规则和提示都来自 shared/schemas/habit.ts。
import {
  HABIT_NAME_MAX_LENGTH,
  countHabitNameChars,
  duplicateHabitMessage,
  habitNameSchema,
  normalizeHabitName,
} from '../../../shared/schemas/habit.ts'
import type { HabitDto } from '../../../shared/schemas/habit.ts'
import { computeStreak } from '../../../shared/logic/streak.ts'

type HabitLike = Pick<HabitDto, 'id' | 'name'>

/** 超长提示也直接取共享 schema 的原话，不另写一份。 */
export const HABIT_NAME_TOO_LONG_MESSAGE = (() => {
  const result = habitNameSchema.safeParse(
    'x'.repeat(HABIT_NAME_MAX_LENGTH + 1),
  )
  return result.success ? '' : (result.error.issues[0]?.message ?? '')
})()

/** 名字的错误提示；空、换行、超长用共享 schema 的原话，重名也要用共享的文案。 */
export function habitNameError(
  raw: string,
  habits: readonly HabitLike[],
  editingId?: string | null,
): string | undefined {
  const parsed = habitNameSchema.safeParse(raw)
  if (!parsed.success) {
    return parsed.error.issues[0]?.message ?? '名字不对'
  }
  const name = parsed.data
  const duplicate = habits.find(
    (habit) =>
      habit.id !== editingId &&
      normalizeHabitName(habit.name) === name,
  )
  return duplicate ? duplicateHabitMessage(name) : undefined
}

export interface HabitNameInputResult {
  value: string
  overLimit: boolean
}

/**
 * 按 Unicode 码点截断输入（一个表情算一个字，不能直接用 maxLength）。
 * 21 个字打不进去，并告诉界面超过了上限。
 */
export function clampHabitNameInput(raw: string): HabitNameInputResult {
  if (countHabitNameChars(normalizeHabitName(raw)) <= HABIT_NAME_MAX_LENGTH) {
    return { value: raw, overLimit: false }
  }
  // 先去掉前面的空格再截，免得粘进来的前导空格占掉字数名额。
  const withoutLeading = raw.trimStart()
  return {
    value: Array.from(withoutLeading).slice(0, HABIT_NAME_MAX_LENGTH).join(''),
    overLimit: true,
  }
}

export function isHabitDirty(input: {
  habit: Pick<HabitDto, 'name' | 'status'> | null
  name: string
  paused: boolean
}): boolean {
  const name = normalizeHabitName(input.name)
  if (!input.habit) return name.length > 0
  return (
    name !== normalizeHabitName(input.habit.name) ||
    input.paused !== (input.habit.status === 'paused')
  )
}

/** 连续天数在手机上用共享纯函数算，打卡先显示时立刻跟着变。 */
export function habitStreak(
  habit: Pick<HabitDto, 'dates'>,
  today: string,
): { current: number; longest: number } {
  return computeStreak({ dates: habit.dates, restDays: [], today })
}
