/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type {
  Browser,
  BrowserContext,
  Locator,
  Page,
  TestInfo,
} from '@playwright/test'
import { accountAt, accountForTest } from './accounts.ts'
import type { E2eUser } from './accounts.ts'

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const WECHAT_UA = `${ANDROID_UA} MicroMessenger/8.0.50`

const ANDROID_STEPS = [
  { title: '点 Edge 右下角的菜单' },
  {
    title: '点「添加到手机」',
    sub: '也可能写「添加到主屏幕」。没看到就往左滑，找下一页',
  },
  { title: '点「安装」或「添加」' },
] as const

const IPHONE_STEPS = [
  {
    title: '点 Safari 右下角的「···」',
    sub: '没有「···」，就直接做第 2 步',
  },
  { title: '点「共享」', sub: '就是这个方框加箭头的按钮' },
  {
    title: '往下滑，点「添加到主屏幕」',
    sub: '没看到就滑到最底下，点「编辑操作」把它加上',
  },
  {
    title: '点「添加」',
    sub: '看到「作为网页 App 打开」的开关，先把它打开',
  },
] as const

interface MobileOptions {
  ua?: string
  viewport?: { width: number; height: number }
  standalone?: 'matchMedia' | 'ios'
  blockStorage?: boolean
}

function baseUrlFor(testInfo: TestInfo): string {
  const baseURL = testInfo.project.use.baseURL
  if (typeof baseURL !== 'string') throw new Error('测试项目缺少 baseURL')
  return baseURL
}

function originOf(baseURL: string): string {
  return new URL(baseURL).origin
}

async function loginApi(
  page: Page,
  baseURL: string,
  user: E2eUser,
): Promise<void> {
  const origin = originOf(baseURL)
  const res = await page.request.post(`${origin}/api/auth/login`, {
    headers: { origin },
    data: { username: user.username, password: user.password },
  })
  expect(res.ok(), `${user.username} 登录`).toBe(true)
}

async function disableFestival(page: Page, baseURL: string): Promise<void> {
  const origin = originOf(baseURL)
  const res = await page.request.patch(`${origin}/api/prefs`, {
    headers: { origin },
    data: { effects: { festival: false } },
  })
  expect(res.ok()).toBe(true)
}

async function logoutApi(page: Page, baseURL: string): Promise<void> {
  const origin = originOf(baseURL)
  const res = await page.request.post(`${origin}/api/auth/logout`, {
    headers: { origin },
  })
  expect(res.ok()).toBe(true)
}

async function openLoggedIn(
  browser: Browser,
  testInfo: TestInfo,
  options: MobileOptions,
  user: E2eUser,
): Promise<{ context: BrowserContext; page: Page; baseURL: string }> {
  const baseURL = baseUrlFor(testInfo)
  const context = await browser.newContext({
    baseURL,
    userAgent: options.ua ?? ANDROID_UA,
    viewport: options.viewport ?? { width: 390, height: 844 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  })
  const page = await context.newPage()
  if (options.standalone === 'matchMedia') {
    await page.addInitScript(() => {
      const original = window.matchMedia.bind(window)
      window.matchMedia = (query: string): MediaQueryList => {
        if (query.includes('display-mode: standalone')) {
          return {
            matches: true,
            media: query,
            onchange: null,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
            addListener: () => undefined,
            removeListener: () => undefined,
            dispatchEvent: () => false,
          } as MediaQueryList
        }
        return original(query)
      }
    })
  }
  if (options.standalone === 'ios') {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'standalone', {
        value: true,
        configurable: true,
      })
    })
  }
  if (options.blockStorage) {
    await page.addInitScript(() => {
      const original = Storage.prototype.setItem
      Storage.prototype.setItem = function setItem(
        key: string,
        value: string,
      ): void {
        if (String(key).includes('install')) {
          throw new Error('storage blocked')
        }
        original.call(this, key, value)
      }
    })
  }
  await loginApi(page, baseURL, user)
  await disableFestival(page, baseURL)
  return { context, page, baseURL }
}

async function withLoggedInPage<T>(
  browser: Browser,
  testInfo: TestInfo,
  options: MobileOptions,
  user: E2eUser,
  run: (page: Page, context: BrowserContext, baseURL: string) => Promise<T>,
): Promise<T> {
  const { context, page, baseURL } = await openLoggedIn(
    browser,
    testInfo,
    options,
    user,
  )
  try {
    return await run(page, context, baseURL)
  } finally {
    await context.close()
  }
}

function pageHeading(page: Page, name: string): Locator {
  return page.getByRole('heading', { name, level: 1 })
}

function card(page: Page): Locator {
  return page.locator('main .hd-card').filter({ hasText: '把小日子放到桌面' })
}

function steps(page: Page): Locator {
  return page.locator('.hd-steps > .hd-step')
}

function phoneRadios(page: Page): Locator {
  return page.getByRole('radiogroup', { name: '哪种手机' })
}

async function expectAppIcon(scope: Page | Locator): Promise<void> {
  const icon = scope.locator('img.hd-app-icon')
  await expect(icon).toHaveCount(1)
  await expect(icon).toHaveAttribute('alt', '')
  await expect(icon).toHaveAttribute('src', /app-icon\/icon-192/)
  await expect
    .poll(() =>
      icon.evaluate((element) => {
        const image = element as HTMLImageElement
        return image.complete && image.naturalWidth > 0
      }),
    )
    .toBe(true)
}

async function expectStepTexts(
  page: Page,
  expected: readonly { title: string; sub?: string }[],
): Promise<void> {
  const items = steps(page)
  await expect(items).toHaveCount(expected.length)
  for (let index = 0; index < expected.length; index += 1) {
    const item = items.nth(index)
    const want = expected[index]
    if (!want) throw new Error('缺少步骤期望值')
    await expect(item.locator('.hd-step__n')).toHaveText(String(index + 1))
    await expect(item.locator('p.hd-text-strong')).toHaveText(want.title)
    if (want.sub !== undefined) {
      await expect(item.locator('p.hd-text-sub')).toHaveText(want.sub)
    } else {
      await expect(item.locator('p.hd-text-sub')).toHaveCount(0)
    }
    await expect(item.locator('.hd-step__pic')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
  }
}

async function expectMissingList(page: Page): Promise<void> {
  await expect(page.getByText('桌面上没有？', { exact: true })).toBeVisible()
  await expect(
    page.getByText('小米、红米要先开一个权限', { exact: true }),
  ).toBeVisible()
  await expect(
    page.getByText(
      '手机的「设置」› 应用设置 › 应用管理 › Edge › 权限管理 › 打开「桌面快捷方式」，再添加一次',
      { exact: true },
    ),
  ).toBeVisible()
  await expect(
    page.getByText('往后翻几页找找', { exact: true }),
  ).toBeVisible()
  await expect(
    page.getByText('图标可能放到了最后一屏', { exact: true }),
  ).toBeVisible()
}

async function dispatchPrompt(
  page: Page,
  outcome: 'accepted' | 'dismissed',
): Promise<void> {
  await page.evaluate((choiceOutcome) => {
    const state = window as unknown as { __installPromptCalls?: number }
    state.__installPromptCalls = 0
    const event = new Event('beforeinstallprompt', { cancelable: true })
    Object.assign(event, {
      prompt: () => {
        state.__installPromptCalls = (state.__installPromptCalls ?? 0) + 1
        return Promise.resolve()
      },
      userChoice: Promise.resolve({
        outcome: choiceOutcome,
        platform: 'web',
      }),
    })
    window.dispatchEvent(event)
  }, outcome)
}

async function dispatchDeferredPrompt(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = window as unknown as {
      __installPromptCalls?: number
      __resolveInstallPrompt?: (outcome: 'accepted' | 'dismissed') => void
    }
    state.__installPromptCalls = 0
    const event = new Event('beforeinstallprompt', { cancelable: true })
    const userChoice = new Promise<{
      outcome: 'accepted' | 'dismissed'
      platform: string
    }>((resolve) => {
      state.__resolveInstallPrompt = (outcome) =>
        resolve({ outcome, platform: 'web' })
    })
    Object.assign(event, {
      prompt: () => {
        state.__installPromptCalls = (state.__installPromptCalls ?? 0) + 1
        return Promise.resolve()
      },
      userChoice,
    })
    window.dispatchEvent(event)
  })
}

async function resolveDeferredPrompt(
  page: Page,
  outcome: 'accepted' | 'dismissed',
): Promise<void> {
  await page.evaluate((choiceOutcome) => {
    const state = window as unknown as {
      __resolveInstallPrompt?: (outcome: 'accepted' | 'dismissed') => void
    }
    state.__resolveInstallPrompt?.(choiceOutcome)
  }, outcome)
}

async function promptCalls(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as unknown as { __installPromptCalls?: number })
        .__installPromptCalls ?? 0,
  )
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }))
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
}

async function expectTextFits(locator: Locator): Promise<void> {
  const count = await locator.count()
  expect(count).toBeGreaterThan(0)
  const boxes = await locator.evaluateAll((elements) =>
    elements.map((element) => {
      const style = getComputedStyle(element)
      const rect = element.getBoundingClientRect()
      return {
        text: (element.textContent ?? '').trim().slice(0, 40),
        left: rect.left,
        right: rect.right,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        whiteSpace: style.whiteSpace,
        display: style.display,
        visibility: style.visibility,
        viewport: window.innerWidth,
      }
    }),
  )
  for (const box of boxes) {
    if (box.display === 'none' || box.visibility === 'hidden') continue
    expect(box.left, box.text).toBeGreaterThanOrEqual(-0.5)
    expect(box.right, box.text).toBeLessThanOrEqual(box.viewport + 0.5)
    expect(box.scrollWidth, box.text).toBeLessThanOrEqual(box.clientWidth + 1)
    expect(box.whiteSpace, box.text).not.toBe('nowrap')
  }
}

async function expectWithinViewport(locator: Locator): Promise<void> {
  const boxes = await locator.evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect()
      return {
        text: (element.textContent ?? '').trim().slice(0, 40),
        left: rect.left,
        right: rect.right,
        viewport: window.innerWidth,
      }
    }),
  )
  for (const box of boxes) {
    expect(box.left, box.text).toBeGreaterThanOrEqual(-0.5)
    expect(box.right, box.text).toBeLessThanOrEqual(box.viewport + 0.5)
  }
}

async function setFont125(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
}

async function setPaper(page: Page, paper: 'light' | 'dark'): Promise<void> {
  await page.evaluate((value) => {
    document.documentElement.setAttribute('data-paper', value)
  }, paper)
  await expect(page.locator('html')).toHaveAttribute('data-paper', paper)
}

test('1. 安卓能弹安装框：文字、同意成功、取消不显示成功、按钮不能再用、安装事件只弹一次', async ({
  browser,
}, testInfo) => {
  const user = accountAt(testInfo, 'installUsers', 0)
  await withLoggedInPage(
    browser,
    testInfo,
    { ua: ANDROID_UA },
    user,
    async (page) => {
      await page.goto('/settings/install')
      await expect(pageHeading(page, '添加到桌面')).toBeVisible()
      await expect(
        page.getByText('像 App 一样从桌面打开，没有网址栏，也更快', {
          exact: true,
        }),
      ).toBeVisible()
      await expectAppIcon(page)
      await expect(
        phoneRadios(page).getByRole('radio', { name: '安卓', exact: true }),
      ).toBeChecked()

      // 还没给安装机会时，直接显示三步和「桌面上没有？」。
      await expectStepTexts(page, ANDROID_STEPS)
      await expectMissingList(page)
      await expect(
        page.getByRole('button', { name: '添加到桌面', exact: true }),
      ).toHaveCount(0)
      await expect(
        page.getByRole('button', {
          name: '没反应？看看怎么自己加',
          exact: true,
        }),
      ).toHaveCount(0)

      // 浏览器给了安装机会：出现主按钮和文字按钮。
      await dispatchPrompt(page, 'accepted')
      const addButton = page.getByRole('button', {
        name: '添加到桌面',
        exact: true,
      })
      const selfButton = page.getByRole('button', {
        name: '没反应？看看怎么自己加',
        exact: true,
      })
      await expect(addButton).toBeVisible()
      await expect(selfButton).toBeVisible()
      await expect(page.locator('.hd-steps')).toHaveCount(0)
      await expect(page.getByText('桌面上没有？', { exact: true })).toHaveCount(
        0,
      )

      // 连点两下只弹一次，同意后显示成功提示和「桌面上没有？」。
      await page.evaluate(() => {
        const button = Array.from(document.querySelectorAll('button')).find(
          (item) => item.textContent?.includes('添加到桌面'),
        )
        button?.click()
        button?.click()
      })
      await expect(
        page.getByText('加好了，去桌面找「小日子」', { exact: true }),
      ).toBeVisible()
      await expectMissingList(page)
      await expect(addButton).toHaveCount(0)
      await expect(selfButton).toHaveCount(0)
      expect(await promptCalls(page)).toBe(1)

      // 取消：页面不报错、不显示成功；按钮不能再用，换成三步。
      await page.reload()
      await expect(pageHeading(page, '添加到桌面')).toBeVisible()
      await dispatchDeferredPrompt(page)
      const addButton2 = page.getByRole('button', {
        name: '添加到桌面',
        exact: true,
      })
      await expect(addButton2).toBeVisible()
      await addButton2.click()
      await expect(addButton2).toBeDisabled()
      expect(await promptCalls(page)).toBe(1)
      await resolveDeferredPrompt(page, 'dismissed')
      await expect(addButton2).toHaveCount(0)
      await expect(
        page.getByText('加好了，去桌面找「小日子」', { exact: true }),
      ).toHaveCount(0)
      await expect(page.locator('.hd-alert[role="alert"]')).toHaveCount(0)
      await expectStepTexts(page, ANDROID_STEPS)
      await expectMissingList(page)
      expect(await promptCalls(page)).toBe(1)
    },
  )
})

test('2. 安卓不能弹、iPhone 和电脑：每句文字、切换单选、不是自己的手机不出现主按钮', async ({
  browser,
}, testInfo) => {
  const user = accountAt(testInfo, 'installUsers', 1)

  await withLoggedInPage(
    browser,
    testInfo,
    { ua: ANDROID_UA },
    user,
    async (page) => {
      await page.goto('/settings/install')
      await expect(pageHeading(page, '添加到桌面')).toBeVisible()
      await expect(
        phoneRadios(page).getByRole('radio', { name: '安卓', exact: true }),
      ).toBeChecked()
      await expectStepTexts(page, ANDROID_STEPS)
      await expectMissingList(page)
      await expect(
        page.getByRole('button', { name: '添加到桌面', exact: true }),
      ).toHaveCount(0)
      await expect(
        page.getByText(
          '第一次从桌面打开，可能要再登录一次。账号和记录都还在',
          { exact: true },
        ),
      ).toHaveCount(0)

      // 安卓上切到 iPhone：四步和蓝色提示；切回安卓主按钮又回来。
      await dispatchPrompt(page, 'accepted')
      await expect(
        page.getByRole('button', { name: '添加到桌面', exact: true }),
      ).toBeVisible()
      await phoneRadios(page)
        .getByRole('radio', { name: 'iPhone', exact: true })
        .click()
      await expect(
        phoneRadios(page).getByRole('radio', { name: 'iPhone', exact: true }),
      ).toBeChecked()
      await expectStepTexts(page, IPHONE_STEPS)
      await expect(
        page.getByText(
          '第一次从桌面打开，可能要再登录一次。账号和记录都还在',
          { exact: true },
        ),
      ).toBeVisible()
      await expect(
        page.getByRole('button', { name: '添加到桌面', exact: true }),
      ).toHaveCount(0)
      await expect(page.getByText('桌面上没有？', { exact: true })).toHaveCount(
        0,
      )
      await phoneRadios(page)
        .getByRole('radio', { name: '安卓', exact: true })
        .click()
      await expect(page.locator('.hd-steps')).toHaveCount(0)
      await expect(
        page.getByRole('button', { name: '添加到桌面', exact: true }),
      ).toBeVisible()

      // 「没反应？看看怎么自己加」换成三步。
      await page
        .getByRole('button', {
          name: '没反应？看看怎么自己加',
          exact: true,
        })
        .click()
      await expectStepTexts(page, ANDROID_STEPS)
      await expectMissingList(page)
      await expect(
        page.getByRole('button', { name: '添加到桌面', exact: true }),
      ).toHaveCount(0)
      await expect(
        page.getByRole('button', {
          name: '没反应？看看怎么自己加',
          exact: true,
        }),
      ).toHaveCount(0)
    },
  )

  await withLoggedInPage(
    browser,
    testInfo,
    { ua: IPHONE_UA },
    user,
    async (page) => {
      await page.goto('/settings/install')
      await expect(pageHeading(page, '添加到桌面')).toBeVisible()
      await expect(
        phoneRadios(page).getByRole('radio', { name: 'iPhone', exact: true }),
      ).toBeChecked()
      await expectStepTexts(page, IPHONE_STEPS)
      await expect(
        page.getByText(
          '第一次从桌面打开，可能要再登录一次。账号和记录都还在',
          { exact: true },
        ),
      ).toBeVisible()
      await expect(
        page.getByRole('button', { name: '添加到桌面', exact: true }),
      ).toHaveCount(0)
      await expect(page.getByText('桌面上没有？', { exact: true })).toHaveCount(
        0,
      )

      // iPhone 上点「安卓」：不出现主按钮，只有步骤。
      await phoneRadios(page)
        .getByRole('radio', { name: '安卓', exact: true })
        .click()
      await expect(
        phoneRadios(page).getByRole('radio', { name: '安卓', exact: true }),
      ).toBeChecked()
      await expectStepTexts(page, ANDROID_STEPS)
      await expectMissingList(page)
      await expect(
        page.getByRole('button', { name: '添加到桌面', exact: true }),
      ).toHaveCount(0)
      await expect(
        page.getByRole('button', {
          name: '没反应？看看怎么自己加',
          exact: true,
        }),
      ).toHaveCount(0)
      await expect(
        page.getByText(
          '第一次从桌面打开，可能要再登录一次。账号和记录都还在',
          { exact: true },
        ),
      ).toHaveCount(0)

      await phoneRadios(page)
        .getByRole('radio', { name: 'iPhone', exact: true })
        .click()
      await expectStepTexts(page, IPHONE_STEPS)
      await expect(
        page.getByText(
          '第一次从桌面打开，可能要再登录一次。账号和记录都还在',
          { exact: true },
        ),
      ).toBeVisible()
    },
  )

  await withLoggedInPage(
    browser,
    testInfo,
    { ua: DESKTOP_UA, viewport: { width: 1280, height: 800 } },
    user,
    async (page) => {
      await page.goto('/settings/install')
      await expect(pageHeading(page, '添加到桌面')).toBeVisible()
      await expect(
        phoneRadios(page).getByRole('radio', { name: '安卓', exact: true }),
      ).toBeChecked()
      await expectStepTexts(page, ANDROID_STEPS)
      await expectMissingList(page)
      await expect(
        page.getByRole('button', { name: '添加到桌面', exact: true }),
      ).toHaveCount(0)
    },
  )
})

test('3. 卡片出现和「不用了」：桌面/微信/从桌面打开不出现，重开和换账号都没有，存不了时本次打开不出', async ({
  browser,
}, testInfo) => {
  const userA = accountForTest(testInfo, 'installUsers', 0)
  const userB = accountForTest(testInfo, 'installUsers', 1)

  await withLoggedInPage(
    browser,
    testInfo,
    { ua: ANDROID_UA },
    userA,
    async (page, _context, baseURL) => {
      await page.goto('/')
      await expect(pageHeading(page, '今天')).toBeVisible()
      const cardBox = card(page)
      await expect(cardBox).toBeVisible()
      await expect(cardBox).toContainText('把小日子放到桌面')
      await expect(cardBox).toContainText('像 App 一样打开，没有网址栏')
      await expect(
        cardBox.getByRole('button', { name: '不用了', exact: true }),
      ).toBeVisible()
      await expect(
        cardBox.getByRole('button', { name: '去添加', exact: true }),
      ).toBeVisible()
      await expectAppIcon(cardBox)

      await page.reload()
      await expect(pageHeading(page, '今天')).toBeVisible()
      await expect(card(page)).toBeVisible()

      await card(page)
        .getByRole('button', { name: '不用了', exact: true })
        .click()
      await expect(card(page)).toHaveCount(0)
      expect(
        await page.evaluate(() =>
          localStorage.getItem('xiaorizi.installDismissed'),
        ),
      ).toBe('1')

      await page.reload()
      await expect(pageHeading(page, '今天')).toBeVisible()
      await expect(card(page)).toHaveCount(0)

      // 换账号登录也没有：只记在这台手机上，不跟账号走。
      await logoutApi(page, baseURL)
      await loginApi(page, baseURL, userB)
      await page.goto('/')
      await expect(pageHeading(page, '今天')).toBeVisible()
      await expect(card(page)).toHaveCount(0)
    },
  )

  const hiddenOptions: MobileOptions[] = [
    { ua: DESKTOP_UA, viewport: { width: 1280, height: 800 } },
    { ua: WECHAT_UA },
    { ua: ANDROID_UA, standalone: 'matchMedia' },
    { ua: IPHONE_UA, standalone: 'ios' },
  ]
  for (const options of hiddenOptions) {
    await withLoggedInPage(browser, testInfo, options, userA, async (page) => {
      await page.goto('/')
      await expect(pageHeading(page, '今天')).toBeVisible()
      await expect(card(page)).toHaveCount(0)
    })
  }

  // localStorage 写不进去：点「不用了」以后，这次打开期间换页回来也不再出。
  await withLoggedInPage(
    browser,
    testInfo,
    { ua: ANDROID_UA, blockStorage: true },
    userA,
    async (page) => {
      await page.goto('/')
      await expect(pageHeading(page, '今天')).toBeVisible()
      await expect(card(page)).toBeVisible()
      await card(page)
        .getByRole('button', { name: '不用了', exact: true })
        .click()
      await expect(card(page)).toHaveCount(0)
      const nav = page.getByRole('navigation', { name: '主导航' })
      await nav.getByRole('link', { name: '日历', exact: true }).click()
      await expect(page).toHaveURL('/calendar')
      await nav.getByRole('link', { name: '今天', exact: true }).click()
      await expect(page).toHaveURL('/')
      await expect(pageHeading(page, '今天')).toBeVisible()
      await expect(card(page)).toHaveCount(0)
    },
  )
})

test('4. 卡片：首屏立刻出现不被顶开，有警告条时排在它后面，装好后不再出现', async ({
  browser,
}, testInfo) => {
  const user = accountAt(testInfo, 'installUsers', 4)
  await withLoggedInPage(
    browser,
    testInfo,
    { ua: ANDROID_UA },
    user,
    async (page) => {
      let release = (): void => undefined
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route('**/api/events**', async (route) => {
        const url = new URL(route.request().url())
        if (route.request().method() === 'GET' && url.pathname === '/api/events') {
          await held
        }
        await route.continue()
      })
      await page.goto('/')
      await expect(pageHeading(page, '今天')).toBeVisible({
        timeout: 15000,
      })
      await expect(card(page)).toBeVisible()
      await expect(page.locator('.hd-skeleton').first()).toBeVisible()
      const beforeSkeleton = await page.evaluate(() => {
        const cardElement = Array.from(
          document.querySelectorAll('main .hd-card'),
        ).find((element) =>
          element.textContent?.includes('把小日子放到桌面'),
        )
        const skeleton = document.querySelector('.hd-skeleton')
        if (!cardElement || !skeleton) return false
        return Boolean(
          cardElement.compareDocumentPosition(skeleton) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        )
      })
      expect(beforeSkeleton).toBe(true)
      const beforeTop = (await card(page).boundingBox())?.y ?? -1
      release()
      await expect(page.locator('.hd-skeleton')).toHaveCount(0)
      const afterTop = (await card(page).boundingBox())?.y ?? -1
      expect(beforeTop).toBeGreaterThanOrEqual(0)
      expect(Math.abs(afterTop - beforeTop)).toBeLessThanOrEqual(1)
      await page.unroute('**/api/events**')

      // 安排没加载出来时，卡片排在警告条后面。
      await page.route('**/api/events**', async (route) => {
        const url = new URL(route.request().url())
        if (
          route.request().method() === 'GET' &&
          url.pathname === '/api/events'
        ) {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: '{"error":{"code":"INTERNAL","message":"服务器开小差了"}}',
          })
          return
        }
        await route.continue()
      })
      await page.reload()
      await expect(pageHeading(page, '今天')).toBeVisible()
      const alert = page.locator('.hd-alert[data-tone="warning"]')
      await expect(alert).toContainText('安排没加载出来')
      await expect(card(page)).toBeVisible()
      const afterAlert = await page.evaluate(() => {
        const alertElement = document.querySelector(
          '.hd-alert[data-tone="warning"]',
        )
        const cardElement = Array.from(
          document.querySelectorAll('main .hd-card'),
        ).find((element) =>
          element.textContent?.includes('把小日子放到桌面'),
        )
        if (!alertElement || !cardElement) return false
        return Boolean(
          alertElement.compareDocumentPosition(cardElement) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        )
      })
      expect(afterAlert).toBe(true)
      await page.unroute('**/api/events**')

      // 装好的事件来了：卡片马上消失，换页回来也没有；进安装页显示成功提示。
      await page.evaluate(() => {
        window.dispatchEvent(new Event('appinstalled'))
      })
      await expect(card(page)).toHaveCount(0)
      const nav = page.getByRole('navigation', { name: '主导航' })
      await nav.getByRole('link', { name: '日历', exact: true }).click()
      await expect(page).toHaveURL('/calendar')
      await nav.getByRole('link', { name: '今天', exact: true }).click()
      await expect(page).toHaveURL('/')
      await expect(pageHeading(page, '今天')).toBeVisible()
      await expect(card(page)).toHaveCount(0)

      await nav.getByRole('link', { name: '我的', exact: true }).click()
      await page.getByRole('link', { name: '外观', exact: true }).click()
      await expect(pageHeading(page, '外观')).toBeVisible()
      await page.getByRole('link', { name: '添加到桌面', exact: true }).click()
      await expect(pageHeading(page, '添加到桌面')).toBeVisible()
      await expect(
        page.getByText('加好了，去桌面找「小日子」', { exact: true }),
      ).toBeVisible()
      await expectMissingList(page)
      await expect(
        page.getByRole('button', { name: '添加到桌面', exact: true }),
      ).toHaveCount(0)
    },
  )
})

test('5. 外观最后一行、返回键、断网照样能打开、今天页不下载步骤那一页的代码', async ({
  browser,
}, testInfo) => {
  const user = accountAt(testInfo, 'installUsers', 5)
  await withLoggedInPage(
    browser,
    testInfo,
    { ua: ANDROID_UA },
    user,
    async (page) => {
      const installChunkRequests: string[] = []
      page.on('request', (request) => {
        if (
          request.resourceType() === 'script' &&
          /InstallPage/i.test(request.url())
        ) {
          installChunkRequests.push(request.url())
        }
      })
      await page.goto('/')
      await expect(pageHeading(page, '今天')).toBeVisible()
      await expect(card(page)).toBeVisible()
      await expect(page.locator('.hd-steps')).toHaveCount(0)
      expect(installChunkRequests).toEqual([])

      await page
        .getByRole('navigation', { name: '主导航' })
        .getByRole('link', { name: '我的', exact: true })
        .click()
      await page.getByRole('link', { name: '外观', exact: true }).click()
      await expect(pageHeading(page, '外观')).toBeVisible()
      const row = page.getByRole('link', { name: '添加到桌面', exact: true })
      await expect(row).toBeVisible()
      const lastRowText = await page.evaluate(() => {
        const rows = Array.from(
          document.querySelectorAll('main .hd-card .hd-row'),
        )
        return rows[rows.length - 1]?.textContent ?? ''
      })
      expect(lastRowText).toContain('添加到桌面')
      await expect(row.locator('svg.hd-row__icon')).toHaveCount(1)
      await expect(row.locator('svg.hd-row__icon path').first()).toHaveAttribute(
        'd',
        /M20\.5/,
      )
      await expect(row.locator('.hd-row__end svg')).toHaveCount(1)

      await row.click()
      await expect(page).toHaveURL('/settings/install')
      await expect(pageHeading(page, '添加到桌面')).toBeVisible()
      await expect.poll(() => installChunkRequests.length).toBeGreaterThan(0)
      await page.getByRole('button', { name: '返回外观', exact: true }).click()
      await expect(page).toHaveURL('/settings/appearance')
      await expect(pageHeading(page, '外观')).toBeVisible()

      // 今天页的「去添加」进页面，返回回到今天页。
      await page.goto('/')
      await expect(pageHeading(page, '今天')).toBeVisible()
      await card(page)
        .getByRole('button', { name: '去添加', exact: true })
        .click()
      await expect(page).toHaveURL('/settings/install')
      await expect(pageHeading(page, '添加到桌面')).toBeVisible()
      await page.getByRole('button', { name: '返回今天', exact: true }).click()
      await expect(page).toHaveURL('/')
      await expect(pageHeading(page, '今天')).toBeVisible()
      await expect(card(page)).toBeVisible()

      // 直接打开网址：返回去外观。
      await page.goto('/settings/install')
      await expect(pageHeading(page, '添加到桌面')).toBeVisible()
      await page.getByRole('button', { name: '返回外观', exact: true }).click()
      await expect(page).toHaveURL('/settings/appearance')
      await expect(pageHeading(page, '外观')).toBeVisible()

      // 断网时内容都在本机，照样能切换单选、看步骤。
      await page.goto('/settings/install')
      await expect(pageHeading(page, '添加到桌面')).toBeVisible()
      await page.context().setOffline(true)
      await expect(page.locator('.hd-offline')).toBeVisible()
      await expect(
        page.getByText('像 App 一样从桌面打开，没有网址栏，也更快', {
          exact: true,
        }),
      ).toBeVisible()
      await phoneRadios(page)
        .getByRole('radio', { name: 'iPhone', exact: true })
        .click()
      await expectStepTexts(page, IPHONE_STEPS)
      await expect(
        page.getByText(
          '第一次从桌面打开，可能要再登录一次。账号和记录都还在',
          { exact: true },
        ),
      ).toBeVisible()
      await phoneRadios(page)
        .getByRole('radio', { name: '安卓', exact: true })
        .click()
      await expectStepTexts(page, ANDROID_STEPS)
      await page.context().setOffline(false)
    },
  )

  // 从桌面打开时，外观那一行不显示。
  await withLoggedInPage(
    browser,
    testInfo,
    { ua: ANDROID_UA, standalone: 'matchMedia' },
    user,
    async (page) => {
      await page.goto('/settings/appearance')
      await expect(pageHeading(page, '外观')).toBeVisible()
      await expect(
        page.getByRole('link', { name: '添加到桌面', exact: true }),
      ).toHaveCount(0)
    },
  )
  await withLoggedInPage(
    browser,
    testInfo,
    { ua: IPHONE_UA, standalone: 'ios' },
    user,
    async (page) => {
      await page.goto('/settings/appearance')
      await expect(pageHeading(page, '外观')).toBeVisible()
      await expect(
        page.getByRole('link', { name: '添加到桌面', exact: true }),
      ).toHaveCount(0)
    },
  )
})

test('6. 320 宽、125% 字号、浅色和夜间没有横向滚动，字不被切', async ({
  browser,
}, testInfo) => {
  const user = accountAt(testInfo, 'installUsers', 6)

  await withLoggedInPage(
    browser,
    testInfo,
    { ua: ANDROID_UA, viewport: { width: 320, height: 760 } },
    user,
    async (page) => {
      for (const paper of ['light', 'dark'] as const) {
        await page.goto('/')
        await expect(pageHeading(page, '今天')).toBeVisible()
        await setFont125(page)
        await setPaper(page, paper)
        await expect(card(page)).toBeVisible()
        await expectNoHorizontalOverflow(page)
        await expectTextFits(
          card(page).locator('.hd-text-strong, .hd-text-sub'),
        )
        await expectWithinViewport(card(page).getByRole('button'))

        await page.goto('/settings/install')
        await expect(pageHeading(page, '添加到桌面')).toBeVisible()
        await setFont125(page)
        await setPaper(page, paper)
        await expectStepTexts(page, ANDROID_STEPS)
        await expectMissingList(page)
        await expectNoHorizontalOverflow(page)
        await expectTextFits(
          page.locator(
            '.hd-steps p, .hd-card .hd-text-strong, .hd-card .hd-row__sub',
          ),
        )
        await expectWithinViewport(page.locator('.hd-row .hd-row__main'))

        await dispatchPrompt(page, 'accepted')
        await expect(
          page.getByRole('button', { name: '添加到桌面', exact: true }),
        ).toBeVisible()
        await expectNoHorizontalOverflow(page)
        await expectWithinViewport(page.locator('main .hd-btn'))
        await expectTextFits(page.locator('main .hd-btn__label'))
      }

      await page.goto('/settings/appearance')
      await expect(pageHeading(page, '外观')).toBeVisible()
      await setFont125(page)
      await setPaper(page, 'dark')
      await expectNoHorizontalOverflow(page)
      const row = page.getByRole('link', { name: '添加到桌面', exact: true })
      await expect(row).toBeVisible()
      await expectTextFits(row.locator('.hd-row__title'))
      await expectWithinViewport(row)
    },
  )

  await withLoggedInPage(
    browser,
    testInfo,
    { ua: IPHONE_UA, viewport: { width: 320, height: 760 } },
    user,
    async (page) => {
      for (const paper of ['light', 'dark'] as const) {
        await page.goto('/settings/install')
        await expect(pageHeading(page, '添加到桌面')).toBeVisible()
        await setFont125(page)
        await setPaper(page, paper)
        await expectStepTexts(page, IPHONE_STEPS)
        await expectNoHorizontalOverflow(page)
        await expectTextFits(page.locator('.hd-steps p, .hd-alert__text'))
        await expectWithinViewport(page.locator('.hd-alert'))
      }
    },
  )
})
