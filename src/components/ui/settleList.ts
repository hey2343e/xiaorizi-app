/** 做完的放哪：纯计算（排序、分组、收成一行）。 */
export type SettleMode = 'fold' | 'sink' | 'stay'

export const SETTLE_SIGNATURE_SEP = '\u0000'
export const FOLD_ROW_KEY = '__settle_fold__'

export function doneSignature<T>(
  items: readonly T[],
  itemKey: (item: T) => string,
  done: (item: T) => boolean,
): string {
  return items
    .filter(done)
    .map(itemKey)
    .join(SETTLE_SIGNATURE_SEP)
}

export function signatureKeys(signature: string): Set<string> {
  if (signature === '') return new Set()
  return new Set(signature.split(SETTLE_SIGNATURE_SEP))
}

/**
 * 手指/鼠标是否还按着：指针和触摸分开记，多根手指时放开一根还剩一根。
 * 只来 touchcancel、没有 pointercancel 时，touch 那一份也要能放开；
 * 窗口失焦、切到后台时一次全放开。
 */
export interface PressTracker {
  down(source: 'pointer' | 'touch', id: number): void
  up(source: 'pointer' | 'touch', id: number): boolean
  releaseAll(): boolean
  held(): boolean
}

export function createPressTracker(): PressTracker {
  const pointers = new Set<number>()
  const touches = new Set<number>()
  return {
    down(source, id) {
      ;(source === 'touch' ? touches : pointers).add(id)
    },
    up(source, id) {
      return (source === 'touch' ? touches : pointers).delete(id)
    },
    releaseAll() {
      const had = pointers.size > 0 || touches.size > 0
      pointers.clear()
      touches.clear()
      return had
    },
    held() {
      return pointers.size > 0 || touches.size > 0
    },
  }
}

export interface SettleRow<T> {
  key: string
  item: T
  section: 'top' | 'low'
}

export interface SettleFoldRow {
  type: 'fold'
  key: string
  count: number
}

export type SettleVisibleRow<T> =
  | { type: 'row'; key: string; item: T; section: 'top' | 'low' }
  | SettleFoldRow

export interface SettleArrangement<T> {
  top: SettleRow<T>[]
  low: SettleRow<T>[]
  foldCount: number
  visible: SettleVisibleRow<T>[]
}

/**
 * 上下两堆都按原来的顺序：
 * - stay 留在原处：不排序、没有「做完的」那一行；
 * - sink 排到下面：已沉下去的在下面，全部看得到；
 * - fold 收成一行：已沉下去的收进「做完的 N 个」，点开才列在下面。
 * sunkKeys 是「已经沉下去的」，和「现在做没做完」分开：做完先划掉，等 1.3 秒才改 sunkKeys。
 */
export function arrangeSettleRows<T>(params: {
  items: readonly T[]
  itemKey: (item: T) => string
  done: (item: T) => boolean
  mode: SettleMode
  sunkKeys: ReadonlySet<string>
  open: boolean
}): SettleArrangement<T> {
  const { items, itemKey, mode, sunkKeys, open } = params
  if (mode === 'stay') {
    const top = items.map((item) => ({
      key: itemKey(item),
      item,
      section: 'top' as const,
    }))
    return {
      top,
      low: [],
      foldCount: 0,
      visible: top.map((row) => ({
        type: 'row' as const,
        key: row.key,
        item: row.item,
        section: 'top' as const,
      })),
    }
  }
  const top: SettleRow<T>[] = []
  const low: SettleRow<T>[] = []
  for (const item of items) {
    const key = itemKey(item)
    if (sunkKeys.has(key)) low.push({ key, item, section: 'low' })
    else top.push({ key, item, section: 'top' })
  }
  const fold = mode === 'fold' && low.length > 0
  const visible: SettleVisibleRow<T>[] = [
    ...top.map((row) => ({
      type: 'row' as const,
      key: row.key,
      item: row.item,
      section: 'top' as const,
    })),
  ]
  if (fold) {
    visible.push({
      type: 'fold',
      key: FOLD_ROW_KEY,
      count: low.length,
    })
  }
  if (!fold || open) {
    visible.push(
      ...low.map((row) => ({
        type: 'row' as const,
        key: row.key,
        item: row.item,
        section: 'low' as const,
      })),
    )
  }
  return {
    top,
    low,
    foldCount: fold ? low.length : 0,
    visible,
  }
}
