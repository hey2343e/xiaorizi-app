import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import {
  buildSchemaSql,
  buildUpgradeSql,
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

describe('升级.sql（只含 0000 以后的迁移）', () => {
  function migrationContents() {
    return testMigrations.map((migration) => ({
      name: migration.name,
      content: migration.queries.map((query) => `${query};`).join('\n'),
    }))
  }

  it('去掉 statement-breakpoint，不含 0000 的任何语句，按顺序写入新迁移名', () => {
    const migrations = migrationContents()
    const sql = buildUpgradeSql(migrations)
    expect(sql).not.toContain('statement-breakpoint')
    expect(sql).not.toContain(migrations[0].name)
    for (const query of testMigrations[0].queries) {
      const trimmed = query
        .replace(/--> statement-breakpoint/g, '')
        .trim()
      if (trimmed.length === 0) continue
      // 0002 重建 push_channels 表时必须重新建它的两个索引，名字和 0000 相同；
      // 其余 0000 语句都不得出现在升级 SQL 里。
      if (
        trimmed.includes('push_channels_user_id_idx') ||
        trimmed.includes('push_channels_user_provider_unique')
      ) {
        expect(sql).not.toContain(`CREATE TABLE \`push_channels\``)
        continue
      }
      expect(sql).not.toContain(trimmed)
    }
    for (const migration of testMigrations.slice(1)) {
      expect(sql).toContain(`'${migration.name}'`)
      for (const query of migration.queries) {
        const trimmed = query
          .replace(/--> statement-breakpoint/g, '')
          .trim()
        if (trimmed.length > 0) expect(sql).toContain(trimmed)
      }
    }
    expect(sql).not.toContain('CREATE TABLE IF NOT EXISTS "d1_migrations"')
  })

  it('空库执行 0000 → 放旧数据 → 执行升级：结构和数据与正常迁移一样，旧数据一行不少', async () => {
    await dropAllTables()
    const first = testMigrations[0]
    await env.DB.batch([
      ...first.queries.map((query) => env.DB.prepare(query)),
      env.DB.prepare(CREATE_D1_MIGRATIONS_TABLE_SQL),
      env.DB.prepare(
        `INSERT INTO "d1_migrations" (name) values ('${first.name.replace(/'/g, "''")}')`,
      ),
    ])
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO users (
          id, username, nickname, password_hash, password_salt, password_iterations
        ) VALUES ('u1', 'olduser', '旧用户', 'h', 's', 100000)`,
      ),
      env.DB.prepare(
        `INSERT INTO users (
          id, username, nickname, password_hash, password_salt, password_iterations
        ) VALUES ('u2', 'oldtwo', '旧用户二', 'h2', 's2', 100000)`,
      ),
      env.DB.prepare(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at)
         VALUES ('s1', 'u1', 'old-token', '2030-01-01T00:00:00.000Z')`,
      ),
      env.DB.prepare(
        `INSERT INTO user_prefs (user_id, theme)
         VALUES ('u1', '{"v":1,"marker":"yellow","base":"light"}')`,
      ),
      env.DB.prepare(
        `INSERT INTO push_log (id, user_id, kind, dedupe_key)
         VALUES ('p1', 'u1', 'summary', 'summary:2026-12-15')`,
      ),
      env.DB.prepare(
        `INSERT INTO push_channels (
          id, user_id, provider, secret_encrypted, enabled,
          last_success_at, last_error, created_at
        ) VALUES ('pc-old', 'u1', 'serverchan', 'old-encrypted', 1,
          '2026-12-01T00:00:00.000Z', 'old-error',
          '2026-11-01T00:00:00.000Z')`,
      ),
    ])
    const oldUsers = await queryAll<Record<string, unknown>>(
      `SELECT id, username, nickname FROM users ORDER BY id`,
    )
    const oldSessions = await queryAll<Record<string, unknown>>(
      `SELECT id, user_id, token_hash FROM sessions ORDER BY id`,
    )
    const oldPrefs = await queryAll<Record<string, unknown>>(
      `SELECT user_id, theme FROM user_prefs ORDER BY user_id`,
    )
    const oldPush = await queryAll<Record<string, unknown>>(
      `SELECT id, user_id, dedupe_key FROM push_log ORDER BY id`,
    )
    const oldChannels = await queryAll<Record<string, unknown>>(
      `SELECT id, user_id, provider, secret_encrypted, enabled,
              last_success_at, last_error, created_at
         FROM push_channels ORDER BY id`,
    )

    const sql = buildUpgradeSql(migrationContents())
    const statements = sql
      .split(';')
      .map((statement) => statement.trim())
      .filter((statement) => statement.length > 0)
    await env.DB.batch(statements.map((statement) => env.DB.prepare(statement)))

    const upgraded = await snapshotSchema()
    const migrationRows = await queryAll<{ name: string }>(
      'SELECT name FROM d1_migrations ORDER BY id',
    )
    expect(migrationRows.map((row) => row.name)).toEqual(
      testMigrations.map((migration) => migration.name),
    )
    expect(
      await queryAll(`SELECT id, username, nickname FROM users ORDER BY id`),
    ).toEqual(oldUsers)
    expect(
      await queryAll(`SELECT id, user_id, token_hash FROM sessions ORDER BY id`),
    ).toEqual(oldSessions)
    expect(
      await queryAll(`SELECT user_id, theme FROM user_prefs ORDER BY user_id`),
    ).toEqual(oldPrefs)
    expect(
      await queryAll(`SELECT id, user_id, dedupe_key FROM push_log ORDER BY id`),
    ).toEqual(oldPush)
    expect(
      await queryAll(
        `SELECT id, user_id, provider, secret_encrypted, enabled,
                last_success_at, last_error, created_at
           FROM push_channels ORDER BY id`,
      ),
    ).toEqual(oldChannels)
    expect(
      await queryAll(
        `SELECT session_encrypted, updates_cursor, last_spoke_at, state
           FROM push_channels WHERE id = 'pc-old'`,
      ),
    ).toEqual([
      {
        session_encrypted: null,
        updates_cursor: null,
        last_spoke_at: null,
        state: 'ok',
      },
    ])

    await dropAllTables()
    await applyMigrations()
    expect(upgraded).toEqual(await snapshotSchema())
  })
})
