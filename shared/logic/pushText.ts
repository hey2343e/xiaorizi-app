/**
 * 推送文字工具：标题截短、多条合并、1500 字上限、拦词、
 * Server酱 正文 Markdown/HTML 转义。前后端和 Worker 共用。
 */

import {
  NOTIFY_TEXT_PREFIX,
  findBannedWord,
} from './notifyText.ts'

export const PUSH_TITLE_MAX_LENGTH = 32
export const PUSH_TEXT_MAX_LENGTH = 1500
export const PUSH_BANNED_ERROR = '不能发'

/** 改用 Server酱 时正文最后多带的一行：按为什么改用分两种。 */
export const CLAWBOT_FALLBACK_HINTS = {
  recover: '微信 ClawBot 发不出去了，去跟它说一句话就能恢复。',
  rebind: '微信 ClawBot 断开了，去小日子「消息提醒」里重新绑一下。',
} as const

const graphemeSegmenter = new Intl.Segmenter('zh', {
  granularity: 'grapheme',
})

// 按 string.length（UTF-16 码元）数长度，但截取时按 grapheme cluster 走，
// 不会把一个表情或组合字切成两半。
function takeGraphemesWithinLength(text: string, maxLength: number): string {
  let result = ''
  for (const part of graphemeSegmenter.segment(text)) {
    if (result.length + part.segment.length > maxLength) break
    result += part.segment
  }
  return result
}

export interface FittedPushTitle {
  /** 实际标题：最多 32 个可见字符、没有换行 */
  title: string
  /** 标题被截短或去掉换行时，完整原文（尚未转义）；否则 null */
  overflow: string | null
}

/**
 * 标题按 string.length 截短：最多 32 个 UTF-16 码元，放不下时留前面能放下的
 * 完整字再加「…」。换行换成空格，U+2028/U+2029 清掉；完整原文放进 overflow。
 */
export function fitPushTitle(rawTitle: string): FittedPushTitle {
  const raw = typeof rawTitle === 'string' ? rawTitle : ''
  const hadLineBreak = /[\r\n\u2028\u2029]/.test(raw)
  const flattened = raw
    .replace(/[\u2028\u2029]+/g, '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
  if (flattened.length <= PUSH_TITLE_MAX_LENGTH) {
    return {
      title: flattened,
      overflow: hadLineBreak && raw.trim().length > 0 ? raw : null,
    }
  }
  const prefix = takeGraphemesWithinLength(
    flattened,
    PUSH_TITLE_MAX_LENGTH - 1,
  )
  return {
    title: `${prefix}…`,
    overflow: raw,
  }
}

/**
 * 转义 Server酱 正文里会被当成 Markdown 或网页的字符：
 * 先转义 & < >，再给 Markdown 特殊字符加反斜杠。
 */
export function escapePushMarkdown(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\`*_{}[\]()#+\-.!|~])/g, '\\$1')
}

export type PushTextResult =
  | { ok: true; text: string }
  | { ok: false; error: typeof PUSH_BANNED_ERROR }

function normalizeLine(line: string): string {
  if (typeof line !== 'string') return ''
  const lines = line
    .replace(/\r\n?/g, '\n')
    .replace(/[\u2028\u2029]/g, '\n')
    .split('\n')
    .map((part) => part.trim())
  if (lines[0]?.startsWith(NOTIFY_TEXT_PREFIX)) {
    const first = lines[0].slice(NOTIFY_TEXT_PREFIX.length).trim()
    lines[0] = first
  }
  while (lines.length > 0 && lines[0] === '') lines.shift()
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines.join('\n')
}

/**
 * 整理一条要发出去的内容：保留里面用户写的换行；
 * Server酱 先转义，再把内部要显示的换行写成两个 \n。
 */
function prepareLine(line: string, escape: boolean): string {
  const normalized = normalizeLine(line)
  if (normalized === '') return ''
  if (!escape) return normalized
  const escaped = escapePushMarkdown(normalized)
  return escaped.replace(/\n+/g, '\n\n')
}

/**
 * 按真正发出去的长度截取开头：不切开表情、转义记号、HTML 转义和成对的换行，
 * Server酱 里不会剩下孤零零的一个 \n。
 */
function takePreparedWithinLength(
  text: string,
  maxLength: number,
  escaped: boolean,
): string {
  const parts = Array.from(
    graphemeSegmenter.segment(text),
    (part) => part.segment,
  )
  const units: string[] = []
  let index = 0
  while (index < parts.length) {
    const part = parts[index] ?? ''
    if (escaped && part === '\\' && index + 1 < parts.length) {
      units.push(part + (parts[index + 1] ?? ''))
      index += 2
      continue
    }
    if (escaped && part === '&') {
      let joined = ''
      let cursor = index
      while (cursor < parts.length && joined.length < 5) {
        joined += parts[cursor] ?? ''
        cursor += 1
      }
      const match = joined.match(/^&(?:amp|lt|gt);/)
      if (match) {
        let consumed = ''
        let end = index
        while (end < parts.length && consumed.length < match[0].length) {
          consumed += parts[end] ?? ''
          end += 1
        }
        units.push(match[0])
        index = end
        continue
      }
    }
    if (part === '\n' && parts[index + 1] === '\n') {
      units.push('\n\n')
      index += 2
      continue
    }
    units.push(part)
    index += 1
  }
  let result = ''
  for (const unit of units) {
    if (result.length + unit.length > maxLength) break
    result += unit
  }
  return result
}

function hasBannedOutgoingText(texts: readonly string[]): boolean {
  if (texts.some((text) => findBannedWord(text) !== null)) return true
  return findBannedWord(texts.join('\n')) !== null
}

function moreHint(count: number): string {
  return `还有 ${count} 条，打开小日子看`
}

/**
 * 把几条合成一条：每条一行，开头只写一次「【小日子】」。
 * 超过 1500 字时留前面的完整条数，最后一行写「还有 N 条，打开小日子看」；
 * 如果第一条本身就放不下，会截取第一条开头，外部仍按未完整展示的条数计。
 * 任一条含拦词时返回 { ok: false, error: '不能发' }。
 */
export function composePushText(
  lines: readonly string[],
  options: { escapeMarkdown?: boolean } = {},
): PushTextResult {
  const rawLines = lines.filter((line) => typeof line === 'string')
  if (hasBannedOutgoingText(rawLines)) {
    return { ok: false, error: PUSH_BANNED_ERROR }
  }
  const escape = options.escapeMarkdown === true
  const normalized = rawLines
    .map((line) => prepareLine(line, escape))
    .filter((line) => line.length > 0)
  const separator = escape ? '\n\n' : '\n'
  const body = normalized.join(separator)
  const full = `${NOTIFY_TEXT_PREFIX}${body}`
  if (full.length <= PUSH_TEXT_MAX_LENGTH) {
    return { ok: true, text: full }
  }
  const total = normalized.length
  for (let keep = total - 1; keep >= 1; keep -= 1) {
    const keptText = `${NOTIFY_TEXT_PREFIX}${normalized
      .slice(0, keep)
      .join(separator)}`
    const candidate = `${keptText}${separator}${moreHint(total - keep)}`
    if (candidate.length <= PUSH_TEXT_MAX_LENGTH) {
      return { ok: true, text: candidate }
    }
  }
  // 没有一条能完整放下时，留第一条开头，再写还有 N 条。
  const suffix = moreHint(total)
  const fixed = `${NOTIFY_TEXT_PREFIX}${total > 0 ? separator : ''}${suffix}`
  const budget = PUSH_TEXT_MAX_LENGTH - fixed.length
  if (total > 0 && budget > 0) {
    const first = takePreparedWithinLength(
      normalized[0] ?? '',
      budget,
      escape,
    )
    if (first.length > 0) {
      return {
        ok: true,
        text: `${NOTIFY_TEXT_PREFIX}${first}${separator}${suffix}`,
      }
    }
  }
  return { ok: true, text: fixed }
}

/**
 * 和 composePushText 一样把几条合成一条，但先在最后留出一行完整的提示
 * （例如快满时的提醒），再排正文：
 * - 提示一定在最后一行，一定完整，不参与「还有 N 条」的计数；
 * - 正文在留出提示后的空间里放得下就一个字不少；
 * - 正文真放不下时，保留前面完整的条数，写「还有 N 条，打开小日子看」，再接提示；
 * - 一条完整正文都放不下时，留第一条开头，再写还有 N 条和提示。
 * 任一条或提示含拦词时返回 { ok: false, error: '不能发' }。
 */
export function composePushTextWithHints(
  lines: readonly string[],
  hints: readonly string[],
  options: { escapeMarkdown?: boolean } = {},
): PushTextResult {
  const rawLines = lines.filter((line) => typeof line === 'string')
  const rawHints = hints.filter((hint) => typeof hint === 'string')
  if (hasBannedOutgoingText([...rawLines, ...rawHints])) {
    return { ok: false, error: PUSH_BANNED_ERROR }
  }
  const escape = options.escapeMarkdown === true
  const normalized = rawLines
    .map((line) => prepareLine(line, escape))
    .filter((line) => line.length > 0)
  const normalizedHints = rawHints
    .map((line) => prepareLine(line, escape))
    .filter((line) => line.length > 0)
  const separator = escape ? '\n\n' : '\n'
  const suffix = normalizedHints.map((line) => `${separator}${line}`).join('')
  const body = normalized.join(separator)
  const full = `${NOTIFY_TEXT_PREFIX}${body}${suffix}`
  if (full.length <= PUSH_TEXT_MAX_LENGTH) {
    return { ok: true, text: full }
  }
  const total = normalized.length
  for (let keep = total - 1; keep >= 1; keep -= 1) {
    const keptText = `${NOTIFY_TEXT_PREFIX}${normalized
      .slice(0, keep)
      .join(separator)}`
    const candidate = `${keptText}${separator}${moreHint(total - keep)}${suffix}`
    if (candidate.length <= PUSH_TEXT_MAX_LENGTH) {
      return { ok: true, text: candidate }
    }
  }
  if (total === 0) {
    return { ok: true, text: full }
  }
  // 没有一条能完整放下时，留第一条开头，再写还有 N 条和提示。
  const more = moreHint(total)
  const tail = `${separator}${more}${suffix}`
  const budget =
    PUSH_TEXT_MAX_LENGTH - NOTIFY_TEXT_PREFIX.length - tail.length
  if (budget > 0) {
    const first = takePreparedWithinLength(
      normalized[0] ?? '',
      budget,
      escape,
    )
    if (first.length > 0) {
      return {
        ok: true,
        text: `${NOTIFY_TEXT_PREFIX}${first}${tail}`,
      }
    }
  }
  return { ok: true, text: `${NOTIFY_TEXT_PREFIX}${tail}` }
}

export function composePushTextWithHint(
  lines: readonly string[],
  hint: string,
  options: { escapeMarkdown?: boolean } = {},
): PushTextResult {
  return composePushTextWithHints(
    lines,
    typeof hint === 'string' ? [hint] : [],
    options,
  )
}

export type PushPayloadResult =
  | { ok: true; title: string; desp: string }
  | { ok: false; error: typeof PUSH_BANNED_ERROR }

/**
 * 生成 Server酱 用的标题和正文：
 * 标题按 32 个可见字符截短，完整原文放进正文；
 * 正文合并多条、开头只写一次「【小日子】」、1500 字封顶，
 * 并按 Server酱 规则转义（默认开启转义）。
 * 标题或正文命中拦词时返回不能发，不返回原文。
 */
export function buildPushPayload(input: {
  title: string
  lines: readonly string[]
  escapeMarkdown?: boolean
}): PushPayloadResult {
  const rawTitle = typeof input.title === 'string' ? input.title : ''
  const rawLines = input.lines.filter((line) => typeof line === 'string')
  if (hasBannedOutgoingText([rawTitle, ...rawLines])) {
    return { ok: false, error: PUSH_BANNED_ERROR }
  }
  const fitted = fitPushTitle(rawTitle)
  const lines = fitted.overflow
    ? [fitted.overflow.replace(/[\r\n\u2028\u2029]+/g, ' '), ...rawLines]
    : rawLines
  const composed = composePushText(lines, {
    escapeMarkdown: input.escapeMarkdown !== false,
  })
  if (!composed.ok) return composed
  return { ok: true, title: fitted.title, desp: composed.text }
}
/**
 * 和 buildPushPayload 一样生成 Server酱 的标题和正文，但先在正文最后留出一行
 * 完整的提示（改用 Server酱 时提醒用户去跟 ClawBot 说话或重新绑）。
 * 标题截短、完整标题挪进正文、正文 1500 字封顶的规则都和原来一样；
 * 提示一定在最后一行、一定完整，不参与「还有 N 条」的计数。
 */
export function buildPushPayloadWithHint(input: {
  title: string
  lines: readonly string[]
  hint: string
  escapeMarkdown?: boolean
}): PushPayloadResult {
  const rawTitle = typeof input.title === 'string' ? input.title : ''
  const rawLines = input.lines.filter((line) => typeof line === 'string')
  const hint = typeof input.hint === 'string' ? input.hint : ''
  if (hasBannedOutgoingText([rawTitle, ...rawLines, hint])) {
    return { ok: false, error: PUSH_BANNED_ERROR }
  }
  const fitted = fitPushTitle(rawTitle)
  const lines = fitted.overflow
    ? [fitted.overflow.replace(/[\r\n\u2028\u2029]+/g, ' '), ...rawLines]
    : rawLines
  const composed = composePushTextWithHint(lines, hint, {
    escapeMarkdown: input.escapeMarkdown !== false,
  })
  if (!composed.ok) return composed
  return { ok: true, title: fitted.title, desp: composed.text }
}
