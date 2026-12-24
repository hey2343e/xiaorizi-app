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
