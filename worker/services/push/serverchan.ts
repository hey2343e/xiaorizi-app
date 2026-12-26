// Server酱（ServerChan）推送适配器。
// SendKey 只在内存里使用，不写日志；失败结果不带 SendKey、请求地址或响应原文。
// 测试全部注入假 fetch，不连接 sctapi.ftqq.com。

import type { FetchLike } from './http.ts'
import { requestRaw } from './http.ts'

export const SERVERCHAN_TIMEOUT_MS = 15_000

export const SENDKEY_ERRORS = {
  empty: '还没填 SendKey',
  max: '这是 Server酱 Max 的，发不到微信，要 SCT 开头的那种',
  shape: '不太像，SendKey 是 SCT 开头的一长串，重新复制一遍',
} as const

const QUOTA_KEYWORDS = ['次数', '超过', '上限'] as const

type ServerchanBody =
  | { kind: 'invalidJson' }
  | { kind: 'invalidResponse' }
  | { kind: 'record'; code: number; message: string; info: string }

function parseServerchanBody(text: string): ServerchanBody {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { kind: 'invalidJson' }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { kind: 'invalidResponse' }
  }
  const record = value as Record<string, unknown>
  if (typeof record.code !== 'number' || !Number.isFinite(record.code)) {
    return { kind: 'invalidResponse' }
  }
  if (record.message !== undefined && typeof record.message !== 'string') {
    return { kind: 'invalidResponse' }
  }
  if (record.info !== undefined && typeof record.info !== 'string') {
    return { kind: 'invalidResponse' }
  }
  return {
    kind: 'record',
    code: record.code,
    message: typeof record.message === 'string' ? record.message : '',
    info: typeof record.info === 'string' ? record.info : '',
  }
}

function classifyRecord(
  record: { code: number; message: string; info: string },
): 'quota' | 'badKey' | null {
  // Server酱 有时把说明放在 message，有时放在 info，两个都要看。
  const text = `${record.message}\n${record.info}`
  if (QUOTA_KEYWORDS.some((word) => text.includes(word))) {
    return 'quota'
  }
  if (record.code === 40001) return 'badKey'
  return null
}

export interface ServerchanDeps {
  fetch: FetchLike
  /** 现在的时间（毫秒时间戳）；预留给调用方统一注入。 */
  now: () => number
}

export type SendServerchanResult =
  | { status: 'sent' }
  | { status: 'badKey' }
  | { status: 'quota' }
  | { status: 'limited' }
  | { status: 'unconfirmed'; reason: 'timeout' | 'network' }
  | {
      status: 'failed'
      reason:
        | 'invalidInput'
        | 'redirectStatus'
        | 'http'
        | 'tooLarge'
        | 'invalidJson'
        | 'invalidResponse'
        | 'api'
      code: number | null
    }

function normalizeKey(raw: string): string {
  return typeof raw === 'string' ? raw.trim() : ''
}

/**
 * 检查 SendKey 的格式。先去掉前后空白和换行；合格返回 null，否则返回
 * 设计规范 8.5 表格里的错误文字。合格：SCT 开头，只含字母数字，长度 20 到 128。
 */
export function checkSendKey(raw: string): string | null {
  const key = normalizeKey(raw)
  if (!key) return SENDKEY_ERRORS.empty
  if (/^(?:sctp|scx-)/i.test(key)) return SENDKEY_ERRORS.max
  if (
    !key.startsWith('SCT') ||
    key.length < 20 ||
    key.length > 128 ||
    !/^[A-Za-z0-9]+$/.test(key)
  ) {
    return SENDKEY_ERRORS.shape
  }
  return null
}

/** 只露最后 4 位。太短的（不超过 4 位）全打码，避免把短串全露出来。 */
export function maskSendKey(sendKey: string): string {
  const key = normalizeKey(sendKey)
  if (key.length <= 4) return '****'
  return `****${key.slice(-4)}`
}

/**
 * 发一条 Server酱 消息：POST https://sctapi.ftqq.com/<SendKey>.send，表单格式。
 * 不跟随跳转；请求发出去以后超时或断线算 unconfirmed（可能已经送到，不自动重发）。
 */
export async function sendServerchan(
  input: { sendKey: string; title: string; desp: string },
  deps: ServerchanDeps,
): Promise<SendServerchanResult> {
  const sendKey = normalizeKey(input.sendKey)
  if (checkSendKey(sendKey) !== null) {
    return { status: 'badKey' }
  }
  if (typeof input.title !== 'string' || typeof input.desp !== 'string') {
    return { status: 'failed', reason: 'invalidInput', code: null }
  }
  const form = new URLSearchParams({ title: input.title, desp: input.desp })
  const raw = await requestRaw(deps.fetch, {
    url: `https://sctapi.ftqq.com/${sendKey}.send`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
    },
    body: form.toString(),
    timeoutMs: SERVERCHAN_TIMEOUT_MS,
    read4xxBody: true,
  })
  if (raw.kind === 'failure') {
    if (raw.reason === 'timeout' || raw.reason === 'network') {
      return { status: 'unconfirmed', reason: raw.reason }
    }
    return { status: 'failed', reason: raw.reason, code: null }
  }
  if (raw.status === 429) return { status: 'limited' }
  if (raw.status >= 400 && raw.status < 500) {
    // 4xx 也看正文：认得出是 Key 不对或额度用完，就告诉用户真正的原因；
    // 其余（包括 code 是 0）都按 HTTP 错误算，绝不能当成已发送。
    const parsed = parseServerchanBody(raw.text)
    if (parsed.kind === 'record') {
      const classified = classifyRecord(parsed)
      if (classified === 'quota') return { status: 'quota' }
      if (classified === 'badKey') return { status: 'badKey' }
    }
    return { status: 'failed', reason: 'http', code: raw.status }
  }
  if (raw.status >= 300) {
    return {
      status: 'failed',
      reason:
        raw.status >= 300 && raw.status < 400 ? 'redirectStatus' : 'http',
      code: raw.status,
    }
  }
  const parsed = parseServerchanBody(raw.text)
  if (parsed.kind === 'invalidJson') {
    return { status: 'failed', reason: 'invalidJson', code: null }
  }
  if (parsed.kind === 'invalidResponse') {
    return { status: 'failed', reason: 'invalidResponse', code: null }
  }
  const classified = classifyRecord(parsed)
  if (classified === 'quota') return { status: 'quota' }
  if (parsed.code === 0) return { status: 'sent' }
  if (classified === 'badKey') return { status: 'badKey' }
  return { status: 'failed', reason: 'api', code: parsed.code }
}
