// 分类表单的纯逻辑：默认颜色、重名校验、有没有改过。
import {
  CATEGORY_COLORS,
  CATEGORY_NAME_MAX_LENGTH,
  normalizeCategoryName,
} from '../../../shared/schemas/index.ts'
import type { CategoryColor, CategoryDto } from '../../../shared/schemas/index.ts'

/** 12 种分类颜色的显示名。 */
export const CATEGORY_COLOR_LABELS: Record<CategoryColor, string> = {
  blue: '蓝',
  sky: '天蓝',
  teal: '青',
  green: '绿',
  lime: '黄绿',
  amber: '琥珀',
  orange: '橙',
  red: '红',
  pink: '粉',
  purple: '紫',
  indigo: '靛',
  gray: '灰',
}

/** 新建分类的默认颜色：第一个还没用过的；12 种都用过就用第一个「蓝」。 */
export function defaultCategoryColor(
  categories: readonly Pick<CategoryDto, 'color'>[],
): CategoryColor {
  const used = new Set<CategoryColor>(categories.map((category) => category.color))
  return CATEGORY_COLORS.find((color) => !used.has(color)) ?? CATEGORY_COLORS[0]
}

export function duplicateCategoryName(name: string): string {
  return `已经有「${name}」了，换一个`
}

/** 找重名的分类；改成自己原来的名字不算重名。 */
export function findDuplicateCategory(
  categories: readonly Pick<CategoryDto, 'id' | 'name'>[],
  rawName: string,
  editingId?: string | null,
): Pick<CategoryDto, 'id' | 'name'> | undefined {
  const trimmed = normalizeCategoryName(rawName)
  if (trimmed.length === 0) return undefined
  return categories.find(
    (category) =>
      category.id !== editingId &&
      normalizeCategoryName(category.name) === trimmed,
  )
}

/** 检查分类名：空、换行、超长、重名。前后空格不算。 */
export function categoryNameError(
  rawName: string,
  categories: readonly Pick<CategoryDto, 'id' | 'name'>[],
  editingId?: string | null,
): string | undefined {
  if (/[\r\n]/.test(rawName)) return '名字不能换行'
  const trimmed = normalizeCategoryName(rawName)
  if (trimmed.length === 0) return '写个名字吧'
  if (trimmed.length > CATEGORY_NAME_MAX_LENGTH) {
    return `名字最多 ${CATEGORY_NAME_MAX_LENGTH} 个字`
  }
  if (findDuplicateCategory(categories, rawName, editingId)) {
    return duplicateCategoryName(trimmed)
  }
  return undefined
}

/** 有没有改过：新建看名字和颜色是否动过；改分类看名字（去空格）或颜色是否变了。 */
export function isCategoryDirty(input: {
  category: Pick<CategoryDto, 'name' | 'color'> | null
  name: string
  color: CategoryColor
  defaultColor: CategoryColor
}): boolean {
  const trimmed = normalizeCategoryName(input.name)
  if (!input.category) {
    return trimmed.length > 0 || input.color !== input.defaultColor
  }
  return (
    trimmed !== normalizeCategoryName(input.category.name) ||
    input.color !== input.category.color
  )
}
