/// <reference lib="dom" />
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { build } from 'vite'
// @ts-expect-error 纯 JS 模块没有类型声明文件
import { buildCsp } from '../../scripts/csp.mjs'
import { createFakePrefs } from './helpers.ts'
import type { FakePrefs } from './helpers.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

interface PrecacheEntry {
  url: string
  revision: string | null
  integrity?: string
}

interface ApiRequest {
  method: string
  path: string
}

interface PwaServer {
  url: string
  useSite: (dir: string) => void
  resetLogs: () => void
  resetState: () => void
  apiRequests: () => ApiRequest[]
  paths: () => string[]
  swRequests: () => number
  setFailSw: (fail: boolean) => void
  setFailPrefsPatch: (fail: boolean) => void
  setAuthMode: (mode: 'admin' | 'none') => void
  close: () => Promise<void>
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

function sriOf(content: Buffer | string): string {
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
  return `sha384-${createHash('sha384').update(buffer).digest('base64')}`
}

function md5Of(content: Buffer | string): string {
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
  return createHash('md5').update(buffer).digest('hex')
}

/** 找出 sw.js 里 precacheAndRoute 的清单数组在文本里的起止位置。 */
function precacheRange(sw: string): [number, number] {
  const call = sw.indexOf('precache(')
  if (call < 0) throw new Error('sw.js 里找不到 precache 调用')
  const open = sw.indexOf('([', call)
  if (open < 0) throw new Error('sw.js 里找不到预存清单数组')
  const start = open + 1
  const close = sw.indexOf('])', start)
  if (close < 0) throw new Error('sw.js 里的预存清单数组没有结束')
  return [start, close + 1]
}

function readPrecacheManifest(sw: string): PrecacheEntry[] {
  const [start, end] = precacheRange(sw)
  const text = sw
    .slice(start, end)
    .replace(/([{,])(url|revision|integrity):/g, '$1"$2":')
  return JSON.parse(text) as PrecacheEntry[]
}

function writePrecacheManifest(
  sw: string,
  entries: readonly PrecacheEntry[],
): string {
  const [start, end] = precacheRange(sw)
  return `${sw.slice(0, start)}${JSON.stringify(entries)}${sw.slice(end)}`
}

function parsePngSize(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(1, 4).toString('ascii')).toBe('PNG')
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  }
}

/** 给页面加一个 CSP 违规记录器。 */
const VIOLATION_LISTENER = (): void => {
  const state = window as unknown as {
    __pwaCspViolations: Array<{
      effectiveDirective: string
      violatedDirective: string
      blockedURI: string
      disposition: string
    }>
  }
  state.__pwaCspViolations = []
  document.addEventListener('securitypolicyviolation', (event) => {
    state.__pwaCspViolations.push({
      effectiveDirective: event.effectiveDirective,
      violatedDirective: event.violatedDirective,
      blockedURI: event.blockedURI,
      disposition: event.disposition,
    })
  })
}

async function expectNoCspViolations(page: Page): Promise<void> {
  const violations = await page.evaluate(
    () =>
      (window as unknown as { __pwaCspViolations?: unknown[] })
        .__pwaCspViolations ?? [],
  )
  expect(violations).toEqual([])
}

async function waitForServiceWorker(page: Page): Promise<void> {
  await page.waitForFunction(
    async () => {
      if (!('serviceWorker' in navigator)) return false
      const registration = await navigator.serviceWorker.ready
      return Boolean(registration.active) && Boolean(navigator.serviceWorker.controller)
    },
    null,
    { timeout: 15000 },
  )
}

async function triggerUpdateCheck(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    await registration?.update()
  })
}

async function waitForWaitingWorker(page: Page): Promise<void> {
  await page.waitForFunction(
    async () => {
      const registration = await navigator.serviceWorker.getRegistration()
      return Boolean(registration?.waiting)
    },
    null,
    { timeout: 15000 },
  )
}

function toast(page: Page) {
  return page.locator('.hd-toast')
}

function assetNames(siteDir: string): string[] {
  return readdirSync(join(siteDir, 'assets'))
    .filter((name) => /\.(?:js|css)$/i.test(name))
    .sort()
}

function assetPath(siteDir: string, prefix: string): string {
  const name = readdirSync(join(siteDir, 'assets')).find(
    (item) => item.startsWith(prefix) && item.endsWith('.js'),
  )
  if (!name) throw new Error(`找不到 ${prefix} 的脚本`)
  return join(siteDir, 'assets', name)
}

/**
 * 把站点变成另一个版本：每个 JS、CSS 的内容都真的变了，文件名也跟着变，
 * index.html、sw.js 里的引用、清单地址和 integrity 同步改掉。
 */
function transformSiteToVersion(siteDir: string, version: string): void {
  const assetsDir = join(siteDir, 'assets')
  const oldNames = assetNames(siteDir)
  const renames = new Map<string, string>()
  for (const oldName of oldNames) {
    const ext = extname(oldName)
    const base = oldName.slice(0, -ext.length).replace(/-v\d+$/, '')
    renames.set(oldName, `${base}-v${version}${ext}`)
  }
  const orderedRenames = [...renames.entries()].sort(
    ([a], [b]) => b.length - a.length,
  )
  const replaceNames = (text: string): string => {
    let out = text
    for (const [from, to] of orderedRenames) {
      out = out.split(from).join(to)
    }
    return out
  }

  const nextContents = new Map<string, Buffer>()
  for (const oldName of oldNames) {
    const content = readFileSync(join(assetsDir, oldName), 'utf8')
    const next = replaceNames(
      `${content}\n/* pwa-test-version-${version} */\n`,
    )
    nextContents.set(renames.get(oldName) ?? oldName, Buffer.from(next, 'utf8'))
  }

  const rootFiles = ['index.html', 'sw.js', 'manifest.webmanifest']
    .map((name) => join(siteDir, name))
    .filter((file) => existsSync(file))
  for (const file of rootFiles) {
    writeFileSync(file, replaceNames(readFileSync(file, 'utf8')))
  }
  for (const oldName of oldNames) rmSync(join(assetsDir, oldName))
  for (const [newName, content] of nextContents) {
    writeFileSync(join(assetsDir, newName), content)
  }

  const indexFile = join(siteDir, 'index.html')
  let index = readFileSync(indexFile, 'utf8')
  index = index.replace(
    /\s*<meta name="pwa-test-version" content="[^"]*" \/>/g,
    '',
  )
  index = index.replace(
    '</head>',
    `    <meta name="pwa-test-version" content="${version}" />\n  </head>`,
  )
  writeFileSync(indexFile, index)

  const swFile = join(siteDir, 'sw.js')
  let sw = readFileSync(swFile, 'utf8')
  const entries = readPrecacheManifest(sw)
  for (const entry of entries) {
    const file = join(siteDir, entry.url)
    if (!existsSync(file)) continue
    const content = readFileSync(file)
    if (entry.url === 'index.html' || entry.revision !== null) {
      entry.revision = md5Of(content)
    }
    if (
      entry.url === 'index.html' ||
      entry.url.endsWith('.js') ||
      entry.url.endsWith('.css')
    ) {
      entry.integrity = sriOf(content)
    }
  }
  sw = writePrecacheManifest(sw, entries)
  writeFileSync(swFile, `${sw}\n// pwa-test-version-${version}\n`)
}

function upgradeIndexToV2(siteDir: string): void {
  transformSiteToVersion(siteDir, '2')
}

function installSiteVersion(siteDir: string, version: string): void {
  rmSync(siteDir, { recursive: true, force: true })
  cpSync(baseSiteDir, siteDir, { recursive: true })
  transformSiteToVersion(siteDir, version)
}

async function openLoggedInPage(
  context: BrowserContext,
  path = '/',
): Promise<{ page: Page; cspConsoleErrors: string[]; pageErrors: string[] }> {
  const page = await context.newPage()
  await page.addInitScript(VIOLATION_LISTENER)
  const cspConsoleErrors: string[] = []
  const pageErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (/content security policy/i.test(text)) cspConsoleErrors.push(text)
  })
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto(`${serverUrl()}${path}`, { waitUntil: 'load' })
  return { page, cspConsoleErrors, pageErrors }
}

/** 在页面里用前端路由跳转，不整页刷新。 */
async function navigateInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
}

let server: PwaServer | null = null
let tempDir = ''
let baseSiteDir = ''
let liveSiteDir = ''

function serverUrl(): string {
  if (!server) throw new Error('测试服务器还没启动')
  return server.url
}

async function startCloudflareLikeServer(
  initialSiteDir: string,
  headers: Readonly<Record<string, string>>,
): Promise<PwaServer> {
  let siteDir = resolve(initialSiteDir)
  let apiRequests: ApiRequest[] = []
  let paths: string[] = []
  let swRequests = 0
  let failSw = false
  let failPrefsPatch = false
  let authMode: 'admin' | 'none' = 'admin'
  let fakePrefs: FakePrefs = createFakePrefs()

  const readRequestBody = (request: IncomingMessage): Promise<string> =>
    new Promise((resolveBody) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')))
      request.on('error', () => resolveBody(''))
    })

  const handle = (request: IncomingMessage, response: ServerResponse): void => {
    const requestUrl = new URL(
      request.url ?? '/',
      'http://127.0.0.1',
    )
    const method = request.method ?? 'GET'
    paths.push(requestUrl.pathname)
    const send = (
      status: number,
      body: Buffer | string,
      contentType: string,
      extra: Readonly<Record<string, string>> = {},
    ): void => {
      const payload = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8')
      response.writeHead(status, {
        ...headers,
        ...extra,
        'Content-Type': contentType,
        'Content-Length': payload.length,
      })
      if (method === 'HEAD') {
        response.end()
        return
      }
      response.end(payload)
    }

    if (requestUrl.pathname.startsWith('/api/')) {
      apiRequests.push({ method, path: requestUrl.pathname + requestUrl.search })
      const json = (
        status: number,
        body: unknown,
      ): void => {
        send(
          status,
          JSON.stringify(body),
          CONTENT_TYPES['.json'] ?? 'application/json; charset=utf-8',
          { 'Cache-Control': 'no-store' },
        )
      }
      const pathname = requestUrl.pathname
      if (pathname === '/api/setup/status') {
        json(200, { needed: false })
        return
      }
      if (pathname === '/api/auth/me') {
        if (authMode === 'none') {
          json(401, {
            error: { code: 'UNAUTHORIZED', message: '请先登录' },
          })
        } else {
          json(200, {
            user: { username: 'admin', nickname: '管理员', role: 'admin' },
            prefs: fakePrefs.authPrefs(),
          })
        }
        return
      }
      if (pathname === '/api/prefs') {
        if (method === 'PATCH') {
          if (failPrefsPatch) {
            json(500, {
              error: { code: 'INTERNAL', message: '服务器出错了' },
            })
            return
          }
          void readRequestBody(request).then((body) => {
            try {
              fakePrefs.applyPatch(JSON.parse(body))
            } catch {
              // 测试请求体坏掉时忽略。
            }
            json(200, fakePrefs.fullPrefs())
          })
          return
        }
        json(200, fakePrefs.fullPrefs())
        return
      }
      if (pathname === '/api/events') {
        if (method === 'GET') {
          json(200, { events: [], overrides: [] })
          return
        }
        void readRequestBody(request).then((body) => {
          let parsed: unknown = {}
          try {
            parsed = JSON.parse(body)
          } catch {
            // 忽略坏请求体。
          }
          json(201, { event: parsed })
        })
        return
      }
      if (pathname === '/api/categories') {
        if (method === 'GET') {
          json(200, {
            categories: [
              {
                id: 'other',
                name: '其他',
                color: 'gray',
                isDefault: true,
                eventCount: 0,
              },
            ],
          })
        } else {
          json(200, {})
        }
        return
      }
      if (pathname === '/api/push') {
        json(200, {
          ready: false,
          clawbot: {
            state: 'none',
            boundAt: null,
            lastSpokeAt: null,
            remaining: 0,
          },
          serverchan: { state: 'none', boundAt: null, last4: null },
        })
        return
      }
      json(200, { ok: true, method, path: pathname })
      return
    }

    // 照 Cloudflare Forms/Pages：/index.html 会 308 到 /。
    if (requestUrl.pathname === '/index.html') {
      response.writeHead(308, {
        ...headers,
        Location: `/${requestUrl.search}`,
        'Content-Length': 0,
      })
      response.end()
      return
    }

    let pathname: string
    try {
      pathname = decodeURIComponent(requestUrl.pathname)
    } catch {
      send(400, 'bad request', 'text/plain; charset=utf-8')
      return
    }

    if (pathname === '/sw.js') {
      swRequests += 1
      if (failSw) {
        send(500, 'server error', 'text/plain; charset=utf-8')
        return
      }
    }

    const relative = pathname === '/' ? 'index.html' : pathname.slice(1)
    const candidate = resolve(siteDir, relative)
    if (candidate !== siteDir && !candidate.startsWith(`${siteDir}${sep}`)) {
      send(403, 'forbidden', 'text/plain; charset=utf-8')
      return
    }
    let isFile: boolean
    try {
      isFile = statSync(candidate).isFile()
    } catch {
      isFile = false
    }
    if (!isFile) {
      // 照 Cloudflare 的单页回落：找不到文件也用 200 回 index.html。
      const fallback = readFileSync(join(siteDir, 'index.html'))
      send(200, fallback, CONTENT_TYPES['.html'] ?? 'text/html; charset=utf-8')
      return
    }
    const body = readFileSync(candidate)
    const type =
      CONTENT_TYPES[extname(candidate).toLowerCase()] ??
      'application/octet-stream'
    const extra: Record<string, string> =
      pathname === '/sw.js' ? { 'Cache-Control': 'no-cache' } : {}
    send(200, body, type, extra)
  }

  const httpServer = createServer(handle)
  await new Promise<void>((resolveListen, rejectListen) => {
    httpServer.once('error', rejectListen)
    httpServer.listen(0, '127.0.0.1', () => resolveListen())
  })
  const address = httpServer.address()
  if (!address || typeof address === 'string') {
    throw new Error('PWA 测试服务器没有拿到端口')
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    useSite(dir) {
      siteDir = resolve(dir)
    },
    resetLogs() {
      apiRequests = []
      paths = []
      swRequests = 0
    },
    resetState() {
      apiRequests = []
      paths = []
      swRequests = 0
      failSw = false
      failPrefsPatch = false
      authMode = 'admin'
      fakePrefs = createFakePrefs()
    },
    apiRequests: () => [...apiRequests],
    paths: () => [...paths],
    swRequests: () => swRequests,
    setFailSw(value) {
      failSw = value
    },
    setFailPrefsPatch(value) {
      failPrefsPatch = value
    },
    setAuthMode(mode) {
      authMode = mode
    },
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        httpServer.close((error) => {
          if (error) rejectClose(error)
          else resolveClose()
        })
        httpServer.closeAllConnections()
      }),
  }
}

async function buildSite(outDir: string, cacheDir: string, root = ROOT): Promise<string> {
  // 不要改 process.env.TEMP/TMP：Workbox 依赖的 temp-dir 会把第一次读到的
  // 临时目录缓存在全局，缓存目录被删掉后同一进程里的下一次打包就会失败。
  await build({
    root,
    configFile: join(ROOT, 'vite.config.ts'),
    cacheDir,
    logLevel: 'silent',
    build: {
      outDir,
      emptyOutDir: true,
    },
  })
  return join(outDir, 'client')
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  test.setTimeout(180000)
  tempDir = mkdtempSync(join(tmpdir(), 'xiaorizi-pwa-'))
  const buildDir = join(tempDir, 'build')
  baseSiteDir = await buildSite(buildDir, join(tempDir, 'vite-cache'))
  liveSiteDir = join(tempDir, 'site')
  mkdirSync(liveSiteDir, { recursive: true })
  const indexHtml = readFileSync(join(baseSiteDir, 'index.html'), 'utf8')
  const csp: string = buildCsp(indexHtml)
  server = await startCloudflareLikeServer(liveSiteDir, {
    'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': csp,
  })
})

test.afterAll(async () => {
  if (server !== null) await server.close()
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true })
})

test.beforeEach(() => {
  rmSync(liveSiteDir, { recursive: true, force: true })
  cpSync(baseSiteDir, liveSiteDir, { recursive: true })
  if (!server) throw new Error('测试服务器还没启动')
  server.useSite(liveSiteDir)
  server.resetState()
})

test('manifest 每一格、图标地址能打开且尺寸对，换图后地址会变', async ({
  request,
}) => {
  const manifestText = readFileSync(
    join(baseSiteDir, 'manifest.webmanifest'),
    'utf8',
  )
  const manifest = JSON.parse(manifestText) as {
    id: string
    name: string
    short_name: string
    lang: string
    start_url: string
    scope: string
    display: string
    orientation: string
    background_color: string
    theme_color: string
    icons: Array<{ src: string; sizes: string; type: string; purpose: string }>
  }
  expect(manifest.id).toBe('/')
  expect(manifest.name).toBe('小日子')
  expect(manifest.short_name).toBe('小日子')
  expect(manifest.lang).toBe('zh-CN')
  expect(manifest.start_url).toBe('/')
  expect(manifest.scope).toBe('/')
  expect(manifest.display).toBe('standalone')
  expect(manifest.orientation).toBe('portrait')
  expect(manifest.background_color).toBe('#F4F0E6')
  expect(manifest.theme_color).toBe('#F4F0E6')
  expect(manifest.icons).toHaveLength(4)

  const byKey = new Map(
    manifest.icons.map((icon) => [`${icon.purpose}-${icon.sizes}`, icon]),
  )
  expect([...byKey.keys()].sort()).toEqual(
    ['any-192x192', 'any-512x512', 'maskable-192x192', 'maskable-512x512'].sort(),
  )
  const sourceFiles: Record<string, string> = {
    'any-192x192': 'icon-192.png',
    'any-512x512': 'icon-512.png',
    'maskable-192x192': 'maskable-192.png',
    'maskable-512x512': 'maskable-512.png',
  }
  for (const [key, sourceFile] of Object.entries(sourceFiles)) {
    const icon = byKey.get(key)
    expect(icon, key).toBeTruthy()
    expect(icon?.type, key).toBe('image/png')
    expect(icon?.src, key).toMatch(
      new RegExp(`^/app-icon/${sourceFile.replace('.png', '')}-[0-9a-f]{10}\\.png$`),
    )
    if (!icon) continue
    const response = await request.get(`${serverUrl()}${icon.src}`)
    expect(response.status(), icon.src).toBe(200)
    expect(response.headers()['content-type']).toContain('image/png')
    const body = await response.body()
    const size = parsePngSize(body)
    const expected = Number(key.split('-')[1]?.slice(0, 3))
    expect(size.width, key).toBe(expected)
    expect(size.height, key).toBe(expected)
    const source = readFileSync(
      join(ROOT, 'src/design/assets/app-icon', sourceFile),
    )
    expect(body.equals(source), key).toBe(true)
  }

  // 换图（文件名不变）后，manifest 里的地址跟着变。
  const tempRoot = join(tempDir, 'icon-change-root')
  mkdirSync(tempRoot, { recursive: true })
  for (const name of ['src', 'shared', 'worker', 'public', 'migrations']) {
    cpSync(join(ROOT, name), join(tempRoot, name), { recursive: true })
  }
  for (const name of [
    'index.html',
    'package.json',
    'wrangler.jsonc',
    'wrangler.cron.jsonc',
    'tsconfig.json',
    'tsconfig.app.json',
    'tsconfig.node.json',
    'tsconfig.shared.json',
    'tsconfig.worker.json',
  ]) {
    if (existsSync(join(ROOT, name))) {
      cpSync(join(ROOT, name), join(tempRoot, name))
    }
  }
  symlinkSync(join(ROOT, 'node_modules'), join(tempRoot, 'node_modules'))
  // 把 icon-192.png 换成另一张已知 PNG 的内容（文件名不变）。
  cpSync(
    join(ROOT, 'src/design/assets/app-icon/maskable-192.png'),
    join(tempRoot, 'src/design/assets/app-icon/icon-192.png'),
  )
  try {
    const changedSite = await buildSite(
      join(tempRoot, 'build'),
      join(tempDir, 'vite-cache-icon-change'),
      tempRoot,
    )
    const changedManifest = JSON.parse(
      readFileSync(join(changedSite, 'manifest.webmanifest'), 'utf8'),
    ) as { icons: Array<{ src: string; sizes: string; purpose: string }> }
    const changed = changedManifest.icons.find(
      (icon) => icon.purpose === 'any' && icon.sizes === '192x192',
    )
    const original = byKey.get('any-192x192')
    expect(changed?.src).toBeTruthy()
    expect(changed?.src).not.toBe(original?.src)
    expect(changed?.src).toMatch(/^\/app-icon\/icon-192-[0-9a-f]{10}\.png$/)
    expect(
      existsSync(join(changedSite, changed?.src.slice(1) ?? '')),
    ).toBe(true)
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
})

test('index.html 的标签正确，页面正常显示、没有 CSP 报错', async ({
  context,
}) => {
  const { page, cspConsoleErrors, pageErrors } = await openLoggedInPage(context)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  const tags = await page.evaluate(() => {
    const meta = (name: string): string | null =>
      document.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ??
      null
    const icon = document.querySelector('link[rel="icon"]')
    const apple = document.querySelector('link[rel="apple-touch-icon"]')
    const manifest = document.querySelector('link[rel="manifest"]')
    const themeColors = [...document.querySelectorAll('meta[name="theme-color"]')].map(
      (element) => ({
        media: element.getAttribute('media'),
        content: element.getAttribute('content'),
      }),
    )
    return {
      iconHref: icon?.getAttribute('href') ?? null,
      iconType: icon?.getAttribute('type') ?? null,
      appleHref: apple?.getAttribute('href') ?? null,
      appleSizes: apple?.getAttribute('sizes') ?? null,
      manifestHref: manifest?.getAttribute('href') ?? null,
      capable: meta('apple-mobile-web-app-capable'),
      title: meta('apple-mobile-web-app-title'),
      statusBar: meta('apple-mobile-web-app-status-bar-style'),
      themeColors,
      oldFavicon:
        document.querySelector('link[href="/favicon.svg"]') !== null,
      titleText: document.title,
    }
  })
  expect(tags.iconHref).toMatch(
    /^\/app-icon\/favicon-48-[0-9a-f]{10}\.png$/,
  )
  expect(tags.iconType).toBe('image/png')
  expect(tags.appleHref).toMatch(
    /^\/app-icon\/apple-touch-icon-[0-9a-f]{10}\.png$/,
  )
  expect(tags.appleSizes).toBe('180x180')
  expect(tags.manifestHref).toBe('/manifest.webmanifest')
  expect(tags.capable).toBe('yes')
  expect(tags.title).toBe('小日子')
  expect(tags.statusBar).toBe('default')
  expect(tags.themeColors).toEqual([
    { media: '(prefers-color-scheme: light)', content: '#f4f0e6' },
    { media: '(prefers-color-scheme: dark)', content: '#f4f0e6' },
  ])
  expect(tags.oldFavicon).toBe(false)
  expect(tags.titleText).toBe('小日子')
  await expectNoCspViolations(page)
  expect(cspConsoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})

test('预存清单每项都有 integrity，不含 design 页和教程大图；断网能开三个地址', async ({
  context,
}) => {
  const sw = readFileSync(join(baseSiteDir, 'sw.js'), 'utf8')
  const entries = readPrecacheManifest(sw)
  expect(entries.length).toBeGreaterThanOrEqual(30)
  for (const entry of entries) {
    expect(entry.integrity, entry.url).toMatch(/^sha384-[A-Za-z0-9+/=]+$/)
  }
  const urls = entries.map((entry) => entry.url)
  expect(urls).toContain('index.html')
  expect(urls).toContain('manifest.webmanifest')
  expect(urls.some((url) => url.endsWith('.js'))).toBe(true)
  expect(urls.some((url) => url.endsWith('.css'))).toBe(true)
  expect(urls.filter((url) => url.startsWith('app-icon/'))).toHaveLength(6)
  expect(urls.some((url) => url.includes('DesignPage'))).toBe(false)
  expect(urls.some((url) => url.endsWith('.webp'))).toBe(false)
  expect(urls.some((url) => url.includes('favicon.svg'))).toBe(false)
  // index.html 也在清单里，并且有 integrity。
  const indexEntry = entries.find((entry) => entry.url === 'index.html')
  expect(indexEntry?.integrity).toMatch(/^sha384-/)
  expect(indexEntry?.integrity).toBe(
    sriOf(readFileSync(join(baseSiteDir, 'index.html'))),
  )

  const { page, cspConsoleErrors, pageErrors } = await openLoggedInPage(context)
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  const cacheInfo = await page.evaluate(async () => {
    const names = await caches.keys()
    const out: Record<string, string[]> = {}
    for (const name of names) {
      const cache = await caches.open(name)
      out[name] = (await cache.keys()).map((request) => request.url)
    }
    return out
  })
  const keys = Object.values(cacheInfo).flat()
  expect(keys.some((url) => url.includes('/index.html'))).toBe(true)
  for (const entry of entries) {
    const path = entry.url
    expect(
      keys.some((url) => new URL(url).pathname === `/${path}`),
      path,
    ).toBe(true)
  }
  await context.setOffline(true)
  for (const path of ['/', '/calendar', '/settings/look']) {
    const response = await page.goto(`${serverUrl()}${path}`, {
      waitUntil: 'domcontentloaded',
      timeout: 15000,
    })
    expect(response?.status(), path).toBe(200)
    await expect(page.locator('#root .hd-paper').first(), path).toBeVisible({
      timeout: 15000,
    })
    expect(await page.title(), path).toBe('小日子')
  }
  await expectNoCspViolations(page)
  expect(cspConsoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})

test('带哈希的图片用到时再存，有数量上限，断网也能用', async ({ context }) => {
  const sw = readFileSync(join(baseSiteDir, 'sw.js'), 'utf8')
  expect(sw).toContain('xiaorizi-images')
  expect(sw).toContain('maxEntries:40')
  const imageName = readdirSync(join(baseSiteDir, 'assets')).find(
    (name) => name.startsWith('flower-pink-') && name.endsWith('.webp'),
  )
  expect(imageName).toBeTruthy()
  if (!imageName) return
  const imagePath = `/assets/${imageName}`

  const { page } = await openLoggedInPage(context)
  await waitForServiceWorker(page)
  const before = await page.evaluate(async () => {
    if (!(await caches.has('xiaorizi-images'))) return []
    const cache = await caches.open('xiaorizi-images')
    return (await cache.keys()).map((request) => new URL(request.url).pathname)
  })
  expect(before).not.toContain(imagePath)
  expect(
    await page.evaluate(async (url) => (await fetch(url)).status, imagePath),
  ).toBe(200)
  await page.waitForFunction(
    async (url) => {
      if (!(await caches.has('xiaorizi-images'))) return false
      const cache = await caches.open('xiaorizi-images')
      return (await cache.keys()).some(
        (request) => new URL(request.url).pathname === url,
      )
    },
    imagePath,
    { timeout: 10000 },
  )
  const count = await page.evaluate(async () => {
    const cache = await caches.open('xiaorizi-images')
    return (await cache.keys()).length
  })
  expect(count).toBeGreaterThanOrEqual(1)
  expect(count).toBeLessThanOrEqual(40)

  await context.setOffline(true)
  expect(
    await page.evaluate(async (url) => {
      try {
        return (await fetch(url)).status
      } catch {
        return 'failed'
      }
    }, imagePath),
  ).toBe(200)
  await context.setOffline(false)
})

test('第一次安装不提示新版本', async ({ context }) => {
  const { page } = await openLoggedInPage(context)
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  await page.waitForTimeout(800)
  await expect(toast(page)).toHaveCount(0)
})

test('/api/ 的 GET 和 POST 不进缓存，断网照实失败，跳转也不回 index.html', async ({
  context,
}) => {
  const { page } = await openLoggedInPage(context, '/login')
  await waitForServiceWorker(page)
  const online = await page.evaluate(async () => {
    const getResponse = await fetch('/api/probe?x=1')
    const getBody = await getResponse.json()
    const postResponse = await fetch('/api/probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"a":1}',
    })
    const postBody = await postResponse.json()
    return { getBody, postBody }
  })
  expect(online.getBody).toMatchObject({ ok: true, method: 'GET', path: '/api/probe' })
  expect(online.postBody).toMatchObject({ ok: true, method: 'POST', path: '/api/probe' })
  const logged = server?.apiRequests() ?? []
  expect(logged.some((item) => item.method === 'GET' && item.path === '/api/probe?x=1')).toBe(true)
  expect(logged.some((item) => item.method === 'POST' && item.path === '/api/probe')).toBe(true)

  const cacheUrls = await page.evaluate(async () => {
    const names = await caches.keys()
    const urls: string[] = []
    for (const name of names) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) urls.push(request.url)
    }
    return urls
  })
  expect(cacheUrls.some((url) => url.includes('/api/'))).toBe(false)

  await context.setOffline(true)
  const offline = await page.evaluate(async () => {
    const tryFetch = async (init?: RequestInit): Promise<string> => {
      try {
        const response = await fetch('/api/probe', init)
        return `resolved:${response.status}`
      } catch {
        return 'failed'
      }
    }
    return {
      get: await tryFetch(),
      post: await tryFetch({ method: 'POST', body: '{}' }),
    }
  })
  expect(offline).toEqual({ get: 'failed', post: 'failed' })

  let shellShown = false
  let failed = false
  try {
    const response = await page.goto(`${serverUrl()}/api/probe`, {
      waitUntil: 'domcontentloaded',
      timeout: 5000,
    })
    if (response) {
      const body = await response.text().catch(() => '')
      shellShown = body.includes('id="root"')
    } else {
      failed = true
    }
  } catch {
    failed = true
  }
  expect(failed || !shellShown).toBe(true)
  await context.setOffline(false)
})

test('新版本：出一次提示、不点不刷新、10 秒收起（按着不收）', async ({
  context,
}) => {
  const page = await context.newPage()
  await page.addInitScript(VIOLATION_LISTENER)
  await page.clock.install({ time: new Date('2026-10-20T08:00:00+08:00') })
  await page.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  await page.evaluate(() => {
    ;(window as unknown as { __pwaStay: number }).__pwaStay = 1
  })

  upgradeIndexToV2(liveSiteDir)
  await triggerUpdateCheck(page)
  await waitForWaitingWorker(page)
  await expect(toast(page)).toContainText('有新版本')
  await expect(toast(page).getByRole('button', { name: '刷新' })).toBeVisible()
  expect(
    await page.evaluate(
      () => (window as unknown as { __pwaStay?: number }).__pwaStay ?? 0,
    ),
  ).toBe(1)
  // 还没点刷新，新版本必须还在等着，不能自己接管。
  await page.waitForTimeout(500)
  expect(
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration()
      return Boolean(registration?.waiting)
    }),
  ).toBe(true)

  // 手指按着时不收。
  await toast(page).dispatchEvent('pointerdown', { pointerType: 'touch' })
  await page.clock.runFor(12000)
  await expect(toast(page)).toHaveCount(1)
  await toast(page).dispatchEvent('pointerup', { pointerType: 'touch' })
  await page.clock.runFor(10000)
  await expect(toast(page)).toHaveCount(0)
  expect(
    await page.evaluate(
      () => (window as unknown as { __pwaStay?: number }).__pwaStay ?? 0,
    ),
  ).toBe(1)

  // 同一个新版本，这次打开期间只出现一次。
  await page.clock.fastForward(31 * 60 * 1000)
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(500)
  await expect(toast(page)).toHaveCount(0)
  await expectNoCspViolations(page)
})

test('点刷新马上换成新版本，旧缓存清掉', async ({ context }) => {
  const page = await context.newPage()
  await page.addInitScript(VIOLATION_LISTENER)
  await page.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  const oldCacheName = await page.evaluate(async () => {
    const name = `workbox-precache-v1-${location.origin}/`
    const cache = await caches.open(name)
    await cache.put('/old-entry.js', new Response('old'))
    return name
  })

  upgradeIndexToV2(liveSiteDir)
  await triggerUpdateCheck(page)
  await waitForWaitingWorker(page)
  await expect(toast(page)).toContainText('有新版本')
  await toast(page).getByRole('button', { name: '刷新' }).click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('meta[name="pwa-test-version"]')
        ?.getAttribute('content') === '2',
    null,
    { timeout: 15000 },
  )
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  const cacheNames = await page.evaluate(async () => await caches.keys())
  expect(cacheNames).not.toContain(oldCacheName)
  await expectNoCspViolations(page)
})

test('不点刷新，下次重新打开就是新版', async ({ context }) => {
  const page = await context.newPage()
  await page.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  upgradeIndexToV2(liveSiteDir)
  await triggerUpdateCheck(page)
  await waitForWaitingWorker(page)
  await expect(toast(page)).toContainText('有新版本')
  await page.close()

  const nextPage = await context.newPage()
  await nextPage.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(nextPage)
  await nextPage.waitForFunction(
    () =>
      document
        .querySelector('meta[name="pwa-test-version"]')
        ?.getAttribute('content') === '2',
    null,
    { timeout: 15000 },
  )
})

test('两个标签页有新版本时，只刷新点了刷新的那个', async ({ context }) => {
  const pageA = await context.newPage()
  await pageA.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageA)

  const pageB = await context.newPage()
  let loadsB = 0
  pageB.on('load', () => {
    loadsB += 1
  })
  await pageB.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageB)
  await pageB.evaluate(() => {
    ;(window as unknown as { __tabBStay: number }).__tabBStay = 1
  })
  const loadsBefore = loadsB

  upgradeIndexToV2(liveSiteDir)
  await triggerUpdateCheck(pageA)
  await waitForWaitingWorker(pageA)
  await expect(toast(pageA)).toContainText('有新版本')
  await expect(toast(pageB)).toContainText('有新版本')

  await toast(pageA).getByRole('button', { name: '刷新' }).click()
  await pageA.waitForFunction(
    () =>
      document
        .querySelector('meta[name="pwa-test-version"]')
        ?.getAttribute('content') === '2',
    null,
    { timeout: 15000 },
  )
  await pageB.waitForTimeout(1000)
  expect(loadsB).toBe(loadsBefore)
  expect(
    await pageB.evaluate(
      () =>
        (window as unknown as { __tabBStay?: number }).__tabBStay ?? 0,
    ),
  ).toBe(1)
  expect(
    await pageB.evaluate(
      () =>
        document
          .querySelector('meta[name="pwa-test-version"]')
          ?.getAttribute('content') ?? null,
    ),
  ).toBeNull()
})

test('另一个标签页已经换成新版后，旧页上残留的提示点刷新马上刷新', async ({
  context,
}) => {
  const pageA = await context.newPage()
  await pageA.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageA)

  const pageB = await context.newPage()
  await pageB.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageB)
  await expect(pageB.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })

  upgradeIndexToV2(liveSiteDir)
  await triggerUpdateCheck(pageA)
  await waitForWaitingWorker(pageA)
  await expect(toast(pageA)).toContainText('有新版本')
  await expect(toast(pageB)).toContainText('有新版本')

  await toast(pageA).getByRole('button', { name: '刷新' }).click()
  await pageA.waitForFunction(
    () =>
      document
        .querySelector('meta[name="pwa-test-version"]')
        ?.getAttribute('content') === '2',
    null,
    { timeout: 15000 },
  )
  // 页 B 没有自动刷新，还停在旧版，提示还在。
  expect(
    await pageB.evaluate(
      () =>
        document
          .querySelector('meta[name="pwa-test-version"]')
          ?.getAttribute('content') ?? null,
    ),
  ).toBeNull()
  await expect(toast(pageB)).toContainText('有新版本')

  await toast(pageB).getByRole('button', { name: '刷新' }).click()
  // 不能等 5 秒兜底；新版已经接管，点完很快就应该换成新版。
  await pageB.waitForFunction(
    () =>
      document
        .querySelector('meta[name="pwa-test-version"]')
        ?.getAttribute('content') === '2',
    null,
    { timeout: 3000 },
  )
})

test('点刷新没反应时，5 秒后直接刷新这一页', async ({ context }) => {
  const page = await context.newPage()
  await page.clock.install({ time: new Date('2026-10-20T08:00:00+08:00') })
  await page.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })

  upgradeIndexToV2(liveSiteDir)
  // 新版本不响应 SKIP_WAITING，模拟「没接管」。
  const swFile = join(liveSiteDir, 'sw.js')
  writeFileSync(
    swFile,
    readFileSync(swFile, 'utf8').replace(/self\.skipWaiting\(\)/g, 'void 0'),
  )
  await triggerUpdateCheck(page)
  await waitForWaitingWorker(page)
  await expect(toast(page)).toContainText('有新版本')
  await page.evaluate(() => {
    ;(window as unknown as { __pwaStuck: number }).__pwaStuck = 1
  })
  await toast(page).getByRole('button', { name: '刷新' }).click()
  await page.clock.runFor(4000)
  expect(
    await page.evaluate(
      () => (window as unknown as { __pwaStuck?: number }).__pwaStuck ?? 0,
    ),
  ).toBe(1)
  await page.clock.runFor(1000)
  await page.waitForFunction(
    () =>
      (window as unknown as { __pwaStuck?: number }).__pwaStuck === undefined,
    null,
    { timeout: 10000 },
  )
})

test('弹窗开着时先不出，关掉再出，没有底部导航时用低位置', async ({
  context,
}) => {
  const { page } = await openLoggedInPage(context, '/settings/appearance')
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '外观' })).toBeVisible({
    timeout: 15000,
  })
  await page.getByRole('button', { name: '预览打卡横线' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.evaluate(() => {
    ;(window as unknown as { __dialogStay: number }).__dialogStay = 1
  })

  upgradeIndexToV2(liveSiteDir)
  await triggerUpdateCheck(page)
  await waitForWaitingWorker(page)
  await page.waitForTimeout(500)
  await expect(toast(page)).toHaveCount(0)
  await page.getByRole('button', { name: '好了' }).click()
  await expect(toast(page)).toContainText('有新版本')
  await expect(toast(page)).toHaveClass(/hd-toast--low/)
})

test('正在输入框里填写时先不出，离开后再说', async ({ context }) => {
  const page = await context.newPage()
  await page.addInitScript(VIOLATION_LISTENER)
  server?.setAuthMode('none')
  await page.goto(`${serverUrl()}/login`, { waitUntil: 'load' })
  await waitForServiceWorker(page)
  const username = page.getByLabel('用户名')
  await expect(username).toBeVisible({ timeout: 15000 })
  await username.focus()

  upgradeIndexToV2(liveSiteDir)
  await triggerUpdateCheck(page)
  await waitForWaitingWorker(page)
  await page.waitForTimeout(500)
  await expect(toast(page)).toHaveCount(0)
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
  })
  await expect(toast(page)).toContainText('有新版本')
})

test('撤销提示在显示时先不出，等它收起再出', async ({ context }) => {
  const { page } = await openLoggedInPage(context, '/settings/appearance')
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '外观' })).toBeVisible({
    timeout: 15000,
  })
  server?.setFailPrefsPatch(true)
  await page.getByRole('radio', { name: '夜间手账' }).click()
  const realToast = toast(page).filter({ hasText: '没存上，已经改回来了' })
  await expect(realToast).toBeVisible()

  upgradeIndexToV2(liveSiteDir)
  await triggerUpdateCheck(page)
  await waitForWaitingWorker(page)
  await page.waitForTimeout(500)
  await expect(toast(page).filter({ hasText: '有新版本' })).toHaveCount(0)
  await realToast.getByRole('button', { name: '知道了' }).click()
  await expect(toast(page).filter({ hasText: '有新版本' })).toBeVisible()
})

test('正在拖动时先不出，结束后再出', async ({ context }) => {
  const { page } = await openLoggedInPage(context)
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  await page.evaluate(() => {
    const marker = document.createElement('div')
    marker.id = 'pwa-drag-marker'
    marker.setAttribute('data-dragging', '')
    document.body.appendChild(marker)
  })

  upgradeIndexToV2(liveSiteDir)
  await triggerUpdateCheck(page)
  await waitForWaitingWorker(page)
  await page.waitForTimeout(500)
  await expect(toast(page)).toHaveCount(0)
  await page.evaluate(() => {
    document.getElementById('pwa-drag-marker')?.remove()
  })
  await expect(toast(page)).toContainText('有新版本')
})

test('正在翻页时先不出，翻完再出', async ({ context }) => {
  const { page } = await openLoggedInPage(context)
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  await page.evaluate(() => {
    const pages = document.createElement('div')
    pages.id = 'pwa-moving-marker'
    pages.className = 'hd-pages'
    pages.setAttribute('data-moving', 'slide')
    document.body.appendChild(pages)
  })

  upgradeIndexToV2(liveSiteDir)
  await triggerUpdateCheck(page)
  await waitForWaitingWorker(page)
  await page.waitForTimeout(500)
  await expect(toast(page)).toHaveCount(0)
  await page.evaluate(() => {
    document.getElementById('pwa-moving-marker')?.removeAttribute('data-moving')
  })
  await expect(toast(page)).toContainText('有新版本')
})

test('从后台回来：不到 30 分钟不查，超过 30 分钟才查并提示', async ({
  context,
}) => {
  const page = await context.newPage()
  await page.clock.install({ time: new Date('2026-10-20T08:00:00+08:00') })
  await page.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  upgradeIndexToV2(liveSiteDir)

  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(500)
  await expect(toast(page)).toHaveCount(0)

  await page.clock.fastForward(31 * 60 * 1000)
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(toast(page)).toContainText('有新版本', { timeout: 15000 })
})

test('查新版本失败不报错，下一次还能再查', async ({ context }) => {
  const page = await context.newPage()
  await page.clock.install({ time: new Date('2026-10-20T08:00:00+08:00') })
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })

  server?.setFailSw(true)
  const before = server?.swRequests() ?? 0
  await page.clock.fastForward(31 * 60 * 1000)
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect
    .poll(() => server?.swRequests() ?? 0, { timeout: 10000 })
    .toBeGreaterThan(before)
  await expect(toast(page)).toHaveCount(0)
  expect(pageErrors).toEqual([])

  server?.setFailSw(false)
  upgradeIndexToV2(liveSiteDir)
  await page.clock.fastForward(31 * 60 * 1000)
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(toast(page)).toContainText('有新版本', { timeout: 15000 })
})

test('预存的 JS 被换成 HTML、index.html 还是旧版：新版装不上，旧版照常能用', async ({
  context,
}) => {
  const page = await context.newPage()
  await page.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })

  // 情况一：预存的 JS 被换成 HTML。
  const jsEntry = readPrecacheManifest(
    readFileSync(join(liveSiteDir, 'sw.js'), 'utf8'),
  ).find((entry) => entry.url.startsWith('assets/index-') && entry.url.endsWith('.js'))
  expect(jsEntry).toBeTruthy()
  if (!jsEntry) return
  const jsFile = join(liveSiteDir, jsEntry.url)
  const realJs = readFileSync(jsFile)
  const swFile = join(liveSiteDir, 'sw.js')
  const sw = readFileSync(swFile, 'utf8')
  const entries1 = readPrecacheManifest(sw)
  const target1 = entries1.find((entry) => entry.url === jsEntry.url)
  if (!target1) throw new Error('找不到要改的 JS 清单项')
  target1.revision = 'swap-js-html'
  writeFileSync(swFile, `${writePrecacheManifest(sw, entries1)}\n// bad-js\n`)
  writeFileSync(jsFile, '<!doctype html><html><body>坏掉的 JS</body></html>')
  server?.resetLogs()
  await triggerUpdateCheck(page)
  const jsPath = `/${jsEntry.url}`
  await expect
    .poll(() => (server?.paths() ?? []).includes(jsPath), { timeout: 10000 })
    .toBe(true)
  await page.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    return Boolean(registration) && !registration?.installing && !registration?.waiting
  }, null, { timeout: 15000 })
  await page.waitForTimeout(500)
  await expect(toast(page)).toHaveCount(0)
  await context.setOffline(true)
  let response = await page.goto(`${serverUrl()}/`, {
    waitUntil: 'domcontentloaded',
    timeout: 15000,
  })
  expect(response?.status()).toBe(200)
  await expect(page.locator('#root .hd-paper').first()).toBeVisible({
    timeout: 15000,
  })
  expect(
    await page.evaluate(
      () =>
        document
          .querySelector('meta[name="pwa-test-version"]')
          ?.getAttribute('content') ?? null,
    ),
  ).toBeNull()
  await context.setOffline(false)

  // 还原现场，再试情况二：index.html 是旧版，但新版清单要新内容。
  writeFileSync(jsFile, realJs)
  rmSync(liveSiteDir, { recursive: true, force: true })
  cpSync(baseSiteDir, liveSiteDir, { recursive: true })
  const indexFile = join(liveSiteDir, 'index.html')
  const oldIndex = readFileSync(indexFile)
  // 先让 v2 的 index.html 进清单，再把服务器上的 index.html 换回旧版。
  upgradeIndexToV2(liveSiteDir)
  writeFileSync(indexFile, oldIndex)
  // 重新打开一页，确保由旧版控制器发起更新检查。
  const page2 = await context.newPage()
  await page2.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(page2)
  await expect(page2.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  server?.resetLogs()
  await triggerUpdateCheck(page2)
  await expect
    .poll(() => (server?.paths() ?? []).includes('/index.html'), {
      timeout: 10000,
    })
    .toBe(true)
  await page2.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    return Boolean(registration) && !registration?.installing && !registration?.waiting
  }, null, { timeout: 15000 })
  await page2.waitForTimeout(500)
  await expect(toast(page2)).toHaveCount(0)
  await context.setOffline(true)
  response = await page2.goto(`${serverUrl()}/`, {
    waitUntil: 'domcontentloaded',
    timeout: 15000,
  })
  expect(response?.status()).toBe(200)
  await expect(page2.locator('#root .hd-paper').first()).toBeVisible({
    timeout: 15000,
  })
  expect(
    await page2.evaluate(
      () =>
        document
          .querySelector('meta[name="pwa-test-version"]')
          ?.getAttribute('content') ?? null,
    ),
  ).toBeNull()
  await context.setOffline(false)
})

test('没装离线外壳时，懒加载页下载不到会出错误提示，重试能好，切走会清掉', async ({
  browser,
}) => {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  const page = await context.newPage()
  try {
    await page.goto(`${serverUrl()}/`, { waitUntil: 'load' })
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })

    const cases = [
      { path: '/calendar', ready: page.locator('.hd-cal') },
      {
        path: '/settings/push',
        ready: page.getByRole('heading', { name: '微信推送', level: 1 }),
      },
      {
        path: '/settings/holidays',
        ready: page.getByRole('heading', { name: '放假标记', level: 1 }),
      },
      {
        path: '/settings/install',
        ready: page.getByRole('heading', { name: '添加到桌面', level: 1 }),
      },
      {
        path: '/design',
        ready: page.getByRole('heading', {
          name: '小日子 · 组件展示页',
          level: 1,
        }),
      },
    ]
    for (const item of cases) {
      await context.setOffline(true)
      await navigateInApp(page, item.path)
      const retry = page.getByRole('button', { name: '重试' })
      await expect(
        page.getByText('加载失败，请稍后重试', { exact: true }),
        item.path,
      ).toBeVisible({ timeout: 15000 })
      await expect(retry, item.path).toBeVisible()

      if (item.path === '/settings/holidays') {
        // 切到别的页面，出错的样子要清掉。
        await navigateInApp(page, '/settings/appearance')
        await expect(
          page.getByRole('heading', { name: '外观', level: 1 }),
        ).toBeVisible({ timeout: 15000 })
        await expect(page.getByText('加载失败，请稍后重试', { exact: true })).toHaveCount(0)
        await expect(retry).toHaveCount(0)
        await navigateInApp(page, item.path)
        await expect(
          page.getByText('加载失败，请稍后重试', { exact: true }),
        ).toBeVisible({ timeout: 15000 })
      }

      await context.setOffline(false)
      await retry.click()
      await expect(item.ready, item.path).toBeVisible({ timeout: 15000 })
    }
  } finally {
    await context.close()
  }
})

test('服务器给 JS 回 HTML 时不当成脚本、不存起来，恢复后点重试能打开', async ({
  context,
}) => {
  const { page } = await openLoggedInPage(context)
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })

  const designFile = readdirSync(join(liveSiteDir, 'assets')).find(
    (name) => name.startsWith('DesignPage-') && name.endsWith('.js'),
  )
  expect(designFile).toBeTruthy()
  if (!designFile) return
  const designPath = join(liveSiteDir, 'assets', designFile)
  const designBody = readFileSync(designPath)
  // 服务器找不到文件时会按单页回落，用 200 回 index.html。
  rmSync(designPath)
  server?.resetLogs()

  await navigateInApp(page, '/design')
  await expect(
    page.getByText('加载失败，请稍后重试', { exact: true }),
  ).toBeVisible({ timeout: 15000 })
  const retry = page.getByRole('button', { name: '重试' })
  await expect(retry).toBeVisible()

  const cachedUrls = await page.evaluate(async () => {
    const urls: string[] = []
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) urls.push(request.url)
    }
    return urls
  })
  expect(
    cachedUrls.some(
      (url) => new URL(url).pathname === `/assets/${designFile}`,
    ),
  ).toBe(false)
  expect(
    (server?.paths() ?? []).filter(
      (path) => path === `/assets/${designFile}`,
    ).length,
  ).toBeGreaterThanOrEqual(1)

  writeFileSync(designPath, designBody)
  server?.resetLogs()
  await retry.click()
  await expect(
    page.getByRole('heading', { name: '小日子 · 组件展示页', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  expect(
    (server?.paths() ?? []).filter(
      (path) => path === `/assets/${designFile}`,
    ).length,
  ).toBeGreaterThanOrEqual(1)
})

test('换到新版后，另一个旧标签页联网、断网都能打开还没加载过的页面', async ({
  context,
}) => {
  const pageA = await context.newPage()
  await pageA.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageA)
  await expect(pageA.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })

  let onlineLoads = 0
  const pageOnline = await context.newPage()
  pageOnline.on('load', () => {
    onlineLoads += 1
  })
  await pageOnline.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageOnline)
  await expect(
    pageOnline.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await pageOnline.evaluate(() => {
    ;(window as unknown as { __oldOnlineStay?: number }).__oldOnlineStay = 1
  })
  const onlineLoadsBefore = onlineLoads

  let offlineLoads = 0
  const pageOffline = await context.newPage()
  pageOffline.on('load', () => {
    offlineLoads += 1
  })
  await pageOffline.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageOffline)
  await expect(
    pageOffline.getByRole('heading', { name: '今天', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await pageOffline.evaluate(() => {
    ;(window as unknown as { __oldOfflineStay?: number }).__oldOfflineStay = 1
  })
  const offlineLoadsBefore = offlineLoads

  const oldAssets = assetNames(baseSiteDir)
  const oldMain = assetPath(baseSiteDir, 'index-')
  const oldCalendar = assetPath(baseSiteDir, 'CalendarPage-')
  const oldHoliday = assetPath(baseSiteDir, 'HolidayMarkPage-')
  const oldCalendarName = oldCalendar.slice(join(baseSiteDir, 'assets').length + 1)
  const oldHolidayName = oldHoliday.slice(join(baseSiteDir, 'assets').length + 1)

  installSiteVersion(liveSiteDir, '2')
  const newAssets = assetNames(liveSiteDir)
  expect(newAssets.some((name) => oldAssets.includes(name))).toBe(false)
  const newMain = assetPath(liveSiteDir, 'index-')
  const newCalendar = assetPath(liveSiteDir, 'CalendarPage-')
  expect(readFileSync(newMain).equals(readFileSync(oldMain))).toBe(false)
  expect(readFileSync(newCalendar).equals(readFileSync(oldCalendar))).toBe(false)

  await triggerUpdateCheck(pageA)
  await waitForWaitingWorker(pageA)
  await expect(toast(pageA)).toContainText('有新版本')
  await toast(pageA).getByRole('button', { name: '刷新' }).click()
  await pageA.waitForFunction(
    () =>
      document
        .querySelector('meta[name="pwa-test-version"]')
        ?.getAttribute('content') === '2',
    null,
    { timeout: 15000 },
  )
  await expect(pageA.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })

  // 两个旧标签页都没有自己刷新。
  expect(
    await pageOnline.evaluate(
      () =>
        (window as unknown as { __oldOnlineStay?: number }).__oldOnlineStay ?? 0,
    ),
  ).toBe(1)
  expect(
    await pageOffline.evaluate(
      () =>
        (window as unknown as { __oldOfflineStay?: number }).__oldOfflineStay ??
        0,
    ),
  ).toBe(1)

  const backupUrls = await pageOnline.evaluate(async () => {
    if (!(await caches.has('xiaorizi-prev-assets'))) return []
    const cache = await caches.open('xiaorizi-prev-assets')
    return (await cache.keys()).map((request) => new URL(request.url).pathname)
  })
  expect(backupUrls).toContain(`/assets/${oldCalendarName}`)
  expect(backupUrls).toContain(`/assets/${oldHolidayName}`)

  // 联网：日历和放假标记都从上一版文件里拿，服务器并没有旧版文件。
  server?.resetLogs()
  await navigateInApp(pageOnline, '/calendar')
  await expect(pageOnline.locator('.hd-cal')).toBeVisible({ timeout: 15000 })
  const onlineResources = await pageOnline.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((entry) => new URL(entry.name).pathname),
  )
  expect(onlineResources).toContain(`/assets/${oldCalendarName}`)
  expect(server?.paths() ?? []).not.toContain(`/assets/${oldCalendarName}`)

  await navigateInApp(pageOnline, '/settings/holidays')
  await expect(
    pageOnline.getByRole('heading', { name: '放假标记', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  expect(
    await pageOnline.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .map((entry) => new URL(entry.name).pathname),
    ),
  ).toContain(`/assets/${oldHolidayName}`)

  // 断网：另一页的日历和添加到桌面也能打开。
  await context.setOffline(true)
  await navigateInApp(pageOffline, '/calendar')
  await expect(pageOffline.locator('.hd-cal')).toBeVisible({ timeout: 15000 })
  await navigateInApp(pageOffline, '/settings/install')
  await expect(
    pageOffline.getByRole('heading', { name: '添加到桌面', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await context.setOffline(false)

  expect(onlineLoads).toBe(onlineLoadsBefore)
  expect(offlineLoads).toBe(offlineLoadsBefore)
})

test('连着换 B、C 两版：只留上一版，旧版页面还能用上一版的文件', async ({
  context,
}) => {
  const pageA = await context.newPage()
  await pageA.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageA)
  await expect(pageA.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })

  const aAssets = assetNames(baseSiteDir)
  const aCalendarName = assetPath(baseSiteDir, 'CalendarPage-').split('/').pop()
  installSiteVersion(liveSiteDir, '2')
  const bAssets = assetNames(liveSiteDir)
  const bMain = assetPath(liveSiteDir, 'index-')
  const bCalendar = assetPath(liveSiteDir, 'CalendarPage-')
  const bCalendarName = bCalendar.split('/').pop()
  const bCalendarBody = readFileSync(bCalendar)
  expect(bAssets.some((name) => aAssets.includes(name))).toBe(false)

  await triggerUpdateCheck(pageA)
  await waitForWaitingWorker(pageA)
  await expect(toast(pageA)).toContainText('有新版本')
  await toast(pageA).getByRole('button', { name: '刷新' }).click()
  await pageA.waitForFunction(
    () =>
      document
        .querySelector('meta[name="pwa-test-version"]')
        ?.getAttribute('content') === '2',
    null,
    { timeout: 15000 },
  )
  await expect(pageA.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })

  let pageBLoads = 0
  const pageB = await context.newPage()
  pageB.on('load', () => {
    pageBLoads += 1
  })
  await pageB.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageB)
  await expect(pageB.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  expect(
    await pageB.evaluate(
      () =>
        document
          .querySelector('meta[name="pwa-test-version"]')
          ?.getAttribute('content') ?? null,
    ),
  ).toBe('2')
  await pageB.evaluate(() => {
    ;(window as unknown as { __pageBStay?: number }).__pageBStay = 1
  })
  const pageBLoadsBefore = pageBLoads

  installSiteVersion(liveSiteDir, '3')
  const cAssets = assetNames(liveSiteDir)
  const cCalendar = assetPath(liveSiteDir, 'CalendarPage-')
  const cCalendarName = cCalendar.split('/').pop()
  expect(cAssets.some((name) => bAssets.includes(name))).toBe(false)
  expect(cCalendarName).not.toBe(bCalendarName)
  expect(readFileSync(cCalendar).equals(bCalendarBody)).toBe(false)

  await triggerUpdateCheck(pageA)
  await waitForWaitingWorker(pageA)
  await expect(toast(pageA)).toContainText('有新版本')
  await expect(toast(pageB)).toContainText('有新版本')
  await toast(pageA).getByRole('button', { name: '刷新' }).click()
  await pageA.waitForFunction(
    () =>
      document
        .querySelector('meta[name="pwa-test-version"]')
        ?.getAttribute('content') === '3',
    null,
    { timeout: 15000 },
  )

  // 备份缓存里只剩 B（以及正在装的 C），A 的文件已经删掉。
  const backupUrls = await pageA.evaluate(async () => {
    if (!(await caches.has('xiaorizi-prev-assets'))) return []
    const cache = await caches.open('xiaorizi-prev-assets')
    return (await cache.keys()).map((request) => new URL(request.url).pathname)
  })
  expect(backupUrls).toContain(`/assets/${bCalendarName}`)
  expect(
    backupUrls.some((pathname) =>
      aAssets.some((name) => pathname === `/assets/${name}`),
    ),
  ).toBe(false)

  // 页 B 停在旧版，断网还能用 B 自己的文件打开没加载过的日历。
  expect(
    await pageB.evaluate(
      () =>
        document
          .querySelector('meta[name="pwa-test-version"]')
          ?.getAttribute('content') ?? null,
    ),
  ).toBe('2')
  expect(
    await pageB.evaluate(
      () =>
        (window as unknown as { __pageBStay?: number }).__pageBStay ?? 0,
    ),
  ).toBe(1)
  await context.setOffline(true)
  await navigateInApp(pageB, '/calendar')
  await expect(pageB.locator('.hd-cal')).toBeVisible({ timeout: 15000 })
  expect(
    await pageB.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .map((entry) => new URL(entry.name).pathname),
    ),
  ).toContain(`/assets/${bCalendarName}`)
  await context.setOffline(false)

  expect(pageBLoads).toBe(pageBLoadsBefore)
  expect(existsSync(bMain)).toBe(false)
  expect(existsSync(cCalendar)).toBe(true)
  expect(aCalendarName).toBeTruthy()
})

test('备份写到一半失败：重试一次仍失败就删临时缓存，旧备份原样留着，照样换新版', async ({
  context,
}) => {
  const page = await context.newPage()
  await page.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })

  // 旧备份和上次没删掉的临时缓存。
  await page.evaluate(async () => {
    const backup = await caches.open('xiaorizi-prev-assets')
    await backup.put(
      '/assets/old-backup.js',
      new Response('old-backup-body', {
        headers: { 'content-type': 'text/javascript' },
      }),
    )
    const temp = await caches.open('xiaorizi-prev-assets-tmp')
    await temp.put(
      '/assets/stale-temp.js',
      new Response('stale-temp-body', {
        headers: { 'content-type': 'text/javascript' },
      }),
    )
  })

  // 每一轮往临时缓存写第 2 个资源时都失败，两次都没做成。
  await page.evaluate(() => {
    const names = new WeakMap<Cache, string>()
    const originalOpen = CacheStorage.prototype.open
    CacheStorage.prototype.open = function (this: CacheStorage, name: string) {
      return originalOpen.call(this, name).then((cache) => {
        names.set(cache, name)
        return cache
      })
    } as typeof CacheStorage.prototype.open
    const originalPut = Cache.prototype.put
    let tempPuts = 0
    Cache.prototype.put = function (this: Cache, request, response) {
      if (names.get(this) === 'xiaorizi-prev-assets-tmp') {
        tempPuts += 1
        sessionStorage.setItem('__pwaTempPuts', String(tempPuts))
        if (tempPuts % 2 === 0) {
          return Promise.reject(new DOMException('满了', 'QuotaExceededError'))
        }
      }
      return originalPut.call(this, request, response)
    } as typeof Cache.prototype.put
  })

  upgradeIndexToV2(liveSiteDir)
  await triggerUpdateCheck(page)
  await waitForWaitingWorker(page)
  await expect(toast(page)).toContainText('有新版本')
  await toast(page).getByRole('button', { name: '刷新' }).click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('meta[name="pwa-test-version"]')
        ?.getAttribute('content') === '2',
    null,
    { timeout: 15000 },
  )

  const state = await page.evaluate(async () => {
    const backup = await caches.open('xiaorizi-prev-assets')
    const entries: Array<{ path: string; body: string }> = []
    for (const request of await backup.keys()) {
      const response = await backup.match(request)
      entries.push({
        path: new URL(request.url).pathname,
        body: response ? await response.text() : '',
      })
    }
    return {
      names: await caches.keys(),
      entries,
      hasTemp: await caches.has('xiaorizi-prev-assets-tmp'),
      tempPuts: Number(sessionStorage.getItem('__pwaTempPuts') ?? '0'),
    }
  })
  expect(state.hasTemp).toBe(false)
  expect(state.names).not.toContain('xiaorizi-prev-assets-tmp')
  expect(state.tempPuts).toBeGreaterThanOrEqual(4)
  expect(state.entries).toEqual([
    { path: '/assets/old-backup.js', body: 'old-backup-body' },
  ])
})

test('备份写到一半失败一次：重试一次就成功，旧备份被完整换掉', async ({
  context,
}) => {
  const page = await context.newPage()
  await page.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  const oldCalendarName = assetPath(baseSiteDir, 'CalendarPage-')
    .split('/')
    .pop()
  await page.evaluate(async () => {
    const backup = await caches.open('xiaorizi-prev-assets')
    await backup.put(
      '/assets/old-seed.js',
      new Response('old-seed-body', {
        headers: { 'content-type': 'text/javascript' },
      }),
    )
  })
  await page.evaluate(() => {
    const names = new WeakMap<Cache, string>()
    const originalOpen = CacheStorage.prototype.open
    CacheStorage.prototype.open = function (this: CacheStorage, name: string) {
      return originalOpen.call(this, name).then((cache) => {
        names.set(cache, name)
        return cache
      })
    } as typeof CacheStorage.prototype.open
    const originalPut = Cache.prototype.put
    let tempPuts = 0
    Cache.prototype.put = function (this: Cache, request, response) {
      if (names.get(this) === 'xiaorizi-prev-assets-tmp') {
        tempPuts += 1
        sessionStorage.setItem('__pwaRetryPuts', String(tempPuts))
        if (tempPuts === 1) {
          return Promise.reject(new DOMException('满了', 'QuotaExceededError'))
        }
      }
      return originalPut.call(this, request, response)
    } as typeof Cache.prototype.put
  })

  installSiteVersion(liveSiteDir, '2')
  await triggerUpdateCheck(page)
  await waitForWaitingWorker(page)
  await expect(toast(page)).toContainText('有新版本')
  await toast(page).getByRole('button', { name: '刷新' }).click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('meta[name="pwa-test-version"]')
        ?.getAttribute('content') === '2',
    null,
    { timeout: 15000 },
  )
  const state = await page.evaluate(async () => {
    const backup = await caches.open('xiaorizi-prev-assets')
    return {
      backupPaths: (await backup.keys()).map(
        (request) => new URL(request.url).pathname,
      ),
      hasTemp: await caches.has('xiaorizi-prev-assets-tmp'),
      tempPuts: Number(sessionStorage.getItem('__pwaRetryPuts') ?? '0'),
    }
  })
  expect(state.hasTemp).toBe(false)
  expect(state.backupPaths).toContain(`/assets/${oldCalendarName}`)
  expect(state.backupPaths).not.toContain('/assets/old-seed.js')
  expect(state.tempPuts).toBeGreaterThan(1)
})

test('两个标签页同时点刷新：只做一份完整备份，另一个等它做完直接用', async ({
  context,
}) => {
  const pageA = await context.newPage()
  await pageA.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageA)
  await expect(pageA.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  const pageB = await context.newPage()
  await pageB.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageB)
  await expect(pageB.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })

  const oldCalendarName = assetPath(baseSiteDir, 'CalendarPage-')
    .split('/')
    .pop()
  const oldHolidayName = assetPath(baseSiteDir, 'HolidayMarkPage-')
    .split('/')
    .pop()

  const instrument = async (page: Page, slowFirstPut: boolean): Promise<void> => {
    await page.evaluate((slow) => {
      const names = new WeakMap<Cache, string>()
      const originalOpen = CacheStorage.prototype.open
      CacheStorage.prototype.open = function (this: CacheStorage, name: string) {
        return originalOpen.call(this, name).then((cache) => {
          names.set(cache, name)
          return cache
        })
      } as typeof CacheStorage.prototype.open
      const log = (event: string): void => {
        const current = JSON.parse(
          localStorage.getItem('__pwaConcurrentLog') ?? '[]',
        ) as string[]
        current.push(event)
        localStorage.setItem('__pwaConcurrentLog', JSON.stringify(current))
      }
      const originalPut = Cache.prototype.put
      let delayed = false
      Cache.prototype.put = async function (
        this: Cache,
        request,
        response,
      ) {
        const name = names.get(this) ?? ''
        if (name === 'xiaorizi-prev-assets-tmp') {
          log(`put:${name}`)
          if (slow && !delayed) {
            delayed = true
            await new Promise((resolve) => setTimeout(resolve, 600))
          }
        }
        return originalPut.call(this, request, response)
      } as typeof Cache.prototype.put
      const originalDelete = CacheStorage.prototype.delete
      CacheStorage.prototype.delete = function (this: CacheStorage, name: string) {
        if (name.startsWith('xiaorizi-prev-assets-tmp')) log(`delete:${name}`)
        return originalDelete.call(this, name)
      } as typeof CacheStorage.prototype.delete
    }, slowFirstPut)
  }
  await instrument(pageA, true)
  await instrument(pageB, false)

  installSiteVersion(liveSiteDir, '2')
  await triggerUpdateCheck(pageA)
  await waitForWaitingWorker(pageA)
  await expect(toast(pageA)).toContainText('有新版本')
  await expect(toast(pageB)).toContainText('有新版本')

  await toast(pageA).getByRole('button', { name: '刷新' }).click()
  await expect
    .poll(() =>
      pageB.evaluate(() =>
        (localStorage.getItem('__pwaConcurrentLog') ?? '').includes(
          'put:xiaorizi-prev-assets-tmp',
        ),
      ),
    )
    .toBe(true)
  await toast(pageB).getByRole('button', { name: '刷新' }).click()
  for (const page of [pageA, pageB]) {
    await page.waitForFunction(
      () =>
        document
          .querySelector('meta[name="pwa-test-version"]')
          ?.getAttribute('content') === '2',
      null,
      { timeout: 15000 },
    )
  }

  const state = await pageA.evaluate(async () => {
    const backup = await caches.open('xiaorizi-prev-assets')
    const backupPaths = (await backup.keys()).map(
      (request) => new URL(request.url).pathname,
    )
    return {
      names: await caches.keys(),
      backupPaths,
      log: JSON.parse(localStorage.getItem('__pwaConcurrentLog') ?? '[]') as string[],
    }
  })
  expect(state.names.some((name) => name.startsWith('xiaorizi-prev-assets-tmp'))).toBe(false)
  expect(state.backupPaths).toContain(`/assets/${oldCalendarName}`)
  expect(state.backupPaths).toContain(`/assets/${oldHolidayName}`)
  const tempPuts = state.log.filter(
    (event) => event === 'put:xiaorizi-prev-assets-tmp',
  ).length
  expect(tempPuts).toBe(state.backupPaths.length)
  expect(
    state.log.filter(
      (event) => event === 'delete:xiaorizi-prev-assets-tmp',
    ),
  ).toHaveLength(1)
})

test('两个标签页同时刷新、一个备份写到一半失败：另一个仍备份完整，两边都换成新版', async ({
  context,
}) => {
  const pageA = await context.newPage()
  await pageA.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageA)
  await expect(pageA.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  const pageB = await context.newPage()
  await pageB.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageB)
  await expect(pageB.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  const oldCalendarName = assetPath(baseSiteDir, 'CalendarPage-')
    .split('/')
    .pop()

  await pageA.evaluate(() => {
    const names = new WeakMap<Cache, string>()
    const originalOpen = CacheStorage.prototype.open
    CacheStorage.prototype.open = function (this: CacheStorage, name: string) {
      return originalOpen.call(this, name).then((cache) => {
        names.set(cache, name)
        return cache
      })
    } as typeof CacheStorage.prototype.open
    const originalPut = Cache.prototype.put
    let failures = 0
    Cache.prototype.put = async function (this: Cache, request, response) {
      if (names.get(this) === 'xiaorizi-prev-assets-tmp') {
        failures += 1
        sessionStorage.setItem('__pwaFailCount', String(failures))
        if (failures === 1) {
          localStorage.setItem('__pwaFailStarted', '1')
          await new Promise((resolve) => setTimeout(resolve, 600))
        }
        throw new DOMException('满了', 'QuotaExceededError')
      }
      return originalPut.call(this, request, response)
    } as typeof Cache.prototype.put
  })

  installSiteVersion(liveSiteDir, '2')
  await triggerUpdateCheck(pageA)
  await waitForWaitingWorker(pageA)
  await expect(toast(pageA)).toContainText('有新版本')
  await expect(toast(pageB)).toContainText('有新版本')

  await toast(pageA).getByRole('button', { name: '刷新' }).click()
  await expect
    .poll(() =>
      pageB.evaluate(() => localStorage.getItem('__pwaFailStarted')),
    )
    .toBe('1')
  await toast(pageB).getByRole('button', { name: '刷新' }).click()
  for (const page of [pageA, pageB]) {
    await page.waitForFunction(
      () =>
        document
          .querySelector('meta[name="pwa-test-version"]')
          ?.getAttribute('content') === '2',
      null,
      { timeout: 15000 },
    )
  }
  const state = await pageB.evaluate(async () => {
    const backup = await caches.open('xiaorizi-prev-assets')
    return {
      names: await caches.keys(),
      backupPaths: (await backup.keys()).map(
        (request) => new URL(request.url).pathname,
      ),
    }
  })
  expect(
    state.names.some((name) => name.startsWith('xiaorizi-prev-assets-tmp')),
  ).toBe(false)
  expect(state.backupPaths).toContain(`/assets/${oldCalendarName}`)
  expect(
    await pageA.evaluate(() =>
      Number(sessionStorage.getItem('__pwaFailCount') ?? '0'),
    ),
  ).toBeGreaterThanOrEqual(2)
})

test('备份写到一半关掉标签页：旧备份还在，下次刷新先清掉残留临时缓存再完整备份', async ({
  context,
}) => {
  const pageKeep = await context.newPage()
  await pageKeep.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageKeep)
  await expect(pageKeep.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  const pageA = await context.newPage()
  await pageA.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageA)
  await expect(pageA.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  const oldCalendarName = assetPath(baseSiteDir, 'CalendarPage-')
    .split('/')
    .pop()
  await pageA.evaluate(async () => {
    const backup = await caches.open('xiaorizi-prev-assets')
    await backup.put(
      '/assets/old-backup.js',
      new Response('old-backup-body', {
        headers: { 'content-type': 'text/javascript' },
      }),
    )
  })
  await pageA.evaluate(() => {
    const names = new WeakMap<Cache, string>()
    const originalOpen = CacheStorage.prototype.open
    CacheStorage.prototype.open = function (this: CacheStorage, name: string) {
      return originalOpen.call(this, name).then((cache) => {
        names.set(cache, name)
        return cache
      })
    } as typeof CacheStorage.prototype.open
    const originalPut = Cache.prototype.put
    let tempPuts = 0
    Cache.prototype.put = function (this: Cache, request, response) {
      if (names.get(this) === 'xiaorizi-prev-assets-tmp') {
        tempPuts += 1
        if (tempPuts === 2) {
          localStorage.setItem('__pwaMidWrite', '1')
          return new Promise(() => undefined)
        }
      }
      return originalPut.call(this, request, response)
    } as typeof Cache.prototype.put
  })

  installSiteVersion(liveSiteDir, '2')
  await triggerUpdateCheck(pageA)
  await waitForWaitingWorker(pageA)
  await expect(toast(pageA)).toContainText('有新版本')
  await toast(pageA).getByRole('button', { name: '刷新' }).click()
  await expect
    .poll(() =>
      pageA.evaluate(() => localStorage.getItem('__pwaMidWrite')),
    )
    .toBe('1')
  await pageA.close()

  const pageC = await context.newPage()
  await pageC.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(pageC)
  await expect(pageC.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })
  const before = await pageC.evaluate(async () => {
    const backup = await caches.open('xiaorizi-prev-assets')
    return {
      backupPaths: (await backup.keys()).map(
        (request) => new URL(request.url).pathname,
      ),
    }
  })
  // 旧备份没有被写到一半的临时缓存动过（WebKit 关页时也可能顺手丢掉临时缓存）。
  expect(before.backupPaths).toEqual(['/assets/old-backup.js'])

  await expect(toast(pageC)).toContainText('有新版本')
  await toast(pageC).getByRole('button', { name: '刷新' }).click()
  await pageC.waitForFunction(
    () =>
      document
        .querySelector('meta[name="pwa-test-version"]')
        ?.getAttribute('content') === '2',
    null,
    { timeout: 15000 },
  )
  const after = await pageC.evaluate(async () => {
    const backup = await caches.open('xiaorizi-prev-assets')
    return {
      names: await caches.keys(),
      backupPaths: (await backup.keys()).map(
        (request) => new URL(request.url).pathname,
      ),
    }
  })
  expect(
    after.names.some((name) => name.startsWith('xiaorizi-prev-assets-tmp')),
  ).toBe(false)
  expect(after.backupPaths).toContain(`/assets/${oldCalendarName}`)
  expect(after.backupPaths).not.toContain('/assets/old-backup.js')
})

test('换新版：先清掉上次临时缓存，临时缓存不当备份或预存，旧备份被整份换掉', async ({
  context,
}) => {
  const page = await context.newPage()
  await page.goto(`${serverUrl()}/`, { waitUntil: 'load' })
  await waitForServiceWorker(page)
  await expect(page.getByRole('heading', { name: '今天', level: 1 })).toBeVisible({
    timeout: 15000,
  })

  const oldCalendarName = assetPath(baseSiteDir, 'CalendarPage-')
    .split('/')
    .pop()
  // 旧备份里有上一版留下的条目；临时缓存里有上次没删掉的垃圾。
  await page.evaluate(async () => {
    const backup = await caches.open('xiaorizi-prev-assets')
    await backup.put(
      '/assets/old-seed.js',
      new Response('old-seed-body', {
        headers: { 'content-type': 'text/javascript' },
      }),
    )
    const temp = await caches.open('xiaorizi-prev-assets-tmp')
    await temp.put(
      '/assets/leftover-temp.js',
      new Response('leftover-temp-body', {
        headers: { 'content-type': 'text/javascript' },
      }),
    )
  })

  await page.evaluate(() => {
    const events: string[] = []
    const save = (): void => {
      sessionStorage.setItem('__pwaCacheLog', JSON.stringify(events))
    }
    const names = new WeakMap<Cache, string>()
    const originalOpen = CacheStorage.prototype.open
    CacheStorage.prototype.open = function (this: CacheStorage, name: string) {
      return originalOpen.call(this, name).then((cache) => {
        names.set(cache, name)
        return cache
      })
    } as typeof CacheStorage.prototype.open
    const originalPut = Cache.prototype.put
    Cache.prototype.put = function (this: Cache, request, response) {
      events.push(`put:${names.get(this) ?? ''}`)
      save()
      return originalPut.call(this, request, response)
    } as typeof Cache.prototype.put
    const originalDelete = CacheStorage.prototype.delete
    CacheStorage.prototype.delete = function (this: CacheStorage, name: string) {
      events.push(`delete:${name}`)
      save()
      return originalDelete.call(this, name)
    } as typeof CacheStorage.prototype.delete
  })

  installSiteVersion(liveSiteDir, '2')
  await triggerUpdateCheck(page)
  await waitForWaitingWorker(page)
  await expect(toast(page)).toContainText('有新版本')
  await toast(page).getByRole('button', { name: '刷新' }).click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('meta[name="pwa-test-version"]')
        ?.getAttribute('content') === '2',
    null,
    { timeout: 15000 },
  )

  const state = await page.evaluate(async () => {
    const backup = await caches.open('xiaorizi-prev-assets')
    const backupPaths = (await backup.keys()).map(
      (request) => new URL(request.url).pathname,
    )
    return {
      names: await caches.keys(),
      backupPaths,
      hasTemp: await caches.has('xiaorizi-prev-assets-tmp'),
      log: JSON.parse(
        sessionStorage.getItem('__pwaCacheLog') ?? '[]',
      ) as string[],
    }
  })
  expect(state.hasTemp).toBe(false)
  expect(state.names).not.toContain('xiaorizi-prev-assets-tmp')
  expect(state.backupPaths).toContain(`/assets/${oldCalendarName}`)
  expect(state.backupPaths).not.toContain('/assets/old-seed.js')
  expect(state.backupPaths).not.toContain('/assets/leftover-temp.js')
  expect(
    state.backupPaths.some((path) =>
      path.startsWith('/assets/leftover-temp'),
    ),
  ).toBe(false)
  const tempPuts = state.log.filter(
    (event) => event === 'put:xiaorizi-prev-assets-tmp',
  )
  expect(tempPuts.length).toBeGreaterThan(0)
  expect(state.backupPaths).toHaveLength(tempPuts.length)
  expect(
    state.log.filter((event) => event === 'delete:xiaorizi-prev-assets'),
  ).toEqual([])
  expect(
    state.log.filter(
      (event) => event === 'delete:xiaorizi-prev-assets-tmp',
    ),
  ).toHaveLength(2)
})
