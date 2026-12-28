// 省条数：刷新用的话、自动回一句、几条没回提醒、快满一天提醒。
// 默认文字、长度、拦词和插入的大括号都在这一份里，页面和服务器共用。
import {
  NOTIFY_BANNED_MESSAGE,
  findBannedWord,
  hasLineBreak,
} from './notifyText.ts'

export const CLAWBOT_DEFAULT_WORD = '/'
export const CLAWBOT_WORD_MAX_LENGTH = 20
export const CLAWBOT_REPLY_MAX_LENGTH = 40
export const CLAWBOT_TEXT_MAX_LENGTH = 40
export const CLAWBOT_DEFAULT_REPLY = '收到，接着给你发提醒'

export const CLAWBOT_TEN_DEFAULT_TEXT =
  '连着 {几条} 条没回了，回我一个「{刷新用的话}」，就能接着收提醒'
export const CLAWBOT_NUDGE_DEFAULT_TEXT =
  '快一天没说话了，回我一个「{刷新用的话}」，就能接着收提醒'

export const CLAWBOT_TEN_AT_VALUES = [8, 9, 10] as const
export type ClawbotTenAt = (typeof CLAWBOT_TEN_AT_VALUES)[number]

export const CLAWBOT_TEN_NEAR_TEXT: Record<ClawbotTenAt, string> = {
  8: '发到第 8 条就说，最稳',
  9: '发到第 9 条才说，后面大约只剩 1 条',
  10: '发到第 10 条才说。大约就是最后一条，偶尔会来不及',
}

export interface ClawbotTenSetting {
  enabled: boolean
  at: ClawbotTenAt
  text?: string
}

export interface ClawbotNudgeSetting {
  enabled: boolean
  text?: string
}

export interface ClawbotCare {
  word: string
  reply: string | null
  ten: ClawbotTenSetting
  nudge: ClawbotNudgeSetting
}

export const DEFAULT_CLAWBOT_CARE: ClawbotCare = {
  word: CLAWBOT_DEFAULT_WORD,
  reply: null,
  ten: { enabled: true, at: 8 },
  nudge: { enabled: true },
}

export function isClawbotTenAt(value: unknown): value is ClawbotTenAt {
  return value === 8 || value === 9 || value === 10
}

export function validateClawbotWord(raw: string): string | null {
  if (typeof raw !== 'string') return '写一句，不能空着'
  if (hasLineBreak(raw)) return '不能换行'
  const trimmed = raw.trim()
  if (trimmed.length === 0) return '写一句，不能空着'
  if (trimmed.length > CLAWBOT_WORD_MAX_LENGTH) {
    return `最多 ${CLAWBOT_WORD_MAX_LENGTH} 个字`
  }
  if (findBannedWord(trimmed)) return NOTIFY_BANNED_MESSAGE
  return null
}

export function validateClawbotReply(raw: string): string | null {
  if (typeof raw !== 'string') return '写一句，不能空着'
  if (hasLineBreak(raw)) return '不能换行'
  const trimmed = raw.trim()
  if (trimmed.length === 0) return '写一句，不能空着'
  if (trimmed.length > CLAWBOT_REPLY_MAX_LENGTH) {
    return `最多 ${CLAWBOT_REPLY_MAX_LENGTH} 个字`
  }
  if (findBannedWord(trimmed)) return NOTIFY_BANNED_MESSAGE
  return null
}

/** 提醒的话：可以清空（等于用回原来的），最多 40 字，不能换行、不能有拦词。 */
export function validateClawbotCareText(raw: string): string | null {
  if (typeof raw !== 'string') return '文字格式不对'
  if (hasLineBreak(raw)) return '不能换行'
  if (raw.trim().length > CLAWBOT_TEXT_MAX_LENGTH) {
    return `最多 ${CLAWBOT_TEXT_MAX_LENGTH} 个字`
  }
  if (findBannedWord(raw)) return NOTIFY_BANNED_MESSAGE
  return null
}

/** 去掉首尾空白；空的或和默认文字一样的存成没写过（undefined）。 */
export function resolveClawbotCareText(
  kind: 'ten' | 'nudge',
  raw: string,
): string | undefined {
  // 省条数的话照旧不能换行：这里沿用以前去掉换行的整理方式。
  const normalized = raw.replace(/[\r\n\u2028\u2029]+/g, '').trim()
  if (!normalized) return undefined
  const defaultText =
    kind === 'ten' ? CLAWBOT_TEN_DEFAULT_TEXT : CLAWBOT_NUDGE_DEFAULT_TEXT
  if (normalized === defaultText) return undefined
  return normalized
}

/** 渲染「几条没回」那句：只认 {刷新用的话} 和 {几条}。 */
export function renderClawbotTenText(
  template: string | undefined,
  word: string,
  count: number,
): string {
  const raw = template?.trim() || CLAWBOT_TEN_DEFAULT_TEXT
  const rendered = String(count)
  // 一遍换完，用函数返回要换的字：word 里的 $&、$$、{几条} 都不会被当成替换语法，
  // 也不会被换第二次。
  return raw.replace(/\{刷新用的话\}|\{几条\}/g, (token) =>
    token === '{几条}' ? rendered : word,
  )
}

/** 渲染「快满一天」那句：只认 {刷新用的话}。 */
export function renderClawbotNudgeText(
  template: string | undefined,
  word: string,
): string {
  const raw = template?.trim() || CLAWBOT_NUDGE_DEFAULT_TEXT
  return raw.replace(/\{刷新用的话\}/g, () => word)
}

function renderedCareError(care: ClawbotCare): string | null {
  const ten = renderClawbotTenText(care.ten.text, care.word, care.ten.at)
  if (findBannedWord(ten)) return NOTIFY_BANNED_MESSAGE
  const nudge = renderClawbotNudgeText(care.nudge.text, care.word)
  if (findBannedWord(nudge)) return NOTIFY_BANNED_MESSAGE
  return null
}

/**
 * 整组校验：字段各自合格，并且把大括号换成真内容以后再拦一遍拦词。
 * 返回中文错误提示；合法返回 null。
 */
export function validateClawbotCare(care: ClawbotCare): string | null {
  const wordError = validateClawbotWord(care.word)
  if (wordError) return wordError
  if (care.reply !== null) {
    const replyError = validateClawbotReply(care.reply)
    if (replyError) return replyError
  }
  if (care.ten.text !== undefined) {
    const tenError = validateClawbotCareText(care.ten.text)
    if (tenError) return tenError
  }
  if (care.nudge.text !== undefined) {
    const nudgeError = validateClawbotCareText(care.nudge.text)
    if (nudgeError) return nudgeError
  }
  if (!isClawbotTenAt(care.ten.at)) return '连着几条没回只能选 8、9、10'
  return renderedCareError(care)
}

/** 整理要保存的一组：去掉首尾空白，没改过的文字省略。 */
export function normalizeClawbotCare(care: ClawbotCare): ClawbotCare {
  const tenText =
    care.ten.text === undefined
      ? undefined
      : resolveClawbotCareText('ten', care.ten.text)
  const nudgeText =
    care.nudge.text === undefined
      ? undefined
      : resolveClawbotCareText('nudge', care.nudge.text)
  return {
    word: care.word.trim(),
    reply: care.reply === null ? null : care.reply.trim(),
    ten: {
      enabled: care.ten.enabled,
      at: care.ten.at,
      ...(tenText === undefined ? {} : { text: tenText }),
    },
    nudge: {
      enabled: care.nudge.enabled,
      ...(nudgeText === undefined ? {} : { text: nudgeText }),
    },
  }
}

/** 发出去之前再检查一遍：换过真内容后仍不能有拦词。 */
export function renderedClawbotTextHasBanned(text: string): boolean {
  return findBannedWord(text) !== null
}
