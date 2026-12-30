import { z } from 'zod'
import { asRecord } from './parse.ts'

/** 补打卡设置：开关、做完一件事、多久、每连着几天送一张、能补几天以前的。 */
export const MAKEUP_MINUTES = [10, 20, 30, 45, 60] as const
export type MakeupMinutes = (typeof MAKEUP_MINUTES)[number]

export const MAKEUP_EVERY = [0, 7, 14, 21, 30] as const
export type MakeupEvery = (typeof MAKEUP_EVERY)[number]

export const MAKEUP_REACH = [7, 30] as const
export type MakeupReach = (typeof MAKEUP_REACH)[number]

export const MAKEUP_TASK_MAX_LENGTH = 10

/**
 * 「自己写一件事，点做完了领 1 张」先关着（用户 2026-12-29 定）：
 * 点一下不算真做完，等「生活记录」做好、能按记录的时间领卡以后再开。
 * 界面和服务器都看这一处开关，别处不要写死。
 */
export const MAKEUP_TASK_OPEN = false

export interface MakeupSettings {
  on: boolean
  task: string
  minutes: MakeupMinutes
  every: MakeupEvery
  reach: MakeupReach
}

export const DEFAULT_MAKEUP: MakeupSettings = {
  on: false,
  task: '',
  minutes: 30,
  every: 7,
  reach: 7,
}

export function normalizeMakeupTask(raw: string): string {
  return raw.trim()
}

/**
 * 「不送」也藏起来时，以前存过的 0（不送）读出来当作默认的 7 天。
 * 界面、学习页提示、打卡送卡都用这个结果，保持一致。
 */
export function effectiveMakeupEvery(
  every: MakeupEvery,
  taskOpen: boolean = MAKEUP_TASK_OPEN,
): MakeupEvery {
  if (taskOpen) return every
  return every === 0 ? DEFAULT_MAKEUP.every : every
}

/** 按 Unicode 码点数字数：一个表情（如 😀）算一个字。 */
export function countMakeupTaskChars(value: string): number {
  return Array.from(value).length
}

const makeupsSchema = z
  .object({
    on: z.boolean({ message: '补打卡开关不对' }),
    task: z
      .string({ message: '那件事写得不对' })
      .superRefine((value, ctx) => {
        if (/[\r\n]/.test(value)) {
          ctx.addIssue({ code: 'custom', message: '那件事不能换行' })
          return
        }
        const trimmed = normalizeMakeupTask(value)
        if (countMakeupTaskChars(trimmed) > MAKEUP_TASK_MAX_LENGTH) {
          ctx.addIssue({
            code: 'custom',
            message: `那件事最多 ${MAKEUP_TASK_MAX_LENGTH} 个字`,
          })
        }
      })
      .transform(normalizeMakeupTask),
    minutes: z
      .number({ message: '做多久只能选 10、20、30、45、60 分钟' })
      .int()
      .refine(
        (value) => (MAKEUP_MINUTES as readonly number[]).includes(value),
        { message: '做多久只能选 10、20、30、45、60 分钟' },
      )
      .transform((value) => value as MakeupMinutes),
    every: z
      .number({ message: '每连着打几天只能选 7、14、21、30 或不送' })
      .int()
      .refine((value) => (MAKEUP_EVERY as readonly number[]).includes(value), {
        message: '每连着打几天只能选 7、14、21、30 或不送',
      })
      .transform((value) => value as MakeupEvery),
    reach: z
      .number({ message: '能补以前的天数只能选 7 或 30' })
      .int()
      .refine((value) => (MAKEUP_REACH as readonly number[]).includes(value), {
        message: '能补以前的天数只能选 7 或 30',
      })
      .transform((value) => value as MakeupReach),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.on && value.task === '' && value.every === 0) {
      ctx.addIssue({
        code: 'custom',
        message: '两样都没有，就领不到补打卡了',
      })
    }
  })

export const makeupSchema = makeupsSchema

function parseMakeupTask(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_MAKEUP.task
  if (/[\r\n]/.test(value)) return DEFAULT_MAKEUP.task
  const trimmed = normalizeMakeupTask(value)
  if (countMakeupTaskChars(trimmed) > MAKEUP_TASK_MAX_LENGTH) {
    return DEFAULT_MAKEUP.task
  }
  return trimmed
}

function parseMakeupNumber<T extends number>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    (allowed as readonly number[]).includes(value)
    ? (value as T)
    : fallback
}

/**
 * 读取容错：缺失或坏掉的字段只退回该字段默认值。从来没存过就是没开。
 * 关着自己挣时，旧数据里的「不送」（0）按 7 天算；那件事和多久原样留着。
 */
export function parseMakeup(
  raw: unknown,
  taskOpen: boolean = MAKEUP_TASK_OPEN,
): MakeupSettings {
  const record = asRecord(raw)
  if (!record) return { ...DEFAULT_MAKEUP }
  const every = parseMakeupNumber(
    record.every,
    MAKEUP_EVERY,
    DEFAULT_MAKEUP.every,
  )
  return {
    on:
      typeof record.on === 'boolean' ? record.on : DEFAULT_MAKEUP.on,
    task: parseMakeupTask(record.task),
    minutes: parseMakeupNumber(
      record.minutes,
      MAKEUP_MINUTES,
      DEFAULT_MAKEUP.minutes,
    ),
    every: effectiveMakeupEvery(every, taskOpen),
    reach: parseMakeupNumber(
      record.reach,
      MAKEUP_REACH,
      DEFAULT_MAKEUP.reach,
    ),
  }
}

/** 页面上显示的补打卡张数和最近一次做完一件事领卡的日期。 */
export interface MakeupCards {
  left: number
  lastClaimDate: string | null
}

export const makeupClaimSchema = z
  .object({
    today: z.string({ message: '手机的日期不对，看看时间设置' }),
  })
  .strict()

export type MakeupClaimInput = z.input<typeof makeupClaimSchema>
