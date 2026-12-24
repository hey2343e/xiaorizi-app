// culori 4.x 不随包发布类型声明（无 .d.ts），这里只用到 WCAG 对比度计算。
// @ts-expect-error culori 4.x has no bundled type declarations
import { wcagContrast as wcagAny } from 'culori'

const wcag = wcagAny as (a: string, b: string) => number

export const STORAGE_KEY = 'xiaorizi.theme'

const MARKERS = ['yellow', 'pink', 'blue', 'green'] as const
export type Marker = (typeof MARKERS)[number]

const BASES = ['system', 'light', 'dark'] as const
export type Base = (typeof BASES)[number]

export type Paper = 'light' | 'dark'

export interface StoredTheme {
  v: 1
  marker: Marker
  base: Base
}

export const DEFAULT_THEME: StoredTheme = {
  v: 1,
  marker: 'yellow',
  base: 'system',
}

/** 两个颜色的 WCAG 对比度。 */
export function wcagContrast(a: string, b: string): number {
  return wcag(a, b)
}

export function isMarker(value: unknown): value is Marker {
  return (
    typeof value === 'string' &&
    (MARKERS as readonly string[]).includes(value)
  )
}

function isBase(value: unknown): value is Base {
  return (
    typeof value === 'string' && (BASES as readonly string[]).includes(value)
  )
}

/**
 * 解析 localStorage 中保存的主题字符串。
 * - 没有 v 或 v !== 1：整份回退为 yellow + system。
 * - v === 1 但某字段非法：只回退该字段。
 * - JSON 损坏或存储不可用：整份回退。
 */
export function parseStoredTheme(raw: string | null): StoredTheme {
  const fallback: StoredTheme = { ...DEFAULT_THEME }
  if (!raw) return fallback

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return fallback
  }
  if (typeof parsed !== 'object' || parsed === null) return fallback

  const record = parsed as Record<string, unknown>
  if (record.v !== 1) return fallback

  return {
    v: 1,
    marker: isMarker(record.marker) ? record.marker : DEFAULT_THEME.marker,
    base: isBase(record.base) ? record.base : DEFAULT_THEME.base,
  }
}

/** 把底色设置换算成实际纸色；「跟随系统」先算出结果再写。 */
export function resolvePaper(base: Base, systemDark: boolean): Paper {
  if (base === 'light') return 'light'
  if (base === 'dark') return 'dark'
  return systemDark ? 'dark' : 'light'
}
