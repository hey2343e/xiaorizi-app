import { z } from 'zod'
import { asRecord } from './parse.ts'

export const periodItemsSchema = z
  .object({
    flow: z.boolean(),
    pain: z.boolean(),
    symptoms: z.boolean(),
    moods: z.boolean(),
    discharge: z.boolean(),
    intimacy: z.boolean(),
    note: z.boolean(),
  })
  .strict()

export type PeriodItems = z.infer<typeof periodItemsSchema>

/** 默认值取自 docs/01 第 1d 节：除性生活外全部开启。 */
export const DEFAULT_PERIOD_ITEMS: PeriodItems = {
  flow: true,
  pain: true,
  symptoms: true,
  moods: true,
  discharge: true,
  intimacy: false,
  note: true,
}

const PERIOD_ITEM_KEYS = Object.keys(
  DEFAULT_PERIOD_ITEMS,
) as Array<keyof PeriodItems>

/** 读取容错：缺失或非布尔字段只退回该项默认值。 */
export function parsePeriodItems(raw: unknown): PeriodItems {
  const record = asRecord(raw)
  if (!record) return { ...DEFAULT_PERIOD_ITEMS }
  const result = { ...DEFAULT_PERIOD_ITEMS }
  for (const key of PERIOD_ITEM_KEYS) {
    const value = record[key]
    if (typeof value === 'boolean') result[key] = value
  }
  return result
}
