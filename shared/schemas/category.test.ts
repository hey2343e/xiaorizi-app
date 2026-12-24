import { describe, expect, it } from 'vitest'
import {
  CATEGORY_COLORS,
  CATEGORY_PRESETS,
  categoryColorSchema,
  categoryNameSchema,
} from './category.ts'

describe('分类校验与预设', () => {
  it('12 种颜色名和顺序固定', () => {
    expect(CATEGORY_COLORS).toEqual([
      'blue',
      'sky',
      'teal',
      'green',
      'lime',
      'amber',
      'orange',
      'red',
      'pink',
      'purple',
      'indigo',
      'gray',
    ])
    expect(categoryColorSchema.safeParse('blue').success).toBe(true)
    expect(categoryColorSchema.safeParse('black').success).toBe(false)
  })

  it('8 个预设的名称、颜色和顺序', () => {
    expect(CATEGORY_PRESETS).toEqual([
      { name: '学习', color: 'blue', isDefault: false },
      { name: '课程', color: 'green', isDefault: false },
      { name: '作业考试', color: 'orange', isDefault: false },
      { name: '生活', color: 'amber', isDefault: false },
      { name: '运动', color: 'teal', isDefault: false },
      { name: '娱乐', color: 'pink', isDefault: false },
      { name: '社交', color: 'purple', isDefault: false },
      { name: '其他', color: 'gray', isDefault: true },
    ])
  })

  it('名字去首尾空白后 1 到 10 个字，不能换行', () => {
    expect(categoryNameSchema.parse('  学习  ')).toBe('学习')
    expect(categoryNameSchema.safeParse('a'.repeat(10)).success).toBe(true)
    expect(categoryNameSchema.safeParse('a'.repeat(11)).success).toBe(false)
    expect(categoryNameSchema.safeParse('   ').success).toBe(false)
    expect(categoryNameSchema.safeParse('第一行\n第二行').success).toBe(false)
  })
})
