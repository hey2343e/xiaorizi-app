import { z } from 'zod'
import {
  DEFAULT_THEME as LOGIC_DEFAULT_THEME,
  parseStoredTheme,
  type StoredTheme,
} from '../logic/theme.ts'

export const THEME_MARKERS = ['yellow', 'pink', 'blue', 'green'] as const
export const THEME_BASES = ['light', 'dark', 'system'] as const

export const themeSchema = z
  .object({
    v: z.literal(1),
    marker: z.enum(THEME_MARKERS),
    base: z.enum(THEME_BASES),
  })
  .strict()

export type Theme = StoredTheme
export type ThemeInput = z.infer<typeof themeSchema>

export const DEFAULT_THEME: Theme = { ...LOGIC_DEFAULT_THEME }

/**
 * 读取容错：与 shared/logic/theme.ts 保持一致。
 * v 缺失或不为 1 时整份回退；v 为 1 时某个字段非法只退回该字段。
 */
export function parseTheme(raw: unknown): Theme {
  if (raw === null || raw === undefined) return { ...DEFAULT_THEME }
  if (typeof raw === 'string') {
    return { ...parseStoredTheme(raw) }
  }
  let text: string
  try {
    text = JSON.stringify(raw)
  } catch {
    return { ...DEFAULT_THEME }
  }
  return { ...parseStoredTheme(text) }
}
