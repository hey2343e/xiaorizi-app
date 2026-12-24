import { z } from 'zod'
import { asRecord } from './parse.ts'

export const effectsSchema = z
  .object({
    strike: z.enum(['marker', 'pen']),
    monthTurn: z.enum(['turn', 'slide']),
    noteFlat: z.boolean(),
  })
  .strict()

/** PATCH 时 effects 可以只带其中几项，和已有的合并。 */
export const effectsPatchSchema = z
  .object({
    strike: z.enum(['marker', 'pen']).optional(),
    monthTurn: z.enum(['turn', 'slide']).optional(),
    noteFlat: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: '至少带一样设置',
  })

export type Effects = z.infer<typeof effectsSchema>
export type EffectsPatch = z.infer<typeof effectsPatchSchema>

/** 默认值：细笔 + 翻页 + 不粘住便利贴的角（docs/02 第 3 节、docs/04 user_prefs）。 */
export const DEFAULT_EFFECTS: Effects = {
  strike: 'pen',
  monthTurn: 'turn',
  noteFlat: false,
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

function parseNoteFlat(value: unknown): boolean {
  return typeof value === 'boolean' ? value : DEFAULT_EFFECTS.noteFlat
}

/** 读取容错：缺失或非法的字段只退回该字段默认值。 */
export function parseEffects(raw: unknown): Effects {
  const record = asRecord(raw)
  if (!record) return { ...DEFAULT_EFFECTS }
  return {
    strike: parseStrike(record.strike),
    monthTurn: parseMonthTurn(record.monthTurn),
    noteFlat: parseNoteFlat(record.noteFlat),
  }
}
