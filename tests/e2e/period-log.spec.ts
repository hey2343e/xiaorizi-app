/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'
import { gotoDesign } from './helpers.ts'

const SHOWCASE = '[data-showcase="period-log"]'

function section(page: Page) {
  return page.locator(SHOWCASE)
}

function mainForm(page: Page) {
  return section(page).getByRole('group', {
    name: '12月16日的今日记录',
    exact: true,
  })
}

function offlineForm(page: Page) {
  return section(page).getByRole('group', {
    name: '12月15日的今日记录',
    exact: true,
  })
}

interface LiveLog {
  flow: string | null
  mood: string | null
  symptoms: string[]
  discharge: string | null
  intimacy: string | null
  protection: string[]
  note: string | null
  [key: string]: unknown
}

interface LivePeriodServer {
  logs: Map<string, LiveLog>
  symptoms: Map<string, { id: string; name: string; deleted: boolean }>
  patches: Array<{ date: string; body: Record<string, unknown> }>
  creates: Array<Record<string, unknown>>
  deletes: string[]
  restores: string[]
}

function emptyLiveLog(): LiveLog {
  return {
    flow: null,
    mood: null,
    symptoms: [],
    discharge: null,
    intimacy: null,
    protection: [],
    note: null,
  }
}

function jsonRoute(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  })
}

/** 记一份只存在测试内存里的周期服务器：能看请求收到了什么、哪一天、几次。 */
async function mockLivePeriod(page: Page): Promise<LivePeriodServer> {
  const server: LivePeriodServer = {
    logs: new Map(),
    symptoms: new Map(),
    patches: [],
    creates: [],
    deletes: [],
    restores: [],
  }
  await page.route('**/api/period**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const path = url.pathname
    if (path === '/api/period' && method === 'GET') {
      await jsonRoute(route, 200, {
        cycles: [],
        symptoms: [...server.symptoms.values()],
      })
      return
    }
    if (path === '/api/period/logs' && method === 'GET') {
      await jsonRoute(route, 200, {
        logs: [...server.logs.entries()].map(([date, log]) => ({
          date,
          ...log,
          symptoms: [...log.symptoms],
          protection: [...log.protection],
        })),
      })
      return
    }
    const logMatch = /^\/api\/period\/logs\/([^/]+)$/.exec(path)
    if (logMatch && method === 'PATCH') {
      const date = decodeURIComponent(logMatch[1]!)
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>
      const patch = { ...body }
      delete patch.today
      const next = server.logs.get(date) ?? emptyLiveLog()
      for (const [key, value] of Object.entries(patch)) {
        if (
          key === 'symptoms' ||
          key === 'protection'
        ) {
          next[key] = [...((value as string[] | null) ?? [])]
        } else {
          next[key] = value
        }
      }
      server.logs.set(date, next)
      server.patches.push({ date, body: patch })
      await jsonRoute(route, 200, {
        log: {
          date,
          ...next,
          symptoms: [...next.symptoms],
          protection: [...next.protection],
        },
      })
      return
    }
    if (path === '/api/period/symptoms' && method === 'POST') {
      const body = (request.postDataJSON() ?? {}) as {
        id?: string
        name?: string
      }
      const id = String(body.id ?? '')
      const name = String(body.name ?? '')
      const sameName = [...server.symptoms.values()].find(
        (item) => !item.deleted && item.name === name,
      )
      if (sameName) {
        await jsonRoute(route, 200, { symptom: { ...sameName } })
        return
      }
      const symptom = { id, name, deleted: false }
      server.symptoms.set(id, symptom)
      server.creates.push({ id, name })
      await jsonRoute(route, 201, { symptom: { ...symptom } })
      return
    }
    const restoreMatch =
      /^\/api\/period\/symptoms\/([^/]+)\/restore$/.exec(path)
    if (restoreMatch && method === 'POST') {
      const id = decodeURIComponent(restoreMatch[1]!)
      const symptom = server.symptoms.get(id)
      if (!symptom) {
        await jsonRoute(route, 404, {
          error: { code: 'NOT_FOUND', message: '找不到这条记录' },
        })
        return
      }
      const duplicate = [...server.symptoms.values()].find(
        (item) =>
          item.id !== id && !item.deleted && item.name === symptom.name,
      )
      if (duplicate) {
        await jsonRoute(route, 409, {
          error: {
            code: 'INVALID_INPUT',
            message: `已经有「${symptom.name}」了`,
          },
        })
        return
      }
      symptom.deleted = false
      server.restores.push(id)
      await jsonRoute(route, 200, { symptom: { ...symptom } })
      return
    }
    const symptomMatch = /^\/api\/period\/symptoms\/([^/]+)$/.exec(path)
    if (symptomMatch && method === 'DELETE') {
      const id = decodeURIComponent(symptomMatch[1]!)
      const symptom = server.symptoms.get(id)
      if (!symptom || symptom.deleted) {
        await jsonRoute(route, 404, {
          error: { code: 'NOT_FOUND', message: '找不到这条记录' },
        })
        return
      }
      symptom.deleted = true
      server.deletes.push(id)
      await jsonRoute(route, 200, { ok: true })
      return
    }
    await jsonRoute(route, 404, {
      error: { code: 'NOT_FOUND', message: '没有这个接口' },
    })
  })
  return server
}

async function spyFetchKeepalive(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __fetchCalls?: Array<{
        url: string
        method: string
        keepalive: boolean
      }>
    }
    w.__fetchCalls = []
    const original = window.fetch.bind(window)
    window.fetch = function (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof Request
            ? input.url
            : String(input)
      w.__fetchCalls!.push({
        url,
        method: init?.method ?? 'GET',
        keepalive: init?.keepalive === true,
      })
      return original(input, init)
    } as typeof window.fetch
  })
}

async function leverPoint(
  slider: ReturnType<Page['locator']>,
  ratio: number,
): Promise<{ x: number; y: number }> {
  const box = await slider.boundingBox()
  if (!box) throw new Error('找不到拨杆')
  return {
    x: box.x + 20 + ratio * (box.width - 40),
    y: box.y + box.height / 2,
  }
}

test.describe('今日记录：流量拨杆', () => {
  test('拖、点刻度、方向键、删除键回到没记；拖的时候页面不跟着滚', async ({
    page,
  }) => {
    await gotoDesign(page)
    const form = mainForm(page)
    const slider = form.getByRole('slider', { name: '12月16日，流量' })
    await slider.scrollIntoViewIfNeeded()
    const label = form.locator('.hd-log__name em').first()

    await expect(slider).toHaveAttribute('aria-valuetext', '没记')
    await expect(slider).toHaveAttribute('data-none', '')
    await expect(label).toHaveText('没记')
    await expect(label).toHaveAttribute('data-none', 'true')

    // 点第二档刻度（中）
    const tick = await leverPoint(slider, 2 / 3)
    await page.mouse.click(tick.x, tick.y)
    await expect(slider).toHaveAttribute('aria-valuetext', '中')
    await expect(label).toHaveText('中')
    await expect(label).not.toHaveAttribute('data-none')

    // 从左边拖到右边（多），途中页面不滚
    const before = await page.evaluate(() => window.scrollY)
    const start = await leverPoint(slider, 0.1)
    const end = await leverPoint(slider, 0.92)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y + 5, { steps: 10 })
    expect(await page.evaluate(() => window.scrollY)).toBe(before)
    await page.mouse.up()
    await expect(slider).toHaveAttribute('aria-valuetext', '多')
    await expect(label).toHaveText('多')

    // 方向键换档
    await slider.focus()
    await page.keyboard.press('ArrowLeft')
    await expect(slider).toHaveAttribute('aria-valuetext', '中')
    await page.keyboard.press('ArrowRight')
    await expect(slider).toHaveAttribute('aria-valuetext', '多')
    await page.keyboard.press('Home')
    await expect(slider).toHaveAttribute('aria-valuetext', '无')
    await expect(label).toHaveText('无')
    await expect(label).not.toHaveAttribute('data-none')

    // 删除键回到没记
    await page.keyboard.press('Delete')
    await expect(slider).toHaveAttribute('aria-valuetext', '没记')
    await expect(label).toHaveText('没记')
    await expect(label).toHaveAttribute('data-none', 'true')

    // 再点一次已选的那档也变回没记
    const noneTick = await leverPoint(slider, 0)
    await page.mouse.click(noneTick.x, noneTick.y)
    await expect(slider).toHaveAttribute('aria-valuetext', '无')
    await page.mouse.click(noneTick.x, noneTick.y)
    await expect(slider).toHaveAttribute('aria-valuetext', '没记')
  })
})

test.describe('备注：离开页面马上存，断网不丢字', () => {
  test('切到后台、关页面时马上把没到 600 毫秒的字存上，只发一次，关页面用保活请求', async ({
    page,
  }) => {
    const server = await mockLivePeriod(page)
    await spyFetchKeepalive(page)
    await gotoDesign(page, '?live=1')
    const live = page.locator('[data-showcase="period-log-live"]')
    const note = live.getByRole('textbox', { name: '12月16日，备注' })
    await expect(note).toBeVisible()

    await note.fill('切后台前写的')
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect.poll(() => server.patches.length).toBe(1)
    expect(server.patches[0]).toMatchObject({
      date: '2026-12-16',
      body: { note: '切后台前写的' },
    })

    // 同一个隐藏状态又触发 pagehide：不能重复发。
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await page.waitForTimeout(120)
    expect(server.patches).toHaveLength(1)

    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await note.fill('关页面前写的')
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await expect.poll(() => server.patches.length).toBe(2)
    expect(server.patches[1]).toMatchObject({
      date: '2026-12-16',
      body: { note: '关页面前写的' },
    })
    const fetches = await page.evaluate(() =>
      (
        window as unknown as {
          __fetchCalls: Array<{
            url: string
            method: string
            keepalive: boolean
          }>
        }
      ).__fetchCalls.filter(
        (call) =>
          call.method === 'PATCH' && call.url.includes('/api/period/logs/'),
      ),
    )
    expect(fetches).toHaveLength(2)
    expect(fetches.every((call) => call.keepalive)).toBe(true)
  })

  test('正打字时断网：字留在框里写没存上，联网后再存；换天草稿跟着原来那天', async ({
    page,
  }) => {
    const server = await mockLivePeriod(page)
    await gotoDesign(page, '?live=1')
    const live = page.locator('[data-showcase="period-log-live"]')
    const note = live.getByRole('textbox', { name: '12月16日，备注' })
    await expect(note).toBeVisible()

    await note.fill('断网前打的字')
    await page.context().setOffline(true)
    await expect(live.getByText('没存上')).toBeVisible({ timeout: 3000 })
    await expect(note).toHaveValue('断网前打的字')
    expect(server.patches).toHaveLength(0)

    await page.context().setOffline(false)
    await expect
      .poll(() => server.patches.length, { timeout: 5000 })
      .toBe(1)
    expect(server.patches[0]).toMatchObject({
      date: '2026-12-16',
      body: { note: '断网前打的字' },
    })
    expect(server.patches).toHaveLength(1)
    await expect(note).toHaveValue('断网前打的字')
    await expect(live.getByText('没存上')).toHaveCount(0)

    // 没到 600 毫秒就换到另一天：草稿只存到原来那天，不能存到新的一天。
    await note.fill('16号没等计时就换天')
    await live
      .locator('button[data-live-day="2026-12-15"]')
      .evaluate((element) => (element as HTMLButtonElement).click())
    await expect.poll(() => server.patches.length, { timeout: 3000 }).toBe(2)
    expect(server.patches[1]).toMatchObject({
      date: '2026-12-16',
      body: { note: '16号没等计时就换天' },
    })
    expect(server.patches.some((patch) => patch.date === '2026-12-15')).toBe(
      false,
    )
    const nextNote = live.getByRole('textbox', { name: '12月15日，备注' })
    await expect(nextNote).toHaveValue('')
    await nextNote.fill('15号写的')
    await nextNote.blur()
    await expect
      .poll(() =>
        server.patches.some(
          (patch) =>
            patch.date === '2026-12-15' &&
            patch.body.note === '15号写的',
        ),
      )
      .toBe(true)
  })

  test('症状删掉提示删掉了·撤销，撤销后那天的勾回来；再加同名的不会有两个', async ({
    page,
  }) => {
    const server = await mockLivePeriod(page)
    await gotoDesign(page, '?live=1')
    const live = page.locator('[data-showcase="period-log-live"]')
    const form = live.getByRole('group', {
      name: '12月16日的今日记录',
      exact: true,
    })
    await expect(form).toBeVisible()
    const symptoms = form.getByRole('toolbar', {
      name: '12月16日，症状',
      exact: true,
    })

    await symptoms.getByRole('button', { name: /自定义/ }).click()
    const input = symptoms.getByRole('textbox', { name: /新症状的名字/ })
    await input.fill('肩膀酸')
    await input.press('Enter')
    await expect.poll(() => server.creates.length).toBe(1)
    const id = String(server.creates[0]!.id)
    const key = `custom:${id}`
    await expect
      .poll(() => server.logs.get('2026-12-16')?.symptoms ?? [])
      .toEqual([key])
    const chip = symptoms.getByRole('button', {
      name: '12月16日，肩膀酸',
      exact: true,
    })
    await expect(chip).toHaveAttribute('aria-pressed', 'true')

    await symptoms.getByRole('button', { name: /自定义/ }).click()
    await symptoms.getByRole('button', { name: /删除 肩膀酸/ }).click()
    const toast = live.getByRole('status').filter({ hasText: '删掉了' })
    await expect(toast).toBeVisible()
    await expect(toast).toContainText('撤销')
    await expect.poll(() => server.deletes).toContain(id)
    await expect
      .poll(() => server.logs.get('2026-12-16')?.symptoms ?? [])
      .toEqual([])

    await toast.getByRole('button', { name: '撤销', exact: true }).click()
    await expect.poll(() => server.restores).toContain(id)
    await expect
      .poll(() => server.logs.get('2026-12-16')?.symptoms ?? [])
      .toEqual([key])
    const chipAfterUndo = symptoms.getByRole('button', {
      name: '12月16日，肩膀酸',
      exact: true,
    })
    await expect(chipAfterUndo).toHaveAttribute('aria-pressed', 'true')

    // 删掉以后又加同名的：恢复原来那条，不出现两个。
    await symptoms.getByRole('button', { name: /自定义/ }).click()
    await symptoms.getByRole('button', { name: /删除 肩膀酸/ }).click()
    await expect.poll(() => server.deletes.length).toBe(2)
    await expect
      .poll(() => server.logs.get('2026-12-16')?.symptoms ?? [])
      .toEqual([])
    await input.fill('肩膀酸')
    await input.press('Enter')
    await expect.poll(() => server.restores.length).toBe(2)
    await expect
      .poll(() => server.logs.get('2026-12-16')?.symptoms ?? [])
      .toEqual([key])
    expect(server.creates).toHaveLength(1)
    expect(
      [...server.symptoms.values()].filter(
        (item) => item.name === '肩膀酸' && !item.deleted,
      ),
    ).toHaveLength(1)
    const chips = symptoms.getByRole('button', {
      name: '12月16日，肩膀酸',
      exact: true,
    })
    await expect(chips).toHaveCount(1)
    await expect(chips).toHaveAttribute('aria-pressed', 'true')
  })
})

test.describe('加减数字：按住连着变', () => {
  test('按住连着变时失去焦点就停下，不再继续变', async ({ page }) => {
    await gotoDesign(page)
    const stepper = section(page).getByRole('group', {
      name: '一般多久来一次',
      exact: true,
    })
    const plus = stepper.getByRole('button', {
      name: '一般多久来一次，多一天',
    })
    const value = stepper.locator('.hd-num b')
    await expect(value).toHaveText('28')
    await plus.scrollIntoViewIfNeeded()
    await plus.focus()
    const box = await plus.boundingBox()
    if (!box) throw new Error('找不到加一天的按钮')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await expect.poll(async () => Number(await value.textContent())).toBeGreaterThan(29)
    await page.waitForTimeout(520)
    // 先失焦再读，读数必须在失焦之后，不能两次操作之间又跳一下。
    const afterBlur = await page.evaluate(async () => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur()
      }
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
      const group = [...document.querySelectorAll<HTMLElement>('[role="group"]')]
        .find((element) => element.getAttribute('aria-label') === '一般多久来一次')
      return group?.querySelector('.hd-num b')?.textContent ?? ''
    })
    await page.waitForTimeout(500)
    expect(await value.textContent()).toBe(afterBlur)
    await page.mouse.up()
  })
})

test.describe('今日记录：心情花盘', () => {
  test('点开再选、按住滑过去松手、选已选的变没记、Esc 和返回键关掉、焦点回到按钮', async ({
    page,
  }) => {
    await gotoDesign(page)
    const form = mainForm(page)
    const mood = form.getByRole('button', { name: /^12月16日，心情：/ })
    await mood.scrollIntoViewIfNeeded()
    await expect(mood).toHaveAttribute('aria-label', '12月16日，心情：没记')

    // 点开再选
    await mood.click()
    const bloom = page.locator('.hd-bloom')
    await expect(bloom).toBeVisible()
    await expect(bloom).toHaveAttribute('data-mode', 'flower')
    await expect(bloom.locator('.hd-petal')).toHaveCount(7)
    await page.getByRole('button', { name: '开心', exact: true }).click()
    await expect(bloom).toHaveCount(0)
    await expect(mood).toHaveAttribute('aria-label', '12月16日，心情：开心')
    await expect(mood).toBeFocused()

    // 选已选的变没记
    await mood.click()
    await page.getByRole('button', { name: '开心', exact: true }).click()
    await expect(mood).toHaveAttribute('aria-label', '12月16日，心情：没记')

    // 按住开花，滑到第三片「敏感」松手
    const moodBox = await mood.boundingBox()
    if (!moodBox) throw new Error('找不到心情按钮')
    await page.mouse.move(
      moodBox.x + moodBox.width / 2,
      moodBox.y + moodBox.height / 2,
    )
    await page.mouse.down()
    await expect(bloom).toBeVisible()
    const core = await bloom.locator('.hd-bloom__core').boundingBox()
    if (!core) throw new Error('找不到花心')
    const angle = (2 * Math.PI * 2) / 7
    const cx = core.x + core.width / 2
    const cy = core.y + core.height / 2
    await page.mouse.move(cx + Math.sin(angle) * 90, cy - Math.cos(angle) * 90, {
      steps: 8,
    })
    await page.mouse.up()
    await expect(bloom).toHaveCount(0)
    await expect(mood).toHaveAttribute('aria-label', '12月16日，心情：敏感')
    await expect(mood).toBeFocused()

    // Esc 关掉
    await mood.click()
    await expect(bloom).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(bloom).toHaveCount(0)
    await expect(mood).toBeFocused()

    // 手机返回键关掉，不离开页面
    await mood.click()
    await expect(bloom).toBeVisible()
    await page.goBack()
    await expect(bloom).toHaveCount(0)
    await expect(page).toHaveURL(/\/design/)
    await expect(mood).toBeFocused()
  })

  test('花盘靠屏幕最边上时不超出', async ({ page }) => {
    await gotoDesign(page)
    const form = mainForm(page)
    const mood = form.getByRole('button', { name: /^12月16日，心情：/ })
    await mood.scrollIntoViewIfNeeded()

    for (const width of [320, 412]) {
      await page.setViewportSize({ width, height: 720 })
      await expect(page.locator(SHOWCASE)).toBeVisible()
      await mood.scrollIntoViewIfNeeded()
      const box = await mood.boundingBox()
      if (!box) throw new Error('找不到心情按钮')
      // 点在按钮最右边，靠近屏幕右边
      await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2)
      const bloom = page.locator('.hd-bloom')
      await expect(bloom).toBeVisible()
      const metrics = await page.evaluate(() => {
        const vw = window.innerWidth
        const vh = window.innerHeight
        const core = document.querySelector('.hd-bloom__core')!.getBoundingClientRect()
        const petals = [
          ...document.querySelectorAll<HTMLElement>('.hd-petal'),
        ].map((petal) => {
          const rect = petal.getBoundingClientRect()
          return {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
          }
        })
        return {
          vw,
          vh,
          core: {
            left: core.left,
            right: core.right,
            top: core.top,
            bottom: core.bottom,
          },
          petals,
        }
      })
      expect(metrics.core.left).toBeGreaterThanOrEqual(-1)
      expect(metrics.core.right).toBeLessThanOrEqual(metrics.vw + 1)
      expect(metrics.core.top).toBeGreaterThanOrEqual(-1)
      expect(metrics.core.bottom).toBeLessThanOrEqual(metrics.vh + 1)
      for (const rect of metrics.petals) {
        expect(rect.left).toBeGreaterThanOrEqual(-1)
        expect(rect.right).toBeLessThanOrEqual(metrics.vw + 1)
        expect(rect.top).toBeGreaterThanOrEqual(-1)
        expect(rect.bottom).toBeLessThanOrEqual(metrics.vh + 1)
      }
      await page.keyboard.press('Escape')
      await expect(bloom).toHaveCount(0)
    }
  })

  test('减少动态效果时花盘直接出现', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoDesign(page)
    const mood = mainForm(page).getByRole('button', {
      name: /^12月16日，心情：/,
    })
    await mood.scrollIntoViewIfNeeded()
    await mood.click()
    const bloom = page.locator('.hd-bloom')
    await expect(bloom).toBeVisible()
    const animations = await page.evaluate(() => {
      const element = document.querySelector('.hd-bloom')!
      return {
        bloom: getComputedStyle(element).animationName,
        petals: [
          ...document.querySelectorAll<HTMLElement>('.hd-petal'),
        ].map((petal) => getComputedStyle(petal).animationName),
        running: element.getAnimations({ subtree: true }).filter(
          (animation) => animation.playState === 'running',
        ).length,
      }
    })
    expect(animations.bloom).toBe('none')
    expect(animations.petals.every((name) => name === 'none')).toBe(true)
    expect(animations.running).toBe(0)
  })

  test('没有心情图时没有失败请求、控制台没有报错', async ({ page }) => {
    const errors: string[] = []
    const failed: string[] = []
    const moodRequests: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    page.on('requestfailed', (request) => failed.push(request.url()))
    page.on('request', (request) => {
      if (/\/moods\/[^/]+\.webp(\?|$)/.test(request.url())) {
        moodRequests.push(request.url())
      }
    })
    await gotoDesign(page)
    const mood = mainForm(page).getByRole('button', {
      name: /^12月16日，心情：/,
    })
    await mood.scrollIntoViewIfNeeded()
    await mood.click()
    const bloom = page.locator('.hd-bloom')
    await expect(bloom).toBeVisible()
    // 没有图就只显示名字，不出现坏掉的图
    const images = await bloom.locator('img').evaluateAll((elements) =>
      elements.map((element) => ({
        src: element.getAttribute('src') ?? '',
        complete: (element as HTMLImageElement).complete,
        width: (element as HTMLImageElement).naturalWidth,
      })),
    )
    for (const image of images) {
      expect(image.src).not.toBe('')
      expect(image.complete).toBe(true)
      expect(image.width).toBeGreaterThan(0)
    }
    expect(await bloom.locator('img').count()).toBe(0)
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await expect(bloom).toHaveCount(0)
    await page.waitForTimeout(100)
    expect(moodRequests).toEqual([])
    expect(failed).toEqual([])
    expect(errors).toEqual([])
  })
})

test.describe('今日记录：症状', () => {
  test('加、选、删；删掉的自定义症状只在那天本来就选了时显示；断网时点不动', async ({
    page,
  }) => {
    await gotoDesign(page)
    const form = mainForm(page)
    const symptoms = form.getByRole('toolbar', {
      name: '12月16日，症状',
      exact: true,
    })

    // 删掉但那天选了的「老毛病」还显示；没选的不显示
    await expect(
      symptoms.getByRole('button', { name: '12月16日，老毛病', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true')

    // 选内置症状
    const pain = symptoms.getByRole('button', {
      name: '12月16日，痛经',
      exact: true,
    })
    await pain.click()
    await expect(pain).toHaveAttribute('aria-pressed', 'true')
    await pain.click()
    await expect(pain).toHaveAttribute('aria-pressed', 'false')

    // 加一个自定义症状，自动选上
    await symptoms.getByRole('button', { name: /自定义/ }).click()
    const input = symptoms.getByRole('textbox', { name: /新症状的名字/ })
    await expect(input).toBeFocused()
    await input.fill('肩膀酸')
    await input.press('Enter')
    await expect(input).toHaveCount(0)
    const newChip = symptoms.getByRole('button', {
      name: '12月16日，肩膀酸',
      exact: true,
    })
    await expect(newChip).toBeVisible()
    await expect(newChip).toHaveAttribute('aria-pressed', 'true')

    // 和内置同名：选上已有的，不重复新建
    await symptoms.getByRole('button', { name: /自定义/ }).click()
    const input2 = symptoms.getByRole('textbox', { name: /新症状的名字/ })
    await input2.fill('痛经')
    await input2.press('Enter')
    await expect(form.locator('.hd-log__tip')).toContainText('已经有')
    await expect(pain).toHaveAttribute('aria-pressed', 'true')
    await expect(
      symptoms.getByRole('button', { name: /删除 痛经/ }),
    ).toHaveCount(0)

    // 输入时自己加的带 ×，点了删掉
    await symptoms.getByRole('button', { name: /自定义/ }).click()
    const remove = symptoms.getByRole('button', { name: /删除 肩膀酸/ })
    await expect(remove).toBeVisible()
    await remove.click()
    await expect(
      symptoms.getByRole('button', { name: '12月16日，肩膀酸', exact: true }),
    ).toHaveCount(0)
    await expect(symptoms.getByRole('button', { name: /删除 肩膀酸/ })).toHaveCount(0)

    // 断网时能看不能点
    const offline = offlineForm(page)
    const offlinePain = offline.getByRole('button', { name: /痛经/ })
    await expect(offlinePain).toBeDisabled()
    await expect(offlinePain).toHaveAttribute('aria-pressed', 'true')
    const box = await offlinePain.boundingBox()
    if (box) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    }
    await expect(offlinePain).toHaveAttribute('aria-pressed', 'true')
    await expect(
      offline.getByRole('button', { name: /自定义/ }),
    ).toBeDisabled()
    await expect(offline.locator('textarea')).toBeDisabled()
    await expect(offline.locator('.hd-lever')).toHaveAttribute('inert', '')
    await expect(
      offline.getByRole('radio', { name: /12月15日，无/ }).first(),
    ).toBeDisabled()
  })
})

test.describe('今日记录：布局和表单区分', () => {
  test('320、360、412 宽，字放大到最大档：没有横向滚动、没有字被切掉', async ({
    page,
  }) => {
    for (const width of [320, 360, 412]) {
      await page.setViewportSize({ width, height: 760 })
      await gotoDesign(page)
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '125%'
      })
      const form = mainForm(page)
      // 打开保护措施，把展开的内容也算进来
      await form.getByRole('radio', { name: '12月16日，有', exact: true }).click()
      await expect(form.locator('.hd-unfold[data-open]')).toBeVisible()
      await page.waitForTimeout(80)
      const metrics = await page.evaluate(() => {
        const root = document.querySelector<HTMLElement>(
          '[data-showcase="period-log"]',
        )!
        const overflow: string[] = []
        const clipped: string[] = []
        const range = document.createRange()
        for (const element of [...root.querySelectorAll<HTMLElement>('*')]) {
          const style = getComputedStyle(element)
          if (style.display === 'none' || style.visibility === 'hidden') continue
          const rect = element.getBoundingClientRect()
          if (rect.width === 0 && rect.height === 0) continue
          if (rect.left < -0.5 || rect.right > window.innerWidth + 0.5) {
            overflow.push(
              `${element.tagName}.${element.className}: ${rect.left.toFixed(1)}..${rect.right.toFixed(1)}`,
            )
          }
          if (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT') continue
          for (const node of [...element.childNodes]) {
            if (
              node.nodeType !== Node.TEXT_NODE ||
              (node.textContent ?? '').trim() === ''
            ) {
              continue
            }
            range.selectNodeContents(node)
            for (const textRect of [...range.getClientRects()]) {
              if (
                textRect.left < rect.left - 3 ||
                textRect.right > rect.right + 3 ||
                textRect.top < rect.top - 3 ||
                textRect.bottom > rect.bottom + 3
              ) {
                clipped.push(
                  `${element.tagName}.${element.className}: ${node.textContent?.trim()} (${textRect.left.toFixed(1)}..${textRect.right.toFixed(1)} / ${rect.left.toFixed(1)}..${rect.right.toFixed(1)})`,
                )
              }
            }
          }
        }
        for (const field of [
          ...root.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>(
            'textarea, input',
          ),
        ]) {
          // .hd-grow 的隐藏镜像和输入框边框差 2px，多行时只允许多出这一点。
          if (
            field.scrollWidth > field.clientWidth + 1 ||
            field.scrollHeight > field.clientHeight + 2
          ) {
            clipped.push(
              `输入框溢出：${field.getAttribute('aria-label') ?? ''} (${field.scrollWidth}/${field.clientWidth}, ${field.scrollHeight}/${field.clientHeight})`,
            )
          }
        }
        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          bodyScrollWidth: document.body.scrollWidth,
          rootScrollWidth: root.scrollWidth,
          rootClientWidth: root.clientWidth,
          overflow,
          clipped,
        }
      })
      expect(metrics.scrollWidth, `${width}px`).toBeLessThanOrEqual(
        metrics.clientWidth,
      )
      expect(metrics.bodyScrollWidth, `${width}px`).toBeLessThanOrEqual(
        metrics.clientWidth,
      )
      expect(metrics.rootScrollWidth, `${width}px`).toBeLessThanOrEqual(
        metrics.rootClientWidth + 1,
      )
      expect(metrics.overflow, `${width}px`).toEqual([])
      expect(metrics.clipped, `${width}px`).toEqual([])
    }
  })

  test('同页两份表单的 id 和读屏名字不撞', async ({ page }) => {
    await gotoDesign(page)
    const ids = await page
      .locator(`${SHOWCASE} [id]`)
      .evaluateAll((elements) => elements.map((element) => element.id))
    expect(new Set(ids).size).toBe(ids.length)

    const main = mainForm(page)
    const offline = offlineForm(page)
    // 两份表单的外层名字不同
    await expect(main).toHaveAttribute('aria-label', '12月16日的今日记录')
    await expect(offline).toHaveAttribute('aria-label', '12月15日的今日记录')
    // 同为流量拨杆，读屏名字不同
    await expect(main.getByRole('slider', { name: '12月16日，流量' })).toBeVisible()
    await expect(offline.getByRole('slider', { name: '12月15日，流量' })).toBeVisible()
    // 同为心情按钮，读屏名字不同
    await expect(main.getByRole('button', { name: /^12月16日，心情：/ })).toBeVisible()
    await expect(offline.getByRole('button', { name: /^12月15日，心情：/ })).toBeVisible()
    // 同为备注输入框，读屏名字不同
    await expect(main.getByRole('textbox', { name: '12月16日，备注' })).toBeVisible()
    await expect(
      offline.getByRole('textbox', { name: '12月15日，备注' }),
    ).toBeVisible()
  })
})
