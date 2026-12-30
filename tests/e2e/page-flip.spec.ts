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
