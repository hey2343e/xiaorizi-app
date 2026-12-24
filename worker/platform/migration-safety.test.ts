import { describe, expect, it } from 'vitest'
import {
  SQLiteTable,
  getTableConfig,
} from 'drizzle-orm/sqlite-core'
import * as schema from './schema.ts'
import { testMigrations } from './test-utils.ts'

interface MigrationSql {
  name: string
  queries: string[]
}

/** 从 Drizzle 表定义的外键反推「有子表的表」，不写死表名。 */
function tablesWithChildren(): Set<string> {
  const parents = new Set<string>()
  for (const value of Object.values(schema)) {
    if (!(value instanceof SQLiteTable)) continue
    for (const foreignKey of getTableConfig(value).foreignKeys) {
      const reference = foreignKey.reference()
      parents.add(getTableConfig(reference.foreignTable).name)
    }
  }
  return parents
}

function allTableNames(): string[] {
  const names: string[] = []
  for (const value of Object.values(schema)) {
    if (value instanceof SQLiteTable) {
      names.push(getTableConfig(value).name)
    }
  }
  return names
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function dropTablePattern(table: string): RegExp {
  const escaped = escapeRegExp(table)
  const quoted = [
    `"${escaped}"`,
    `'${escaped}'`,
    '`' + escaped + '`',
    `\\[${escaped}\\]`,
    escaped,
  ].join('|')
  return new RegExp(
    '\\bDROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?' +
      '(?:[\\w"\'`\\[\\]]+\\s*\\.\\s*)?' +
      `(?:${quoted})(?![\\w$])`,
    'i',
  )
}

function findDangerousDrops(
  migrations: readonly MigrationSql[],
  protectedTables: ReadonlySet<string>,
): Array<{ migration: string; table: string; query: string }> {
  const hits: Array<{ migration: string; table: string; query: string }> = []
  for (const migration of migrations) {
    for (const query of migration.queries) {
      for (const table of protectedTables) {
        if (dropTablePattern(table).test(query)) {
          hits.push({ migration: migration.name, table, query })
        }
      }
    }
  }
  return hits
}

function assertNoDangerousDrops(
  migrations: readonly MigrationSql[],
  protectedTables: ReadonlySet<string>,
): void {
  const hits = findDangerousDrops(migrations, protectedTables)
  if (hits.length === 0) return
  const detail = hits
    .map((hit) => `${hit.migration} 删除了有子表的表 ${hit.table}：${hit.query}`)
    .join('\n')
  throw new Error(
    `迁移里有删除有子表的表：\n${detail}\n会级联删除该用户的全部数据，见 docs/04 第 1 节。`,
  )
}

describe('迁移不得误删有子表的表', () => {
  const protectedTables = tablesWithChildren()

  it('从 schema 的外键自动算出有子表的表（当前包括 users）', () => {
    expect(protectedTables.has('users')).toBe(true)
    for (const table of protectedTables) {
      expect(allTableNames()).toContain(table)
    }
  })

  it('当前所有迁移 SQL 都没有 DROP 有子表的表', () => {
    expect(testMigrations.length).toBeGreaterThanOrEqual(1)
    expect(() =>
      assertNoDangerousDrops(testMigrations, protectedTables),
    ).not.toThrow()
  })

  it('大小写、引号和 IF EXISTS 写法都能拦住，并提示 docs/04 第 1 节', () => {
    const expected =
      /会级联删除该用户的全部数据，见 docs\/04 第 1 节/
    for (const table of protectedTables) {
      const variants = [
        `DROP TABLE ${table};`,
        `drop table ${table};`,
        `DrOp TaBlE "${table}";`,
        `DROP TABLE '${table}';`,
        `DROP TABLE \`${table}\`;`,
        `DROP TABLE [${table}];`,
        `DROP TABLE IF EXISTS main."${table}";`,
      ]
      for (const query of variants) {
        expect(() =>
          assertNoDangerousDrops(
            [{ name: 'fake.sql', queries: [query] }],
            protectedTables,
          ),
          query,
        ).toThrow(expected)
      }
      expect(() =>
        assertNoDangerousDrops(
          [{ name: 'fake.sql', queries: [`DROP TABLE ${table}_archive;`] }],
          protectedTables,
        ),
      ).not.toThrow()
    }
  })

  it('没有子表的表不受限制', () => {
    const childless = allTableNames().filter(
      (table) => !protectedTables.has(table),
    )
    expect(childless.length).toBeGreaterThan(0)
    for (const table of childless) {
      expect(() =>
        assertNoDangerousDrops(
          [{ name: 'fake.sql', queries: [`DROP TABLE "${table}";`] }],
          protectedTables,
        ),
      ).not.toThrow()
    }
  })
})
