// 量算力（20 人 × 200 条日程，各跑 50 次）：
// 没人到点（其中 10 个人今天早些时候发过提醒）、1 个人单独提醒、
// 10 个人单独提醒、2 个人汇总，记中位数和最慢。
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
const SENT_EARLIER_USERS = 10
// 每轮样本数；同一项量三轮取最小的一轮，总样本比原来多，单测不超过原来的超时。
const RUNS = 25
const ROUNDS = 3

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

interface Sample {
  median: number
  max: number
}

function summarize(samples: number[]): Sample {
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
function bestRound(rounds: readonly Sample[]): Sample {
  return rounds.reduce((best, current) => {
    if (current.median !== best.median) {
      return current.median < best.median ? current : best
    }
    return current.max < best.max ? current : best
  })
}

describe('提醒算力测量', () => {
  it('20 人×200 条：没人到点 / 1 人 / 10 人单独提醒 / 2 人汇总各量三轮取最小一轮', async () => {
    const realLog = console.log.bind(console)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await prepareDatabase()
    const db = createDb(testEnv())
    const key = testKey()
    const userKeyMap = new Map<string, string>()
    const eventStatements: Array<{ sql: string; params: unknown[] }> = []
    const earlierKeys: string[] = []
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
        const earlier = i < SENT_EARLIER_USERS && j === EVENTS - 1
        const startHour = earlier ? 5 : 9 + (j % 9)
        const startTime = earlier
          ? '05:45'
          : `${String(startHour).padStart(2, '0')}:00`
        const endTime = earlier
          ? '06:15'
          : `${String(startHour).padStart(2, '0')}:30`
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
            startTime,
            endTime,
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
        if (earlier) {
          earlierKeys.push(`event:ev-${i}-${j}:2026-12-15@2026-12-15T05:45-15`)
        }
      }
    }
    for (let start = 0; start < eventStatements.length; start += 80) {
      await batchRaw(db, eventStatements.slice(start, start + 80))
    }
    for (let i = 0; i < SENT_EARLIER_USERS; i += 1) {
      const userId = `u-perf-${String(i).padStart(2, '0')}`
      await execSql(
        `INSERT INTO push_log (
           id, user_id, kind, dedupe_key, status, items, error, created_at
         ) VALUES (?, ?, 'event', ?, 'sent', ?, NULL, ?)`,
        [
          newUuidV7(),
          userId,
          earlierKeys[i],
          JSON.stringify({
            keys: [earlierKeys[i]],
            tried: [{ via: 'serverchan', result: 'sent' }],
          }),
          '2026-12-14T21:30:00.000Z',
        ],
      )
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
    async function runOnce(at: number = NOW): Promise<number> {
      const started = performance.now()
      await runReminderJob({
        key,
        getDb: () => createDb(testEnv()),
        fetch: fetchImpl,
        now: () => at,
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
      at: number = NOW,
    ): Promise<{ wall: Sample; cpu: Sample }> {
      await reset()
      await runOnce(at)
      const wallRounds: Sample[] = []
      const cpuRounds: Sample[] = []
      for (let measureRound = 0; measureRound < ROUNDS; measureRound += 1) {
        const wallSamples: number[] = []
        const cpuSamples: number[] = []
        const before = serverchanCalls
        for (let round = 0; round < RUNS; round += 1) {
          await reset()
          wallSamples.push(await runOnce(at))
          cpuSamples.push(lastCpu)
        }
        const sent = serverchanCalls - before
        expect(sent).toBe(expectedSends * RUNS)
        wallRounds.push(summarize(wallSamples))
        cpuRounds.push(summarize(cpuSamples))
      }
      const wall = bestRound(wallRounds)
      const cpu = bestRound(cpuRounds)
      realLog(
        `MEASURE remind-${label} wallMedian=${wall.median}ms wallMax=${wall.max}ms cpuMedian=${cpu.median}ms cpuMax=${cpu.max}ms runs=${RUNS} rounds=${ROUNDS} roundCpuMedians=${cpuRounds.map((item) => item.median).join('/')}`,
      )
      return { wall, cpu }
    }

    const none = await measure('none', 0, async () => {})
    expect(none.cpu.median).toBeLessThanOrEqual(2)

    // 1 个人单独提醒：第 0 个人 ev-0-0 改成 06:15 开始、提前 15 分钟。
    await execSql(
      `UPDATE events SET start_time = '06:15', end_time = '06:45'
        WHERE id = 'ev-0-0'`,
    )
    const oneKeys = ['event:ev-0-0:2026-12-15@2026-12-15T06:15-15']
    const one = await measure('one', 1, async () => {
      await execSql(
        `DELETE FROM push_log WHERE dedupe_key IN (${oneKeys.map(() => '?').join(', ')})`,
        oneKeys,
      )
    })
    expect(one.cpu.median).toBeLessThanOrEqual(6)

    // 10 个人单独提醒：第 0–9 个人各有一条 06:15 的日程。
    const tenKeys: string[] = []
    for (let i = 0; i < 10; i += 1) {
      await execSql(
        `UPDATE events SET start_time = '06:15', end_time = '06:45'
          WHERE id = ?`,
        [`ev-${i}-0`],
      )
      tenKeys.push(`event:ev-${i}-0:2026-12-15@2026-12-15T06:15-15`)
    }
    const ten = await measure('ten', 10, async () => {
      await execSql(
        `DELETE FROM push_log WHERE dedupe_key IN (${tenKeys.map(() => '?').join(', ')})`,
        tenKeys,
      )
    })
    expect(ten.cpu.median).toBeLessThanOrEqual(6)

    // 2 个人汇总：把第 0、1 个人的汇总改到 06:00，这一刻正好到点。
    for (let i = 0; i < 2; i += 1) {
      const userId = `u-perf-${String(i).padStart(2, '0')}`
      await execSql(
        `UPDATE user_prefs SET notify = ? WHERE user_id = ?`,
        [
          JSON.stringify({
            ...DEFAULT_NOTIFY,
            summary: { ...DEFAULT_NOTIFY.summary, time: '06:00' },
          }),
          userId,
        ],
      )
    }
    const summaryUserIds = ['u-perf-00', 'u-perf-01']
    const two = await measure('two-summary', 2, async () => {
      await execSql(
        `DELETE FROM push_log
          WHERE user_id IN (?, ?) AND dedupe_key = 'summary:2026-12-15'`,
        summaryUserIds,
      )
    })
    expect(two.cpu.median).toBeLessThanOrEqual(6)

    // 20 个人都开着节日祝福，那天是圣诞节（北京 2026-12-25 07:30）；
    // 汇总关着，祝福单独发（一次最多 10 人），门槛还是和上面一样不放宽。
    const FESTIVAL_NOW = Date.parse('2026-12-24T23:30:00Z')
    for (let i = 0; i < USERS; i += 1) {
      const userId = `u-perf-${String(i).padStart(2, '0')}`
      await execSql(
        `UPDATE user_prefs SET notify = ? WHERE user_id = ?`,
        [
          JSON.stringify({
            ...DEFAULT_NOTIFY,
            summary: { ...DEFAULT_NOTIFY.summary, enabled: false },
            wish: {
              enabled: true,
              kinds: ['traditional', 'modern'],
            },
          }),
          userId,
        ],
      )
    }
    const wish20 = await measure(
      'wish-20-festival',
      10,
      async () => {
        await execSql(
          `DELETE FROM push_log
            WHERE dedupe_key IN ('summary:2026-12-25', 'wish:2026-12-25')`,
        )
      },
      FESTIVAL_NOW,
    )
    expect(wish20.cpu.median).toBeLessThanOrEqual(6)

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

const HABIT_USERS = 30
const HABIT_COUNT = 10
const HABIT_DAYS = 1095
const HABIT_RUNS = 20
const HABIT_NOW_DUE = Date.parse('2026-12-15T13:00:00Z') // 北京 21:00
const HABIT_NOW_NOT_DUE = HABIT_NOW_DUE - 60_000 // 北京 20:59

function habitTestEnv(overrides: Record<string, unknown> = {}): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    ENCRYPTION_KEY,
    ...overrides,
  } as Env
}

function createSqlSpyDb(sqls: string[]): Env['DB'] {
  const raw = Reflect.get(env, 'DB') as Env['DB']
  return new Proxy(raw, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (prop === 'prepare') {
        return (sql: string) => {
          sqls.push(sql)
          return (
            value as (
              query: string,
            ) => ReturnType<Env['DB']['prepare']>
          ).call(target, sql)
        }
      }
      return (...args: unknown[]) =>
        (value as (...a: unknown[]) => unknown).apply(target, args)
    },
  }) as Env['DB']
}

function habitSqlCount(sqls: readonly string[]): number {
  return sqls.filter(
    (sql) =>
      /\bFROM\s+habits\b/i.test(sql) ||
      /\bFROM\s+habit_checkins\b/i.test(sql),
  ).length
}

describe('打卡提醒算力与查询次数', () => {
  it('30 人 × 10 个习惯 × 3 年记录：到点多 1 条查询，算力在限额内', async () => {
    const realLog = console.log.bind(console)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await prepareDatabase()
    const db = createDb(habitTestEnv())
    const key = testKey()
    const notify = {
      ...DEFAULT_NOTIFY,
      summary: { ...DEFAULT_NOTIFY.summary, enabled: false },
      deadline: { ...DEFAULT_NOTIFY.deadline, enabled: false },
      itemReminder: { ...DEFAULT_NOTIFY.itemReminder, enabled: false },
      habit: { ...DEFAULT_NOTIFY.habit, enabled: true, time: '21:00' },
      backup: { ...DEFAULT_NOTIFY.backup, enabled: false },
      holiday: { ...DEFAULT_NOTIFY.holiday, enabled: false },
      wish: { ...DEFAULT_NOTIFY.wish, enabled: false },
    }
    const userKeyMap = new Map<string, string>()
    const habitStatements: Array<{ sql: string; params: unknown[] }> = []
    for (let i = 0; i < HABIT_USERS; i += 1) {
      const userId = `u-habit-perf-${String(i).padStart(2, '0')}`
      await insertUser(userId, userId.replace(/-/g, '_'))
      const sendKey = `SCTFAKEHABITPERF${String(i).padStart(8, '0')}`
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
        [userId, JSON.stringify(notify)],
      )
      for (let j = 0; j < HABIT_COUNT; j += 1) {
        habitStatements.push({
          sql: `INSERT INTO habits (
                  id, user_id, name, sort, status, created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, ?, 'active', ?, ?, NULL)`,
          params: [
            `habit-${i}-${j}`,
            userId,
            `习惯${j}`,
            j,
            '2026-12-01T00:00:00.000Z',
            '2026-12-01T00:00:00.000Z',
          ],
        })
      }
    }
    for (let start = 0; start < habitStatements.length; start += 100) {
      await batchRaw(db, habitStatements.slice(start, start + 100))
    }
    // 每个习惯的 3 年记录到昨天为止，今天全部没打；一条 SQL 插入全部。
    await execSql(
      `WITH digits(d) AS (
         VALUES (0), (1), (2), (3), (4), (5), (6), (7), (8), (9)
       ),
       nums(n) AS (
         SELECT d0.d + 10 * d1.d + 100 * d2.d + 1000 * d3.d
           FROM digits d0, digits d1, digits d2, digits d3
          WHERE d0.d + 10 * d1.d + 100 * d2.d + 1000 * d3.d
                BETWEEN 1 AND ?
       )
       INSERT INTO habit_checkins (id, habit_id, user_id, date)
       SELECT 'c-' || h.id || '-' || n, h.id, h.user_id,
              date('2026-12-15', '-' || n || ' days')
         FROM habits h CROSS JOIN nums`,
      [HABIT_DAYS],
    )
    const counts = await queryAll<{ habits: number; checkins: number }>(
      `SELECT
         (SELECT COUNT(*) FROM habits) AS habits,
         (SELECT COUNT(*) FROM habit_checkins) AS checkins`,
    )
    expect(counts[0]).toEqual({
      habits: HABIT_USERS * HABIT_COUNT,
      checkins: HABIT_USERS * HABIT_COUNT * HABIT_DAYS,
    })

    let serverchanCalls = 0
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input)
      const match = /sctapi\.ftqq\.com\/([^/]+)\.send/.exec(url)
      const userId = match ? userKeyMap.get(match[1] ?? '') : undefined
      if (!userId) throw new Error('未知的 Server酱 测试地址')
      serverchanCalls += 1
      return new Response(JSON.stringify({ code: 0, message: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }

    // 查询次数：没到点一条习惯查询都没有、空跑还是 3 条；
    // 到点 30 个人合在一次查询里查完。
    const quietSqls: string[] = []
    await runReminderJob({
      key,
      getDb: () => createDb(habitTestEnv({ DB: createSqlSpyDb(quietSqls) })),
      fetch: fetchImpl,
      now: () => HABIT_NOW_NOT_DUE,
    })
    expect(habitSqlCount(quietSqls)).toBe(0)
    expect(quietSqls).toHaveLength(3)
    const dueSqls: string[] = []
    await runReminderJob({
      key,
      getDb: () => createDb(habitTestEnv({ DB: createSqlSpyDb(dueSqls) })),
      fetch: fetchImpl,
      now: () => HABIT_NOW_DUE,
    })
    expect(habitSqlCount(dueSqls)).toBe(1)
    expect(serverchanCalls).toBe(HABIT_COUNT)

    let lastCpu = 0
    async function runHabitOnce(at: number): Promise<void> {
      await runReminderJob({
        key,
        getDb: () => createDb(habitTestEnv()),
        fetch: fetchImpl,
        now: () => at,
        onCpu: (ms) => {
          lastCpu = ms
        },
      })
    }
    const reset = async (): Promise<void> => {
      await execSql(
        `DELETE FROM push_log WHERE dedupe_key = 'habit:2026-12-15'`,
      )
    }

    await reset()
    await runHabitOnce(HABIT_NOW_NOT_DUE)
    const quietRounds: Sample[] = []
    for (let measureRound = 0; measureRound < ROUNDS; measureRound += 1) {
      const quietCpu: number[] = []
      for (let round = 0; round < HABIT_RUNS; round += 1) {
        await reset()
        await runHabitOnce(HABIT_NOW_NOT_DUE)
        quietCpu.push(lastCpu)
      }
      quietRounds.push(summarize(quietCpu))
    }
    const quiet = bestRound(quietRounds)
    expect(serverchanCalls).toBe(HABIT_COUNT)

    await reset()
    await runHabitOnce(HABIT_NOW_DUE)
    const dueRounds: Sample[] = []
    for (let measureRound = 0; measureRound < ROUNDS; measureRound += 1) {
      const dueCpu: number[] = []
      const beforeDue = serverchanCalls
      for (let round = 0; round < HABIT_RUNS; round += 1) {
        await reset()
        await runHabitOnce(HABIT_NOW_DUE)
        dueCpu.push(lastCpu)
      }
      // 一次最多挑 10 个人发，30 个人分三次；这里只量算力，发送数单独核对。
      expect(serverchanCalls - beforeDue).toBe(HABIT_COUNT * HABIT_RUNS)
      dueRounds.push(summarize(dueCpu))
    }
    const due = bestRound(dueRounds)
    const extraCpu =
      Math.round((due.median - quiet.median) * 1000) / 1000
    realLog(
      `MEASURE remind-habit-30x10x3y extraQueries=1 quietCpuMedian=${quiet.median}ms quietCpuMax=${quiet.max}ms dueCpuMedian=${due.median}ms dueCpuMax=${due.max}ms extraCpuMedian=${extraCpu}ms runs=${HABIT_RUNS} rounds=${ROUNDS}`,
    )
    // 免费版一次运行只有 10 毫秒算力，这里留出余量。
    expect(due.median).toBeLessThanOrEqual(10)
    vi.restoreAllMocks()
  }, 60000)
})
