import { z } from 'zod'

/** 习惯上限和名字长度集中放在这里，以后放宽只改这两个数。 */
export const HABIT_MAX_COUNT = 10
export const HABIT_NAME_MAX_LENGTH = 20

export const HABIT_STATUSES = ['active', 'paused'] as const
export type HabitStatus = (typeof HABIT_STATUSES)[number]

export const habitStatusSchema = z.enum(HABIT_STATUSES, {
  message: '状态只能在进行中和暂停中选',
})

export function normalizeHabitName(raw: string): string {
  return raw.trim()
}

/** 按 Unicode 码点数字数：一个表情（如 😀）算一个字。 */
export function countHabitNameChars(value: string): number {
  return Array.from(value).length
}

/** 习惯名：去首尾空白后 1 到 20 个字，不能换行。 */
export const habitNameSchema = z
  .string({ message: '写个名字吧' })
  .superRefine((value, ctx) => {
    if (/[\r\n]/.test(value)) {
      ctx.addIssue({ code: 'custom', message: '名字不能换行' })
      return
    }
    const trimmed = normalizeHabitName(value)
    if (trimmed.length === 0) {
      ctx.addIssue({ code: 'custom', message: '写个名字吧' })
      return
    }
    if (countHabitNameChars(trimmed) > HABIT_NAME_MAX_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        message: `名字最多 ${HABIT_NAME_MAX_LENGTH} 个字`,
      })
    }
  })
  .transform(normalizeHabitName)

const HABIT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const habitIdSchema = z
  .string({ message: '编号格式不对' })
  .regex(HABIT_ID_PATTERN, { message: '编号格式不对' })

export function duplicateHabitMessage(name: string): string {
  return `已经有「${name}」了，换一个`
}

export function habitLimitMessage(): string {
  return `习惯最多 ${HABIT_MAX_COUNT} 个`
}

export interface HabitRecentCheckin {
  date: string
  createdAt: string
}

/** 习惯接口返回的一个习惯；dates 是全部打卡日期，recent 是最近 32 天打过的，都从早到晚。 */
export interface HabitDto {
  id: string
  name: string
  status: HabitStatus
  dates: string[]
  recent: HabitRecentCheckin[]
}

export const habitCreateSchema = z
  .object({
    id: habitIdSchema,
    name: habitNameSchema,
  })
  .strict()

export const habitPatchSchema = z
  .object({
    name: habitNameSchema.optional(),
    status: habitStatusSchema.optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.status !== undefined, {
    message: '至少要改名字或状态',
  })

export const habitOrderSchema = z
  .object({
    ids: z.array(z.string({ message: '编号格式不对' })),
  })
  .strict()

export const habitCheckinSchema = z
  .object({
    done: z.boolean({ message: '请求内容不完整或格式不对' }),
    today: z.string({ message: '手机的日期不对，看看时间设置' }),
  })
  .strict()

export type HabitCreateInput = z.input<typeof habitCreateSchema>
export type HabitPatchInput = z.input<typeof habitPatchSchema>
export type HabitOrderInput = z.input<typeof habitOrderSchema>
export type HabitCheckinInput = z.input<typeof habitCheckinSchema>
