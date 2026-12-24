import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import {
  buildSchemaSql,
  CREATE_D1_MIGRATIONS_TABLE_SQL,
} from '../../scripts/merge-migrations.mjs'
import {
  applyMigrations,
  execSql,
  queryAll,
  testMigrations,
} from './test-utils.ts'

async function dropAllTables(): Promise<void> {
  const order = [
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
    'd1_migrations',
  ]
  for (const name of order) {
    await execSql(`DROP TABLE IF EXISTS ${name}`)
  }
}

async function snapshotSchema(): Promise<{
  tables: string[]
  indexes: string[]
}> {
  const tables = await queryAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  )
  const indexes = await queryAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type='index' ORDER BY name",
  )
  return {
    tables: tables.map((row) => row.name),
    indexes: indexes.map((row) => row.name),
  }
}

/** 按合并 SQL 的组成顺序，逐条用 batch 执行（等价于把 建表.sql 粘贴进空库）。 */
async function runMergedSchema(): Promise<void> {
  const statements = [
    ...testMigrations.flatMap((migration) => migration.queries),
    CREATE_D1_MIGRATIONS_TABLE_SQL,
    ...testMigrations.map(
      (migration) =>
        `INSERT INTO "d1_migrations" (name)\nvalues ('${migration.name.replace(/'/g, "''")}')`,
    ),
  ]
  await env.DB.batch(statements.map((sqlText) => env.DB.prepare(sqlText)))
}

describe('建表.sql（合并迁移）', () => {
  it('去掉 statement-breakpoint，并写入 d1_migrations 表', () => {
    const migrations = testMigrations.map((migration) => ({
      name: migration.name,
      content: migration.queries.map((query) => `${query};`).join('\n'),
    }))
    const sql = buildSchemaSql(migrations)
    expect(sql).not.toContain('statement-breakpoint')
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "d1_migrations"')
    for (const migration of testMigrations) {
      expect(sql).toContain(`'${migration.name}'`)
    }
  })

  it('在空 D1 执行后，表、索引与正常迁移结果完全一样', async () => {
    await dropAllTables()
    await applyMigrations()
    const baseline = await snapshotSchema()

    await dropAllTables()
    await runMergedSchema()
    const merged = await snapshotSchema()

    expect(merged.tables).toEqual(baseline.tables)
    expect(merged.indexes).toEqual(baseline.indexes)

    const rows = await queryAll<{ name: string }>(
      'SELECT name FROM d1_migrations ORDER BY id',
    )
    expect(rows.map((row) => row.name)).toEqual(
      testMigrations.map((migration) => migration.name),
    )
  })

  it('d1_migrations 表结构与 wrangler 一致', async () => {
    await dropAllTables()
    await runMergedSchema()

    const columns = await queryAll<{
      name: string
      type: string
      notnull: number
      pk: number
      dflt_value: string | null
    }>('PRAGMA table_info(d1_migrations)')
    expect(columns.map((column) => column.name)).toEqual([
      'id',
      'name',
      'applied_at',
    ])
    // SQLite 的 PRAGMA 对 INTEGER PRIMARY KEY 报 notnull=0（隐式主键），与 wrangler 一致。
    expect(columns[0]).toMatchObject({ type: 'INTEGER', notnull: 0, pk: 1 })
    expect(columns[1]).toMatchObject({ type: 'TEXT', notnull: 0, pk: 0 })
    expect(columns[2]).toMatchObject({
      type: 'TIMESTAMP',
      notnull: 1,
      pk: 0,
      dflt_value: 'CURRENT_TIMESTAMP',
    })
  })
})
