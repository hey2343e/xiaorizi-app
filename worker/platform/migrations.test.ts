import { describe, expect, it } from 'vitest'
import {
  applyMigrations,
  execSql,
  queryAll,
  testMigrations,
} from './test-utils.ts'

const EXPECTED_TABLES = [
  'users',
  'sessions',
  'recovery_codes',
  'login_attempts',
  'user_prefs',
  'push_channels',
  'push_log',
  'alerts',
  'invites',
  'shares',
  'categories',
  'events',
  'event_overrides',
  'habits',
  'habit_checkins',
  'makeup_cards',
  'period_cycles',
  'daily_logs',
  'custom_symptoms',
]

const EXPECTED_INDEXES = [
  'users_username_unique',
  'sessions_token_hash_unique',
  'sessions_user_id_idx',
  'sessions_expires_at_idx',
  'recovery_codes_user_id_idx',
  'login_attempts_updated_at_idx',
  'push_channels_user_id_idx',
  'push_log_user_dedupe_unique',
  'push_log_status_created_idx',
  'alerts_user_dismissed_idx',
  'invites_code_hash_unique',
  'push_channels_user_provider_unique',
  'shares_active_unique',
  'shares_owner_user_id_idx',
  'shares_grantee_user_id_idx',
  'categories_user_id_idx',
  'categories_user_default_unique',
  'events_user_date_idx',
  'events_category_id_idx',
  'event_overrides_event_occurrence_unique',
  'event_overrides_user_id_idx',
  'habits_user_id_idx',
  'habit_checkins_habit_id_date_unique',
  'habit_checkins_user_id_idx',
  'makeup_cards_user_id_idx',
  'makeup_cards_task_once_unique',
  'makeup_cards_streak_once_unique',
  'makeup_cards_used_once_unique',
  'period_cycles_owner_user_start_date_idx',
  'daily_logs_owner_user_date_unique',
  'custom_symptoms_user_id_idx',
  'custom_symptoms_user_name_unique',
]

describe('D1 迁移', () => {
  it('能在空数据库执行，19 张表都在', async () => {
    expect(testMigrations.length).toBeGreaterThanOrEqual(1)
    await applyMigrations()
    const tables = await queryAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    )
    const names = tables.map((row) => row.name)
    for (const table of EXPECTED_TABLES) {
      expect(names).toContain(table)
    }
    const userTables = names.filter(
      (name) => name !== 'd1_migrations' && !name.startsWith('sqlite_'),
    )
    expect(userTables.sort()).toEqual([...EXPECTED_TABLES].sort())
  })

  it('重复执行迁移不出错', async () => {
    await applyMigrations()
    await expect(applyMigrations()).resolves.toBeUndefined()
    const migrations = await queryAll<{ name: string }>(
      'SELECT name FROM d1_migrations',
    )
    expect(migrations.length).toBe(testMigrations.length)
  })

  it('所有索引、部分唯一索引和 CHECK 都在 SQL 里', async () => {
    await applyMigrations()
    const indexes = await queryAll<{ name: string; sql: string | null }>(
      "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL",
    )
    const names = indexes.map((row) => row.name)
    for (const index of EXPECTED_INDEXES) {
      expect(names).toContain(index)
    }
    const sharesActive = indexes.find(
      (row) => row.name === 'shares_active_unique',
    )
    expect(sharesActive?.sql).toContain('WHERE revoked_at is null')
    const defaultCategory = indexes.find(
      (row) => row.name === 'categories_user_default_unique',
    )
    expect(defaultCategory?.sql).toContain('WHERE is_default = 1')
    const overrideUnique = indexes.find(
      (row) => row.name === 'event_overrides_event_occurrence_unique',
    )
    expect(overrideUnique?.sql).toContain(
      '(`event_id`,`occurrence_date`)',
    )

    const tables = await queryAll<{ name: string; sql: string }>(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table'",
    )
    const tableSql = new Map(tables.map((row) => [row.name, row.sql]))
    expect(tableSql.get('users')).toContain(
      'users_username_format_check',
    )
    expect(tableSql.get('users')).not.toContain('failed_login_count')
    expect(tableSql.get('users')).not.toContain('locked_until')
    expect(tableSql.get('users')).not.toContain(
      'users_failed_login_count_check',
    )
    expect(tableSql.get('login_attempts')).toContain(
      'login_attempts_failed_count_check',
    )
    expect(tableSql.get('login_attempts')).toContain('`key` text PRIMARY KEY NOT NULL')
    expect(tableSql.get('login_attempts')).toContain('`locked_until` text')
    expect(tableSql.get('users')).not.toContain('users_role_check')
    expect(tableSql.get('users')).not.toContain('between 3 and 20')
    expect(tableSql.get('push_log')).toContain('push_log_kind_check')
    expect(tableSql.get('push_log')).toContain('push_log_status_check')
    expect(tableSql.get('shares')).toContain('shares_permission_check')
    expect(tableSql.get('shares')).toContain('shares_module_check')
    expect(tableSql.get('shares')).toContain(
      'shares_owner_not_grantee_check',
    )
    expect(tableSql.get('shares')).toContain('ON DELETE cascade')
    expect(tableSql.get('invites')).toContain('ON DELETE set null')
    expect(tableSql.get('categories')).toContain('ON DELETE cascade')
    expect(tableSql.get('categories')).toContain(
      'categories_is_default_boolean_check',
    )
    expect(tableSql.get('events')).toContain('ON DELETE cascade')
    expect(tableSql.get('events')).toContain('ON DELETE set null')
    expect(tableSql.get('events')).toContain(
      'events_all_day_boolean_check',
    )
    expect(tableSql.get('events')).toContain(
      "`tz` text DEFAULT 'Asia/Shanghai' NOT NULL",
    )
    expect(tableSql.get('event_overrides')).toContain('ON DELETE cascade')

    const channelUnique = indexes.find(
      (row) => row.name === 'push_channels_user_provider_unique',
    )
    expect(channelUnique?.sql).toContain('(`user_id`,`provider`)')
    expect(tableSql.get('push_channels')).toContain(
      `"provider" in ('serverchan', 'clawbot')`,
    )
    expect(tableSql.get('push_channels')).toContain(
      'push_channels_state_check',
    )
    expect(tableSql.get('push_channels')).toContain('session_encrypted')
    expect(tableSql.get('push_channels')).toContain('updates_cursor')
    expect(tableSql.get('push_channels')).toContain('last_spoke_at')
    expect(tableSql.get('push_channels')).toContain('`state` text DEFAULT \'ok\'')
  })

  it('0001 迁移只有 CREATE TABLE 和 CREATE INDEX，没有 DROP/ALTER，不碰已有表', () => {
    const later = testMigrations.filter(
      (migration) => migration.name === '0001_calendar_tables.sql',
    )
    expect(later.length).toBe(1)
    for (const migration of later) {
      for (const query of migration.queries) {
        const trimmed = query
          .replace(/--> statement-breakpoint/g, '')
          .trim()
        expect(trimmed, migration.name).toMatch(
          /^CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX)\b/i,
        )
        expect(trimmed, migration.name).not.toMatch(/\bDROP\b/i)
        expect(trimmed, migration.name).not.toMatch(/\bALTER\b/i)
      }
      const joined = migration.queries
        .join('\n')
        .replace(/--> statement-breakpoint/g, '')
      for (const existing of [
        'users',
        'sessions',
        'recovery_codes',
        'login_attempts',
        'user_prefs',
        'push_channels',
        'push_log',
        'alerts',
        'invites',
        'shares',
      ]) {
        expect(joined).not.toMatch(
          new RegExp('CREATE\\s+(?:UNIQUE\\s+)?TABLE\\s+`?' + existing + '`?\\b', 'i'),
        )
      }
    }
  })

  it('user_prefs 的 JSON 列允许为空且没有 DEFAULT', async () => {
    await applyMigrations()
    await execSql(
      `INSERT INTO users (
        id, username, nickname, password_hash, password_salt, password_iterations
      ) VALUES ('u1', 'alice', 'Alice', 'h', 's', 100000)`,
    )
    await execSql(`INSERT INTO user_prefs (user_id) VALUES ('u1')`)
    const columns = await queryAll<{
      name: string
      notnull: number
      dflt_value: string | null
    }>('PRAGMA table_info(user_prefs)')
    const jsonColumns = [
      'theme',
      'nav',
      'notify',
      'period_items',
      'calendar',
      'effects',
    ]
    for (const name of jsonColumns) {
      const column = columns.find((item) => item.name === name)
      expect(column, name).toBeDefined()
      expect(column?.notnull, name).toBe(0)
      expect(column?.dflt_value, name).toBeNull()
    }
    const rows = await queryAll<Record<string, string | null>>(
      `SELECT theme, nav, notify, period_items, calendar, effects
       FROM user_prefs WHERE user_id = 'u1'`,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({
      theme: null,
      nav: null,
      notify: null,
      period_items: null,
      calendar: null,
      effects: null,
    })
  })
})
