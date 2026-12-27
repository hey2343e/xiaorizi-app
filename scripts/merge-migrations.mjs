// 把 migrations/ 里的迁移合并成一份可粘贴到空数据库的 SQL。
// 纯函数，不依赖文件系统；pack 脚本与测试共用。

export const CREATE_D1_MIGRATIONS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS "d1_migrations"(
		id         INTEGER PRIMARY KEY AUTOINCREMENT,
		name       TEXT UNIQUE,
		applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);`

/** 去掉 Drizzle 生成的 statement-breakpoint 标记（SQLite 不认识它）。 */
export function stripStatementBreakpoints(content) {
  return content.replace(/--> statement-breakpoint/g, '')
}

/**
 * @param migrations Array<{ name: string; content: string }> 迁移文件名与原始内容。
 * @returns 合并后的 SQL：迁移语句（去标记）→ d1_migrations 表 → 逐条写入文件名。
 */
export function buildSchemaSql(migrations) {
  const parts = []
  for (const migration of migrations) {
    parts.push(stripStatementBreakpoints(migration.content).trim())
  }
  parts.push(CREATE_D1_MIGRATIONS_TABLE_SQL)
  for (const migration of migrations) {
    const name = migration.name.replace(/'/g, "''")
    parts.push(`INSERT INTO "d1_migrations" (name)\nvalues ('${name}');`)
  }
  return parts.filter((part) => part.length > 0).join('\n\n') + '\n'
}

/**
 * 生成升级线上已有数据库用的 SQL：只含 baseMigrationName 之后的迁移
 * （去掉 statement-breakpoint），以及往 d1_migrations 写迁移名的语句。
 * 纯函数，不依赖文件系统。
 *
 * @param migrations Array<{ name: string; content: string }>
 * @param baseMigrationName 空库建表用的第一份迁移文件名
 */
export function buildUpgradeSql(
  migrations,
  baseMigrationName = '0000_init.sql',
) {
  const baseIndex = migrations.findIndex(
    (migration) => migration.name === baseMigrationName,
  )
  const later =
    baseIndex === -1
      ? migrations.filter((migration) => migration.name !== baseMigrationName)
      : migrations.slice(baseIndex + 1)
  const parts = []
  for (const migration of later) {
    const content = stripStatementBreakpoints(migration.content).trim()
    if (content.length > 0) parts.push(content)
  }
  for (const migration of later) {
    const name = migration.name.replace(/'/g, "''")
    parts.push(`INSERT INTO "d1_migrations" (name)\nvalues ('${name}');`)
  }
  return parts.filter((part) => part.length > 0).join('\n\n') + '\n'
}
