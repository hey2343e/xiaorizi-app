/* global console, process */
// 检查 src/、index.html、dist/ 中是否引用海外 CDN（中国大陆不可访问）。
// 命中则打印「文件路径 + 匹配行」并退出码 1；无命中正常退出 0。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const CDN_DOMAINS = [
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'jsdelivr.net',
  'unpkg.com',
  'cdnjs.cloudflare.com',
]

let hit = false

function checkFile(filePath) {
  let content
  try {
    content = readFileSync(filePath, 'utf8')
  } catch {
    return // 读取失败（二进制/权限），跳过
  }
  for (const domain of CDN_DOMAINS) {
    if (!content.includes(domain)) continue
    content.split('\n').forEach((line, index) => {
      if (line.includes(domain)) {
        console.log(`${filePath}:${index + 1}: ${line.trim()}`)
      }
    })
    hit = true
  }
}

function walk(dir) {
  if (!existsSync(dir)) return
  let entries
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const entry of entries) {
    const full = join(dir, entry)
    let stat
    try {
      stat = statSync(full)
    } catch {
      continue
    }
    if (stat.isDirectory()) {
      walk(full)
    } else if (stat.isFile()) {
      checkFile(full)
    }
  }
}

walk('src')
if (existsSync('index.html')) checkFile('index.html')
walk('dist')

if (hit) {
  console.log('\n发现海外 CDN 引用，请改用本地资源或国内镜像。')
  process.exitCode = 1
} else {
  console.log('CDN 检查通过：未发现海外 CDN 引用。')
}
