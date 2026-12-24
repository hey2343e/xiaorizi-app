import { z } from 'zod'
import {
  CUSTOM_DATE_UNITS,
  MAX_CUSTOM_DATES,
  MAX_CUSTOM_TIMES,
  hasCustomDate,
  isValidCustomDate,
  isValidTimeString,
  normalizeCustomTimes,
  type CustomDate,
  type CustomDateUnit,
} from '../logic/dateTime.ts'
import { asArray, asRecord } from './parse.ts'

export const weekNumberModeSchema = z.enum(['auto', 'teaching', 'year'])
export type WeekNumberMode = z.infer<typeof weekNumberModeSchema>

export const customTimeSchema = z
  .string()
  .refine(isValidTimeString, { message: '时间格式应为 HH:mm' })

export const customDateSchema = z
  .object({
    n: z.number().int().min(1).max(30),
    unit: z.enum(CUSTOM_DATE_UNITS),
  })
  .strict()
  .refine(isValidCustomDate, { message: '自定义日期规则不合法' })

export const customTimesSchema = z
  .array(customTimeSchema)
  .max(MAX_CUSTOM_TIMES)
  .refine((items) => new Set(items).size === items.length, {
    message: '自定义常用时间不能重复',
  })

export const customDatesSchema = z
  .array(customDateSchema)
  .max(MAX_CUSTOM_DATES)
  .superRefine((items, ctx) => {
    const kept: CustomDate[] = []
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index]
      if (!isValidCustomDate(item) || hasCustomDate(kept, item)) {
        ctx.addIssue({
          code: 'custom',
          message: '自定义常用日期重复或与明天相同',
          path: [index],
        })
        continue
      }
      kept.push(item)
    }
  })

export const calendarSchema = z
  .object({
    showPeriodDots: z.boolean(),
    showOffWeekCourses: z.boolean(),
    weekNumberMode: weekNumberModeSchema,
    customTimes: customTimesSchema,
    customDates: customDatesSchema,
  })
  .strict()

export type CalendarPrefs = z.infer<typeof calendarSchema>

export const DEFAULT_CALENDAR: CalendarPrefs = {
  showPeriodDots: true,
  showOffWeekCourses: false,
  weekNumberMode: 'auto',
  customTimes: [],
  customDates: [],
}

function isCustomDateUnit(value: unknown): value is CustomDateUnit {
  return (
    typeof value === 'string' &&
    (CUSTOM_DATE_UNITS as readonly string[]).includes(value)
  )
}

function parseCustomTimes(raw: unknown): string[] {
  const array = asArray(raw)
  if (!array) return []
  const strings = array.filter((item): item is string => typeof item === 'string')
  return normalizeCustomTimes(strings)
}

function parseCustomDates(raw: unknown): CustomDate[] {
  const array = asArray(raw)
  if (!array) return []
  const kept: CustomDate[] = []
  for (const item of array) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      continue
    }
    const record = item as Record<string, unknown>
    if (typeof record.n !== 'number' || !isCustomDateUnit(record.unit)) {
      continue
    }
    const rule: CustomDate = { n: record.n, unit: record.unit }
    if (!isValidCustomDate(rule) || hasCustomDate(kept, rule)) continue
    kept.push(rule)
    if (kept.length >= MAX_CUSTOM_DATES) break
  }
  return kept
}

/** 读取容错：缺失或损坏的字段只退回该字段默认值；时间/日期走 dateTime 的既有规则。 */
export function parseCalendar(raw: unknown): CalendarPrefs {
  const record = asRecord(raw)
  if (!record) {
    return JSON.parse(JSON.stringify(DEFAULT_CALENDAR)) as CalendarPrefs
  }
  return {
    showPeriodDots:
      typeof record.showPeriodDots === 'boolean'
        ? record.showPeriodDots
        : DEFAULT_CALENDAR.showPeriodDots,
    showOffWeekCourses:
      typeof record.showOffWeekCourses === 'boolean'
        ? record.showOffWeekCourses
        : DEFAULT_CALENDAR.showOffWeekCourses,
    weekNumberMode: weekNumberModeSchema.safeParse(record.weekNumberMode)
      .success
      ? (record.weekNumberMode as WeekNumberMode)
      : DEFAULT_CALENDAR.weekNumberMode,
    customTimes: parseCustomTimes(record.customTimes),
    customDates: parseCustomDates(record.customDates),
  }
}
