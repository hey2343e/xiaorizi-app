// 定时任务：每次运行挑出要收 ClawBot 消息的人，并发收一次并把结果写回。
// 只写一行汇总日志，不带用户、用户名、id、令牌、消息内容或错误原文。
import { queryRaw, type Database } from '../platform/db.ts'
import { importEncryptionKey } from '../platform/crypto.ts'
import { CLAWBOT_WINDOW } from '../services/push/clawbotWindow.ts'
import {
  dispatchNearDayNudges,
  pollClawbotOnce,
  type ChannelRow,
  type ClawbotPollOutcome,
  type PushServiceDeps,
} from '../services/push/service.ts'
import { parseNotify } from '../../shared/schemas/notify.ts'
import type { FetchLike } from '../services/push/http.ts'
import type { RequestBudget } from './requestBudget.ts'

export const CRON_POLL_TIMEOUT_MS = 4_000
export const CRON_POLL_CONCURRENCY = 5
export const CRON_MAX_POLLS_PER_RUN = 10
export const CRON_NORMAL_INTERVAL_MS = 5 * 60_000
const MS_PER_MINUTE = 60_000

const SELECT_CLAWBOT_CHANNELS_SQL = `SELECT p.id, p.user_id, p.provider, p.secret_encrypted, p.enabled,
       p.last_success_at, p.last_error, p.session_encrypted,
       p.updates_cursor, p.last_spoke_at, p.state, p.created_at,
       up.notify AS prefs_notify
  FROM push_channels p
  JOIN users u ON u.id = p.user_id
  LEFT JOIN user_prefs up ON up.user_id = p.user_id
 WHERE p.provider = 'clawbot' AND p.enabled = 1
   AND COALESCE(p.state, 'ok') <> 'broken'
   AND (? = 0 OR u.role <> 'admin')`

export interface PollClawbotJobDeps {
  key: Uint8Array | null
  getDb: () => Database
  fetch: FetchLike
  now: () => number
  random?: () => number
  /** 部署时配好了微信助理：管理员账号的旧 ClawBot 行跳过不收。 */
  assistant?: boolean
  /** 一次运行共用的对外请求额度；不传时保持原来的只受人数上限约束。 */
  budget?: RequestBudget
}

function defaultRandom(): number {
  return Math.floor(Math.random() * 0x1_0000_0000)
}

/** 用频道 id 算固定的 0..4，决定平常每 5 分钟里的哪一分钟收。 */
export function clawbotSlot(id: string): number {
  let hash = 0
  for (let i = 0; i < id.length; i += 1) {
    hash = (Math.imul(hash, 31) + id.charCodeAt(i)) >>> 0
  }
  return hash % 5
}

function hasAutoReply(row: ChannelRow): boolean {
  if (typeof row.prefs_notify !== 'string') return false
  try {
    const notify = parseNotify(JSON.parse(row.prefs_notify))
    return notify.clawbot.reply !== null
  } catch {
    return false
  }
}

function isPausedChannel(row: ChannelRow, now: number): boolean {
  if (row.state === 'paused') return true
  if (typeof row.last_spoke_at !== 'string') return false
  const spokeMs = Date.parse(row.last_spoke_at)
  if (!Number.isFinite(spokeMs)) return false
  return now - spokeMs >= CLAWBOT_WINDOW.pauseAfterMs
}

function compareId(a: ChannelRow, b: ChannelRow): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function pickRotated(
  group: readonly ChannelRow[],
  cycle: number,
  limit: number,
): ChannelRow[] {
  if (limit <= 0 || group.length === 0) return []
  if (group.length <= limit) return [...group]
  const start = ((cycle % group.length) * limit) % group.length
  const picked: ChannelRow[] = []
  for (let i = 0; i < limit; i += 1) {
    picked.push(group[(start + i) % group.length])
  }
  return picked
}

/**
 * 从一次 SQL 取出的频道里挑出这一分钟要收的人：
 * - 停了的（state=paused，或最后说话已满 24 小时）每分钟都收，先占名额；
 * - 设了自动回的人（没停）每分钟都收，排在停了的后面、平常的前面；
 * - 平常的按 id 固定分到 5 分钟里的某一分钟；
 * - 每次最多 10 人，超过时按时间轮换，保证后面的人也能轮到。
 */
export function selectClawbotChannels(
  rows: readonly ChannelRow[],
  now: number,
): ChannelRow[] {
  const minute = Math.floor(now / MS_PER_MINUTE)
  const paused: ChannelRow[] = []
  const autoReply: ChannelRow[] = []
  const normal: ChannelRow[] = []
  for (const row of rows) {
    if (isPausedChannel(row, now)) {
      paused.push(row)
    } else if (hasAutoReply(row)) {
      autoReply.push(row)
    } else if (minute % 5 === clawbotSlot(row.id)) {
      normal.push(row)
    }
  }
  paused.sort(compareId)
  autoReply.sort(compareId)
  normal.sort(compareId)
  const selected = pickRotated(paused, minute, CRON_MAX_POLLS_PER_RUN)
  let remaining = CRON_MAX_POLLS_PER_RUN - selected.length
  if (remaining > 0) {
    const picked = pickRotated(autoReply, minute, remaining)
    selected.push(...picked)
    remaining -= picked.length
  }
  if (remaining > 0) {
    const normalCycle = Math.floor(minute / 5)
    selected.push(...pickRotated(normal, normalCycle, remaining))
  }
  return selected
}

async function runLimited<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let nextIndex = 0
  const runners = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      for (;;) {
        const index = nextIndex
        nextIndex += 1
        if (index >= items.length) return
        await worker(items[index])
      }
    },
  )
  await Promise.all(runners)
}

/** 跑一次定时收消息，只输出一行汇总。 */
export async function runPollClawbot(
  deps: PollClawbotJobDeps,
): Promise<void> {
  const startedAt = performance.now()
  if (!deps.key) {
    console.log('cron not configured')
    return
  }
  let db: Database
  let rows: ChannelRow[]
  try {
    const now = deps.now()
    db = deps.getDb()
    rows = await queryRaw<ChannelRow>(
      db,
      SELECT_CLAWBOT_CHANNELS_SQL,
      [deps.assistant === true ? 1 : 0],
    )
    const selected = selectClawbotChannels(rows, now)
    let limitedSelected = selected
    if (deps.budget) {
      // 每收一个人最多 2 个请求（收一次 + 可能自动回一句），再给快满一天留名额。
      const remaining = deps.budget.remaining
      const maxPolls = Math.max(
        0,
        Math.min(
          CRON_MAX_POLLS_PER_RUN,
          Math.floor(Math.max(0, remaining - 10) / 2),
        ),
      )
      limitedSelected = selected.slice(0, maxPolls)
    }
    // 一次运行里只导入一次钥匙，后面每条记录都复用，不放进全局变量。
    const cryptoKey = await importEncryptionKey(deps.key)
    const counts = {
      none: 0,
      spoke: 0,
      rebind: 0,
      failed: 0,
      badKey: 0,
    }
    const spokeUserIds = new Set<string>()
    const serviceDeps: PushServiceDeps = {
      key: deps.key,
      cryptoKey,
      fetch: deps.budget ? deps.budget.wrap(deps.fetch) : deps.fetch,
      now: deps.now,
      random: deps.random ?? defaultRandom,
    }
    await runLimited(
      limitedSelected,
      CRON_POLL_CONCURRENCY,
      async (row): Promise<void> => {
        let outcome: ClawbotPollOutcome
        try {
          outcome = await pollClawbotOnce(
            db,
            row.user_id,
            row,
            serviceDeps,
            { timeoutMs: CRON_POLL_TIMEOUT_MS },
          )
        } catch {
          counts.failed += 1
          return
        }
        switch (outcome) {
          case 'spoke':
            counts.spoke += 1
            spokeUserIds.add(row.user_id)
            break
          case 'needRebind':
            counts.rebind += 1
            break
          case 'failed':
            counts.failed += 1
            break
          case 'undecryptable':
            counts.badKey += 1
            break
          case 'none':
          default:
            counts.none += 1
            break
        }
      },
    )
    // 快满一天：选人之后顺便看一遍所有人的设置和最后一次说话时间。
    await dispatchNearDayNudges(db, rows, spokeUserIds, serviceDeps, now)
    const elapsedMs = Math.max(0, Math.round(performance.now() - startedAt))
    console.log(
      `cron poll picked=${limitedSelected.length} none=${counts.none} spoke=${counts.spoke} rebind=${counts.rebind} failed=${counts.failed} badKey=${counts.badKey} ms=${elapsedMs}`,
    )
  } catch {
    console.log('cron db error')
  }
}

export { MS_PER_MINUTE }
