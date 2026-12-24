import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  STICKY_NOTE_FLAT_KEY,
  loadNoteFlat,
  parseNoteFlat,
  saveNoteFlat,
} from './stickyNotePref'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('粘住便利贴的角：读写', () => {
  it('只有 1 算开，坏值都是关', () => {
    expect(parseNoteFlat('1')).toBe(true)
    for (const bad of [null, '', '0', 'true', '2', '{}', 'on']) {
      expect(parseNoteFlat(bad)).toBe(false)
    }
  })

  it('保存后能读回', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
    })
    expect(loadNoteFlat()).toBe(false)
    saveNoteFlat(true)
    expect(store.get(STICKY_NOTE_FLAT_KEY)).toBe('1')
    expect(loadNoteFlat()).toBe(true)
    saveNoteFlat(false)
    expect(store.get(STICKY_NOTE_FLAT_KEY)).toBe('0')
    expect(loadNoteFlat()).toBe(false)
  })

  it('存了坏值时读出来是关', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => 'oops',
      setItem: () => undefined,
    })
    expect(loadNoteFlat()).toBe(false)
  })

  it('存储不可用时读取是关、写入不报错', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('storage blocked')
      },
      setItem: () => {
        throw new Error('storage blocked')
      },
    })
    expect(loadNoteFlat()).toBe(false)
    expect(() => saveNoteFlat(true)).not.toThrow()
  })
})
