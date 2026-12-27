import { z } from 'zod'
import { asRecord } from './parse.ts'

export const FESTIVAL_PILES = ['off', 'slow', 'normal', 'fast'] as const
export type FestivalPile = (typeof FESTIVAL_PILES)[number]

export const LIST_STYLES = ['card', 'side'] as const
export type ListStyle = (typeof LIST_STYLES)[number]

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
    listStyle: z.enum(LIST_STYLES),
    noteFlat: z.boolean(),
    festival: z.boolean(),
    festivalSway: z.boolean(),
    festivalDrift: z.boolean(),
    festivalFireworks: z.boolean(),
    festivalPile: z.enum(FESTIVAL_PILES),
    festivalForever: z.enum(FESTIVAL_FOREVER_VALUES),
    festivalSolo: z.boolean(),
    festivalNewYear: z.number().int().min(0),
  })
  .strict()

/** PATCH 时 effects 可以只带其中几项，和已有的合并。 */
export const effectsPatchSchema = z
  .object({
    strike: z.enum(['marker', 'pen']).optional(),
    monthTurn: z.enum(['turn', 'slide']).optional(),
    listStyle: z.enum(LIST_STYLES).optional(),
    noteFlat: z.boolean().optional(),
    festival: z.boolean().optional(),
    festivalSway: z.boolean().optional(),
    festivalDrift: z.boolean().optional(),
    festivalFireworks: z.boolean().optional(),
    festivalPile: z.enum(FESTIVAL_PILES).optional(),
    festivalForever: z.enum(FESTIVAL_FOREVER_VALUES).optional(),
    festivalSolo: z.boolean().optional(),
    festivalNewYear: z.number().int().min(0).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: '至少带一样设置',
  })

export type Effects = z.infer<typeof effectsSchema>
export type EffectsPatch = z.infer<typeof effectsPatchSchema>

/** 默认值：细笔 + 翻页 + 列表卡片 + 不粘住便利贴的角；节日装扮全开、堆积正常、不过哪个节、不启动保护计划、还没放过跨年。 */
export const DEFAULT_EFFECTS: Effects = {
  strike: 'pen',
  monthTurn: 'turn',
  listStyle: 'card',
  noteFlat: false,
  festival: true,
  festivalSway: true,
  festivalDrift: true,
  festivalFireworks: true,
  festivalPile: 'normal',
  festivalForever: 'none',
  festivalSolo: false,
  festivalNewYear: 0,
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

function parseListStyle(value: unknown): ListStyle {
  return value === 'card' || value === 'side'
    ? value
    : DEFAULT_EFFECTS.listStyle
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
    listStyle: parseListStyle(record.listStyle),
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
  }
}
