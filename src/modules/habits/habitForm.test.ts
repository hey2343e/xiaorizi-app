import { describe, expect, it } from 'vitest'
import {
  HABIT_NAME_MAX_LENGTH,
  countHabitNameChars,
  duplicateHabitMessage,
} from '../../../shared/schemas/habit.ts'
import {
  HABIT_NAME_TOO_LONG_MESSAGE,
  clampHabitNameInput,
  habitNameError,
  habitStreak,
  isHabitDirty,
} from './habitForm.ts'

describe('习惯名字：按码点数字数和截断', () => {
  it('一个表情算一个字：20 个表情能打进去，第 21 个打不进并提示', () => {
    const twenty = '😀'.repeat(20)
    expect(countHabitNameChars(twenty)).toBe(HABIT_NAME_MAX_LENGTH)
    expect(clampHabitNameInput(twenty)).toEqual({
      value: twenty,
      overLimit: false,
    })
    expect(habitNameError(twenty, [])).toBeUndefined()

    const twentyOne = '😀'.repeat(21)
    const clamped = clampHabitNameInput(twentyOne)
    expect(clamped.overLimit).toBe(true)
    expect(clamped.value).toBe(twenty)
    expect(countHabitNameChars(clamped.value)).toBe(20)
    expect(habitNameError(twentyOne, [])).toBe(
      HABIT_NAME_TOO_LONG_MESSAGE,
    )
    expect(HABIT_NAME_TOO_LONG_MESSAGE).toBe('名字最多 20 个字')
  })

  it('前面有空格时先去掉前导空格再数、再截：粘 21 个字留下 20 个', () => {
    const raw = `   ${'字'.repeat(21)}`
    const clamped = clampHabitNameInput(raw)
    expect(clamped.overLimit).toBe(true)
    expect(clamped.value).toBe('字'.repeat(20))
    expect(countHabitNameChars(clamped.value)).toBe(20)
  })

  it('中文同样按字数算：20 个能过，21 个提示超长', () => {
    const twenty = '字'.repeat(20)
    expect(habitNameError(twenty, [])).toBeUndefined()
    expect(habitNameError('字'.repeat(21), [])).toBe('名字最多 20 个字')
  })

  it('空、只有空格、换行都用共享 schema 的提示', () => {
    expect(habitNameError('', [])).toBe('写个名字吧')
    expect(habitNameError('   ', [])).toBe('写个名字吧')
    expect(habitNameError('背\n单词', [])).toBe('名字不能换行')
  })
})

describe('习惯重名：暂停的也算，自己原来的能过，前后空格不算', () => {
  const habits = [
    { id: 'h1', name: '背单词' },
    { id: 'h2', name: '阅读' },
    { id: 'h3', name: '练字' },
  ]

  it('重名提示用 shared/schemas/habit.ts 的话', () => {
    expect(habitNameError('阅读', habits)).toBe(
      duplicateHabitMessage('阅读'),
    )
    expect(habitNameError('  阅读  ', habits)).toBe(
      duplicateHabitMessage('阅读'),
    )
  })

  it('改名改回自己原来的名字、带前后空格也能过', () => {
    expect(habitNameError('背单词', habits, 'h1')).toBeUndefined()
    expect(habitNameError(' 背单词 ', habits, 'h1')).toBeUndefined()
  })

  it('新建时前后空格去掉后和已有的一样也算重名', () => {
    expect(habitNameError(' 练字 ', habits, null)).toBe(
      duplicateHabitMessage('练字'),
    )
  })
})

describe('有没有改过', () => {
  it('新建写了字才算改过；改名、暂停开关都算改过', () => {
    expect(isHabitDirty({ habit: null, name: '  ', paused: false })).toBe(
      false,
    )
    expect(isHabitDirty({ habit: null, name: '跑步', paused: false })).toBe(
      true,
    )
    const habit = {
      id: 'h1',
      name: '背单词',
      status: 'active' as const,
      dates: [],
      recent: [],
    }
    expect(
      isHabitDirty({ habit, name: ' 背单词 ', paused: false }),
    ).toBe(false)
    expect(isHabitDirty({ habit, name: '看书', paused: false })).toBe(true)
    expect(isHabitDirty({ habit, name: '背单词', paused: true })).toBe(true)
  })
})

describe('连续天数在手机上算', () => {
  it('打卡日期一改，连续天数立刻跟着变', () => {
    const today = '2026-12-28'
    expect(habitStreak({ dates: [] }, today)).toEqual({
      current: 0,
      longest: 0,
    })
    expect(
      habitStreak(
        { dates: ['2026-12-26', '2026-12-27', '2026-12-28'] },
        today,
      ),
    ).toEqual({ current: 3, longest: 3 })
  })
})
