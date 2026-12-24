import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1'
import * as schema from './schema.ts'

/** 业务代码只依赖这个数据库类型，不直接接触 D1。 */
export type Database = DrizzleD1Database<typeof schema>

/** 唯一的 D1 入口：根据 Worker 环境创建 Drizzle 数据库对象。 */
export function createDb(env: Pick<Env, 'DB'>): Database {
  return drizzle(env.DB, { schema })
}

export interface RawBatchStatement {
  sql: string
  params: unknown[]
}

/** 在同一个 D1 batch（原子事务）里执行多条原始 SQL，返回各条结果（顺序一致）。 */
export async function batchRaw(
  db: Database,
  statements: RawBatchStatement[],
): Promise<D1Result<unknown>[]> {
  const client = (db as unknown as { $client: D1Database }).$client
  const prepared = statements.map((statement) =>
    client.prepare(statement.sql).bind(...statement.params),
  )
  return client.batch(prepared)
}

/** 只读查询：执行一条原始 SQL，返回结果行。 */
export async function queryRaw<T = Record<string, unknown>>(
  db: Database,
  sqlText: string,
  params: unknown[] = [],
): Promise<T[]> {
  const client = (db as unknown as { $client: D1Database }).$client
  const result = await client.prepare(sqlText).bind(...params).all<T>()
  return result.results ?? []
}

/** 健康检查：数据库可查询返回 true，不向调用方暴露错误细节。 */
export async function isDbHealthy(env: Pick<Env, 'DB'>): Promise<boolean> {
  try {
    await env.DB.prepare('SELECT 1').first()
    return true
  } catch {
    return false
  }
}
