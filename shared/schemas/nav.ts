import { z } from 'zod'
import { asArray } from './parse.ts'

export const NAV_MODULE_IDS = [
  'today',
  'calendar',
  'study',
  'period',
  'friends',
  'me',
] as const
export type NavModuleId = (typeof NAV_MODULE_IDS)[number]

export type Nav = NavModuleId[]

/** 默认 5 项：今天 / 日历 / 学习 / 社交 / 我的（docs/02 第 8 节）。 */
export const DEFAULT_NAV: Nav = [
  'today',
  'calendar',
  'study',
  'friends',
  'me',
]

const moduleIdSchema = z.enum(NAV_MODULE_IDS)

export const navSchema = z
  .array(moduleIdSchema)
  .min(3)
  .max(5)
  .refine((items) => new Set(items).size === items.length, {
    message: '导航模块不能重复',
  })
  .refine((items) => items[items.length - 1] === 'me', {
    message: '「我的」必须固定在最右侧',
  })

function isModuleId(value: unknown): value is NavModuleId {
  return (
    typeof value === 'string' &&
    (NAV_MODULE_IDS as readonly string[]).includes(value)
  )
}

/** 读取容错：非法或不完整的旧数据回退到默认导航。 */
export function parseNav(raw: unknown): Nav {
  const value = asArray(raw)
  if (!value) return [...DEFAULT_NAV]
  const result: NavModuleId[] = []
  for (const item of value) {
    if (!isModuleId(item) || result.includes(item)) continue
    result.push(item)
  }
  const withoutMe = result.filter((item) => item !== 'me')
  const normalized: NavModuleId[] = [...withoutMe, 'me']
  if (normalized.length < 3 || normalized.length > 5) return [...DEFAULT_NAV]
  return normalized
}
