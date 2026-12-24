import { z } from 'zod'
import { asRecord } from './parse.ts'

export const effectsSchema = z
  .object({
    strike: z.enum(['marker', 'pen']),
    monthTurn: z.enum(['turn', 'slide']),
  })
  .strict()

export type Effects = z.infer<typeof effectsSchema>

/** 默认值：细笔 + 翻页（docs/02 第 3 节，用户 2026-12-23 定）。 */
export const DEFAULT_EFFECTS: Effects = {
  strike: 'pen',
  monthTurn: 'turn',
}

/** 读取容错：缺失或非法的字段只退回该字段默认值。 */
export function parseEffects(raw: unknown): Effects {
  const record = asRecord(raw)
  if (!record) return { ...DEFAULT_EFFECTS }
  return {
    strike:
      record.strike === 'marker' || record.strike === 'pen'
        ? record.strike
        : DEFAULT_EFFECTS.strike,
    monthTurn:
      record.monthTurn === 'turn' || record.monthTurn === 'slide'
        ? record.monthTurn
        : DEFAULT_EFFECTS.monthTurn,
  }
}
