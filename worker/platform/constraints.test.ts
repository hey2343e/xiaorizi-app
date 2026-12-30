import { beforeEach, describe, expect, it } from 'vitest'
import {
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
  seedUserGraph,
} from './test-utils.ts'

async function expectDbError(
  operation: Promise<unknown>,
  constraint: string,
): Promise<void> {
  let message = ''
  try {
    await operation
  } catch (error) {
    message = error instanceof Error ? error.message : String(error)
  }
  expect(message, `应当触发约束：${constraint}`).not.toBe('')
  expect(message).toContain(constraint)
}

beforeEach(async () => {
  await prepareDatabase()
})

describe('UNIQUE 约束', () => {
  it('users.username 唯一', async () => {
    await insertUser('u1', 'alice')
    await insertUser('u2', 'bob')
    await expectDbError(insertUser('u3', 'alice'), 'users.username')
  })

  it('sessions.token_hash 唯一', async () => {
    await insertUser('u1', 'alice')
    await insertUser('u2', 'bob')
    await execSql(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at)
       VALUES ('s1', 'u1', 'same-token', '2030-01-01T00:00:00.000Z')`,
    )
    await expectDbError(
      execSql(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at)
         VALUES ('s2', 'u2', 'same-token', '2030-01-01T00:00:00.000Z')`,
      ),
      'sessions.token_hash',
    )
  })

  it('push_log (user_id, dedupe_key) 唯一', async () => {
    await insertUser('u1', 'alice')
    await insertUser('u2', 'bob')
    await execSql(
      `INSERT INTO push_log (id, user_id, kind, dedupe_key)
       VALUES ('p1', 'u1', 'summary', 'summary:2026-12-15')`,
    )
    await expectDbError(
      execSql(
        `INSERT INTO push_log (id, user_id, kind, dedupe_key)
         VALUES ('p2', 'u1', 'summary', 'summary:2026-12-15')`,
      ),
      'push_log.user_id, push_log.dedupe_key',
    )
    // 不同用户可以相同 key
    await expect(
      execSql(
        `INSERT INTO push_log (id, user_id, kind, dedupe_key)
         VALUES ('p3', 'u2', 'summary', 'summary:2026-12-15')`,
      ),
    ).resolves.toBeUndefined()
  })

  it('push_channels (user_id, provider) 唯一', async () => {
    await insertUser('u1', 'alice')
    await insertUser('u2', 'bob')
    await execSql(
      `INSERT INTO push_channels (id, user_id, provider, secret_encrypted)
       VALUES ('pc1', 'u1', 'serverchan', 'enc')`,
    )
    await expectDbError(
      execSql(
        `INSERT INTO push_channels (id, user_id, provider, secret_encrypted)
         VALUES ('pc2', 'u1', 'serverchan', 'enc')`,
      ),
      'push_channels.user_id, push_channels.provider',
    )
    // 不同用户可以有各自的同一种 provider
    await expect(
      execSql(
        `INSERT INTO push_channels (id, user_id, provider, secret_encrypted)
         VALUES ('pc3', 'u2', 'serverchan', 'enc')`,
      ),
    ).resolves.toBeUndefined()
  })

  it('invites.code_hash 唯一', async () => {
    await insertUser('u1', 'alice')
    await execSql(
      `INSERT INTO invites (id, code_hash, created_by, expires_at)
       VALUES ('i1', 'hash1', 'u1', '2030-01-01T00:00:00.000Z')`,
    )
    await expectDbError(
      execSql(
        `INSERT INTO invites (id, code_hash, created_by, expires_at)
         VALUES ('i2', 'hash1', 'u1', '2030-01-01T00:00:00.000Z')`,
      ),
      'invites.code_hash',
    )
  })

  it('shares 同一 owner/grantee/module 只能有一条未撤销记录', async () => {
    await insertUser('owner', 'owner')
    await insertUser('grantee', 'grantee')
    await execSql(
      `INSERT INTO shares (
        id, owner_user_id, grantee_user_id, module, permission
      ) VALUES ('sh1', 'owner', 'grantee', 'period', 'view')`,
    )
    await expectDbError(
      execSql(
        `INSERT INTO shares (
          id, owner_user_id, grantee_user_id, module, permission
        ) VALUES ('sh2', 'owner', 'grantee', 'period', 'edit')`,
      ),
      'shares.owner_user_id, shares.grantee_user_id, shares.module',
    )
  })

  it('categories 每人只能有一个 is_default = 1', async () => {
    await insertUser('u1', 'alice')
    await insertUser('u2', 'bob')
    await execSql(
      `INSERT INTO categories (id, user_id, name, color, is_default)
       VALUES ('c1', 'u1', '其他', 'gray', 1)`,
    )
    await expectDbError(
      execSql(
        `INSERT INTO categories (id, user_id, name, color, is_default)
         VALUES ('c2', 'u1', '另一个', 'gray', 1)`,
      ),
      'categories.user_id',
    )
    await expect(
      execSql(
        `INSERT INTO categories (id, user_id, name, color, is_default)
         VALUES ('c3', 'u2', '其他', 'gray', 1)`,
      ),
    ).resolves.toBeUndefined()
  })

  it('event_overrides 同一 (event_id, occurrence_date) 只有一条', async () => {
    await insertUser('u1', 'alice')
    await execSql(
      `INSERT INTO events (id, user_id, title, kind, date)
       VALUES ('e1', 'u1', '日程', 'event', '2026-12-15')`,
    )
    await execSql(
      `INSERT INTO event_overrides (
        id, event_id, user_id, occurrence_date, action, patch
      ) VALUES ('o1', 'e1', 'u1', '2026-12-15', 'modify', '{}')`,
    )
    await expectDbError(
      execSql(
        `INSERT INTO event_overrides (
          id, event_id, user_id, occurrence_date, action, patch
        ) VALUES ('o2', 'e1', 'u1', '2026-12-15', 'cancel', '{}')`,
      ),
      'event_overrides.event_id, event_overrides.occurrence_date',
    )
  })
})

describe('CHECK 约束', () => {
  it('users.username 数据库只校验小写和字符集，长度由 Zod 校验', async () => {
    await expectDbError(
      insertUser('u1', 'Alice'),
      'users_username_format_check',
    )
    await expectDbError(
      insertUser('u1', 'bad-name'),
      'users_username_format_check',
    )
    await expect(insertUser('u1', 'ab')).resolves.toBeUndefined()
    await expect(
      insertUser('u2', 'a'.repeat(21)),
    ).resolves.toBeUndefined()
    await expect(insertUser('u3', 'ok_name_1')).resolves.toBeUndefined()
  })

  it('users.role 数据库没有 CHECK（由 Zod 校验）', async () => {
    await expect(
      execSql(
        `INSERT INTO users (
          id, username, nickname, password_hash, password_salt,
          password_iterations, role
        ) VALUES ('u1', 'alice', 'A', 'h', 's', 100000, 'guest')`,
      ),
    ).resolves.toBeUndefined()
    await expect(insertUser('u2', 'bob', 'admin')).resolves.toBeUndefined()
  })

  it('users.password_iterations > 0', async () => {
    await expectDbError(
      execSql(
        `INSERT INTO users (
          id, username, nickname, password_hash, password_salt,
          password_iterations
        ) VALUES ('u1', 'alice', 'A', 'h', 's', 0)`,
      ),
      'users_password_iterations_check',
    )
    await insertUser('u1', 'alice')
  })

  it('login_attempts.failed_count >= 1 且 locked_until 可空', async () => {
    await expectDbError(
      execSql(
        `INSERT INTO login_attempts (key, failed_count) VALUES ('k1', 0)`,
      ),
      'login_attempts_failed_count_check',
    )
    await expect(
      execSql(
        `INSERT INTO login_attempts (key, failed_count, locked_until)
         VALUES ('k1', 1, NULL)`,
      ),
    ).resolves.toBeUndefined()
    await expect(
      execSql(
        `INSERT INTO login_attempts (key, failed_count, locked_until)
         VALUES ('k2', 5, '2030-01-01T00:00:00.000Z')`,
      ),
    ).resolves.toBeUndefined()
    await expectDbError(
      execSql(
        `INSERT INTO login_attempts (key, failed_count) VALUES ('k1', 1)`,
      ),
      'UNIQUE constraint failed: login_attempts.key',
    )
  })

  it('push_channels.provider 与 enabled 0/1', async () => {
    await insertUser('u1', 'alice')
    await expectDbError(
      execSql(
        `INSERT INTO push_channels (
          id, user_id, provider, secret_encrypted
        ) VALUES ('pc1', 'u1', 'pushplus', 'enc')`,
      ),
      'push_channels_provider_check',
    )
    await expectDbError(
      execSql(
        `INSERT INTO push_channels (
          id, user_id, provider, secret_encrypted, enabled
        ) VALUES ('pc1', 'u1', 'serverchan', 'enc', 2)`,
      ),
      'push_channels_enabled_boolean_check',
    )
    await expect(
      execSql(
        `INSERT INTO push_channels (
          id, user_id, provider, secret_encrypted
        ) VALUES ('pc1', 'u1', 'serverchan', 'enc')`,
      ),
    ).resolves.toBeUndefined()
  })

  it('push_log.kind 与 status 枚举', async () => {
    await insertUser('u1', 'alice')
    await expectDbError(
      execSql(
        `INSERT INTO push_log (id, user_id, kind, dedupe_key)
         VALUES ('p1', 'u1', 'unknown', 'k1')`,
      ),
      'push_log_kind_check',
    )
    await expectDbError(
      execSql(
        `INSERT INTO push_log (id, user_id, kind, dedupe_key, status)
         VALUES ('p1', 'u1', 'summary', 'k1', 'queued')`,
      ),
      'push_log_status_check',
    )
    await expect(
      execSql(
        `INSERT INTO push_log (id, user_id, kind, dedupe_key, status)
         VALUES ('p1', 'u1', 'security', 'k1', 'sent')`,
      ),
    ).resolves.toBeUndefined()
  })

  it('alerts.kind 不能为空', async () => {
    await insertUser('u1', 'alice')
    await expectDbError(
      execSql(
        `INSERT INTO alerts (id, user_id, kind, message)
         VALUES ('a1', 'u1', '', 'msg')`,
      ),
      'alerts_kind_check',
    )
  })

  it('shares 的 module、permission、布尔字段枚举', async () => {
    await insertUser('owner', 'owner')
    await insertUser('grantee', 'grantee')
    const invalidShares = [
      {
        constraint: 'shares_module_check',
        sql: `INSERT INTO shares (id, owner_user_id, grantee_user_id, module, permission)
              VALUES ('s1', 'owner', 'grantee', 'calendar', 'view')`,
      },
      {
        constraint: 'shares_permission_check',
        sql: `INSERT INTO shares (id, owner_user_id, grantee_user_id, module, permission)
              VALUES ('s1', 'owner', 'grantee', 'period', 'admin')`,
      },
      {
        constraint: 'shares_show_fertility_boolean_check',
        sql: `INSERT INTO shares (
                id, owner_user_id, grantee_user_id, module, permission, show_fertility
              ) VALUES ('s1', 'owner', 'grantee', 'period', 'view', 2)`,
      },
      {
        constraint: 'shares_share_intimacy_boolean_check',
        sql: `INSERT INTO shares (
                id, owner_user_id, grantee_user_id, module, permission, share_intimacy
              ) VALUES ('s1', 'owner', 'grantee', 'period', 'view', -1)`,
      },
      {
        constraint: 'shares_grantee_notify_boolean_check',
        sql: `INSERT INTO shares (
                id, owner_user_id, grantee_user_id, module, permission, grantee_notify
              ) VALUES ('s1', 'owner', 'grantee', 'period', 'view', 2)`,
      },
      {
        constraint: 'shares_owner_not_grantee_check',
        sql: `INSERT INTO shares (id, owner_user_id, grantee_user_id, module, permission)
              VALUES ('s1', 'owner', 'owner', 'period', 'view')`,
      },
    ]
    for (const item of invalidShares) {
      await expectDbError(execSql(item.sql), item.constraint)
    }
  })

  it('新表的布尔列只能 0/1；取值范围不写进 CHECK', async () => {
    await insertUser('u1', 'alice')
    await expectDbError(
      execSql(
        `INSERT INTO categories (id, user_id, name, color, is_default)
         VALUES ('c1', 'u1', '学习', 'blue', 2)`,
      ),
      'categories_is_default_boolean_check',
    )
    await expectDbError(
      execSql(
        `INSERT INTO events (id, user_id, title, kind, date, all_day)
         VALUES ('e1', 'u1', '日程', 'event', '2026-12-15', 2)`,
      ),
      'events_all_day_boolean_check',
    )
    await expect(
      execSql(
        `INSERT INTO categories (id, user_id, name, color)
         VALUES ('c1', 'u1', '学习', '任意颜色')`,
      ),
    ).resolves.toBeUndefined()
    await expect(
      execSql(
        `INSERT INTO events (id, user_id, title, kind, date)
         VALUES ('e1', 'u1', '日程', '任意类型', '2026-12-15')`,
      ),
    ).resolves.toBeUndefined()
  })

  it('新表的默认值和列：一个不多一个不少', async () => {
    await insertUser('u1', 'alice')
    const columnsOf = async (table: string) =>
      (
        await queryAll<{ name: string }>(`PRAGMA table_info(${table})`)
      ).map((row) => row.name)
    expect(await columnsOf('categories')).toEqual([
      'id',
      'user_id',
      'name',
      'color',
      'sort',
      'is_default',
      'parent_id',
      'polarity',
      'deviation_factor',
      'created_at',
      'updated_at',
      'deleted_at',
    ])
    expect(await columnsOf('events')).toEqual([
      'id',
      'user_id',
      'title',
      'note',
      'kind',
      'category_id',
      'date',
      'all_day',
      'start_time',
      'end_time',
      'tz',
      'rule_type',
      'rule_params',
      'remind_minutes',
      'quadrant',
      'completed_at',
      'save_id',
      'visibility',
      'created_at',
      'updated_at',
      'deleted_at',
    ])
    expect(await columnsOf('event_overrides')).toEqual([
      'id',
      'event_id',
      'user_id',
      'occurrence_date',
      'action',
      'patch',
      'completed_at',
    ])

    await execSql(
      `INSERT INTO categories (id, user_id, name, color)
       VALUES ('c1', 'u1', '学习', 'blue')`,
    )
    const category = await queryAll<Record<string, unknown>>(
      `SELECT * FROM categories WHERE id = 'c1'`,
    )
    expect(category[0]).toMatchObject({
      sort: 0,
      is_default: 0,
      parent_id: null,
      polarity: 0,
      deviation_factor: 1,
      deleted_at: null,
    })
    expect(category[0].created_at).toBeTruthy()
    expect(category[0].updated_at).toBeTruthy()

    await execSql(
      `INSERT INTO events (id, user_id, title, kind, date)
       VALUES ('e1', 'u1', '日程', 'event', '2026-12-15')`,
    )
    const event = await queryAll<Record<string, unknown>>(
      `SELECT * FROM events WHERE id = 'e1'`,
    )
    expect(event[0]).toMatchObject({
      note: '',
      category_id: null,
      all_day: 0,
      start_time: null,
      end_time: null,
      tz: 'Asia/Shanghai',
      rule_type: 'none',
      rule_params: null,
      remind_minutes: null,
      quadrant: null,
      completed_at: null,
      save_id: '',
      visibility: 'private',
      deleted_at: null,
    })
  })
})

describe('外键约束', () => {
  it('外键指向不存在的用户时插入失败', async () => {
    await insertUser('u1', 'alice')
    await insertUser('u2', 'bob')
    const badInserts = [
      `INSERT INTO sessions (id, user_id, token_hash, expires_at)
       VALUES ('x', 'missing', 't', '2030-01-01T00:00:00.000Z')`,
      `INSERT INTO recovery_codes (id, user_id, code_hash)
       VALUES ('x', 'missing', 'c')`,
      `INSERT INTO user_prefs (user_id) VALUES ('missing')`,
      `INSERT INTO push_channels (id, user_id, provider, secret_encrypted)
       VALUES ('x', 'missing', 'serverchan', 'enc')`,
      `INSERT INTO push_log (id, user_id, kind, dedupe_key)
       VALUES ('x', 'missing', 'summary', 'k')`,
      `INSERT INTO alerts (id, user_id, kind, message)
       VALUES ('x', 'missing', 'push_failed', 'm')`,
      `INSERT INTO invites (id, code_hash, created_by, expires_at)
       VALUES ('x', 'c1', 'missing', '2030-01-01T00:00:00.000Z')`,
      `INSERT INTO invites (id, code_hash, used_by, expires_at)
       VALUES ('x', 'c2', 'missing', '2030-01-01T00:00:00.000Z')`,
      `INSERT INTO shares (id, owner_user_id, grantee_user_id, module, permission)
       VALUES ('x', 'missing', 'u2', 'period', 'view')`,
      `INSERT INTO shares (id, owner_user_id, grantee_user_id, module, permission)
       VALUES ('x', 'u1', 'missing', 'period', 'view')`,
      `INSERT INTO categories (id, user_id, name, color)
       VALUES ('x', 'missing', '学习', 'blue')`,
      `INSERT INTO events (id, user_id, title, kind, date)
       VALUES ('x', 'missing', '日程', 'event', '2026-12-15')`,
      `INSERT INTO events (id, user_id, title, kind, category_id, date)
       VALUES ('x', 'u1', '日程', 'event', 'missing', '2026-12-15')`,
    ]
    for (const sqlText of badInserts) {
      await expectDbError(execSql(sqlText), 'FOREIGN KEY constraint failed')
    }
    await execSql(
      `INSERT INTO events (id, user_id, title, kind, date)
       VALUES ('e1', 'u1', '日程', 'event', '2026-12-15')`,
    )
    await expectDbError(
      execSql(
        `INSERT INTO event_overrides (
          id, event_id, user_id, occurrence_date, action, patch
        ) VALUES ('o1', 'missing', 'u1', '2026-12-15', 'modify', '{}')`,
      ),
      'FOREIGN KEY constraint failed',
    )
    await expectDbError(
      execSql(
        `INSERT INTO event_overrides (
          id, event_id, user_id, occurrence_date, action, patch
        ) VALUES ('o1', 'e1', 'missing', '2026-12-15', 'modify', '{}')`,
      ),
      'FOREIGN KEY constraint failed',
    )
  })
})

describe('新表的外键连带结果', () => {
  it('删除分类把日程的分类置空；删除日程删掉单次改动', async () => {
    await insertUser('u1', 'alice')
    await execSql(
      `INSERT INTO categories (id, user_id, name, color)
       VALUES ('c1', 'u1', '学习', 'blue')`,
    )
    await execSql(
      `INSERT INTO events (id, user_id, title, kind, category_id, date)
       VALUES ('e1', 'u1', '日程', 'event', 'c1', '2026-12-15')`,
    )
    await execSql(
      `INSERT INTO event_overrides (
        id, event_id, user_id, occurrence_date, action, patch
      ) VALUES ('o1', 'e1', 'u1', '2026-12-15', 'modify', '{}')`,
    )
    await execSql(`DELETE FROM categories WHERE id = 'c1'`)
    const events = await queryAll<{ category_id: string | null }>(
      `SELECT category_id FROM events WHERE id = 'e1'`,
    )
    expect(events[0].category_id).toBeNull()
    await execSql(`DELETE FROM events WHERE id = 'e1'`)
    expect(
      await queryAll(`SELECT id FROM event_overrides WHERE id = 'o1'`),
    ).toHaveLength(0)
  })
})

describe('删除用户后的连带结果', () => {
  it('属于用户的数据级联删除，invites.created_by 置空', async () => {
    await seedUserGraph('owner', 'owner')
    await seedUserGraph('grantee', 'grantee')
    await execSql(
      `INSERT INTO invites (id, code_hash, created_by, used_by, expires_at)
       VALUES ('i1', 'hash1', 'owner', 'grantee', '2030-01-01T00:00:00.000Z')`,
    )
    await execSql(
      `INSERT INTO shares (id, owner_user_id, grantee_user_id, module, permission)
       VALUES ('sh1', 'owner', 'grantee', 'period', 'view')`,
    )
    await execSql(`DELETE FROM users WHERE id = 'owner'`)

    const tables = [
      'sessions',
      'recovery_codes',
      'user_prefs',
      'push_channels',
      'push_log',
      'alerts',
      'categories',
      'events',
      'event_overrides',
      'habits',
      'habit_checkins',
      'makeup_cards',
    ]
    for (const table of tables) {
      const rows = await queryAll<{ count: number }>(
        `SELECT count(*) AS count FROM ${table} WHERE user_id = 'owner'`,
      )
      expect(rows[0].count).toBe(0)
      const granteeRows = await queryAll<{ count: number }>(
        `SELECT count(*) AS count FROM ${table} WHERE user_id = 'grantee'`,
      )
      expect(granteeRows[0].count).toBe(1)
    }
    expect(
      await queryAll(`SELECT id FROM shares WHERE id = 'sh1'`),
    ).toHaveLength(0)
    const invite = await queryAll<{ created_by: string | null; used_by: string | null }>(
      `SELECT created_by, used_by FROM invites WHERE id = 'i1'`,
    )
    expect(invite[0]).toEqual({ created_by: null, used_by: 'grantee' })
  })

  it('删除被共享者时 invites.used_by 置空且共享记录删除', async () => {
    await seedUserGraph('owner', 'owner')
    await seedUserGraph('grantee', 'grantee')
    await execSql(
      `INSERT INTO invites (id, code_hash, created_by, used_by, expires_at)
       VALUES ('i1', 'hash1', 'owner', 'grantee', '2030-01-01T00:00:00.000Z')`,
    )
    await execSql(
      `INSERT INTO shares (id, owner_user_id, grantee_user_id, module, permission)
       VALUES ('sh1', 'owner', 'grantee', 'period', 'view')`,
    )
    await execSql(`DELETE FROM users WHERE id = 'grantee'`)

    expect(await queryAll(`SELECT id FROM shares`)).toHaveLength(0)
    const invite = await queryAll<{ created_by: string | null; used_by: string | null }>(
      `SELECT created_by, used_by FROM invites WHERE id = 'i1'`,
    )
    expect(invite[0]).toEqual({ created_by: 'owner', used_by: null })
    expect(
      await queryAll(`SELECT user_id FROM user_prefs WHERE user_id = 'grantee'`),
    ).toHaveLength(0)
  })
})

describe('shares 撤销后可以重新共享', () => {
  it('撤销（设置 revoked_at）后允许插入新的未撤销记录', async () => {
    await insertUser('owner', 'owner')
    await insertUser('grantee', 'grantee')
    await execSql(
      `INSERT INTO shares (id, owner_user_id, grantee_user_id, module, permission)
       VALUES ('sh1', 'owner', 'grantee', 'period', 'view')`,
    )
    await execSql(
      `UPDATE shares SET revoked_at = '2026-12-15T00:00:00.000Z' WHERE id = 'sh1'`,
    )
    await expect(
      execSql(
        `INSERT INTO shares (id, owner_user_id, grantee_user_id, module, permission)
         VALUES ('sh2', 'owner', 'grantee', 'period', 'edit')`,
      ),
    ).resolves.toBeUndefined()
    const active = await queryAll(
      `SELECT id FROM shares
       WHERE owner_user_id = 'owner' AND grantee_user_id = 'grantee'
         AND module = 'period' AND revoked_at IS NULL`,
    )
    expect(active).toHaveLength(1)
    // 未撤销时再插一条仍失败
    await expectDbError(
      execSql(
        `INSERT INTO shares (id, owner_user_id, grantee_user_id, module, permission)
         VALUES ('sh3', 'owner', 'grantee', 'period', 'view')`,
      ),
      'shares.owner_user_id, shares.grantee_user_id, shares.module',
    )
  })
})
