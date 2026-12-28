/* global console, process, Request */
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
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSchemaSql, buildUpgradeSql } from './merge-migrations.mjs'
import { buildCsp } from './csp.mjs'
import {
  findLeakedSecretFiles,
  parseDevVarsValues,
} from './pack-secrets.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const distPages = join(root, 'dist-pages')
const site = join(distPages, 'site')
const cronBundle = join(distPages, '定时.js')
const cronOutdir = join(root, '.wrangler', 'cron-pack')

function fail(message) {
  console.error(`pack:pages 失败：${message}`)
  process.exit(1)
}

function run(command, cwd, extraEnv = {}) {
  const bin = join(root, 'node_modules', '.bin')
  execSync(command, {
    cwd,
    stdio: 'inherit',
    env: {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
      ...extraEnv,
    },
  })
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
  const siteFiles = walkFiles(site)
  const secretFiles = siteFiles.filter((file) => {
    const name = file.slice(site.length + 1)
    return /(?:^|\/)(?:\.dev\.vars|\.env)/.test(name)
  })
  if (secretFiles.length > 0) {
    fail(`site/ 里出现了密钥文件：${secretFiles.join(', ')}`)
  }

  const devVars = join(root, '.dev.vars')
  if (existsSync(devVars)) {
    const values = parseDevVarsValues(readFileSync(devVars, 'utf8'))
    const files = [...siteFiles]
    if (existsSync(cronBundle)) files.push(cronBundle)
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
      fail(`打包产物里出现了密钥值：${leaked.join(', ')}`)
    }
  }
}

function assertPwaOutput() {
  const swPath = join(site, 'sw.js')
  const manifestPath = join(site, 'manifest.webmanifest')
  if (!existsSync(swPath)) fail('site/ 里缺少 sw.js')
  if (!existsSync(manifestPath)) fail('site/ 里缺少 manifest.webmanifest')
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch {
    fail('manifest.webmanifest 不是有效的 JSON')
  }
  for (const icon of manifest.icons ?? []) {
    if (typeof icon.src !== 'string' || !icon.src.startsWith('/')) {
      fail('manifest 里的图标地址必须以 / 开头')
    }
    const iconFile = join(site, icon.src.slice(1))
    if (!existsSync(iconFile)) fail(`manifest 里的图标文件不存在：${icon.src}`)
  }
  const sw = readFileSync(swPath, 'utf8')
  for (const name of ['_worker.js', '_headers', '_routes.json']) {
    if (sw.includes(name)) fail(`sw.js 的预存清单里不应出现 ${name}`)
  }
}

function assertNoMap() {
  const maps = walkFiles(site).filter((file) => file.endsWith('.map'))
  if (maps.length > 0) {
    fail(`site/ 里出现了 source map：${maps.join(', ')}`)
  }
  if (existsSync(cronBundle)) {
    const code = readFileSync(cronBundle, 'utf8')
    if (/(?:\/\/[#@]|\/\*[#@])\s*sourceMappingURL=/.test(code)) {
      fail('定时.js 里出现了 source map 引用')
    }
  }
}

async function buildCronBundle() {
  rmSync(cronOutdir, { recursive: true, force: true })
  mkdirSync(cronOutdir, { recursive: true })
  run(
    `wrangler deploy --dry-run --outdir "${cronOutdir}" --config wrangler.cron.jsonc --upload-source-maps=false --minify`,
    root,
    {
      TEMP: join(root, '.wrangler', 'tmp'),
      TMP: join(root, '.wrangler', 'tmp'),
      WRANGLER_SEND_METRICS: 'false',
    },
  )
  const outputs = readdirSync(cronOutdir).filter((name) => name.endsWith('.js'))
  if (outputs.length !== 1) {
    fail(`定时 Worker 打包后应当只有 1 个 js 文件，实际是：${outputs.join(', ')}`)
  }
  const built = join(cronOutdir, outputs[0])
  const mapFiles = walkFiles(cronOutdir).filter((file) => file.endsWith('.map'))
  if (mapFiles.length > 0) {
    fail(`定时 Worker 打包产物里出现了 source map：${mapFiles.join(', ')}`)
  }
  const code = readFileSync(built, 'utf8')
  // 1a-10 起定时任务会展开重复日程（需要 rrule）；
  // 农历重复现在按不重复算，定时包里不应包含 lunar-javascript。
  if (code.includes('lunar-javascript')) {
    fail('定时.js 里不应包含 lunar-javascript')
  }
  writeFileSync(cronBundle, code)

  // 真的载入一次，确认能贴进网页代码框使用。
  const loaded = await import(`${pathToFileURL(cronBundle).href}?t=${Date.now()}`)
  const handler = loaded.default
  if (
    !handler ||
    typeof handler.scheduled !== 'function' ||
    typeof handler.fetch !== 'function'
  ) {
    fail('定时.js 的默认导出缺少 scheduled 或 fetch')
  }
  const response = await handler.fetch(
    new Request('https://example.test/anything'),
    {},
    {},
  )
  if (!response || response.status !== 404) {
    fail(`定时.js 的 fetch 应当回 404，实际是 ${response?.status}`)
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
const headerLines = [
  '/*',
  '  X-Robots-Tag: noindex, nofollow',
  '  X-Content-Type-Options: nosniff',
  '  X-Frame-Options: DENY',
  '  Referrer-Policy: same-origin',
  `  Content-Security-Policy: ${buildCsp(
    readFileSync(join(site, 'index.html'), 'utf8'),
  )}`,
  '',
  '/sw.js',
  '  Cache-Control: no-cache',
  '',
]
// Cloudflare 的 _headers 每一行最多 2000 个字符。
for (const line of headerLines) {
  if (line.length > 2000) {
    fail(`_headers 有一行超过 2000 个字符（${line.length} 个）`)
  }
}
writeFileSync(join(site, '_headers'), headerLines.join('\n'))

// 5. 建表.sql。
const migrations = readMigrations(join(root, 'migrations'))
writeFileSync(join(distPages, '建表.sql'), buildSchemaSql(migrations))
writeFileSync(join(distPages, '升级.sql'), buildUpgradeSql(migrations))

// 6. 定时 Worker：浏览器里直接贴的 定时.js。
await buildCronBundle()

// 7. 最后检查。
assertNoSecrets()
assertNoMap()
assertPwaOutput()

console.log(`pack:pages 完成：${distPages}`)
