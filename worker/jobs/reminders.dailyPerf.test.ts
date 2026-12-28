// 每天提醒算力测量（照 reminders.perf.test.ts 的办法）：
// 20 人各 5 条每天提醒同一分钟到点；再在每人 500 条日程里各夹 5 条，各跑 50 次。
import { env } from 'cloudflare:test'
import { describe, expect, it, vi } from 'vitest'
import { encryptText } from '../platform/crypto.ts'
import { batchRaw, createDb } from '../platform/db.ts'
import { getEncryptionKey } from '../platform/secrets.ts'
import { newUuidV7 } from '../platform/id.ts'
import {
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
} from '../platform/test-utils.ts'
import { DEFAULT_NOTIFY } from '../../shared/schemas/notify.ts'
import { encodeDailyReminder } from '../../shared/logic/dailyReminder.ts'
import type { FetchLike } from '../services/push/http.ts'
import { runReminderJob } from './reminders.ts'

const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const USERS = 20
const BACKGROUND_EVENTS = 495
const RUNS = 50
const NOW = Date.parse('2026-12-14T12:00:00Z') // 北京 12-14 20:00
const DAILY_VALUE = encodeDailyReminder(366, '20:00')

function testEnv(): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    ENCRYPTION_KEY,
  } as Env
}

function testKey(): Uint8Array {
  const key = getEncryptionKey({ ENCRYPTION_KEY })
  if (!key) throw new Error('测试假密钥应当能解析')
  return key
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

describe('每天提醒算力测量', () => {
  it('20 人各 5 条同一分钟到点；每人 500 条里夹 5 条，各跑 50 次', async () => {
    const realLog = console.log.bind(console)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await prepareDatabase()
    const db = createDb(testEnv())
    const key = testKey()
    const dailyStatements: Array<{ sql: string; params: unknown[] }> = []
    const backgroundStatements: Array<{ sql: string; params: unknown[] }> = []
    const notify = {
      ...DEFAULT_NOTIFY,
      summary: { enabled: false, time: DEFAULT_NOTIFY.summary.time },
      deadline: {
        ...DEFAULT_NOTIFY.deadline,
        enabled: false,
      },
      habit: { ...DEFAULT_NOTIFY.habit, enabled: false },
      backup: { ...DEFAULT_NOTIFY.backup, enabled: false },
      holiday: { ...DEFAULT_NOTIFY.holiday, enabled: false },
      wish: { ...DEFAULT_NOTIFY.wish, enabled: false },
    }
    for (let i = 0; i < USERS; i += 1) {
      const userId = `u-daily-perf-${String(i).padStart(2, '0')}`
      await insertUser(userId, userId.replace(/-/g, '_'))
      const sendKey = `SCTFAKEDAILYPERF${String(i).padStart(8, '0')}`
      const secret = await encryptText(key, sendKey, {
        userId,
        purpose: 'push:serverchan',
      })
      if (!secret) throw new Error('测试加密失败')
      await execSql(
        `INSERT INTO push_channels (
           id, user_id, provider, secret_encrypted, enabled,
           last_success_at, last_error, session_encrypted,
           updates_cursor, last_spoke_at, state, created_at
         ) VALUES (?, ?, 'serverchan', ?, 1, NULL, NULL, NULL, NULL, NULL, 'ok', ?)`,
        [newUuidV7(), userId, secret, '2026-12-01T00:00:00.000Z'],
      )
      await execSql(
        `INSERT INTO user_prefs (user_id, notify) VALUES (?, ?)`,
        [userId, JSON.stringify(notify)],
      )
      for (let j = 0; j < 5; j += 1) {
        dailyStatements.push({
          sql: `INSERT INTO events (
                  id, user_id, title, note, kind, category_id, date,
                  all_day, start_time, end_time, tz, rule_type, rule_params,
                  remind_minutes, completed_at, save_id, visibility,
                  created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, '', 'deadline', NULL, ?, 0, '23:59', NULL,
                          'Asia/Shanghai', 'none', NULL, ?, NULL, '', 'private', ?, ?, NULL)`,
          params: [
            `daily-${i}-${j}`,
            userId,
            `截止${j}`,
            '2027-01-01',
            DAILY_VALUE,
            '2026-12-01T00:00:00.000Z',
            '2026-12-01T00:00:00.000Z',
          ],
        })
      }
      for (let j = 0; j < BACKGROUND_EVENTS; j += 1) {
        backgroundStatements.push({
          sql: `INSERT INTO events (
                  id, user_id, title, note, kind, category_id, date,
                  all_day, start_time, end_time, tz, rule_type, rule_params,
                  remind_minutes, completed_at, save_id, visibility,
                  created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, '', 'event', NULL, ?, 0, '10:00', '10:30',
                          'Asia/Shanghai', 'none', NULL, 15, NULL, '', 'private', ?, ?, NULL)`,
          params: [
            `bg-${i}-${j}`,
            userId,
            `日程${j}`,
            '2026-12-15',
            '2026-12-01T00:00:00.000Z',
            '2026-12-01T00:00:00.000Z',
          ],
        })
      }
    }
    for (let start = 0; start < dailyStatements.length; start += 80) {
      await batchRaw(db, dailyStatements.slice(start, start + 80))
    }

    let serverchanCalls = 0
    const fetchImpl: FetchLike = async () => {
      serverchanCalls += 1
      return new Response(JSON.stringify({ code: 0, message: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }

    let lastCpu = 0
    async function runOnce(): Promise<number> {
      const started = performance.now()
      await runReminderJob({
        key,
        getDb: () => createDb(testEnv()),
        fetch: fetchImpl,
        now: () => NOW,
        onCpu: (ms) => {
          lastCpu = ms
        },
      })
      return performance.now() - started
    }

    async function measure(
      label: string,
      expectedSends: number,
      reset: () => Promise<void>,
    ): Promise<void> {
      await reset()
      await runOnce()
      const wallSamples: number[] = []
      const cpuSamples: number[] = []
      const before = serverchanCalls
      for (let round = 0; round < RUNS; round += 1) {
        await reset()
        wallSamples.push(await runOnce())
        cpuSamples.push(lastCpu)
      }
      expect(serverchanCalls - before).toBe(expectedSends * RUNS)
      const wall = summarize(wallSamples)
      const cpu = summarize(cpuSamples)
      realLog(
        `MEASURE remind-${label} wallMedian=${wall.median}ms wallMax=${wall.max}ms cpuMedian=${cpu.median}ms cpuMax=${cpu.max}ms runs=${RUNS}`,
      )
    }

    const reset = async (): Promise<void> => {
      await execSql(`DELETE FROM push_log WHERE dedupe_key LIKE 'daily:%'`)
    }
    // 一次最多挑 10 个人发（MAX_OTHER_USERS），每人 5 条合成一条。
    await measure('daily-20x5', 10, reset)

    for (let start = 0; start < backgroundStatements.length; start += 80) {
      await batchRaw(db, backgroundStatements.slice(start, start + 80))
    }
    await measure('daily-20x500', 10, reset)

    expect(
      (
        await queryAll<{ count: number }>(
          `SELECT COUNT(*) AS count FROM events`,
        )
      )[0].count,
    ).toBe(USERS * (5 + BACKGROUND_EVENTS))
    vi.restoreAllMocks()
  }, 60000)
})
