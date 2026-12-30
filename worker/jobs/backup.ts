// 每天自动备份到 Cloudflare KV，以及备份成功后的软删除清理与失败提醒。
// 定时程序每分钟总共只有 10 毫秒：只在 UTC 时间换算成北京时间的分钟数是 5 的倍数时
// 才碰 KV；03:00 以后、当天还没成功才备份，03:10 以后、当天备份已成功才清软删除。
// 取数时让 D1 直接拼好 JSON 文字（json_group_array(json_object(...))），
// 程序里不逐行解析、不逐行转；按人按表分批，单批估计会超过 D1 2 MB 上限就再分小。
import { zonedLocalDateTime } from '../../shared/logic/timezone.ts'
import type { PushServiceDeps } from '../services/push/service.ts'
import {
  createBackupFailedAlerts,
  dismissBackupFailedAlerts,
  notifyAdminsBackupFailed,
} from '../services/alerts.ts'
import { batchRaw, queryRaw, type Database } from '../platform/db.ts'
import type { AssistantPushConfig } from '../platform/secrets.ts'
import type { FetchLike } from '../services/push/http.ts'
import type { RequestBudget } from './requestBudget.ts'

/** 定时任务是 UTC 运行，备份和清理一律按北京时间算，不受任何人的手机时区影响。 */
const BEIJING_TIME_ZONE = 'Asia/Shanghai'
const BACKUP_PREFIX = 'backup/'
const BACKUP_STATE_KEY = 'backup-state'
const BACKUP_APP = 'xiaorizi'
const BACKUP_SCHEMA_VERSION = 1
/** 保留最新 30 份备份（不用 KV 自动过期，避免备份坏了一个月后旧的全被删光）。 */
export const BACKUP_KEEP_COUNT = 30
const BACKUP_START_MINUTES = 3 * 60
const CLEANUP_START_MINUTES = 3 * 60 + 10
const WECHAT_ALERT_START_MINUTES = 8 * 60
const SOFT_DELETE_KEEP_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000
/** D1 一个字符串最多 2 MB；多行批按 UTF-8 字节控制在 1 MB 以内，只有一行的批 1.9 MB 以内照存。 */
const MAX_BATCH_BYTES = 1_000_000
const MAX_SINGLE_VALUE_BYTES = 1_900_000
const PAGE_ROWS = 500
const JSON_ROW_OVERHEAD = 96
const WECHAT_MAX_RETRIES = 3
const WECHAT_MAX_ATTEMPTS = 1 + WECHAT_MAX_RETRIES

export const BACKUP_FAILED_ALERT_KIND = 'backup_failed'
export const BACKUP_FAILED_ALERT_MESSAGE = '今天的自动备份失败，还在接着试'
export const BACKUP_FAILED_PUSH_TEXT = '💾 今天的自动备份失败，还在接着试'

export interface BackupMetadata {
  userCount: number
  rowCounts: Record<string, number>
  bytes: number
}

export interface BackupState {
  lastSuccessDate: string | null
  failDate: string | null
  failCount: number
  alertDate: string | null
  wechatDate: string | null
  wechatTryDate: string | null
  wechatTryCount: number
  cleanupDate: string | null
  oldBackupCleanupDate: string | null
}

export interface BackupKv {
  get(key: string): Promise<string | null>
  put(key: string, value: string, metadata?: BackupMetadata): Promise<void>
  delete(key: string): Promise<void>
  listKeys(prefix: string): Promise<string[]>
}

export interface CpuTiming {
  pause: () => void
  resume: () => void
}

export interface BackupJobDeps {
  kv: BackupKv | null
  getDb: () => Database
  now: () => number
  key: Uint8Array | null
  fetch: FetchLike
  assistant?: AssistantPushConfig | null
  assistantFetch?: FetchLike
  budget?: RequestBudget
  random?: () => number
  /** 测试用：回传同步计算耗时（不含数据库和 KV 等待）。 */
  onCpu?: (ms: number) => void
}

export interface BackupRunResult {
  skipped: boolean
  backupKey: string | null
  bytes: number | null
  succeeded: boolean
}

/**
 * 备份清单：数据库里每一张表的每一列都写明「备」(true) 或「不备」(false)。
 * 以后加表加列忘了在这里写，测试会失败。
 */
export const BACKUP_COLUMNS: Record<string, Record<string, boolean>> = {
  alerts: {
    id: false,
    user_id: false,
    kind: false,
    message: false,
    created_at: false,
    dismissed_at: false,
  },
  invites: {
    id: false,
    code_hash: false,
    created_by: false,
    expires_at: false,
    used_by: false,
    used_at: false,
  },
  login_attempts: {
    key: false,
    failed_count: false,
    locked_until: false,
    updated_at: false,
  },
  push_channels: {
    id: false,
    user_id: false,
    provider: true,
    secret_encrypted: false,
    enabled: true,
    last_success_at: false,
    last_error: false,
    session_encrypted: false,
    updates_cursor: false,
    last_spoke_at: false,
    state: false,
    created_at: false,
  },
  push_log: {
    id: false,
    user_id: false,
    kind: false,
    dedupe_key: false,
    status: false,
    items: false,
    error: false,
    created_at: false,
  },
  recovery_codes: {
    id: false,
    user_id: false,
    code_hash: false,
    used_at: false,
  },
  sessions: {
    id: false,
    user_id: false,
    token_hash: false,
    expires_at: false,
    created_at: false,
    last_seen_at: false,
    user_agent: false,
  },
  shares: {
    id: true,
    owner_user_id: true,
    grantee_user_id: true,
    module: true,
    permission: true,
    show_fertility: true,
    share_intimacy: true,
    grantee_notify: true,
    created_at: true,
    revoked_at: true,
  },
  user_prefs: {
    user_id: true,
    theme: true,
    nav: true,
    notify: true,
    period_items: true,
    calendar: true,
    effects: true,
    updated_at: true,
  },
  users: {
    id: true,
    username: true,
    nickname: true,
    password_hash: false,
    password_salt: false,
    password_iterations: false,
    role: true,
    created_at: true,
    updated_at: false,
  },
  categories: {
    id: true,
    user_id: true,
    name: true,
    color: true,
    sort: true,
    is_default: true,
    parent_id: true,
    polarity: true,
    deviation_factor: true,
    created_at: true,
    updated_at: true,
    deleted_at: true,
  },
  events: {
    id: true,
    user_id: true,
    title: true,
    note: true,
    kind: true,
    category_id: true,
    date: true,
    all_day: true,
    start_time: true,
    end_time: true,
    tz: true,
    rule_type: true,
    rule_params: true,
    remind_minutes: true,
    quadrant: true,
    completed_at: true,
    save_id: true,
    visibility: true,
    created_at: true,
    updated_at: true,
    deleted_at: true,
  },
  event_overrides: {
    id: true,
    event_id: true,
    user_id: true,
    occurrence_date: true,
    action: true,
    patch: true,
    completed_at: true,
  },
  habits: {
    id: true,
    user_id: true,
    name: true,
    sort: true,
    status: true,
    created_at: true,
    updated_at: true,
    deleted_at: true,
  },
  habit_checkins: {
    id: true,
    habit_id: true,
    user_id: true,
    date: true,
    created_at: true,
  },
  makeup_cards: {
    id: true,
    user_id: true,
    source: true,
    earned_date: true,
    earned_habit_id: true,
    used_habit_id: true,
    used_date: true,
    created_at: true,
  },
  custom_symptoms: {
    id: true,
    user_id: true,
    name: true,
    created_at: true,
    deleted_at: true,
  },
  period_cycles: {
    id: true,
    owner_user_id: true,
    start_date: true,
    end_date: true,
    updated_by: true,
    created_at: true,
    updated_at: true,
    deleted_at: true,
  },
  daily_logs: {
    id: true,
    owner_user_id: true,
    date: true,
    flow: true,
    mood: true,
    symptoms: true,
    discharge: true,
    intimacy: true,
    protection: true,
    note: true,
    updated_by: true,
    created_at: true,
    updated_at: true,
  },
}

export const BACKUP_TABLE_ORDER = [
  'users',
  'user_prefs',
  'categories',
  'events',
  'event_overrides',
  'shares',
  'push_channels',
  'habits',
  'habit_checkins',
  'makeup_cards',
  'custom_symptoms',
  'period_cycles',
  'daily_logs',
] as const

export type BackupTableName = (typeof BACKUP_TABLE_ORDER)[number]
export type SerializedTables = Record<BackupTableName, string>

interface TableSpec {
  table: BackupTableName
  columns: string[]
  filterColumn: string
  orderBy: string
  parentColumn?: string
}

function backedColumnsFor(table: string): string[] {
  const columns = BACKUP_COLUMNS[table]
  if (!columns) return []
  return Object.entries(columns)
    .filter(([, backed]) => backed)
    .map(([column]) => column)
}

const TABLE_FILTERS: Record<
  BackupTableName,
  { filterColumn: string; orderBy: string; parentColumn?: string }
> = {
  users: { filterColumn: 'id', orderBy: 'id' },
  user_prefs: { filterColumn: 'user_id', orderBy: 'user_id' },
  categories: { filterColumn: 'user_id', orderBy: 'id' },
  events: { filterColumn: 'user_id', orderBy: 'id' },
  // 单次改动挂在日程上，也按 user_id 归到这个人。
  event_overrides: {
    filterColumn: 'user_id',
    orderBy: 'id',
    parentColumn: 'event_id',
  },
  // 共享关系由授权的人保留；被共享者不需要在备份里再存一份，否则还原会重复。
  shares: { filterColumn: 'owner_user_id', orderBy: 'id' },
  // 密码、令牌、会话标识、SendKey 都不备；只记绑过哪种、开关有没有开。
  push_channels: { filterColumn: 'user_id', orderBy: 'provider' },
  habits: { filterColumn: 'user_id', orderBy: 'id' },
  // 打卡记录只留挂在这份备份里的习惯上的。
  habit_checkins: {
    filterColumn: 'user_id',
    orderBy: 'id',
    parentColumn: 'habit_id',
  },
  makeup_cards: { filterColumn: 'user_id', orderBy: 'id' },
  custom_symptoms: { filterColumn: 'user_id', orderBy: 'id' },
  period_cycles: { filterColumn: 'owner_user_id', orderBy: 'id' },
  daily_logs: { filterColumn: 'owner_user_id', orderBy: 'id' },
}

const TABLE_SPECS: Record<BackupTableName, TableSpec> = Object.fromEntries(
  BACKUP_TABLE_ORDER.map((table) => {
    const filter = TABLE_FILTERS[table]
    return [
      table,
      {
        table,
        // 保持清单里的列顺序，保证每次导出文本稳定。
        columns: backedColumnsFor(table),
        filterColumn: filter.filterColumn,
        orderBy: filter.orderBy,
        ...(filter.parentColumn
          ? { parentColumn: filter.parentColumn }
          : {}),
      },
    ]
  }),
) as Record<BackupTableName, TableSpec>

/** 以后「导出全部数据」（只导出一个人）也用的单用户序列化函数。 */
export function serializeUserBackup(
  userId: string,
  tables: SerializedTables,
  exportedAt: string,
): string {
  const parts: string[] = [
    `{"app":"${BACKUP_APP}","schemaVersion":${BACKUP_SCHEMA_VERSION},` +
      `"exportedAt":${JSON.stringify(exportedAt)},` +
      `"userId":${JSON.stringify(userId)},"tables":{`,
  ]
  appendTables(parts, tables)
  parts.push('}}')
  return parts.join('')
}

function appendTables(parts: string[], tables: SerializedTables): void {
  for (let index = 0; index < BACKUP_TABLE_ORDER.length; index += 1) {
    const table = BACKUP_TABLE_ORDER[index]
    if (index > 0) parts.push(',')
    parts.push(`"${table}":`)
    parts.push(tables[table] ?? '[]')
  }
}

/** 全部用户备份 = 每个用户各套一层 { userId, tables }。 */
export function serializeFullBackup(
  users: ReadonlyArray<{ userId: string; tables: SerializedTables }>,
  exportedAt: string,
): string {
  const parts: string[] = [
    `{"app":"${BACKUP_APP}","schemaVersion":${BACKUP_SCHEMA_VERSION},` +
      `"exportedAt":${JSON.stringify(exportedAt)},"users":[`,
  ]
  for (let index = 0; index < users.length; index += 1) {
    const user = users[index]
    if (index > 0) parts.push(',')
    parts.push(`{"userId":${JSON.stringify(user.userId)},"tables":{`)
    appendTables(parts, user.tables)
    parts.push('}}')
  }
  parts.push(']}')
  return parts.join('')
}

function defaultState(): BackupState {
  return {
    lastSuccessDate: null,
    failDate: null,
    failCount: 0,
    alertDate: null,
    wechatDate: null,
    wechatTryDate: null,
    wechatTryCount: 0,
    cleanupDate: null,
    oldBackupCleanupDate: null,
  }
}

function parseState(raw: string | null): BackupState {
  if (raw === null) return defaultState()
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return defaultState()
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return defaultState()
  }
  const record = value as Record<string, unknown>
  const textOrNull = (key: string): string | null =>
    typeof record[key] === 'string' ? record[key] : null
  return {
    lastSuccessDate: textOrNull('lastSuccessDate'),
    failDate: textOrNull('failDate'),
    failCount:
      typeof record.failCount === 'number' &&
      Number.isInteger(record.failCount) &&
      record.failCount >= 0
        ? record.failCount
        : 0,
    alertDate: textOrNull('alertDate'),
    wechatDate: textOrNull('wechatDate'),
    wechatTryDate: textOrNull('wechatTryDate'),
    wechatTryCount:
      typeof record.wechatTryCount === 'number' &&
      Number.isInteger(record.wechatTryCount) &&
      record.wechatTryCount >= 0
        ? record.wechatTryCount
        : 0,
    cleanupDate: textOrNull('cleanupDate'),
    oldBackupCleanupDate: textOrNull('oldBackupCleanupDate'),
  }
}

function concatJsonArrays(parts: readonly string[]): string {
  if (parts.length === 0) return '[]'
  if (parts.length === 1) return parts[0] ?? '[]'
  const inner: string[] = []
  for (const part of parts) {
    if (part.length <= 2) continue
    inner.push(part.slice(1, -1))
  }
  return `[${inner.join(',')}]`
}

function concatJsonArrayBytes(partBytes: readonly number[]): number {
  if (partBytes.length === 0) return 2
  if (partBytes.length === 1) return partBytes[0] ?? 2
  let sum = 0
  for (const bytes of partBytes) sum += bytes
  return sum - partBytes.length + 1
}

function jsonObjectArgs(columns: readonly string[]): string {
  return columns
    .map((column) => `'${column}', "${column}"`)
    .join(', ')
}

function lengthExpr(columns: readonly string[]): string {
  if (columns.length === 0) return String(JSON_ROW_OVERHEAD)
  // 用 json_object 先做一次 JSON 序列化再量 UTF-8 字节：
  // 引号、反斜杠、换行、控制字符的转义都算进去了，中文 3 字节、表情 4 字节也按实际算。
  const parts = columns.map(
    (column) =>
      `COALESCE(LENGTH(CAST(json_object('${column}', "${column}") AS BLOB)), 0)`,
  )
  return `(${parts.join(' + ')} + ${JSON_ROW_OVERHEAD})`
}

interface TableEstimate {
  count: number
  bytes: number
  maxRowBytes: number
}

async function estimateUserTables(
  db: Database,
  userId: string,
  timing?: CpuTiming,
): Promise<Record<BackupTableName, TableEstimate>> {
  const parts: string[] = []
  const params: unknown[] = []
  for (const table of BACKUP_TABLE_ORDER) {
    const spec = TABLE_SPECS[table]
    const len = lengthExpr(spec.columns)
    parts.push(
      `(SELECT COUNT(*) FROM "${spec.table}" WHERE "${spec.filterColumn}" = ?) AS "${table}_count"`,
      `(SELECT COALESCE(SUM(${len}), 0) FROM "${spec.table}" WHERE "${spec.filterColumn}" = ?) AS "${table}_bytes"`,
      `(SELECT COALESCE(MAX(${len}), 0) FROM "${spec.table}" WHERE "${spec.filterColumn}" = ?) AS "${table}_max"`,
    )
    params.push(userId, userId, userId)
  }
  timing?.pause()
  const rows = await queryRaw<Record<string, number | string>>(
    db,
    `SELECT ${parts.join(', ')}`,
    params,
  )
  timing?.resume()
  const row = rows[0] ?? {}
  const result = {} as Record<BackupTableName, TableEstimate>
  for (const table of BACKUP_TABLE_ORDER) {
    result[table] = {
      count: Number(row[`${table}_count`] ?? 0),
      bytes: Number(row[`${table}_bytes`] ?? 0),
      maxRowBytes: Number(row[`${table}_max`] ?? 0),
    }
  }
  return result
}

interface FetchedPage {
  count: number
  json: string
  bytes: number
  lastKey: string | null
  keys?: string[]
}

async function fetchRange(
  db: Database,
  spec: TableSpec,
  userId: string,
  afterKey: string | null,
  limit: number,
  allowedIdsJson: string | null,
  collectKeys: boolean,
  timing?: CpuTiming,
): Promise<FetchedPage> {
  const columns = spec.columns.join(', ')
  const args = jsonObjectArgs(spec.columns)
  const conditions = [`"${spec.filterColumn}" = ?`]
  const params: unknown[] = [userId]
  if (afterKey !== null) {
    conditions.push(`"${spec.orderBy}" > ?`)
    params.push(afterKey)
  }
  if (allowedIdsJson !== null) {
    conditions.push(
      `"${spec.parentColumn ?? 'event_id'}" IN (SELECT value FROM json_each(?))`,
    )
    params.push(allowedIdsJson)
  }
  params.push(limit)
  const keysSelect = collectKeys
    ? `, COALESCE(json_group_array("${spec.orderBy}"), '[]') AS keys`
    : ''
  timing?.pause()
  const rows = await queryRaw<{
    count: number
    data: string
    bytes: number
    returned: number
    last_key: string | null
    keys?: string
  }>(
    db,
    `SELECT count, data, LENGTH(CAST(data AS BLOB)) AS bytes,
            json_array_length(data) AS returned, last_key${collectKeys ? ', keys' : ''}
       FROM (
         SELECT COUNT(*) AS count,
                COALESCE(json_group_array(json_object(${args})), '[]') AS data,
                MAX("${spec.orderBy}") AS last_key${keysSelect}
           FROM (
             SELECT ${columns}
               FROM "${spec.table}"
              WHERE ${conditions.join(' AND ')}
              ORDER BY "${spec.orderBy}"
              LIMIT ?
           ) AS page
       ) AS wrapped`,
    params,
  )
  timing?.resume()
  const row = rows[0]
  const count = Number(row?.count ?? 0)
  const data = typeof row?.data === 'string' ? row.data : '[]'
  const bytes = Number(row?.bytes ?? 2)
  const returned = Number(row?.returned ?? 0)
  if (count <= 0) {
    return {
      count: 0,
      json: '[]',
      bytes: 2,
      lastKey: null,
      ...(collectKeys ? { keys: [] } : {}),
    }
  }
  if (returned !== count) {
    console.log(`backup batch count mismatch: ${spec.table}`)
    throw new Error('backup batch count mismatch')
  }
  const lastKey = typeof row?.last_key === 'string' ? row.last_key : null
  if (lastKey === null) {
    console.log(`backup batch count mismatch: ${spec.table}`)
    throw new Error('backup batch count mismatch')
  }
  let keys: string[] | undefined
  if (collectKeys) {
    keys = []
    const rawKeys = row?.keys
    if (typeof rawKeys === 'string') {
      try {
        const parsed: unknown = JSON.parse(rawKeys)
        if (Array.isArray(parsed)) {
          keys = parsed.filter((value): value is string => typeof value === 'string')
        }
      } catch {
        keys = []
      }
    }
  }
  // 估算按字节，实际拼出来仍然超过 1 MB 时按主键对半分再取，保证单次查询远低于 D1 2 MB 上限。
  // 只有一行的批存不了半分：1 MB 到 1.9 MB 之间照样存，超过 1.9 MB 才算失败。
  if (bytes > MAX_BATCH_BYTES) {
    if (count <= 1) {
      if (bytes > MAX_SINGLE_VALUE_BYTES) {
        console.log(`backup row too large: ${spec.table}`)
        throw new Error('backup row too large')
      }
    } else {
      const firstLimit = Math.ceil(count / 2)
      const first = await fetchRange(
        db,
        spec,
        userId,
        afterKey,
        firstLimit,
        allowedIdsJson,
        collectKeys,
        timing,
      )
      if (first.count === 0) return first
      const remaining = count - first.count
      if (remaining <= 0) return first
      const second = await fetchRange(
        db,
        spec,
        userId,
        first.lastKey,
        remaining,
        allowedIdsJson,
        collectKeys,
        timing,
      )
      if (second.count === 0) return first
      return {
        count: first.count + second.count,
        json: concatJsonArrays([first.json, second.json]),
        bytes: concatJsonArrayBytes([first.bytes, second.bytes]),
        lastKey: second.lastKey ?? first.lastKey,
        ...(collectKeys
          ? { keys: [...(first.keys ?? []), ...(second.keys ?? [])] }
          : {}),
      }
    }
  }
  return {
    count,
    json: data,
    bytes,
    lastKey,
    ...(collectKeys ? { keys: keys ?? [] } : {}),
  }
}

async function fetchUserTableJson(
  db: Database,
  spec: TableSpec,
  userId: string,
  estimate: TableEstimate,
  allowedIdsJson: string | null = null,
  collectKeys = false,
  timing?: CpuTiming,
): Promise<{ json: string; rows: number; bytes: number; keys?: string[] }> {
  if (estimate.count === 0) {
    return {
      json: '[]',
      rows: 0,
      bytes: 2,
      ...(collectKeys ? { keys: [] } : {}),
    }
  }
  if (allowedIdsJson === '[]') {
    return {
      json: '[]',
      rows: 0,
      bytes: 2,
      ...(collectKeys ? { keys: [] } : {}),
    }
  }
  if (estimate.maxRowBytes > MAX_SINGLE_VALUE_BYTES) {
    console.log(`backup row too large: ${spec.table}`)
    throw new Error('backup row too large')
  }
  const average = Math.max(1, estimate.bytes / Math.max(1, estimate.count))
  const rowBytes = Math.max(average, estimate.maxRowBytes)
  const batchRows = Math.max(
    1,
    Math.min(PAGE_ROWS, Math.floor(MAX_BATCH_BYTES / rowBytes)),
  )
  const parts: string[] = []
  const partBytes: number[] = []
  const keys: string[] = []
  let afterKey: string | null = null
  let rows = 0
  while (true) {
    const page = await fetchRange(
      db,
      spec,
      userId,
      afterKey,
      batchRows,
      allowedIdsJson,
      collectKeys,
      timing,
    )
    if (page.count === 0) break
    parts.push(page.json)
    partBytes.push(page.bytes)
    rows += page.count
    if (collectKeys && page.keys) keys.push(...page.keys)
    if (page.lastKey === null) break
    afterKey = page.lastKey
    if (page.count < batchRows) break
  }
  return {
    json: concatJsonArrays(parts),
    rows,
    bytes: concatJsonArrayBytes(partBytes),
    ...(collectKeys ? { keys } : {}),
  }
}

interface CollectedUser {
  userId: string
  tables: SerializedTables
  rowCounts: Record<BackupTableName, number>
  tableBytes: Record<BackupTableName, number>
}

/** 补打卡卡里指着没备到的习惯的那一格写空；其它列原样保留。 */
function sanitizeMakeupCardHabits(
  json: string,
  habitIdsJson: string,
): { json: string; bytes: number } {
  const encoder = new TextEncoder()
  const originalBytes = encoder.encode(json).length
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new Error('backup makeup cards parse error')
  }
  if (!Array.isArray(parsed)) {
    throw new Error('backup makeup cards parse error')
  }
  const allowed = new Set<string>()
  try {
    const ids: unknown = JSON.parse(habitIdsJson)
    if (Array.isArray(ids)) {
      for (const id of ids) {
        if (typeof id === 'string') allowed.add(id)
      }
    }
  } catch {
    // 没有习惯清单时所有习惯引用都写空。
  }
  let changed = false
  const rows = parsed.map((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return item
    }
    const record = item as Record<string, unknown>
    let next = record
    for (const column of ['earned_habit_id', 'used_habit_id'] as const) {
      const value = record[column]
      if (typeof value === 'string' && !allowed.has(value)) {
        if (next === record) next = { ...record }
        next[column] = null
        changed = true
      }
    }
    return next
  })
  if (!changed) return { json, bytes: originalBytes }
  const compact = JSON.stringify(rows)
  return { json: compact, bytes: encoder.encode(compact).length }
}

export async function collectBackup(
  db: Database,
  nowMs: number,
  timing?: CpuTiming,
): Promise<{
  json: string
  metadata: BackupMetadata
}> {
  timing?.pause()
  const userRows = await queryRaw<{ id: string }>(
    db,
    `SELECT id FROM users ORDER BY id`,
  )
  timing?.resume()
  const users: CollectedUser[] = []
  const totalRows = {} as Record<BackupTableName, number>
  for (const table of BACKUP_TABLE_ORDER) totalRows[table] = 0
  const totalTableBytes = {} as Record<BackupTableName, number>
  for (const table of BACKUP_TABLE_ORDER) totalTableBytes[table] = 0

  for (const userRow of userRows) {
    const userId = userRow.id
    const estimates = await estimateUserTables(db, userId, timing)
    const tables = {} as SerializedTables
    const rowCounts = {} as Record<BackupTableName, number>
    const tableBytes = {} as Record<BackupTableName, number>
    const needsEventIds = estimates.event_overrides.count > 0
    const needsHabitIds =
      estimates.habit_checkins.count > 0 || estimates.makeup_cards.count > 0
    let eventIdsJson = '[]'
    let habitIdsJson = '[]'
    for (const table of BACKUP_TABLE_ORDER) {
      const spec = TABLE_SPECS[table]
      const collectKeys =
        (table === 'events' && needsEventIds) ||
        (table === 'habits' && needsHabitIds)
      const allowedIdsJson =
        table === 'event_overrides'
          ? eventIdsJson
          : table === 'habit_checkins'
            ? habitIdsJson
            : null
      const fetched = await fetchUserTableJson(
        db,
        spec,
        userId,
        estimates[table],
        allowedIdsJson,
        collectKeys,
        timing,
      )
      if (table === 'events' && needsEventIds) {
        // 先取日程，记下这份备份里实际有哪些日程；单次改动只留挂在这些日程上的。
        eventIdsJson = JSON.stringify(fetched.keys ?? [])
      }
      if (table === 'habits' && needsHabitIds) {
        // 先取习惯，记下这份备份里实际有哪些习惯；打卡记录只留挂在这些习惯上的。
        habitIdsJson = JSON.stringify(fetched.keys ?? [])
      }
      const finalJson =
        table === 'makeup_cards'
          ? sanitizeMakeupCardHabits(fetched.json, habitIdsJson)
          : { json: fetched.json, bytes: fetched.bytes }
      tables[table] = finalJson.json
      rowCounts[table] = fetched.rows
      tableBytes[table] = finalJson.bytes
      totalRows[table] += fetched.rows
      totalTableBytes[table] += finalJson.bytes
    }
    users.push({ userId, tables, rowCounts, tableBytes })
  }

  const exportedAt = new Date(nowMs).toISOString()
  const json = serializeFullBackup(
    users.map((user) => ({ userId: user.userId, tables: user.tables })),
    exportedAt,
  )
  const bytes = fullBackupBytes(
    users.map((user) => ({
      userId: user.userId,
      tableBytes: user.tableBytes,
    })),
    exportedAt,
  )
  const rowCounts: Record<string, number> = {}
  for (const table of BACKUP_TABLE_ORDER) rowCounts[table] = totalRows[table]
  const metadata: BackupMetadata = {
    userCount: users.length,
    rowCounts,
    bytes,
  }
  return { json, metadata }
}

/** 按已经由 SQL 算好的每张表 UTF-8 字节数，相加得到整份 JSON 的字节数。 */
function fullBackupBytes(
  users: ReadonlyArray<{
    userId: string
    tableBytes: Record<BackupTableName, number>
  }>,
  exportedAt: string,
): number {
  const encoder = new TextEncoder()
  const utf8 = (text: string): number => encoder.encode(text).length
  let bytes =
    utf8(
      `{"app":"${BACKUP_APP}","schemaVersion":${BACKUP_SCHEMA_VERSION},"exportedAt":`,
    ) +
    utf8(JSON.stringify(exportedAt)) +
    utf8(',"users":[')
  for (let index = 0; index < users.length; index += 1) {
    const user = users[index]
    if (!user) continue
    if (index > 0) bytes += 1
    bytes += utf8('{"userId":') + utf8(JSON.stringify(user.userId)) + utf8(',"tables":{')
    for (let tableIndex = 0; tableIndex < BACKUP_TABLE_ORDER.length; tableIndex += 1) {
      const table = BACKUP_TABLE_ORDER[tableIndex]
      if (tableIndex > 0) bytes += 1
      bytes += utf8(`"${table}":`) + (user.tableBytes[table] ?? 2)
    }
    bytes += utf8('}}')
  }
  bytes += utf8(']}')
  return bytes
}

async function safeReadState(kv: BackupKv): Promise<BackupState> {
  try {
    return parseState(await kv.get(BACKUP_STATE_KEY))
  } catch {
    return defaultState()
  }
}

async function writeState(kv: BackupKv, state: BackupState): Promise<void> {
  await kv.put(BACKUP_STATE_KEY, JSON.stringify(state))
}

async function cleanupOldBackups(
  kv: BackupKv,
  todayKey: string,
): Promise<void> {
  const keys = await kv.listKeys(BACKUP_PREFIX)
  const names = new Set(keys)
  if (names.has(todayKey) === false) names.add(todayKey)
  const backupKeys = [...names]
    .filter((name) => /^backup\/\d{4}-\d{2}-\d{2}$/.test(name))
    .sort()
    .reverse()
  const toDelete = backupKeys.slice(BACKUP_KEEP_COUNT)
  for (const name of toDelete) {
    await kv.delete(name)
  }
}

async function purgeSoftDeleted(
  db: Database,
  nowMs: number,
): Promise<void> {
  const cutoff = new Date(nowMs - SOFT_DELETE_KEEP_DAYS * DAY_MS).toISOString()
  // 只认标准 UTC 时间文字（写入时都是 toISOString）；不是正常日期的脏值不清。
  const validDeletedAt = `deleted_at IS NOT NULL
    AND deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', deleted_at)`
  // 先删这些日程的单次改动，再删日程；分类只删软删除满 30 天、
  // 且没有挂着未删除日程的，免得日程的分类被外键置空。
  await batchRaw(db, [
    {
      sql: `DELETE FROM event_overrides
             WHERE event_id IN (
               SELECT id FROM events
                WHERE ${validDeletedAt} AND deleted_at < ?
             )`,
      params: [cutoff],
    },
    {
      sql: `DELETE FROM events
             WHERE ${validDeletedAt} AND deleted_at < ?`,
      params: [cutoff],
    },
    {
      sql: `DELETE FROM habit_checkins
             WHERE habit_id IN (
               SELECT id FROM habits
                WHERE ${validDeletedAt} AND deleted_at < ?
             )`,
      params: [cutoff],
    },
    {
      sql: `DELETE FROM habits
             WHERE ${validDeletedAt} AND deleted_at < ?`,
      params: [cutoff],
    },
    {
      sql: `DELETE FROM period_cycles
             WHERE ${validDeletedAt} AND deleted_at < ?`,
      params: [cutoff],
    },
    {
      sql: `DELETE FROM categories
             WHERE ${validDeletedAt} AND deleted_at < ?
               AND NOT EXISTS (
                 SELECT 1 FROM events e
                  WHERE e.category_id = categories.id
                    AND e.deleted_at IS NULL
               )`,
      params: [cutoff],
    },
  ])
}

function failureState(state: BackupState, today: string): BackupState {
  const sameDay = state.failDate === today
  const sameWechatDay = state.wechatTryDate === today
  return {
    lastSuccessDate: state.lastSuccessDate,
    failDate: today,
    failCount: sameDay ? state.failCount + 1 : 1,
    alertDate: state.alertDate === today ? state.alertDate : null,
    wechatDate: state.wechatDate === today ? state.wechatDate : null,
    wechatTryDate: sameWechatDay ? state.wechatTryDate : null,
    wechatTryCount: sameWechatDay ? state.wechatTryCount : 0,
    cleanupDate: state.cleanupDate === today ? state.cleanupDate : null,
    oldBackupCleanupDate:
      state.oldBackupCleanupDate === today ? state.oldBackupCleanupDate : null,
  }
}

async function recordFailure(
  db: Database,
  kv: BackupKv,
  state: BackupState,
  today: string,
  nowIso: string,
): Promise<BackupState> {
  let next = failureState(state, today)
  if (
    next.failCount >= 3 &&
    next.alertDate !== today
  ) {
    try {
      await createBackupFailedAlerts(db, {
        kind: BACKUP_FAILED_ALERT_KIND,
        message: BACKUP_FAILED_ALERT_MESSAGE,
        createdAt: nowIso,
      })
      next = { ...next, alertDate: today }
    } catch {
      console.log('backup alert error')
    }
  }
  try {
    await writeState(kv, next)
  } catch {
    console.log('backup state error')
  }
  return next
}

async function maybeSendWechatAlert(
  deps: BackupJobDeps,
  db: Database,
  kv: BackupKv,
  state: BackupState,
  today: string,
): Promise<BackupState> {
  if (deps.key === null) return state
  const triesBefore =
    state.wechatTryDate === today ? state.wechatTryCount : 0
  const pushDeps: PushServiceDeps = {
    key: deps.key,
    cryptoKey: undefined,
    assistant: deps.assistant ?? null,
    assistantFetch: deps.assistantFetch,
    fetch: deps.fetch,
    now: deps.now,
    random:
      deps.random ?? (() => Math.floor(Math.random() * 0x1_0000_0000)),
    role: 'admin',
  }
  let delivered: boolean
  let attempted = 0
  try {
    const result = await notifyAdminsBackupFailed(
      db,
      {
        dedupeKey: `backup_failed:${today}`,
        text: BACKUP_FAILED_PUSH_TEXT,
      },
      pushDeps,
    )
    // 所有人都收到（或根本没有管理员要收）才算发完；有一个人没发出去就下次再试。
    delivered = result.failed === 0
    attempted = result.attempted
  } catch {
    // 发不出去不影响备份与其它定时任务，下一个 5 分钟再试。
    delivered = false
  }
  // 超时/断线以后推送服务不让重发同一条，没有真的发出去的尝试不涨次数。
  const counted = attempted > 0 || delivered ? 1 : 0
  const next: BackupState = {
    ...state,
    wechatDate: delivered ? today : state.wechatDate === today ? today : null,
    wechatTryDate: today,
    wechatTryCount: triesBefore + counted,
  }
  try {
    await writeState(kv, next)
  } catch {
    console.log('backup state error')
  }
  return next
}

/**
 * 跑一次备份检查/执行。任何错误都在内部吃掉，绝不向定时入口抛。
 * 返回本次是否真的写了备份，方便测试和日志。
 */
export async function runBackupJob(
  deps: BackupJobDeps,
): Promise<BackupRunResult> {
  const result: BackupRunResult = {
    skipped: true,
    backupKey: null,
    bytes: null,
    succeeded: false,
  }
  let cpuMs = 0
  let cpuMark = performance.now()
  let cpuRunning = true
  const timing: CpuTiming = {
    pause: () => {
      if (!cpuRunning) return
      cpuMs += performance.now() - cpuMark
      cpuRunning = false
    },
    resume: () => {
      if (cpuRunning) return
      cpuMark = performance.now()
      cpuRunning = true
    },
  }
  try {
    const nowMs = deps.now()
    const local = zonedLocalDateTime(nowMs, BEIJING_TIME_ZONE)
    const minutes = local.hour * 60 + local.minute
    // 只在分钟数是 5 的倍数时看要不要做；其它分钟一次 KV 都不碰。
    if (local.minute % 5 !== 0) return result
    if (minutes < BACKUP_START_MINUTES) return result
    if (deps.kv === null) {
      console.log('backup not configured')
      return result
    }
    const kv = deps.kv
    result.skipped = false
    const today = local.date
    timing.pause()
    let state = await safeReadState(kv)
    timing.resume()
    const db = deps.getDb()

    if (state.lastSuccessDate !== today) {
      let backupWritten = false
      try {
        const collected = await collectBackup(db, nowMs, timing)
        timing.pause()
        const backupKey = `${BACKUP_PREFIX}${today}`
        // 先写备份，再写状态，最后才清旧的。
        await kv.put(backupKey, collected.json, collected.metadata)
        timing.resume()
        backupWritten = true
        // KV 写完不一定马上读得到，不以「写完立刻读回来」判断成败。
        const successState: BackupState = {
          ...state,
          lastSuccessDate: today,
          failDate: null,
          failCount: 0,
          alertDate: null,
          wechatDate: null,
          wechatTryDate: null,
          wechatTryCount: 0,
          cleanupDate: state.cleanupDate === today ? state.cleanupDate : null,
          oldBackupCleanupDate:
            state.oldBackupCleanupDate === today
              ? state.oldBackupCleanupDate
              : null,
        }
        try {
          timing.pause()
          await writeState(kv, successState)
          timing.resume()
          state = successState
        } catch {
          timing.resume()
          backupWritten = false
          console.log('backup failed')
          timing.pause()
          state = await recordFailure(
            db,
            kv,
            state,
            today,
            new Date(nowMs).toISOString(),
          )
          timing.resume()
        }
        if (backupWritten) {
          result.backupKey = backupKey
          result.bytes = collected.metadata.bytes
          result.succeeded = true
          try {
            timing.pause()
            await dismissBackupFailedAlerts(db, new Date(nowMs).toISOString())
            timing.resume()
          } catch {
            timing.resume()
            console.log('backup alert error')
          }
        }
      } catch {
        timing.resume()
        console.log('backup failed')
        timing.pause()
        state = await recordFailure(
          db,
          kv,
          state,
          today,
          new Date(nowMs).toISOString(),
        )
        timing.resume()
      }
    }

    // 当天备份成功后清旧备份；失败的下一个 5 分钟再试，不清当天备份、不重备。
    if (
      state.lastSuccessDate === today &&
      state.oldBackupCleanupDate !== today
    ) {
      try {
        timing.pause()
        await cleanupOldBackups(kv, `${BACKUP_PREFIX}${today}`)
        timing.resume()
        state = { ...state, oldBackupCleanupDate: today }
        timing.pause()
        await writeState(kv, state)
        timing.resume()
      } catch {
        timing.resume()
        console.log('backup cleanup error')
      }
    }

    // 03:10 以后、当天备份已经成功才清软删除；一天一次。
    if (
      state.lastSuccessDate === today &&
      minutes >= CLEANUP_START_MINUTES &&
      state.cleanupDate !== today
    ) {
      try {
        timing.pause()
        await purgeSoftDeleted(db, nowMs)
        timing.resume()
        state = { ...state, cleanupDate: today }
        timing.pause()
        await writeState(kv, state)
        timing.resume()
      } catch {
        timing.resume()
        console.log('backup cleanup error')
      }
    }

    // 到 08:00 还没成功：给管理员发一条微信；没发出去的下一个 5 分钟再试，
    // 当天最多再试 3 次（第一次 + 3 次重试）；一天只记一次发完。
    if (
      state.lastSuccessDate !== today &&
      minutes >= WECHAT_ALERT_START_MINUTES &&
      state.wechatDate !== today &&
      state.failDate === today &&
      state.failCount > 0
    ) {
      const triedToday =
        state.wechatTryDate === today ? state.wechatTryCount : 0
      if (triedToday < WECHAT_MAX_ATTEMPTS) {
        timing.pause()
        state = await maybeSendWechatAlert(
          deps,
          db,
          kv,
          state,
          today,
        )
        timing.resume()
      }
    }
  } catch {
    timing.resume()
    console.log('backup error')
  } finally {
    timing.pause()
    deps.onCpu?.(cpuMs)
  }
  return result
}
