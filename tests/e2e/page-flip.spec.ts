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
  return page.locator('.hd-cal .hd-leaf')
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
      '.hd-cal .hd-leaf',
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
      copyPages: root.querySelectorAll('.hd-leaf__page').length,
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
      '.hd-leaf button, .hd-leaf [tabindex]',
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
      '.hd-leaf button',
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
        .locator('.hd-leaf .hd-scroll')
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

  // 只拖两成，停一会儿再松手：没滑够，弹回去
  await swipe(page, mainPagesRoot(page), 'left', {
    startFrac: 0.82,
    endFrac: 0.62,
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
      if (document.querySelector('.hd-leaf')) probe.leafSeen = true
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
  await expect(page.locator('.hd-leaf')).toHaveCount(0)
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
      if (document.querySelector('.hd-leaf')) probe.leafSeen = true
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
  await expect(page.locator('.hd-leaf')).toHaveCount(0)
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
  await expect(page.locator('.hd-leaf')).toHaveCount(0)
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
  await expect(page.locator('.hd-leaf')).toHaveCount(0)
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
