import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStepperHold } from './stepperHold'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function setup(
  options: Partial<{ value: number; min: number; max: number }> = {},
) {
  const calls: number[] = []
  const hold = createStepperHold({
    value: options.value ?? 5,
    min: options.min ?? 1,
    max: options.max ?? 10,
    onChange: (value) => calls.push(value),
  })
  return { calls, hold }
}

describe('加减数字的按住连变', () => {
  it('点一下差 1；键盘的点一下也差 1', () => {
    const { calls, hold } = setup()
    hold.click(1)
    hold.click(-1)
    expect(calls).toEqual([6, 5])
  })

  it('按住先差 1，420 毫秒后开始连着变，每 90 毫秒一下', () => {
    const { calls, hold } = setup()
    hold.start(1)
    expect(calls).toEqual([6])
    vi.advanceTimersByTime(419)
    expect(calls).toEqual([6])
    vi.advanceTimersByTime(1)
    expect(calls).toEqual([6, 7])
    vi.advanceTimersByTime(90)
    expect(calls).toEqual([6, 7, 8])
    vi.advanceTimersByTime(90)
    expect(calls).toEqual([6, 7, 8, 9])
  })

  it('松手立刻停', () => {
    const { calls, hold } = setup()
    hold.start(1)
    vi.advanceTimersByTime(420)
    expect(calls).toEqual([6, 7])
    hold.release()
    vi.advanceTimersByTime(1000)
    expect(calls).toEqual([6, 7])
    expect(hold.isHolding()).toBe(false)
  })

  it('手指移开也停', () => {
    const { calls, hold } = setup()
    hold.start(1)
    vi.advanceTimersByTime(420)
    const before = calls.length
    hold.leave()
    vi.advanceTimersByTime(1000)
    expect(calls.length).toBe(before)
  })

  it('失去焦点也停', () => {
    const { calls, hold } = setup()
    hold.start(1)
    vi.advanceTimersByTime(420)
    const before = calls.length
    hold.blur()
    vi.advanceTimersByTime(1000)
    expect(calls.length).toBe(before)
  })

  it('切到后台也停', () => {
    const { calls, hold } = setup()
    hold.start(1)
    vi.advanceTimersByTime(420)
    const before = calls.length
    hold.hide()
    vi.advanceTimersByTime(1000)
    expect(calls.length).toBe(before)
  })

  it('到头停住，不再往下变', () => {
    const { calls, hold } = setup({ value: 9, max: 10 })
    hold.start(1)
    expect(calls).toEqual([10])
    vi.advanceTimersByTime(2000)
    expect(calls).toEqual([10])
    expect(hold.isHolding()).toBe(false)

    const { calls: atMax, hold: atTop } = setup({ value: 10, max: 10 })
    atTop.start(1)
    vi.advanceTimersByTime(1000)
    expect(atMax).toEqual([])
    expect(atTop.isHolding()).toBe(false)
  })

  it('到头反方向能回去；外面改值后从新值算起', () => {
    const { calls, hold } = setup({ value: 10, max: 10 })
    hold.start(-1)
    expect(calls).toEqual([9])
    hold.release()
    hold.syncValue(1)
    hold.click(1)
    expect(calls).toEqual([9, 2])
  })

  it('卸载时停掉定时器', () => {
    const { calls, hold } = setup()
    hold.start(1)
    hold.destroy()
    vi.advanceTimersByTime(1000)
    expect(calls).toEqual([6])
  })
})
