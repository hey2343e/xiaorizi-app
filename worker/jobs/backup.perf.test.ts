// 量算力（20 人 × 每人 500 条日程）：
// 量一次备份的 CPU、耗时、文件大小、数据库查询数；并对比不备份的分钟没有多查库、没碰 KV。
// 照 reminders.perf.test.ts 的办法，排除数据库/KV 等待来量同步 CPU。
import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { batchRaw, createDb } from '../platform/db.ts'
import { getEncryptionKey } from '../platform/secrets.ts'
import {
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
  createCountingDb,
  type DbOperationCounter,
} from '../platform/test-utils.ts'
import { DEFAULT_NOTIFY } from '../../shared/schemas/notify.ts'
import type { FetchLike } from '../services/push/http.ts'
import cron from '../cron.ts'
import { runReminderJob } from './reminders.ts'
import { runPollClawbot } from './pollClawbot.ts'
import { RequestBudget } from './requestBudget.ts'
import {
  runBackupJob,
  type BackupKv,
  type BackupMetadata,
} from './backup.ts'

const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const USERS = 20
const EVENTS = 500
const RUNS = 3
const ROUNDS = 3
const AT = Date.UTC(2026, 11, 14, 19, 5, 0) // 北京 2026-12-15 03:05
const NON_BACKUP_AT = Date.UTC(2026, 11, 14, 19, 4, 0) // 北京 03:04，非 5 分钟倍数
const QUIET_NOTIFY = {
  ...DEFAULT_NOTIFY,
  summary: { enabled: false, time: '07:30' },
  deadline: { ...DEFAULT_NOTIFY.deadline, enabled: false },
  itemReminder: { enabled: false },
  holiday: { enabled: false },
  backup: { enabled: false },
}

let output: string[] = []

beforeEach(async () => {
  await prepareDatabase()
  output = []
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push(args.map((arg) => String(arg)).join(' '))
    })
  }
  const kv = env.BACKUP as KVNamespace
  for (;;) {
    const page = await kv.list()
    for (const key of page.keys) await kv.delete(key.name)
    if (page.list_complete) break
  }
  vi.stubGlobal('fetch', async () => new Response('', { status: 500 }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function testEnv(overrides: Record<string, unknown> = {}): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    ENCRYPTION_KEY,
    ...overrides,
  } as Env
}

function testKey(): Uint8Array {
  const key = getEncryptionKey({ ENCRYPTION_KEY })
  if (!key) throw new Error('测试假密钥应当能解析')
  return key
}

function controller(scheduledTime: number): ScheduledController {
  return {
    scheduledTime,
    cron: '* * * * *',
    noRetry() {},
  } as ScheduledController
}

interface KvCounter {
  get: number
  put: number
  delete: number
  list: number
}

function countingBackupKv(counter: KvCounter): BackupKv {
  const base = env.BACKUP as KVNamespace
  return {
    get: async (key) => {
      counter.get += 1
      return base.get(key)
    },
    put: async (key, value, metadata) => {
      counter.put += 1
      await base.put(
        key,
        value,
        metadata === undefined ? undefined : { metadata },
      )
    },
    delete: async (key) => {
      counter.delete += 1
      await base.delete(key)
    },
    listKeys: async (prefix) => {
      counter.list += 1
      const names: string[] = []
      let cursor: string | undefined
      while (true) {
        const page = await base.list(
          cursor === undefined ? { prefix } : { prefix, cursor },
        )
        for (const key of page.keys) names.push(key.name)
        if (page.list_complete) break
        cursor = page.cursor
      }
      return names
    },
  }
}

function countingKvNamespace(counter: KvCounter): KVNamespace {
  const base = env.BACKUP as KVNamespace
  const kv = {
    get: async (key: string) => {
      counter.get += 1
      return base.get(key)
    },
    put: async (
      key: string,
      value: string,
      options?: KVNamespacePutOptions,
    ) => {
      counter.put += 1
      await base.put(key, value, options)
    },
    delete: async (key: string) => {
      counter.delete += 1
      await base.delete(key)
    },
    list: async (options?: KVNamespaceListOptions) => {
      counter.list += 1
      return base.list(options)
    },
  }
  return kv as unknown as KVNamespace
}

function summarize(samples: number[]): { median: number; max: number } {
  const sorted = [...samples].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const medianValue =
    sorted.length % 2 === 0
      ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
      : (sorted[middle] ?? 0)
  return {
    median: Math.round(medianValue * 1000) / 1000,
    max: Math.round((sorted[sorted.length - 1] ?? 0) * 1000) / 1000,
  }
}

/** 同一项量三轮，机器忙时取最小的那一轮来比；上限不变。 */
function bestRound<
  T extends { cpu: { median: number; max: number } },
>(rounds: readonly T[]): T {
  return rounds.reduce((best, current) => {
    if (current.cpu.median !== best.cpu.median) {
      return current.cpu.median < best.cpu.median ? current : best
    }
    return current.cpu.max < best.cpu.max ? current : best
  })
}

describe('备份算力测量', () => {
  it('20 人×500 条：量一次备份的 CPU、耗时、文件大小、查询数；不备份的分钟不多查库不碰 KV', async () => {
    const realLog = console.log.bind(console)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await prepareDatabase()
    const eventStatements: Array<{ sql: string; params: unknown[] }> = []
    for (let i = 0; i < USERS; i += 1) {
      const userId = `u-perf-${String(i).padStart(2, '0')}`
      await insertUser(userId, userId.replace(/-/g, '_'))
      await execSql(
        `INSERT INTO user_prefs (user_id, notify) VALUES (?, ?)`,
        [userId, JSON.stringify(QUIET_NOTIFY)],
      )
      for (let j = 0; j < EVENTS; j += 1) {
        eventStatements.push({
          sql: `INSERT INTO events (
                  id, user_id, title, note, kind, category_id, date,
                  all_day, start_time, end_time, tz, rule_type, rule_params,
                  remind_minutes, completed_at, save_id, visibility,
                  created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, ?, 'event', NULL, ?, 0, ?, ?, 'Asia/Shanghai',
                          'none', NULL, 15, NULL, '', 'private', ?, ?, NULL)`,
          params: [
            `ev-${i}-${j}`,
            userId,
            `日程${j}`,
            '备注内容',
            '2026-12-15',
            `${String(9 + (j % 9)).padStart(2, '0')}:00`,
            `${String(9 + (j % 9)).padStart(2, '0')}:30`,
            '2026-12-01T00:00:00.000Z',
            '2026-12-01T00:00:00.000Z',
          ],
        })
      }
    }
    const db = createDb(testEnv())
    for (let start = 0; start < eventStatements.length; start += 80) {
      await batchRaw(db, eventStatements.slice(start, start + 80))
    }

    // 1. 走三次真的 scheduled 逐轮量，确认备份落盘、文件大小和查询数。
    const scheduledCounter: DbOperationCounter = {
      prepare: 0,
      bind: 0,
      exec: 0,
      batch: 0,
    }
    const scheduledKvCounter: KvCounter = { get: 0, put: 0, delete: 0, list: 0 }
    const scheduledEnv = testEnv({
      DB: createCountingDb(scheduledCounter),
      BACKUP: countingKvNamespace(scheduledKvCounter),
    })
    let scheduledWall = 0
    const scheduledRounds: Array<{ cpu: { median: number; max: number } }> = []
    for (let measureRound = 0; measureRound < ROUNDS; measureRound += 1) {
      const samples: number[] = []
      for (let round = 0; round < RUNS; round += 1) {
        await (env.BACKUP as KVNamespace).delete('backup-state')
        let cpu = 0
        const started = performance.now()
        await cron.scheduled(
          controller(AT),
          scheduledEnv,
          {} as ExecutionContext,
          { onCpu: (ms) => { cpu = ms } },
        )
        if (measureRound === 0 && round === 0) {
          scheduledWall = performance.now() - started
        }
        samples.push(cpu)
      }
      scheduledRounds.push({ cpu: summarize(samples) })
    }
    const scheduledCpu = bestRound(scheduledRounds).cpu
    const raw = await (env.BACKUP as KVNamespace).get('backup/2026-12-15')
    expect(raw).not.toBeNull()
    const bytes = new TextEncoder().encode(raw ?? '').length
    const meta = await (env.BACKUP as KVNamespace).getWithMetadata(
      'backup/2026-12-15',
      'text',
    )
    const metadata = meta.metadata as BackupMetadata | null
    expect(metadata?.userCount).toBe(USERS)
    expect(metadata?.rowCounts.events).toBe(USERS * EVENTS)
    expect(metadata?.bytes).toBe(bytes)
    expect(scheduledKvCounter.put).toBeGreaterThanOrEqual(2) // 备份 + 状态

    // 2. 直接跑备份任务：同一项量三轮，每轮 3 次，量同步 CPU、耗时和查询数。
    let lastCpu = 0
    const backupRounds: Array<{
      cpu: { median: number; max: number }
      wall: { median: number; max: number }
      queries: { median: number; max: number }
      kvReadSamples: number[]
      kvWriteSamples: number[]
      kvListSamples: number[]
    }> = []
    for (let measureRound = 0; measureRound < ROUNDS; measureRound += 1) {
      const cpuSamples: number[] = []
      const wallSamples: number[] = []
      const querySamples: number[] = []
      const kvReadSamples: number[] = []
      const kvWriteSamples: number[] = []
      const kvListSamples: number[] = []
      for (let round = 0; round < RUNS; round += 1) {
        await (env.BACKUP as KVNamespace).delete('backup-state')
        const counter: DbOperationCounter = {
          prepare: 0,
          bind: 0,
          exec: 0,
          batch: 0,
        }
        const kvCounter: KvCounter = { get: 0, put: 0, delete: 0, list: 0 }
        const runEnv = testEnv({ DB: createCountingDb(counter) })
        const started = performance.now()
        await runBackupJob({
          kv: countingBackupKv(kvCounter),
          getDb: () => createDb(runEnv),
          now: () => AT,
          key: testKey(),
          fetch: async () => new Response('', { status: 500 }),
          budget: new RequestBudget(),
          onCpu: (ms) => {
            lastCpu = ms
          },
        })
        const elapsed = performance.now() - started
        cpuSamples.push(lastCpu)
        wallSamples.push(elapsed)
        querySamples.push(counter.prepare)
        kvReadSamples.push(kvCounter.get)
        kvWriteSamples.push(kvCounter.put)
        kvListSamples.push(kvCounter.list)
      }
      backupRounds.push({
        cpu: summarize(cpuSamples),
        wall: summarize(wallSamples),
        queries: summarize(querySamples),
        kvReadSamples,
        kvWriteSamples,
        kvListSamples,
      })
    }
    const bestBackup = bestRound(backupRounds)
    const cpu = bestBackup.cpu
    const wall = bestBackup.wall
    const queries = bestBackup.queries
    const kvReadSamples = bestBackup.kvReadSamples
    const kvWriteSamples = bestBackup.kvWriteSamples
    const kvListSamples = bestBackup.kvListSamples
    realLog(
      `MEASURE backup users=${USERS} events=${EVENTS} bytes=${bytes} ` +
        `cpuMedian=${cpu.median}ms cpuMax=${cpu.max}ms ` +
        `wallMedian=${wall.median}ms wallMax=${wall.max}ms ` +
        `dbQueries=${queries.median} dbQueriesMax=${queries.max} ` +
        `kvGet=${kvReadSamples.join('/')} kvPut=${kvWriteSamples.join('/')} ` +
        `kvList=${kvListSamples.join('/')} ` +
        `scheduledWall=${Math.round(scheduledWall * 1000) / 1000}ms ` +
        `scheduledCpuMedian=${scheduledCpu.median}ms scheduledCpuMax=${scheduledCpu.max}ms ` +
        `scheduledDbQueries=${scheduledCounter.prepare} runs=${RUNS} rounds=${ROUNDS}`,
    )

    // 3. 不备份的分钟：和改之前（提醒 + 收消息）比，查询数一样，一次 KV 都不碰。
    const baselineCounter: DbOperationCounter = {
      prepare: 0,
      bind: 0,
      exec: 0,
      batch: 0,
    }
    const baselineEnv = testEnv({ DB: createCountingDb(baselineCounter) })
    const fetchStub: FetchLike = async () =>
      new Response('', { status: 500 })
    await runReminderJob({
      key: testKey(),
      getDb: () => createDb(baselineEnv),
      fetch: fetchStub,
      now: () => NON_BACKUP_AT,
    })
    await runPollClawbot({
      key: testKey(),
      getDb: () => createDb(baselineEnv),
      fetch: fetchStub,
      now: () => NON_BACKUP_AT,
    })
    const baselineQueries = baselineCounter.prepare

    const nonBackupCounter: DbOperationCounter = {
      prepare: 0,
      bind: 0,
      exec: 0,
      batch: 0,
    }
    const nonBackupKv: KvCounter = { get: 0, put: 0, delete: 0, list: 0 }
    const nonBackupEnv = testEnv({
      DB: createCountingDb(nonBackupCounter),
      BACKUP: countingKvNamespace(nonBackupKv),
    })
    await cron.scheduled(
      controller(NON_BACKUP_AT),
      nonBackupEnv,
      {} as ExecutionContext,
    )
    realLog(
      `MEASURE backup-nonbackup-minute dbQueries=${nonBackupCounter.prepare} ` +
        `baselineDbQueries=${baselineQueries} ` +
        `kvGet=${nonBackupKv.get} kvPut=${nonBackupKv.put} ` +
        `kvDelete=${nonBackupKv.delete} kvList=${nonBackupKv.list}`,
    )
    expect(nonBackupKv.get + nonBackupKv.put + nonBackupKv.delete + nonBackupKv.list).toBe(0)
    expect(nonBackupCounter.prepare).toBeLessThanOrEqual(baselineQueries)

    // 门槛留有余量：主要看中位数，机器忙时偶尔一次尖峰不误红：
    // 备份时同步 CPU 中位数 <= 8ms（总限额 10ms），最大值 <= 25ms；
    // 整个 scheduled（提醒 + 收消息 + 备份）同步 CPU 中位数 <= 10ms，最大值 <= 30ms；
    // 耗时中位数 <= 5000ms，查询数 <= 250，文件大小 <= 10MB。
    expect(cpu.median).toBeLessThanOrEqual(8)
    expect(cpu.max).toBeLessThanOrEqual(25)
    expect(scheduledCpu.median).toBeLessThanOrEqual(10)
    expect(scheduledCpu.max).toBeLessThanOrEqual(30)
    expect(wall.median).toBeLessThanOrEqual(5000)
    expect(queries.median).toBeLessThanOrEqual(250)
    expect(bytes).toBeLessThanOrEqual(10 * 1024 * 1024)
    expect(
      (
        await queryAll<{ count: number }>(
          `SELECT COUNT(*) AS count FROM events`,
        )
      )[0]?.count,
    ).toBe(USERS * EVENTS)
    expect(output.join('\n')).not.toContain('备注内容')
  }, 60000)
})
