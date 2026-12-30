import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

// 删除用户时：属于该用户的数据（sessions、recovery_codes、user_prefs、
// push_channels、push_log、alerts、shares）全部级联删除；invites.created_by /
// used_by 这类引用置空。

const timestampDefault = () =>
  sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    username: text('username').notNull(),
    nickname: text('nickname').notNull().default(''),
    passwordHash: text('password_hash').notNull(),
    passwordSalt: text('password_salt').notNull(),
    passwordIterations: integer('password_iterations').notNull(),
    role: text('role').notNull().default('user'),
    createdAt: text('created_at').notNull().default(timestampDefault()),
    updatedAt: text('updated_at').notNull().default(timestampDefault()),
  },
  (table) => [
    uniqueIndex('users_username_unique').on(table.username),
    check(
      'users_username_format_check',
      sql`${table.username} = lower(${table.username})
        and ${table.username} not glob '*[^a-z0-9_]*'`,
    ),
    check(
      'users_password_iterations_check',
      sql`${table.passwordIterations} > 0`,
    ),
  ],
)

export const loginAttempts = sqliteTable(
  'login_attempts',
  {
    key: text('key').primaryKey(),
    failedCount: integer('failed_count').notNull(),
    lockedUntil: text('locked_until'),
    updatedAt: text('updated_at').notNull().default(timestampDefault()),
  },
  (table) => [
    index('login_attempts_updated_at_idx').on(table.updatedAt),
    check(
      'login_attempts_failed_count_check',
      sql`${table.failedCount} >= 1`,
    ),
  ],
)

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull().default(timestampDefault()),
    lastSeenAt: text('last_seen_at').notNull().default(timestampDefault()),
    userAgent: text('user_agent'),
  },
  (table) => [
    uniqueIndex('sessions_token_hash_unique').on(table.tokenHash),
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ],
)

export const recoveryCodes = sqliteTable(
  'recovery_codes',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: text('used_at'),
  },
  (table) => [index('recovery_codes_user_id_idx').on(table.userId)],
)

export const userPrefs = sqliteTable('user_prefs', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  theme: text('theme'),
  nav: text('nav'),
  notify: text('notify'),
  periodItems: text('period_items'),
  calendar: text('calendar'),
  effects: text('effects'),
  updatedAt: text('updated_at').notNull().default(timestampDefault()),
})

export const pushChannels = sqliteTable(
  'push_channels',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    secretEncrypted: text('secret_encrypted').notNull(),
    enabled: integer('enabled', { mode: 'boolean' })
      .notNull()
      .default(sql`1`),
    lastSuccessAt: text('last_success_at'),
    lastError: text('last_error'),
    sessionEncrypted: text('session_encrypted'),
    updatesCursor: text('updates_cursor'),
    lastSpokeAt: text('last_spoke_at'),
    state: text('state').default('ok'),
    createdAt: text('created_at').notNull().default(timestampDefault()),
  },
  (table) => [
    index('push_channels_user_id_idx').on(table.userId),
    uniqueIndex('push_channels_user_provider_unique').on(
      table.userId,
      table.provider,
    ),
    check(
      'push_channels_provider_check',
      sql`${table.provider} in ('serverchan', 'clawbot')`,
    ),
    check(
      'push_channels_enabled_boolean_check',
      sql`${table.enabled} in (0, 1)`,
    ),
    check(
      'push_channels_state_check',
      sql`${table.state} in ('ok', 'paused', 'broken')`,
    ),
  ],
)

export const pushLog = sqliteTable(
  'push_log',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    status: text('status').notNull().default('pending'),
    items: text('items').notNull().default('[]'),
    error: text('error'),
    createdAt: text('created_at').notNull().default(timestampDefault()),
  },
  (table) => [
    uniqueIndex('push_log_user_dedupe_unique').on(
      table.userId,
      table.dedupeKey,
    ),
    index('push_log_status_created_idx').on(table.status, table.createdAt),
    check(
      'push_log_kind_check',
      sql`${table.kind} in (
        'summary', 'deadline', 'event', 'course', 'habit', 'period',
        'backup', 'holiday', 'alert', 'security', 'test'
      )`,
    ),
    check(
      'push_log_status_check',
      sql`${table.status} in ('pending', 'sent', 'failed', 'skipped')`,
    ),
  ],
)

export const alerts = sqliteTable(
  'alerts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    message: text('message').notNull(),
    createdAt: text('created_at').notNull().default(timestampDefault()),
    dismissedAt: text('dismissed_at'),
  },
  (table) => [
    index('alerts_user_dismissed_idx').on(table.userId, table.dismissedAt),
    check('alerts_kind_check', sql`length(${table.kind}) > 0`),
  ],
)

export const invites = sqliteTable(
  'invites',
  {
    id: text('id').primaryKey(),
    codeHash: text('code_hash').notNull(),
    createdBy: text('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    expiresAt: text('expires_at').notNull(),
    usedBy: text('used_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    usedAt: text('used_at'),
  },
  (table) => [uniqueIndex('invites_code_hash_unique').on(table.codeHash)],
)

export const shares = sqliteTable(
  'shares',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    granteeUserId: text('grantee_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    module: text('module').notNull(),
    permission: text('permission').notNull(),
    showFertility: integer('show_fertility', { mode: 'boolean' })
      .notNull()
      .default(sql`1`),
    shareIntimacy: integer('share_intimacy', { mode: 'boolean' })
      .notNull()
      .default(sql`0`),
    granteeNotify: integer('grantee_notify', { mode: 'boolean' })
      .notNull()
      .default(sql`0`),
    createdAt: text('created_at').notNull().default(timestampDefault()),
    revokedAt: text('revoked_at'),
  },
  (table) => [
    uniqueIndex('shares_active_unique')
      .on(table.ownerUserId, table.granteeUserId, table.module)
      .where(sql`revoked_at is null`),
    index('shares_owner_user_id_idx').on(table.ownerUserId),
    index('shares_grantee_user_id_idx').on(table.granteeUserId),
    check('shares_module_check', sql`${table.module} in ('period')`),
    check(
      'shares_permission_check',
      sql`${table.permission} in ('view', 'edit')`,
    ),
    check(
      'shares_show_fertility_boolean_check',
      sql`${table.showFertility} in (0, 1)`,
    ),
    check(
      'shares_share_intimacy_boolean_check',
      sql`${table.shareIntimacy} in (0, 1)`,
    ),
    check(
      'shares_grantee_notify_boolean_check',
      sql`${table.granteeNotify} in (0, 1)`,
    ),
    check(
      'shares_owner_not_grantee_check',
      sql`${table.ownerUserId} <> ${table.granteeUserId}`,
    ),
  ],
)

export const categories = sqliteTable(
  'categories',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull(),
    sort: integer('sort').notNull().default(0),
    isDefault: integer('is_default', { mode: 'boolean' })
      .notNull()
      .default(sql`0`),
    parentId: text('parent_id'),
    polarity: integer('polarity').notNull().default(0),
    deviationFactor: real('deviation_factor').notNull().default(1),
    createdAt: text('created_at').notNull().default(timestampDefault()),
    updatedAt: text('updated_at').notNull().default(timestampDefault()),
    deletedAt: text('deleted_at'),
  },
  (table) => [
    index('categories_user_id_idx').on(table.userId),
    uniqueIndex('categories_user_default_unique')
      .on(table.userId)
      .where(sql`is_default = 1`),
    check(
      'categories_is_default_boolean_check',
      sql`${table.isDefault} in (0, 1)`,
    ),
  ],
)

export const events = sqliteTable(
  'events',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    note: text('note').notNull().default(''),
    kind: text('kind').notNull(),
    categoryId: text('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    date: text('date').notNull(),
    allDay: integer('all_day', { mode: 'boolean' })
      .notNull()
      .default(sql`0`),
    startTime: text('start_time'),
    endTime: text('end_time'),
    tz: text('tz').notNull().default('Asia/Shanghai'),
    ruleType: text('rule_type').notNull().default('none'),
    ruleParams: text('rule_params'),
    remindMinutes: integer('remind_minutes'),
    quadrant: integer('quadrant'),
    completedAt: text('completed_at'),
    saveId: text('save_id').notNull().default(''),
    visibility: text('visibility').notNull().default('private'),
    createdAt: text('created_at').notNull().default(timestampDefault()),
    updatedAt: text('updated_at').notNull().default(timestampDefault()),
    deletedAt: text('deleted_at'),
  },
  (table) => [
    index('events_user_date_idx').on(table.userId, table.date),
    index('events_category_id_idx').on(table.categoryId),
    check(
      'events_all_day_boolean_check',
      sql`${table.allDay} in (0, 1)`,
    ),
  ],
)

export const eventOverrides = sqliteTable(
  'event_overrides',
  {
    id: text('id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    occurrenceDate: text('occurrence_date').notNull(),
    action: text('action').notNull(),
    patch: text('patch').notNull().default('{}'),
    completedAt: text('completed_at'),
  },
  (table) => [
    uniqueIndex('event_overrides_event_occurrence_unique').on(
      table.eventId,
      table.occurrenceDate,
    ),
    index('event_overrides_user_id_idx').on(table.userId),
  ],
)

export const habits = sqliteTable(
  'habits',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    sort: integer('sort').notNull().default(0),
    status: text('status').notNull().default('active'),
    createdAt: text('created_at').notNull().default(timestampDefault()),
    updatedAt: text('updated_at').notNull().default(timestampDefault()),
    deletedAt: text('deleted_at'),
  },
  (table) => [index('habits_user_id_idx').on(table.userId)],
)

export const habitCheckins = sqliteTable(
  'habit_checkins',
  {
    id: text('id').primaryKey(),
    habitId: text('habit_id')
      .notNull()
      .references(() => habits.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    createdAt: text('created_at').notNull().default(timestampDefault()),
  },
  (table) => [
    uniqueIndex('habit_checkins_habit_id_date_unique').on(
      table.habitId,
      table.date,
    ),
    index('habit_checkins_user_id_idx').on(table.userId),
  ],
)

export const makeupCards = sqliteTable(
  'makeup_cards',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    earnedDate: text('earned_date').notNull(),
    earnedHabitId: text('earned_habit_id').references(() => habits.id, {
      onDelete: 'set null',
    }),
    usedHabitId: text('used_habit_id').references(() => habits.id, {
      onDelete: 'set null',
    }),
    usedDate: text('used_date'),
    createdAt: text('created_at').notNull().default(timestampDefault()),
  },
  (table) => [
    index('makeup_cards_user_id_idx').on(table.userId),
    uniqueIndex('makeup_cards_task_once_unique')
      .on(table.userId, table.earnedDate)
      .where(sql`source = 'task'`),
    uniqueIndex('makeup_cards_streak_once_unique')
      .on(table.earnedHabitId, table.earnedDate)
      .where(sql`source = 'streak'`),
    uniqueIndex('makeup_cards_used_once_unique')
      .on(table.usedHabitId, table.usedDate)
      .where(sql`used_date is not null`),
  ],
)

export const periodCycles = sqliteTable(
  'period_cycles',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    startDate: text('start_date').notNull(),
    endDate: text('end_date'),
    updatedBy: text('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: text('created_at').notNull().default(timestampDefault()),
    updatedAt: text('updated_at').notNull().default(timestampDefault()),
    deletedAt: text('deleted_at'),
  },
  (table) => [
    index('period_cycles_owner_user_start_date_idx').on(
      table.ownerUserId,
      table.startDate,
    ),
  ],
)

export const dailyLogs = sqliteTable(
  'daily_logs',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    flow: text('flow'),
    mood: text('mood'),
    symptoms: text('symptoms').notNull().default('[]'),
    discharge: text('discharge'),
    intimacy: text('intimacy'),
    protection: text('protection').notNull().default('[]'),
    note: text('note'),
    updatedBy: text('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: text('created_at').notNull().default(timestampDefault()),
    updatedAt: text('updated_at').notNull().default(timestampDefault()),
  },
  (table) => [
    uniqueIndex('daily_logs_owner_user_date_unique').on(
      table.ownerUserId,
      table.date,
    ),
  ],
)

export const customSymptoms = sqliteTable(
  'custom_symptoms',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    createdAt: text('created_at').notNull().default(timestampDefault()),
    deletedAt: text('deleted_at'),
  },
  (table) => [
    index('custom_symptoms_user_id_idx').on(table.userId),
    uniqueIndex('custom_symptoms_user_name_unique')
      .on(table.userId, table.name)
      .where(sql`deleted_at is null`),
  ],
)
