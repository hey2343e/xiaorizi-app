import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import {
  applyMigrations,
  execSql,
  queryAll,
  testMigrations,
} from './test-utils.ts'

function findMigration(name: string): string[] {
  const migration = testMigrations.find((item) => item.name.startsWith(name))
  if (!migration) throw new Error(`找不到迁移 ${name}`)
  return migration.queries
}

async function runQueries(queries: string[]): Promise<void> {
  await env.DB.batch(queries.map((query) => env.DB.prepare(query)))
}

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

async function applyBefore0002(): Promise<void> {
  await dropAllTables()
  await runQueries(findMigration('0000_init'))
  await runQueries(findMigration('0001_calendar_tables'))
}

describe('0002 push_channels 迁移', () => {
  it('旧表有行时搬过去一个字不变，新列取默认值，索引和检查都在', async () => {
    await applyBefore0002()
    await execSql(
      `INSERT INTO users (
        id, username, nickname, password_hash, password_salt, password_iterations
      ) VALUES ('u1', 'alice', 'A', 'h', 's', 100000)`,
    )
    await execSql(
      `INSERT INTO push_channels (
        id, user_id, provider, secret_encrypted, enabled,
        last_success_at, last_error, created_at
      ) VALUES ('pc-old', 'u1', 'serverchan', 'enc-old', 1,
        '2026-12-01T00:00:00.000Z', 'old-err', '2026-11-01T00:00:00.000Z')`,
    )
    const before = await queryAll<Record<string, unknown>>(
      `SELECT id, user_id, provider, secret_encrypted, enabled,
              last_success_at, last_error, created_at
         FROM push_channels`,
    )
    await runQueries(findMigration('0002_push_channels'))
    const after = await queryAll<Record<string, unknown>>(
      `SELECT id, user_id, provider, secret_encrypted, enabled,
              last_success_at, last_error, created_at
         FROM push_channels`,
    )
    expect(after).toEqual(before)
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
    const columns = await queryAll<{ name: string }>(
      'PRAGMA table_info(push_channels)',
    )
    expect(columns.map((column) => column.name)).toEqual([
      'id',
      'user_id',
      'provider',
      'secret_encrypted',
      'enabled',
      'last_success_at',
      'last_error',
      'session_encrypted',
      'updates_cursor',
      'last_spoke_at',
      'state',
      'created_at',
    ])
    const indexes = await queryAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'push_channels'",
    )
    expect(
      indexes
        .map((row) => row.name)
        .filter((name) => !name.startsWith('sqlite_autoindex_'))
        .sort(),
    ).toEqual([
      'push_channels_user_id_idx',
      'push_channels_user_provider_unique',
    ])
    // clawbot 能写，未知 provider 仍被 CHECK 拦住
    await execSql(
      `INSERT INTO push_channels (id, user_id, provider, secret_encrypted)
       VALUES ('pc-claw', 'u1', 'clawbot', 'enc-claw')`,
    )
    let error = ''
    try {
      await execSql(
        `INSERT INTO push_channels (id, user_id, provider, secret_encrypted)
         VALUES ('pc-bad', 'u1', 'pushplus', 'enc')`,
      )
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    }
    expect(error).toContain('push_channels_provider_check')
    let stateError = ''
    try {
      await execSql(
        `INSERT INTO push_channels (id, user_id, provider, secret_encrypted, state)
         VALUES ('pc-state', 'u1', 'serverchan', 'enc', 'weird')`,
      )
    } catch (err) {
      stateError = err instanceof Error ? err.message : String(err)
    }
    expect(stateError).toContain('push_channels_state_check')
  })

  it('空表也能跑，跟正常迁移后的结构一样', async () => {
    await applyBefore0002()
    await runQueries(findMigration('0002_push_channels'))
    const upgraded = await queryAll<{ name: string; sql: string }>(
      "SELECT name, sql FROM sqlite_master WHERE tbl_name = 'push_channels' ORDER BY name",
    )
    await dropAllTables()
    await applyMigrations()
    const normal = await queryAll<{ name: string; sql: string }>(
      "SELECT name, sql FROM sqlite_master WHERE tbl_name = 'push_channels' ORDER BY name",
    )
    expect(upgraded).toEqual(normal)
    expect(await queryAll('SELECT * FROM push_channels')).toEqual([])
  })

  it('删除有 push_channels 的用户仍级联删掉这一行', async () => {
    await applyMigrations()
    await execSql(
      `INSERT INTO users (
        id, username, nickname, password_hash, password_salt, password_iterations
      ) VALUES ('u-del', 'deleter', 'D', 'h', 's', 100000)`,
    )
    await execSql(
      `INSERT INTO push_channels (id, user_id, provider, secret_encrypted)
       VALUES ('pc-del', 'u-del', 'clawbot', 'enc')`,
    )
    await execSql(`DELETE FROM users WHERE id = 'u-del'`)
    expect(await queryAll('SELECT id FROM push_channels')).toEqual([])
  })
})
