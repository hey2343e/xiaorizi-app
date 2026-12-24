import { describe, expect, it } from 'vitest'
import type { CategoryDto } from '../../../shared/schemas/index.ts'
import {
  categoryNameError,
  defaultCategoryColor,
  duplicateCategoryName,
  findDuplicateCategory,
  isCategoryDirty,
} from './categoryForm.ts'

function category(
  id: string,
  name: string,
  color: CategoryDto['color'],
): CategoryDto {
  return { id, name, color, isDefault: id === 'other', eventCount: 0 }
}

const PRESETS: CategoryDto[] = [
  category('study', '学习', 'blue'),
  category('course', '课程', 'green'),
  category('homework', '作业考试', 'orange'),
  category('life', '生活', 'amber'),
  category('sport', '运动', 'teal'),
  category('fun', '娱乐', 'pink'),
  category('social', '社交', 'purple'),
  category('other', '其他', 'gray'),
]

describe('默认颜色', () => {
  it('新建时选第一个还没用过的颜色', () => {
    expect(defaultCategoryColor([])).toBe('blue')
    expect(defaultCategoryColor(PRESETS)).toBe('sky')
    expect(
      defaultCategoryColor([
        ...PRESETS,
        category('extra', '兼职', 'sky'),
      ]),
    ).toBe('lime')
  })

  it('12 种都用过时选第一个「蓝」', () => {
    const all = (
      [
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
      ] as const
    ).map((color, index) => category(`c${index}`, `分类${index}`, color))
    expect(defaultCategoryColor(all)).toBe('blue')
  })
})

describe('重名', () => {
  it('前后空格不算，去空格后和别的分类重名', () => {
    expect(categoryNameError('  学习  ', PRESETS)).toBe(
      duplicateCategoryName('学习'),
    )
    expect(findDuplicateCategory(PRESETS, ' 学习 ')?.id).toBe('study')
  })

  it('改成自己原来的名字不算重名，改成别人的名字才算', () => {
    const study = PRESETS[0]
    expect(categoryNameError(' 学习 ', PRESETS, study.id)).toBeUndefined()
    expect(findDuplicateCategory(PRESETS, '学习', study.id)).toBeUndefined()
    expect(categoryNameError(' 课程 ', PRESETS, study.id)).toBe(
      duplicateCategoryName('课程'),
    )
  })

  it('空名字、只有空格、超过 10 个字、换行都不行', () => {
    expect(categoryNameError('', PRESETS)).toBe('写个名字吧')
    expect(categoryNameError('   ', PRESETS)).toBe('写个名字吧')
    expect(categoryNameError('0123456789', PRESETS)).toBeUndefined()
    expect(categoryNameError('01234567890', PRESETS)).toBe('名字最多 10 个字')
    expect(categoryNameError('第一行\n第二行', PRESETS)).toBe('名字不能换行')
  })
})

describe('有没有改过', () => {
  const study = PRESETS[0]
  const other = PRESETS[7]

  it('新建：没动过、只输入空格不算改过；名字或颜色改了算', () => {
    expect(
      isCategoryDirty({
        category: null,
        name: '',
        color: 'sky',
        defaultColor: 'sky',
      }),
    ).toBe(false)
    expect(
      isCategoryDirty({
        category: null,
        name: '   ',
        color: 'sky',
        defaultColor: 'sky',
      }),
    ).toBe(false)
    expect(
      isCategoryDirty({
        category: null,
        name: '兼职',
        color: 'sky',
        defaultColor: 'sky',
      }),
    ).toBe(true)
    expect(
      isCategoryDirty({
        category: null,
        name: '',
        color: 'red',
        defaultColor: 'sky',
      }),
    ).toBe(true)
  })

  it('改分类：名字（去空格）和颜色都没变不算；改名或改色算', () => {
    expect(
      isCategoryDirty({
        category: study,
        name: '学习',
        color: 'blue',
        defaultColor: 'sky',
      }),
    ).toBe(false)
    expect(
      isCategoryDirty({
        category: study,
        name: ' 学习 ',
        color: 'blue',
        defaultColor: 'sky',
      }),
    ).toBe(false)
    expect(
      isCategoryDirty({
        category: study,
        name: '读书',
        color: 'blue',
        defaultColor: 'sky',
      }),
    ).toBe(true)
    expect(
      isCategoryDirty({
        category: study,
        name: '学习',
        color: 'red',
        defaultColor: 'sky',
      }),
    ).toBe(true)
    expect(
      isCategoryDirty({
        category: other,
        name: '其他',
        color: 'gray',
        defaultColor: 'sky',
      }),
    ).toBe(false)
  })
})
