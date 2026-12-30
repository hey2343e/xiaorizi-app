import { z } from 'zod'
import {
  formatTime,
  isValidDateString,
  isValidTimeString,
  parseDateParts,
  parseTimeParts,
} from '../logic/dateTime.ts'
import { WEEKDAYS } from '../logic/recurrence.ts'
import type { RecurrenceOption } from '../logic/recurrence.ts'
import { isValidDailyReminderValue } from '../logic/dailyReminder.ts'

export const EVENT_KINDS = ['event', 'deadline'] as const
export type EventKind = (typeof EVENT_KINDS)[number]

export const EVENT_TITLE_MAX_LENGTH = 100
export const EVENT_NOTE_MAX_LENGTH = 500
export const EVENT_MIN_YEAR = 1900
export const EVENT_MAX_YEAR = 2100

export const TIMED_REMIND_MINUTES = [0, 5, 15, 30, 60, 1440] as const
export const ALL_DAY_REMINDER_MIN = -1439
export const ALL_DAY_REMINDER_MAX = 1440

export function isValidEventDate(value: string): boolean {
  if (!isValidDateString(value)) return false
  const parts = parseDateParts(value)
  return (
    parts !== null &&
    parts.year >= EVENT_MIN_YEAR &&
    parts.year <= EVENT_MAX_YEAR
  )
}

export const eventDateSchema = z.string().superRefine((value, ctx) => {
  if (!isValidEventDate(value)) {
    ctx.addIssue({
      code: 'custom',
      message: '日期不对，请重新选一天',
    })
  }
})

export const eventTimeSchema = z.string().superRefine((value, ctx) => {
  if (!isValidTimeString(value)) {
    ctx.addIssue({ code: 'custom', message: '时间格式应为 HH:mm' })
  }
})

export const eventTitleSchema = z
  .string()
  .superRefine((value, ctx) => {
    if (/[\r\n]/.test(value)) {
      ctx.addIssue({ code: 'custom', message: '标题不能换行' })
      return
    }
    const trimmed = value.trim()
    if (trimmed.length === 0) {
      ctx.addIssue({ code: 'custom', message: '写个标题吧' })
      return
    }
    if (trimmed.length > EVENT_TITLE_MAX_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        message: `标题最多 ${EVENT_TITLE_MAX_LENGTH} 个字`,
      })
    }
  })
  .transform((value) => value.trim())

export const eventNoteSchema = z
  .string()
  .superRefine((value, ctx) => {
    if (value.length > EVENT_NOTE_MAX_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        message: `备注最多 ${EVENT_NOTE_MAX_LENGTH} 个字`,
      })
    }
  })

const weekdaySchema = z.enum(WEEKDAYS)

const countSchema = z
  .number()
  .refine((value) => Number.isInteger(value) && value >= 1 && value <= 999, {
    message: '重复次数必须是 1 到 999 的整数',
  })

const intervalSchema = z
  .number()
  .refine((value) => Number.isInteger(value) && value >= 1 && value <= 99, {
    message: '重复间隔必须是 1 到 99 的整数',
  })

const monthdaySchema = z
  .number()
  .refine((value) => Number.isInteger(value) && value >= 1 && value <= 31, {
    message: '几号必须是 1 到 31 的整数',
  })

const recurrenceEndSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('never') }).strict(),
  z
    .object({
      type: z.literal('until'),
      date: eventDateSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('count'),
      count: countSchema,
    })
    .strict(),
])

const customOptionSchema = z
  .object({
    type: z.literal('custom'),
    n: intervalSchema,
    unit: z.enum(['day', 'week', 'month', 'year']),
    weekdays: z.array(weekdaySchema).optional(),
    monthday: monthdaySchema.optional(),
    end: recurrenceEndSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.unit === 'week') {
      if (!value.weekdays || value.weekdays.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['weekdays'],
          message: '按周重复至少选择一个星期',
        })
      } else if (new Set(value.weekdays).size !== value.weekdays.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['weekdays'],
          message: '按周重复的星期不能重复',
        })
      }
    } else if (value.weekdays !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['weekdays'],
        message: '只有按周重复才能选择星期',
      })
    }
    if (value.unit !== 'month' && value.unit !== 'year') {
      if (value.monthday !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['monthday'],
          message: '只有按月或按年重复才能指定几号',
        })
      }
    }
  })

export const recurrenceOptionSchema = z.union([
  z.object({ type: z.literal('none') }).strict(),
  z.object({ type: z.literal('daily') }).strict(),
  z.object({ type: z.literal('workday') }).strict(),
  z.object({ type: z.literal('weekly') }).strict(),
  z.object({ type: z.literal('monthly'), monthday: monthdaySchema.optional() }).strict(),
  z.object({ type: z.literal('yearly'), monthday: monthdaySchema.optional() }).strict(),
  customOptionSchema,
])

export type EventRepeatInput = z.infer<typeof recurrenceOptionSchema>

const remindRawSchema = z.number().nullable().superRefine((value, ctx) => {
  if (value !== null && !Number.isInteger(value)) {
    ctx.addIssue({ code: 'custom', message: '提醒时间必须是整数' })
  }
})

export const eventInputShape = {
  kind: z.enum(EVENT_KINDS, {
    message: '类型只能是日程或截止',
  }),
  title: eventTitleSchema,
  note: eventNoteSchema,
  date: eventDateSchema,
  allDay: z.boolean(),
  startTime: eventTimeSchema.nullable(),
  endTime: eventTimeSchema.nullable(),
  categoryId: z.string().nullable().optional(),
  remindMinutes: remindRawSchema,
  repeat: recurrenceOptionSchema,
} as const

export const eventInputSchema = z
  .object(eventInputShape)
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind === 'deadline') {
      if (value.allDay !== false) {
        ctx.addIssue({
          code: 'custom',
          path: ['allDay'],
          message: '截止不能选全天',
        })
      }
      if (value.startTime === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['startTime'],
          message: '截止要填几点截止',
        })
      }
      if (value.endTime !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['endTime'],
          message: '截止不用填结束时间',
        })
      }
      if (
        value.remindMinutes !== null &&
        !isValidDailyReminderValue(value.remindMinutes)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['remindMinutes'],
          message: '提醒时间不在可选范围里',
        })
      }
      return
    }

    if (value.allDay) {
      if (value.startTime !== null || value.endTime !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['startTime'],
          message: '全天日程不用填开始和结束时间',
        })
      }
      if (
        value.remindMinutes !== null &&
        (value.remindMinutes < ALL_DAY_REMINDER_MIN ||
          value.remindMinutes > ALL_DAY_REMINDER_MAX)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['remindMinutes'],
          message: '提醒时间不在可选范围里',
        })
      }
      return
    }

    if (value.startTime === null || value.endTime === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['startTime'],
        message: '开始和结束时间都要填',
      })
    } else if (value.startTime === value.endTime) {
      ctx.addIssue({
        code: 'custom',
        path: ['startTime'],
        message: '开始和结束是同一个时间，改一下',
      })
    }
    if (
      value.remindMinutes !== null &&
      !(TIMED_REMIND_MINUTES as readonly number[]).includes(
        value.remindMinutes,
      )
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['remindMinutes'],
        message: '提醒时间不在可选范围里',
      })
    }
  })

export type EventInput = z.output<typeof eventInputSchema>

export interface EventPatch {
  title?: string
  note?: string
  categoryId?: string | null
  date?: string
  remindMinutes?: number | null
  kind?: EventKind
  allDay?: boolean
  startTime?: string | null
  endTime?: string | null
  [key: string]: unknown
}

const patchTitleSchema = z
  .string()
  .superRefine((value, ctx) => {
    if (
      /[\r\n]/.test(value) ||
      value.length < 1 ||
      value.length > EVENT_TITLE_MAX_LENGTH
    ) {
      ctx.addIssue({ code: 'custom', message: '标题不对' })
    }
  })

/** 校验数据库 event_overrides.patch 里的 JSON；缺字段允许，多余字段拒绝。 */
export const eventPatchSchema = z
  .object({
    title: patchTitleSchema.optional(),
    note: eventNoteSchema.optional(),
    categoryId: z.string().nullable().optional(),
    date: eventDateSchema.optional(),
    remindMinutes: z.number().int().nullable().optional(),
    kind: z.enum(EVENT_KINDS).optional(),
    allDay: z.boolean().optional(),
    startTime: eventTimeSchema.nullable().optional(),
    endTime: eventTimeSchema.nullable().optional(),
  })
  .strict()

export type AllDayReminderDay = 'previous' | 'same'

export interface AllDayReminder {
  day: AllDayReminderDay
  time: string
}

/**
 * 全天提醒：（前一天 / 当天，HH:mm）→ 分钟。
 * 1 到 1440 是前一天，0 到 -1439 是当天（见 docs/04）。
 */
export function encodeAllDayReminder(
  day: AllDayReminderDay,
  time: string,
): number {
  const parts = parseTimeParts(time)
  if (!parts) throw new RangeError('时间格式应为 HH:mm')
  const minutes = parts.hour * 60 + parts.minute
  if (day === 'previous') return minutes === 0 ? 1440 : 1440 - minutes
  if (day === 'same') return minutes === 0 ? 0 : -minutes
  throw new RangeError('全天提醒只能是前一天或当天')
}

/** 全天提醒：分钟 →（前一天 / 当天，HH:mm）。 */
export function decodeAllDayReminder(minutes: number): AllDayReminder {
  if (
    !Number.isInteger(minutes) ||
    minutes < ALL_DAY_REMINDER_MIN ||
    minutes > ALL_DAY_REMINDER_MAX
  ) {
    throw new RangeError('提醒时间不在可选范围里')
  }
  if (minutes > 0) {
    const offset = 1440 - minutes
    return {
      day: 'previous',
      time: formatTime(Math.floor(offset / 60), offset % 60),
    }
  }
  const offset = -minutes
  return {
    day: 'same',
    time: formatTime(Math.floor(offset / 60), offset % 60),
  }
}

/** 只用于类型检查：确认表单里的 repeat 能赋给 RecurrenceOption。 */
export function asRecurrenceOption(option: EventRepeatInput): RecurrenceOption {
  return option
}
