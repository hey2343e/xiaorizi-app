/**
 * 消息提醒的文字：默认文案、可插入的名字、长度和拦词规则。
 * 前端输入框、示例和服务器校验共用这一份（docs/02 第 8.3 节）。
 */

export const NOTIFY_TEXT_PREFIX = '【小日子】'
export const NOTIFY_TEXT_MAX_LENGTH = 40
export const NOTIFY_TEXT_MAX_LINES = 5
export const NOTIFY_NOTE_TOKEN = '{备注}'
export const NOTIFY_NOTE_MAX_LENGTH = 60

export const NOTIFY_TEXT_KEYS = [
  'summary',
  'habit',
  'deadline',
  'itemReminder',
  'period',
] as const

export type NotifyTextKey = (typeof NOTIFY_TEXT_KEYS)[number]

export interface NotifyTextMeta {
  /** 默认文字（不含固定开头「【小日子】」） */
  defaultText: string
  /** 插入按钮上的名字，也就是大括号里的字段名 */
  fields: readonly string[]
}

export const NOTIFY_TEXT_META: Record<NotifyTextKey, NotifyTextMeta> = {
  summary: {
    defaultText: '今天：{今天的安排}',
    fields: ['今天的安排'],
  },
  habit: {
    defaultText: '🌙 还有 {几个} 个习惯未打卡：{习惯}',
    fields: ['几个', '习惯'],
  },
  deadline: {
    defaultText: '📌 {几天后}截止：{名字}{备注}',
    fields: ['几天后', '名字', '备注'],
  },
  itemReminder: {
    defaultText: '⏰ {多久}后：{名字} {地点}{备注}',
    fields: ['多久', '名字', '地点', '备注'],
  },
  period: {
    defaultText: '🌸 特殊日子预计 {几天}后到来',
    fields: ['几天'],
  },
}

export const NOTIFY_BANNED_WORDS = [
  '月经',
  '经期',
  '生理期',
  '姨妈',
  '排卵',
  '易孕',
] as const

/** 五条提醒通用的拦词错误提示（AGENTS.md 第 9 节）。 */
export const NOTIFY_BANNED_MESSAGE =
  '微信通知别人也看得到，换个说法吧，比如「特殊日子」'

const LINE_BREAK_PATTERN = /[\r\n\u2028\u2029]/
// 比对拦词前去掉所有空白、默认可忽略字符和格式字符（含零宽、方向控制等）；
// NFKC 会把全角字符、全角空格转成普通形式。保存的文字不做这个处理。
const INVISIBLE_PATTERN = /[\s\p{Default_Ignorable_Code_Point}\p{Cf}]/gu

interface GraphemeSegmenter {
  segment(input: string): Iterable<{ segment: string }>
}

type GraphemeSegmenterCtor = new (
  locales?: string | readonly string[],
  options?: { granularity?: 'grapheme' },
) => GraphemeSegmenter

let noteSegmenter: GraphemeSegmenter | null | undefined

/**
 * 用到时才建分段器：旧手机浏览器没有 Intl.Segmenter，不能在文件最外层就抛错，
 * 否则整个首屏都打不开。
 */
function getNoteSegmenter(): GraphemeSegmenter | null {
  if (noteSegmenter !== undefined) return noteSegmenter
  const intl =
    typeof Intl === 'object' && Intl !== null
      ? (Intl as unknown as { Segmenter?: unknown })
      : null
  if (typeof intl?.Segmenter !== 'function') {
    noteSegmenter = null
    return null
  }
  try {
    noteSegmenter = new (intl.Segmenter as GraphemeSegmenterCtor)('zh', {
      granularity: 'grapheme',
    })
  } catch {
    noteSegmenter = null
  }
  return noteSegmenter
}

/** 没有 Intl.Segmenter 时的退路：按码点分，连接符、变体符、组合符不另算。 */
function splitGraphemesFallback(text: string): string[] {
  const clusters: string[] = []
  let current = ''
  let joinNext = false
  let regionalRun = 0
  for (const cp of Array.from(text)) {
    const code = cp.codePointAt(0) ?? 0
    const isZwj = code === 0x200d
    const isExtend =
      code === 0xfe0e ||
      code === 0xfe0f ||
      (code >= 0x1f3fb && code <= 0x1f3ff) ||
      (code >= 0xe0020 && code <= 0xe007f) ||
      /\p{M}/u.test(cp)
    const isRegional = code >= 0x1f1e6 && code <= 0x1f1ff
    if (current !== '' && (joinNext || isExtend || isZwj)) {
      current += cp
      joinNext = isZwj
      if (isZwj) regionalRun = 0
      else if (isRegional) regionalRun = 1
      continue
    }
    if (current !== '' && isRegional && regionalRun % 2 === 1) {
      current += cp
      regionalRun += 1
      continue
    }
    if (current !== '') clusters.push(current)
    current = cp
    joinNext = isZwj
    regionalRun = isRegional ? 1 : 0
  }
  if (current !== '') clusters.push(current)
  return clusters
}

function* noteGraphemes(text: string): Generator<string> {
  const segmenter = getNoteSegmenter()
  if (segmenter !== null) {
    for (const part of segmenter.segment(text)) yield part.segment
    return
  }
  yield* splitGraphemesFallback(text)
}

/** 只有日程和截止这两条文字里有 {备注}。 */
export function supportsNotifyNote(key: NotifyTextKey): boolean {
  return key === 'deadline' || key === 'itemReminder'
}

export function hasNotifyNoteToken(raw: string): boolean {
  return raw.includes(NOTIFY_NOTE_TOKEN)
}

/** 40 字上限的算法：换行和 {备注} 这四个字（算一个可插入项）都不算在里面。 */
export function notifyTextLength(raw: string): number {
  return raw
    .split(NOTIFY_NOTE_TOKEN)
    .join('')
    .replace(/[\r\n\u2028\u2029]/g, '').length
}

/** 把一个字符串分成不切开的单元：表情算一个，`{…}` 记号也算一个。 */
function splitClampUnits(text: string): string[] {
  const graphemes = Array.from(noteGraphemes(text))
  const units: string[] = []
  let index = 0
  while (index < graphemes.length) {
    const grapheme = graphemes[index] ?? ''
    if (grapheme.startsWith('{')) {
      let joined = grapheme
      let end = index
      while (!joined.includes('}') && end + 1 < graphemes.length) {
        end += 1
        joined += graphemes[end] ?? ''
      }
      const close = joined.indexOf('}')
      if (close > 0) {
        units.push(joined.slice(0, close + 1))
        if (close + 1 < joined.length) {
          units.push(...splitClampUnits(joined.slice(close + 1)))
        }
        index = end + 1
        continue
      }
    }
    units.push(grapheme)
    index += 1
  }
  return units
}

/** 输入框用同一个上限算法，超出时从末尾截掉，不把表情或 `{…}` 记号切开。 */
export function clampNotifyTextLength(raw: string, maxLength: number): string {
  if (notifyTextLength(raw) <= maxLength) return raw
  const units = splitClampUnits(raw)
  while (units.length > 0 && notifyTextLength(units.join('')) > maxLength) {
    units.pop()
  }
  return units.join('')
}

export function notifyTextLineCount(raw: string): number {
  return normalizeNewlines(raw).split('\n').length
}

export interface NotifyEditClampOptions {
  maxLength: number
  /** 字数算法，默认按原始长度。 */
  lengthOf?: (value: string) => number
  /** 最多几行；不传不限行。 */
  maxLines?: number
  /** 输入进来先做的整理（换行统一、不能换行的去掉换行等）。 */
  normalize?: (value: string) => string
}

export interface NotifyEditClampResult {
  value: string
  /** 截短或整理以后光标应该停在哪（新内容后面）。 */
  caret: number
}

/**
 * 处理一次输入框改动：只截这次新打进去或粘进去的那一段，
 * 原来的字、原来的 `{…}` 记号和表情都保留，光标停在新内容后面。
 */
export function clampNotifyTextEdit(
  previous: string,
  next: string,
  options: NotifyEditClampOptions,
): NotifyEditClampResult {
  const normalize = options.normalize ?? ((value: string) => value)
  const lengthOf = options.lengthOf ?? ((value: string) => value.length)
  const prev = normalize(previous)
  const candidateNext = normalize(next)
  const prevUnits = splitClampUnits(prev)
  const nextUnits = splitClampUnits(candidateNext)
  let prefixCount = 0
  while (
    prefixCount < prevUnits.length &&
    prefixCount < nextUnits.length &&
    prevUnits[prefixCount] === nextUnits[prefixCount]
  ) {
    prefixCount += 1
  }
  let suffixCount = 0
  while (
    suffixCount < prevUnits.length - prefixCount &&
    suffixCount < nextUnits.length - prefixCount &&
    prevUnits[prevUnits.length - 1 - suffixCount] ===
      nextUnits[nextUnits.length - 1 - suffixCount]
  ) {
    suffixCount += 1
  }
  const prefix = prevUnits.slice(0, prefixCount).join('')
  const suffix = prevUnits.slice(prevUnits.length - suffixCount).join('')
  const insertedUnits = nextUnits.slice(
    prefixCount,
    nextUnits.length - suffixCount,
  )
  const fits = (value: string): boolean => {
    if (lengthOf(value) > options.maxLength) return false
    if (
      options.maxLines !== undefined &&
      notifyTextLineCount(value) > options.maxLines
    ) {
      return false
    }
    return true
  }
  const kept: string[] = []
  for (const unit of insertedUnits) {
    const merged = `${prefix}${kept.join('')}${unit}`
    if (!fits(`${merged}${suffix}`)) break
    kept.push(unit)
  }
  const keptInserted = kept.join('')
  return {
    value: `${prefix}${keptInserted}${suffix}`,
    caret: prefix.length + keptInserted.length,
  }
}

export function hasLineBreak(raw: string): boolean {
  return LINE_BREAK_PATTERN.test(raw)
}

/** 把各种换行统一成 \n：\r\n、\r、U+2028、U+2029 都算一个换行。 */
export function normalizeNewlines(raw: string): string {
  return typeof raw === 'string'
    ? raw.replace(/\r\n?/g, '\n').replace(/[\u2028\u2029]/g, '\n')
    : ''
}

/**
 * 整理用户写的文字：
 * 换行统一成 \n；每一行去掉头尾空白；中间连着的空行最多留一行；
 * 最前、最后的空行去掉；全是空白就当作没写。
 */
export function normalizeNotifyText(raw: string): string {
  if (typeof raw !== 'string') return ''
  const lines = normalizeNewlines(raw).split('\n')
  const result: string[] = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed === '') {
      if (result.length > 0 && result[result.length - 1] !== '') {
        result.push('')
      }
    } else {
      result.push(trimmed)
    }
  }
  while (result.length > 0 && result[result.length - 1] === '') {
    result.pop()
  }
  return result.join('\n')
}

/** 把文字去掉空白和零宽字符、做 NFKC 规范化，用来查拦词。 */
export function stripForBannedCheck(raw: string): string {
  return raw.normalize('NFKC').replace(INVISIBLE_PATTERN, '')
}

/** 命中的第一个拦词；没有命中返回 null。 */
export function findBannedWord(raw: string): string | null {
  const normalized = stripForBannedCheck(raw)
  for (const word of NOTIFY_BANNED_WORDS) {
    if (normalized.includes(word)) return word
  }
  return null
}

/**
 * 校验要保存的文字（原始输入，还没整理）。
 * 返回中文错误提示；合法返回 null。
 */
export function validateNotifyText(raw: string): string | null {
  if (notifyTextLineCount(raw) > NOTIFY_TEXT_MAX_LINES) {
    return `最多 ${NOTIFY_TEXT_MAX_LINES} 行`
  }
  if (notifyTextLength(raw) > NOTIFY_TEXT_MAX_LENGTH) {
    return `提醒文字最多 ${NOTIFY_TEXT_MAX_LENGTH} 个字`
  }
  if (findBannedWord(raw)) return NOTIFY_BANNED_MESSAGE
  return null
}

/** 去掉第二个及以后的 {备注}，只留第一个；去掉后不给两边多留空格。 */
function removeExtraNoteTokens(raw: string): string {
  if (!raw.includes(NOTIFY_NOTE_TOKEN)) return raw
  const parts = raw.split(NOTIFY_NOTE_TOKEN)
  let result = ''
  let pendingSpace = false
  for (const part of parts) {
    if (part === '') continue
    const leadingSpace = /^[ \t]/.test(part)
    const trailingSpace = /[ \t]$/.test(part)
    const withoutLeading = part.replace(/^[ \t]+/, '')
    if (withoutLeading === '') {
      if (result !== '') pendingSpace = true
      continue
    }
    const body = withoutLeading.replace(/[ \t]+$/, '')
    if (result === '') {
      result = body
    } else {
      result =
        pendingSpace || leadingSpace ? `${result} ${body}` : `${result}${body}`
    }
    pendingSpace = trailingSpace
  }
  return result
}

function cleanTextForKey(key: NotifyTextKey, normalized: string): string {
  if (!supportsNotifyNote(key)) return normalized
  const first = normalized.indexOf(NOTIFY_NOTE_TOKEN)
  if (first < 0) return normalized
  const before = normalized.slice(0, first)
  const after = removeExtraNoteTokens(
    normalized.slice(first + NOTIFY_NOTE_TOKEN.length),
  )
  return `${before}${NOTIFY_NOTE_TOKEN}${after}`
}

export interface NotifyTextEntry {
  text?: string
  noNote?: true
}

/**
 * 保存文字：整理、去重、去掉空的/等于默认的。
 * options.writeNoNote 只给新版界面/调用方用：删掉 {备注} 是有意的，写 noNote 记号。
 */
export function resolveNotifyTextEntry(
  key: NotifyTextKey,
  raw: string,
  options: { writeNoNote?: boolean } = {},
): NotifyTextEntry {
  const normalized = normalizeNotifyText(raw)
  const cleaned = cleanTextForKey(key, normalized)
  if (!cleaned) return {}
  if (cleaned === NOTIFY_TEXT_META[key].defaultText) return {}
  if (
    supportsNotifyNote(key) &&
    options.writeNoNote === true &&
    !hasNotifyNoteToken(cleaned)
  ) {
    return { text: cleaned, noNote: true }
  }
  return { text: cleaned }
}

/**
 * 校验并整理要保存的文字：空的、和默认文字一样的，都当作没写过（undefined）。
 * 不合法时返回错误提示（由调用方先调用 validateNotifyText，这里只处理合法输入）。
 */
export function resolveNotifyText(
  key: NotifyTextKey,
  raw: string,
): string | undefined {
  return resolveNotifyTextEntry(key, raw).text
}

/**
 * 读取数据库里的 text 时容错：
 * - 不合格、空的或等于默认文字，都当作没写过；
 * - 没有 noNote 记号又没有 {备注} 的，当成以前改过的文字，自动在末尾补 {备注}；
 * - 补上以后正好等于新默认的，当作没改过。
 */
export function parseNotifyTextEntry(
  key: NotifyTextKey,
  raw: unknown,
  rawNoNote?: unknown,
  options: { validate?: boolean } = {},
): NotifyTextEntry {
  if (typeof raw !== 'string') return {}
  if (options.validate !== false && validateNotifyText(raw) !== null) return {}
  const cleaned = cleanTextForKey(key, normalizeNotifyText(raw))
  if (!cleaned) return {}
  const noteKey = supportsNotifyNote(key)
  const markedNoNote = noteKey && rawNoNote === true
  let text = cleaned
  if (noteKey && !markedNoNote && !hasNotifyNoteToken(cleaned)) {
    text = `${cleaned}${NOTIFY_NOTE_TOKEN}`
  }
  if (text === NOTIFY_TEXT_META[key].defaultText) return {}
  if (noteKey && markedNoNote && !hasNotifyNoteToken(text)) {
    return { text, noNote: true }
  }
  return { text }
}

/** 读取数据库里的 text 时容错：返回整理好的文字（旧文字会补上 {备注}）。 */
export function parseNotifyTextValue(
  key: NotifyTextKey,
  raw: unknown,
): string | undefined {
  return parseNotifyTextEntry(key, raw).text
}

/**
 * 把 {名字} 换成真的内容；不认识的大括号原样留着；
 * 换进去的内容里即使又带大括号，也不再换第二次。
 * 换进去的内容（日程标题、习惯名等）里的换行照旧变成一个空格。
 */
function renderTemplateLine(
  line: string,
  vars: Readonly<Record<string, string>>,
): string {
  return line.replace(/\{([^{}]+)\}/g, (match, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return match
    const value = vars[key]
    if (typeof value !== 'string') return match
    return value.replace(/[\r\n\u2028\u2029]+/g, ' ')
  })
}

interface RenderedLine {
  text: string
  /** 模板里这一行本来就只有空白（用户自己打的空行）。 */
  originallyBlank: boolean
}

function cleanRenderedLines(lines: readonly RenderedLine[]): string {
  const result: string[] = []
  for (const line of lines) {
    if (line.text.trim() === '') {
      if (!line.originallyBlank) continue
      if (result.length === 0 || result[result.length - 1] === '') continue
      result.push('')
    } else {
      result.push(line.text)
    }
  }
  while (result.length > 0 && result[result.length - 1] === '') {
    result.pop()
  }
  return result.join('\n')
}

function renderLineState(
  line: string,
  vars: Readonly<Record<string, string>>,
): RenderedLine {
  const originallyBlank = line.trim() === ''
  return {
    text: originallyBlank ? '' : renderTemplateLine(line, vars),
    originallyBlank,
  }
}

export function renderNotifyText(
  template: string,
  vars: Readonly<Record<string, string>>,
): string {
  return cleanRenderedLines(
    normalizeNewlines(template)
      .split('\n')
      .map((line) => renderLineState(line, vars)),
  )
}

/** 备注整理：换行和连着的空白换成一个空格，去掉头尾空白；全空白的当作没填。 */
export function normalizeNote(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const collapsed = raw.replace(/\s+/g, ' ').trim()
  return collapsed.length > 0 ? collapsed : null
}

/** 备注最多留 60 个字（按可见字符数，表情算一个，不切成半个）。 */
export function fitNote(note: string): string {
  let count = 0
  let kept = ''
  for (const part of noteGraphemes(note)) {
    if (count >= NOTIFY_NOTE_MAX_LENGTH) return `${kept}…`
    kept += part
    count += 1
  }
  return kept
}

function combineAroundRemovedNote(left: string, right: string): string {
  const leftTrimmed = left.replace(/[ \t]+$/, '')
  const rightTrimmed = right.replace(/^[ \t]+/, '')
  const hadSpace =
    leftTrimmed.length !== left.length || rightTrimmed.length !== right.length
  if (leftTrimmed.length === 0) return rightTrimmed
  if (rightTrimmed.length === 0) return leftTrimmed
  return hadSpace
    ? `${leftTrimmed} ${rightTrimmed}`
    : `${leftTrimmed}${rightTrimmed}`
}

export interface RenderedNotifyTextWithNote {
  /** 去掉 {备注}（连同它带来的换行）后的文字 */
  base: string
  /** 放上备注后的文字；没填、模板里没有 {备注} 或备注碰到拦词时等于 base */
  text: string
  /** 备注有没有真的放上 */
  noteApplied: boolean
}

/**
 * 把文字里的第一个 {备注} 换成备注；备注总是自己占一行：
 * 放最后就在下面一行，放最前就在上面一行，放中间前后都换行；
 * 没备注时整个 {备注} 连同换行消失；模板里没有 {备注} 就不带备注。
 */
export function renderNotifyTextWithNote(
  template: string,
  vars: Readonly<Record<string, string>>,
  rawNote: unknown,
): RenderedNotifyTextWithNote {
  const normalizedTemplate = normalizeNewlines(template)
  const first = normalizedTemplate.indexOf(NOTIFY_NOTE_TOKEN)
  if (first < 0) {
    const base = renderNotifyText(template, vars)
    return { base, text: base, noteApplied: false }
  }
  const beforeRaw = normalizedTemplate.slice(0, first)
  const afterRaw = removeExtraNoteTokens(
    normalizedTemplate.slice(first + NOTIFY_NOTE_TOKEN.length),
  )
  const beforeParts = beforeRaw.split('\n')
  const leftPiece = beforeParts.pop() ?? ''
  const afterParts = afterRaw.split('\n')
  const rightPiece = afterParts.shift() ?? ''
  const beforeLines = beforeParts.map((line) => renderLineState(line, vars))
  const afterLines = afterParts.map((line) => renderLineState(line, vars))
  const leftRendered = renderTemplateLine(leftPiece, vars)
  const rightRendered = renderTemplateLine(rightPiece, vars)
  const ownLine =
    leftRendered.trim() === '' && rightRendered.trim() === ''

  const build = (note: string | null): string => {
    const lines: RenderedLine[] = [...beforeLines]
    if (ownLine) {
      if (note !== null) {
        lines.push({ text: note, originallyBlank: false })
      }
    } else if (note === null) {
      const combined = combineAroundRemovedNote(
        leftRendered,
        rightRendered,
      )
      if (combined !== '') {
        lines.push({ text: combined, originallyBlank: false })
      }
    } else {
      const leftLine = leftRendered.replace(/[ \t]+$/, '')
      const rightLine = rightRendered.replace(/^[ \t]+/, '')
      if (leftLine !== '') {
        lines.push({ text: leftLine, originallyBlank: false })
      }
      lines.push({ text: note, originallyBlank: false })
      if (rightLine !== '') {
        lines.push({ text: rightLine, originallyBlank: false })
      }
    }
    lines.push(...afterLines)
    return cleanRenderedLines(lines)
  }

  const base = build(null)
  const note = normalizeNote(rawNote)
  if (note === null) return { base, text: base, noteApplied: false }
  const fitted = fitNote(note)
  // 拦词按备注真正放的位置拼起来查：放前面就和后面的内容拼，放中间和两边拼。
  const beforeCheck = renderNotifyText(beforeRaw, vars)
  const afterCheck = renderNotifyText(afterRaw, vars)
  const combined = `${beforeCheck}\n${note}\n${afterCheck}`
  const combinedFitted = `${beforeCheck}\n${fitted}\n${afterCheck}`
  if (
    findBannedWord(note) !== null ||
    findBannedWord(combined) !== null ||
    findBannedWord(combinedFitted) !== null
  ) {
    return { base, text: base, noteApplied: false }
  }
  const text = build(fitted)
  return { base, text, noteApplied: true }
}

export interface NotifyTextSampleOptions {
  /** 截止日期提前几天；1 天显示「明天」 */
  deadlineDays?: number
  /** 特殊日子提前几天 */
  periodDays?: number
  /** 用户自己写的文字（预览时可以是还没保存的内容） */
  text?: string
  /** 示例里的备注；不传用默认示例 */
  note?: string
}

/** 示例里日程和截止带的备注。 */
export const NOTIFY_TEXT_SAMPLE_NOTES: Partial<
  Record<NotifyTextKey, string>
> = {
  deadline: '写完第三章习题',
  itemReminder: '带听力耳机',
}

/** 示例里每个可插入名字对应的真内容（与 docs/02 第 8.3 节、原型一致）。 */
export function notifyTextVariables(
  key: NotifyTextKey,
  options: NotifyTextSampleOptions = {},
): Record<string, string> {
  const deadlineDays = options.deadlineDays ?? 1
  const periodDays = options.periodDays ?? 2
  switch (key) {
    case 'summary':
      return { 今天的安排: '2 节课 · 1 个截止 · 3 个习惯待打卡' }
    case 'habit':
      return { 几个: '2', 习惯: '背单词、刷题' }
    case 'deadline':
      return {
        几天后: deadlineDays === 1 ? '明天' : `${deadlineDays} 天后`,
        名字: '高数作业',
      }
    case 'itemReminder':
      return { 多久: '15 分钟', 名字: '大学英语', 地点: '@B205' }
    case 'period':
      return { 几天: `${periodDays} 天` }
  }
}

/** 示例文字（不含固定开头「【小日子】」）。 */
export function notifyTextSample(
  key: NotifyTextKey,
  options: NotifyTextSampleOptions = {},
): string {
  const raw = options.text === undefined ? undefined : normalizeNotifyText(options.text)
  const template = raw || NOTIFY_TEXT_META[key].defaultText
  const vars = notifyTextVariables(key, options)
  if (!supportsNotifyNote(key)) return renderNotifyText(template, vars)
  return renderNotifyTextWithNote(
    template,
    vars,
    options.note ?? NOTIFY_TEXT_SAMPLE_NOTES[key],
  ).text
}

/** 完整的推送示例（含固定开头「【小日子】」）。 */
export function notifyMessageSample(
  key: NotifyTextKey,
  options: NotifyTextSampleOptions = {},
): string {
  return `${NOTIFY_TEXT_PREFIX}${notifyTextSample(key, options)}`
}
