import { z } from 'zod'
import { asRecord } from './parse.ts'

export const FLOW_HANDLES = ['bud', 'cloud'] as const
export type FlowHandle = (typeof FLOW_HANDLES)[number]

export const USUAL_CYCLE_MIN = 15
export const USUAL_CYCLE_MAX = 60
export const USUAL_PERIOD_MIN = 1
export const USUAL_PERIOD_MAX = 10

const usualCycleDaysSchema = z
  .number()
  .int()
  .min(USUAL_CYCLE_MIN)
  .max(USUAL_CYCLE_MAX)
  .nullable()

const usualPeriodDaysSchema = z
  .number()
  .int()
  .min(USUAL_PERIOD_MIN)
  .max(USUAL_PERIOD_MAX)
  .nullable()

export const periodItemsSchema = z
  .object({
    flow: z.boolean(),
    mood: z.boolean(),
    symptoms: z.boolean(),
    discharge: z.boolean(),
    intimacy: z.boolean(),
    note: z.boolean(),
    flowHandle: z.enum(FLOW_HANDLES),
    enabled: z.boolean(),
    usualCycleDays: usualCycleDaysSchema,
    usualPeriodDays: usualPeriodDaysSchema,
  })
  .strict()

export const periodItemsPatchSchema = z
  .object({
    flow: z.boolean().optional(),
    mood: z.boolean().optional(),
    symptoms: z.boolean().optional(),
    discharge: z.boolean().optional(),
    intimacy: z.boolean().optional(),
    note: z.boolean().optional(),
    flowHandle: z.enum(FLOW_HANDLES).optional(),
    enabled: z.boolean().optional(),
    usualCycleDays: usualCycleDaysSchema.optional(),
    usualPeriodDays: usualPeriodDaysSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: '至少带一样设置',
  })

export type PeriodItems = z.infer<typeof periodItemsSchema>
export type PeriodItemsPatch = z.infer<typeof periodItemsPatchSchema>

/** 默认值取自 docs/01 第 1d 节和 docs/04 第 2 节：除性生活外全部开启；花期默认开。 */
export const DEFAULT_PERIOD_ITEMS: PeriodItems = {
  flow: true,
  mood: true,
  symptoms: true,
  discharge: true,
  intimacy: false,
  note: true,
  flowHandle: 'bud',
  enabled: true,
  usualCycleDays: null,
  usualPeriodDays: null,
}

const BOOLEAN_KEYS = [
  'flow',
  'mood',
  'symptoms',
  'discharge',
  'intimacy',
  'note',
  'enabled',
] as const

function isValidUsualNumber(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  )
}

/** 读取容错：缺失或损坏的字段只退回该项默认值；旧数据里的 pain、moods 忽略。 */
export function parsePeriodItems(raw: unknown): PeriodItems {
  const record = asRecord(raw)
  if (!record) return { ...DEFAULT_PERIOD_ITEMS }
  const result = { ...DEFAULT_PERIOD_ITEMS }
  for (const key of BOOLEAN_KEYS) {
    const value = record[key]
    if (typeof value === 'boolean') result[key] = value
  }
  const handle = record.flowHandle
  if (handle === 'bud' || handle === 'cloud') result.flowHandle = handle
  if (
    isValidUsualNumber(
      record.usualCycleDays,
      USUAL_CYCLE_MIN,
      USUAL_CYCLE_MAX,
    )
  ) {
    result.usualCycleDays = record.usualCycleDays
  } else {
    result.usualCycleDays = null
  }
  if (
    isValidUsualNumber(
      record.usualPeriodDays,
      USUAL_PERIOD_MIN,
      USUAL_PERIOD_MAX,
    )
  ) {
    result.usualPeriodDays = record.usualPeriodDays
  } else {
    result.usualPeriodDays = null
  }
  return result
}
