// 根据打包后的 index.html 生成 Content-Security-Policy 的值。
// 纯函数，不访问文件系统；pack-pages 与测试共用。
import { createHash } from 'node:crypto'

const SCRIPT_TAG = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
// 开头那段换主题的内联脚本必须存在，否则说明打包后的页面变了，直接报错。
const THEME_SCRIPT = /setAttribute\(\s*['"]data-paper['"]/

/**
 * 判断开始标签的属性表里有没有名叫 src 的属性（不区分大小写）。
 * 不能用正则直接找 src=：那样会把 data-src、xsrc 或别的属性值里的「 src=」认错。
 * @param {string} attrs
 * @returns {boolean}
 */
function hasSrcAttribute(attrs) {
  let index = 0
  while (index < attrs.length) {
    // 跳过空白和结尾的斜杠。
    while (index < attrs.length && /[\s/]/.test(attrs[index])) index += 1
    if (index >= attrs.length) break
    const nameStart = index
    while (index < attrs.length && !/[\s=/]/.test(attrs[index])) index += 1
    const name = attrs.slice(nameStart, index).toLowerCase()
    while (index < attrs.length && /\s/.test(attrs[index])) index += 1
    if (attrs[index] === '=') {
      index += 1
      while (index < attrs.length && /\s/.test(attrs[index])) index += 1
      const quote = attrs[index]
      if (quote === '"' || quote === "'") {
        index += 1
        while (index < attrs.length && attrs[index] !== quote) index += 1
        if (index < attrs.length) index += 1
      } else {
        while (index < attrs.length && !/[\s>]/.test(attrs[index])) index += 1
      }
    }
    if (name === 'src') return true
  }
  return false
}

/**
 * 找出打包后 index.html 里所有内联脚本（带 src 的不算）的内容。
 * 内容原样保留换行和空格；算哈希时再按浏览器规则统一换行。
 * @param {string} indexHtml
 * @returns {string[]}
 */
function findInlineScripts(indexHtml) {
  const contents = []
  SCRIPT_TAG.lastIndex = 0
  let match
  while ((match = SCRIPT_TAG.exec(indexHtml)) !== null) {
    const attrs = match[1]
    const content = match[2]
    if (hasSrcAttribute(attrs)) continue
    contents.push(content)
  }
  return contents
}

/**
 * 算一段脚本的 CSP sha256 哈希（base64）。
 * 浏览器解析 HTML 时会先把 CRLF 和单独的 CR 换成 LF，再对脚本文本算哈希。
 * @param {string} content
 * @returns {string}
 */
function scriptHash(content) {
  const normalized = content.replace(/\r\n?/g, '\n')
  return createHash('sha256').update(normalized, 'utf8').digest('base64')
}

/**
 * @param {string} indexHtml 打包后的 index.html 内容
 * @returns {string} Content-Security-Policy 响应头的值
 */
export function buildCsp(indexHtml) {
  if (typeof indexHtml !== 'string') {
    throw new Error('buildCsp 需要传入打包后 index.html 的内容')
  }
  const inlineScripts = findInlineScripts(indexHtml)
  if (!inlineScripts.some((content) => THEME_SCRIPT.test(content))) {
    throw new Error('找不到开头设置 data-paper 的内联脚本，无法安全生成 CSP')
  }
  const scriptSources = [
    "'self'",
    ...inlineScripts.map((content) => `'sha256-${scriptHash(content)}'`),
  ].join(' ')
  if (/'unsafe-inline'|'unsafe-eval'|\*/.test(scriptSources)) {
    throw new Error('script-src 里不允许出现 unsafe-inline、unsafe-eval 或 *')
  }
  return [
    "default-src 'none'",
    `script-src ${scriptSources}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}
