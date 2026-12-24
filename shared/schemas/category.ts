import { z } from 'zod'

/** 02 第 2.5 节的 12 种分类颜色名。 */
export const CATEGORY_COLORS = [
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

export type CategoryColor = (typeof CATEGORY_COLORS)[number]

export const CATEGORY_NAME_MAX_LENGTH = 10
export const CATEGORY_MAX_COUNT = 30

export const categoryColorSchema = z.enum(CATEGORY_COLORS, {
  message: '颜色不在可选范围里',
})

export function normalizeCategoryName(raw: string): string {
  return raw.trim()
}

/** 分类接口返回的一个分类。 */
export interface CategoryDto {
  id: string
  name: string
  color: CategoryColor
  isDefault: boolean
  eventCount: number
}

/** 分类名：去首尾空格后 1 到 10 个字，不能有换行。 */
export const categoryNameSchema = z
  .string()
  .superRefine((value, ctx) => {
    if (/[\r\n]/.test(value)) {
      ctx.addIssue({ code: 'custom', message: '名字不能换行' })
      return
    }
    const trimmed = normalizeCategoryName(value)
    if (trimmed.length === 0) {
      ctx.addIssue({ code: 'custom', message: '写个名字吧' })
      return
    }
    if (trimmed.length > CATEGORY_NAME_MAX_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        message: `名字最多 ${CATEGORY_NAME_MAX_LENGTH} 个字`,
      })
    }
  })
  .transform(normalizeCategoryName)

export interface PresetCategory {
  name: string
  color: CategoryColor
  isDefault: boolean
}

/** 8 个预设分类，顺序和颜色见 docs/02 第 2.5 节与 docs/01「分类」。 */
export const CATEGORY_PRESETS: readonly PresetCategory[] = [
  { name: '学习', color: 'blue', isDefault: false },
  { name: '课程', color: 'green', isDefault: false },
  { name: '作业考试', color: 'orange', isDefault: false },
  { name: '生活', color: 'amber', isDefault: false },
  { name: '运动', color: 'teal', isDefault: false },
  { name: '娱乐', color: 'pink', isDefault: false },
  { name: '社交', color: 'purple', isDefault: false },
  { name: '其他', color: 'gray', isDefault: true },
] as const

export const categoryCreateSchema = z
  .object({
    name: categoryNameSchema,
    color: categoryColorSchema,
  })
  .strict()

export const categoryPatchSchema = z
  .object({
    name: categoryNameSchema.optional(),
    color: categoryColorSchema.optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.color !== undefined, {
    message: '至少要改名字或颜色',
  })

export type CategoryCreateInput = z.input<typeof categoryCreateSchema>
export type CategoryPatchInput = z.input<typeof categoryPatchSchema>
