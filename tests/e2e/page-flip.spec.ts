/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { accountAt } from './accounts.ts'
import { installClock, loginWith } from './calendar-data-helpers.ts'
import {
  dialog,
  fillEventTitle,
  setDateField,
  topAddButton,
  waitSheetIn,
} from './calendar-edit-helpers.ts'

const DEFAULT_TIME = new Date('2026-12-24T09:00:00+08:00')

type AccountPool =
  | 'calendarUsers'
  | 'calendarEditUsers'
  | 'categoryUsers'
  | 'todayUsers'

interface FlipWindow extends Window {
  __leafAnims?: Animation[]
  __previousAnimate?: typeof Element.prototype.animate
  __flipProbe?: {
    leafSeen: boolean
    movingSeen: boolean
    animateCalls: number
  }
  __flipObserver?: MutationObserver
  __paperTexUploads?: number
  __paperDraws?: number
  __paperTextures?: number
  __paperCreateImage?: number
}

/** 让这台浏览器拿不到 webgl2，新翻法会退回原来的复印件，旧测试测的还是复印件。 */
async function disableWebgl2(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...args: unknown[]
    ): unknown {
      if (type === 'webgl2') return null
      return (
        original as unknown as (
          this: HTMLCanvasElement,
          type: string,
          ...rest: unknown[]
        ) => unknown
      ).call(this, type, ...args)
    } as typeof HTMLCanvasElement.prototype.getContext
  })
}

/** 记下新翻法在 WebGL 里的动作：传了几张图、画了几帧、还留着几张纹理。 */
async function probePaper(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as FlipWindow
    w.__paperTexUploads = 0
    w.__paperDraws = 0
    w.__paperTextures = 0
    if (typeof WebGL2RenderingContext === 'undefined') return
    const proto = WebGL2RenderingContext.prototype as unknown as {
      texImage2D: (...args: unknown[]) => unknown
      drawArrays: (...args: unknown[]) => unknown
      createTexture: (...args: unknown[]) => unknown
      deleteTexture: (...args: unknown[]) => unknown
    }
    const texImage2D = proto.texImage2D
    proto.texImage2D = function (
      this: WebGL2RenderingContext,
      ...args: unknown[]
    ): unknown {
      w.__paperTexUploads = (w.__paperTexUploads ?? 0) + 1
      return texImage2D.apply(this, args)
    }
    const drawArrays = proto.drawArrays
    proto.drawArrays = function (
      this: WebGL2RenderingContext,
      ...args: unknown[]
    ): unknown {
      w.__paperDraws = (w.__paperDraws ?? 0) + 1
      return drawArrays.apply(this, args)
    }
    const createTexture = proto.createTexture
    proto.createTexture = function (
      this: WebGL2RenderingContext,
      ...args: unknown[]
    ): unknown {
      w.__paperTextures = (w.__paperTextures ?? 0) + 1
      return createTexture.apply(this, args)
    }
    const deleteTexture = proto.deleteTexture
    proto.deleteTexture = function (
      this: WebGL2RenderingContext,
      ...args: unknown[]
    ): unknown {
      w.__paperTextures = (w.__paperTextures ?? 0) - 1
      return deleteTexture.apply(this, args)
    }
  })
}

async function paperUploads(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as FlipWindow).__paperTexUploads ?? 0,
  )
}

async function waitUploadsAtLeast(
  page: Page,
  atLeast: number,
  timeout = 8000,
): Promise<void> {
  await expect
    .poll(() => paperUploads(page), { timeout })
    .toBeGreaterThanOrEqual(atLeast)
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
}

/** 等三页都拍好、闲着不再传图。 */
async function waitPaperIdle(page: Page, timeout = 10000): Promise<void> {
  const canvas = page.locator('canvas.hd-paper-flip')
  await expect(canvas).toHaveCount(1, { timeout })
  let last = -1
  let stable = 0
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const count = await paperUploads(page)
    if (count === last) stable += 1
    else {
      last = count
      stable = 0
    }
    if (stable >= 4) return
    await page.waitForTimeout(80)
  }
  throw new Error('等新翻法把三页拍好超时了')
}

async function pagesBox(
  page: Page,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await mainPagesRoot(page).boundingBox()
  if (!box) throw new Error('找不到月历区域')
  return box
}

async function screenshotBase64(page: Page): Promise<string> {
  const data = await page.screenshot({ scale: 'css' })
  return data.toString('base64')
}

interface ImageRegion {
  x: number
  y: number
  width: number
  height: number
}

/** 两张截图的像素差：平均每通道差多少、差得明显的像素占多少。 */
async function compareScreenshots(
  page: Page,
  first: string,
  second: string,
  region: ImageRegion,
): Promise<{ mean: number; fraction: number }> {
  return page.evaluate(
    async ({ a, b, area }) => {
      const load = async (text: string): Promise<ImageData> => {
        const image = new Image()
        image.src = `data:image/png;base64,${text}`
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        const ctx = canvas.getContext('2d', {
          willReadFrequently: true,
        })!
        ctx.drawImage(image, 0, 0)
        return ctx.getImageData(0, 0, canvas.width, canvas.height)
      }
      const [one, two] = await Promise.all([load(a), load(b)])
      const sx = one.width / window.innerWidth
      const sy = one.height / window.innerHeight
      const x0 = Math.max(0, Math.floor(area.x * sx))
      const y0 = Math.max(0, Math.floor(area.y * sy))
      const x1 = Math.min(one.width, Math.ceil((area.x + area.width) * sx))
      const y1 = Math.min(one.height, Math.ceil((area.y + area.height) * sy))
      let sum = 0
      let changed = 0
      let count = 0
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const index = (y * one.width + x) * 4
          const dr = Math.abs(one.data[index]! - two.data[index]!)
          const dg = Math.abs(one.data[index + 1]! - two.data[index + 1]!)
          const db = Math.abs(one.data[index + 2]! - two.data[index + 2]!)
          sum += (dr + dg + db) / 3
          if (Math.max(dr, dg, db) > 40) changed += 1
          count += 1
        }
      }
      return {
        mean: count === 0 ? 0 : sum / count,
        fraction: count === 0 ? 0 : changed / count,
      }
    },
    { a: first, b: second, area: region },
  )
}

/** 一块区域的平均亮度（0 到 255）。 */
async function regionLuminance(
  page: Page,
  png: string,
  region: ImageRegion,
): Promise<number> {
  return page.evaluate(
    async ({ data, area }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(image, 0, 0)
      const sx = canvas.width / window.innerWidth
      const sy = canvas.height / window.innerHeight
      const x0 = Math.max(0, Math.floor(area.x * sx))
      const y0 = Math.max(0, Math.floor(area.y * sy))
      const x1 = Math.min(canvas.width, Math.ceil((area.x + area.width) * sx))
      const y1 = Math.min(canvas.height, Math.ceil((area.y + area.height) * sy))
      const pixels = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data
      let sum = 0
      for (let index = 0; index < pixels.length; index += 4) {
        sum +=
          0.2126 * pixels[index]! +
          0.7152 * pixels[index + 1]! +
          0.0722 * pixels[index + 2]!
      }
      return sum / (pixels.length / 4)
    },
    { data: png, area: region },
  )
}

/** 一块区域里接近指定颜色的像素有多少。 */
async function countColor(
  page: Page,
  png: string,
  region: ImageRegion,
  target: { r: number; g: number; b: number },
  tolerance = 24,
): Promise<{ count: number; total: number }> {
  return page.evaluate(
    async ({ data, area, color, tol }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(image, 0, 0)
      const sx = canvas.width / window.innerWidth
      const sy = canvas.height / window.innerHeight
      const x0 = Math.max(0, Math.floor(area.x * sx))
      const y0 = Math.max(0, Math.floor(area.y * sy))
      const x1 = Math.min(canvas.width, Math.ceil((area.x + area.width) * sx))
      const y1 = Math.min(canvas.height, Math.ceil((area.y + area.height) * sy))
      const pixels = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data
      let count = 0
      for (let index = 0; index < pixels.length; index += 4) {
        if (
          Math.abs(pixels[index]! - color.r) <= tol &&
          Math.abs(pixels[index + 1]! - color.g) <= tol &&
          Math.abs(pixels[index + 2]! - color.b) <= tol
        ) {
          count += 1
        }
      }
      return { count, total: pixels.length / 4 }
    },
    { data: png, area: region, color: target, tol: tolerance },
  )
}

/** 把一条日程加成蓝色分类（学习），方便在画布像素里认出它。 */
async function addBlueEvent(page: Page, title: string): Promise<void> {
  await topAddButton(page).click()
  const sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  await fillEventTitle(sheet, title)
  await sheet
    .locator('button.hd-row')
    .filter({ hasText: '更多选项' })
    .click()
  await sheet
    .locator('button.hd-row')
    .filter({ hasText: /^分类/ })
    .click()
  const picker = dialog(page, '分类')
  await waitSheetIn(picker)
  await picker
    .getByRole('radiogroup', { name: '分类' })
    .getByRole('radio', { name: '学习', exact: true })
    .click()
  await picker.getByRole('button', { name: '确定', exact: true }).click()
  await expect(picker).toHaveCount(0)
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
}

async function prepareUser(
  page: Page,
  testInfo: TestInfo,
  pool: AccountPool,
  slot: number,
  options: {
    time?: Date
    effects?: Record<string, unknown>
  } = {},
): Promise<void> {
  const user = accountAt(testInfo, pool, slot)
  await installClock(page, options.time ?? DEFAULT_TIME)
  await loginWith(page, user)
  if (options.effects) await patchEffects(page, options.effects)
}

async function patchEffects(
  page: Page,
  effects: Record<string, unknown>,
): Promise<void> {
  const status = await page.evaluate(async (payload) => {
    const res = await fetch('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ effects: payload }),
    })
    return res.status
  }, effects)
  expect(status).toBe(200)
}

function heading(page: Page): Locator {
  return page.getByRole('heading', { level: 1 })
}

function monthHeading(page: Page): Locator {
  return page.locator('h1 [data-when="month"]')
}

function viewRadio(page: Page, name: string): Locator {
  return page
    .getByRole('radiogroup', { name: '看哪种' })
    .getByRole('radio', { name, exact: true })
}

function mainPagesRoot(page: Page): Locator {
  return page.locator('.hd-cal > .hd-pages:not(.hd-strip)')
}

function mainPages(page: Page): Locator {
  return page.locator(
    '.hd-cal > .hd-pages:not(.hd-strip) > .hd-page[data-at]',
  )
}

function leaf(page: Page): Locator {
  return page.locator('.hd-cal .hd-leaf:not([data-idle])')
}

function nowScroll(page: Page): Locator {
  return page.locator(
    '.hd-cal.hd-time > .hd-pages:not(.hd-strip) .hd-page[data-at="now"] .hd-scroll',
  )
}

function nowCols(page: Page): Locator {
  return page.locator(
    '.hd-cal.hd-time > .hd-pages:not(.hd-strip) .hd-page[data-at="now"] .hd-cols',
  )
}

async function gotoMonth(page: Page): Promise<void> {
  await page.goto('/calendar')
  await expect(monthHeading(page)).toHaveText('12月', { timeout: 15000 })
  await expect(mainPages(page)).toHaveCount(3, { timeout: 15000 })
}

async function gotoDay(page: Page, expectedHeading: string): Promise<void> {
  await viewRadio(page, '日').click()
  await expect(page.locator('.hd-cal.hd-time')).toBeVisible()
  await expect(heading(page)).toHaveText(expectedHeading, { timeout: 15000 })
  await expect(mainPages(page)).toHaveCount(3, { timeout: 15000 })
  await expect(nowScroll(page)).toBeVisible()
}

async function gotoWeek(page: Page, expectedSubtitle: string): Promise<void> {
  await viewRadio(page, '周').click()
  await expect(page.locator('.hd-cal.hd-time')).toBeVisible()
  await expect(page.locator('.hd-cal.hd-time')).toHaveAttribute(
    'data-kind',
    'week',
  )
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toHaveText(expectedSubtitle, { timeout: 15000 })
  await expect(mainPages(page)).toHaveCount(3, { timeout: 15000 })
  await expect(nowScroll(page)).toBeVisible()
}

async function waitSettled(page: Page): Promise<void> {
  await expect
    .poll(() => mainPagesRoot(page).getAttribute('data-moving'), {
      timeout: 5000,
    })
    .toBeNull()
}

/** 等月历把藏着的纸整张做好（12 条都在），后面检查「藏着」和「变旧」才有意义。 */
async function waitFullIdleLeaf(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const leaves = document.querySelectorAll<HTMLElement>(
            '.hd-cal > .hd-pages:not(.hd-strip) > .hd-leaf[data-idle]',
          )
          return [...leaves].some(
            (leaf) => leaf.querySelectorAll('.hd-leaf__strip').length === 12,
          )
        }),
      { timeout: 8000 },
    )
    .toBe(true)
}

/** 离手指那么高的地方，露出来的纸最右边在哪（px，相对视口）。 */
async function activePaperRightEdge(page: Page, y: number): Promise<number> {
  return page.evaluate((pointY) => {
    const root = document.querySelector<HTMLElement>(
      '.hd-cal > .hd-pages:not(.hd-strip)',
    )
    const leaf = root?.querySelector<HTMLElement>(
      '.hd-leaf:not([data-idle])',
    )
    if (!root || !leaf) throw new Error('没有找到正在翻的纸')
    // 纸平时不接指针；这里只为量它铺到了哪，量完马上恢复
    const strips = [
      ...leaf.querySelectorAll<HTMLElement>('.hd-leaf__strip[data-on]'),
    ]
    const sheets = strips.flatMap((strip) => [
      ...strip.querySelectorAll<HTMLElement>('.hd-leaf__sheet'),
    ])
    leaf.style.pointerEvents = 'none'
    for (const strip of strips) strip.style.pointerEvents = 'none'
    for (const sheet of sheets) sheet.style.pointerEvents = 'auto'
    leaf.inert = false
    try {
      const box = root.getBoundingClientRect()
      let low = box.left
      let high = box.right
      const hitPaper = (x: number): boolean => {
        const hit = document.elementFromPoint(x, pointY)
        return Boolean(hit?.closest('.hd-leaf:not([data-idle])'))
      }
      if (!hitPaper(low + 0.5)) throw new Error('纸左边没有露出来')
      if (hitPaper(high - 0.5)) throw new Error('纸右边没有收住')
      for (let index = 0; index < 14; index += 1) {
        const mid = (low + high) / 2
        if (hitPaper(mid)) low = mid
        else high = mid
      }
      return low
    } finally {
      leaf.inert = true
      leaf.style.removeProperty('pointer-events')
      for (const strip of strips) strip.style.removeProperty('pointer-events')
      for (const sheet of sheets) sheet.style.removeProperty('pointer-events')
    }
  }, y)
}

interface HoldDragInfo {
  startX: number
  y: number
}

/** 在月历中间按住，慢慢拖 distance 像素，先不松手。 */
async function holdDrag(
  page: Page,
  direction: 'left' | 'right',
  distance: number,
): Promise<HoldDragInfo> {
  const box = await mainPagesRoot(page).boundingBox()
  if (!box) throw new Error('找不到月历')
  const y = box.y + box.height / 2
  const startX =
    direction === 'left'
      ? box.x + box.width * 0.72
      : box.x + box.width * 0.28
  const sign = direction === 'left' ? -1 : 1
  const steps = Math.max(4, Math.round(distance / 4))
  await page.mouse.move(startX, y)
  await page.mouse.down()
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(
      startX + (sign * distance * step) / steps,
      y,
    )
    await page.waitForTimeout(16)
  }
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
  return { startX, y }
}

/** 松手后等它停稳。 */
async function releaseDrag(page: Page): Promise<void> {
  await page.waitForTimeout(130)
  await page.mouse.up()
  await waitSettled(page)
}

/** 慢慢拖回按下的地方再松手，不算翻页。 */
async function cancelDrag(
  page: Page,
  direction: 'left' | 'right',
  distance: number,
  info: HoldDragInfo,
): Promise<void> {
  const sign = direction === 'left' ? -1 : 1
  const steps = Math.max(4, Math.round(distance / 4))
  for (let step = steps - 1; step >= 0; step -= 1) {
    await page.mouse.move(
      info.startX + (sign * distance * step) / steps,
      info.y,
    )
    await page.waitForTimeout(8)
  }
  await page.waitForTimeout(130)
  await page.mouse.up()
  await waitSettled(page)
}

async function liveUpdateEffects(
  page: Page,
  effects: Record<string, string>,
): Promise<void> {
  await page.evaluate(async (payload) => {
    const modulePath = '/src/modules/prefs/prefsStore.ts'
    const mod = (await import(modulePath)) as unknown as {
      prefsStore: {
        updateEffects: (patch: Record<string, string>) => void
      }
    }
    mod.prefsStore.updateEffects(payload)
  }, effects)
}

async function liveSetTheme(
  page: Page,
  theme: { v: 1; marker: 'yellow' | 'pink' | 'blue' | 'green'; base: 'light' | 'dark' },
): Promise<void> {
  await page.evaluate(async (payload) => {
    const modulePath = '/src/modules/prefs/prefsStore.ts'
    const mod = (await import(modulePath)) as unknown as {
      prefsStore: {
        setTheme: (value: typeof payload) => void
      }
    }
    mod.prefsStore.setTheme(payload)
  }, theme)
}

async function swipe(
  page: Page,
  target: Locator,
  direction: 'left' | 'right',
  options: {
    steps?: number
    stepMs?: number
    startFrac?: number
    endFrac?: number
    waitBeforeUp?: number
  } = {},
): Promise<void> {
  const {
    steps = 8,
    stepMs = 6,
    startFrac = 0.82,
    endFrac = 0.18,
    waitBeforeUp = 0,
  } = options
  const box = await target.boundingBox()
  if (!box) throw new Error('找不到可以滑的区域')
  const y = box.y + box.height / 2
  const from = direction === 'left' ? startFrac : endFrac
  const to = direction === 'left' ? endFrac : startFrac
  const startX = box.x + box.width * from
  const endX = box.x + box.width * to
  await page.mouse.move(startX, y)
  await page.mouse.down()
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(
      startX + ((endX - startX) * step) / steps,
      y,
    )
    if (stepMs > 0) await page.waitForTimeout(stepMs)
  }
  if (waitBeforeUp > 0) await page.waitForTimeout(waitBeforeUp)
  await page.mouse.up()
}

/** 让复印件的动画一创建就停住，方便检查翻到一半时的 DOM 和无障碍状态 */
async function pauseFlipAnimations(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as FlipWindow
    const original = w.__previousAnimate ?? Element.prototype.animate
    w.__previousAnimate = original
    w.__leafAnims = []
    Element.prototype.animate = function (
      this: Element,
      ...args: Parameters<Element['animate']>
    ) {
      const animation = original.apply(this, args)
      if (
        this.closest('.hd-leaf') ||
        (this.matches('.hd-page[data-at]') && this.closest('.hd-pages'))
      ) {
        animation.pause()
        w.__leafAnims?.push(animation)
      }
      return animation
    } as typeof Element.prototype.animate
  })
}

async function restoreFlipAnimate(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as FlipWindow
    if (w.__previousAnimate) {
      Element.prototype.animate = w.__previousAnimate
      w.__previousAnimate = undefined
    }
  })
}

async function waitPausedFlip(
  page: Page,
  kind: 'turn' | 'slide' = 'turn',
): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (window as unknown as FlipWindow).__leafAnims?.length ?? 0,
        ),
      { timeout: 5000 },
    )
    .toBeGreaterThan(0)
  await expect(leaf(page)).toHaveCount(kind === 'turn' ? 1 : 0)
  await expect(mainPagesRoot(page)).toHaveAttribute('data-moving', kind)
}

async function finishPausedFlip(page: Page): Promise<void> {
  await restoreFlipAnimate(page)
  await page.evaluate(() => {
    const w = window as unknown as FlipWindow
    const lead = w.__leafAnims?.[0]
    w.__leafAnims = []
    if (!lead) throw new Error('没有翻页动画')
    try {
      lead.finish()
    } catch {
      lead.play()
    }
  })
}

async function startPausedSwipe(
  page: Page,
  target: Locator,
  direction: 'left' | 'right',
  kind: 'turn' | 'slide' = 'turn',
): Promise<void> {
  await pauseFlipAnimations(page)
  await swipe(page, target, direction)
  await waitPausedFlip(page, kind)
}

async function expectNoLeafAfterFlip(page: Page): Promise<void> {
  await expect(leaf(page)).toHaveCount(0)
  await expect(page.locator('[data-leaf]')).toHaveCount(0)
  await expect(page.locator('[data-shown]')).toHaveCount(0)
  await expect(mainPages(page)).toHaveCount(3)
  await expect(mainPagesRoot(page)).not.toHaveAttribute('data-moving')
}

async function auditLeaf(page: Page): Promise<void> {
  const result = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(
      '.hd-cal .hd-leaf:not([data-idle])',
    )
    if (!root) throw new Error('没有找到复印件')
    const ids = [...document.querySelectorAll<HTMLElement>('[id]')]
      .map((element) => element.id)
      .filter((id) => id !== '')
    const seen = new Set<string>()
    const duplicates: string[] = []
    for (const id of ids) {
      if (seen.has(id)) duplicates.push(id)
      seen.add(id)
    }
    return {
      inert: root.inert === true || root.hasAttribute('inert'),
      ariaHidden: root.getAttribute('aria-hidden'),
      pointerEvents: getComputedStyle(root).pointerEvents,
      copyPages: root.querySelectorAll('.hd-leaf:not([data-idle]) .hd-leaf__page').length,
      copyWithDataAt: root.querySelectorAll('.hd-page[data-at]').length,
      copyIds: root.querySelectorAll('[id]').length,
      duplicateIds: [...new Set(duplicates)],
    }
  })
  expect(result.inert).toBe(true)
  expect(result.ariaHidden).toBe('true')
  expect(result.pointerEvents).toBe('none')
  expect(result.copyPages).toBeGreaterThan(0)
  expect(result.copyWithDataAt).toBe(0)
  expect(result.copyIds).toBe(0)
  expect(result.duplicateIds).toEqual([])
}

async function expectCopiesOutOfA11y(
  page: Page,
  baselineButtons: number,
): Promise<void> {
  // 复印件不在读屏顺序里：同一时刻可见的按钮数不该因为复印件变多
  await expect(page.getByRole('button')).toHaveCount(baselineButtons)
  // 也不在 Tab 顺序里：从当前页最后一个按钮 Tab 出去，不能落到复印件上
  await page
    .locator('.hd-page[data-at="now"] button, .hd-page[data-at="now"] [tabindex]')
    .last()
    .focus()
  await page.keyboard.press('Tab')
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(
          document.activeElement?.closest('.hd-leaf'),
        ),
      ),
    )
    .toBe(false)
  // 直接对复印件里的可聚焦元素调用 focus 也进不去
  const focusEntered = await page.evaluate(() => {
    const button = document.querySelector<HTMLElement>(
      '.hd-leaf:not([data-idle]) button, .hd-leaf:not([data-idle]) [tabindex]',
    )
    if (!button) throw new Error('复印件里没有可聚焦的元素')
    button.focus()
    return Boolean(document.activeElement?.closest('.hd-leaf'))
  })
  expect(focusEntered).toBe(false)
}

/** 点在翻页区域中间：复印件盖在那里，但点不到它，下面那页也不会被点中 */
async function expectCopyUnclickable(page: Page): Promise<void> {
  const point = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(
      '.hd-cal > .hd-pages:not(.hd-strip)',
    )
    if (!root) throw new Error('找不到翻页区域')
    const copyButton = root.querySelector<HTMLElement>(
      '.hd-leaf:not([data-idle]) button',
    )
    const box = (copyButton ?? root).getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const hit = document.elementFromPoint(x, y)
    return {
      x,
      y,
      hitLeaf: Boolean(hit?.closest('.hd-leaf')),
    }
  })
  expect(point.hitLeaf).toBe(false)
  await page.mouse.click(point.x, point.y)
}

test('月视图翻页：翻完清掉复印件，翻时点不到、读屏念不到、id 不重复', async ({
  page,
}, testInfo) => {
  await disableWebgl2(page)
  await prepareUser(page, testInfo, 'calendarUsers', 14)
  await gotoMonth(page)
  const selected = page.locator(
    '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
  )
  const baselineButtons = await page.getByRole('button').count()

  await startPausedSwipe(page, mainPagesRoot(page), 'left')
  await auditLeaf(page)
  await expectCopiesOutOfA11y(page, baselineButtons)
  await expectCopyUnclickable(page)
  // 翻的过程中点日期不选中
  await expect(monthHeading(page)).toHaveText('12月')
  await expect(selected).toHaveAttribute('aria-current', 'date')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-days[data-open]'),
  ).toHaveCount(0)

  await finishPausedFlip(page)
  await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
  await waitSettled(page)
  await expectNoLeafAfterFlip(page)
  await expect(
    page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2027-01-01"]',
    ),
  ).toHaveAttribute('data-selected', '')
})

test('日视图翻页：翻完清掉复印件，翻时点不到、读屏念不到，停在原来的钟点', async ({
  page,
}, testInfo) => {
  await disableWebgl2(page)
  await prepareUser(page, testInfo, 'calendarUsers', 15, {
    effects: { dayTurn: 'turn' },
  })
  await gotoMonth(page)
  await gotoDay(page, '12月24日')
  // 先滚到中间某个钟点，翻完不能跳回最上面
  await nowScroll(page).evaluate((element) => {
    element.scrollTop = 520
    element.dispatchEvent(new Event('scroll', { bubbles: true }))
  })
  await expect
    .poll(() => nowScroll(page).evaluate((element) => element.scrollTop))
    .toBe(520)
  const beforeScroll = 520
  // 画布先滑到最右边，再往左滑才轮到换天
  await nowCols(page).evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  const baselineButtons = await page.getByRole('button').count()
  const baselineGroups = await page
    .getByRole('group', { name: '按钟点看' })
    .count()

  await startPausedSwipe(page, nowScroll(page), 'left')
  await auditLeaf(page)
  await expect(page.getByRole('group', { name: '按钟点看' })).toHaveCount(
    baselineGroups,
  )
  await expectCopiesOutOfA11y(page, baselineButtons)
  await expectCopyUnclickable(page)
  // 点空白处不能弹出添加框
  await expect(page.locator('.hd-slot')).toHaveCount(0)
  // 复印件跟着停在原来滚到的钟点
  await expect
    .poll(() =>
      page
        .locator('.hd-leaf:not([data-idle]) .hd-scroll')
        .first()
        .evaluate((element) => (element as HTMLElement).scrollTop),
    )
    .toBeGreaterThan(0)

  await finishPausedFlip(page)
  await expect(heading(page)).toHaveText('12月25日', { timeout: 5000 })
  await waitSettled(page)
  await expectNoLeafAfterFlip(page)
  await expect
    .poll(() => nowScroll(page).evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0)
  const afterScroll = await nowScroll(page).evaluate(
    (element) => element.scrollTop,
  )
  expect(Math.abs(afterScroll - beforeScroll)).toBeLessThanOrEqual(2)
})

test('翻到一半松手弹回不改日期也不多历史；连滑 4 次停在对的月份', async ({
  page,
}, testInfo) => {
  await prepareUser(page, testInfo, 'calendarEditUsers', 44)
  await gotoMonth(page)
  // 先翻到 1 月：1 日不是今天，选中状态在格子上看得见
  await swipe(page, mainPagesRoot(page), 'left')
  await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
  await waitSettled(page)
  const selected = page.locator(
    '.hd-page[data-at="now"] .hd-cell[data-date="2027-01-01"]',
  )
  await expect(selected).toHaveAttribute('data-selected', '')
  const historyBefore = await page.evaluate(() => window.history.length)

  // 只拖一点点（不到 24px），停一会儿再松手：没滑够，弹回去
  await swipe(page, mainPagesRoot(page), 'left', {
    startFrac: 0.82,
    endFrac: 0.78,
    waitBeforeUp: 120,
  })
  await waitSettled(page)
  await expect(monthHeading(page)).toHaveText('1月')
  await expect(selected).toHaveAttribute('data-selected', '')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-days[data-open]'),
  ).toHaveCount(0)
  expect(await page.evaluate(() => window.history.length)).toBe(historyBefore)
  expect(
    await page.evaluate(() => {
      const state: unknown = window.history.state
      if (state === null || typeof state !== 'object') return null
      const record = state as Record<string, unknown>
      return '__xiaoriziCalendarDay' in record
        ? record.__xiaoriziCalendarDay
        : null
    }),
  ).toBeNull()
  await expectNoLeafAfterFlip(page)

  // 连着快滑 4 次：1 月 → 5 月
  for (let index = 0; index < 4; index += 1) {
    await swipe(page, mainPagesRoot(page), 'left')
  }
  await expect(monthHeading(page)).toHaveText('5月', { timeout: 5000 })
  await waitSettled(page)
  await expectNoLeafAfterFlip(page)
  await expect(
    page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2027-05-01"]',
    ),
  ).toHaveAttribute('data-selected', '')
})

test('翻的时候按返回键、切换视图、过零点，不留下复印件', async ({
  page,
}, testInfo) => {
  await disableWebgl2(page)
  await prepareUser(page, testInfo, 'todayUsers', 6, {
    time: new Date('2026-12-31T23:59:00+08:00'),
  })
  await gotoMonth(page)
  await expect(monthHeading(page)).toHaveText('12月')

  // 翻的时候过零点：不会多翻一个月，也不留复印件
  await startPausedSwipe(page, mainPagesRoot(page), 'left')
  await page.clock.fastForward('00:02:00')
  await expect(
    page.locator(
      '.hd-page[data-at="next"] .hd-cell[data-date="2027-01-01"]',
    ),
  ).toHaveAttribute('aria-current', 'date')
  await finishPausedFlip(page)
  await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
  await waitSettled(page)
  await expectNoLeafAfterFlip(page)
  await expect(
    page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2027-01-01"]',
    ),
  ).toHaveAttribute('aria-current', 'date')

  // 翻的时候切换视图：先停稳，切回来没有残留
  await startPausedSwipe(page, mainPagesRoot(page), 'left')
  await viewRadio(page, '列表').click()
  await expect(viewRadio(page, '列表')).toBeChecked()
  await expect(leaf(page)).toHaveCount(0)
  await restoreFlipAnimate(page)
  await viewRadio(page, '月').click()
  await expect(monthHeading(page)).toHaveText('2月', { timeout: 5000 })
  await expectNoLeafAfterFlip(page)

  // 翻的时候按返回键：离开日历页再回来，不留下复印件
  await startPausedSwipe(page, mainPagesRoot(page), 'left')
  await page.goBack()
  await expect(page).not.toHaveURL(/\/calendar$/)
  await expect(leaf(page)).toHaveCount(0)
  await restoreFlipAnimate(page)
  await page.goForward()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(monthHeading(page)).toHaveText('1月', { timeout: 15000 })
  await expectNoLeafAfterFlip(page)
})

test('减少动态效果：翻页直接换，不留复印件、不播动画', async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await prepareUser(page, testInfo, 'todayUsers', 7, {
    effects: { dayTurn: 'turn' },
  })
  await gotoMonth(page)
  await page.evaluate(() => {
    const w = window as unknown as FlipWindow
    const probe = { leafSeen: false, movingSeen: false, animateCalls: 0 }
    w.__flipProbe = probe
    const check = (): void => {
      if (document.querySelector('.hd-leaf:not([data-idle])')) probe.leafSeen = true
      if (document.querySelector('.hd-pages[data-moving]')) {
        probe.movingSeen = true
      }
    }
    const observer = new MutationObserver(check)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-moving', 'class'],
    })
    w.__flipObserver = observer
    const original = Element.prototype.animate
    w.__previousAnimate = original
    Element.prototype.animate = function (
      this: Element,
      ...args: Parameters<Element['animate']>
    ) {
      if (this.closest('.hd-pages')) probe.animateCalls += 1
      return original.apply(this, args)
    } as typeof Element.prototype.animate
  })

  await swipe(page, mainPagesRoot(page), 'left')
  await expect(monthHeading(page)).toHaveText('1月', { timeout: 1000 })
  await waitSettled(page)
  await expect(page.locator('.hd-leaf:not([data-idle])')).toHaveCount(0)
  expect(
    await page.evaluate(() => {
      const w = window as unknown as FlipWindow
      w.__flipObserver?.disconnect()
      return w.__flipProbe
    }),
  ).toEqual({ leafSeen: false, movingSeen: false, animateCalls: 0 })
  await expect(
    page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2027-01-01"]',
    ),
  ).toHaveAttribute('data-selected', '')
  await restoreFlipAnimate(page)

  // 日视图选翻页 + 减少动态效果：到头再滑也是直接换天
  await gotoDay(page, '1月1日')
  await page.evaluate(() => {
    const w = window as unknown as FlipWindow
    const probe = { leafSeen: false, movingSeen: false, animateCalls: 0 }
    w.__flipProbe = probe
    const check = (): void => {
      if (document.querySelector('.hd-leaf:not([data-idle])')) probe.leafSeen = true
      if (document.querySelector('.hd-pages[data-moving]')) {
        probe.movingSeen = true
      }
    }
    const observer = new MutationObserver(check)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-moving', 'class'],
    })
    w.__flipObserver = observer
    const original = Element.prototype.animate
    w.__previousAnimate = original
    Element.prototype.animate = function (
      this: Element,
      ...args: Parameters<Element['animate']>
    ) {
      if (this.closest('.hd-pages')) probe.animateCalls += 1
      return original.apply(this, args)
    } as typeof Element.prototype.animate
  })
  await nowCols(page).evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  await swipe(page, nowScroll(page), 'left')
  await expect(heading(page)).toHaveText('1月2日', { timeout: 1000 })
  await waitSettled(page)
  await expect(page.locator('.hd-leaf:not([data-idle])')).toHaveCount(0)
  expect(
    await page.evaluate(() => {
      const w = window as unknown as FlipWindow
      w.__flipObserver?.disconnect()
      return w.__flipProbe
    }),
  ).toEqual({ leafSeen: false, movingSeen: false, animateCalls: 0 })
  await restoreFlipAnimate(page)
})

test('选平移时照旧：月视图和日视图都能滑，不出现复印件', async ({
  page,
}, testInfo) => {
  await prepareUser(page, testInfo, 'todayUsers', 8, {
    effects: { monthTurn: 'slide', dayTurn: 'slide' },
  })
  await gotoMonth(page)
  await expect(monthHeading(page)).toHaveText('12月')

  // 月视图平移：拖的时候是 slide，没有复印件
  const box = await mainPagesRoot(page).boundingBox()
  if (!box) throw new Error('找不到月历')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * 0.82, y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(
      box.x + box.width * (0.82 - step * 0.08),
      y,
    )
    await page.waitForTimeout(6)
  }
  await expect(mainPagesRoot(page)).toHaveAttribute('data-moving', 'slide')
  await expect(page.locator('.hd-leaf:not([data-idle])')).toHaveCount(0)
  await page.mouse.up()
  await waitSettled(page)
  await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
  await expectNoLeafAfterFlip(page)
  await swipe(page, mainPagesRoot(page), 'right')
  await waitSettled(page)
  await expect(monthHeading(page)).toHaveText('12月', { timeout: 5000 })
  await expectNoLeafAfterFlip(page)

  // 日视图平移：到头再滑换天，也没有复印件
  await gotoDay(page, '12月24日')
  await nowCols(page).evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  const scrollBox = await nowScroll(page).boundingBox()
  if (!scrollBox) throw new Error('找不到日视图')
  const dayY = scrollBox.y + scrollBox.height / 2
  await page.mouse.move(scrollBox.x + scrollBox.width * 0.82, dayY)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(
      scrollBox.x + scrollBox.width * (0.82 - step * 0.08),
      dayY,
    )
    await page.waitForTimeout(6)
  }
  await expect(mainPagesRoot(page)).toHaveAttribute('data-moving', 'slide')
  await expect(page.locator('.hd-leaf:not([data-idle])')).toHaveCount(0)
  await page.mouse.up()
  await waitSettled(page)
  await expect(heading(page)).toHaveText('12月25日', { timeout: 5000 })
  await expectNoLeafAfterFlip(page)
})

test('翻页途中过零点：落点按开始翻的那天算，往回翻、周视图过周日零点、平移都不多跳', async ({
  page,
}, testInfo) => {
  await disableWebgl2(page)
  const late = new Date('2026-12-31T23:59:00+08:00')
  await prepareUser(page, testInfo, 'todayUsers', 9, {
    time: late,
    effects: { dayTurn: 'turn' },
  })
  const reloadAt = async (time: Date): Promise<void> => {
    await page.clock.setSystemTime(time)
    await page.reload()
  }

  // 日视图往后翻，动画还在时过零点：按开始翻的 12 月 31 日算，落在 1 月 1 日
  await gotoMonth(page)
  await gotoDay(page, '12月31日')
  await nowCols(page).evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  await startPausedSwipe(page, nowScroll(page), 'left')
  await page.clock.fastForward('00:02:00')
  // 等过零点把选中换成 1 月 1 日以后，再让翻页走完
  await expect(heading(page)).toHaveText('1月1日', { timeout: 5000 })
  await finishPausedFlip(page)
  await expect(heading(page)).toHaveText('1月1日', { timeout: 5000 })
  await waitSettled(page)
  await expectNoLeafAfterFlip(page)

  // 日视图往回翻，翻页途中过零点：按开始翻的 12 月 31 日算，落在 12 月 30 日
  await reloadAt(late)
  await gotoDay(page, '12月31日')
  await nowCols(page).evaluate((element) => {
    element.scrollLeft = 0
  })
  await startPausedSwipe(page, nowScroll(page), 'right')
  await page.clock.fastForward('00:02:00')
  await expect(heading(page)).toHaveText('1月1日', { timeout: 5000 })
  await finishPausedFlip(page)
  await expect(heading(page)).toHaveText('12月30日', { timeout: 5000 })
  await waitSettled(page)
  await expectNoLeafAfterFlip(page)

  // 日视图选平移，翻页途中过零点：同样落在 1 月 1 日
  await patchEffects(page, { dayTurn: 'slide' })
  await reloadAt(late)
  await gotoDay(page, '12月31日')
  await nowCols(page).evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  await startPausedSwipe(page, nowScroll(page), 'left', 'slide')
  await page.clock.fastForward('00:02:00')
  await expect(heading(page)).toHaveText('1月1日', { timeout: 5000 })
  await finishPausedFlip(page)
  await expect(heading(page)).toHaveText('1月1日', { timeout: 5000 })
  await waitSettled(page)
  await expectNoLeafAfterFlip(page)

  // 周视图过周日零点翻到下一周：落点按开始翻的那一周算，不跳到再下一周
  await reloadAt(new Date('2026-12-27T23:59:00+08:00'))
  await gotoWeek(page, '12月21日 – 27日')
  await startPausedSwipe(page, mainPagesRoot(page), 'left')
  await page.clock.fastForward('00:02:00')
  const nextWeek = page.locator('.hd-topbar__titles .hd-text-sub')
  await expect(nextWeek).toHaveText('2026年12月28日 – 2027年1月3日', {
    timeout: 5000,
  })
  await finishPausedFlip(page)
  await expect(nextWeek).toHaveText('2026年12月28日 – 2027年1月3日', {
    timeout: 5000,
  })
  await waitSettled(page)
  await expectNoLeafAfterFlip(page)
})

test('翻页途中点今天或日期条原来那天：停掉翻页回到原来那天，并滚到现在', async ({
  page,
}, testInfo) => {
  await disableWebgl2(page)
  await prepareUser(page, testInfo, 'todayUsers', 10, {
    time: new Date('2026-12-24T20:30:00+08:00'),
    effects: { dayTurn: 'turn' },
  })
  const resetScrollTop = async (): Promise<void> => {
    await nowScroll(page).evaluate((element) => {
      element.scrollTop = 0
      element.dispatchEvent(new Event('scroll', { bubbles: true }))
    })
    await expect
      .poll(() => nowScroll(page).evaluate((element) => element.scrollTop))
      .toBe(0)
  }
  const scrollEnd = async (): Promise<void> => {
    await nowCols(page).evaluate((element) => {
      element.scrollLeft = element.scrollWidth
    })
  }
  const todayButton = page.getByRole('button', { name: '今天', exact: true })

  // 日视图：今天滑向明天，途中点今天：停在今天并滚到现在
  await gotoMonth(page)
  await gotoDay(page, '12月24日')
  await resetScrollTop()
  await scrollEnd()
  await startPausedSwipe(page, nowScroll(page), 'left')
  await todayButton.click()
  await expect(heading(page)).toHaveText('12月24日', { timeout: 5000 })
  await expectNoLeafAfterFlip(page)
  await restoreFlipAnimate(page)
  await expect
    .poll(() => nowScroll(page).evaluate((element) => element.scrollTop))
    .toBeGreaterThan(100)

  // 周视图：本周滑向下周，途中点今天：回到本周并滚到现在
  await viewRadio(page, '周').click()
  await expect(page.locator('.hd-cal.hd-time')).toHaveAttribute(
    'data-kind',
    'week',
  )
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toHaveText('12月21日 – 27日', { timeout: 15000 })
  await resetScrollTop()
  await startPausedSwipe(page, mainPagesRoot(page), 'left')
  await todayButton.click()
  await expect(
    page.locator('.hd-topbar__titles .hd-text-sub'),
  ).toHaveText('12月21日 – 27日', { timeout: 5000 })
  await expectNoLeafAfterFlip(page)
  await restoreFlipAnimate(page)
  await expect
    .poll(() => nowScroll(page).evaluate((element) => element.scrollTop))
    .toBeGreaterThan(100)

  // 日视图：翻页途中点日期条上原来那天：留在原来那天
  await viewRadio(page, '日').click()
  await expect(page.locator('.hd-cal.hd-time')).toHaveAttribute(
    'data-kind',
    'day',
  )
  await expect(heading(page)).toHaveText('12月24日', { timeout: 5000 })
  await resetScrollTop()
  await scrollEnd()
  await startPausedSwipe(page, nowScroll(page), 'left')
  await restoreFlipAnimate(page)
  await page
    .locator(
      '.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]',
    )
    .click()
  await expect(heading(page)).toHaveText('12月24日', { timeout: 5000 })
  await expectNoLeafAfterFlip(page)

  // 日视图：翻页途中点日期条上别的日子：停到点的那个日子
  await scrollEnd()
  await startPausedSwipe(page, nowScroll(page), 'left')
  await restoreFlipAnimate(page)
  await page
    .locator(
      '.hd-strip .hd-page[data-at="now"] .hd-cell[data-date="2026-12-26"]',
    )
    .click()
  await expect(heading(page)).toHaveText('12月26日', { timeout: 5000 })
  await waitSettled(page)
  await expectNoLeafAfterFlip(page)

  // 翻页途中点右下角箭头：先停稳上一次，再按箭头方向翻到后一天
  await patchEffects(page, { dayTurn: 'button' })
  await page.clock.setSystemTime(new Date('2026-12-24T20:30:00+08:00'))
  await page.reload()
  await gotoDay(page, '12月24日')
  await pauseFlipAnimations(page)
  await page.getByRole('button', { name: '后一天' }).click()
  await waitPausedFlip(page)
  await restoreFlipAnimate(page)
  await page.getByRole('button', { name: '后一天' }).click()
  await waitSettled(page)
  await expect(heading(page)).toHaveText('12月26日', { timeout: 5000 })
  await expectNoLeafAfterFlip(page)

  // 翻页途中存好一条别的日子的日程：停到存的那一天
  await patchEffects(page, { dayTurn: 'turn' })
  await page.reload()
  await gotoDay(page, '12月24日')
  await scrollEnd()
  await startPausedSwipe(page, nowScroll(page), 'left')
  await restoreFlipAnimate(page)
  await topAddButton(page).click()
  const sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  await fillEventTitle(sheet, '翻页途中存的那条')
  await setDateField(page, sheet, '日期', '2026-12-27')
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await expect(heading(page)).toHaveText('12月27日', { timeout: 5000 })
  await waitSettled(page)
  await expectNoLeafAfterFlip(page)
  await expect(
    page
      .locator('.hd-page[data-at="now"] .hd-col > .hd-block')
      .filter({ hasText: '翻页途中存的那条' })
      .first(),
  ).toBeVisible()
})

test('翻页跟手：按住往左往右各慢慢拖 20、60、120 像素纸边跟手，拖一点松手弹回，藏着的纸读屏点不到也 Tab 不到', async ({
  page,
}, testInfo) => {
  await disableWebgl2(page)
  await prepareUser(page, testInfo, 'todayUsers', 11)
  await gotoMonth(page)
  const nowBox = await page.locator('.hd-page[data-at="now"]').boundingBox()
  if (!nowBox) throw new Error('找不到当前月那页')
  const todayCell = page.locator(
    '.hd-page[data-at="now"] .hd-cell[aria-current="date"]',
  )
  const dayCard = page.locator('.hd-page[data-at="now"] .hd-dayview')
  await expect(todayCell).toHaveAttribute('data-date', '2026-12-24')
  await expect(dayCard).toHaveAttribute('aria-label', '12月24日的安排')
  await waitFullIdleLeaf(page)

  for (const direction of ['left', 'right'] as const) {
    for (const distance of [20, 60, 120]) {
      const info = await holdDrag(page, direction, distance)
      const edge = await activePaperRightEdge(page, info.y)
      // 起步时纸多走一截，赶到手指底下（docs/02 §7.3）：离纸边多远就多走七成，最多 150px
      const gap =
        direction === 'left'
          ? nowBox.x + nowBox.width - info.startX
          : info.startX - nowBox.x
      const lift =
        Math.min(150, 0.7 * gap) * (1 - Math.exp(-(distance - 3) / 12))
      const expected =
        direction === 'left'
          ? nowBox.x + nowBox.width - distance - lift
          : nowBox.x + distance + lift
      expect(
        Math.abs(edge - expected),
        `${direction === 'left' ? '往左' : '往右'}拖 ${distance}px，纸边在 ${edge.toFixed(1)}，应在 ${expected.toFixed(1)} 附近`,
      ).toBeLessThanOrEqual(10)
      if (distance < 24) {
        // 拖一点慢慢松手：没滑够，弹回原处，日期不变
        await releaseDrag(page)
        await expect(monthHeading(page)).toHaveText('12月')
        await expect(todayCell).toHaveAttribute('data-date', '2026-12-24')
        await expect(dayCard).toHaveAttribute('aria-label', '12月24日的安排')
      } else {
        await cancelDrag(page, direction, distance, info)
        await expect(monthHeading(page)).toHaveText('12月')
        await expect(todayCell).toHaveAttribute('data-date', '2026-12-24')
        await expect(dayCard).toHaveAttribute('aria-label', '12月24日的安排')
      }
    }
  }

  // 停下来以后，藏着的纸一直在：读屏读不到、点不到、Tab 也到不了
  await waitFullIdleLeaf(page)
  const idleLeaves = page.locator(
    '.hd-cal > .hd-pages:not(.hd-strip) > .hd-leaf[data-idle]',
  )
  const idleState = await idleLeaves.evaluateAll((leaves) =>
    leaves.map((leaf) => {
      const element = leaf as HTMLElement
      return {
        inert: element.inert === true || element.hasAttribute('inert'),
        ariaHidden: element.getAttribute('aria-hidden'),
        pointerEvents: getComputedStyle(element).pointerEvents,
        buttons: element.querySelectorAll('button').length,
      }
    }),
  )
  expect(idleState.length).toBeGreaterThan(0)
  for (const one of idleState) {
    expect(one.inert).toBe(true)
    expect(one.ariaHidden).toBe('true')
    expect(one.pointerEvents).toBe('none')
    expect(one.buttons).toBeGreaterThan(0)
  }
  await expect(idleLeaves.getByRole('button')).toHaveCount(0)

  // 点不到：在藏着的纸盖住的地方点下去，命中的是下面真正的日期格，不是复印件
  const hitLeaf = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(
      '.hd-cal > .hd-pages:not(.hd-strip)',
    )
    const idle = root?.querySelector<HTMLElement>('.hd-leaf[data-idle]')
    const now = root?.querySelector<HTMLElement>('.hd-page[data-at="now"]')
    if (!root || !idle || !now) throw new Error('找不到月历或藏着的纸')
    const leafBox = idle.getBoundingClientRect()
    const box = now.getBoundingClientRect()
    const x = box.left + box.width * 0.5
    const y = Math.min(
      Math.max(box.top + box.height * 0.5, leafBox.top + 1),
      leafBox.bottom - 1,
    )
    const hit = document.elementFromPoint(x, y)
    return {
      hitLeaf: Boolean(hit?.closest('.hd-leaf')),
      hitNow: Boolean(hit?.closest('.hd-page[data-at="now"]')),
    }
  })
  expect(hitLeaf.hitLeaf).toBe(false)
  expect(hitLeaf.hitNow).toBe(true)

  // Tab 到不了：直接 focus 进不去，从当前页最后一个可聚焦元素往后 Tab 也进不去
  const focusEntered = await page.evaluate(() => {
    const button = document.querySelector<HTMLElement>(
      '.hd-leaf[data-idle] button',
    )
    if (!button) throw new Error('藏着的纸里没有按钮')
    button.focus()
    return Boolean(document.activeElement?.closest('.hd-leaf[data-idle]'))
  })
  expect(focusEntered).toBe(false)
  await page
    .locator('.hd-page[data-at="now"] button, .hd-page[data-at="now"] [tabindex]')
    .last()
    .focus()
  for (let index = 0; index < 5; index += 1) {
    await page.keyboard.press('Tab')
    expect(
      await page.evaluate(() =>
        Boolean(document.activeElement?.closest('.hd-leaf[data-idle]')),
      ),
    ).toBe(false)
  }

  // 慢慢拖 60px（超过 24px 的门槛），停住再慢慢松手：不算甩也会翻过去
  await holdDrag(page, 'left', 60)
  await page.waitForTimeout(150)
  await page.mouse.up()
  await waitSettled(page)
  await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-cell[data-date="2027-01-01"]'),
  ).toHaveAttribute('data-selected', '')
})

test('藏着的纸做好后日程改了，再翻看到的是新的', async ({
  page,
}, testInfo) => {
  await disableWebgl2(page)
  await prepareUser(page, testInfo, 'todayUsers', 12)
  await gotoMonth(page)
  await waitFullIdleLeaf(page)
  await expect(
    page.locator('.hd-leaf[data-idle]').first(),
  ).not.toContainText('藏好以后加的', { timeout: 2000 })

  await topAddButton(page).click()
  const sheet = dialog(page, '添加日程')
  await waitSheetIn(sheet)
  await fillEventTitle(sheet, '藏好以后加的')
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(sheet).toHaveCount(0, { timeout: 10000 })
  await expect(
    page
      .locator('.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]')
      .locator('.hd-bar')
      .filter({ hasText: '藏好以后加的' }),
  ).toHaveCount(1)

  await startPausedSwipe(page, mainPagesRoot(page), 'left')
  await expect(
    page
      .locator('.hd-leaf:not([data-idle])')
      .locator('.hd-bar')
      .filter({ hasText: '藏好以后加的' })
      .first(),
  ).toBeAttached()
  await finishPausedFlip(page)
  await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
  await waitSettled(page)
})

test('按下就备好纸但不露出来：点日期照常打开不翻页不多历史', async ({
  page,
}, testInfo) => {
  await disableWebgl2(page)
  await prepareUser(page, testInfo, 'categoryUsers', 30)
  await gotoMonth(page)
  await waitFullIdleLeaf(page)
  // 等当前月那叠纸整张做好（12 条都在），按下才用得上提前备好的
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const leaves = document.querySelectorAll<HTMLElement>(
            '.hd-cal > .hd-pages:not(.hd-strip) > .hd-leaf[data-idle]',
          )
          return [...leaves].some(
            (leaf) =>
              leaf.querySelectorAll('.hd-leaf__strip').length === 12 &&
              leaf.querySelector(
                '.hd-leaf__page .hd-cell[aria-current="date"]',
              ) !== null,
          )
        }),
      { timeout: 8000 },
    )
    .toBe(true)

  const cell = page.locator(
    '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-15"]',
  )
  const box = await cell.boundingBox()
  if (!box) throw new Error('找不到 12月15日的格子')
  const historyBefore = await page.evaluate(() => window.history.length)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()

  // 手指按下还没挪：纸已经透明地摆好，但看不见、没在动，历史也没多
  await expect
    .poll(() =>
      page.evaluate(() => {
        const root = document.querySelector<HTMLElement>(
          '.hd-cal > .hd-pages:not(.hd-strip)',
        )
        const leaf = root?.querySelector<HTMLElement>(
          '.hd-leaf:not([data-idle])',
        )
        if (!root || !leaf) return null
        return {
          moving: root.getAttribute('data-moving'),
          opacity: getComputedStyle(leaf).opacity,
          strips: leaf.querySelectorAll('.hd-leaf__strip[data-on]').length,
        }
      }),
    )
    .toEqual({ moving: null, opacity: '0.01', strips: 12 })
  expect(await page.evaluate(() => window.history.length)).toBe(historyBefore)
  await expect(monthHeading(page)).toHaveText('12月')

  // 按一下就松开：照常点开那一天，不翻页，历史只多这一层（6 条备用记录）
  await page.mouse.up()
  await expect(cell).toHaveAttribute('aria-expanded', 'true')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-dayview__list'),
  ).toBeVisible()
  await expect(monthHeading(page)).toHaveText('12月')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"]'),
  ).toHaveAttribute('aria-current', 'date')
  await expect(leaf(page)).toHaveCount(0)
  expect(await page.evaluate(() => window.history.length)).toBe(
    historyBefore + 6,
  )
})

test('按住不动一会儿再拖：第一帧纸就跟着手指走', async ({
  page,
}, testInfo) => {
  await disableWebgl2(page)
  await prepareUser(page, testInfo, 'categoryUsers', 31)
  await gotoMonth(page)
  const nowBox = await page.locator('.hd-page[data-at="now"]').boundingBox()
  if (!nowBox) throw new Error('找不到当前月那页')
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const leaves = document.querySelectorAll<HTMLElement>(
            '.hd-cal > .hd-pages:not(.hd-strip) > .hd-leaf[data-idle]',
          )
          return [...leaves].filter(
            (leaf) => leaf.querySelectorAll('.hd-leaf__strip').length === 12,
          ).length
        }),
      { timeout: 8000 },
    )
    .toBeGreaterThanOrEqual(2)

  const startX = nowBox.x + nowBox.width * 0.72
  const y = nowBox.y + nowBox.height / 2
  await page.mouse.move(startX, y)
  await page.mouse.down()
  // 按住不动，等两边都提前备好
  await page.waitForTimeout(150)
  const distance = 20
  await page.mouse.move(startX - distance, y)
  // 不等下一帧，马上量：纸已经跟着走了
  const edge = await activePaperRightEdge(page, y)
  const gap = nowBox.x + nowBox.width - startX
  const lift = Math.min(150, 0.7 * gap) * (1 - Math.exp(-(distance - 3) / 12))
  const expected = nowBox.x + nowBox.width - distance - lift
  expect(Math.abs(edge - expected)).toBeLessThanOrEqual(10)
  // 用的是提前备好的整叠纸：没有先露半张，12 条都已经拿出来
  const state = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(
      '.hd-cal > .hd-pages:not(.hd-strip)',
    )
    const top = root?.querySelector<HTMLElement>(
      '.hd-page[data-at="now"]',
    )
    const leaf = root?.querySelector<HTMLElement>(
      '.hd-leaf:not([data-idle])',
    )
    return {
      moving: root?.getAttribute('data-moving') ?? null,
      clipping: top?.getAttribute('data-leaf') ?? null,
      strips: leaf?.querySelectorAll('.hd-leaf__strip[data-on]').length ?? 0,
    }
  })
  expect(state.moving).toBe('turn')
  expect(state.strips).toBe(12)
  expect(['', 'half']).toContain(state.clipping)

  // 慢慢拖回原处再松手：弹回去，日期不变
  await page.mouse.move(startX, y)
  await page.waitForTimeout(130)
  await page.mouse.up()
  await waitSettled(page)
  await expect(monthHeading(page)).toHaveText('12月')
})

test('藏着的纸做好后放假笔迹换了，再翻看到的是新的', async ({
  page,
}, testInfo) => {
  await disableWebgl2(page)
  await prepareUser(page, testInfo, 'todayUsers', 13, {
    time: new Date('2026-10-03T09:00:00+08:00'),
  })
  await page.goto('/calendar')
  await expect(monthHeading(page)).toHaveText('10月', { timeout: 15000 })
  await expect(mainPages(page)).toHaveCount(3, { timeout: 15000 })
  await waitFullIdleLeaf(page)
  await expect(
    page
      .locator('.hd-leaf[data-idle] .hd-cell[data-holiday="wide"]')
      .first(),
  ).toBeAttached()

  await liveUpdateEffects(page, { holidayPen: 'thin', holidayInk: 'blue' })
  await expect(
    page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-10-01"]',
    ),
  ).toHaveAttribute('data-holiday', 'thin')
  await expect(
    page.locator('.hd-page[data-at="now"] .hd-week .hd-hl').first(),
  ).toHaveAttribute('data-ink', 'blue')

  await startPausedSwipe(page, mainPagesRoot(page), 'left')
  const activeLeaf = page.locator('.hd-leaf:not([data-idle])')
  await expect(
    activeLeaf.locator('.hd-cell[data-holiday="thin"]').first(),
  ).toBeAttached()
  await expect(activeLeaf.locator('.hd-cell[data-holiday="wide"]')).toHaveCount(0)
  await expect(activeLeaf.locator('.hd-week .hd-hl').first()).toHaveAttribute(
    'data-ink',
    'blue',
  )
  await finishPausedFlip(page)
  await expect(monthHeading(page)).toHaveText('11月', { timeout: 5000 })
  await waitSettled(page)
})

test('藏着的纸做好后换了主题，再翻看到的是新的', async ({
  page,
}, testInfo) => {
  await disableWebgl2(page)
  await prepareUser(page, testInfo, 'todayUsers', 14)
  await gotoMonth(page)
  await waitFullIdleLeaf(page)

  await liveSetTheme(page, { v: 1, marker: 'blue', base: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
  await expect(page.locator('html')).toHaveAttribute('data-marker', 'blue')

  await startPausedSwipe(page, mainPagesRoot(page), 'left')
  const colors = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('.hd-paper')
    const leaf = document.querySelector<HTMLElement>(
      '.hd-cal .hd-leaf:not([data-idle])',
    )
    const leafPage = leaf?.querySelector<HTMLElement>(
      '.hd-page.hd-leaf__page',
    )
    const leafCell = leafPage?.querySelector<HTMLElement>('.hd-cell')
    const nowCell = document.querySelector<HTMLElement>(
      '.hd-page[data-at="now"] .hd-cell',
    )
    if (!root || !leafPage || !leafCell || !nowCell) {
      throw new Error('找不到主题颜色要对照的元素')
    }
    return {
      rootBg: getComputedStyle(root).backgroundColor,
      leafBg: getComputedStyle(leafPage).backgroundColor,
      leafColor: getComputedStyle(leafCell).color,
      nowColor: getComputedStyle(nowCell).color,
      leafPaper: getComputedStyle(leafCell).getPropertyValue('--paper').trim(),
      rootPaper: getComputedStyle(root).getPropertyValue('--paper').trim(),
    }
  })
  expect(colors.leafPaper).toBe(colors.rootPaper)
  expect(colors.leafColor).toBe(colors.nowColor)
  expect(colors.leafBg).toBe(colors.rootBg)
  await finishPausedFlip(page)
  await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
  await waitSettled(page)
})

test('藏着的纸做好后过了零点，再翻看到的是新的', async ({
  page,
}, testInfo) => {
  await disableWebgl2(page)
  await prepareUser(page, testInfo, 'todayUsers', 15, {
    time: new Date('2026-12-24T23:59:00+08:00'),
  })
  await gotoMonth(page)
  await waitFullIdleLeaf(page)
  const idleToday = page
    .locator('.hd-leaf[data-idle] .hd-cell[aria-current="date"]')
    .first()
  await expect(idleToday).toHaveAttribute('aria-label', /12月24日/)

  await page.clock.fastForward(60_000)
  await expect(
    page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-25"]',
    ),
  ).toHaveAttribute('aria-current', 'date', { timeout: 5000 })

  await startPausedSwipe(page, mainPagesRoot(page), 'left')
  const labels = await page
    .locator('.hd-leaf:not([data-idle]) .hd-cell[aria-current="date"]')
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('aria-label') ?? ''),
    )
  expect(labels.length).toBeGreaterThan(0)
  expect(labels.every((label) => label.includes('12月25日'))).toBe(true)
  expect(labels.some((label) => label.includes('12月24日'))).toBe(false)
  await finishPausedFlip(page)
  await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
  await waitSettled(page)
})

async function canvasHasOn(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      document
        .querySelector('canvas.hd-paper-flip')
        ?.hasAttribute('data-on') ?? false,
  )
}

async function startTinyDrag(
  page: Page,
): Promise<{ startX: number; y: number }> {
  const box = await pagesBox(page)
  const y = box.y + box.height / 2
  const startX = box.x + box.width * 0.72
  await page.mouse.move(startX, y)
  await page.mouse.down()
  await page.mouse.move(startX - 4, y)
  await expect.poll(() => canvasHasOn(page)).toBe(true)
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
  return { startX, y }
}

async function endTinyDrag(
  page: Page,
  start: { startX: number; y: number },
): Promise<void> {
  await page.mouse.move(start.startX, start.y)
  await page.waitForTimeout(130)
  await page.mouse.up()
  await waitSettled(page)
  await expect.poll(() => canvasHasOn(page)).toBe(false)
}

function expandRegion(
  box: { x: number; y: number; width: number; height: number },
  pad: number,
): ImageRegion {
  return {
    x: Math.max(0, box.x - pad),
    y: Math.max(0, box.y - pad),
    width: box.width + pad * 2,
    height: box.height + pad * 2,
  }
}

test.describe('新翻法：页面拍成一张图来翻', () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== 'chromium', '新翻法只在 Chrome 内核里用')
  })

  test('新翻法：趁闲着拍好后左右滑，翻时画布亮起、翻完收掉，只剩一份能点的日子', async ({
    page,
  }, testInfo) => {
    await probePaper(page)
    await prepareUser(page, testInfo, 'categoryUsers', 32)
    await gotoMonth(page)
    await waitPaperIdle(page)
    const canvas = page.locator('canvas.hd-paper-flip')
    await expect(canvas).toHaveCount(1)
    await expect(page.locator('.hd-leaf')).toHaveCount(0)
    const baselineButtons = await page.getByRole('button').count()

    await holdDrag(page, 'left', 80)
    await expect(canvas).toHaveAttribute('data-on', '')
    await expect(page.locator('.hd-leaf:not([data-idle])')).toHaveCount(0)
    // 画布不接点击，真正能点的只有现在这一页
    await expect(page.getByRole('button')).toHaveCount(baselineButtons)
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-cell'),
    ).toHaveCount(31)

    await releaseDrag(page)
    await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
    await expect.poll(() => canvasHasOn(page)).toBe(false)
    await expect(canvas).toHaveCount(1)
    await expect(page.locator('.hd-leaf')).toHaveCount(0)
    await expect(page.getByRole('button')).toHaveCount(baselineButtons)
    // 翻完点一天能展开，说明只有一份日子接住了点击
    const day = page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2027-01-05"]',
    )
    await day.click()
    await expect(day).toHaveAttribute('aria-expanded', 'true')
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-dayview__list'),
    ).toBeVisible()
  })

  test('新翻法：换主题后重拍，画布里的颜色是新的', async ({
    page,
  }, testInfo) => {
    await probePaper(page)
    await prepareUser(page, testInfo, 'categoryUsers', 33)
    await gotoMonth(page)
    await waitPaperIdle(page)
    const before = await paperUploads(page)
    await liveSetTheme(page, { v: 1, marker: 'blue', base: 'dark' })
    await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark')
    await waitUploadsAtLeast(page, before + 3, 4000)

    const box = await pagesBox(page)
    await holdDrag(page, 'left', 80)
    await expect.poll(() => canvasHasOn(page)).toBe(true)
    const png = await screenshotBase64(page)
    const light = await regionLuminance(page, png, {
      x: box.x + box.width * 0.12,
      y: box.y + box.height * 0.18,
      width: box.width * 0.55,
      height: box.height * 0.5,
    })
    // 夜间纸底平均亮度约 35，浅色纸底约 230；旧图没重拍会明显偏亮
    expect(light).toBeLessThan(100)
    await page.mouse.up()
    await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
    await waitSettled(page)
    await expect.poll(() => canvasHasOn(page)).toBe(false)
  })

  test('新翻法：加一条日程后重拍，画布里的内容是新的', async ({
    page,
  }, testInfo) => {
    await probePaper(page)
    await prepareUser(page, testInfo, 'categoryUsers', 34)
    await gotoMonth(page)
    await waitPaperIdle(page)
    const before = await paperUploads(page)
    await addBlueEvent(page, '新加的蓝色日程')
    const bar = page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"] .hd-bar[data-cat="blue"]',
    )
    await expect(bar).toContainText('新加的蓝色日程')
    await waitUploadsAtLeast(page, before + 1)
    const barBox = await bar.boundingBox()
    if (!barBox) throw new Error('找不到新日程的色条')

    const start = await startTinyDrag(page)
    const png = await screenshotBase64(page)
    const blue = await countColor(
      page,
      png,
      expandRegion(barBox, 18),
      { r: 208, g: 224, b: 254 },
      30,
    )
    // 蓝色分类色条在格子里占好几百个像素；旧图里这一天没有色条，蓝色像素为 0
    expect(blue.count).toBeGreaterThan(60)
    await endTinyDrag(page, start)
    await expect(monthHeading(page)).toHaveText('12月')
  })

  test('新翻法：换日期在左后回到月历，等拍好后还是用画布翻', async ({
    page,
  }, testInfo) => {
    await probePaper(page)
    await prepareUser(page, testInfo, 'categoryUsers', 35)
    await gotoMonth(page)
    await waitPaperIdle(page)
    const beforeAdd = await paperUploads(page)
    await addBlueEvent(page, '日期在左也在')
    const bar = page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"] .hd-bar[data-cat="blue"]',
    )
    await expect(bar).toContainText('日期在左也在')
    await waitUploadsAtLeast(page, beforeAdd + 1)

    await viewRadio(page, '列表').click()
    const agenda = page.locator('.hd-cal.hd-agenda')
    await expect(agenda).toBeVisible()
    await liveUpdateEffects(page, { listStyle: 'side' })
    await expect(agenda).toHaveAttribute('data-style', 'side')

    const beforeBack = await paperUploads(page)
    await viewRadio(page, '月').click()
    await expect(mainPages(page)).toHaveCount(3, { timeout: 15000 })
    await waitUploadsAtLeast(page, beforeBack + 1)
    await waitPaperIdle(page)
    const barBox = await page
      .locator(
        '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"] .hd-bar[data-cat="blue"]',
      )
      .boundingBox()
    if (!barBox) throw new Error('回到月历后找不到新日程的色条')

    const start = await startTinyDrag(page)
    await expect(page.locator('canvas.hd-paper-flip')).toHaveCount(1)
    const png = await screenshotBase64(page)
    const blue = await countColor(
      page,
      png,
      expandRegion(barBox, 18),
      { r: 208, g: 224, b: 254 },
      30,
    )
    expect(blue.count).toBeGreaterThan(60)
    await endTinyDrag(page, start)
  })

  test('新翻法：刚改完马上就翻，还没拍好也翻得动、不露出旧内容', async ({
    page,
  }, testInfo) => {
    await probePaper(page)
    await prepareUser(page, testInfo, 'categoryUsers', 36)
    await gotoMonth(page)
    await waitPaperIdle(page)
    await addBlueEvent(page, '马上就翻的新日程')
    const bar = page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-24"] .hd-bar[data-cat="blue"]',
    )
    await expect(bar).toContainText('马上就翻的新日程')
    const barBox = await bar.boundingBox()
    if (!barBox) throw new Error('找不到刚加日程的色条')

    // 不等闲着重拍，直接开始拖
    const box = await pagesBox(page)
    const y = box.y + box.height / 2
    const startX = box.x + box.width * 0.82
    await page.mouse.move(startX, y)
    await page.mouse.down()
    await page.mouse.move(startX - 80, y, { steps: 4 })
    await expect
      .poll(() =>
        page.evaluate(() =>
          Boolean(
            document.querySelector(
              '.hd-leaf:not([data-idle]), canvas.hd-paper-flip[data-on]',
            ),
          ),
        ),
      )
      .toBe(true)
    const state = await page.evaluate(() => {
      const copy = document.querySelector('.hd-leaf:not([data-idle])')
      const canvas = document.querySelector('canvas.hd-paper-flip')
      return {
        hasCopy: copy !== null,
        copyHasNew: copy?.textContent?.includes('马上就翻的新日程') ?? false,
        canvasOn: canvas?.hasAttribute('data-on') ?? false,
      }
    })
    if (state.hasCopy) {
      expect(state.copyHasNew).toBe(true)
    } else {
      expect(state.canvasOn).toBe(true)
      const png = await screenshotBase64(page)
      const blue = await countColor(
        page,
        png,
        expandRegion(barBox, 24),
        { r: 208, g: 224, b: 254 },
        30,
      )
      expect(blue.count).toBeGreaterThan(60)
    }
    await page.mouse.up()
    await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
    await waitSettled(page)
    await expect.poll(() => canvasHasOn(page)).toBe(false)
  })

  test('新翻法：翻到一半松手退回、连翻三页、翻到一半点今天，最后月份对、画布收掉、能点开一天', async ({
    page,
  }, testInfo) => {
    await probePaper(page)
    await prepareUser(page, testInfo, 'categoryUsers', 38)
    await gotoMonth(page)
    await waitPaperIdle(page)

    // 没滑够，松手退回 12 月
    await swipe(page, mainPagesRoot(page), 'left', {
      startFrac: 0.82,
      endFrac: 0.78,
      waitBeforeUp: 120,
    })
    await waitSettled(page)
    await expect(monthHeading(page)).toHaveText('12月')
    await expect.poll(() => canvasHasOn(page)).toBe(false)

    // 连翻三页到 3 月
    for (let index = 0; index < 3; index += 1) {
      await swipe(page, mainPagesRoot(page), 'left')
    }
    await expect(monthHeading(page)).toHaveText('3月', { timeout: 8000 })
    await waitSettled(page)
    await expect.poll(() => canvasHasOn(page)).toBe(false)
    await waitPaperIdle(page)

    // 翻到一半点「今天」，回到 12 月
    await holdDrag(page, 'left', 100)
    await expect.poll(() => canvasHasOn(page)).toBe(true)
    await page.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find(
        (item) =>
          item.querySelector('.hd-btn__label')?.textContent?.trim() === '今天',
      )
      if (!button) throw new Error('找不到今天')
      button.click()
    })
    await page.mouse.up()
    await expect(monthHeading(page)).toHaveText('12月', { timeout: 5000 })
    await waitSettled(page)
    await expect.poll(() => canvasHasOn(page)).toBe(false)
    await expect(page.locator('.hd-leaf:not([data-idle])')).toHaveCount(0)

    // 画布收掉后没有透明的东西挡着，点一天能展开
    const day = page.locator(
      '.hd-page[data-at="now"] .hd-cell[data-date="2026-12-15"]',
    )
    await day.click()
    await expect(day).toHaveAttribute('aria-expanded', 'true')
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-dayview'),
    ).toHaveAttribute('aria-label', '12月15日的安排')
  })

  test('新翻法：画布上下文丢了自动用复印件，页面不空白、控制台没有报错', async ({
    page,
  }, testInfo) => {
    const errors: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', (error) => errors.push(error.message))
    await probePaper(page)
    await prepareUser(page, testInfo, 'categoryUsers', 39)
    await gotoMonth(page)
    await waitPaperIdle(page)
    const lost = await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>(
        'canvas.hd-paper-flip',
      )
      const gl = canvas?.getContext('webgl2')
      const extension = gl?.getExtension('WEBGL_lose_context')
      if (!canvas || !extension) return false
      extension.loseContext()
      return true
    })
    expect(lost).toBe(true)
    await expect(page.locator('canvas.hd-paper-flip')).toHaveCount(0, {
      timeout: 3000,
    })

    await holdDrag(page, 'left', 80)
    await expect(page.locator('.hd-leaf:not([data-idle])')).toHaveCount(1)
    await releaseDrag(page)
    await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
    await expect(
      page.locator('.hd-page[data-at="now"] .hd-cell'),
    ).toHaveCount(31)
    await expect(page.locator('.hd-page[data-at="now"]')).toBeVisible()
    expect(errors, errors.join('\n')).toEqual([])
  })

  test('新翻法：减少动态效果时不用画布', async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await probePaper(page)
    await prepareUser(page, testInfo, 'categoryUsers', 40)
    await gotoMonth(page)
    await page.waitForTimeout(800)
    await expect(page.locator('canvas.hd-paper-flip')).toHaveCount(0)
    expect(await paperUploads(page)).toBe(0)
    await swipe(page, mainPagesRoot(page), 'left')
    await expect(monthHeading(page)).toHaveText('1月', { timeout: 1000 })
    await waitSettled(page)
    await expect(page.locator('canvas.hd-paper-flip')).toHaveCount(0)
  })

  test('新翻法：320 和 412 宽、125% 字号，翻起来第一帧和不翻时对得上', async ({
    page,
  }, testInfo) => {
    await probePaper(page)
    await prepareUser(page, testInfo, 'categoryUsers', 41)
    await page.addInitScript(() => {
      const set = (): boolean => {
        if (!document.documentElement) return false
        document.documentElement.style.fontSize = '125%'
        return true
      }
      if (set()) return
      const observer = new MutationObserver(() => {
        if (set()) observer.disconnect()
      })
      observer.observe(document, { childList: true })
    })
    for (const [width, height] of [
      [320, 760],
      [412, 844],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.goto('/calendar')
      await expect(monthHeading(page)).toHaveText('12月', { timeout: 15000 })
      await expect(mainPages(page)).toHaveCount(3, { timeout: 15000 })
      expect(
        await page.evaluate(
          () => getComputedStyle(document.documentElement).fontSize,
        ),
      ).toBe('20px')
      await waitPaperIdle(page)
      const box = await pagesBox(page)
      const before = await screenshotBase64(page)
      const start = await startTinyDrag(page)
      const during = await screenshotBase64(page)
      const diff = await compareScreenshots(page, before, during, {
        x: box.x + box.width * 0.04,
        y: box.y + box.height * 0.04,
        width: box.width * 0.42,
        height: box.height * 0.72,
      })
      // 只挪了 4px，纸边近书脊处几乎不动；实测平均每通道差约 4～5、明显差异像素约 4～6%，
      // 来自 4px 的轻微弯折和 SVG 截图与页面抗锯齿的差别。上限放到平均 8、明显差异 8%：
      // 要是字体回退、缩放或位置错开，文字和数字会有大片像素对不上，会明显超过。
      expect(diff.mean, `宽 ${width} 平均差 ${diff.mean}`).toBeLessThanOrEqual(
        8,
      )
      expect(
        diff.fraction,
        `宽 ${width} 差异像素占比 ${diff.fraction}`,
      ).toBeLessThanOrEqual(0.08)
      await endTinyDrag(page, start)
      await expect(monthHeading(page)).toHaveText('12月')
    }
  })

  test('新翻法：来回翻 30 次以后画布、复印件、离屏图个数不增加', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120000)
    await probePaper(page)
    await prepareUser(page, testInfo, 'categoryUsers', 42)
    await gotoMonth(page)
    await waitPaperIdle(page)
    const counts = (): Promise<{
      canvases: number
      paperCanvases: number
      leaves: number
      images: number
      textures: number
    }> =>
      page.evaluate(() => {
        const w = window as unknown as FlipWindow
        return {
          canvases: document.querySelectorAll('canvas').length,
          paperCanvases: document.querySelectorAll('canvas.hd-paper-flip')
            .length,
          leaves: document.querySelectorAll('.hd-leaf').length,
          images: document.querySelectorAll('img').length,
          textures: w.__paperTextures ?? 0,
        }
      })
    const before = await counts()
    expect(before.paperCanvases).toBe(1)
    for (let index = 0; index < 30; index += 1) {
      await swipe(
        page,
        mainPagesRoot(page),
        index % 2 === 0 ? 'left' : 'right',
        { steps: 5, stepMs: 0 },
      )
      await waitSettled(page)
      await expect.poll(() => canvasHasOn(page)).toBe(false)
    }
    await page.waitForTimeout(600)
    await waitPaperIdle(page)
    const after = await counts()
    expect(after.canvases).toBe(before.canvases)
    expect(after.paperCanvases).toBe(1)
    expect(after.leaves).toBe(before.leaves)
    expect(after.images).toBe(before.images)
    expect(after.textures).toBeLessThanOrEqual(before.textures)
  })
})

test('苹果上用复印件翻页，不会去拍图', async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(browserName !== 'webkit', '只在苹果上确认')
  await probePaper(page)
  await prepareUser(page, testInfo, 'categoryUsers', 43)
  await gotoMonth(page)
  await waitFullIdleLeaf(page)
  await expect(page.locator('canvas.hd-paper-flip')).toHaveCount(0)
  expect(await paperUploads(page)).toBe(0)
  await startPausedSwipe(page, mainPagesRoot(page), 'left')
  await auditLeaf(page)
  await finishPausedFlip(page)
  await expect(monthHeading(page)).toHaveText('1月', { timeout: 5000 })
  await waitSettled(page)
  await expectNoLeafAfterFlip(page)
})
