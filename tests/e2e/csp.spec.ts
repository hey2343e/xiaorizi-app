/// <reference lib="dom" />
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { build } from 'vite'
import { DEFAULT_EFFECTS } from '../../shared/schemas/index.ts'
import {
  createFakePrefs,
  mockCalendarApi,
  mockPrefsApi,
  mockPushApi,
  trackFlowerImages,
  waitForFlowerImages,
} from './helpers.ts'
import type { FakePrefs } from './helpers.ts'
// scripts/csp.mjs 是纯 JS，没有单独的 .d.mts 类型声明，按约定直接调用。
// @ts-expect-error 纯 JS 模块没有类型声明文件
import { buildCsp } from '../../scripts/csp.mjs'
import { startStaticServer } from './fixtures/static-server.ts'
import type { StaticServer } from './fixtures/static-server.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const EXTERNAL_ORIGIN = 'https://example.invalid'

// 打包后的页面会注册 service worker；这里用 page.route 假接口，
// WebKit 里由 service worker 接管的请求会绕过 page.route，所以这里关掉它。
// service worker 自己的 CSP 检查在 pwa.spec.ts 里做。
test.use({ serviceWorkers: 'block' })
const RECOVERY_CODES = [
  'AAAA-BBBB',
  'CCCC-DDDD',
  'EEEE-FFFF',
  'GGGG-HHHH',
  'JJJJ-KKKK',
  'MMMM-NNNN',
  'PPPP-QQQQ',
  'RRRR-SSSS',
]

interface MockUser {
  username: string
  nickname: string
  role: 'admin' | 'user'
}

const ADMIN: MockUser = {
  username: 'admin',
  nickname: '管理员',
  role: 'admin',
}

interface CspViolation {
  effectiveDirective: string
  violatedDirective: string
  blockedURI: string
  disposition: string
}

interface PageAudit {
  errors: string[]
  violations: () => Promise<CspViolation[]>
  checkClean: () => Promise<void>
}

// 同一个浏览器只打包一次；每个工人用自己的缓存目录和输出目录，互不抢锁。
test.describe.configure({ mode: 'serial' })

let server: StaticServer | null = null
let tempDir = ''

test.beforeAll(async () => {
  // 打包单独给够时间，不占用每条测试的 30 秒。
  test.setTimeout(180000)
  tempDir = mkdtempSync(join(tmpdir(), 'xiaorizi-csp-'))
  const outDir = join(tempDir, 'build')
  const cacheDir = join(tempDir, 'vite-cache')
  // 不要改 process.env.TEMP/TMP：Workbox 依赖的 temp-dir 会把第一次读到的
  // 临时目录缓存在全局，缓存目录被删掉后同一进程里的下一次打包就会失败。
  // 直接调用 Vite 的打包接口，不走命令行，避免多个工人同时打包撞命令锁。
  await build({
    root: ROOT,
    configFile: join(ROOT, 'vite.config.ts'),
    cacheDir,
    logLevel: 'silent',
    build: {
      outDir,
      emptyOutDir: true,
    },
  })
  const siteDir = join(outDir, 'client')
  const indexHtml = readFileSync(join(siteDir, 'index.html'), 'utf8')
  const csp: string = buildCsp(indexHtml)
  server = await startStaticServer({
    siteDir,
    headers: {
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': csp,
    },
  })
})

test.afterAll(async () => {
  if (server !== null) await server.close()
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true })
})

function siteUrl(path: string): string {
  if (server === null) throw new Error('测试服务器还没启动')
  return new URL(path, server.url).href
}

const VIOLATION_LISTENER = (): void => {
  const state = window as unknown as { __cspViolations: CspViolation[] }
  state.__cspViolations = []
  document.addEventListener('securitypolicyviolation', (event) => {
    state.__cspViolations.push({
      effectiveDirective: event.effectiveDirective,
      violatedDirective: event.violatedDirective,
      blockedURI: event.blockedURI,
      disposition: event.disposition,
    })
  })
}

async function readViolations(page: Page): Promise<CspViolation[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __cspViolations?: CspViolation[] })
        .__cspViolations ?? [],
  )
}

async function expectNoViolationsAndErrors(
  page: Page,
  errors: string[],
): Promise<void> {
  const violations = await readViolations(page)
  expect(violations, JSON.stringify(violations)).toEqual([])
  expect(errors, errors.join('\n')).toEqual([])
}

interface PrepareOptions {
  fakePrefs?: FakePrefs
  setupNeeded?: () => boolean
}

async function preparePage(
  page: Page,
  options: PrepareOptions = {},
): Promise<PageAudit> {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(VIOLATION_LISTENER)

  const fakePrefs = options.fakePrefs ?? createFakePrefs()
  const setupNeeded = options.setupNeeded ?? (() => false)
  await mockPrefsApi(page, fakePrefs)
  await mockCalendarApi(page)
  await mockPushApi(page)
  // 普通日历会取经期小花数据；假账号给一份空的 PeriodListResult，免得打到真服务器拿 404。
  await page.route('**/api/period', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ cycles: [], symptoms: [] }),
    }),
  )
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ user: ADMIN, prefs: fakePrefs.authPrefs() }),
    }),
  )
  await page.route('**/api/auth/recovery-codes', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ recoveryCodes: RECOVERY_CODES }),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"remaining":7}',
    })
  })
  await page.route('**/api/auth/password', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"ok":true}',
    }),
  )
  await page.route('**/api/auth/logout', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"ok":true}',
    }),
  )
  await page.route('**/api/auth/login', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: ADMIN,
        prefs: fakePrefs.authPrefs(),
      }),
    }),
  )
  await page.route('**/api/setup**', (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname === '/api/setup/status') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ needed: setupNeeded() }),
      })
    }
    if (
      pathname === '/api/setup' &&
      route.request().method() === 'POST'
    ) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: ADMIN,
          recoveryCodes: RECOVERY_CODES,
          prefs: fakePrefs.authPrefs(),
        }),
      })
    }
    return route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: '{"error":{"code":"NOT_FOUND","message":"接口不存在"}}',
    })
  })

  return {
    errors,
    violations: () => readViolations(page),
    checkClean: () => expectNoViolationsAndErrors(page, errors),
  }
}

function heading(page: Page, name: string | RegExp): Locator {
  return page.getByRole('heading', { name, level: 1 })
}

async function expectImageLoaded(locator: Locator): Promise<void> {
  await expect(locator).toHaveCount(1)
  await expect
    .poll(
      () =>
        locator.evaluate(
          (element) =>
            element instanceof HTMLImageElement &&
            element.complete &&
            element.naturalWidth > 0,
        ),
      { timeout: 10000 },
    )
    .toBe(true)
}

async function expectAllImagesLoaded(
  page: Page,
  minimum = 0,
): Promise<void> {
  const images = page.locator('img')
  const count = await images.count()
  expect(count).toBeGreaterThanOrEqual(minimum)
  if (count === 0) return
  await expect
    .poll(
      () =>
        images.evaluateAll((elements) =>
          elements.every(
            (element) =>
              element instanceof HTMLImageElement &&
              element.complete &&
              element.naturalWidth > 0,
          ),
        ),
      { timeout: 10000 },
    )
    .toBe(true)
}

test('第一次设置和登录正常显示，没有 CSP 违规和报错', async ({ page }) => {
  let setupNeeded = false
  const audit = await preparePage(page, {
    setupNeeded: () => setupNeeded,
  })

  // 先退出登录：起始登录态用 200 返回，避免 /api/auth/me 的 401 进控制台。
  await page.goto(siteUrl('/settings/account'))
  await expect(heading(page, '账号与安全')).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.locator('#root main h1').first()).toContainText('小日子')
  await expect(page.getByRole('button', { name: '登录' })).toBeVisible()

  // 登录。
  await page.getByLabel('用户名').fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await audit.checkClean()

  // 再退出，走第一次设置。
  await page.goto(siteUrl('/settings/account'))
  await expect(heading(page, '账号与安全')).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)
  setupNeeded = true
  // 退出后不要再整页刷新（mock 的 /api/auth/me 还是已登录），用前端路由进 /setup。
  await page.evaluate(() => {
    window.history.pushState({}, '', '/setup')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(page.getByLabel('初始化口令')).toBeVisible({
    timeout: 15000,
  })
  await page.getByLabel('初始化口令').fill('setup-token-for-test')
  await page.getByLabel('用户名').fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('test-password-123')
  await page.getByLabel('再输一遍密码').fill('test-password-123')
  await page.getByRole('button', { name: '创建账号' }).click()
  await expect(
    page.getByRole('heading', { name: '存好这 8 个恢复码' }),
  ).toBeVisible({ timeout: 15000 })
  await page.getByRole('checkbox', { name: '我已经存好了' }).check()
  await page.getByRole('button', { name: '继续' }).click()
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await audit.checkClean()
})

test('打包后的页面正常显示、图片加载出来，没有 CSP 违规和报错', async ({
  page,
}) => {
  await trackFlowerImages(page)
  const audit = await preparePage(page)

  await page.goto(siteUrl('/'))
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })

  // 日历：月、列表、年。
  await page.goto(siteUrl('/calendar'))
  const yearButton = page.getByRole('button', {
    name: /^看 \d{4} 年的年历$/,
  })
  await expect(yearButton).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-cal')).toBeVisible()
  await page
    .getByRole('radiogroup', { name: '看哪种' })
    .getByRole('radio', { name: '列表', exact: true })
    .click()
  // 列表已经真的做出来了：确认列表容器出现，并且空数据时画出空状态而不是加载中或出错。
  await expect(page.locator('.hd-cal.hd-agenda')).toBeVisible()
  await expect(page.getByText('接下来没有安排')).toBeVisible()
  await page
    .getByRole('radiogroup', { name: '看哪种' })
    .getByRole('radio', { name: '月', exact: true })
    .click()
  await expect(yearButton).toBeVisible()
  const yearLabel = (await yearButton.getAttribute('aria-label')) ?? ''
  const year = /(\d{4})/.exec(yearLabel)?.[1]
  expect(year).toBeTruthy()
  await yearButton.click()
  await expect(heading(page, `${year}年`)).toBeVisible({ timeout: 8000 })

  // 外观、消息提醒。
  await page.goto(siteUrl('/settings/appearance'))
  await expect(heading(page, '外观')).toBeVisible({ timeout: 15000 })
  await page.goto(siteUrl('/settings/notifications'))
  await expect(heading(page, '消息提醒')).toBeVisible({ timeout: 15000 })

  // 微信推送：二维码、教程的图。
  await page.evaluate(() => sessionStorage.clear())
  await page.goto(siteUrl('/settings/push/clawbot/bind'))
  await expect(heading(page, '绑定微信')).toBeVisible({ timeout: 15000 })
  await page.getByRole('radio', { name: '在另一台' }).click()
  await expect(
    page.getByRole('img', { name: '绑定微信的二维码' }),
  ).toBeVisible()
  await page.goto(siteUrl('/settings/push/serverchan/bind'))
  await expect(heading(page, 'Server酱')).toBeVisible({ timeout: 15000 })
  await page
    .locator('.hd-row')
    .filter({ hasText: '微信里搜「方糖」，点进去' })
    .first()
    .click()
  for (let step = 1; step <= 6; step += 1) {
    const dialog = page.getByRole('dialog', {
      name: `第 ${step} 步，共 7 步`,
    })
    await expect(dialog).toBeVisible()
    await expectImageLoaded(dialog.locator('img'))
    if (step < 6) {
      await dialog.getByRole('button', { name: '下一步' }).click()
    }
  }
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '看好了' })
    .click()
  await page.goto(siteUrl('/settings/push'))
  await expect(heading(page, '微信推送')).toBeVisible({ timeout: 15000 })
  await page
    .locator('.hd-row')
    .filter({ hasText: '在微信里长什么样' })
    .first()
    .click()
  const whereDialog = page.getByRole('dialog', { name: '在微信里长这样' })
  await expect(whereDialog).toBeVisible()
  await expectImageLoaded(whereDialog.locator('figure.hd-shot img'))
  await whereDialog.getByRole('button', { name: '看好了' }).click()
  await expectAllImagesLoaded(page)

  // 花朵模式。
  await page.goto(siteUrl('/design'))
  await expect(
    heading(page, '小日子 · 组件展示页'),
  ).toBeVisible({ timeout: 15000 })
  await page
    .getByRole('radiogroup', { name: '模式' })
    .getByRole('radio', { name: '花期' })
    .click()
  await expect(page.locator('#root main')).toHaveAttribute(
    'data-mode',
    'flower',
  )
  await waitForFlowerImages(page)
  const flowerImages = await page.evaluate(() => {
    const images =
      (window as unknown as { __flowerImages?: HTMLImageElement[] })
        .__flowerImages ?? []
    return ['flowers-pink', 'flowers-yellow'].map((name) => {
      const image = images.find((item) => item.src.includes(name))
      return {
        name,
        complete: image?.complete ?? false,
        width: image?.naturalWidth ?? 0,
      }
    })
  })
  for (const image of flowerImages) {
    expect(image.complete, image.name).toBe(true)
    expect(image.width, image.name).toBeGreaterThan(0)
  }

  await audit.checkClean()
})

test('新翻法带着正式的 CSP 响应头翻月，没有被拦的报错', async ({
  page,
  browserName,
}) => {
  const audit = await preparePage(page)
  await page.goto(siteUrl('/calendar'))
  await expect(page.locator('.hd-cal')).toBeVisible({ timeout: 15000 })
  const root = page.locator('.hd-cal > .hd-pages:not(.hd-strip)')
  await expect(root.locator('.hd-page[data-at]')).toHaveCount(3, {
    timeout: 15000,
  })
  const canvas = page.locator('canvas.hd-paper-flip')
  if (browserName === 'chromium') {
    // 正式响应头下 WebGL 和拍页面用的 SVG 图都要能正常用
    await expect(canvas).toHaveCount(1, { timeout: 10000 })
    await page.waitForTimeout(800)
  } else {
    // 苹果上是原来的复印件
    await expect(canvas).toHaveCount(0)
    await expect
      .poll(() => page.locator('.hd-leaf[data-idle]').count(), {
        timeout: 10000,
      })
      .toBeGreaterThan(0)
  }
  const box = await root.boundingBox()
  if (!box) throw new Error('找不到月历区域')
  const y = box.y + box.height / 2
  const startX = box.x + box.width * 0.82
  const endX = box.x + box.width * 0.4
  const monthTitle = page.locator('h1 [data-when="month"]')
  const beforeTitle = await monthTitle.textContent()
  await page.mouse.move(startX, y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(startX + ((endX - startX) * step) / 8, y)
    await page.waitForTimeout(6)
  }
  if (browserName === 'chromium') {
    await expect(canvas).toHaveAttribute('data-on', '')
  }
  await page.waitForTimeout(130)
  await page.mouse.up()
  await expect
    .poll(() => root.getAttribute('data-moving'), { timeout: 5000 })
    .toBeNull()
  await expect
    .poll(() => monthTitle.textContent(), { timeout: 5000 })
    .not.toBe(beforeTitle)
  if (browserName === 'chromium') {
    await expect
      .poll(() => canvas.evaluate((element) => element.hasAttribute('data-on')))
      .toBe(false)
  }
  await audit.checkClean()
})

test('节日装扮正常显示，没有 CSP 违规和报错', async ({ page }) => {
  await page.clock.install({
    time: new Date('2026-12-25T10:00:00+08:00'),
  })
  const fakePrefs = createFakePrefs({
    effects: { ...DEFAULT_EFFECTS, festival: true, festivalPile: 'off' },
  })
  const audit = await preparePage(page, { fakePrefs })

  await page.goto(siteUrl('/'))
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-fest-line')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('h1 .hd-fest-hat')).toHaveCount(1)
  await page.goto(siteUrl('/calendar'))
  await expect(page.locator('.hd-cal')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-fest-line')).toBeVisible({ timeout: 15000 })
  await page.goto(siteUrl('/settings/festival'))
  await expect(heading(page, '节日装扮')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-fest-line')).toBeVisible({ timeout: 15000 })
  await expectAllImagesLoaded(page)
  await audit.checkClean()
})

test('深色时开头换主题脚本把 data-paper 设成 dark，没有 CSP 违规和报错', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    localStorage.setItem(
      'xiaorizi.theme',
      JSON.stringify({ v: 1, marker: 'yellow', base: 'dark' }),
    )
  })
  await page.addInitScript(VIOLATION_LISTENER)
  // 主程序脚本给空内容，证明深色是开头那段内联脚本设的。
  await page.route('**/assets/index-*.js', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: '',
    }),
  )
  await page.goto(siteUrl('/'))
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await expect(page.locator('#root')).toHaveText('')
  await expectNoViolationsAndErrors(page, errors)
})

test('CRLF 换行的页面里，开头内联脚本能通过 CSP 真的执行', async ({
  page,
}) => {
  const htmlDir = mkdtempSync(join(tmpdir(), 'xiaorizi-crlf-'))
  const script = [
    ';(function () {',
    "  document.documentElement.setAttribute('data-paper', 'dark')",
    '  window.__crlfInlineRan = true',
    '})()',
  ].join('\r\n')
  const html = [
    '<!doctype html>',
    '<html><head>',
    `<script>\r\n${script}\r\n</script>`,
    '</head><body><p>换行测试</p></body></html>',
  ].join('\r\n')
  writeFileSync(join(htmlDir, 'index.html'), html, 'utf8')
  const crlfServer = await startStaticServer({
    siteDir: htmlDir,
    headers: {
      'Content-Security-Policy': buildCsp(html),
    },
  })
  try {
    const errors: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript(VIOLATION_LISTENER)
    await page.goto(new URL('/', crlfServer.url).href)
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __crlfInlineRan?: boolean })
            .__crlfInlineRan ?? false,
      ),
    ).toBe(true)
    await expectNoViolationsAndErrors(page, errors)
  } finally {
    await crlfServer.close()
    rmSync(htmlDir, { recursive: true, force: true })
  }
})

test('往页面里塞内联脚本、外面网址的图、对外面网址的 fetch，三样都被挡住', async ({
  page,
}) => {
  const audit = await preparePage(page)
  // 万一 CSP 没挡住，也不真的连出去。
  await page.route(`${EXTERNAL_ORIGIN}/**`, (route) => route.abort())

  await page.goto(siteUrl('/'))
  await expect(heading(page, '今天')).toBeVisible({ timeout: 15000 })
  await audit.checkClean()

  await page.evaluate(() => {
    const state = window as unknown as { __cspViolations: CspViolation[] }
    state.__cspViolations.length = 0
    const script = document.createElement('script')
    script.textContent = 'window.__cspInlineRan = true'
    document.body.appendChild(script)
    const image = document.createElement('img')
    image.id = 'csp-external-image'
    image.src = 'https://example.invalid/blocked.png'
    document.body.appendChild(image)
    void fetch('https://example.invalid/blocked-fetch').catch(
      () => undefined,
    )
  })

  const hasDirective = (
    list: CspViolation[],
    prefix: string,
  ): boolean =>
    list.some(
      (item) =>
        item.effectiveDirective.startsWith(prefix) ||
        item.violatedDirective.startsWith(prefix),
    )

  await expect
    .poll(
      async () => {
        const list = await readViolations(page)
        return (
          hasDirective(list, 'script-src') &&
          hasDirective(list, 'img-src') &&
          hasDirective(list, 'connect-src')
        )
      },
      { timeout: 10000 },
    )
    .toBe(true)

  const violations = await readViolations(page)
  const only = (prefix: string): CspViolation[] =>
    violations.filter(
      (item) =>
        item.effectiveDirective.startsWith(prefix) ||
        item.violatedDirective.startsWith(prefix),
    )
  expect(only('script-src').length).toBeGreaterThan(0)
  expect(
    only('img-src').some((item) =>
      item.blockedURI.includes('example.invalid'),
    ),
  ).toBe(true)
  expect(
    only('connect-src').some((item) =>
      item.blockedURI.includes('example.invalid'),
    ),
  ).toBe(true)
  expect(violations.every((item) => item.disposition === 'enforce')).toBe(
    true,
  )
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __cspInlineRan?: boolean })
          .__cspInlineRan ?? false,
    ),
  ).toBe(false)
  expect(
    await page
      .locator('#csp-external-image')
      .evaluate((element) => (element as HTMLImageElement).naturalWidth),
  ).toBe(0)
})
