import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NOTE_MAX_CHARS } from './logTypes'
import { createNoteController } from './noteController'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function setup(initial: string | null = null) {
  const calls: Array<string | null> = []
  const controller = createNoteController({
    value: initial,
    onChange: (next) => calls.push(next),
    debounceMs: 600,
  })
  return { calls, controller }
}

describe('备注：停下来才交，正在打字时外面变了不盖掉', () => {
  it('外面给了新值而没在打字时，跟着换', () => {
    const { controller } = setup('旧的')
    const seen: string[] = []
    controller.subscribe(() => seen.push(controller.getDraft()))
    controller.syncValue('外面改的')
    expect(controller.getDraft()).toBe('外面改的')
    expect(seen).toEqual(['外面改的'])
    controller.syncValue(null)
    expect(controller.getDraft()).toBe('')
  })

  it('打字后等 600 毫秒才告诉外面；空字符串交 null', () => {
    const { calls, controller } = setup('旧')
    controller.focus()
    controller.input('新写的')
    expect(controller.getDraft()).toBe('新写的')
    vi.advanceTimersByTime(599)
    expect(calls).toEqual([])
    vi.advanceTimersByTime(1)
    expect(calls).toEqual(['新写的'])

    controller.input('')
    vi.advanceTimersByTime(600)
    expect(calls).toEqual(['新写的', null])
  })

  it('离开输入框立刻交出去，不等 600 毫秒', () => {
    const { calls, controller } = setup()
    controller.focus()
    controller.input('离开时交')
    controller.blur()
    expect(calls).toEqual(['离开时交'])
    vi.advanceTimersByTime(1000)
    expect(calls).toEqual(['离开时交'])
  })

  it('正在打字时外面的值变了，草稿不被盖掉，最后交的还是草稿', () => {
    const { calls, controller } = setup('原来')
    controller.focus()
    controller.input('我正在打字')
    controller.syncValue('外面改了')
    expect(controller.getDraft()).toBe('我正在打字')
    vi.advanceTimersByTime(600)
    expect(calls).toEqual(['我正在打字'])
    expect(controller.getDraft()).toBe('我正在打字')
    controller.blur()
    expect(calls).toEqual(['我正在打字'])
  })

  it('只是聚焦还没打字时，外面的值仍能换进来', () => {
    const { controller } = setup('原来')
    controller.focus()
    controller.syncValue('外面')
    expect(controller.getDraft()).toBe('外面')
  })

  it('卸载时把没交出去的字交出去，而且只交一次', () => {
    const { calls, controller } = setup('原来')
    controller.focus()
    controller.input('还没到 600 毫秒')
    controller.destroy()
    expect(calls).toEqual(['还没到 600 毫秒'])
    vi.advanceTimersByTime(2000)
    expect(calls).toEqual(['还没到 600 毫秒'])
  })

  it('没有改动就卸载不重复交', () => {
    const { calls, controller } = setup('原来')
    controller.destroy()
    expect(calls).toEqual([])
  })

  it('最多 200 个字', () => {
    const { controller } = setup()
    controller.focus()
    controller.input('字'.repeat(NOTE_MAX_CHARS + 10))
    expect(controller.getDraft().length).toBe(NOTE_MAX_CHARS)
    controller.input('😀'.repeat(NOTE_MAX_CHARS + 3))
    expect(Array.from(controller.getDraft())).toHaveLength(NOTE_MAX_CHARS)
  })
})
