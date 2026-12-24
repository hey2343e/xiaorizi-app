import { version as uuidVersion, validate as uuidValidate } from 'uuid'
import { afterEach, describe, expect, it } from 'vitest'
import { nowIso, resetClock, setClock } from './clock.ts'
import { newUuidV7, resetUuidV7State } from './id.ts'

afterEach(() => {
  resetClock()
  resetUuidV7State()
})

describe('clock', () => {
  it('可以替换当前时间并在重置后恢复真实时间', () => {
    setClock(() => Date.UTC(2026, 11, 15, 7, 30, 0))
    expect(nowIso()).toBe('2026-12-15T07:30:00.000Z')
    resetClock()
    expect(nowIso()).not.toBe('2026-12-15T07:30:00.000Z')
  })
})

describe('UUIDv7', () => {
  it('版本为 7，同一毫秒内严格递增', () => {
    setClock(() => 1_798_000_000_000)
    resetUuidV7State()
    const ids = Array.from({ length: 20 }, () => newUuidV7())
    for (const id of ids) {
      expect(uuidValidate(id)).toBe(true)
      expect(uuidVersion(id)).toBe(7)
    }
    const sorted = [...ids].sort()
    expect(ids).toEqual(sorted)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('时间推进后生成更大的 UUIDv7，时间戳来自 clock', () => {
    resetUuidV7State()
    setClock(() => 1_798_000_000_000)
    const first = newUuidV7()
    setClock(() => 1_798_000_000_001)
    const second = newUuidV7()
    expect(first < second).toBe(true)
    const timestampHex = (id: string) => id.slice(0, 8) + id.slice(9, 13)
    const firstMs = Number.parseInt(timestampHex(first), 16)
    const secondMs = Number.parseInt(timestampHex(second), 16)
    expect(secondMs).toBeGreaterThan(firstMs)
    expect(secondMs - firstMs).toBe(1)
  })
})
