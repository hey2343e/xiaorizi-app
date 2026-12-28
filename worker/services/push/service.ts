// 微信推送的业务层：绑定、状态、收消息、发送和测试。
// 只依赖 platform/ 适配层、shared/ 和同级推送适配器；不直接读 env 密钥，不写日志。
import {
  CLAWBOT_PENDING_HELLO_TTL_MS,
  CLAWBOT_PENDING_QR_TTL_MS,
  CLAWBOT_WAIT_MAX_MS,
  PUSH_ERROR_WORDS,
  PUSH_TEST_TEXT,
  SERVERCHAN_BAD_KEY_MESSAGE,
  pushLogItemsSchema,
  type AssistantStatusState,
  type ClawbotPushStatus,
  type PushLogItems,
  type PushLogKind,
  type PushLogTried,
  type PushStatus,
  type PushVia,
  type ServerchanPushStatus,
} from '../../../shared/schemas/push.ts'
import { parseNotify, type Notify } from '../../../shared/schemas/notify.ts'
import {
  CLAWBOT_FALLBACK_HINTS,
  buildLegacyPushPayload,
  buildLegacyPushPayloadWithHint,
  buildPushPayload,
  buildPushPayloadWithHint,
  composePushText,
  composePushTextWithHints,
  fitPushTitle,
} from '../../../shared/logic/pushText.ts'
import {
  DEFAULT_CLAWBOT_CARE,
  renderClawbotTenText,
  renderedClawbotTextHasBanned,
  type ClawbotCare,
} from '../../../shared/logic/clawbotCare.ts'
import { DEFAULT_TIME_ZONE } from '../../../shared/logic/timezone.ts'
import { shouldSendNearDayNudge } from '../../../shared/logic/clawbotNudge.ts'
import { renderClawbotNudgeText } from '../../../shared/logic/clawbotCare.ts'
import { ApiError, ERROR_CODES } from '../../errors.ts'
import {
  decryptText,
  encryptText,
  type EncryptionKeyLike,
  type PreparedEncryptionKey,
} from '../../platform/crypto.ts'
import { batchRaw, queryRaw, type Database } from '../../platform/db.ts'
import { newUuidV7 } from '../../platform/id.ts'
import { CLAWBOT_PROTOCOL, checkQr, getUpdates, requestQr, sendText, type ClawbotDeps } from './clawbot.ts'
import {
  CLAWBOT_WINDOW,
  getClawbotWindow,
  type ClawbotLastSendResult,
} from './clawbotWindow.ts'
import type { FetchLike } from './http.ts'
import {
  SENDKEY_ERRORS,
  checkSendKey,
  maskSendKey,
  sendServerchan,
} from './serverchan.ts'
import {
  ASSISTANT_FALLBACK_HINTS,
  sendAssistant,
  type SendAssistantResult,
} from './assistant.ts'
import type { AssistantPushConfig } from '../../platform/secrets.ts'

export interface PushServiceDeps {
  key: Uint8Array | null
  /** 定时任务等一次运行里预先导入好的钥匙；没传时每次重新 importKey。 */
  cryptoKey?: PreparedEncryptionKey | null
  /** 管理员账号部署时配好的微信助理代发配置；别人没有。 */
  assistant?: AssistantPushConfig | null
  /** 定时程序可选的 ASSISTANT 服务绑定：只有发微信助理时用它。 */
  assistantFetch?: FetchLike
  /** 当前账号的角色，用来判断是不是那个管理员。 */
  role?: 'admin' | 'user'
  fetch: FetchLike
  now: () => number
  random: () => number
}

function isAssistantAccount(deps: PushServiceDeps): boolean {
  return deps.role === 'admin' && deps.assistant != null
}

const PURPOSE_CLAWBOT = 'push:clawbot'
const PURPOSE_SERVERCHAN = 'push:serverchan'
const PURPOSE_CLAWBOT_SESSION = 'push:clawbot-session'
const PURPOSE_PENDING = 'push:pending'

const DEFAULT_CLAWBOT_STATE = 'ok' as const

type Provider = 'clawbot' | 'serverchan'
type AttemptVia = Provider | 'assistant'

export interface ChannelRow {
  id: string
  user_id: string
  provider: string
  secret_encrypted: string
  enabled: number
  last_success_at: string | null
  last_error: string | null
  session_encrypted: string | null
  updates_cursor: string | null
  last_spoke_at: string | null
  state: string | null
  created_at: string
  /** 通过 user_prefs 联表带出来的 notify；没有这一行或旧查询里可能没有 */
  prefs_notify?: string | null
}

interface ClawbotSecret {
  token: string
  userId: string
  botId: string
  base: string
}

type PendingData =
  | {
      v: 1
      step: 'qr'
      qrcode: string
      base: string
      expiresAtMs: number
    }
  | {
      v: 1
      step: 'hello'
      base: string
      token: string
      userId: string
      botId: string
      cursor: string
      expiresAtMs: number
    }

interface PushLogRow {
  id: string
  status: string
  items: string
  kind: string
  created_at: string
  dedupe_key?: string
}

const SERVERCHAN_LIMITED_RETRY_MS = 3 * 60 * 1000

/** 定时提醒也要按同一套规则判断失败记录还能不能重试。 */
export const PUSH_LIMITED_RETRY_MS = SERVERCHAN_LIMITED_RETRY_MS

export function parsePushLogItems(raw: string): PushLogItems {
  return parseItems(raw)
}

/** 只有确定没送到、还能重试的 failed 才不算发过。 */
export function pushLogFailedCanRetry(
  row: { status: string; kind: string; items: string; created_at: string },
  now: number,
): boolean {
  if (row.status !== 'failed') return false
  if (row.kind === 'test') return false
  const items = parseItems(row.items)
  const lastTried = items.tried[items.tried.length - 1]
  if (lastTried?.result === 'unconfirmed') return false
  if (lastTried?.result === 'limited') {
    const createdMs = parseTimeMs(row.created_at)
    if (
      createdMs !== null &&
      now - createdMs < SERVERCHAN_LIMITED_RETRY_MS
    ) {
      return false
    }
  }
  return true
}

function requireKey(deps: PushServiceDeps): EncryptionKeyLike {
  if (!deps.key) {
    throw new ApiError(
      503,
      ERROR_CODES.NOT_CONFIGURED,
      '服务器还没配好微信推送',
    )
  }
  return deps.cryptoKey ?? deps.key
}

function clawbotDeps(deps: PushServiceDeps): ClawbotDeps {
  return { fetch: deps.fetch, now: deps.now, random: deps.random }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isoFromMs(ms: number): string {
  return new Date(ms).toISOString()
}

function parseTimeMs(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function parseItems(raw: string): PushLogItems {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return { keys: [], tried: [] }
  }
  // 旧的空数组 [] 也要能读，当成没试过。
  if (Array.isArray(value)) {
    return { keys: [], tried: [] }
  }
  const parsed = pushLogItemsSchema.safeParse(value)
  if (!parsed.success) {
    return { keys: [], tried: [] }
  }
  return parsed.data
}

function serializeItems(items: PushLogItems): string {
  return JSON.stringify(items)
}

async function encryptSecret(
  key: EncryptionKeyLike,
  plaintext: string,
  userId: string,
  purpose: string,
): Promise<string> {
  const encrypted = await encryptText(key, plaintext, { userId, purpose })
  if (!encrypted) {
    throw new ApiError(
      503,
      ERROR_CODES.NOT_CONFIGURED,
      '服务器还没配好微信推送',
    )
  }
  return encrypted
}

async function decryptSecret(
  key: EncryptionKeyLike,
  encrypted: string,
  userId: string,
  purpose: string,
): Promise<string | null> {
  return decryptText(key, encrypted, { userId, purpose })
}

function parseClawbotSecret(raw: string | null): ClawbotSecret | null {
  if (raw === null) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(value)) return null
  const { token, userId, botId, base } = value
  if (
    typeof token !== 'string' ||
    token.length === 0 ||
    typeof userId !== 'string' ||
    userId.length === 0 ||
    typeof botId !== 'string' ||
    typeof base !== 'string' ||
    base.length === 0
  ) {
    return null
  }
  return { token, userId, botId, base }
}

function parsePending(raw: string): PendingData | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(value)) return null
  if (value.v !== 1) return null
  if (
    typeof value.base !== 'string' ||
    value.base.length === 0 ||
    typeof value.expiresAtMs !== 'number' ||
    !Number.isFinite(value.expiresAtMs)
  ) {
    return null
  }
  if (value.step === 'qr') {
    if (typeof value.qrcode !== 'string' || value.qrcode.length === 0) {
      return null
    }
    return {
      v: 1,
      step: 'qr',
      qrcode: value.qrcode,
      base: value.base,
      expiresAtMs: value.expiresAtMs,
    }
  }
  if (value.step === 'hello') {
    if (
      typeof value.token !== 'string' ||
      value.token.length === 0 ||
      typeof value.userId !== 'string' ||
      value.userId.length === 0 ||
      typeof value.botId !== 'string' ||
      typeof value.cursor !== 'string'
    ) {
      return null
    }
    return {
      v: 1,
      step: 'hello',
      base: value.base,
      token: value.token,
      userId: value.userId,
      botId: value.botId,
      cursor: value.cursor,
      expiresAtMs: value.expiresAtMs,
    }
  }
  return null
}

async function encryptPending(
  key: EncryptionKeyLike,
  userId: string,
  pending: PendingData,
): Promise<string> {
  return encryptSecret(key, JSON.stringify(pending), userId, PURPOSE_PENDING)
}

async function decryptPending(
  key: EncryptionKeyLike,
  userId: string,
  pending: string,
  now: number,
): Promise<PendingData | null> {
  const plain = await decryptSecret(key, pending, userId, PURPOSE_PENDING)
  if (plain === null) return null
  const data = parsePending(plain)
  if (!data) return null
  if (now >= data.expiresAtMs) return null
  return data
}

/**
 * 同一次绑定（同一个 pending）算出来的固定编号：只用来挡住重复写入。
 * 用 SHA-256 单向算，拿编号反推不出令牌，也不写进日志。
 */
async function bindingIdForPending(
  userId: string,
  rawPending: string,
): Promise<string> {
  const input = new TextEncoder().encode(
    `push:clawbot-binding\u0000${userId}\u0000${rawPending}`,
  )
  const digest = await crypto.subtle.digest('SHA-256', input)
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  return `bind-${hex}`
}

async function loadChannelRows(
  db: Database,
  userId: string,
): Promise<Map<Provider, ChannelRow>> {
  const rows = await queryRaw<ChannelRow>(
    db,
    `SELECT p.id, p.user_id, p.provider, p.secret_encrypted, p.enabled,
            p.last_success_at, p.last_error, p.session_encrypted,
            p.updates_cursor, p.last_spoke_at, p.state, p.created_at,
            up.notify AS prefs_notify
       FROM push_channels p
       LEFT JOIN user_prefs up ON up.user_id = p.user_id
      WHERE p.user_id = ?`,
    [userId],
  )
  const map = new Map<Provider, ChannelRow>()
  for (const row of rows) {
    if (row.provider === 'clawbot' || row.provider === 'serverchan') {
      map.set(row.provider, row)
    }
  }
  return map
}

function batchChangedRows(
  results: Awaited<ReturnType<typeof batchRaw>>,
): number {
  let total = 0
  for (const result of results) {
    const changes = result?.meta?.changes
    if (typeof changes === 'number' && Number.isFinite(changes)) {
      total += changes
    }
  }
  return total
}

async function markChannelState(
  db: Database,
  channelId: string,
  userId: string,
  provider: Provider,
  state: string,
  error: string,
): Promise<void> {
  await batchRaw(db, [
    {
      sql: `UPDATE push_channels
               SET state = ?, last_error = ?
             WHERE id = ? AND user_id = ? AND provider = ?`,
      params: [state, error, channelId, userId, provider],
    },
  ])
}

async function updateClawbotChannel(
  db: Database,
  channelId: string,
  userId: string,
  result: string,
  nowIso: string,
  lastSpokeAt: string | null,
): Promise<void> {
  if (result === 'sent') {
    await batchRaw(db, [
      {
        sql: `UPDATE push_channels
                 SET last_success_at = ?,
                     last_error = CASE WHEN state = 'ok' THEN NULL ELSE last_error END
               WHERE id = ? AND user_id = ? AND provider = 'clawbot'`,
        params: [nowIso, channelId, userId],
      },
    ])
    return
  }
  if (result === 'paused') {
    // 发到一半他刚好说了话时，last_spoke_at 已经变了，不能再写回「停了」。
    await batchRaw(db, [
      {
        sql: `UPDATE push_channels
                 SET state = 'paused', last_error = ?
               WHERE id = ? AND user_id = ? AND provider = 'clawbot'
                 AND COALESCE(last_spoke_at, '') = ?`,
        params: [
          PUSH_ERROR_WORDS.paused,
          channelId,
          userId,
          lastSpokeAt ?? '',
        ],
      },
    ])
    return
  }
  if (result === 'needRebind') {
    await markChannelState(
      db,
      channelId,
      userId,
      'clawbot',
      'broken',
      PUSH_ERROR_WORDS.needRebind,
    )
    return
  }
  if (result === 'unconfirmed') {
    await batchRaw(db, [
      {
        sql: `UPDATE push_channels SET last_error = ?
               WHERE id = ? AND user_id = ? AND provider = 'clawbot'`,
        params: [PUSH_ERROR_WORDS.unconfirmed, channelId, userId],
      },
    ])
    return
  }
  await batchRaw(db, [
    {
      sql: `UPDATE push_channels SET last_error = ?
             WHERE id = ? AND user_id = ? AND provider = 'clawbot'`,
      params: [PUSH_ERROR_WORDS.failed, channelId, userId],
    },
  ])
}

async function updateServerchanChannel(
  db: Database,
  channelId: string,
  userId: string,
  result: string,
  nowIso: string,
): Promise<void> {
  if (result === 'sent') {
    await batchRaw(db, [
      {
        sql: `UPDATE push_channels
                 SET last_success_at = ?,
                     last_error = CASE WHEN state = 'ok' THEN NULL ELSE last_error END
               WHERE id = ? AND user_id = ? AND provider = 'serverchan'`,
        params: [nowIso, channelId, userId],
      },
    ])
    return
  }
  if (result === 'badKey') {
    await markChannelState(
      db,
      channelId,
      userId,
      'serverchan',
      'broken',
      PUSH_ERROR_WORDS.badKey,
    )
    return
  }
  const word =
    result === 'quota'
      ? PUSH_ERROR_WORDS.quota
      : result === 'limited'
        ? PUSH_ERROR_WORDS.limited
        : result === 'unconfirmed'
          ? PUSH_ERROR_WORDS.unconfirmed
          : PUSH_ERROR_WORDS.failed
  await batchRaw(db, [
    {
      sql: `UPDATE push_channels SET last_error = ?
             WHERE id = ? AND user_id = ? AND provider = 'serverchan'`,
      params: [word, channelId, userId],
    },
  ])
}

async function loadClawbotLogs(
  db: Database,
  userId: string,
  lastSpokeAt: string | null,
): Promise<Array<{ createdAt: string; items: PushLogItems }>> {
  // 没说过话就没有「说了以后发了几条」要数，不查库。
  if (lastSpokeAt === null) return []
  const spokeMs = parseTimeMs(lastSpokeAt)
  if (spokeMs === null) return []
  const rows = await queryRaw<{ created_at: string; items: string }>(
    db,
    `SELECT created_at, items
       FROM push_log
      WHERE user_id = ? AND created_at > ? AND items LIKE '%clawbot%'
      ORDER BY created_at DESC`,
    [userId, isoFromMs(spokeMs)],
  )
  return rows.map((row) => ({
    createdAt: row.created_at,
    items: parseItems(row.items),
  }))
}

function defaultCare(): ClawbotCare {
  return {
    word: DEFAULT_CLAWBOT_CARE.word,
    reply: DEFAULT_CLAWBOT_CARE.reply,
    ten: { ...DEFAULT_CLAWBOT_CARE.ten },
    nudge: { ...DEFAULT_CLAWBOT_CARE.nudge },
  }
}

function parseRowNotify(row: ChannelRow): { care: ClawbotCare; tz: string } {
  if (typeof row.prefs_notify !== 'string') {
    return { care: defaultCare(), tz: DEFAULT_TIME_ZONE }
  }
  try {
    const parsed: unknown = JSON.parse(row.prefs_notify)
    const notify: Notify = parseNotify(parsed)
    return { care: notify.clawbot, tz: notify.tz }
  } catch {
    return { care: defaultCare(), tz: DEFAULT_TIME_ZONE }
  }
}

function hasTenSaidSince(
  logs: Array<{ createdAt: string; items: PushLogItems }>,
  lastSpokeAt: string | null,
): boolean {
  if (lastSpokeAt === null) return false
  const spokeMs = parseTimeMs(lastSpokeAt)
  if (spokeMs === null) return false
  for (const log of logs) {
    const logMs = parseTimeMs(log.createdAt)
    if (logMs === null || logMs <= spokeMs) continue
    if (log.items.tenSaid === true) return true
  }
  return false
}

function countClawbotSendsSince(
  logs: Array<{ createdAt: string; items: PushLogItems }>,
  lastSpokeAt: string | null,
): number {
  if (lastSpokeAt === null) return 0
  const spokeMs = parseTimeMs(lastSpokeAt)
  if (spokeMs === null) return 0
  let count = 0
  for (const log of logs) {
    const logMs = parseTimeMs(log.createdAt)
    if (logMs === null || logMs <= spokeMs) continue
    if (
      log.items.tried.some(
        (entry) =>
          entry.via === 'clawbot' &&
          (entry.result === 'sent' || entry.result === 'unconfirmed'),
      )
    ) {
      count += 1
    }
  }
  return count
}

function latestClawbotAttemptMs(
  logs: Array<{ createdAt: string; items: PushLogItems }>,
): number | null {
  for (const log of logs) {
    const has = log.items.tried.some((entry) => entry.via === 'clawbot')
    if (!has) continue
    const ms = parseTimeMs(log.createdAt)
    if (ms !== null) return ms
  }
  return null
}

async function decryptClawbot(
  key: EncryptionKeyLike,
  userId: string,
  row: ChannelRow,
  options: { needSession?: boolean } = {},
): Promise<{
  secret: ClawbotSecret
  session: string | null
} | null> {
  const raw = await decryptSecret(
    key,
    row.secret_encrypted,
    userId,
    PURPOSE_CLAWBOT,
  )
  if (raw === null) return null
  const secret = parseClawbotSecret(raw)
  if (!secret) return null
  if (options.needSession === false) {
    return { secret, session: null }
  }
  if (row.session_encrypted === null) {
    return { secret, session: null }
  }
  const session = await decryptSecret(
    key,
    row.session_encrypted,
    userId,
    PURPOSE_CLAWBOT_SESSION,
  )
  if (session === null || session.length === 0) return null
  return { secret, session }
}

interface ClawbotChannelInfo {
  id: string
  state: 'ok' | 'paused' | 'broken'
  remaining: number
  secret: ClawbotSecret
  session: string | null
  boundAt: string
  lastSpokeAt: string | null
  lastSendAt: number | null
  lastSendResult: ClawbotLastSendResult
  sentSinceSpoke: number
  tenSaid: boolean
  care: ClawbotCare
  tz: string
}

async function describeClawbotChannel(
  db: Database,
  userId: string,
  row: ChannelRow | undefined,
  deps: PushServiceDeps,
  now: number,
): Promise<ClawbotChannelInfo | null> {
  if (!row) return null
  const key = requireKey(deps)
  const decrypted = await decryptClawbot(key, userId, row)
  if (!decrypted) {
    // 解不开只是这一次用不了，不改数据库；换回对的钥匙就能恢复。
    const parsedNotify = parseRowNotify(row)
    return {
      id: row.id,
      state: 'broken',
      remaining: 0,
      secret: { token: '', userId: '', botId: '', base: '' },
      session: null,
      boundAt: row.created_at,
      lastSpokeAt: row.last_spoke_at,
      lastSendAt: null,
      lastSendResult: 'needRebind',
      sentSinceSpoke: 0,
      tenSaid: false,
      care: parsedNotify.care,
      tz: parsedNotify.tz,
    }
  }
  const logs = await loadClawbotLogs(db, userId, row.last_spoke_at)
  const sentSinceSpoke = countClawbotSendsSince(logs, row.last_spoke_at)
  const tenSaid = hasTenSaidSince(logs, row.last_spoke_at)
  const rowNotify = parseRowNotify(row)
  const remaining = Math.max(
    0,
    CLAWBOT_WINDOW.maxSendsPerHello - sentSinceSpoke,
  )
  const rowState =
    row.state === 'paused' || row.state === 'broken' ? row.state : 'ok'
  if (rowState === 'broken') {
    return {
      id: row.id,
      state: 'broken',
      remaining,
      secret: decrypted.secret,
      session: decrypted.session,
      boundAt: row.created_at,
      lastSpokeAt: row.last_spoke_at,
      lastSendAt: latestClawbotAttemptMs(logs),
      lastSendResult: 'needRebind',
      sentSinceSpoke,
      tenSaid,
      care: rowNotify.care,
      tz: rowNotify.tz,
    }
  }
  const boundAtMs = parseTimeMs(row.created_at) ?? now
  const window = getClawbotWindow({
    boundAt: boundAtMs,
    lastSpokeAt: parseTimeMs(row.last_spoke_at),
    sentSinceSpoke,
    lastSendResult: rowState === 'paused' ? 'paused' : null,
    lastSendAt: latestClawbotAttemptMs(logs),
    now,
  })
  let state: 'ok' | 'paused' | 'broken'
  if (window.status === 'needRebind') {
    state = 'broken'
  } else if (window.status === 'ok' || window.status === 'nearLimit') {
    state = 'ok'
  } else {
    state = 'paused'
  }
  return {
    id: row.id,
    state,
    remaining,
    secret: decrypted.secret,
    session: decrypted.session,
    boundAt: row.created_at,
    lastSpokeAt: row.last_spoke_at,
    lastSendAt: latestClawbotAttemptMs(logs),
    lastSendResult:
      state === 'broken'
        ? 'needRebind'
        : rowState === 'paused'
          ? 'paused'
          : null,
    sentSinceSpoke,
    tenSaid,
    care: rowNotify.care,
    tz: rowNotify.tz,
  }
}

async function describeServerchanChannel(
  userId: string,
  row: ChannelRow | undefined,
  deps: PushServiceDeps,
): Promise<{
  id: string
  state: 'ok' | 'broken'
  last4: string | null
  boundAt: string
} | null> {
  if (!row) return null
  const key = requireKey(deps)
  const secret = await decryptSecret(
    key,
    row.secret_encrypted,
    userId,
    PURPOSE_SERVERCHAN,
  )
  if (secret === null || checkSendKey(secret) !== null) {
    // 解不开只是这一次用不了，不改数据库；换回对的钥匙就能恢复。
    return {
      id: row.id,
      state: 'broken',
      last4: secret === null ? null : maskSendKey(secret).slice(-4),
      boundAt: row.created_at,
    }
  }
  return {
    id: row.id,
    state: row.state === 'broken' ? 'broken' : 'ok',
    last4: secret.slice(-4),
    boundAt: row.created_at,
  }
}

/**
 * 微信助理现在是哪种情况：只看最近一次带 assistant 的发送记录。
 * 在 SQL 里按时间倒序只取一条，不把发送记录全取出来。
 */
async function getAssistantState(
  db: Database,
  userId: string,
): Promise<AssistantStatusState> {
  const rows = await queryRaw<{ items: string }>(
    db,
    `SELECT items
       FROM push_log
      WHERE user_id = ?
        AND json_valid(items)
        AND EXISTS (
          SELECT 1
            FROM json_each(
              CASE
                WHEN json_type(json_extract(items, '$.tried')) = 'array'
                  THEN json_extract(items, '$.tried')
                ELSE '[]'
              END
            ) AS t
           WHERE json_extract(t.value, '$.via') = 'assistant'
        )
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [userId],
  )
  const row = rows[0]
  if (!row) return 'ok'
  const items = parseItems(row.items)
  for (let i = items.tried.length - 1; i >= 0; i -= 1) {
    const entry = items.tried[i]
    if (entry.via !== 'assistant') continue
    if (entry.result === 'sent') return 'ok'
    if (entry.result === 'paused') return 'paused'
    return 'failed'
  }
  return 'ok'
}

/** GET /api/push 返回的状态。没配 ENCRYPTION_KEY 时 ready=false，不碰密文。 */
export async function getPushStatus(
  db: Database,
  userId: string,
  deps: PushServiceDeps,
): Promise<PushStatus> {
  if (!deps.key) {
    return {
      ready: false,
      clawbot: {
        state: 'none',
        boundAt: null,
        lastSpokeAt: null,
        remaining: 0,
      },
      serverchan: { state: 'none', boundAt: null, last4: null },
    }
  }
  const rows = await loadChannelRows(db, userId)
  const now = deps.now()
  const assistantActive = isAssistantAccount(deps)
  // 微信助理账号以前绑过 ClawBot 留下的那一行不删、不用，状态也不从它来。
  const clawInfo = assistantActive
    ? null
    : await describeClawbotChannel(
        db,
        userId,
        rows.get('clawbot'),
        deps,
        now,
      )
  const serverInfo = await describeServerchanChannel(
    userId,
    rows.get('serverchan'),
    deps,
  )
  const clawbot: ClawbotPushStatus = clawInfo
    ? {
        state: clawInfo.state,
        boundAt: clawInfo.boundAt,
        lastSpokeAt: clawInfo.lastSpokeAt,
        remaining: clawInfo.remaining,
      }
    : {
        state: 'none',
        boundAt: null,
        lastSpokeAt: null,
        remaining: 0,
      }
  const serverchan: ServerchanPushStatus = serverInfo
    ? {
        state: serverInfo.state,
        boundAt: serverInfo.boundAt,
        last4: serverInfo.last4,
      }
    : { state: 'none', boundAt: null, last4: null }
  const result: PushStatus = { ready: true, clawbot, serverchan }
  if (assistantActive) {
    result.assistant = {
      state: await getAssistantState(db, userId),
    }
  }
  return result
}

/** POST /api/push/clawbot/qr：拿二维码，把中间状态加密成 pending。 */
export async function startClawbotQr(
  userId: string,
  deps: PushServiceDeps,
): Promise<{ url: string; pending: string; expiresAt: string }> {
  const key = requireKey(deps)
  const qr = await requestQr(clawbotDeps(deps))
  if (qr.status !== 'ok') {
    throw new ApiError(
      502,
      'UPSTREAM_FAILED',
      '微信没有给二维码，过一会儿再试',
    )
  }
  const now = deps.now()
  const expiresAtMs = now + CLAWBOT_PENDING_QR_TTL_MS
  const pending = await encryptPending(key, userId, {
    v: 1,
    step: 'qr',
    qrcode: qr.qrcode,
    base: CLAWBOT_PROTOCOL.baseUrl,
    expiresAtMs,
  })
  return { url: qr.url, pending, expiresAt: isoFromMs(expiresAtMs) }
}

export type ClawbotCheckStatus =
  | 'waiting'
  | 'scanned'
  | 'needCode'
  | 'wrongCode'
  | 'expired'
  | 'hello'
  | 'failed'

/** POST /api/push/clawbot/check：查一次扫码状态。 */
export async function checkClawbotPending(
  userId: string,
  rawPending: string,
  code: string | undefined,
  deps: PushServiceDeps,
): Promise<{ status: ClawbotCheckStatus; pending?: string }> {
  const key = requireKey(deps)
  const now = deps.now()
  const data = await decryptPending(key, userId, rawPending, now)
  if (!data || data.step !== 'qr') {
    return { status: 'expired' }
  }
  const verifyCode =
    code !== undefined && code !== '' ? code : undefined
  const result = await checkQr(
    { qrcode: data.qrcode, base: data.base, verifyCode },
    clawbotDeps(deps),
  )
  switch (result.status) {
    case 'waiting':
      return { status: 'waiting', pending: rawPending }
    case 'scanned':
      return { status: 'scanned', pending: rawPending }
    case 'needCode':
      return {
        status: result.reason === 'wrongCode' ? 'wrongCode' : 'needCode',
        pending: rawPending,
      }
    case 'expired':
      return { status: 'expired' }
    case 'redirect': {
      const next = await encryptPending(key, userId, {
        ...data,
        base: result.base,
      })
      return { status: 'waiting', pending: next }
    }
    case 'confirmed': {
      const expiresAtMs = now + CLAWBOT_PENDING_HELLO_TTL_MS
      const next = await encryptPending(key, userId, {
        v: 1,
        step: 'hello',
        base: result.base,
        token: result.token,
        userId: result.userId,
        botId: result.botId,
        cursor: '',
        expiresAtMs,
      })
      return { status: 'hello', pending: next }
    }
    case 'alreadyBound':
      return { status: 'expired' }
    case 'failed':
    default:
      return { status: 'failed' }
  }
}

/** POST /api/push/clawbot/hello：收一次消息，真说了话才换掉数据库里的绑定。 */
export async function helloClawbot(
  db: Database,
  userId: string,
  rawPending: string,
  deps: PushServiceDeps,
): Promise<
  | { status: 'waiting'; pending: string }
  | { status: 'bound'; push: PushStatus }
  | { status: 'expired' }
  | { status: 'failed' }
> {
  const key = requireKey(deps)
  const now = deps.now()
  const data = await decryptPending(key, userId, rawPending, now)
  if (!data || data.step !== 'hello') {
    return { status: 'expired' }
  }
  const result = await getUpdates(
    {
      token: data.token,
      base: data.base,
      cursor: data.cursor,
      timeoutMs: CLAWBOT_WAIT_MAX_MS,
      userId: data.userId,
    },
    clawbotDeps(deps),
  )
  if (result.status === 'needRebind') {
    return { status: 'expired' }
  }
  if (result.status === 'failed') {
    if (result.reason === 'timeout' || result.reason === 'network') {
      return { status: 'waiting', pending: rawPending }
    }
    return { status: 'failed' }
  }
  if (result.status !== 'ok') {
    return { status: 'failed' }
  }
  if (!result.spoke) {
    const next = await encryptPending(key, userId, {
      ...data,
      cursor: result.cursor,
    })
    return { status: 'waiting', pending: next }
  }
  if (!result.contextToken) {
    return { status: 'failed' }
  }
  const secret: ClawbotSecret = {
    token: data.token,
    userId: data.userId,
    botId: data.botId,
    base: data.base,
  }
  const secretEncrypted = await encryptSecret(
    key,
    JSON.stringify(secret),
    userId,
    PURPOSE_CLAWBOT,
  )
  const sessionEncrypted = await encryptSecret(
    key,
    result.contextToken,
    userId,
    PURPOSE_CLAWBOT_SESSION,
  )
  const spokeAtMs =
    result.lastSpokeAt !== null && Number.isFinite(result.lastSpokeAt)
      ? Math.min(result.lastSpokeAt, now)
      : now
  const nowIso = isoFromMs(now)
  const bindingId = await bindingIdForPending(userId, rawPending)
  await batchRaw(db, [
    {
      sql: `INSERT INTO push_channels (
              id, user_id, provider, secret_encrypted, enabled,
              last_success_at, last_error, session_encrypted,
              updates_cursor, last_spoke_at, state, created_at
            ) VALUES (?, ?, 'clawbot', ?, 1, NULL, NULL, ?, ?, ?, 'ok', ?)
            ON CONFLICT(user_id, provider) DO UPDATE SET
              id = excluded.id,
              secret_encrypted = excluded.secret_encrypted,
              enabled = excluded.enabled,
              last_success_at = excluded.last_success_at,
              last_error = excluded.last_error,
              session_encrypted = excluded.session_encrypted,
              updates_cursor = excluded.updates_cursor,
              last_spoke_at = excluded.last_spoke_at,
              state = excluded.state,
              created_at = excluded.created_at
            WHERE push_channels.id <> excluded.id`,
      params: [
        bindingId,
        userId,
        secretEncrypted,
        sessionEncrypted,
        result.cursor,
        isoFromMs(spokeAtMs),
        nowIso,
      ],
    },
  ])
  return {
    status: 'bound',
    push: await getPushStatus(db, userId, deps),
  }
}

export type ServerchanBindResult = 'sent' | 'failed' | 'quota'

/** PUT /api/push/serverchan：先查格式，再发测试；只有 badKey 不绑。 */
export async function bindServerchan(
  db: Database,
  userId: string,
  rawSendKey: string,
  deps: PushServiceDeps,
): Promise<{ push: PushStatus; result: ServerchanBindResult }> {
  const key = requireKey(deps)
  const sendKey = typeof rawSendKey === 'string' ? rawSendKey.trim() : ''
  const formatError = checkSendKey(sendKey)
  if (formatError !== null) {
    throw new ApiError(400, ERROR_CODES.INVALID_INPUT, formatError)
  }
  const sent = await sendServerchan(
    { sendKey, title: PUSH_TEST_TEXT, desp: PUSH_TEST_TEXT },
    { fetch: deps.fetch, now: deps.now },
  )
  if (sent.status === 'badKey') {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      SERVERCHAN_BAD_KEY_MESSAGE,
    )
  }
  const now = deps.now()
  const nowIso = isoFromMs(now)
  const result: ServerchanBindResult =
    sent.status === 'sent' ? 'sent' : sent.status === 'quota' ? 'quota' : 'failed'
  const lastError =
    sent.status === 'sent'
      ? null
      : sent.status === 'quota'
        ? PUSH_ERROR_WORDS.quota
        : sent.status === 'limited'
          ? PUSH_ERROR_WORDS.limited
          : sent.status === 'unconfirmed'
            ? PUSH_ERROR_WORDS.unconfirmed
            : PUSH_ERROR_WORDS.failed
  const secretEncrypted = await encryptSecret(
    key,
    sendKey,
    userId,
    PURPOSE_SERVERCHAN,
  )
  await batchRaw(db, [
    {
      sql: `INSERT INTO push_channels (
              id, user_id, provider, secret_encrypted, enabled,
              last_success_at, last_error, session_encrypted,
              updates_cursor, last_spoke_at, state, created_at
            ) VALUES (?, ?, 'serverchan', ?, 1, ?, ?, NULL, NULL, NULL, 'ok', ?)
            ON CONFLICT(user_id, provider) DO UPDATE SET
              id = excluded.id,
              secret_encrypted = excluded.secret_encrypted,
              enabled = excluded.enabled,
              last_success_at = excluded.last_success_at,
              last_error = excluded.last_error,
              session_encrypted = NULL,
              updates_cursor = NULL,
              last_spoke_at = NULL,
              state = 'ok',
              created_at = excluded.created_at`,
      params: [
        newUuidV7(),
        userId,
        secretEncrypted,
        sent.status === 'sent' ? nowIso : null,
        lastError,
        nowIso,
      ],
    },
  ])
  return {
    push: await getPushStatus(db, userId, deps),
    result,
  }
}

export async function deleteChannel(
  db: Database,
  userId: string,
  provider: Provider,
  deps: PushServiceDeps,
): Promise<PushStatus> {
  requireKey(deps)
  await batchRaw(db, [
    {
      sql: `DELETE FROM push_channels WHERE user_id = ? AND provider = ?`,
      params: [userId, provider],
    },
  ])
  return getPushStatus(db, userId, deps)
}

export type ClawbotPollOutcome =
  | 'none'
  | 'spoke'
  | 'needRebind'
  | 'failed'
  | 'undecryptable'

/**
 * 收一次 ClawBot 消息并把结果写回数据库，不再查状态。
 * 定时任务直接用它和已经取出来的那一行；网页的 pollClawbot 在它外面包一层。
 * 写回时带上「进度还是我拿到时的那个」，不一致就不写；换绑后 id 变了也不写。
 */
export async function pollClawbotOnce(
  db: Database,
  userId: string,
  row: ChannelRow,
  deps: PushServiceDeps,
  options: { timeoutMs?: number } = {},
): Promise<ClawbotPollOutcome> {
  const key = requireKey(deps)
  // 收消息用不到会话标识，不解它，省一次解密。
  const decrypted = await decryptClawbot(key, userId, row, {
    needSession: false,
  })
  if (!decrypted) {
    return 'undecryptable'
  }
  const oldCursor = row.updates_cursor ?? ''
  const assistantActive = isAssistantAccount(deps)
  const care = parseRowNotify(row).care
  const result = await getUpdates(
    {
      token: decrypted.secret.token,
      base: decrypted.secret.base,
      cursor: oldCursor,
      timeoutMs: options.timeoutMs ?? CLAWBOT_WAIT_MAX_MS,
      userId: decrypted.secret.userId,
      ...(assistantActive ? {} : { refreshWord: care.word }),
    },
    clawbotDeps(deps),
  )
  if (result.status === 'needRebind') {
    await markChannelState(
      db,
      row.id,
      userId,
      'clawbot',
      'broken',
      PUSH_ERROR_WORDS.needRebind,
    )
    return 'needRebind'
  }
  if (result.status !== 'ok') {
    // 超时算没说话；其他失败也不改状态和进度。
    return result.reason === 'timeout' ? 'none' : 'failed'
  }
  if (!result.spoke) {
    if (result.cursor === oldCursor) return 'none'
    await batchRaw(db, [
      {
        sql: `UPDATE push_channels
                 SET updates_cursor = ?
               WHERE id = ? AND user_id = ? AND provider = 'clawbot'
                 AND COALESCE(updates_cursor, '') = ?`,
        params: [result.cursor, row.id, userId, oldCursor],
      },
    ])
    return 'none'
  }
  const now = deps.now()
  const hasTime =
    result.lastSpokeAt !== null && Number.isFinite(result.lastSpokeAt)
  const spokeAtMs =
    hasTime && result.lastSpokeAt !== null
      ? Math.min(result.lastSpokeAt, now)
      : now
  let sessionEncrypted: string | null = null
  if (result.contextToken) {
    sessionEncrypted = await encryptSecret(
      key,
      result.contextToken,
      userId,
      PURPOSE_CLAWBOT_SESSION,
    )
  }
  const spokeIso = isoFromMs(spokeAtMs)
  const refreshKey =
    typeof result.refreshKey === 'string' && result.refreshKey.length > 0
      ? result.refreshKey
      : null
  // 只有进度真的变成新值、并且这一路按旧进度条件写进去了，才算推进了进度。
  // 旧回应不能盖掉更晚的说话时间。
  let progressAdvanced = false
  let spokeWritten = false
  if (result.cursor !== oldCursor) {
    const updated = await batchRaw(db, [
      {
        sql: `UPDATE push_channels
                 SET updates_cursor = ?,
                     session_encrypted = COALESCE(?, session_encrypted),
                     last_spoke_at = ?,
                     last_error = CASE WHEN state = 'broken' THEN last_error ELSE NULL END,
                     state = CASE WHEN state = 'broken' THEN 'broken' ELSE 'ok' END
               WHERE id = ? AND user_id = ? AND provider = 'clawbot'
                 AND COALESCE(updates_cursor, '') = ?
                 AND (last_spoke_at IS NULL OR last_spoke_at <= ?)`,
        params: [
          result.cursor,
          sessionEncrypted,
          spokeIso,
          row.id,
          userId,
          oldCursor,
          spokeIso,
        ],
      },
    ])
    progressAdvanced = batchChangedRows(updated) > 0
    spokeWritten = progressAdvanced
  }
  if (!progressAdvanced) {
    if (hasTime) {
      // 进度被另一路先推进了或没变：进度不动，但同一条绑定（id 没变）且这次说话
      // 比库里更晚（或库里没有）时，把说话时间、会话标识、state 补写进去。
      const patched = await batchRaw(db, [
        {
          sql: `UPDATE push_channels
                   SET session_encrypted = COALESCE(?, session_encrypted),
                       last_spoke_at = ?,
                       last_error = CASE WHEN state = 'broken' THEN last_error ELSE NULL END,
                       state = CASE WHEN state = 'broken' THEN 'broken' ELSE 'ok' END
                 WHERE id = ? AND user_id = ? AND provider = 'clawbot'
                   AND (last_spoke_at IS NULL OR last_spoke_at < ?)`,
          params: [
            sessionEncrypted,
            spokeIso,
            row.id,
            userId,
            spokeIso,
          ],
        },
      ])
      spokeWritten = batchChangedRows(patched) > 0
    } else {
      // 没有时间、进度也没变：不把「最后说话」改成现在，只补会话标识和状态。
      await batchRaw(db, [
        {
          sql: `UPDATE push_channels
                   SET session_encrypted = COALESCE(?, session_encrypted),
                       last_error = CASE WHEN state = 'broken' THEN last_error ELSE NULL END,
                       state = CASE WHEN state = 'broken' THEN 'broken' ELSE 'ok' END
                 WHERE id = ? AND user_id = ? AND provider = 'clawbot'`,
          params: [sessionEncrypted, row.id, userId],
        },
      ])
    }
  }
  if (
    result.refreshMatched === true &&
    care.reply !== null &&
    !assistantActive
  ) {
    // 回不回只看这一句回过没有，不看说话时间有没有写进去。
    // 两样键都没有时，只有真的把进度往前推成功的那一路才回。
    const replyKey = refreshKey === null ? null : `reply:${refreshKey}`
    if (replyKey !== null || progressAdvanced) {
      let sameBinding = progressAdvanced || spokeWritten
      if (!sameBinding) {
        const exists = await queryRaw<{ id: string }>(
          db,
          `SELECT id FROM push_channels
            WHERE id = ? AND user_id = ? AND provider = 'clawbot'`,
          [row.id, userId],
        )
        sameBinding = exists.length === 1
      }
      if (sameBinding) {
        try {
          await deliver(
            db,
            {
              userId,
              title: care.reply,
              lines: [],
              kind: 'alert',
              // 按那一句刷新用的话本身的编号或原样时间去重；两样都没有时只由
              // 推进了进度的那一路回，用这句的说话时间占位。
              dedupeKey: replyKey ?? `reply:${spokeIso}`,
              via: 'clawbot',
              retryOnFailed: false,
            },
            deps,
          )
        } catch {
          // 自动回发不出去由 deliver 记下，不拦住收消息的结果。
        }
      }
    }
  }
  return spokeWritten ? 'spoke' : 'none'
}

/**
 * 收一次 ClawBot 消息（网页「停了」页用），返回最新状态。
 * 写回时带上「进度还是我拿到时的那个」，不一致就不写，避免把新进度盖成旧的。
 */
export async function pollClawbot(
  db: Database,
  userId: string,
  deps: PushServiceDeps,
  options: { timeoutMs?: number } = {},
): Promise<PushStatus> {
  requireKey(deps)
  const rows = await loadChannelRows(db, userId)
  const row = rows.get('clawbot')
  if (row) {
    await pollClawbotOnce(db, userId, row, deps, options)
  }
  return getPushStatus(db, userId, deps)
}

export interface DeliverInput {
  userId: string
  title: string
  lines: readonly string[]
  /**
   * 每条提醒完整的文字（可能有好几行）。有它时 ClawBot 和微信助理按条拼，
   * 一条好几行也照旧保住换行，「还有 N 条」也按提醒条数算。
   */
  items?: readonly string[]
  /** 提醒的文字自己带「【小日子】」（能自己写的提醒）：程序不再另外补开头。 */
  ownPrefix?: boolean
  kind: PushLogKind
  dedupeKey?: string
  /** 同一分钟合并成一条时，按顺序列出所有 dedupe_key；第一条作为主 key。 */
  dedupeKeys?: readonly string[]
  via: PushVia
  /** 发不出去也不重试（自动回、快满一天）：默认 true */
  retryOnFailed?: boolean
  /** 快满一天那句：不接「几条没回」，发出去也算说过了 */
  suppressTenHint?: boolean
  /**
   * 快满一天专用：占位前核对库里最新的 last_spoke_at 还是不是选人时那个时间，
   * 变了（他刚又说了话）就不发也不占位。用下面已经取到的频道行，不多查一次库。
   */
  expectLastSpokeAt?: number | null
}

export interface DeliverResult {
  status: 'sent' | 'failed' | 'quota' | 'duplicate'
  via: AttemptVia | null
  fellBack: boolean
  error: string | null
}

async function claimPushLog(
  db: Database,
  userId: string,
  kind: PushLogKind,
  keys: readonly string[],
  nowIso: string,
  now: number,
  retryOnFailed = true,
): Promise<{ claimed: true; id: string } | { claimed: false }> {
  const dedupeKey = keys[0]
  if (!dedupeKey) return { claimed: false }
  const id = newUuidV7()
  const initialItems = serializeItems({ keys: [...keys], tried: [] })
  const keysJson = JSON.stringify(keys)
  const existing = await queryRaw<PushLogRow>(
    db,
    `SELECT id, status, items, kind, created_at, dedupe_key FROM push_log
      WHERE user_id = ?
        AND (
          dedupe_key IN (SELECT value FROM json_each(?))
          OR (
            CASE
              WHEN json_valid(items) AND json_type(items) = 'object'
              THEN EXISTS (
                SELECT 1 FROM json_each(items, '$.keys') AS je
                WHERE je.value IN (SELECT value FROM json_each(?))
              )
              ELSE 0
            END
          )
        )`,
    [userId, keysJson, keysJson],
  )
  if (existing.length > 0) {
    // 自动回、快满一天：同一个占位发不出去也不重试。
    if (!retryOnFailed) return { claimed: false }
    for (const row of existing) {
      if (!pushLogFailedCanRetry(row, now)) return { claimed: false }
    }
    // 重试时并入新到的条：优先沿用主 key 所在的那一行。
    const sorted = [...existing].sort((a, b) => {
      if (a.created_at !== b.created_at) {
        return a.created_at < b.created_at ? -1 : 1
      }
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })
    const target =
      existing.find((row) => row.dedupe_key === dedupeKey) ?? sorted[0]
    const claimed = await queryRaw<{ id: string }>(
      db,
      `UPDATE push_log
          SET status = 'pending', kind = ?, dedupe_key = ?, items = ?,
              error = NULL, created_at = ?
        WHERE id = ? AND user_id = ? AND status = 'failed' AND items = ?
        RETURNING id`,
      [kind, dedupeKey, initialItems, nowIso, target.id, userId, target.items],
    )
    if (claimed.length !== 1) return { claimed: false }
    return { claimed: true, id: target.id }
  }
  const inserted = await queryRaw<{ id: string }>(
    db,
    `INSERT INTO push_log (
       id, user_id, kind, dedupe_key, status, items, error, created_at
     )
     SELECT ?, ?, ?, ?, 'pending', ?, NULL, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM push_log
        WHERE user_id = ?
          AND (
            dedupe_key IN (SELECT value FROM json_each(?))
            OR (
              CASE
                WHEN json_valid(items) AND json_type(items) = 'object'
                THEN EXISTS (
                  SELECT 1 FROM json_each(items, '$.keys') AS je
                  WHERE je.value IN (SELECT value FROM json_each(?))
                )
                ELSE 0
              END
            )
          )
     )
     ON CONFLICT(user_id, dedupe_key) DO NOTHING
     RETURNING id`,
    [
      id,
      userId,
      kind,
      dedupeKey,
      initialItems,
      nowIso,
      userId,
      keysJson,
      keysJson,
    ],
  )
  if (inserted.length !== 1) return { claimed: false }
  return { claimed: true, id }
}

async function finishPushLog(
  db: Database,
  userId: string,
  id: string,
  status: 'sent' | 'failed',
  items: PushLogItems,
  error: string | null,
): Promise<void> {
  await batchRaw(db, [
    {
      sql: `UPDATE push_log SET status = ?, items = ?, error = ?
             WHERE id = ? AND user_id = ?`,
      params: [status, serializeItems(items), error, id, userId],
    },
  ])
}

function resolveDeliverKeys(input: DeliverInput): string[] {
  const raw = input.dedupeKeys && input.dedupeKeys.length > 0
    ? input.dedupeKeys
    : typeof input.dedupeKey === 'string'
      ? [input.dedupeKey]
      : []
  const keys: string[] = []
  const seen = new Set<string>()
  for (const key of raw) {
    if (typeof key !== 'string' || key.length === 0) continue
    if (seen.has(key)) continue
    seen.add(key)
    keys.push(key)
  }
  return keys
}

function clawbotResultToken(result: string): string {
  switch (result) {
    case 'sent':
      return 'sent'
    case 'paused':
      return 'paused'
    case 'needRebind':
      return 'needRebind'
    case 'unconfirmed':
      return 'unconfirmed'
    default:
      return 'failed'
  }
}

function serverchanResultToken(result: string): string {
  switch (result) {
    case 'sent':
      return 'sent'
    case 'quota':
      return 'quota'
    case 'limited':
      return 'limited'
    case 'badKey':
      return 'badKey'
    case 'unconfirmed':
      return 'unconfirmed'
    default:
      return 'failed'
  }
}

function shortErrorForResult(result: string): string {
  switch (result) {
    case 'quota':
      return PUSH_ERROR_WORDS.quota
    case 'limited':
      return PUSH_ERROR_WORDS.limited
    case 'badKey':
      return PUSH_ERROR_WORDS.badKey
    case 'paused':
      return PUSH_ERROR_WORDS.paused
    case 'needRebind':
      return PUSH_ERROR_WORDS.needRebind
    case 'unconfirmed':
      return PUSH_ERROR_WORDS.unconfirmed
    case 'broken':
      return PUSH_ERROR_WORDS.broken
    case 'banned':
      return PUSH_ERROR_WORDS.banned
    case 'noChannel':
      return PUSH_ERROR_WORDS.noChannel
    default:
      return PUSH_ERROR_WORDS.failed
  }
}

interface AttemptOutcome {
  token: string
  attemptedVia: AttemptVia | null
  /** 这条发出去以后要把「几条没回」记成说过了 */
  markTenSaid?: boolean
  /** 微信助理返回 404 且不是助理自己的 JSON：算没连上，不是助理出错 */
  assistantUnreachable?: boolean
}

function logAssistantAttempt(result: SendAssistantResult): void {
  if (result.status === 'sent') return
  const category =
    result.status === 'paused'
      ? 'paused'
      : result.status === 'unconfirmed'
        ? result.reason
        : result.reason === 'unreachable'
          ? 'unreachable'
          : 'error'
  const code =
    result.status === 'failed' && result.code !== null
      ? ` status=${result.code}`
      : ''
  // 只写类别和 HTTP 状态码数字，不写网址、密钥、正文或响应原文。
  console.log(`assistant send failed category=${category}${code}`)
}

async function attemptClawbotSend(
  db: Database,
  userId: string,
  input: DeliverInput,
  info: ClawbotChannelInfo,
  deps: PushServiceDeps,
  nowIso: string,
): Promise<AttemptOutcome> {
  if (!info.session) {
    // 没有会话标识只是这一次不能发，不改数据库。
    return { token: 'broken', attemptedVia: null }
  }
  let hint: string | null = null
  if (info.remaining <= CLAWBOT_WINDOW.nearLimitRemaining) {
    hint =
      info.remaining <= 1
        ? '（这是最后一条了，回我一个字就能接着收）'
        : `（还能再发 ${info.remaining - 1} 条，回我一个字就能接着收）`
  }
  let tenHint: string | null = null
  if (
    input.suppressTenHint !== true &&
    info.care.ten.enabled &&
    !info.tenSaid
  ) {
    // 这一条会是第几条：已经发出去的条数加这一条。
    const sendNumber = info.sentSinceSpoke + 1
    if (sendNumber >= info.care.ten.at) {
      const rendered = renderClawbotTenText(
        info.care.ten.text,
        info.care.word,
        sendNumber,
      )
      if (!renderedClawbotTextHasBanned(rendered)) tenHint = rendered
    }
  }
  const bodyLines = input.items ? [...input.items] : [input.title, ...input.lines]
  const hints = [hint, tenHint].filter(
    (line): line is string => line !== null,
  )
  const text =
    hints.length > 0
      ? composePushTextWithHints(bodyLines, hints, {
          escapeMarkdown: false,
          legacyPrefix: input.ownPrefix !== true,
        })
      : composePushText(bodyLines, {
          escapeMarkdown: false,
          legacyPrefix: input.ownPrefix !== true,
        })
  if (!text.ok) {
    return { token: 'banned', attemptedVia: null }
  }
  const sendBody = text.text
  const result = await sendText(
    {
      token: info.secret.token,
      base: info.secret.base,
      userId: info.secret.userId,
      contextToken: info.session,
      text: sendBody,
      clientId: newUuidV7(),
    },
    clawbotDeps(deps),
  )
  const token = clawbotResultToken(result.status)
  await updateClawbotChannel(
    db,
    info.id,
    userId,
    token,
    nowIso,
    info.lastSpokeAt,
  )
  const delivered = token === 'sent' || token === 'unconfirmed'
  const markTenSaid =
    delivered && (tenHint !== null || input.suppressTenHint === true)
  return { token, attemptedVia: 'clawbot', markTenSaid }
}

async function attemptServerchanSend(
  db: Database,
  userId: string,
  input: DeliverInput,
  sendKey: string,
  channelId: string,
  hint: string | null,
  deps: PushServiceDeps,
  nowIso: string,
): Promise<AttemptOutcome> {
  // 没有单独正文时旧行为是把标题当正文；标题太长会挪进正文，避免同一行写两遍。
  const titleOverflows = fitPushTitle(input.title).overflow !== null
  const singleOwnLine =
    input.ownPrefix === true &&
    input.lines.length === 0 &&
    !titleOverflows
  const bodyLines =
    input.lines.length > 0
      ? input.lines
      : titleOverflows
        ? []
        : [input.title]
  const payload =
    input.ownPrefix === true
      ? hint === null
        ? buildPushPayload({
            title: input.title,
            lines: bodyLines,
            escapeMarkdown: true,
            keepTitleLine: singleOwnLine,
          })
        : buildPushPayloadWithHint({
            title: input.title,
            lines: bodyLines,
            hint,
            escapeMarkdown: true,
            keepTitleLine: singleOwnLine,
          })
      : hint === null
        ? buildLegacyPushPayload({
            title: input.title,
            lines: bodyLines,
            escapeMarkdown: true,
          })
        : buildLegacyPushPayloadWithHint({
            title: input.title,
            lines: bodyLines,
            hint,
            escapeMarkdown: true,
          })
  if (!payload.ok) {
    return { token: 'banned', attemptedVia: null }
  }
  const result = await sendServerchan(
    { sendKey, title: payload.title, desp: payload.desp },
    { fetch: deps.fetch, now: deps.now },
  )
  const token = serverchanResultToken(result.status)
  await updateServerchanChannel(db, channelId, userId, token, nowIso)
  return { token, attemptedVia: 'serverchan' }
}

async function attemptAssistantSend(
  input: DeliverInput,
  config: AssistantPushConfig,
  deps: PushServiceDeps,
): Promise<AttemptOutcome> {
  // 文字和 ClawBot 一样拼：不转义、1500 字封顶、开头【小日子】、拦词照旧；
  // 不加「还能再发几条」的提示，那是微信助理自己加的。
  const bodyLines = input.items ? [...input.items] : [input.title, ...input.lines]
  const text = composePushText(bodyLines, {
    escapeMarkdown: false,
    legacyPrefix: input.ownPrefix !== true,
  })
  if (!text.ok) {
    return { token: 'banned', attemptedVia: null }
  }
  const result = await sendAssistant(
    { url: config.url, key: config.key, text: text.text },
    { fetch: deps.assistantFetch ?? deps.fetch, now: deps.now },
  )
  logAssistantAttempt(result)
  if (result.status === 'sent') {
    return { token: 'sent', attemptedVia: 'assistant' }
  }
  if (result.status === 'paused') {
    return { token: 'paused', attemptedVia: 'assistant' }
  }
  if (result.status === 'unconfirmed') {
    return { token: 'unconfirmed', attemptedVia: 'assistant' }
  }
  return {
    token: 'failed',
    attemptedVia: 'assistant',
    assistantUnreachable: result.reason === 'unreachable',
  }
}

/**
 * 发一条推送。先占 push_log（同一个 dedupeKey 只发一次；确定没送到的 failed
 * 可以重来），再按 via 选渠道。deliver 自己不循环重发。
 */
export async function deliver(
  db: Database,
  input: DeliverInput,
  deps: PushServiceDeps,
): Promise<DeliverResult> {
  const key = requireKey(deps)
  const keys = resolveDeliverKeys(input)
  if (keys.length === 0) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '请求内容不完整或格式不对',
    )
  }
  const assistantActive = isAssistantAccount(deps)
  if (input.via === 'assistant' && !assistantActive) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '请求内容不完整或格式不对',
    )
  }
  const now = deps.now()
  const nowIso = isoFromMs(now)
  // 先取最新的一行：快满一天要用最新的 last_spoke_at 再对一次，后面的渠道信息也复用这份。
  const rows = await loadChannelRows(db, input.userId)
  if (input.expectLastSpokeAt !== undefined) {
    const freshClaw = rows.get('clawbot')
    const latestLastSpokeAt = parseTimeMs(freshClaw?.last_spoke_at)
    if (latestLastSpokeAt !== input.expectLastSpokeAt) {
      return { status: 'duplicate', via: null, fellBack: false, error: null }
    }
  }
  const claim = await claimPushLog(
    db,
    input.userId,
    input.kind,
    keys,
    nowIso,
    now,
    input.retryOnFailed !== false,
  )
  if (!claim.claimed) {
    return { status: 'duplicate', via: null, fellBack: false, error: null }
  }
  const tried: PushLogTried[] = []
  let tenSaidForLog = false
  const finish = async (
    status: 'sent' | 'failed' | 'quota',
    via: AttemptVia | null,
    fellBack: boolean,
    errorToken: string | null,
  ): Promise<DeliverResult> => {
    await finishPushLog(
      db,
      input.userId,
      claim.id,
      status === 'sent' ? 'sent' : 'failed',
      {
        keys,
        tried,
        ...(tenSaidForLog ? { tenSaid: true } : {}),
      },
      errorToken,
    )
    return { status, via, fellBack, error: errorToken }
  }

  // 有拦词：不发，记 failed、error=banned。
  const bannedCheck = buildPushPayload({ title: input.title, lines: input.lines })
  if (!bannedCheck.ok) {
    return finish('failed', null, false, PUSH_ERROR_WORDS.banned)
  }

  // 微信助理账号以前绑过 ClawBot 留下的那一行不删、不用。
  const clawRow = assistantActive ? undefined : rows.get('clawbot')
  const serverRow = rows.get('serverchan')
  // 只发一种时不去解另一种的密文，免得钥匙或密文有问题时互相牵连。
  const clawInfo =
    assistantActive || input.via === 'serverchan'
      ? null
      : await describeClawbotChannel(db, input.userId, clawRow, deps, now)
  const serverInfo =
    input.via === 'clawbot' && !assistantActive
      ? null
      : await describeServerchanChannel(input.userId, serverRow, deps)
  const clawUsable =
    clawInfo !== null &&
    clawInfo.state === 'ok' &&
    clawInfo.secret.token.length > 0 &&
    clawInfo.session !== null
  const serverUsable = serverInfo !== null && serverInfo.state === 'ok'
  let serverKey = ''
  if (serverUsable && serverRow) {
    serverKey =
      (await decryptSecret(
        key,
        serverRow.secret_encrypted,
        input.userId,
        PURPOSE_SERVERCHAN,
      )) ?? ''
    if (serverKey === '' || checkSendKey(serverKey) !== null) {
      // 解不开或格式不对只是这一次用不了，不改数据库。
    }
  }
  const serverReallyUsable =
    serverUsable && serverKey !== '' && checkSendKey(serverKey) === null

  const attemptClawbot = async (): Promise<AttemptOutcome> => {
    if (!clawInfo || !clawUsable) {
      return { token: 'broken', attemptedVia: null }
    }
    return attemptClawbotSend(db, input.userId, input, clawInfo, deps, nowIso)
  }
  const attemptServerchan = async (
    hint: string | null = null,
  ): Promise<AttemptOutcome> => {
    if (!serverReallyUsable || !serverInfo) {
      return { token: 'broken', attemptedVia: null }
    }
    return attemptServerchanSend(
      db,
      input.userId,
      input,
      serverKey,
      serverInfo.id,
      hint,
      deps,
      nowIso,
    )
  }
  const attemptAssistant = async (): Promise<AttemptOutcome> => {
    if (!deps.assistant || !assistantActive) {
      return { token: 'broken', attemptedVia: null }
    }
    return attemptAssistantSend(input, deps.assistant, deps)
  }
  const recordTried = (outcome: AttemptOutcome): void => {
    if (outcome.markTenSaid === true) tenSaidForLog = true
    if (!outcome.attemptedVia) return
    tried.push({ via: outcome.attemptedVia, result: outcome.token })
  }
  const finishFromServer = async (
    outcome: AttemptOutcome,
    fellBack: boolean,
  ): Promise<DeliverResult> => {
    if (outcome.token === 'sent') {
      return finish('sent', 'serverchan', fellBack, null)
    }
    if (outcome.token === 'quota') {
      return finish(
        'quota',
        'serverchan',
        fellBack,
        PUSH_ERROR_WORDS.quota,
      )
    }
    if (outcome.token === 'banned') {
      return finish('failed', null, false, PUSH_ERROR_WORDS.banned)
    }
    return finish(
      'failed',
      outcome.attemptedVia ?? null,
      fellBack,
      shortErrorForResult(outcome.token),
    )
  }

  if (
    assistantActive &&
    (input.via === 'assistant' ||
      input.via === 'auto' ||
      input.via === 'clawbot')
  ) {
    // 微信助理没有查状态的办法，停了、出错了下一次也照样先试它。
    const outcome = await attemptAssistant()
    recordTried(outcome)
    if (outcome.token === 'sent') {
      return finish('sent', 'assistant', false, null)
    }
    if (outcome.token === 'banned') {
      return finish('failed', null, false, PUSH_ERROR_WORDS.banned)
    }
    if (input.via === 'auto' && serverReallyUsable) {
      const hint =
        outcome.token === 'paused'
          ? ASSISTANT_FALLBACK_HINTS.paused
          : outcome.assistantUnreachable === true
            ? ASSISTANT_FALLBACK_HINTS.unreachable
            : ASSISTANT_FALLBACK_HINTS.failed
      const fallback = await attemptServerchan(hint)
      recordTried(fallback)
      return finishFromServer(fallback, true)
    }
    return finish(
      'failed',
      outcome.attemptedVia ?? 'assistant',
      false,
      shortErrorForResult(outcome.token),
    )
  }

  if (input.via === 'clawbot') {
    if (!clawRow) {
      return finish('failed', 'clawbot', false, PUSH_ERROR_WORDS.noChannel)
    }
    if (!clawUsable) {
      const reason =
        clawInfo?.state === 'paused' ? 'paused' : PUSH_ERROR_WORDS.broken
      return finish('failed', 'clawbot', false, shortErrorForResult(reason))
    }
    const outcome = await attemptClawbot()
    recordTried(outcome)
    if (outcome.token === 'sent') {
      return finish('sent', 'clawbot', false, null)
    }
    if (outcome.token === 'banned') {
      return finish('failed', null, false, PUSH_ERROR_WORDS.banned)
    }
    return finish(
      'failed',
      outcome.attemptedVia ?? 'clawbot',
      false,
      shortErrorForResult(outcome.token),
    )
  }

  if (input.via === 'serverchan') {
    if (!serverRow) {
      return finish('failed', 'serverchan', false, PUSH_ERROR_WORDS.noChannel)
    }
    if (!serverReallyUsable) {
      return finish(
        'failed',
        'serverchan',
        false,
        shortErrorForResult('broken'),
      )
    }
    const outcome = await attemptServerchan()
    recordTried(outcome)
    return finishFromServer(outcome, false)
  }

  // auto：先用 ClawBot，没绑、停了、断了直接改用 Server酱，不去试。
  if (clawRow && clawUsable) {
    const outcome = await attemptClawbot()
    recordTried(outcome)
    if (outcome.token === 'sent') {
      return finish('sent', 'clawbot', false, null)
    }
    if (outcome.token === 'banned') {
      return finish('failed', null, false, PUSH_ERROR_WORDS.banned)
    }
    if (serverReallyUsable) {
      const hint =
        outcome.token === 'needRebind'
          ? CLAWBOT_FALLBACK_HINTS.rebind
          : CLAWBOT_FALLBACK_HINTS.recover
      const fallback = await attemptServerchan(hint)
      recordTried(fallback)
      return finishFromServer(fallback, true)
    }
    return finish(
      'failed',
      outcome.attemptedVia ?? null,
      false,
      shortErrorForResult(outcome.token),
    )
  }
  if (clawRow && !clawUsable) {
    // ClawBot 绑着但这次用不了：停了、断了、解不开，或状态正常却没有会话标识。
    // 有 Server酱 时算「改用」，正文最后带上对应的提醒；没有就照旧报错。
    const reason = clawInfo?.state === 'paused' ? 'paused' : 'broken'
    if (serverReallyUsable) {
      const hint =
        clawInfo?.state === 'broken'
          ? CLAWBOT_FALLBACK_HINTS.rebind
          : CLAWBOT_FALLBACK_HINTS.recover
      const outcome = await attemptServerchan(hint)
      recordTried(outcome)
      return finishFromServer(outcome, true)
    }
    return finish('failed', null, false, shortErrorForResult(reason))
  }
  if (serverReallyUsable) {
    const outcome = await attemptServerchan()
    recordTried(outcome)
    return finishFromServer(outcome, false)
  }
  const reason =
    clawInfo?.state === 'paused'
      ? 'paused'
      : clawRow || serverRow
        ? 'broken'
        : 'noChannel'
  return finish('failed', null, false, shortErrorForResult(reason))
}

interface NearDayCandidate {
  row: ChannelRow
  care: ClawbotCare
  lastSpokeAt: number
  lastSpokeIso: string
  dedupeKey: string
}

/**
 * 定时 Worker 每分钟顺便看「快满一天」：一次查出候选人的发送记录，合并成一条查询。
 * 只用 ClawBot，发不出去不改用 Server酱也不重试；条数用完、夜里都不发。
 * 返回这次发出去（或尝试占位）的人数，日志只记数字。
 */
export async function dispatchNearDayNudges(
  db: Database,
  rows: readonly ChannelRow[],
  skipUserIds: ReadonlySet<string>,
  deps: PushServiceDeps,
  now: number,
): Promise<number> {
  if (isAssistantAccount(deps)) return 0
  const candidates: NearDayCandidate[] = []
  for (const row of rows) {
    if (skipUserIds.has(row.user_id)) continue
    if (row.state === 'paused' || row.state === 'broken') continue
    const { care, tz } = parseRowNotify(row)
    if (!care.nudge.enabled) continue
    let master = true
    if (typeof row.prefs_notify === 'string') {
      try {
        master = parseNotify(JSON.parse(row.prefs_notify)).master
      } catch {
        master = true
      }
    }
    if (!master) continue
    const lastSpokeAt = parseTimeMs(row.last_spoke_at)
    if (lastSpokeAt === null) continue
    if (!shouldSendNearDayNudge({ lastSpokeAt, now, timeZone: tz })) {
      continue
    }
    const lastSpokeIso = isoFromMs(lastSpokeAt)
    candidates.push({
      row,
      care,
      lastSpokeAt,
      lastSpokeIso,
      dedupeKey: `nudge:${lastSpokeIso}`,
    })
  }
  if (candidates.length === 0) return 0
  // 提醒时间从早到晚排（约 20 小时没说话，越早说话的越早提醒）。
  candidates.sort(
    (a, b) =>
      a.lastSpokeAt - b.lastSpokeAt ||
      (a.row.user_id < b.row.user_id
        ? -1
        : a.row.user_id > b.row.user_id
          ? 1
          : 0),
  )

  const userIds = [...new Set(candidates.map((item) => item.row.user_id))]
  // 只查最近 24 小时的发送记录：快满一天只可能发生在最后一次说话后 20-24 小时内。
  const logSince = isoFromMs(now - 24 * 60 * 60 * 1000)
  const logRows: Array<{
    user_id: string
    created_at: string
    items: string
  }> = []
  // D1 一条语句最多 100 个绑定值：每批最多 90 个用户，外加时间条件。
  const USER_BATCH_SIZE = 90
  for (let start = 0; start < userIds.length; start += USER_BATCH_SIZE) {
    const batch = userIds.slice(start, start + USER_BATCH_SIZE)
    const placeholders = batch.map(() => '?').join(', ')
    const rows = await queryRaw<{
      user_id: string
      created_at: string
      items: string
    }>(
      db,
      `SELECT user_id, created_at, items
         FROM push_log
        WHERE user_id IN (${placeholders}) AND items LIKE '%clawbot%'
          AND created_at >= ?
        ORDER BY created_at DESC`,
      [...batch, logSince],
    )
    logRows.push(...rows)
  }
  const logsByUser = new Map<
    string,
    Array<{ createdAt: string; items: PushLogItems }>
  >()
  for (const log of logRows) {
    const list = logsByUser.get(log.user_id) ?? []
    list.push({ createdAt: log.created_at, items: parseItems(log.items) })
    logsByUser.set(log.user_id, list)
  }

  let attempted = 0
  for (const candidate of candidates) {
    if (attempted >= 10) break
    const logs = (logsByUser.get(candidate.row.user_id) ?? []).filter((log) => {
      const logMs = parseTimeMs(log.createdAt)
      return logMs !== null && logMs > candidate.lastSpokeAt
    })
    const sent = countClawbotSendsSince(logs, candidate.lastSpokeIso)
    if (sent >= CLAWBOT_WINDOW.maxSendsPerHello) continue
    // 已经占过位（发成功、没跑完或失败不再试）就跳过。
    if (logs.some((log) => log.items.keys.includes(candidate.dedupeKey))) {
      continue
    }
    const rendered = renderClawbotNudgeText(
      candidate.care.nudge.text,
      candidate.care.word,
    )
    if (renderedClawbotTextHasBanned(rendered)) continue
    attempted += 1
    try {
      await deliver(
        db,
        {
          userId: candidate.row.user_id,
          title: rendered,
          lines: [],
          kind: 'alert',
          dedupeKey: candidate.dedupeKey,
          via: 'clawbot',
          retryOnFailed: false,
          suppressTenHint: true,
          expectLastSpokeAt: candidate.lastSpokeAt,
        },
        deps,
      )
    } catch {
      // 这一次发不出去也不影响别人，不再重试。
    }
  }
  return attempted
}

/** POST /api/push/test：发一条测试，同一个人 5 秒一次、10 分钟最多 10 次。 */
export async function sendTest(
  db: Database,
  userId: string,
  via: PushVia,
  deps: PushServiceDeps,
): Promise<{
  result: 'sent' | 'failed' | 'quota' | 'paused'
  via: AttemptVia | null
  fellBack: boolean
  push: PushStatus
}> {
  requireKey(deps)
  const assistantActive = isAssistantAccount(deps)
  if (via === 'assistant' && !assistantActive) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '请求内容不完整或格式不对',
    )
  }
  const now = deps.now()
  const last5 = isoFromMs(now - 5_000)
  const last10Min = isoFromMs(now - 10 * 60_000)
  const recent = await queryRaw<{ created_at: string }>(
    db,
    `SELECT created_at FROM push_log
      WHERE user_id = ? AND kind = 'test' AND created_at > ?
      ORDER BY created_at DESC`,
    [userId, last5],
  )
  if (recent.length > 0) {
    throw new ApiError(
      429,
      'RATE_LIMITED',
      '点得太快了，过一会儿再试',
    )
  }
  const inWindow = await queryRaw<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM push_log
      WHERE user_id = ? AND kind = 'test' AND created_at > ?`,
    [userId, last10Min],
  )
  if ((inWindow[0]?.count ?? 0) >= 10) {
    throw new ApiError(
      429,
      'RATE_LIMITED',
      '测试发得太多了，过一会儿再试',
    )
  }
  const outcome = await deliver(
    db,
    {
      userId,
      title: PUSH_TEST_TEXT,
      lines: [],
      kind: 'test',
      // 5 秒一格，同一格里只有一个请求能占到；并发点很多次也只发一条。
      dedupeKey: `test:${Math.floor(now / 5_000)}`,
      via,
    },
    deps,
  )
  if (outcome.status === 'duplicate') {
    throw new ApiError(
      429,
      'RATE_LIMITED',
      '点得太快了，过一会儿再试',
    )
  }
  const result: 'sent' | 'failed' | 'quota' | 'paused' =
    outcome.status === 'sent'
      ? 'sent'
      : outcome.status === 'quota'
        ? 'quota'
        : assistantActive && outcome.error === PUSH_ERROR_WORDS.paused
          ? 'paused'
          : 'failed'
  return {
    result,
    via: outcome.via,
    fellBack: outcome.fellBack,
    push: await getPushStatus(db, userId, deps),
  }
}

export { SENDKEY_ERRORS }
export { DEFAULT_CLAWBOT_STATE }
