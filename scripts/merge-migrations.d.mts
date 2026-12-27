export const CREATE_D1_MIGRATIONS_TABLE_SQL: string
export function stripStatementBreakpoints(content: string): string
export function buildSchemaSql(
  migrations: Array<{ name: string; content: string }>,
): string
export function buildUpgradeSql(
  migrations: Array<{ name: string; content: string }>,
  baseMigrationName?: string,
): string
