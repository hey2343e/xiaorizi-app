// 月经记录的常量、校验与接口数据类型。只看值本身，不读时钟、不碰数据库。
import { z } from 'zod'
import { isValidEventDate } from './event.ts'

export const PERIOD_MIN_DATE = '1900-01-01'
export const CUSTOM_SYMPTOM_MAX_COUNT = 30
export const CUSTOM_SYMPTOM_NAME_MAX_LENGTH = 8
export const PERIOD_NOTE_MAX_LENGTH = 200
export const PERIOD_LOG_MAX_RANGE_DAYS = 400

export function isValidPeriodDate(value: string): boolean {
  return value >= PERIOD_MIN_DATE && isValidEventDate(value)
}

export const OVERLAP_MESSAGE = '和另一次记录的日子重叠了'
export const END_BEFORE_START_MESSAGE = '走的那天不能早于来的那天'
export const FUTURE_DATE_MESSAGE = '还没到的日子不能记'
export const CUSTOM_SYMPTOM_LIMIT_MESSAGE = '自己加的症状最多 30 个'
export const ID_TAKEN_MESSAGE = '这个编号已经被占用了'

export const BUILTIN_SYMPTOMS = [
  { key: 'cramps', name: '痛经' },
  { key: 'headache', name: '头痛' },
  { key: 'backache', name: '腰酸' },
  { key: 'breast_tenderness', name: '乳房胀痛' },
  { key: 'acne', name: '长痘' },
  { key: 'bloating', name: '腹胀' },
  { key: 'fatigue', name: '疲劳' },
  { key: 'diarrhea', name: '腹泻' },
  { key: 'insomnia', name: '失眠' },
] as const

/** 兼容更直观的叫法；内容与 BUILTIN_SYMPTOMS 相同。 */
export const PERIOD_SYMPTOMS = BUILTIN_SYMPTOMS

export type BuiltinSymptomKey = (typeof BUILTIN_SYMPTOMS)[number]['key']

export const BUILTIN_SYMPTOM_KEYS = BUILTIN_SYMPTOMS.map(
  (item) => item.key,
) as BuiltinSymptomKey[]
export const BUILTIN_SYMPTOM_NAMES: readonly string[] = BUILTIN_SYMPTOMS.map(
  (item) => item.name,
)

const BUILTIN_KEY_SET = new Set<string>(BUILTIN_SYMPTOM_KEYS)

export function isBuiltinSymptomKey(value: string): boolean {
  return BUILTIN_KEY_SET.has(value)
}

export const FLOW_VALUES = ['none', 'light', 'medium', 'heavy'] as const
export type PeriodFlow = (typeof FLOW_VALUES)[number]

export const MOOD_VALUES = [
  'happy',
  'calm',
  'sensitive',
  'low',
  'anxious',
  'annoyed',
  'angry',
] as const
export type PeriodMood = (typeof MOOD_VALUES)[number]

export const DISCHARGE_VALUES = [
  'none',
  'sticky',
  'milky',
  'stretchy',
  'other',
] as const
export type PeriodDischarge = (typeof DISCHARGE_VALUES)[number]

export const INTIMACY_VALUES = ['none', 'had'] as const
export type PeriodIntimacy = (typeof INTIMACY_VALUES)[number]

export const PROTECTION_VALUES = ['none', 'condom', 'pill', 'other'] as const
export type PeriodProtection = (typeof PROTECTION_VALUES)[number]

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const periodIdSchema = z
  .string({ message: '编号格式不对' })
  .regex(UUID_PATTERN, { message: '编号格式不对' })

export const periodDateSchema = z.string().superRefine((value, ctx) => {
  if (!isValidPeriodDate(value)) {
    ctx.addIssue({
      code: 'custom',
      message: '日期不对，请重新选一天',
    })
  }
})

export const periodTodaySchema = z.string({
  message: '手机的日期不对，看看时间设置',
})

export const periodCycleCreateSchema = z
  .object({
    id: periodIdSchema,
    startDate: periodDateSchema,
    endDate: periodDateSchema.nullable().optional(),
    today: periodTodaySchema,
  })
  .strict()

export const periodCyclePatchSchema = z
  .object({
    startDate: periodDateSchema.optional(),
    endDate: periodDateSchema.nullable().optional(),
    today: periodTodaySchema,
  })
  .strict()
  .refine(
    (value) => value.startDate !== undefined || value.endDate !== undefined,
    { message: '至少要改开始或结束日期' },
  )

export function duplicateCustomSymptomMessage(name: string): string {
  return `已经有「${name}」了`
}

/** 自定义症状名：去首尾空格后 1 到 8 个字，不能换行，不能和内置九种中文名相同。 */
export const customSymptomNameSchema = z
  .string({ message: '写个名字吧' })
  .superRefine((value, ctx) => {
    if (/[\r\n]/.test(value)) {
      ctx.addIssue({ code: 'custom', message: '名字不能换行' })
      return
    }
    const trimmed = value.trim()
    if (trimmed.length === 0) {
      ctx.addIssue({ code: 'custom', message: '写个名字吧' })
      return
    }
    if (BUILTIN_SYMPTOM_NAMES.includes(trimmed)) {
      ctx.addIssue({
        code: 'custom',
        message: duplicateCustomSymptomMessage(trimmed),
      })
      return
    }
    if (Array.from(trimmed).length > CUSTOM_SYMPTOM_NAME_MAX_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        message: `名字最多 ${CUSTOM_SYMPTOM_NAME_MAX_LENGTH} 个字`,
      })
    }
  })
  .transform((value) => value.trim())

export const customSymptomCreateSchema = z
  .object({
    id: periodIdSchema,
    name: customSymptomNameSchema,
  })
  .strict()

export const periodFlowSchema = z.enum(FLOW_VALUES)
export const periodMoodSchema = z.enum(MOOD_VALUES)
export const periodDischargeSchema = z.enum(DISCHARGE_VALUES)
export const periodIntimacySchema = z.enum(INTIMACY_VALUES)

export const periodProtectionSchema = z
  .array(
    z.enum(PROTECTION_VALUES, {
      message: '保护措施不对',
    }),
  )
  .superRefine((items, ctx) => {
    if (new Set(items).size !== items.length) {
      ctx.addIssue({
        code: 'custom',
        message: '保护措施不能重复',
      })
      return
    }
    if (items.includes('none') && items.length > 1) {
      ctx.addIssue({
        code: 'custom',
        message: '「没有」不能和别的保护措施一起选',
      })
    }
  })
  .transform((items) => normalizeProtection(items))

export function normalizeProtection(
  items: readonly PeriodProtection[],
): PeriodProtection[] {
  if (items.includes('none')) return ['none']
  const result: PeriodProtection[] = []
  for (const value of ['condom', 'pill', 'other'] as const) {
    if (items.includes(value)) result.push(value)
  }
  return result
}

export const periodSymptomsSchema = z
  .array(z.string({ message: '症状不对' }))
  .superRefine((items, ctx) => {
    if (new Set(items).size !== items.length) {
      ctx.addIssue({
        code: 'custom',
        message: '症状不能重复',
      })
    }
  })

/** 症状顺序固定：内置九种按固定顺序在前，自定义按编号排在后面。 */
export function normalizeSymptoms(items: readonly string[]): string[] {
  const builtins = new Set<string>(BUILTIN_SYMPTOM_KEYS)
  const custom = items
    .filter((item) => !builtins.has(item))
    .slice()
    .sort()
  const result: string[] = []
  for (const key of BUILTIN_SYMPTOM_KEYS) {
    if (items.includes(key)) result.push(key)
  }
  result.push(...custom)
  return result
}

/** 备注：去首尾空格后最多 200 字（一个表情算一个字），可以换行；空的当没记。 */
export const periodNoteSchema = z
  .string()
  .superRefine((value, ctx) => {
    const trimmed = value.trim()
    if (Array.from(trimmed).length > PERIOD_NOTE_MAX_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        message: `备注最多 ${PERIOD_NOTE_MAX_LENGTH} 个字`,
      })
    }
  })
  .transform((value) => {
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
  })
  .nullable()

export const periodLogPatchSchema = z
  .object({
    flow: periodFlowSchema.nullable().optional(),
    mood: periodMoodSchema.nullable().optional(),
    symptoms: periodSymptomsSchema.nullable().optional(),
    discharge: periodDischargeSchema.nullable().optional(),
    intimacy: periodIntimacySchema.nullable().optional(),
    protection: periodProtectionSchema.nullable().optional(),
    note: periodNoteSchema.optional(),
    today: periodTodaySchema,
  })
  .strict()
  .refine(
    (value) =>
      value.flow !== undefined ||
      value.mood !== undefined ||
      value.symptoms !== undefined ||
      value.discharge !== undefined ||
      value.intimacy !== undefined ||
      value.protection !== undefined ||
      value.note !== undefined,
    { message: '至少要改一样' },
  )

export interface PeriodCycleDto {
  id: string
  startDate: string
  endDate: string | null
}

export interface CustomSymptomDto {
  id: string
  name: string
  deleted: boolean
}

export interface PeriodLogDto {
  date: string
  flow: PeriodFlow | null
  mood: PeriodMood | null
  symptoms: string[]
  discharge: PeriodDischarge | null
  intimacy: PeriodIntimacy | null
  protection: PeriodProtection[]
  note: string | null
}
