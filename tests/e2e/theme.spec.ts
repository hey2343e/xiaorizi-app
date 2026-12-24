import { gotoDesign } from './helpers.ts'
import { expect, test, type Page } from '@playwright/test'

// tsconfig.node.json 不含 DOM lib，此处为 page.evaluate 回调内用到的浏览器全局补最小类型。
declare const document: {
  documentElement: {
    scrollWidth: number
    clientWidth: number
    getAttribute(name: string): string | null
    setAttribute(name: string, value: string): void
    removeAttribute(name: string): void
  }
  querySelector(selector: string): {
    getAttribute(name: string): string | null
    remove(): void
  } | null
  createElement(tag: string): {
    setAttribute(name: string, value: string): void
    getAttribute(name: string): string | null
    remove(): void
  }
  body: {
    appendChild(node: unknown): void
  }
}
declare function getComputedStyle(el: unknown): {
  getPropertyValue(name: string): string
  colorScheme: string
  backgroundColor: string
}
declare const localStorage: {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}
declare const Storage: {
  prototype: {
    getItem: (this: unknown, key: string) => string | null
    setItem: (this: unknown, key: string, value: string) => void
  }
}
declare class PopStateEvent {
  constructor(type: string)
}
declare const window: {
  __themeWrites: unknown[][]
  location: { search: string }
  history: { pushState(data: unknown, unused: string, url?: string): void }
  dispatchEvent(event: PopStateEvent): boolean
}

function readAttr(page: Page, name: string): Promise<string | null> {
  return page.evaluate(
    (attr) => document.documentElement.getAttribute(attr),
    name,
  )
}

function readRootVar(page: Page, name: string): Promise<string> {
  return page.evaluate((varName) => {
    return getComputedStyle(document.documentElement)
      .getPropertyValue(varName)
      .trim()
  }, name)
}

function readColorScheme(page: Page): Promise<string> {
  return page.evaluate(
    () => getComputedStyle(document.documentElement).colorScheme,
  )
}

function readThemeColor(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    return meta ? meta.getAttribute('content') : null
  })
}

function readElementVar(
  page: Page,
  selector: string,
  name: string,
): Promise<string> {
  return page.evaluate(
    ({ selector: target, name: varName }) => {
      const el = document.querySelector(target)
      if (!el) throw new Error(`missing element: ${target}`)
      return getComputedStyle(el).getPropertyValue(varName).trim()
    },
    { selector, name },
  )
}

async function seedTheme(page: Page, raw: string): Promise<void> {
  await page.addInitScript((value) => {
    localStorage.setItem('xiaorizi.theme', value)
  }, raw)
}

function trackPageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
  })
  return errors
}

// ---------------------------------------------------------------------------
// docs/07 第 7 节 T1、T2、T3：颜色变量与 theme-color
// ---------------------------------------------------------------------------
test('T1：默认 yellow + 跟随系统（浅色）', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await gotoDesign(page)
  await expect(
    page.getByRole('heading', { name: '小日子 · 组件展示页' }),
  ).toBeVisible()

  expect(await readAttr(page, 'data-paper')).toBe('light')
  expect(await readAttr(page, 'data-marker')).toBe('yellow')
  expect(await readRootVar(page, '--paper')).toBe('#F4F0E6')
  expect(await readRootVar(page, '--marker')).toBe('#F5D565')
  expect(await readRootVar(page, '--danger')).toBe('#B3261E')
  expect(await readThemeColor(page)).toBe('#F4F0E6')
  expect(await readColorScheme(page)).toBe('light')
  await expect(page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '跟随系统' })).toBeChecked()
})

test('T2：存储 marker=pink、base=dark 时使用夜间手账与粉色马克笔', async ({
  page,
}) => {
  await seedTheme(
    page,
    JSON.stringify({ v: 1, marker: 'pink', base: 'dark' }),
  )
  await gotoDesign(page)

  expect(await readAttr(page, 'data-paper')).toBe('dark')
  expect(await readAttr(page, 'data-marker')).toBe('pink')
  expect(await readRootVar(page, '--paper')).toBe('#22211E')
  expect(await readRootVar(page, '--marker')).toBe('#E58FAA')
  expect(await readRootVar(page, '--danger')).toBe('#F5A28A')
  expect(await readThemeColor(page)).toBe('#22211E')
  expect(await readColorScheme(page)).toBe('dark')
})

test('T3：跟随系统且系统深色时使用夜间手账令牌', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await gotoDesign(page)

  expect(await readAttr(page, 'data-paper')).toBe('dark')
  expect(await readAttr(page, 'data-marker')).toBe('yellow')
  expect(await readRootVar(page, '--paper')).toBe('#22211E')
  expect(await readRootVar(page, '--paper-dot')).toBe('#3A3833')
  expect(await readRootVar(page, '--card')).toBe('#2B2A26')
  expect(await readRootVar(page, '--photo')).toBe('#33312C')
  expect(await readRootVar(page, '--ink')).toBe('#EDE8DC')
  expect(await readRootVar(page, '--ink-2')).toBe('#ADA699')
  expect(await readRootVar(page, '--placeholder')).toBe('#A09A8D')
  expect(await readRootVar(page, '--on-ink')).toBe('#22211E')
  expect(await readRootVar(page, '--marker')).toBe('#E8C547')
  expect(await readRootVar(page, '--success')).toBe('#8FD3AE')
  expect(await readRootVar(page, '--warning')).toBe('#E0B54A')
  expect(await readRootVar(page, '--danger')).toBe('#F5A28A')
  expect(await readRootVar(page, '--info')).toBe('#9DB8F5')
  expect(await readRootVar(page, '--type-event')).toBe('#7EA2F0')
  expect(await readRootVar(page, '--cat-blue-bg')).toBe('#2B3F65')
  expect(await readRootVar(page, '--flower-paper')).toBe('#2A2124')
  expect(await readThemeColor(page)).toBe('#22211E')
  expect(await readColorScheme(page)).toBe('dark')
})

test('跟随系统：系统深浅色变化时 data-paper、--paper、theme-color 跟着变', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await gotoDesign(page)
  expect(await readAttr(page, 'data-paper')).toBe('light')

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(() => readAttr(page, 'data-paper')).toBe('dark')
  expect(await readRootVar(page, '--paper')).toBe('#22211E')
  expect(await readRootVar(page, '--marker')).toBe('#E8C547')
  expect(await readThemeColor(page)).toBe('#22211E')
  expect(await readColorScheme(page)).toBe('dark')

  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(() => readAttr(page, 'data-paper')).toBe('light')
  expect(await readRootVar(page, '--paper')).toBe('#F4F0E6')
  expect(await readRootVar(page, '--marker')).toBe('#F5D565')
  expect(await readThemeColor(page)).toBe('#F4F0E6')
  expect(await readColorScheme(page)).toBe('light')
})

test('存储为 system 时默认选中跟随系统；手动切换后能选回并继续随系统变化', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await seedTheme(
    page,
    JSON.stringify({ v: 1, marker: 'blue', base: 'system' }),
  )
  await gotoDesign(page)
  await expect(page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '跟随系统' })).toBeChecked()
  expect(await readAttr(page, 'data-paper')).toBe('light')

  // 手动改成固定底色后，不再随系统变化
  await page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '浅色纸' }).check()
  expect(await readAttr(page, 'data-paper')).toBe('light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForTimeout(50)
  expect(await readAttr(page, 'data-paper')).toBe('light')
  expect(await readThemeColor(page)).toBe('#F4F0E6')

  // 选回跟随系统，按当前系统深浅色生效，并继续跟随后续变化
  await page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '跟随系统' }).check()
  await expect(page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '跟随系统' })).toBeChecked()
  await expect.poll(() => readAttr(page, 'data-paper')).toBe('dark')
  expect(await readRootVar(page, '--paper')).toBe('#22211E')
  expect(await readThemeColor(page)).toBe('#22211E')

  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(() => readAttr(page, 'data-paper')).toBe('light')
  expect(await readRootVar(page, '--paper')).toBe('#F4F0E6')
  expect(await readThemeColor(page)).toBe('#F4F0E6')

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(() => readAttr(page, 'data-paper')).toBe('dark')
  expect(await readThemeColor(page)).toBe('#22211E')
})

// ---------------------------------------------------------------------------
// --danger：浅色 × 4 马克笔 / 夜间 × 4 马克笔，花期元素上不变
// ---------------------------------------------------------------------------
for (const paper of ['light', 'dark'] as const) {
  test(`--danger 在 ${paper} × 4 种马克笔下正确，且花期元素上不变`, async ({
    page,
  }) => {
    const expected = paper === 'light' ? '#B3261E' : '#F5A28A'
    for (const marker of ['yellow', 'pink', 'blue', 'green']) {
      await gotoDesign(page, `?marker=${marker}&base=${paper}`)
      expect(await readRootVar(page, '--danger')).toBe(expected)

      await page.evaluate(() => {
        const el = document.createElement('div')
        el.setAttribute('id', 'danger-flower-probe')
        el.setAttribute('data-mode', 'flower')
        document.body.appendChild(el)
      })
      expect(
        await readElementVar(page, '#danger-flower-probe', '--danger'),
      ).toBe(expected)
      await page.evaluate(() => {
        const el = document.querySelector('#danger-flower-probe')
        if (el) el.remove()
      })
    }
  })
}

// ---------------------------------------------------------------------------
// T7：页面级花期函数决定 theme-color；局部花期样例不影响 theme-color
// ---------------------------------------------------------------------------
for (const paper of ['light', 'dark'] as const) {
  test(`T7：${paper} 下局部花期元素不改变 theme-color，页面级函数切换 --flower-paper/--paper`, async ({
    page,
  }) => {
    await gotoDesign(page, `?marker=blue&base=${paper}`)
    const normalPaper = await readRootVar(page, '--paper')
    const expected = {
      light: { paper: '#F8EAED', card: '#FDF5F7', marker: '#F4B6C8' },
      dark: { paper: '#2A2124', card: '#33282C', marker: '#E58FAA' },
    }[paper]

    await page.evaluate(() => {
      const el = document.createElement('div')
      el.setAttribute('id', 'flower-probe')
      el.setAttribute('data-mode', 'flower')
      document.body.appendChild(el)
    })

    expect(await readElementVar(page, '#flower-probe', '--paper')).toBe(
      expected.paper,
    )
    expect(await readElementVar(page, '#flower-probe', '--card')).toBe(
      expected.card,
    )
    expect(await readElementVar(page, '#flower-probe', '--marker')).toBe(
      expected.marker,
    )
    // 只有花期元素本身换色，根节点仍是普通纸色
    expect(await readRootVar(page, '--paper')).toBe(normalPaper)
    // 局部花期小样例不能影响 theme-color
    expect(await readThemeColor(page)).toBe(normalPaper)

    // 显式调用页面级花期函数后，theme-color = --flower-paper
    await page.evaluate(async () => {
      const modulePath = '/src/design/themes.ts'
      const mod = (await import(/* @vite-ignore */ modulePath)) as {
        setFlowerMode(active: boolean): void
      }
      mod.setFlowerMode(true)
    })
    await expect.poll(() => readThemeColor(page)).toBe(expected.paper)

    // 页面级花期状态（根节点 data-mode="flower"）替换 --marker
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-mode', 'flower')
    })
    expect(await readRootVar(page, '--marker')).toBe(expected.marker)

    await page.evaluate(async () => {
      const modulePath = '/src/design/themes.ts'
      const mod = (await import(/* @vite-ignore */ modulePath)) as {
        setFlowerMode(active: boolean): void
      }
      document.documentElement.removeAttribute('data-mode')
      mod.setFlowerMode(false)
    })
    await expect.poll(() => readThemeColor(page)).toBe(normalPaper)

    await page.evaluate(() => {
      const el = document.querySelector('#flower-probe')
      if (el) el.remove()
    })
  })
}

// ---------------------------------------------------------------------------
// 存储容错：旧格式、损坏 JSON、缺字段、非法值、抛异常
// ---------------------------------------------------------------------------
test.describe('存储容错', () => {
  const cases: {
    name: string
    raw: string
    paper: 'light' | 'dark'
    marker: string
  }[] = [
    {
      name: '旧格式主题（没有 v）整份回退',
      raw: JSON.stringify({ preset: 'blue-white', base: 'dark' }),
      paper: 'light',
      marker: 'yellow',
    },
    {
      name: '损坏的 JSON 整份回退',
      raw: '{broken',
      paper: 'light',
      marker: 'yellow',
    },
    {
      name: 'v=1 缺字段只回退字段',
      raw: JSON.stringify({ v: 1, marker: 'blue' }),
      paper: 'light',
      marker: 'blue',
    },
    {
      name: 'v=1 非法字段只回退该字段',
      raw: JSON.stringify({ v: 1, marker: 'purple', base: 'dark' }),
      paper: 'dark',
      marker: 'yellow',
    },
    {
      name: 'v=1 非法 base 只回退 base',
      raw: JSON.stringify({ v: 1, marker: 'green', base: 'white' }),
      paper: 'light',
      marker: 'green',
    },
    {
      name: 'v 不等于 1 整份回退',
      raw: JSON.stringify({ v: 2, marker: 'pink', base: 'dark' }),
      paper: 'light',
      marker: 'yellow',
    },
  ]

  for (const testCase of cases) {
    test(`${testCase.name}，页面正常且不写回存储`, async ({ page }) => {
      const errors = trackPageErrors(page)
      await page.emulateMedia({ colorScheme: 'light' })
      await seedTheme(page, testCase.raw)
      await gotoDesign(page)

      await expect(
        page.getByRole('heading', { name: '小日子 · 组件展示页' }),
      ).toBeVisible()
      expect(await readAttr(page, 'data-paper')).toBe(testCase.paper)
      expect(await readAttr(page, 'data-marker')).toBe(testCase.marker)
      expect(
        await page.evaluate(() => localStorage.getItem('xiaorizi.theme')),
      ).toBe(testCase.raw)
      expect(errors).toEqual([])
    })
  }

  test('存储读写抛异常时页面正常显示、无未捕获错误', async ({ page }) => {
    const errors = trackPageErrors(page)
    await page.emulateMedia({ colorScheme: 'light' })
    await page.addInitScript(() => {
      Storage.prototype.getItem = function () {
        throw new Error('blocked get')
      }
      Storage.prototype.setItem = function () {
        throw new Error('blocked set')
      }
    })

    await gotoDesign(page)
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页' }),
    ).toBeVisible()
    expect(await readAttr(page, 'data-paper')).toBe('light')
    expect(await readAttr(page, 'data-marker')).toBe('yellow')
    expect(await readThemeColor(page)).toBe('#F4F0E6')

    // 切换器在存储不可用时仍能预览，不报错
    await page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '粉' }).check()
    await page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '夜间手账' }).check()
    expect(await readAttr(page, 'data-paper')).toBe('dark')
    expect(await readAttr(page, 'data-marker')).toBe('pink')
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// 防闪屏
// ---------------------------------------------------------------------------
test('禁用 JS 且系统深色时，背景为夜间纸色而不是浅色', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    colorScheme: 'dark',
    viewport: { width: 390, height: 844 },
  })
  const page = await context.newPage()
  await page.goto(`${baseURL}/design`)

  const result = await page.evaluate(() => ({
    htmlBackground: getComputedStyle(document.documentElement).backgroundColor,
    bodyBackground: getComputedStyle(document.body).backgroundColor,
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
  }))
  expect(result.htmlBackground).toBe('rgb(34, 33, 30)')
  expect(result.bodyBackground).toBe('rgb(34, 33, 30)')
  expect(result.colorScheme).toBe('dark')
  await expect(
    page.locator(
      'meta[name="theme-color"][media="(prefers-color-scheme: dark)"]',
    ),
  ).toHaveAttribute('content', '#22211E')
  await expect(
    page.locator(
      'meta[name="theme-color"][media="(prefers-color-scheme: light)"]',
    ),
  ).toHaveAttribute('content', '#F4F0E6')
  await context.close()
})

test('阻断主脚本时，head 内联脚本已写好 data-paper/data-marker/theme-color', async ({
  page,
}) => {
  await page.route('**/src/main.tsx', (route) => route.abort())
  await seedTheme(
    page,
    JSON.stringify({ v: 1, marker: 'blue', base: 'dark' }),
  )
  await page.goto('/design')

  await expect.poll(() => readAttr(page, 'data-paper')).toBe('dark')
  expect(await readAttr(page, 'data-marker')).toBe('blue')
  expect(await readThemeColor(page)).toBe('#22211E')
  expect(await readRootVar(page, '--paper')).toBe('#22211E')
  await expect(page.locator('meta[name="theme-color"]')).toHaveCount(2)
  await expect(
    page.locator('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]'),
  ).toHaveAttribute('content', '#22211E')
  await expect(
    page.locator('meta[name="theme-color"][media="(prefers-color-scheme: light)"]'),
  ).toHaveAttribute('content', '#22211E')
})

test('用户选浅色时优先于系统深色（theme-color 两个 meta 都更新）', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await seedTheme(
    page,
    JSON.stringify({ v: 1, marker: 'yellow', base: 'light' }),
  )
  await gotoDesign(page)
  expect(await readAttr(page, 'data-paper')).toBe('light')
  expect(await readThemeColor(page)).toBe('#F4F0E6')
  await expect(
    page.locator('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]'),
  ).toHaveAttribute('content', '#F4F0E6')
  await expect(
    page.locator('meta[name="theme-color"][media="(prefers-color-scheme: light)"]'),
  ).toHaveAttribute('content', '#F4F0E6')
})

test('用户选深色时优先于系统浅色（theme-color 两个 meta 都更新）', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await seedTheme(
    page,
    JSON.stringify({ v: 1, marker: 'pink', base: 'dark' }),
  )
  await gotoDesign(page)
  expect(await readAttr(page, 'data-paper')).toBe('dark')
  expect(await readThemeColor(page)).toBe('#22211E')
  await expect(
    page.locator('meta[name="theme-color"][media="(prefers-color-scheme: light)"]'),
  ).toHaveAttribute('content', '#22211E')
  await expect(
    page.locator('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]'),
  ).toHaveAttribute('content', '#22211E')
})

// ---------------------------------------------------------------------------
// 主题切换器与网址参数
// ---------------------------------------------------------------------------
test('/design 切换器为两组 RadioOptions，带可读组名', async ({ page }) => {
  await gotoDesign(page)
  const markerGroup = page.getByRole('radiogroup', { name: '马克笔' })
  const baseGroup = page.getByRole('radiogroup', { name: '底色' })
  await expect(markerGroup).toBeVisible()
  await expect(baseGroup).toBeVisible()
  await expect(markerGroup.getByRole('radio')).toHaveCount(4)
  await expect(baseGroup.getByRole('radio')).toHaveCount(3)
  for (const value of ['yellow', 'pink', 'blue', 'green']) {
    await expect(
      markerGroup.locator(`[role="radio"][data-value="${value}"]`),
    ).toHaveCount(1)
  }
  for (const value of ['light', 'dark', 'system']) {
    await expect(
      baseGroup.locator(`[role="radio"][data-value="${value}"]`),
    ).toHaveCount(1)
  }
  for (const name of ['黄', '粉', '蓝', '绿']) {
    await expect(markerGroup.getByRole('radio', { name })).toHaveCount(1)
  }
  for (const name of ['浅色纸', '夜间手账', '跟随系统']) {
    await expect(page.getByRole('radio', { name })).toHaveCount(1)
  }
})

test('切换器只影响展示页，不写存储；离开 /design 后恢复存储主题', async ({
  page,
}) => {
  const errors = trackPageErrors(page)
  const storedRaw = JSON.stringify({ v: 1, marker: 'pink', base: 'dark' })
  await page.addInitScript((raw) => {
    const originalSetItem = Storage.prototype.setItem
    localStorage.setItem('xiaorizi.theme', raw)
    window.__themeWrites = []
    Storage.prototype.setItem = function (key, value) {
      window.__themeWrites.push([key, value])
      return originalSetItem.call(this, key, value)
    }
  }, storedRaw)

  await gotoDesign(page)
  expect(await readAttr(page, 'data-paper')).toBe('dark')
  expect(await readAttr(page, 'data-marker')).toBe('pink')
  await expect(page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '粉' })).toBeChecked()
  await expect(page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '夜间手账' })).toBeChecked()

  await page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '蓝' }).check()
  await page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '浅色纸' }).check()
  expect(await readAttr(page, 'data-paper')).toBe('light')
  expect(await readAttr(page, 'data-marker')).toBe('blue')
  expect(await readRootVar(page, '--marker')).toBe('#A9C8F5')
  expect(await readThemeColor(page)).toBe('#F4F0E6')
  expect(
    await page.evaluate(() => localStorage.getItem('xiaorizi.theme')),
  ).toBe(storedRaw)
  expect(await page.evaluate(() => window.__themeWrites.length)).toBe(0)

  // 通过 popstate 做站内导航离开 /design，触发展示页卸载清理
  await page.evaluate(() => {
    window.history.pushState({}, '', '/left-design')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect.poll(() => readAttr(page, 'data-paper')).toBe('dark')
  expect(await readAttr(page, 'data-marker')).toBe('pink')
  expect(await readRootVar(page, '--paper')).toBe('#22211E')
  expect(await readRootVar(page, '--marker')).toBe('#E58FAA')
  expect(await readThemeColor(page)).toBe('#22211E')
  expect(
    await page.evaluate(() => localStorage.getItem('xiaorizi.theme')),
  ).toBe(storedRaw)
  expect(await page.evaluate(() => window.__themeWrites.length)).toBe(0)
  expect(errors).toEqual([])
})

test('网址参数有效，非法值忽略，不写存储', async ({ page }) => {
  const storedRaw = JSON.stringify({ v: 1, marker: 'pink', base: 'light' })
  await seedTheme(page, storedRaw)

  await gotoDesign(page, '?marker=green&base=dark')
  expect(await readAttr(page, 'data-paper')).toBe('dark')
  expect(await readAttr(page, 'data-marker')).toBe('green')
  await expect(page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '绿' })).toBeChecked()
  await expect(page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '夜间手账' })).toBeChecked()
  expect(await readRootVar(page, '--marker')).toBe('#7CC79A')
  expect(
    await page.evaluate(() => localStorage.getItem('xiaorizi.theme')),
  ).toBe(storedRaw)

  await gotoDesign(page, '?marker=purple&base=white')
  expect(await readAttr(page, 'data-paper')).toBe('light')
  expect(await readAttr(page, 'data-marker')).toBe('pink')
  await expect(page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '粉' })).toBeChecked()
  await expect(page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '浅色纸' })).toBeChecked()

  await gotoDesign(page, '?marker=blue&base=nope')
  expect(await readAttr(page, 'data-paper')).toBe('light')
  expect(await readAttr(page, 'data-marker')).toBe('blue')
  expect(
    await page.evaluate(() => localStorage.getItem('xiaorizi.theme')),
  ).toBe(storedRaw)
})

test('已在 /design 时，站内只改网址参数也会生效', async ({ page }) => {
  const storedRaw = JSON.stringify({ v: 1, marker: 'pink', base: 'light' })
  await seedTheme(page, storedRaw)
  await gotoDesign(page)
  await expect(page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '粉' })).toBeChecked()
  await expect(page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '浅色纸' })).toBeChecked()
  expect(await readAttr(page, 'data-paper')).toBe('light')
  expect(await readAttr(page, 'data-marker')).toBe('pink')

  await page.evaluate(() => {
    window.history.pushState({}, '', '/design?marker=blue&base=dark')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect.poll(() => readAttr(page, 'data-paper')).toBe('dark')
  expect(await readAttr(page, 'data-marker')).toBe('blue')
  expect(await readRootVar(page, '--marker')).toBe('#7FA6E8')
  expect(await readThemeColor(page)).toBe('#22211E')
  await expect(page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '蓝' })).toBeChecked()
  await expect(page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '夜间手账' })).toBeChecked()

  await page.evaluate(() => {
    window.history.pushState({}, '', '/design?base=system')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect.poll(() => readAttr(page, 'data-paper')).toBe('light')
  expect(await readAttr(page, 'data-marker')).toBe('pink')
  await expect(page.getByRole('radiogroup', { name: '马克笔' }).getByRole('radio', { name: '粉' })).toBeChecked()
  await expect(page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '跟随系统' })).toBeChecked()
  expect(
    await page.evaluate(() => localStorage.getItem('xiaorizi.theme')),
  ).toBe(storedRaw)
})

test('指定底色预览后，离开 /design 恢复存储的跟随系统主题', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await seedTheme(
    page,
    JSON.stringify({ v: 1, marker: 'yellow', base: 'system' }),
  )
  await gotoDesign(page)
  expect(await readAttr(page, 'data-paper')).toBe('dark')

  await page.getByRole('radiogroup', { name: '底色' }).getByRole('radio', { name: '浅色纸' }).check()
  expect(await readAttr(page, 'data-paper')).toBe('light')

  await page.evaluate(() => {
    window.history.pushState({}, '', '/left-design-2')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect.poll(() => readAttr(page, 'data-paper')).toBe('dark')
  expect(await readAttr(page, 'data-marker')).toBe('yellow')
  expect(await readThemeColor(page)).toBe('#22211E')
})
