// worker 的 tsconfig 没带 node 类型，这里只用来在测试里算期望哈希。
// @ts-expect-error 测试需要 node:crypto
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
// scripts/csp.mjs 是纯 JS，没有单独的 .d.mts 类型声明，按约定直接调用。
// @ts-expect-error 纯 JS 模块没有类型声明文件
import { buildCsp } from '../../scripts/csp.mjs'

function expectedHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('base64')
}

const THEME_SCRIPT = `\n      ;(function () {\n        document.documentElement.setAttribute('data-paper', 'dark')\n      })()\n    `

describe('pack-pages 的 CSP 生成', () => {
  it('哈希按内联脚本原样内容现算，包含换行和空格；带 src 的不算', () => {
    const html = [
      '<!doctype html><html><head>',
      `<script>${THEME_SCRIPT}</script>`,
      '<script type="module" crossorigin src="/assets/app.js"></script>',
      '</head><body></body></html>',
    ].join('')
    const csp: string = buildCsp(html)
    expect(csp).toContain(`'sha256-${expectedHash(THEME_SCRIPT)}'`)
    expect(csp).not.toContain(expectedHash('/assets/app.js'))
    expect(csp).not.toContain('app.js')
  })

  it('指令完整、顺序固定，script-src 不含 unsafe-inline、unsafe-eval 和 *', () => {
    const html = `<script>${THEME_SCRIPT}</script>`
    const csp: string = buildCsp(html)
    const parts = csp.split('; ')
    expect(parts).toEqual([
      "default-src 'none'",
      `script-src 'self' 'sha256-${expectedHash(THEME_SCRIPT)}'`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      "manifest-src 'self'",
      "worker-src 'self'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ])
    const scriptSrc = parts.find((part) => part.startsWith('script-src ')) ?? ''
    expect(scriptSrc).not.toContain("'unsafe-inline'")
    expect(scriptSrc).not.toContain("'unsafe-eval'")
    expect(scriptSrc).not.toContain('*')
  })

  it('多段内联脚本都算进来，带属性的内联脚本也算，顺序按页面里出现顺序', () => {
    const first = '<script>/* 第一段含换行\n第二行 */</script>'
    const theme = `<script type="text/javascript">${THEME_SCRIPT}</script>`
    const last = '<script>console.log("最后一段")</script>'
    const csp: string = buildCsp(
      `${first}${theme}<script src="/x.js"></script>${last}`,
    )
    const hashes = [...csp.matchAll(/'sha256-([^']+)'/g)].map((match) => match[1])
    expect(hashes).toEqual([
      expectedHash('/* 第一段含换行\n第二行 */'),
      expectedHash(THEME_SCRIPT),
      expectedHash('console.log("最后一段")'),
    ])
  })

  it('只有属性名真的叫 src 才当外部脚本跳过，data-src、xsrc 和属性值里的 src= 都照算哈希', () => {
    const dataSrc = `<script data-src="/fake-data.js">${THEME_SCRIPT}</script>`
    const xsrc = '<script xsrc="/fake-x.js">console.log("xsrc")</script>'
    const quoted = '<script data-note=" src=/fake-quoted.js">console.log("quoted")</script>'
    const singleQuoted =
      "<script data-note=' src=/fake-single.js'>console.log('single')</script>"
    const real =
      '<script data-src="/fake.js" SRC="/real.js" data-other="x">console.log("skip")</script>'
    const csp: string = buildCsp(
      `${dataSrc}${xsrc}${quoted}${singleQuoted}${real}`,
    )
    const hashes = [...csp.matchAll(/'sha256-([^']+)'/g)].map((match) => match[1])
    expect(hashes).toEqual([
      expectedHash(THEME_SCRIPT),
      expectedHash('console.log("xsrc")'),
      expectedHash('console.log("quoted")'),
      expectedHash("console.log('single')"),
    ])
  })

  it('找不到开头设置 data-paper 的内联脚本时报错', () => {
    expect(() => buildCsp('<!doctype html><script src="/a.js"></script>')).toThrow(
      /data-paper/,
    )
    expect(() =>
      buildCsp('<script>console.log("没有换主题脚本")</script>'),
    ).toThrow(/data-paper/)
  })

  it('CRLF 和单独的 CR 都先按浏览器的规则换成 LF 再算哈希', () => {
    const lf = "document.documentElement.setAttribute('data-paper', 'dark')\n"
    const crlf = "document.documentElement.setAttribute('data-paper', 'dark')\r\n"
    const cr = "document.documentElement.setAttribute('data-paper', 'dark')\r"
    const lfHash: string = buildCsp(`<script>${lf}</script>`)
    const crlfHash: string = buildCsp(`<script>${crlf}</script>`)
    const crHash: string = buildCsp(`<script>${cr}</script>`)
    expect(lfHash).toContain(expectedHash(lf))
    expect(crlfHash).toBe(lfHash)
    expect(crHash).toBe(lfHash)
    expect(crlfHash).toContain(expectedHash(lf))
    expect(crlfHash).not.toContain(expectedHash(crlf))
  })
})
