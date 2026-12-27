// 量算力：20 个人、每人 200 条日程（40 条重复、5 条农历重复），
// 分别量没人到点、1 个人到点、5 个人到点时提醒任务的中位数和最慢值。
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
import type { FetchLike } from '../services/push/http.ts'
import { runReminderJob } from './reminders.ts'

const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const USERS = 20
const EVENTS = 200
const NOW = Date.parse('2026-12-14T22:00:00Z')
const SENDKEY_BASE = 'SCTFAKEKEY0000000000'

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

describe('提醒算力测量', () => {
  it('20 人×200 条日程：没人到点 / 1 人到点 / 5 人到点各跑 50 次', async () => {
    const realLog = console.log.bind(console)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await prepareDatabase()
    const db = createDb(testEnv())
    const key = testKey()
    const userKeyMap = new Map<string, string>()
    const eventStatements: Array<{ sql: string; params: unknown[] }> = []
    for (let i = 0; i < USERS; i += 1) {
      const userId = `u-perf-${String(i).padStart(2, '0')}`
      await insertUser(userId, userId.replace(/-/g, '_'))
      const sendKey = `${SENDKEY_BASE}${String(i).padStart(8, '0')}`
      userKeyMap.set(sendKey, userId)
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
        [userId, JSON.stringify(DEFAULT_NOTIFY)],
      )
      // 昨天 07:30 的汇总已经发过，所以 06:00 这一刻没人到点。
      await execSql(
        `INSERT INTO push_log (
           id, user_id, kind, dedupe_key, status, items, error, created_at
         ) VALUES (?, ?, 'summary', 'summary:2026-12-14', 'sent', ?, NULL, ?)`,
        [
          newUuidV7(),
          userId,
          JSON.stringify({
            keys: ['summary:2026-12-14'],
            tried: [{ via: 'serverchan', result: 'sent' }],
          }),
          '2026-12-13T23:30:00.000Z',
        ],
      )
      for (let j = 0; j < EVENTS; j += 1) {
        const recurring = j >= 155 && j < 195
        const lunar = j >= 195
        const startHour = 9 + (j % 9)
        eventStatements.push({
          sql: `INSERT INTO events (
                  id, user_id, title, note, kind, category_id, date,
                  all_day, start_time, end_time, tz, rule_type, rule_params,
                  remind_minutes, completed_at, save_id, visibility,
                  created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, '', 'event', NULL, ?, 0, ?, ?, 'Asia/Shanghai',
                          ?, ?, 15, NULL, '', 'private', ?, ?, NULL)`,
          params: [
            `ev-${i}-${j}`,
            userId,
            `日程${j}`,
            '2026-12-15',
            `${String(startHour).padStart(2, '0')}:00`,
            `${String(startHour).padStart(2, '0')}:30`,
            lunar ? 'lunar_monthly' : recurring ? 'rrule' : 'none',
            lunar
              ? JSON.stringify({ lunarDay: 7 })
              : recurring
                ? JSON.stringify({ rrule: 'FREQ=DAILY' })
                : null,
            '2026-12-01T00:00:00.000Z',
            '2026-12-01T00:00:00.000Z',
          ],
        })
      }
    }
    for (let start = 0; start < eventStatements.length; start += 80) {
      await batchRaw(db, eventStatements.slice(start, start + 80))
    }

    let serverchanCalls = 0
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input)
      const match = /sctapi\.ftqq\.com\/([^/]+)\.send/.exec(url)
      const userId = match ? userKeyMap.get(match[1]) : undefined
      if (!userId) throw new Error('未知的 Server酱 测试地址')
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
      dueUsers: number,
    ): Promise<{ median: number; max: number }> {
      // 先热一次，避免把第一次加载/编译算进 50 次采样。
      if (dueUsers > 0) {
        await execSql(
          `DELETE FROM push_log WHERE dedupe_key LIKE 'event:%'`,
        )
      }
      await runOnce()
      const samples: number[] = []
      const cpuSamples: number[] = []
      for (let round = 0; round < 50; round += 1) {
        if (dueUsers > 0) {
          await execSql(
            `DELETE FROM push_log WHERE dedupe_key LIKE 'event:%'`,
          )
        }
        samples.push(await runOnce())
        cpuSamples.push(lastCpu)
      }
      samples.sort((a, b) => a - b)
      cpuSamples.sort((a, b) => a - b)
      const median =
        Math.round(
          ((samples[24] + samples[25]) / 2) * 1000,
        ) / 1000
      const max = Math.round(samples[samples.length - 1] * 1000) / 1000
      const cpuMedian =
        Math.round(
          ((cpuSamples[24] + cpuSamples[25]) / 2) * 1000,
        ) / 1000
      const cpuMax =
        Math.round(cpuSamples[cpuSamples.length - 1] * 1000) / 1000
      realLog(
        `MEASURE remind-${label} median=${median}ms max=${max}ms cpuMedian=${cpuMedian}ms cpuMax=${cpuMax}ms runs=50`,
      )
      return { median, max }
    }

    const beforeNone = serverchanCalls
    const none = await measure('none', 0)
    expect(serverchanCalls - beforeNone).toBe(0)

    for (let i = 0; i < 5; i += 1) {
      await execSql(
        `UPDATE events SET start_time = '06:15', end_time = '06:45',
                remind_minutes = 15
          WHERE id = ?`,
        [`ev-${i}-0`],
      )
    }
    const beforeOne = serverchanCalls
    await execSql(
      `UPDATE events SET start_time = '06:15', end_time = '06:45',
              remind_minutes = 15
        WHERE id = 'ev-0-0'`,
    )
    // 1 个人到点：只让第 0 个人这条到点，其他 4 条改回不冲突的时间。
    await execSql(
      `UPDATE events SET start_time = '10:00', end_time = '10:30'
        WHERE id IN ('ev-1-0','ev-2-0','ev-3-0','ev-4-0')`,
    )
    const one = await measure('one', 1)
    expect(serverchanCalls - beforeOne).toBe(51)
    expect(one.median).toBeLessThan(100)

    for (let i = 1; i < 5; i += 1) {
      await execSql(
        `UPDATE events SET start_time = '06:15', end_time = '06:45',
                remind_minutes = 15
          WHERE id = ?`,
        [`ev-${i}-0`],
      )
    }
    const beforeFive = serverchanCalls
    const five = await measure('five', 5)
    expect(serverchanCalls - beforeFive).toBe(255)

    // 记录给报告用；不在测试里卡死机器抖动，只核对任务真的按上限做完了。
    expect(none.median).toBeLessThan(50)
    expect(five.median).toBeLessThan(200)
    expect(
      (
        await queryAll<{ count: number }>(
          `SELECT COUNT(*) AS count FROM events`,
        )
      )[0].count,
    ).toBe(USERS * EVENTS)
    vi.restoreAllMocks()
  }, 30000)
})
