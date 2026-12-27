// 微信 ClawBot（iLink Bot）通信：二维码绑定、收消息、发文字。
// 不碰数据库、不写日志；所有请求都注入 fetch / now / random，测试不连真微信。
// 失败结果只带状态和固定的原因代码，不带令牌、会话标识、朋友说的话或微信原文。

import type { FetchLike } from './http.ts'
import { requestRaw } from './http.ts'

// 协议版本来源：微信 ClawBot iLink Bot 接口（2026-12 对接时确认的版本）。
// 下面几个数只在协议升级时改这一处。
export const CLAWBOT_PROTOCOL = {
  baseUrl: 'https://ilinkai.weixin.qq.com',
  authorizationType: 'ilink_bot_token',
  appId: 'bot',
  appClientVersion: 132106,
  channelVersion: '2.4.10',
  botAgent: 'XiaoRiZi/1.0',
} as const

export const CLAWBOT_TIMEOUTS = {
  requestQrMs: 10_000,
  checkQrMs: 12_000,
  getUpdatesMs: 30_000,
  sendTextMs: 15_000,
} as const

export interface ClawbotDeps {
  fetch: FetchLike
  /** 现在的时间（毫秒时间戳）；目前请求本身不带时间，预留给调用方统一注入。 */
  now: () => number
  /** 返回 0..2^32-1 的整数，用于 X-WECHAT-UIN */
  random: () => number
}

export type ClawbotFailureReason =
  | 'invalidInput'
  | 'invalidBase'
  | 'timeout'
  | 'network'
  | 'redirectStatus'
  | 'http'
  | 'tooLarge'
  | 'invalidJson'
  | 'invalidResponse'
  | 'invalidUrl'
  | 'invalidRedirect'
  | 'invalidVerifyCode'
  | 'missingCredentials'
  | 'api'

export type RequestQrResult =
  | { status: 'ok'; qrcode: string; url: string }
  | { status: 'failed'; reason: ClawbotFailureReason; code?: number }

export type CheckQrResult =
  | { status: 'waiting'; reason: 'wait' | 'timeout' | 'network' | 'server' | 'unknown' }
  | { status: 'scanned' }
  | { status: 'needCode'; reason: 'needCode' | 'wrongCode'; message?: string }
  | { status: 'expired'; reason: 'verifyBlocked' | 'expired' }
  | { status: 'redirect'; base: string }
  | { status: 'alreadyBound' }
  | {
      status: 'confirmed'
      token: string
      userId: string
      botId: string
      base: string
    }
  | { status: 'failed'; reason: ClawbotFailureReason; code?: number }

export type GetUpdatesResult =
  | {
      status: 'ok'
      cursor: string
      spoke: boolean
      lastSpokeAt: number | null
      contextToken: string | null
      userId: string | null
      /** 传了 refreshWord 才有：这批本人消息里有没有一句正好是刷新用的话 */
      refreshMatched?: boolean
      /**
       * 传了 refreshWord 才有：最后一句刷新用的话的键。
       * 优先用上游给的消息编号，没有就用它原样的 create_time_ms，两样都没有是 null。
       * 只用于去重，不含文字。
       */
      refreshKey?: string | null
    }
  | { status: 'needRebind' }
  | { status: 'failed'; reason: ClawbotFailureReason; code?: number }

export type SendTextResult =
  | { status: 'sent'; messageId: string }
  | { status: 'paused' }
  | { status: 'needRebind' }
  | { status: 'unconfirmed'; reason: 'missingMessageId' | 'timeout' | 'network' }
  | { status: 'failed'; reason: ClawbotFailureReason; code: number | null }

const SAFE_INTEGER_MAX = BigInt(Number.MAX_SAFE_INTEGER)
const LARGE_ID_KEYS = new Set(['message_id', 'msg_id', 'svr_id'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isUnsafeNumberToken(token: string): boolean {
  if (/^-?(?:0|[1-9]\d*)$/.test(token)) {
    try {
      const value = BigInt(token)
      return value > SAFE_INTEGER_MAX || value < -SAFE_INTEGER_MAX
    } catch {
      return true
    }
  }
  const value = Number(token)
  return !Number.isFinite(value) || !Number.isSafeInteger(value)
}

/**
 * 在 JSON.parse 之前，把 message_id / msg_id / svr_id 超出安全整数范围的数字
 * 改成 JSON 字符串，避免 JS 丢掉精度。只改对象键后面的数字，不动普通文字。
 */
export function preprocessLargeIds(jsonText: string): string {
  let output = ''
  let index = 0
  while (index < jsonText.length) {
    const char = jsonText[index]
    if (char !== '"') {
      output += char
      index += 1
      continue
    }
    const start = index
    index += 1
    while (index < jsonText.length) {
      const current = jsonText[index]
      if (current === '\\') {
        index += 2
        continue
      }
      if (current === '"') {
        index += 1
        break
      }
      index += 1
    }
    const rawString = jsonText.slice(start, index)
    output += rawString

    let key = rawString.length >= 2 ? rawString.slice(1, -1) : ''
    if (key.includes('\\')) {
      try {
        const parsed: unknown = JSON.parse(rawString)
        if (typeof parsed === 'string') key = parsed
      } catch {
        // 保持原样，交给后面的 JSON.parse 判失败
      }
    }
    let cursor = index
    while (cursor < jsonText.length && /\s/.test(jsonText[cursor])) cursor += 1
    if (jsonText[cursor] === ':' && LARGE_ID_KEYS.has(key)) {
      output += jsonText.slice(index, cursor + 1)
      index = cursor + 1
      while (index < jsonText.length && /\s/.test(jsonText[index])) {
        output += jsonText[index]
        index += 1
      }
      if (
        index < jsonText.length &&
        (jsonText[index] === '-' ||
          (jsonText[index] >= '0' && jsonText[index] <= '9'))
      ) {
        const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(
          jsonText.slice(index),
        )
        if (match) {
          const token = match[0]
          index += token.length
          output += isUnsafeNumberToken(token) ? JSON.stringify(token) : token
          continue
        }
      }
    }
  }
  return output
}

/** 解析 ClawBot 返回的 JSON；失败只返回 false，不带原文。 */
export function parseClawbotJson(
  text: string,
): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(preprocessLargeIds(text)) }
  } catch {
    return { ok: false }
  }
}

/** 只接受 https、*.weixin.qq.com、没有端口、没有账号密码的地址，返回 origin。 */
export function normalizeWeixinBaseUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  if (url.username !== '' || url.password !== '') return null
  if (url.port !== '') return null
  if (!url.hostname.endsWith('.weixin.qq.com')) return null
  if (url.hostname === 'weixin.qq.com' || url.hostname === '.weixin.qq.com') {
    return null
  }
  // URL 会把默认的 :443 吃掉，这里再看原始写法，拒绝写成带端口的形式。
  const schemeEnd = raw.indexOf('://')
  if (schemeEnd >= 0) {
    const rest = raw.slice(schemeEnd + 3)
    const authorityEnd = rest.search(/[/?#]/)
    const authority = authorityEnd < 0 ? rest : rest.slice(0, authorityEnd)
    const hostPart = authority.includes('@')
      ? authority.slice(authority.lastIndexOf('@') + 1)
      : authority
    if (hostPart.includes(':')) return null
  }
  return url.origin
}

/**
 * 微信换地址时给的是光秃秃的主机名（例如 abc.weixin.qq.com），官方程序
 * 会自己补 https://；已经带 https:// 的完整地址也收。主机名里带路径、端口、
 * 账号、空格、换行、#、? 的都拒绝。baseurl 仍然走 normalizeWeixinBaseUrl，
 * 必须自己带 https://。
 */
export function normalizeWeixinRedirectHost(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return null
  if (/^https:\/\//i.test(raw)) return normalizeWeixinBaseUrl(raw)
  if (/[/\\?#@:\s]/.test(raw)) return null
  return normalizeWeixinBaseUrl(`https://${raw}`)
}

function resolveBase(base: unknown): string | null {
  if (base === undefined || base === null) return CLAWBOT_PROTOCOL.baseUrl
  return normalizeWeixinBaseUrl(base)
}

function buildHeaders(
  deps: ClawbotDeps,
  token?: string,
): Record<string, string> {
  const uin = (Math.trunc(deps.random()) >>> 0).toString(10)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    AuthorizationType: CLAWBOT_PROTOCOL.authorizationType,
    'X-WECHAT-UIN': btoa(uin),
    'iLink-App-Id': CLAWBOT_PROTOCOL.appId,
    'iLink-App-ClientVersion': String(CLAWBOT_PROTOCOL.appClientVersion),
  }
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

function baseInfo(): { channel_version: string; bot_agent: string } {
  return {
    channel_version: CLAWBOT_PROTOCOL.channelVersion,
    bot_agent: CLAWBOT_PROTOCOL.botAgent,
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/**
 * 一条消息的去重键：消息编号优先（大整数在解析前已经转成字符串），
 * 没有编号就用上游原样的 create_time_ms（不截断、不换成现在），两样都没有返回 null。
 */
function messageDedupeKey(msg: Record<string, unknown>): string | null {
  for (const field of ['message_id', 'msg_id', 'svr_id']) {
    const raw = msg[field]
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim()
    }
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return String(raw)
    }
  }
  const timeRaw = msg.create_time_ms
  if (typeof timeRaw === 'number' && Number.isFinite(timeRaw)) {
    const date = new Date(timeRaw)
    if (Number.isFinite(date.getTime())) return date.toISOString()
  }
  return null
}

function readOptionalNumber(
  record: Record<string, unknown>,
  key: string,
): { ok: true; value: number | undefined } | { ok: false } {
  const value = record[key]
  if (value === undefined) return { ok: true, value: undefined }
  if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false }
  return { ok: true, value }
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
): { ok: true; value: string | undefined } | { ok: false } {
  const value = record[key]
  if (value === undefined) return { ok: true, value: undefined }
  if (typeof value !== 'string') return { ok: false }
  return { ok: true, value }
}

function normalizePositiveTimeout(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return fallback
  }
  return value
}

/** 取二维码。POST ilink/bot/get_bot_qrcode?bot_type=3。 */
export async function requestQr(deps: ClawbotDeps): Promise<RequestQrResult> {
  const url = `${CLAWBOT_PROTOCOL.baseUrl}/ilink/bot/get_bot_qrcode?bot_type=3`
  const raw = await requestRaw(deps.fetch, {
    url,
    method: 'POST',
    headers: buildHeaders(deps),
    body: JSON.stringify({ local_token_list: [], base_info: baseInfo() }),
    timeoutMs: CLAWBOT_TIMEOUTS.requestQrMs,
  })
  if (raw.kind === 'failure') {
    return { status: 'failed', reason: raw.reason }
  }
  if (raw.status >= 300) {
    return {
      status: 'failed',
      reason:
        raw.status >= 300 && raw.status < 400 ? 'redirectStatus' : 'http',
    }
  }
  const parsed = parseClawbotJson(raw.text)
  if (!parsed.ok) {
    return { status: 'failed', reason: 'invalidJson' }
  }
  if (!isRecord(parsed.value)) {
    return { status: 'failed', reason: 'invalidResponse' }
  }
  const record = parsed.value
  const ret = readOptionalNumber(record, 'ret')
  const errcode = readOptionalNumber(record, 'errcode')
  if (!ret.ok || !errcode.ok) {
    return { status: 'failed', reason: 'invalidResponse' }
  }
  const apiCode =
    ret.value !== undefined && ret.value !== 0
      ? ret.value
      : errcode.value !== undefined && errcode.value !== 0
        ? errcode.value
        : undefined
  if (apiCode !== undefined) {
    return { status: 'failed', reason: 'api', code: apiCode }
  }
  const qrcode = record.qrcode
  const rawUrl =
    record.url !== undefined ? record.url : record.qrcode_img_content
  if (!isNonEmptyString(qrcode) || !isNonEmptyString(rawUrl)) {
    return { status: 'failed', reason: 'invalidResponse' }
  }
  try {
    const parsedUrl = new URL(rawUrl)
    if (parsedUrl.protocol !== 'https:') {
      return { status: 'failed', reason: 'invalidUrl' }
    }
  } catch {
    return { status: 'failed', reason: 'invalidUrl' }
  }
  return { status: 'ok', qrcode, url: rawUrl }
}

/** 查一次扫码状态。一次调用只发一个请求，超时 12 秒。 */
export async function checkQr(
  input: { qrcode: string; base?: string; verifyCode?: string },
  deps: ClawbotDeps,
): Promise<CheckQrResult> {
  if (!isNonEmptyString(input.qrcode)) {
    return { status: 'failed', reason: 'invalidInput' }
  }
  const base = resolveBase(input.base)
  if (!base) return { status: 'failed', reason: 'invalidBase' }
  let verifyCode: string | undefined
  if (input.verifyCode !== undefined && input.verifyCode !== null && input.verifyCode !== '') {
    if (
      typeof input.verifyCode !== 'string' ||
      !/^\d{1,8}$/.test(input.verifyCode)
    ) {
      return { status: 'failed', reason: 'invalidVerifyCode' }
    }
    verifyCode = input.verifyCode
  }
  const query = `qrcode=${encodeURIComponent(input.qrcode)}${
    verifyCode ? `&verify_code=${verifyCode}` : ''
  }`
  const raw = await requestRaw(deps.fetch, {
    url: `${base}/ilink/bot/get_qrcode_status?${query}`,
    method: 'GET',
    headers: buildHeaders(deps),
    timeoutMs: CLAWBOT_TIMEOUTS.checkQrMs,
  })
  if (raw.kind === 'failure') {
    if (raw.reason === 'timeout' || raw.reason === 'network') {
      return { status: 'waiting', reason: raw.reason }
    }
    return { status: 'failed', reason: raw.reason }
  }
  if (raw.status >= 300) {
    if (raw.status >= 500 && raw.status < 600) {
      return { status: 'waiting', reason: 'server' }
    }
    return {
      status: 'failed',
      reason:
        raw.status >= 300 && raw.status < 400 ? 'redirectStatus' : 'http',
    }
  }
  const parsed = parseClawbotJson(raw.text)
  if (!parsed.ok) {
    return { status: 'failed', reason: 'invalidJson' }
  }
  if (!isRecord(parsed.value)) {
    return { status: 'failed', reason: 'invalidResponse' }
  }
  const record = parsed.value
  const status = record.status
  if (typeof status !== 'string') {
    return { status: 'failed', reason: 'invalidResponse' }
  }
  switch (status) {
    case 'wait':
      return { status: 'waiting', reason: 'wait' }
    case 'scaned':
      return { status: 'scanned' }
    case 'need_verifycode':
      if (verifyCode) {
        return {
          status: 'needCode',
          reason: 'wrongCode',
          message: '数字不对',
        }
      }
      return { status: 'needCode', reason: 'needCode' }
    case 'verify_code_blocked':
      return { status: 'expired', reason: 'verifyBlocked' }
    case 'expired':
      return { status: 'expired', reason: 'expired' }
    case 'scaned_but_redirect': {
      const redirect = normalizeWeixinRedirectHost(record.redirect_host)
      if (!redirect) return { status: 'failed', reason: 'invalidRedirect' }
      return { status: 'redirect', base: redirect }
    }
    case 'binded_redirect':
      return { status: 'alreadyBound' }
    case 'confirmed': {
      const token = record.bot_token
      const userId = record.ilink_user_id
      if (!isNonEmptyString(token) || !isNonEmptyString(userId)) {
        return { status: 'failed', reason: 'missingCredentials' }
      }
      const botIdValue = record.ilink_bot_id
      if (botIdValue !== undefined && typeof botIdValue !== 'string') {
        return { status: 'failed', reason: 'invalidResponse' }
      }
      let confirmedBase = base
      if (record.baseurl !== undefined) {
        const normalized = normalizeWeixinBaseUrl(record.baseurl)
        if (!normalized) return { status: 'failed', reason: 'invalidBase' }
        confirmedBase = normalized
      }
      return {
        status: 'confirmed',
        token,
        userId,
        botId: typeof botIdValue === 'string' ? botIdValue : '',
        base: confirmedBase,
      }
    }
    default:
      return { status: 'waiting', reason: 'unknown' }
  }
}

/**
 * 拉一次消息。只接受 from_user_id 等于绑定用户的消息，
 * 只保留有没有说话、最后一次时间、最新 context_token、是谁说的；
 * 传了 refreshWord 时，只看本人文字消息里的文字和它比一下，比完就丢；
 * 图片、语音、表情等没有文字的不算。文字一个字都不保存、不返回。
 */
export async function getUpdates(
  input: {
    token: string
    base?: string
    cursor: string
    timeoutMs?: number
    userId: string
    /** 刷新用的话（已整理）；只在内存里和本人文字消息比对 */
    refreshWord?: string
  },
  deps: ClawbotDeps,
): Promise<GetUpdatesResult> {
  if (
    !isNonEmptyString(input.token) ||
    !isNonEmptyString(input.userId) ||
    typeof input.cursor !== 'string'
  ) {
    return { status: 'failed', reason: 'invalidInput' }
  }
  const base = resolveBase(input.base)
  if (!base) return { status: 'failed', reason: 'invalidBase' }
  const timeoutMs = normalizePositiveTimeout(
    input.timeoutMs,
    CLAWBOT_TIMEOUTS.getUpdatesMs,
  )
  const raw = await requestRaw(deps.fetch, {
    url: `${base}/ilink/bot/getupdates`,
    method: 'POST',
    headers: buildHeaders(deps, input.token),
    body: JSON.stringify({
      get_updates_buf: input.cursor,
      base_info: baseInfo(),
    }),
    timeoutMs,
  })
  if (raw.kind === 'failure') {
    return { status: 'failed', reason: raw.reason }
  }
  if (raw.status >= 300) {
    return {
      status: 'failed',
      reason:
        raw.status >= 300 && raw.status < 400 ? 'redirectStatus' : 'http',
    }
  }
  const parsed = parseClawbotJson(raw.text)
  if (!parsed.ok) {
    return { status: 'failed', reason: 'invalidJson' }
  }
  if (!isRecord(parsed.value)) {
    return { status: 'failed', reason: 'invalidResponse' }
  }
  const record = parsed.value
  const ret = readOptionalNumber(record, 'ret')
  const errcode = readOptionalNumber(record, 'errcode')
  const errmsg = readOptionalString(record, 'errmsg')
  if (!ret.ok || !errcode.ok || !errmsg.ok) {
    return { status: 'failed', reason: 'invalidResponse' }
  }
  if (ret.value === -14 || errcode.value === -14) {
    return { status: 'needRebind' }
  }
  const apiCode =
    ret.value !== undefined && ret.value !== 0
      ? ret.value
      : errcode.value !== undefined && errcode.value !== 0
        ? errcode.value
        : undefined
  if (apiCode !== undefined) {
    return { status: 'failed', reason: 'api', code: apiCode }
  }
  const nextCursorRaw = record.get_updates_buf
  if (nextCursorRaw !== undefined && typeof nextCursorRaw !== 'string') {
    return { status: 'failed', reason: 'invalidResponse' }
  }
  const cursor =
    typeof nextCursorRaw === 'string' ? nextCursorRaw : input.cursor
  const msgsRaw = record.msgs
  if (msgsRaw !== undefined && !Array.isArray(msgsRaw)) {
    return { status: 'failed', reason: 'invalidResponse' }
  }
  let spoke = false
  let lastSpokeAt: number | null = null
  let contextToken: string | null = null
  let contextTokenTime: number | null = null
  let refreshMatched = false
  let refreshKey: string | null = null
  const refreshWord =
    typeof input.refreshWord === 'string' && input.refreshWord.length > 0
      ? input.refreshWord.trim()
      : null
  if (Array.isArray(msgsRaw)) {
    for (const msg of msgsRaw) {
      // 坏消息（null、不是对象）直接跳过，不影响同一批里其他消息和进度。
      if (!isRecord(msg)) continue
      // 不是本人的消息先跳过，不检查它的时间、会话标识、内容列表。
      if (msg.from_user_id !== input.userId) continue
      spoke = true
      if (refreshWord !== null && Array.isArray(msg.item_list)) {
        for (const item of msg.item_list) {
          if (!isRecord(item) || item.type !== 1) continue
          const textItem = item.text_item
          if (!isRecord(textItem) || typeof textItem.text !== 'string') {
            continue
          }
          if (textItem.text.trim() === refreshWord) {
            refreshMatched = true
            // 同一次收到好几句刷新用的话时，用最后那一句的键去重。
            refreshKey = messageDedupeKey(msg)
          }
        }
      }
      const createTimeRaw = msg.create_time_ms
      const createTime =
        typeof createTimeRaw === 'number' && Number.isFinite(createTimeRaw)
          ? createTimeRaw
          : null
      if (createTime !== null) {
        lastSpokeAt =
          lastSpokeAt === null ? createTime : Math.max(lastSpokeAt, createTime)
      }
      const tokenValue = msg.context_token
      if (typeof tokenValue === 'string' && tokenValue.length > 0) {
        if (createTime !== null) {
          // 有时间的新消息优先；同一时间后出现的算更新的。
          if (
            contextTokenTime === null ||
            createTime >= contextTokenTime
          ) {
            contextToken = tokenValue
            contextTokenTime = createTime
          }
        } else if (contextTokenTime === null) {
          // 没有时间的消息不能盖掉已经有时间的会话标识。
          contextToken = tokenValue
        }
      }
    }
  }
  return {
    status: 'ok',
    cursor,
    spoke,
    lastSpokeAt,
    contextToken,
    userId: spoke ? input.userId : null,
    ...(input.refreshWord !== undefined
      ? { refreshMatched, refreshKey }
      : {}),
  }
}

/** 发一条文字消息。请求发出去后超时/断线一律算 unconfirmed，不自动重发。 */
export async function sendText(
  input: {
    token: string
    base?: string
    userId: string
    contextToken: string
    text: string
    clientId: string
  },
  deps: ClawbotDeps,
): Promise<SendTextResult> {
  if (
    !isNonEmptyString(input.token) ||
    !isNonEmptyString(input.userId) ||
    !isNonEmptyString(input.contextToken) ||
    typeof input.text !== 'string' ||
    input.text.length === 0 ||
    !isNonEmptyString(input.clientId)
  ) {
    return { status: 'failed', reason: 'invalidInput', code: null }
  }
  const base = resolveBase(input.base)
  if (!base) return { status: 'failed', reason: 'invalidBase', code: null }
  const raw = await requestRaw(deps.fetch, {
    url: `${base}/ilink/bot/sendmessage`,
    method: 'POST',
    headers: buildHeaders(deps, input.token),
    body: JSON.stringify({
      msg: {
        from_user_id: '',
        to_user_id: input.userId,
        client_id: input.clientId,
        message_type: 2,
        message_state: 2,
        item_list: [{ type: 1, text_item: { text: input.text } }],
        context_token: input.contextToken,
      },
      base_info: baseInfo(),
    }),
    timeoutMs: CLAWBOT_TIMEOUTS.sendTextMs,
  })
  if (raw.kind === 'failure') {
    if (raw.reason === 'timeout' || raw.reason === 'network') {
      return { status: 'unconfirmed', reason: raw.reason }
    }
    return { status: 'failed', reason: raw.reason, code: null }
  }
  if (raw.status >= 300) {
    return {
      status: 'failed',
      reason:
        raw.status >= 300 && raw.status < 400 ? 'redirectStatus' : 'http',
      code: raw.status,
    }
  }
  const parsed = parseClawbotJson(raw.text)
  if (!parsed.ok) {
    return { status: 'failed', reason: 'invalidJson', code: null }
  }
  if (!isRecord(parsed.value)) {
    return { status: 'failed', reason: 'invalidResponse', code: null }
  }
  const record = parsed.value
  const ret = readOptionalNumber(record, 'ret')
  const errcode = readOptionalNumber(record, 'errcode')
  const errmsg = readOptionalString(record, 'errmsg')
  if (!ret.ok || !errcode.ok || !errmsg.ok) {
    return { status: 'failed', reason: 'invalidResponse', code: null }
  }
  if (ret.value === -14 || errcode.value === -14) {
    return { status: 'needRebind' }
  }
  if (ret.value === -2 || errcode.value === -2) {
    return { status: 'paused' }
  }
  const apiCode =
    ret.value !== undefined && ret.value !== 0
      ? ret.value
      : errcode.value !== undefined && errcode.value !== 0
        ? errcode.value
        : undefined
  if (apiCode !== undefined) {
    return { status: 'failed', reason: 'api', code: apiCode }
  }
  const messageId = record.message_id
  if (typeof messageId === 'string') {
    const trimmed = messageId.trim()
    if (trimmed.length === 0) {
      return { status: 'unconfirmed', reason: 'missingMessageId' }
    }
    if (/^-?\d+$/.test(trimmed)) {
      try {
        if (BigInt(trimmed) <= 0n) {
          return { status: 'unconfirmed', reason: 'missingMessageId' }
        }
      } catch {
        return { status: 'unconfirmed', reason: 'missingMessageId' }
      }
    }
    return { status: 'sent', messageId: trimmed }
  }
  if (typeof messageId === 'number' && Number.isFinite(messageId)) {
    if (messageId <= 0) {
      return { status: 'unconfirmed', reason: 'missingMessageId' }
    }
    return { status: 'sent', messageId: String(messageId) }
  }
  if (messageId === undefined || messageId === null) {
    return { status: 'unconfirmed', reason: 'missingMessageId' }
  }
  return { status: 'failed', reason: 'invalidResponse', code: null }
}
