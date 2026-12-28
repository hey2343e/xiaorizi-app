/**
 * 日视图、周视图最上面那几条拉到多高，分开记在这台设备上，不跟账号走。
 * null 是「全露」，写字符串 'null' 存；没存过和坏值都按各自第一次的默认值算。
 */
import {
  DEFAULT_TOPS_HEIGHT,
  type TopsHeight,
} from '../../design/assets/topsPull'

export type TopsKind = 'day' | 'week'

export const TOPS_HEIGHT_KEYS: Record<TopsKind, string> = {
  day: 'xiaorizi.dayTops',
  week: 'xiaorizi.weekTops',
}

// 存不了的时候，这次打开期间先用这里记着的值
const unsaved: Partial<Record<TopsKind, TopsHeight>> = {}

/** 第一次用：日视图露三条，周视图全露。 */
export function defaultTopsHeight(kind: TopsKind): TopsHeight {
  return kind === 'day' ? DEFAULT_TOPS_HEIGHT : null
}

/** 解析存着的值：'null' 是全露；非负整数是 px；其余都当没存过。 */
export function parseTopsHeight(
  raw: string | null | undefined,
  fallback: TopsHeight,
): TopsHeight {
  if (raw === null || raw === undefined) return fallback
  if (raw === 'null') return null
  if (!/^\d+$/.test(raw)) return fallback
  const height = Number(raw)
  return Number.isSafeInteger(height) ? height : fallback
}

export function loadTopsHeight(kind: TopsKind): TopsHeight {
  if (kind in unsaved) return unsaved[kind]!
  const fallback = defaultTopsHeight(kind)
  try {
    return parseTopsHeight(localStorage.getItem(TOPS_HEIGHT_KEYS[kind]), fallback)
  } catch {
    return fallback
  }
}

export function saveTopsHeight(kind: TopsKind, height: TopsHeight): void {
  try {
    localStorage.setItem(
      TOPS_HEIGHT_KEYS[kind],
      height === null ? 'null' : String(Math.max(0, Math.round(height))),
    )
    delete unsaved[kind]
  } catch {
    // 存不了就只影响下次打开，这次打开期间照样管用
    unsaved[kind] = height
  }
}
