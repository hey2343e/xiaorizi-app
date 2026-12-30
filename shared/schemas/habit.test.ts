import { describe, expect, it } from 'vitest'
import {
  HABIT_MAX_COUNT,
  HABIT_NAME_MAX_LENGTH,
  habitCheckinSchema,
  habitCreateSchema,
  habitNameSchema,
  habitOrderSchema,
  habitPatchSchema,
} from './habit.ts'

describe('习惯校验规则', () => {
  it('上限和名字长度是固定的常量', () => {
    expect(HABIT_MAX_COUNT).toBe(10)
    expect(HABIT_NAME_MAX_LENGTH).toBe(20)
  })

  it('名字去首尾空白后 1 到 20 个字，表情算一个字，不能换行', () => {
    expect(habitNameSchema.parse('  背单词  ')).toBe('背单词')
    expect(habitNameSchema.safeParse('a'.repeat(20)).success).toBe(true)
    expect(habitNameSchema.safeParse('a'.repeat(21)).success).toBe(false)
    expect(habitNameSchema.safeParse('😀'.repeat(20)).success).toBe(true)
    const tooManyEmoji = habitNameSchema.safeParse('😀'.repeat(21))
    expect(tooManyEmoji.success).toBe(false)
    if (!tooManyEmoji.success) {
      expect(tooManyEmoji.error.issues[0]?.message).toBe('名字最多 20 个字')
    }
    expect(habitNameSchema.safeParse('   ').success).toBe(false)
    if (!habitNameSchema.safeParse('   ').success) {
      const empty = habitNameSchema.safeParse('   ')
      expect(
        empty.success ? '' : empty.error.issues[0]?.message,
      ).toBe('写个名字吧')
    }
    const newline = habitNameSchema.safeParse('第一行\n第二行')
    expect(newline.success).toBe(false)
    if (!newline.success) {
      expect(newline.error.issues[0]?.message).toBe('名字不能换行')
    }
    expect(habitNameSchema.safeParse('第一行\r第二行').success).toBe(false)
  })

  it('新建要 UUID 编号，多余字段拒绝', () => {
    const id = '550e8400-e29b-41d4-a716-446655440000'
    expect(
      habitCreateSchema.safeParse({
        id,
        name: '背单词',
      }).success,
    ).toBe(true)
    expect(
      habitCreateSchema.safeParse({ id: 'not-uuid', name: '背单词' }).success,
    ).toBe(false)
    expect(
      habitCreateSchema.safeParse({
        id,
        name: '背单词',
        status: 'paused',
      }).success,
    ).toBe(false)
  })

  it('修改至少改一样，排序要 ids 数组，打卡要 done 和 today', () => {
    expect(habitPatchSchema.safeParse({}).success).toBe(false)
    expect(habitPatchSchema.safeParse({ name: '跑步' }).success).toBe(true)
    expect(habitPatchSchema.safeParse({ status: 'paused' }).success).toBe(true)
    expect(habitPatchSchema.safeParse({ status: 'deleted' }).success).toBe(
      false,
    )
    expect(habitOrderSchema.safeParse({ ids: [] }).success).toBe(true)
    expect(habitOrderSchema.safeParse({ ids: ['a'] }).success).toBe(true)
    expect(habitOrderSchema.safeParse({ ids: [1] }).success).toBe(false)
    expect(
      habitCheckinSchema.safeParse({ done: true, today: '2026-12-15' })
        .success,
    ).toBe(true)
    expect(
      habitCheckinSchema.safeParse({ done: 'yes', today: '2026-12-15' })
        .success,
    ).toBe(false)
    expect(habitCheckinSchema.safeParse({ done: true }).success).toBe(false)
  })
})
