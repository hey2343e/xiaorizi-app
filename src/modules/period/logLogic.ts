// 今日记录里不依赖界面的纯逻辑：字数、同名、保护措施互斥等，方便单元测试。

import {
  BUILTIN_SYMPTOMS,
  NOTE_MAX_CHARS,
  PROTECTION_NONE,
  PROTECTION_OPTIONS,
  SYMPTOM_MAX_CHARS,
  customSymptomKey,
  type CustomSymptom,
  type DayLog,
  type IntimacyValue,
  type ProtectionChoice,
  isIntimacyHad,
} from './logTypes'

const segmenter =
  typeof Intl !== 'undefined' &&
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh', { granularity: 'grapheme' })
    : null

/** 按「字」切开：一个表情（包括组合表情）算一个字。 */
export function splitChars(text: string): string[] {
  if (segmenter) {
    return [...segmenter.segment(text)].map((part) => part.segment)
  }
  return Array.from(text)
}

export function countChars(text: string): number {
  return splitChars(text).length
}

/** 截到最多 max 个字，不把表情从中间切成乱码。 */
export function clampChars(text: string, max: number): string {
  const chars = splitChars(text)
  return chars.length <= max ? text : chars.slice(0, max).join('')
}

/** 备注和服务器一样按码点数：一个组合表情里的每个码点都算一个。 */
export function countNoteChars(text: string): number {
  return Array.from(text).length
}

/** 备注按服务器同样的码点数截断，超过 200 打不进去。 */
export function clampNoteChars(text: string, max: number): string {
  const chars = Array.from(text)
  return chars.length <= max ? text : chars.slice(0, max).join('')
}

export type SubmitSymptomResult =
  | { kind: 'empty' }
  | { kind: 'select'; key: string; name: string }
  | { kind: 'add'; id: string; name: string; key: string }

/** 给新加的自定义症状挑一个还没用过的 id。 */
export function nextCustomSymptomId(
  customSymptoms: readonly CustomSymptom[],
): string {
  const used = new Set(customSymptoms.map((item) => item.id))
  let index = 1
  while (used.has(`c${index}`)) index += 1
  return `c${index}`
}

/**
 * 提交自定义症状：
 * - 空的（或只有空格）不存；
 * - 和内置或还没删的自定义同名，就返回那个已有的 key，由界面选上；
 * - 否则给新 id。
 */
export function submitSymptom(
  raw: string,
  customSymptoms: readonly CustomSymptom[],
): SubmitSymptomResult {
  const name = clampChars(raw.trim(), SYMPTOM_MAX_CHARS).trim()
  if (name === '') return { kind: 'empty' }
  const builtin = BUILTIN_SYMPTOMS.find((item) => item.label === name)
  if (builtin) return { kind: 'select', key: builtin.key, name: builtin.label }
  const own = customSymptoms.find(
    (item) => !item.deleted && item.name === name,
  )
  if (own) {
    return { kind: 'select', key: customSymptomKey(own.id), name: own.name }
  }
  const id = nextCustomSymptomId(customSymptoms)
  return { kind: 'add', id, name, key: customSymptomKey(id) }
}

/** 把症状 key 加进已选列表；已经选了就不重复加。 */
export function selectSymptom(
  selected: readonly string[],
  key: string,
): string[] {
  return selected.includes(key) ? [...selected] : [...selected, key]
}

export function removeSymptom(
  selected: readonly string[],
  key: string,
): string[] {
  return selected.filter((item) => item !== key)
}

export function sameStringList(
  a: readonly string[],
  b: readonly string[],
): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

/**
 * 点保护措施里的某一项：
 * 「没有」和其余三项互斥；再点一次已选的会取消该项。
 * 结果始终按选项顺序排，方便比较和显示。
 */
export function toggleProtection(
  current: readonly ProtectionChoice[],
  choice: ProtectionChoice,
): ProtectionChoice[] {
  if (choice === PROTECTION_NONE) {
    return current.includes(PROTECTION_NONE) ? [] : [PROTECTION_NONE]
  }
  const others = current.filter((item) => item !== PROTECTION_NONE)
  const next: ProtectionChoice[] = others.includes(choice)
    ? others.filter((item) => item !== choice)
    : [...others, choice]
  return PROTECTION_OPTIONS.map((option) => option.value).filter((value) =>
    next.includes(value),
  )
}

/** 多选组点完以后回传的值：找出刚加上或刚去掉的那一项，再按互斥规则算。 */
export function applyProtectionGroupValue(
  current: readonly ProtectionChoice[],
  returned: readonly ProtectionChoice[],
): ProtectionChoice[] {
  const added = returned.find((item) => !current.includes(item))
  if (added !== undefined) return toggleProtection(current, added)
  const removed = current.find((item) => !returned.includes(item))
  if (removed !== undefined) return toggleProtection(current, removed)
  return [...current]
}

/** 房事变了以后要告诉外面的内容；不再是「有」时把保护措施清空。 */
export function intimacyPatch(
  current: DayLog,
  next: IntimacyValue,
): Partial<DayLog> {
  const patch: Partial<DayLog> = {}
  if (next !== current.intimacy) patch.intimacy = next
  if (!isIntimacyHad(next) && current.protection.length > 0) {
    patch.protection = []
  }
  return patch
}

/** 备注：空字符串按没记（null）存，其余保留原样。 */
export function normalizeNote(text: string | null): string | null {
  return text === null || text === ''
    ? null
    : clampNoteChars(text, NOTE_MAX_CHARS)
}

export interface EnterKeyLike {
  key: string
  keyCode?: number
  isComposing?: boolean
  nativeEvent?: { isComposing?: boolean; keyCode?: number }
}

/** 输入法正在选字时按回车，是选字不是提交。 */
export function isImeComposingEnter(event: EnterKeyLike): boolean {
  if (event.key !== 'Enter') return false
  return (
    event.isComposing === true ||
    event.nativeEvent?.isComposing === true ||
    event.keyCode === 229 ||
    event.nativeEvent?.keyCode === 229
  )
}

/** 自定义症状输入框：回车且不在输入法选字时才提交。 */
export function isSymptomSubmitEnter(event: EnterKeyLike): boolean {
  return event.key === 'Enter' && !isImeComposingEnter(event)
}
