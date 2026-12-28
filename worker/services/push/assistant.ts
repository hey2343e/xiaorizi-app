// 微信助理代发适配器：把推送文字 POST 给管理员自己部署的微信助理。
// 网址、密钥和响应原文都只在内存里使用，不写日志、不进错误结果。
// 测试全部注入假 fetch，不连接真实网址。

import type { FetchLike } from './http.ts'
import { requestRaw } from './http.ts'

export const ASSISTANT_TIMEOUT_MS = 15_000
export const ASSISTANT_MAX_RESPONSE_BYTES = 64 * 1024

/** 改用 Server酱 时正文最后多带的一行：按微信助理的结果分两种。 */
export const ASSISTANT_FALLBACK_HINTS = {
  paused: '微信助理发不出去了，去跟它说一句话就能恢复。',
  failed: '微信助理出错了，去它的设置页看「最近一次出错」。',
  unreachable: '没连上微信助理，看一下 xiaorizi-cron 的绑定。',
} as const

export interface AssistantDeps {
  fetch: FetchLike
  /** 预留统一注入，目前请求本身不带时间。 */
  now?: () => number
}

export type SendAssistantResult =
  | { status: 'sent' }
  | { status: 'paused' }
  | { status: 'unconfirmed'; reason: 'timeout' | 'network' }
  | {
      status: 'failed'
      reason:
        | 'invalidInput'
        | 'redirectStatus'
        | 'unreachable'
        | 'http'
        | 'tooLarge'
        | 'invalidJson'
        | 'invalidResponse'
        | 'api'
      code: number | null
    }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 发一条微信助理消息：POST 完整网址，Bearer 密钥，JSON { text, keep: false }。
 * 不跟随跳转，最多等 15 秒，响应最多读 64 KB。
 * 只看返回：2xx 且 ok=true 算发出去；queued=true（不管状态码）或 ret=-2 算停了；
 * 重新绑定后用户还没跟它说过话时，返回里 last_user_message_at 为 null，虽然
 * 仍回 2xx 且 ok=true，其实没有会话、消息没送到，也要算停了，好改用 Server酱；
 * 超时、断线算分不清；其他都算出错。结果里不带网址、密钥或响应原文。
 */
export async function sendAssistant(
  input: { url: string; key: string; text: string },
  deps: AssistantDeps,
): Promise<SendAssistantResult> {
  if (
    typeof input.text !== 'string' ||
    typeof input.url !== 'string' ||
    typeof input.key !== 'string' ||
    input.url.length === 0 ||
    input.key.length === 0
  ) {
    return { status: 'failed', reason: 'invalidInput', code: null }
  }
  const raw = await requestRaw(deps.fetch, {
    url: input.url,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.key}`,
    },
    body: JSON.stringify({ text: input.text, keep: false }),
    timeoutMs: ASSISTANT_TIMEOUT_MS,
    readAllBody: true,
    maxResponseBytes: ASSISTANT_MAX_RESPONSE_BYTES,
  })
  if (raw.kind === 'failure') {
    if (raw.reason === 'timeout' || raw.reason === 'network') {
      return { status: 'unconfirmed', reason: raw.reason }
    }
    return { status: 'failed', reason: raw.reason, code: null }
  }
  const statusFailure = (notAssistantJson = false): SendAssistantResult => {
    if (raw.status >= 300 && raw.status < 400) {
      return { status: 'failed', reason: 'redirectStatus', code: raw.status }
    }
    if (raw.status === 404 && notAssistantJson) {
      return { status: 'failed', reason: 'unreachable', code: 404 }
    }
    if (raw.status >= 400) {
      return { status: 'failed', reason: 'http', code: raw.status }
    }
    return { status: 'failed', reason: 'invalidJson', code: null }
  }
  let value: unknown
  try {
    value = JSON.parse(raw.text)
  } catch {
    return statusFailure(true)
  }
  if (!isRecord(value)) {
    if (raw.status >= 300) {
      return statusFailure(true)
    }
    return { status: 'failed', reason: 'invalidResponse', code: null }
  }
  if (value.queued === true || value.ret === -2) {
    return { status: 'paused' }
  }
  if (raw.status >= 200 && raw.status < 300 && value.ok === true) {
    if (
      Object.prototype.hasOwnProperty.call(value, 'last_user_message_at') &&
      value.last_user_message_at === null
    ) {
      return { status: 'paused' }
    }
    return { status: 'sent' }
  }
  if (raw.status >= 300 && raw.status < 400) {
    return { status: 'failed', reason: 'redirectStatus', code: raw.status }
  }
  if (raw.status >= 400) {
    return { status: 'failed', reason: 'http', code: raw.status }
  }
  return { status: 'failed', reason: 'invalidResponse', code: null }
}
