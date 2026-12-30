import { z } from 'zod'
import {
  DEFAULT_MAKEUP,
  MAKEUP_TASK_OPEN,
  makeupSchema,
  parseMakeup,
} from './makeup.ts'
import { asRecord } from './parse.ts'

export const FESTIVAL_PILES = ['off', 'slow', 'normal', 'fast'] as const
export type FestivalPile = (typeof FESTIVAL_PILES)[number]

export const LIST_STYLES = ['card', 'side'] as const
export type ListStyle = (typeof LIST_STYLES)[number]

/** 做完的放哪：打完的卡（打卡）收成一行（默认）、排到下面。 */
export const DONE_HABIT_MODES = ['fold', 'sink'] as const
export type DoneHabitMode = (typeof DONE_HABIT_MODES)[number]

/** 做完的放哪：今天页做完的日程收成一行（默认）、排到下面、留在原处。 */
export const DONE_TODAY_MODES = ['fold', 'sink', 'stay'] as const
export type DoneTodayMode = (typeof DONE_TODAY_MODES)[number]

/** 日视图换天：按钮（默认）、翻页、平移。 */
export const DAY_TURNS = ['button', 'turn', 'slide'] as const
export type DayTurn = (typeof DAY_TURNS)[number]

/** 放假荧光笔：画法宽笔（默认）、细笔；颜色绿（默认）、蓝、黄、橙、紫。 */
export const HOLIDAY_PENS = ['wide', 'thin'] as const
export type HolidayPen = (typeof HOLIDAY_PENS)[number]
export const HOLIDAY_INKS = ['green', 'blue', 'yellow', 'orange', 'purple'] as const
export type HolidayInk = (typeof HOLIDAY_INKS)[number]

/** 和 shared/logic/festival.ts 的 FESTIVAL_FOREVER_VALUES 一致；这里单独放，避免 schema 把农历库带进主包。 */
export const FESTIVAL_FOREVER_VALUES = [
  'none',
  'christmas',
  'newyear',
  'spring',
  'lantern',
  'love',
  'kids',
  'boat',
  'qixi',
  'moon',
  'nation',
  'ween',
] as const
export type FestivalForever = (typeof FESTIVAL_FOREVER_VALUES)[number]

export const effectsSchema = z
  .object({
    strike: z.enum(['marker', 'pen']),
    monthTurn: z.enum(['turn', 'slide']),
    dayTurn: z.enum(DAY_TURNS),
    holidayPen: z.enum(HOLIDAY_PENS),
    holidayInk: z.enum(HOLIDAY_INKS),
    listStyle: z.enum(LIST_STYLES),
    doneHabits: z.enum(DONE_HABIT_MODES),
    doneToday: z.enum(DONE_TODAY_MODES),
    noteFlat: z.boolean(),
    festival: z.boolean(),
    festivalSway: z.boolean(),
    festivalDrift: z.boolean(),
    festivalFireworks: z.boolean(),
    festivalPile: z.enum(FESTIVAL_PILES),
    festivalForever: z.enum(FESTIVAL_FOREVER_VALUES),
    festivalSolo: z.boolean(),
    festivalNewYear: z.number().int().min(0),
    makeup: makeupSchema,
  })
  .strict()

/** PATCH 时 effects 可以只带其中几项，和已有的合并。 */
export const effectsPatchSchema = z
  .object({
    strike: z.enum(['marker', 'pen']).optional(),
    monthTurn: z.enum(['turn', 'slide']).optional(),
    dayTurn: z.enum(DAY_TURNS).optional(),
    holidayPen: z.enum(HOLIDAY_PENS).optional(),
    holidayInk: z.enum(HOLIDAY_INKS).optional(),
    listStyle: z.enum(LIST_STYLES).optional(),
    doneHabits: z.enum(DONE_HABIT_MODES).optional(),
    doneToday: z.enum(DONE_TODAY_MODES).optional(),
    noteFlat: z.boolean().optional(),
    festival: z.boolean().optional(),
    festivalSway: z.boolean().optional(),
    festivalDrift: z.boolean().optional(),
    festivalFireworks: z.boolean().optional(),
    festivalPile: z.enum(FESTIVAL_PILES).optional(),
    festivalForever: z.enum(FESTIVAL_FOREVER_VALUES).optional(),
    festivalSolo: z.boolean().optional(),
    festivalNewYear: z.number().int().min(0).optional(),
    makeup: makeupSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: '至少带一样设置',
  })

export type Effects = z.infer<typeof effectsSchema>
export type EffectsPatch = z.infer<typeof effectsPatchSchema>

/** 默认值：细笔 + 翻页 + 日视图用按钮换天 + 列表卡片 + 做完的都收成一行 + 不粘住便利贴的角；节日装扮全开、堆积正常、不过哪个节、不启动保护计划、还没放过跨年。 */
export const DEFAULT_EFFECTS: Effects = {
  strike: 'pen',
  monthTurn: 'turn',
  dayTurn: 'button',
  holidayPen: 'wide',
  holidayInk: 'green',
  listStyle: 'card',
  doneHabits: 'fold',
  doneToday: 'fold',
  noteFlat: false,
  festival: true,
  festivalSway: true,
  festivalDrift: true,
  festivalFireworks: true,
  festivalPile: 'normal',
  festivalForever: 'none',
  festivalSolo: false,
  festivalNewYear: 0,
  makeup: { ...DEFAULT_MAKEUP },
}

function parseStrike(value: unknown): Effects['strike'] {
  return value === 'marker' || value === 'pen'
    ? value
    : DEFAULT_EFFECTS.strike
}

function parseMonthTurn(value: unknown): Effects['monthTurn'] {
  return value === 'turn' || value === 'slide'
    ? value
    : DEFAULT_EFFECTS.monthTurn
}

function parseDayTurn(value: unknown): DayTurn {
  return value === 'button' || value === 'turn' || value === 'slide'
    ? value
    : DEFAULT_EFFECTS.dayTurn
}

function parseHolidayPen(value: unknown): HolidayPen {
  return value === 'wide' || value === 'thin'
    ? value
    : DEFAULT_EFFECTS.holidayPen
}

function parseHolidayInk(value: unknown): HolidayInk {
  return value === 'green' ||
    value === 'blue' ||
    value === 'yellow' ||
    value === 'orange' ||
    value === 'purple'
    ? value
    : DEFAULT_EFFECTS.holidayInk
}

function parseListStyle(value: unknown): ListStyle {
  return value === 'card' || value === 'side'
    ? value
    : DEFAULT_EFFECTS.listStyle
}

function parseDoneHabits(value: unknown): DoneHabitMode {
  return value === 'fold' || value === 'sink'
    ? value
    : DEFAULT_EFFECTS.doneHabits
}

function parseDoneToday(value: unknown): DoneTodayMode {
  return value === 'fold' || value === 'sink' || value === 'stay'
    ? value
    : DEFAULT_EFFECTS.doneToday
}

function parseBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function parseFestivalPile(value: unknown): FestivalPile {
  return typeof value === 'string' &&
    (FESTIVAL_PILES as readonly string[]).includes(value)
    ? (value as FestivalPile)
    : DEFAULT_EFFECTS.festivalPile
}

function parseFestivalForever(value: unknown): FestivalForever {
  return typeof value === 'string' &&
    (FESTIVAL_FOREVER_VALUES as readonly string[]).includes(value)
    ? (value as FestivalForever)
    : DEFAULT_EFFECTS.festivalForever
}

function parseFestivalNewYear(value: unknown): number {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0
    ? value
    : DEFAULT_EFFECTS.festivalNewYear
}

/** 读取容错：缺失或非法的字段只退回该字段默认值。 */
export function parseEffects(raw: unknown): Effects {
  const record = asRecord(raw)
  if (!record) return { ...DEFAULT_EFFECTS }
  return {
    strike: parseStrike(record.strike),
    monthTurn: parseMonthTurn(record.monthTurn),
    dayTurn: parseDayTurn(record.dayTurn),
    holidayPen: parseHolidayPen(record.holidayPen),
    holidayInk: parseHolidayInk(record.holidayInk),
    listStyle: parseListStyle(record.listStyle),
    doneHabits: parseDoneHabits(record.doneHabits),
    doneToday: parseDoneToday(record.doneToday),
    noteFlat: parseBool(record.noteFlat, DEFAULT_EFFECTS.noteFlat),
    festival: parseBool(record.festival, DEFAULT_EFFECTS.festival),
    festivalSway: parseBool(
      record.festivalSway,
      DEFAULT_EFFECTS.festivalSway,
    ),
    festivalDrift: parseBool(
      record.festivalDrift,
      DEFAULT_EFFECTS.festivalDrift,
    ),
    festivalFireworks: parseBool(
      record.festivalFireworks,
      DEFAULT_EFFECTS.festivalFireworks,
    ),
    festivalPile: parseFestivalPile(record.festivalPile),
    festivalForever: parseFestivalForever(record.festivalForever),
    festivalSolo: parseBool(
      record.festivalSolo,
      DEFAULT_EFFECTS.festivalSolo,
    ),
    festivalNewYear: parseFestivalNewYear(record.festivalNewYear),
    makeup: parseMakeup(record.makeup, MAKEUP_TASK_OPEN),
  }
}
