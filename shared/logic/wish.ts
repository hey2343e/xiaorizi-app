/**
 * 节日祝福的纯函数：查日期表、选节日、挑句子。
 *
 * 规则（docs/01 0.6、docs/02 8.3、任务 1a-11）：
 * - 定时程序不能引入农历库，日期表由 shared/data/generate-festival-dates.mjs
 *   用 lunar.ts 生成到 shared/data/festival-dates.json；表外年份当作没有节日；
 * - 一天有多个节日只发一句：先后和 festival.ts 的装扮一样（农历优先，再按
 *   festival.ts 的清单顺序）；装扮里没有的排在后面，传统的在前；
 * - 单身狗保护计划开着时，情人节和七夕当作没有；
 * - 只发用户选的那几类；
 * - 没有句子的节日当作没有，不报错；
 * - 挑句子不存数据库：用用户 id 和节日算固定起点，加年份，再对句数取余。
 */

import festivalDatesJson from '../data/festival-dates.json' with { type: 'json' }
import {
  WISH_TEXTS,
  type WishKind,
} from './wishTexts.ts'

export interface WishDateEntry {
  name: string
  kind: WishKind
}

export type WishDateTable = Readonly<
  Record<string, readonly WishDateEntry[] | undefined>
>

interface FestivalDateFile {
  startYear: number
  endYear: number
  dates: WishDateTable
}

const FESTIVAL_DATES = festivalDatesJson as unknown as FestivalDateFile

export const WISH_TABLE_START_YEAR = FESTIVAL_DATES.startYear
export const WISH_TABLE_END_YEAR = FESTIVAL_DATES.endYear
export const WISH_DATE_TABLE: WishDateTable = FESTIVAL_DATES.dates

/** 装扮（festival.ts）里有的节日按它的先后排；农历在前，再按清单顺序。 */
const DECORATED_ORDER: Readonly<Record<string, number>> = {
  春节: 0,
  除夕: 0,
  元宵: 1,
  端午: 2,
  七夕: 3,
  中秋: 4,
  圣诞节: 5,
  元旦: 6,
  情人节: 7,
  儿童节: 8,
  国庆: 9,
  万圣夜: 10,
}

const ABSENT_TRADITIONAL_BASE = 100
const ABSENT_MODERN_BASE = 200

const SOLO_HIDDEN = new Set(['情人节', '七夕'])

export interface WishPickOptions {
  /** 用户选的节日类别；不传当作两类都要。 */
  kinds?: readonly WishKind[]
  /** 单身狗保护计划：开着时情人节和七夕当作没有。 */
  solo?: boolean
  /** 测试可传入自己的日期表；平时用仓库里的日期表。 */
  table?: WishDateTable
}

export interface ChosenWishFestival {
  name: string
  kind: WishKind
  sentences: readonly string[]
}

/** 某一天表里记的节日；表外年份或没有就返回空数组。 */
export function getWishFestivalsOnDate(
  date: string,
  table: WishDateTable = WISH_DATE_TABLE,
): readonly WishDateEntry[] {
  if (typeof date !== 'string') return []
  const list = table[date]
  return Array.isArray(list) ? list : []
}

function kindAllowed(
  kind: WishKind,
  selected: ReadonlySet<WishKind> | null,
): boolean {
  return selected === null || selected.has(kind)
}

/**
 * 这一天该发哪个节日。没有合适的、或者这个节日没有句子，返回 null。
 */
export function chooseWishFestival(
  date: string,
  options: WishPickOptions = {},
): ChosenWishFestival | null {
  const entries = getWishFestivalsOnDate(date, options.table)
  if (entries.length === 0) return null
  const selected =
    options.kinds === undefined ? null : new Set<WishKind>(options.kinds)
  if (selected !== null && selected.size === 0) return null
  const solo = options.solo === true

  const candidates: Array<{
    entry: WishDateEntry
    index: number
    rank: number
    sentences: readonly string[]
  }> = []
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    if (!entry || typeof entry.name !== 'string') continue
    if (entry.kind !== 'traditional' && entry.kind !== 'modern') continue
    if (!kindAllowed(entry.kind, selected)) continue
    if (solo && SOLO_HIDDEN.has(entry.name)) continue
    const sentences = WISH_TEXTS[entry.name]
    if (!Array.isArray(sentences) || sentences.length === 0) continue
    const decorated = DECORATED_ORDER[entry.name]
    const rank =
      decorated !== undefined
        ? decorated
        : entry.kind === 'traditional'
          ? ABSENT_TRADITIONAL_BASE + index
          : ABSENT_MODERN_BASE + index
    candidates.push({ entry, index, rank, sentences })
  }
  if (candidates.length === 0) return null
  candidates.sort((first, second) => {
    if (first.rank !== second.rank) return first.rank - second.rank
    return first.index - second.index
  })
  const best = candidates[0]
  return {
    name: best.entry.name,
    kind: best.entry.kind,
    sentences: best.sentences,
  }
}

/** 这一天有没有该发的节日（只看日期、类别和保护计划，不挑句子）。 */
export function hasWishFestival(
  date: string,
  options: WishPickOptions = {},
): boolean {
  return chooseWishFestival(date, options) !== null
}

/**
 * 固定的起点：用户 id 和节日名做一次 FNV-1a 再打散成 32 位无符号整数。
 * 不依赖系统时间、随机数或数据库。
 */
export function wishStart(userId: string, festivalName: string): number {
  const raw = `${userId}\u0000${festivalName}`
  let hash = 0x811c9dc5
  for (let index = 0; index < raw.length; index += 1) {
    hash ^= raw.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  hash ^= hash >>> 16
  hash = Math.imul(hash, 0x7feb352d)
  hash ^= hash >>> 15
  hash = Math.imul(hash, 0x846ca68b)
  hash ^= hash >>> 16
  return hash >>> 0
}

/** 句子下标：固定起点加年份（那天所在的公历年），再对句数取余。 */
export function wishSentenceIndex(
  userId: string,
  festivalName: string,
  date: string,
  count: number,
): number {
  if (!Number.isInteger(count) || count <= 0) return 0
  const year = Number(date.slice(0, 4))
  const safeYear = Number.isInteger(year) ? year : 0
  const start = wishStart(userId, festivalName)
  return (((start % count) + (safeYear % count)) % count + count) % count
}

/** 指定节日和日期的那一句；没有这个节日或没有句子返回 null。 */
export function wishSentenceFor(
  userId: string,
  festivalName: string,
  date: string,
): string | null {
  if (typeof userId !== 'string' || userId.length === 0) return null
  const sentences = WISH_TEXTS[festivalName]
  if (!Array.isArray(sentences) || sentences.length === 0) return null
  const index = wishSentenceIndex(
    userId,
    festivalName,
    date,
    sentences.length,
  )
  return sentences[index] ?? null
}

export interface PickedWish {
  festival: string
  kind: WishKind
  text: string
}

/**
 * 这一天发给这个人的祝福；没有节日、节日不在所选类别、保护计划挡掉、
 * 或者节日没有句子时返回 null。
 */
export function pickWishForDate(
  userId: string,
  date: string,
  options: WishPickOptions = {},
): PickedWish | null {
  if (typeof userId !== 'string' || userId.length === 0) return null
  const chosen = chooseWishFestival(date, options)
  if (chosen === null) return null
  const text = wishSentenceFor(userId, chosen.name, date)
  if (text === null) return null
  return { festival: chosen.name, kind: chosen.kind, text }
}
