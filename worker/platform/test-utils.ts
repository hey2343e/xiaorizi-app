import { applyD1Migrations, env } from 'cloudflare:test'
import { newUuidV7 } from './id.ts'

export const testMigrations = env.TEST_MIGRATIONS

export async function applyMigrations(): Promise<void> {
  await applyD1Migrations(env.DB, testMigrations)
}

/** 在已迁移的数据库里清空业务数据，保证测试互不影响。 */
export async function clearData(): Promise<void> {
  const tables = [
    'daily_logs',
    'period_cycles',
    'custom_symptoms',
    'makeup_cards',
    'habit_checkins',
    'habits',
    'event_overrides',
    'events',
    'categories',
    'shares',
    'invites',
    'alerts',
    'push_log',
    'push_channels',
    'user_prefs',
    'recovery_codes',
    'sessions',
    'login_attempts',
    'users',
  ]
  for (const table of tables) {
    await env.DB.prepare(`DELETE FROM ${table}`).run()
  }
}

export async function prepareDatabase(): Promise<void> {
  await applyMigrations()
  await clearData()
}

export async function execSql(
  sqlText: string,
  params: unknown[] = [],
): Promise<void> {
  await env.DB.prepare(sqlText).bind(...params).run()
}

/** 测试用：按顺序执行一组原始 SQL（比如逐份跑旧迁移）。 */
export async function runRawQueries(queries: string[]): Promise<void> {
  await env.DB.batch(queries.map((query) => env.DB.prepare(query)))
}

export async function queryAll<T = Record<string, unknown>>(
  sqlText: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await env.DB.prepare(sqlText).bind(...params).all<T>()
  return result.results
}

export async function insertUser(
  id: string,
  username: string,
  role: 'admin' | 'user' = 'user',
): Promise<void> {
  await execSql(
    `INSERT INTO users (
      id, username, nickname, password_hash, password_salt,
      password_iterations, role
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, username, username, 'hash', 'salt', 100000, role],
  )
}

/** 插入一条完整的用户相关数据，用来验证删除用户时的级联/置空行为。 */
export async function seedUserGraph(
  userIdValue: string,
  username: string,
): Promise<void> {
  await insertUser(userIdValue, username)
  await execSql(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at)
     VALUES (?, ?, ?, ?)`,
    [
      newUuidV7(),
      userIdValue,
      `token-${username}`,
      '2030-01-01T00:00:00.000Z',
    ],
  )
  await execSql(
    `INSERT INTO recovery_codes (id, user_id, code_hash) VALUES (?, ?, ?)`,
    [newUuidV7(), userIdValue, `code-${username}`],
  )
  await execSql(`INSERT INTO user_prefs (user_id) VALUES (?)`, [userIdValue])
  await execSql(
    `INSERT INTO push_channels (
      id, user_id, provider, secret_encrypted
    ) VALUES (?, ?, 'serverchan', 'encrypted')`,
    [newUuidV7(), userIdValue],
  )
  await execSql(
    `INSERT INTO push_log (
      id, user_id, kind, dedupe_key
    ) VALUES (?, ?, 'summary', ?)`,
    [newUuidV7(), userIdValue, `summary:${username}`],
  )
  await execSql(
    `INSERT INTO alerts (id, user_id, kind, message)
     VALUES (?, ?, 'push_failed', 'failed')`,
    [newUuidV7(), userIdValue],
  )
  const categoryId = newUuidV7()
  await execSql(
    `INSERT INTO categories (
      id, user_id, name, color, sort, is_default
    ) VALUES (?, ?, '其他', 'gray', 0, 1)`,
    [categoryId, userIdValue],
  )
  const eventId = newUuidV7()
  await execSql(
    `INSERT INTO events (
      id, user_id, title, note, kind, category_id, date,
      all_day, start_time, end_time
    ) VALUES (?, ?, '种子日程', '', 'event', ?, '2026-12-15', 0, '09:00', '10:00')`,
    [eventId, userIdValue, categoryId],
  )
  await execSql(
    `INSERT INTO event_overrides (
      id, event_id, user_id, occurrence_date, action, patch
    ) VALUES (?, ?, ?, '2026-12-15', 'modify', '{}')`,
    [newUuidV7(), eventId, userIdValue],
  )
  const habitId = newUuidV7()
  await execSql(
    `INSERT INTO habits (
      id, user_id, name, sort, status
    ) VALUES (?, ?, '种子习惯', 0, 'active')`,
    [habitId, userIdValue],
  )
  await execSql(
    `INSERT INTO habit_checkins (
      id, habit_id, user_id, date
    ) VALUES (?, ?, ?, '2026-12-15')`,
    [newUuidV7(), habitId, userIdValue],
  )
  await execSql(
    `INSERT INTO makeup_cards (
      id, user_id, source, earned_date, earned_habit_id, used_habit_id, used_date
    ) VALUES (?, ?, 'task', '2026-12-15', NULL, NULL, NULL)`,
    [newUuidV7(), userIdValue],
  )
}
export interface DbOperationCounter {
  prepare: number
  bind: number
  exec: number
  batch: number
}

/** 测试用：包一层 D1，统计 prepare/bind/执行/batch 次数，用来比较两条路径的数据库操作数。 */
export function createCountingDb(counter: DbOperationCounter): Env['DB'] {
  const wrapStatement = (
    stmt: D1PreparedStatement,
  ): D1PreparedStatement =>
    new Proxy(stmt, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target)
        if (typeof value !== 'function') return value
        if (prop === 'bind') {
          return (...args: unknown[]) => {
            counter.bind += 1
            return wrapStatement(value.apply(target, args) as D1PreparedStatement)
          }
        }
        if (
          prop === 'all' ||
          prop === 'run' ||
          prop === 'first' ||
          prop === 'raw'
        ) {
          return (...args: unknown[]) => {
            counter.exec += 1
            return (value as (...a: unknown[]) => unknown).apply(target, args)
          }
        }
        return (value as (...a: unknown[]) => unknown).bind(target)
      },
    }) as D1PreparedStatement

  return new Proxy(env.DB, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (prop === 'prepare') {
        return (query: string) => {
          counter.prepare += 1
          return wrapStatement(
            (value as (q: string) => D1PreparedStatement).call(target, query),
          )
        }
      }
      if (prop === 'batch') {
        return (statements: D1PreparedStatement[]) => {
          counter.batch += 1
          return (value as (s: D1PreparedStatement[]) => Promise<unknown>).call(
            target,
            statements,
          )
        }
      }
      return (value as (...a: unknown[]) => unknown).bind(target)
    },
  }) as Env['DB']
}

/** 测试用：第 failAt 次 batch 直接失败，用来确认多条写入确实在同一个事务里。 */
export function createFailNthBatchDb(failAt: number): Env['DB'] {
  const raw = env.DB
  let batchCount = 0
  return new Proxy(raw, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (prop === 'batch') {
        return (statements: D1PreparedStatement[]) => {
          batchCount += 1
          if (batchCount === failAt) {
            return Promise.reject(new Error('模拟数据库写入失败'))
          }
          return (
            value as (s: D1PreparedStatement[]) => Promise<unknown>
          ).call(target, statements)
        }
      }
      if (prop === 'prepare') {
        return (query: string) =>
          (
            value as (q: string) => D1PreparedStatement
          ).call(target, query)
      }
      return (value as (...args: unknown[]) => unknown).bind(target)
    },
  }) as Env['DB']
}

/**
 * 测试用：包一层 D1，第 gateAt 次 batch 到达后先通知 onReach，再等 wait 放行。
 * 用来确定性地把另一个请求插在「核对密码之后、写数据库之前」。
 */
export function createGatedBatchDb(
  gateAt: number,
  onReach: () => void,
  wait: Promise<void>,
): Env['DB'] {
  let batchCount = 0
  const wrapStatement = (
    stmt: D1PreparedStatement,
  ): D1PreparedStatement =>
    new Proxy(stmt, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target)
        if (typeof value !== 'function') return value
        if (prop === 'bind') {
          return (...args: unknown[]) =>
            wrapStatement(
              (value as (...a: unknown[]) => D1PreparedStatement).apply(
                target,
                args,
              ),
            )
        }
        return (...args: unknown[]) =>
          (value as (...a: unknown[]) => unknown).apply(target, args)
      },
    }) as D1PreparedStatement

  return new Proxy(env.DB, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (prop === 'prepare') {
        return (query: string) =>
          wrapStatement(
            (value as (q: string) => D1PreparedStatement).call(target, query),
          )
      }
      if (prop === 'batch') {
        return async (statements: D1PreparedStatement[]) => {
          batchCount += 1
          if (batchCount === gateAt) {
            onReach()
            await wait
          }
          return (
            value as (s: D1PreparedStatement[]) => Promise<unknown>
          ).call(target, statements)
        }
      }
      return (...args: unknown[]) =>
        (value as (...a: unknown[]) => unknown).apply(target, args)
    },
  }) as Env['DB']
}

/**
 * 测试用：拦住指定只读 SQL 的前两次 .all()，让两个请求都先读到旧数据。
 * 第一次等第二次也读到旧数据后再继续，第二次等第一次的第一个 batch 写完再继续。
 * 用来验证「几乎同时到的两个相同请求」里后到者发现 newId 已有后重读原记录。
 */
export function createHeldSecondReadDb(sqlText: string): Env['DB'] {
  let readCalls = 0
  let resolveSecondArrived = () => {}
  const secondArrived = new Promise<void>((resolve) => {
    resolveSecondArrived = resolve
  })
  let resolveFirstBatchDone = () => {}
  const firstBatchDone = new Promise<void>((resolve) => {
    resolveFirstBatchDone = resolve
  })
  let batchCalls = 0
  const wrapStatement = (
    stmt: D1PreparedStatement,
    sql: string,
  ): D1PreparedStatement =>
    new Proxy(stmt, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target)
        if (typeof value !== 'function') return value
        if (prop === 'bind') {
          return (...args: unknown[]) =>
            wrapStatement(
              (
                value as (
                  ...a: unknown[]
                ) => D1PreparedStatement
              ).apply(target, args),
              sql,
            )
        }
        if (prop === 'all' && sql.trim() === sqlText.trim()) {
          return async (...args: unknown[]) => {
            readCalls += 1
            const call = readCalls
            const result = await (
              value as (...a: unknown[]) => Promise<unknown>
            ).apply(target, args)
            if (call === 1) {
              await secondArrived
            } else if (call === 2) {
              resolveSecondArrived()
              await firstBatchDone
            }
            return result
          }
        }
        return (...args: unknown[]) =>
          (value as (...a: unknown[]) => unknown).apply(target, args)
      },
    })
  return new Proxy(env.DB, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (prop === 'prepare') {
        return (sql: string) =>
          wrapStatement(
            (value as (q: string) => D1PreparedStatement).call(
              target,
              sql,
            ),
            sql,
          )
      }
      if (prop === 'batch') {
        return async (statements: D1PreparedStatement[]) => {
          const result = await (
            value as (
              s: D1PreparedStatement[],
            ) => Promise<unknown>
          ).call(target, statements)
          batchCalls += 1
          if (batchCalls === 1) resolveFirstBatchDone()
          return result
        }
      }
      return (...args: unknown[]) =>
        (value as (...a: unknown[]) => unknown).apply(target, args)
    },
  }) as Env['DB']
}
