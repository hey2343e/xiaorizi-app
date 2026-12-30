import { describe, expect, it } from 'vitest'
import {
  FOLD_ROW_KEY,
  createPressTracker,
  arrangeSettleRows,
  doneSignature,
  signatureKeys,
} from './settleList'

interface Item {
  id: string
  done: boolean
}

const items: Item[] = [
  { id: 'a', done: false },
  { id: 'b', done: true },
  { id: 'c', done: false },
  { id: 'd', done: true },
]
const itemKey = (item: Item): string => item.id
const done = (item: Item): boolean => item.done

describe('做完的放哪：排序和分组', () => {
  it('收成一行：上面是没做完的，下面是做完的；关着只多一行，点开按原来的顺序排在下面', () => {
    const sunkKeys = new Set(['b', 'd'])
    const closed = arrangeSettleRows({
      items,
      itemKey,
      done,
      mode: 'fold',
      sunkKeys,
      open: false,
    })
    expect(closed.top.map((row) => row.key)).toEqual(['a', 'c'])
    expect(closed.low.map((row) => row.key)).toEqual(['b', 'd'])
    expect(closed.foldCount).toBe(2)
    expect(closed.visible.map((row) => row.key)).toEqual([
      'a',
      'c',
      FOLD_ROW_KEY,
    ])

    const open = arrangeSettleRows({
      items,
      itemKey,
      done,
      mode: 'fold',
      sunkKeys,
      open: true,
    })
    expect(open.visible.map((row) => row.key)).toEqual([
      'a',
      'c',
      FOLD_ROW_KEY,
      'b',
      'd',
    ])
    expect(open.visible[2]).toMatchObject({ type: 'fold', count: 2 })
  })

  it('排到下面：上下两堆都按原来的顺序，没有收起来那一行', () => {
    const result = arrangeSettleRows({
      items,
      itemKey,
      done,
      mode: 'sink',
      sunkKeys: new Set(['d', 'b']),
      open: false,
    })
    expect(result.top.map((row) => row.key)).toEqual(['a', 'c'])
    expect(result.low.map((row) => row.key)).toEqual(['b', 'd'])
    expect(result.foldCount).toBe(0)
    expect(result.visible.map((row) => row.key)).toEqual([
      'a',
      'c',
      'b',
      'd',
    ])
  })

  it('留在原处：不排序、没有「做完的」那一行，已沉下去的也不算', () => {
    const result = arrangeSettleRows({
      items,
      itemKey,
      done,
      mode: 'stay',
      sunkKeys: new Set(['b', 'd']),
      open: true,
    })
    expect(result.top.map((row) => row.key)).toEqual(['a', 'b', 'c', 'd'])
    expect(result.low).toEqual([])
    expect(result.foldCount).toBe(0)
    expect(result.visible.map((row) => row.key)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('全做完只剩「做完的 N 个」一行；一个都没做完没有这一行；展开时新做完的按原顺序插进去', () => {
    const allDone = items.map((item) => ({ ...item, done: true }))
    const all = arrangeSettleRows({
      items: allDone,
      itemKey,
      done,
      mode: 'fold',
      sunkKeys: new Set(['a', 'b', 'c', 'd']),
      open: false,
    })
    expect(all.top).toEqual([])
    expect(all.foldCount).toBe(4)
    expect(all.visible.map((row) => row.key)).toEqual([FOLD_ROW_KEY])

    const none = arrangeSettleRows({
      items: items.map((item) => ({ ...item, done: false })),
      itemKey,
      done,
      mode: 'fold',
      sunkKeys: new Set(),
      open: true,
    })
    expect(none.foldCount).toBe(0)
    expect(none.visible.map((row) => row.key)).toEqual(['a', 'b', 'c', 'd'])
    expect(none.visible.some((row) => row.type === 'fold')).toBe(false)

    // 原来做完的是 d，后来又做完 a：排进展开的里面时仍按时间的顺序 a、d
    const later = [
      { id: 'a', done: true },
      { id: 'b', done: false },
      { id: 'c', done: false },
      { id: 'd', done: true },
    ]
    const added = arrangeSettleRows({
      items: later,
      itemKey,
      done,
      mode: 'fold',
      sunkKeys: new Set(['a', 'd']),
      open: true,
    })
    expect(added.low.map((row) => row.key)).toEqual(['a', 'd'])
    expect(added.visible.map((row) => row.key)).toEqual([
      'b',
      'c',
      FOLD_ROW_KEY,
      'a',
      'd',
    ])
  })

  it('记录已沉下去的键：只记做完的，分开记不串，空的没有键', () => {
    expect(doneSignature(items, itemKey, done)).toBe(
      `b\u0000d`,
    )
    expect([...signatureKeys(doneSignature(items, itemKey, done))]).toEqual([
      'b',
      'd',
    ])
    expect([...signatureKeys('')]).toEqual([])
    expect(doneSignature([], itemKey, done)).toBe('')
  })
})

describe('按住状态：换种取消方式、多指、失焦都能放开', () => {
  it('只有 touchcancel 没有 pointercancel 也能放开；一根手指放开另一根还按着；失焦全放开', () => {
    const tracker = createPressTracker()
    expect(tracker.held()).toBe(false)
    tracker.down('touch', 1)
    tracker.down('touch', 2)
    expect(tracker.held()).toBe(true)
    expect(tracker.up('touch', 1)).toBe(true)
    expect(tracker.held()).toBe(true)
    expect(tracker.up('touch', 2)).toBe(true)
    expect(tracker.held()).toBe(false)
    expect(tracker.up('touch', 2)).toBe(false)

    tracker.down('pointer', 7)
    tracker.down('touch', 9)
    expect(tracker.releaseAll()).toBe(true)
    expect(tracker.held()).toBe(false)
    expect(tracker.releaseAll()).toBe(false)
  })
})
