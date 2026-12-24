/* global console, process */
// 检查 worker/platform/schema.ts 与 migrations/ 最新快照是否漂移；不联网、不写文件。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  generateSQLiteDrizzleJson,
  generateSQLiteMigration,
} from 'drizzle-kit/api'
import * as schema from './schema.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const metaDir = join(root, 'migrations/meta')
const journal = JSON.parse(
  readFileSync(join(metaDir, '_journal.json'), 'utf8'),
)
const latest = journal.entries.at(-1)
if (!latest) {
  console.error('migrations/meta/_journal.json 没有迁移记录')
  process.exitCode = 1
} else {
  const snapshotFile = `${String(latest.idx).padStart(4, '0')}_snapshot.json`
  const snapshot = JSON.parse(readFileSync(join(metaDir, snapshotFile), 'utf8'))
  const current = await generateSQLiteDrizzleJson(schema)
  const statements = await generateSQLiteMigration(snapshot, current)
  if (statements.length > 0) {
    console.error('Drizzle 定义与 migrations/ 不一致，重新生成会产生新迁移：')
    for (const statement of statements) {
      console.error(statement)
    }
    process.exitCode = 1
  } else {
    console.log('Schema 漂移检查通过：Drizzle 定义与 migrations/ 一致。')
  }
}
