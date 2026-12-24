/**
 * 消息提醒的文字：默认文案、可插入的名字、长度和拦词规则。
 * 前端输入框、示例和服务器校验共用这一份（docs/02 第 8.3 节）。
 */

export const NOTIFY_TEXT_PREFIX = '【小日子】'
export const NOTIFY_TEXT_MAX_LENGTH = 40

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
    defaultText: '📌 {几天后}截止：{名字}',
    fields: ['几天后', '名字'],
  },
  itemReminder: {
    defaultText: '⏰ {多久}后：{名字} {地点}',
    fields: ['多久', '名字', '地点'],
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

const LINE_BREAK_PATTERN = /[\r\n]/
const LINE_BREAKS = /[\r\n]+/g
// 比对拦词前去掉所有空白、默认可忽略字符和格式字符（含零宽、方向控制等）；
// NFKC 会把全角字符、全角空格转成普通形式。保存的文字不做这个处理。
const INVISIBLE_PATTERN = /[\s\p{Default_Ignorable_Code_Point}\p{Cf}]/gu

export function hasLineBreak(raw: string): boolean {
  return LINE_BREAK_PATTERN.test(raw)
}

/** 整理用户写的文字：去掉换行和首尾空白。 */
export function normalizeNotifyText(raw: string): string {
  return raw.replace(LINE_BREAKS, '').trim()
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
  if (hasLineBreak(raw)) return '提醒文字不能换行'
  if (raw.length > NOTIFY_TEXT_MAX_LENGTH) {
    return `提醒文字最多 ${NOTIFY_TEXT_MAX_LENGTH} 个字`
  }
  if (findBannedWord(raw)) return NOTIFY_BANNED_MESSAGE
  return null
}

/**
 * 校验并整理要保存的文字：空的、和默认文字一样的，都当作没写过（undefined）。
 * 不合法时返回错误提示（由调用方先调用 validateNotifyText，这里只处理合法输入）。
 */
export function resolveNotifyText(
  key: NotifyTextKey,
  raw: string,
): string | undefined {
  const normalized = normalizeNotifyText(raw)
  if (!normalized) return undefined
  if (normalized === NOTIFY_TEXT_META[key].defaultText) return undefined
  return normalized
}

/** 读取数据库里的 text 时容错：不合格、空的或等于默认文字，都当作没写过。 */
export function parseNotifyTextValue(
  key: NotifyTextKey,
  raw: unknown,
): string | undefined {
  if (typeof raw !== 'string') return undefined
  if (validateNotifyText(raw) !== null) return undefined
  return resolveNotifyText(key, raw)
}

/**
 * 把 {名字} 换成真的内容；不认识的大括号原样留着；
 * 换进去的内容里即使又带大括号，也不再换第二次。
 */
export function renderNotifyText(
  template: string,
  vars: Readonly<Record<string, string>>,
): string {
  return template.replace(/\{([^{}]+)\}/g, (match, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return match
    return vars[key] ?? match
  })
}

export interface NotifyTextSampleOptions {
  /** 截止日期提前几天；1 天显示「明天」 */
  deadlineDays?: number
  /** 特殊日子提前几天 */
  periodDays?: number
  /** 用户自己写的文字（预览时可以是还没保存的内容） */
  text?: string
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
  return renderNotifyText(template, notifyTextVariables(key, options))
}

/** 完整的推送示例（含固定开头「【小日子】」）。 */
export function notifyMessageSample(
  key: NotifyTextKey,
  options: NotifyTextSampleOptions = {},
): string {
  return `${NOTIFY_TEXT_PREFIX}${notifyTextSample(key, options)}`
}
