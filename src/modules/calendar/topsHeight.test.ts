import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TOPS_HEIGHT } from '../../design/assets/topsPull'
import {
  TOPS_HEIGHT_KEYS,
  defaultTopsHeight,
  loadTopsHeight,
  parseTopsHeight,
  saveTopsHeight,
} from './topsHeight'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('最上面那几条拉到多高', () => {
  it('日视图第一次三条，周视图第一次全露', () => {
    expect(defaultTopsHeight('day')).toBe(DEFAULT_TOPS_HEIGHT)
    expect(defaultTopsHeight('day')).toBe(124)
    expect(defaultTopsHeight('week')).toBeNull()
  })

  it('null 和没存过分开：存过的 null 是全露', () => {
    expect(parseTopsHeight('null', DEFAULT_TOPS_HEIGHT)).toBeNull()
    expect(parseTopsHeight(null, DEFAULT_TOPS_HEIGHT)).toBe(
      DEFAULT_TOPS_HEIGHT,
    )
    expect(parseTopsHeight(undefined, null)).toBeNull()
  })

  it('只认非负整数；坏值当没存过', () => {
    expect(parseTopsHeight('0', 124)).toBe(0)
    expect(parseTopsHeight('124', null)).toBe(124)
    for (const bad of [
      '',
      ' ',
      'abc',
      '-1',
      '1.5',
      'NaN',
      'Infinity',
      '1e3',
      'null ',
    ]) {
      expect(parseTopsHeight(bad, 124)).toBe(124)
      expect(parseTopsHeight(bad, null)).toBeNull()
    }
  })

  it('日和周用不同的键，互不影响', () => {
    expect(TOPS_HEIGHT_KEYS.day).not.toBe(TOPS_HEIGHT_KEYS.week)
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
    })
    expect(loadTopsHeight('day')).toBe(124)
    expect(loadTopsHeight('week')).toBeNull()
    saveTopsHeight('day', null)
    saveTopsHeight('week', 80)
    expect(store.get(TOPS_HEIGHT_KEYS.day)).toBe('null')
    expect(store.get(TOPS_HEIGHT_KEYS.week)).toBe('80')
    expect(loadTopsHeight('day')).toBeNull()
    expect(loadTopsHeight('week')).toBe(80)
  })

  it('坏的存值当没存过；存不了也不报错', () => {
    const store = new Map<string, string>([
      [TOPS_HEIGHT_KEYS.day, 'bad'],
      [TOPS_HEIGHT_KEYS.week, '-3'],
    ])
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: () => {
        throw new Error('存不了')
      },
    })
    expect(loadTopsHeight('day')).toBe(124)
    expect(loadTopsHeight('week')).toBeNull()
    expect(() => saveTopsHeight('day', 60)).not.toThrow()
  })

  it('localStorage 抛错时用默认值', () => {
    // 先把上一次「存不了」留在内存里的值清掉
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
    })
    saveTopsHeight('day', 124)
    saveTopsHeight('week', null)
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('读不了')
      },
    })
    expect(loadTopsHeight('day')).toBe(124)
    expect(loadTopsHeight('week')).toBeNull()
  })
})
