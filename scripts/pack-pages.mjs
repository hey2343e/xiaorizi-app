/* global console, process */
// 生成 dist-pages/：Cloudflare Pages 的 site/（前端 + _worker.js + _routes.json
// + _headers）和一份可粘贴到空数据库的 建表.sql。
import { execSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSchemaSql, buildUpgradeSql } from './merge-migrations.mjs'
import {
  findLeakedSecretFiles,
  parseDevVarsValues,
} from './pack-secrets.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const distPages = join(root, 'dist-pages')
const site = join(distPages, 'site')

function fail(message) {
  console.error(`pack:pages 失败：${message}`)
  process.exit(1)
}

function run(command, cwd) {
  execSync(command, { cwd, stdio: 'inherit' })
}

function copyFile(from, to) {
  writeFileSync(to, readFileSync(from))
}

function readMigrations(dir) {
  const names = readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
  return names.map((name) => ({
    name,
    content: readFileSync(join(dir, name), 'utf8'),
  }))
}

function walkFiles(dir) {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...walkFiles(full))
    } else {
      files.push(full)
    }
  }
  return files
}

function assertNoSecrets() {
  const files = walkFiles(site)
  const secretFiles = files.filter((file) => {
    const name = file.slice(site.length + 1)
    return /(?:^|\/)(?:\.dev\.vars|\.env)/.test(name)
  })
  if (secretFiles.length > 0) {
    fail(`site/ 里出现了密钥文件：${secretFiles.join(', ')}`)
  }

  const devVars = join(root, '.dev.vars')
  if (existsSync(devVars)) {
    const values = parseDevVarsValues(readFileSync(devVars, 'utf8'))
    const textFiles = files.filter((file) => {
      try {
        return !statSync(file).isDirectory()
      } catch {
        return false
      }
    })
    const leaked = findLeakedSecretFiles(
      values,
      textFiles.map((file) => ({
        path: file,
        content: readFileSync(file, 'utf8'),
      })),
    )
    if (leaked.length > 0) {
      fail(`site/ 里出现了密钥值：${leaked.join(', ')}`)
    }
  }
}

function assertNoMap() {
  const maps = walkFiles(site).filter((file) => file.endsWith('.map'))
  if (maps.length > 0) {
    fail(`site/ 里出现了 source map：${maps.join(', ')}`)
  }
}

// 1. 正式构建前端 + worker。
run('npm run build', root)

// 2. site/ = 前端文件 + _worker.js。
rmSync(site, { recursive: true, force: true })
mkdirSync(site, { recursive: true })
cpSync(join(root, 'dist/client'), site, { recursive: true })
copyFile(join(root, 'dist/worker/index.js'), join(site, '_worker.js'))

// 3. _routes.json：只让 /api/* 先走 worker。
writeFileSync(
  join(site, '_routes.json'),
  JSON.stringify({ version: 1, include: ['/api/*'], exclude: [] }, null, 2) + '\n',
)

// 4. _headers。
writeFileSync(
  join(site, '_headers'),
  [
    '/*',
    '  X-Robots-Tag: noindex, nofollow',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    '  Referrer-Policy: same-origin',
    '',
  ].join('\n'),
)

// 5. 建表.sql。
const migrations = readMigrations(join(root, 'migrations'))
writeFileSync(join(distPages, '建表.sql'), buildSchemaSql(migrations))
writeFileSync(join(distPages, '升级.sql'), buildUpgradeSql(migrations))

// 6. 最后检查。
assertNoSecrets()
assertNoMap()

console.log(`pack:pages 完成：${distPages}`)
