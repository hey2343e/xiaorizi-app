/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test'
import { gotoDesign } from './helpers.ts'

test.use({ timezoneId: 'America/Los_Angeles' })

const ITEM_HEIGHT = 44
const LONG_HABIT = '把上周借的三本书还给图书馆，顺便问一下能不能续借另外两本'

function examples(page: Page): Locator {
  return page.locator('[data-section="examples"]')
}

function checkinRow(page: Page, title: string): Locator {
  return examples(page).locator('.hd-row').filter({ hasText: title })
}

function pickerField(page: Page, label: string): Locator {
  return page.locator('.hd-field').filter({
    has: page.locator('.hd-field__label', {
      hasText: new RegExp(`^${label}$`),
    }),
  })
}

function triggerFor(page: Page, label: string): Locator {
  return pickerField(page, label).locator('button.hd-input--pick')
}

async function waitSheetIn(dialog: Locator): Promise<void> {
  await expect(dialog).toBeVisible()
  await dialog.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations()
        .map((animation) => animation.finished.catch(() => undefined)),
    )
  })
}

async function openDatePicker(
  page: Page,
  label = '日期输入框',
): Promise<{ trigger: Locator; dialog: Locator }> {
  const trigger = triggerFor(page, label)
  await trigger.scrollIntoViewIfNeeded()
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '选日期' })
  await waitSheetIn(dialog)
  return { trigger, dialog }
}

async function closeDialog(
  dialog: Locator,
  name: '取消' | '确定' = '取消',
): Promise<void> {
  await dialog.getByRole('button', { name, exact: true }).click()
  await expect(dialog).toHaveCount(0)
}

function nowPage(dialog: Locator): Locator {
  return dialog.locator('.hd-page[data-at="now"]')
}

function nowTitle(dialog: Locator): Locator {
  return nowPage(dialog).locator('.hd-page__title')
}

async function waitStrikeDrawn(row: Locator): Promise<void> {
  await expect
    .poll(() =>
      row.locator('.hd-strike > svg').evaluateAll((svgs) =>
        svgs.length > 0 &&
        svgs.every((svg) => {
          const style = getComputedStyle(svg)
          return (
            Number(style.opacity) === 1 &&
            style.clipPath.includes('-4px') &&
            svg.getAnimations().every((a) => a.playState !== 'running')
          )
        }),
      ),
    )
    .toBe(true)
}

async function waitStrikeGone(row: Locator): Promise<void> {
  await expect
    .poll(() =>
      row.evaluate((element) => {
        const erasers = element.querySelectorAll('.hd-eraser, .hd-crumb')
        const running = element
          .getAnimations({ subtree: true })
          .filter((animation) => animation.playState === 'running').length
        return erasers.length === 0 && running === 0
      }),
    )
    .toBe(true)
}

async function waitPagerSettled(dialog: Locator): Promise<void> {
  await dialog.evaluate(async (element) => {
    const pages = element.querySelector<HTMLElement>('.hd-pages')
    if (!pages) return
    let stable = 0
    await new Promise<void>((resolve) => {
      let frames = 0
      const tick = (): void => {
        frames += 1
        if (pages.hasAttribute('data-moving')) stable = 0
        else stable += 1
        if (stable >= 2 || frames > 240) {
          resolve()
          return
        }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
  })
}

async function setWheelValue(wheel: Locator, value: number): Promise<void> {
  // 数量 / 单位滚轮都从 1 开始，第 n 格对应值 n。
  await wheel
    .locator('> div')
    .nth(value - 1)
    .evaluate((element) => {
      ;(element as HTMLElement).click()
    })
  await expect(wheel).toHaveAttribute('aria-valuenow', String(value))
}

async function openCustomDates(dialog: Locator): Promise<Locator> {
  await dialog
    .locator('.hd-quick')
    .getByRole('button', { name: '＋ 自定义', exact: true })
    .click()
  const editRow = dialog.locator('.hd-quick__edit')
  await expect(editRow).toBeVisible()
  return editRow
}

async function swipeWithTouch(
  page: Page,
  target: Locator,
  startRatioX: number,
  endRatioX: number,
  options: {
    steps?: number
    delay?: number
    yRatio?: number
    waitBeforeUp?: number
  } = {},
): Promise<void> {
  const box = await target.boundingBox()
  if (!box) throw new Error('missing swipe target')
  const steps = options.steps ?? 8
  const delay = options.delay ?? 18
  const waitBeforeUp = options.waitBeforeUp ?? 0
  const y = box.y + box.height * (options.yRatio ?? 0.65)
  const startX = box.x + box.width * startRatioX
  const endX = box.x + box.width * endRatioX
  const client = await page.context().newCDPSession(page)
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: startX, y, id: 1, radiusX: 2, radiusY: 2, force: 1 },
    ],
  })
  for (let step = 1; step <= steps; step += 1) {
    const x = startX + ((endX - startX) * step) / steps
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y, id: 1, radiusX: 2, radiusY: 2, force: 1 }],
    })
    await page.waitForTimeout(delay)
  }
  if (waitBeforeUp > 0) await page.waitForTimeout(waitBeforeUp)
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  })
  await client.detach()
}

async function swipeWithMouse(
  page: Page,
  target: Locator,
  startRatioX: number,
  endRatioX: number,
  options: {
    steps?: number
    delay?: number
    yRatio?: number
    waitBeforeUp?: number
  } = {},
): Promise<void> {
  const box = await target.boundingBox()
  if (!box) throw new Error('missing swipe target')
  const steps = options.steps ?? 8
  const delay = options.delay ?? 20
  const waitBeforeUp = options.waitBeforeUp ?? 0
  const y = box.y + box.height * (options.yRatio ?? 0.65)
  const startX = box.x + box.width * startRatioX
  const endX = box.x + box.width * endRatioX
  await page.mouse.move(startX, y)
  await page.mouse.down()
  for (let step = 1; step <= steps; step += 1) {
    const x = startX + ((endX - startX) * step) / steps
    await page.mouse.move(x, y)
    await page.waitForTimeout(delay)
  }
  if (waitBeforeUp > 0) await page.waitForTimeout(waitBeforeUp)
  await page.mouse.up()
}

async function pullDownSheet(
  page: Page,
  browserName: string,
  target: Locator,
): Promise<void> {
  const box = await target.boundingBox()
  if (!box) throw new Error('missing pull target')
  const x = box.x + box.width * 0.5
  const startY = box.y + box.height * 0.2
  const endY = startY + 190
  if (browserName === 'chromium') {
    const client = await page.context().newCDPSession(page)
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x, y: startY, id: 2, radiusX: 2, radiusY: 2, force: 1 },
      ],
    })
    for (let step = 1; step <= 10; step += 1) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            x,
            y: startY + ((endY - startY) * step) / 10,
            id: 2,
            radiusX: 2,
            radiusY: 2,
            force: 1,
          },
        ],
      })
      await page.waitForTimeout(12)
    }
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
    await client.detach()
  } else {
    await page.mouse.move(x, startY)
    await page.mouse.down()
    for (let step = 1; step <= 10; step += 1) {
      await page.mouse.move(x, startY + ((endY - startY) * step) / 10)
      await page.waitForTimeout(12)
    }
    await page.mouse.up()
  }
}

test.describe('打卡横线', () => {
  test('两种画法出现、擦除无残留，快速连点 6 次，卸载清理干净', async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await gotoDesign(page)
    const section = examples(page)
    const strikeGroup = section.getByRole('radiogroup', { name: '打卡横线' })
    await expect(strikeGroup.getByRole('radio')).toHaveText(['细笔', '马克笔'])
    await expect(
      strikeGroup.getByRole('radio', { name: '细笔' }),
    ).toHaveAttribute('aria-checked', 'true')
    const row = checkinRow(page, '喝八杯水')
    const check = section.getByRole('checkbox', { name: '喝八杯水' })
    await expect(row.locator('.hd-strike')).toHaveCount(1)
    await expect(row.locator('.hd-strike')).toHaveAttribute(
      'data-kind',
      'pen',
    )
    await expect(row.locator('.hd-row__title')).not.toHaveAttribute(
      'aria-hidden',
    )

    await check.click()
    await expect(check).toHaveAttribute('aria-checked', 'true')
    await expect(row).toHaveAttribute('data-done', '')
    await expect(row.locator('.hd-strike > svg')).toHaveCount(1)
    await waitStrikeDrawn(row)
    await expect(row.locator('.hd-strike > svg')).toHaveCount(1)

    await check.click()
    await expect(check).toHaveAttribute('aria-checked', 'false')
    await expect(row).not.toHaveAttribute('data-done')
    await waitStrikeGone(row)
    await expect(row.locator('.hd-strike')).toHaveCount(1)
    await expect(row.locator('.hd-strike > svg')).toHaveCount(1)
    await expect(row.locator('.hd-eraser, .hd-crumb')).toHaveCount(0)

    await strikeGroup.getByRole('radio', { name: '马克笔' }).click()
    await expect(row.locator('.hd-strike')).toHaveCount(1)
    await expect(row.locator('.hd-strike')).toHaveAttribute(
      'data-kind',
      'marker',
    )
    await check.click()
    await expect(row).toHaveAttribute('data-done', '')
    await waitStrikeDrawn(row)
    await expect(row.locator('.hd-strike > svg')).toHaveCount(1)
    await check.click()
    await expect(row).not.toHaveAttribute('data-done')
    await waitStrikeGone(row)
    await expect(row.locator('.hd-strike')).toHaveCount(1)
    await expect(row.locator('.hd-eraser, .hd-crumb')).toHaveCount(0)

    await strikeGroup.getByRole('radio', { name: '细笔' }).click()
    await expect(row.locator('.hd-strike')).toHaveAttribute(
      'data-kind',
      'pen',
    )
    for (let index = 0; index < 6; index += 1) {
      await check.click({ delay: 0 })
    }
    await expect(check).toHaveAttribute('aria-checked', 'false')
    await expect(row).not.toHaveAttribute('data-done')
    await waitStrikeGone(row)
    await expect(row.locator('.hd-strike')).toHaveCount(1)
    await expect(row.locator('.hd-strike > svg')).toHaveCount(1)
    await expect(row.locator('.hd-eraser')).toHaveCount(0)
    await expect(row.locator('.hd-crumb')).toHaveCount(0)

    await page.evaluate(() => {
      window.history.pushState({}, '', '/left-design')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(page.locator('[data-section="examples"]')).toHaveCount(0)
    expect(
      await page.locator('.hd-strike, .hd-eraser, .hd-crumb').count(),
    ).toBe(0)
    expect(errors).toEqual([])
  })

  test('长标题两行有两条线，改画法只保留一条横线盒子', async ({ page }) => {
    await gotoDesign(page)
    const section = examples(page)
    const row = checkinRow(page, LONG_HABIT)
    const check = section.getByRole('checkbox', { name: LONG_HABIT })
    await check.click()
    await expect(row).toHaveAttribute('data-done', '')
    const lineCount = await row.locator('.hd-row__title').evaluate((element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      const tops = new Set<number>()
      for (const rect of range.getClientRects()) {
        if (rect.width >= 1) tops.add(Math.round(rect.top))
      }
      return tops.size
    })
    expect(lineCount).toBe(2)
    await expect(row.locator('.hd-strike > svg')).toHaveCount(2)
    const tops = await row
      .locator('.hd-strike > svg')
      .evaluateAll((svgs) => svgs.map((svg) => (svg as HTMLElement).style.top))
    expect(new Set(tops).size).toBe(2)
    await waitStrikeDrawn(row)

    const strikeGroup = section.getByRole('radiogroup', { name: '打卡横线' })
    await strikeGroup.getByRole('radio', { name: '马克笔' }).click()
    await expect(row.locator('.hd-strike')).toHaveCount(1)
    await expect(row.locator('.hd-strike')).toHaveAttribute(
      'data-kind',
      'marker',
    )
    await expect(row.locator('.hd-strike > svg')).toHaveCount(2)
    await expect(row.locator('.hd-eraser, .hd-crumb')).toHaveCount(0)
    await waitStrikeDrawn(row)

    await strikeGroup.getByRole('radio', { name: '细笔' }).click()
    await expect(row.locator('.hd-strike')).toHaveCount(1)
    await expect(row.locator('.hd-strike')).toHaveAttribute(
      'data-kind',
      'pen',
    )
    await expect(row.locator('.hd-strike > svg')).toHaveCount(2)
    await expect(row.locator('.hd-eraser, .hd-crumb')).toHaveCount(0)
  })
})

test.describe('选日期翻页', () => {
  test('三页固定 6 行、隐藏页不可用；箭头、连点 5 次、快捷跳远月、方向键跨月', async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    await gotoDesign(page)
    const { dialog } = await openDatePicker(page)
    const pages = dialog.locator('.hd-pages > .hd-page')
    await expect(pages).toHaveCount(3)
    await expect(dialog.locator('.hd-pages > .hd-page')).toHaveCount(3)
    for (const at of ['prev', 'now', 'next']) {
      const pageEl = dialog.locator(`.hd-page[data-at="${at}"]`)
      await expect(pageEl.locator('.hd-month > .hd-day')).toHaveCount(42)
    }
    await expect(nowTitle(dialog)).toHaveText('2026年12月')
    const heights = await pages.evaluateAll((elements) =>
      elements.map((element) => (element as HTMLElement).offsetHeight),
    )
    expect(new Set(heights).size).toBe(1)
    const bodyHeightBefore = await dialog
      .locator('.hd-sheet__body')
      .evaluate((element) => element.getBoundingClientRect().height)

    const prevPage = dialog.locator('.hd-page[data-at="prev"]')
    const nextPage = dialog.locator('.hd-page[data-at="next"]')
    await expect(prevPage).toHaveAttribute('inert', '')
    await expect(prevPage).toHaveAttribute('aria-hidden', 'true')
    await expect(nextPage).toHaveAttribute('inert', '')
    await expect(nextPage).toHaveAttribute('aria-hidden', 'true')
    await expect(nowPage(dialog)).not.toHaveAttribute('inert')
    await expect(nowPage(dialog)).not.toHaveAttribute('aria-hidden')
    await expect(
      dialog.getByRole('button', { name: '2027年1月1日 周五' }),
    ).toHaveCount(0)
    const hiddenButton = nextPage.locator(
      'button.hd-day[data-date="2027-01-01"]',
    )
    await hiddenButton.evaluate((element) => {
      ;(element as HTMLElement).focus()
      ;(element as HTMLElement).click()
    })
    expect(
      await hiddenButton.evaluate(
        (element) => document.activeElement === element,
      ),
    ).toBe(false)
    await expect(
      nowPage(dialog).locator('button.hd-day[data-date="2026-12-22"]'),
    ).toHaveAttribute('aria-pressed', 'true')

    await dialog.getByRole('button', { name: '下个月' }).click()
    await expect(nowTitle(dialog)).toHaveText('2027年1月')
    await waitPagerSettled(dialog)
    expect(
      await dialog
        .locator('.hd-sheet__body')
        .evaluate((element) => element.getBoundingClientRect().height),
    ).toBeCloseTo(bodyHeightBefore, 0)
    await dialog.getByRole('button', { name: '上个月' }).click()
    await dialog.getByRole('button', { name: '上个月' }).click()
    await expect(nowTitle(dialog)).toHaveText('2026年11月')
    await waitPagerSettled(dialog)
    expect(
      await dialog
        .locator('.hd-sheet__body')
        .evaluate((element) => element.getBoundingClientRect().height),
    ).toBeCloseTo(bodyHeightBefore, 0)

    // 快捷按钮跳远月：先去很远的月份，再点“今天”一次翻回来。
    for (let index = 0; index < 3; index += 1) {
      await dialog.getByRole('button', { name: '下个月' }).click()
      await waitPagerSettled(dialog)
    }
    await expect(nowTitle(dialog)).toHaveText('2027年2月')
    await dialog
      .locator('.hd-quick')
      .getByRole('button', { name: '今天', exact: true })
      .click()
    await expect(nowTitle(dialog)).toHaveText('2026年12月')
    await waitPagerSettled(dialog)
    await expect(
      nowPage(dialog).locator('button.hd-day[data-date="2026-12-22"]'),
    ).toHaveAttribute('aria-pressed', 'true')

    // 连点下个月 5 次，最后停在 2027 年 5 月。
    const nextButton = dialog.getByRole('button', { name: '下个月' })
    await nextButton.evaluate((element) => {
      for (let index = 0; index < 5; index += 1) {
        ;(element as HTMLElement).click()
      }
    })
    await expect(nowTitle(dialog)).toHaveText('2027年5月')
    await waitPagerSettled(dialog)
    await expect(
      dialog.locator('.hd-page[data-at="now"] .hd-month > .hd-day'),
    ).toHaveCount(42)

    // 方向键跨月：直接换月，焦点落在 2027-01-01。
    await dialog
      .locator('.hd-quick')
      .getByRole('button', { name: '今天', exact: true })
      .click()
    await expect(nowTitle(dialog)).toHaveText('2026年12月')
    await waitPagerSettled(dialog)
    const day31 = nowPage(dialog).locator(
      'button.hd-day[data-date="2026-12-31"]',
    )
    await day31.focus()
    await page.keyboard.press('ArrowRight')
    await expect(nowTitle(dialog)).toHaveText('2027年1月')
    await expect(
      nowPage(dialog).locator('button.hd-day[data-date="2027-01-01"]'),
    ).toBeFocused()
    await expect(dialog.locator('.hd-pages')).not.toHaveAttribute(
      'data-moving',
      '',
    )
    await closeDialog(dialog, '取消')
    expect(errors).toEqual([])
  })

  test('左右滑换月滑够与没滑够、不误选日期、上下拉归弹窗', async ({
    page,
    browserName,
  }) => {
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    await gotoDesign(page)
    const { trigger, dialog } = await openDatePicker(page)
    const swipeTarget = nowPage(dialog).locator('.hd-month')
    const swipe = async (
      start: number,
      end: number,
      options: {
        steps?: number
        delay?: number
        waitBeforeUp?: number
      } = {},
    ): Promise<void> => {
      if (browserName === 'chromium') {
        await swipeWithTouch(page, swipeTarget, start, end, options)
      } else {
        await swipeWithMouse(page, swipeTarget, start, end, options)
      }
    }
    const expectStillOpen = async (): Promise<void> => {
      await expect(dialog).toBeVisible()
      await expect(dialog).not.toHaveAttribute('data-dragging', '')
      expect(
        await dialog.evaluate((element) =>
          element.style.getPropertyValue('--hd-drag'),
        ),
      ).toBe('0px')
    }

    // 没滑够（慢慢挪不到 20px，停 120ms 再松手）：放回去，月份不变。
    await swipe(0.60, 0.55, { delay: 30, waitBeforeUp: 120 })
    await waitPagerSettled(dialog)
    await expect(nowTitle(dialog)).toHaveText('2026年12月')
    await expectStillOpen()

    // 同样的距离快甩，会翻（docs/02 第 7.3 节）。
    await swipe(0.60, 0.55, { steps: 2, delay: 4 })
    await waitPagerSettled(dialog)
    await expect(nowTitle(dialog)).toHaveText('2027年1月')
    await expectStillOpen()
    // 再快甩回来，接着验证下面的滑够。
    await swipe(0.55, 0.60, { steps: 2, delay: 4 })
    await waitPagerSettled(dialog)
    await expect(nowTitle(dialog)).toHaveText('2026年12月')
    await expectStillOpen()

    // 滑够：下个月；不误选日期。
    await swipe(0.72, 0.22)
    await waitPagerSettled(dialog)
    await expect(nowTitle(dialog)).toHaveText('2027年1月')
    await expectStillOpen()
    await expect(
      nowPage(dialog).locator('button.hd-day[aria-pressed="true"]'),
    ).toHaveCount(0)

    // 反向滑够：回到 2026 年 12 月，再滑到 2026 年 11 月。
    await swipe(0.28, 0.78)
    await waitPagerSettled(dialog)
    await expect(nowTitle(dialog)).toHaveText('2026年12月')
    await swipe(0.28, 0.78)
    await waitPagerSettled(dialog)
    await expect(nowTitle(dialog)).toHaveText('2026年11月')
    await expectStillOpen()
    await closeDialog(dialog, '取消')
    await expect(trigger).toHaveAccessibleName('日期输入框：12月22日 周二')

    // 上下拉仍归弹窗：从月历区域往下拉能关掉弹窗。
    const reopened = await openDatePicker(page)
    await pullDownSheet(
      page,
      browserName,
      nowPage(reopened.dialog).locator('.hd-month'),
    )
    await expect(reopened.dialog).toHaveCount(0)
    await expect(reopened.trigger).toBeFocused()
  })

  test('翻页途中点确定、取消、关弹窗、卸载都不报错', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    await gotoDesign(page)
    const clickNextAnd = (dialog: Locator, name: '确定' | '取消') => {
      return dialog.evaluate((element, buttonName) => {
        const buttons = [...element.querySelectorAll('button')]
        const next = buttons.find(
          (button) => button.getAttribute('aria-label') === '下个月',
        )
        const footer = buttons.find(
          (button) =>
            button.querySelector('.hd-btn__label')?.textContent?.trim() ===
            buttonName,
        )
        ;(next as HTMLElement | undefined)?.click()
        ;(footer as HTMLElement | undefined)?.click()
      }, name)
    }
    for (const name of ['取消', '确定'] as const) {
      const { trigger, dialog } = await openDatePicker(page)
      await clickNextAnd(dialog, name)
      await expect(dialog).toHaveCount(0)
      await expect(trigger).toHaveAccessibleName('日期输入框：12月22日 周二')
    }
    {
      const { dialog } = await openDatePicker(page)
      await dialog.evaluate((element) => {
        const next = [...element.querySelectorAll('button')].find(
          (button) => button.getAttribute('aria-label') === '下个月',
        )
        ;(next as HTMLElement | undefined)?.click()
      })
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    }
    {
      const { dialog } = await openDatePicker(page)
      await dialog.evaluate((element) => {
        const next = [...element.querySelectorAll('button')].find(
          (button) => button.getAttribute('aria-label') === '下个月',
        )
        ;(next as HTMLElement | undefined)?.click()
      })
      await page.evaluate(() => {
        window.history.pushState({}, '', '/left-design')
        window.dispatchEvent(new PopStateEvent('popstate'))
      })
      await expect(dialog).toHaveCount(0)
      await page.waitForTimeout(650)
    }
    expect(errors).toEqual([])
  })

  test('换月效果可选平移，刷新后两组展示页选项恢复默认且不写存储', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    await gotoDesign(page)
    const effectGroup = page.getByRole('radiogroup', { name: '换月效果' })
    await expect(
      effectGroup.getByRole('radio', { name: '翻页' }),
    ).toHaveAttribute('aria-checked', 'true')
    await effectGroup.getByRole('radio', { name: '平移' }).click()
    await expect(
      effectGroup.getByRole('radio', { name: '平移' }),
    ).toHaveAttribute('aria-checked', 'true')
    const strikeGroup = examples(page).getByRole('radiogroup', {
      name: '打卡横线',
    })
    await strikeGroup.getByRole('radio', { name: '马克笔' }).click()
    const { dialog } = await openDatePicker(page)
    await dialog.getByRole('button', { name: '下个月' }).click()
    await expect
      .poll(() => dialog.locator('.hd-pages').getAttribute('data-moving'))
      .toBe('slide')
    await expect(nowTitle(dialog)).toHaveText('2027年1月')
    await waitPagerSettled(dialog)
    await closeDialog(dialog, '取消')

    await page.reload()
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页' }),
    ).toBeVisible({ timeout: 15000 })
    await expect(
      page
        .getByRole('radiogroup', { name: '换月效果' })
        .getByRole('radio', { name: '翻页' }),
    ).toHaveAttribute('aria-checked', 'true')
    await expect(
      examples(page)
        .getByRole('radiogroup', { name: '打卡横线' })
        .getByRole('radio', { name: '细笔' }),
    ).toHaveAttribute('aria-checked', 'true')
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter(
          (key) => /date|strike|pager/i.test(key) && !key.includes('theme'),
        ),
      ),
    ).toEqual([])
  })
})

test.describe('自定义常用日期', () => {
  test('滚轮、存和删、已经有了、滑动中点存和完成、多个日期框共用', async ({
    page,
    browserName,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    await gotoDesign(page)
    const { trigger, dialog } = await openDatePicker(page)
    const quick = dialog.locator('.hd-quick')
    await expect(
      quick.getByRole('button', { name: '今天', exact: true }),
    ).toBeVisible()
    await expect(
      quick.getByRole('button', { name: '明天', exact: true }),
    ).toBeVisible()
    await expect(
      quick.getByRole('button', { name: '下周一', exact: true }),
    ).toHaveCount(0)
    await expect(quick.locator('.hd-chip')).toHaveText(['今天', '明天'])

    const bodyHeightBefore = await dialog
      .locator('.hd-sheet__body')
      .evaluate((element) => element.getBoundingClientRect().height)
    const editRow = await openCustomDates(dialog)
    expect(
      await dialog
        .locator('.hd-sheet__body')
        .evaluate((element) => element.getBoundingClientRect().height),
    ).toBeCloseTo(bodyHeightBefore, 0)
    const countWheel = dialog.getByRole('spinbutton', { name: '数量' })
    const unitWheel = dialog.getByRole('spinbutton', { name: '单位' })
    const countCells = countWheel.locator('> div')
    await expect(countCells).toHaveCount(30)
    await expect(countCells.first()).toHaveText('1')
    await expect(countCells.last()).toHaveText('30')
    await expect(unitWheel.locator('> div')).toHaveText([
      '天后',
      '周后',
      '个月后',
    ])
    await expect(countWheel).toHaveAttribute('aria-valuemin', '1')
    await expect(countWheel).toHaveAttribute('aria-valuemax', '30')
    await expect(countWheel).toHaveAttribute('aria-valuenow', '3')
    await expect(unitWheel).toHaveAttribute('aria-valuenow', '1')
    await expect(unitWheel).toHaveAttribute('aria-valuetext', '天后')
    await expect(dialog.getByText('就是 12月25日 周五')).toBeVisible()
    await expect(
      editRow.getByRole('button', { name: '存 3 天后', exact: true }),
    ).toBeEnabled()

    // 1 天后 = 明天，已经有一个。
    await setWheelValue(countWheel, 1)
    await expect(editRow.getByRole('button', { name: '已经有了', exact: true })).toBeDisabled()
    await expect(dialog.getByText('就是 12月23日 周三')).toBeVisible()
    await setWheelValue(countWheel, 1)
    await setWheelValue(unitWheel, 2)
    await expect(dialog.getByText('就是 12月29日 周二')).toBeVisible()
    await setWheelValue(countWheel, 3)
    await setWheelValue(unitWheel, 1)

    await editRow
      .getByRole('button', { name: '存 3 天后', exact: true })
      .click()
    await expect(editRow).toHaveCount(0)
    await expect(quick.locator('.hd-chip')).toHaveText([
      '今天',
      '明天',
      '3 天后',
    ])
    await expect(quick.locator('.hd-chip--new')).toHaveText('3 天后')
    await expect(
      quick.getByRole('button', { name: '3 天后', exact: true }),
    ).toHaveAttribute('data-state', 'on')
    await expect(
      nowPage(dialog).locator('button.hd-day[data-date="2026-12-25"]'),
    ).toHaveAttribute('aria-pressed', 'true')

    await openCustomDates(dialog)
    await expect(editRow.getByRole('button', { name: '已经有了', exact: true })).toBeDisabled()
    await quick.getByRole('button', { name: '删除 3 天后', exact: true }).click()
    await expect(editRow).toBeVisible()
    await expect(
      quick.getByRole('button', { name: '删除 3 天后', exact: true }),
    ).toHaveCount(0)
    await expect(
      editRow.getByRole('button', { name: '存 3 天后', exact: true }),
    ).toBeEnabled()
    await expect(quick.getByRole('button', { name: /^删除 / })).toHaveCount(0)

    // 滚轮还在滑时点“完成”：取画面中间那一格（第 6 天）。
    await dialog.evaluate((element) => {
      const wheel = element.querySelector<HTMLElement>(
        '[role="spinbutton"][aria-label="数量"]',
      )
      if (!wheel) return
      wheel.scrollTop = 5 * 44 + 10
      wheel.dispatchEvent(new Event('scroll', { bubbles: true }))
      const done = [...element.querySelectorAll('.hd-quick__edit button')].find(
        (button) =>
          button.querySelector('.hd-btn__label')?.textContent?.trim() === '完成',
      )
      ;(done as HTMLElement | undefined)?.click()
    })
    await expect(editRow).toHaveCount(0)
    await expect(
      nowPage(dialog).locator('button.hd-day[data-date="2026-12-28"]'),
    ).toHaveAttribute('aria-pressed', 'true')

    // 滚轮还在滑时点“存”：取画面中间那一格（第 9 天）。
    await openCustomDates(dialog)
    if (browserName === 'chromium') {
      const wheel = dialog.getByRole('spinbutton', { name: '数量' })
      const box = await wheel.boundingBox()
      if (!box) throw new Error('missing date count wheel')
      const x = box.x + box.width / 2
      const startY = box.y + box.height * 0.75
      const endY = box.y + box.height * 0.2
      const client = await page.context().newCDPSession(page)
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [
          { x, y: startY, id: 3, radiusX: 2, radiusY: 2, force: 1 },
        ],
      })
      for (let step = 1; step <= 8; step += 1) {
        await client.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [
            {
              x,
              y: startY + ((endY - startY) * step) / 8,
              id: 3,
              radiusX: 2,
              radiusY: 2,
              force: 1,
            },
          ],
        })
        await page.waitForTimeout(10)
      }
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      })
      await client.detach()
      const value = await dialog.evaluate((element) => {
        const wheelElement = element.querySelector<HTMLElement>(
          '[role="spinbutton"][aria-label="数量"]',
        )
        if (!wheelElement) return -1
        const center = Math.round(wheelElement.scrollTop / 44) + 1
        const save = [
          ...element.querySelectorAll('.hd-quick__edit button'),
        ].find((button) =>
          button
            .querySelector('.hd-btn__label')
            ?.textContent?.trim()
            .startsWith('存 '),
        )
        ;(save as HTMLElement | undefined)?.click()
        return center
      })
      expect(value).toBeGreaterThan(1)
      await expect(editRow).toHaveCount(0)
      await expect(
        quick.getByRole('button', { name: `${value} 天后`, exact: true }),
      ).toBeVisible()
    } else {
      await dialog.evaluate((element) => {
        const wheel = element.querySelector<HTMLElement>(
          '[role="spinbutton"][aria-label="数量"]',
        )
        if (!wheel) return
        wheel.scrollTop = 8 * 44 + 11
        wheel.dispatchEvent(new Event('scroll', { bubbles: true }))
        const save = [
          ...element.querySelectorAll('.hd-quick__edit button'),
        ].find((button) =>
          button
            .querySelector('.hd-btn__label')
            ?.textContent?.trim()
            .startsWith('存 '),
        )
        ;(save as HTMLElement | undefined)?.click()
      })
      await expect(editRow).toHaveCount(0)
      await expect(
        quick.getByRole('button', { name: '9 天后', exact: true }),
      ).toBeVisible()
    }
    const chosenLabel =
      (await quick.locator('.hd-chip--new').textContent())?.trim() ?? ''
    expect(chosenLabel).toMatch(/^\d+ 天后$/)
    const chosenDays = Number(chosenLabel.split(' ')[0])
    const expectedDate = new Date(Date.UTC(2026, 11, 22 + chosenDays))
    const expectedIso = expectedDate.toISOString().slice(0, 10)
    await expect(
      nowPage(dialog).locator(`button.hd-day[data-date="${expectedIso}"]`),
    ).toHaveAttribute('aria-pressed', 'true')

    await closeDialog(dialog, '确定')
    const confirmedLabel = await trigger.getAttribute('aria-label')
    expect(confirmedLabel).toMatch(/^日期输入框：/)

    const other = await openDatePicker(page, '出错的日期输入框')
    await expect(
      other.dialog
        .locator('.hd-quick')
        .getByRole('button', { name: chosenLabel, exact: true }),
    ).toBeVisible()
    await closeDialog(other.dialog, '取消')
    expect(errors).toEqual([])
  })

  test('月与天不互相去重，天与周始终相等算已经有了', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-11-25T09:00:00-08:00') })
    await gotoDesign(page)
    const { dialog } = await openDatePicker(page)
    const quick = dialog.locator('.hd-quick')
    const countWheel = dialog.getByRole('spinbutton', { name: '数量' })
    const unitWheel = dialog.getByRole('spinbutton', { name: '单位' })

    await openCustomDates(dialog)
    await setWheelValue(countWheel, 30)
    await setWheelValue(unitWheel, 1)
    await expect(dialog.getByText('就是 12月25日 周五')).toBeVisible()
    await dialog
      .locator('.hd-quick__edit')
      .getByRole('button', { name: '存 30 天后', exact: true })
      .click()
    await expect(dialog.locator('.hd-quick__edit')).toHaveCount(0)

    await openCustomDates(dialog)
    await expect(
      dialog
        .locator('.hd-quick__edit')
        .getByRole('button', { name: '已经有了', exact: true }),
    ).toBeDisabled()
    await setWheelValue(countWheel, 1)
    await setWheelValue(unitWheel, 3)
    await expect(dialog.getByText('就是 12月25日 周五')).toBeVisible()
    await expect(
      dialog
        .locator('.hd-quick__edit')
        .getByRole('button', { name: '存 1 个月后', exact: true }),
    ).toBeEnabled()
    await dialog
      .locator('.hd-quick__edit')
      .getByRole('button', { name: '存 1 个月后', exact: true })
      .click()
    await expect(dialog.locator('.hd-quick__edit')).toHaveCount(0)
    await expect(quick.locator('.hd-chip')).toHaveText([
      '今天',
      '明天',
      '30 天后',
      '1 个月后',
    ])

    await openCustomDates(dialog)
    await setWheelValue(countWheel, 7)
    await setWheelValue(unitWheel, 1)
    await dialog
      .locator('.hd-quick__edit')
      .getByRole('button', { name: '存 7 天后', exact: true })
      .click()
    await expect(dialog.locator('.hd-quick__edit')).toHaveCount(0)
    await openCustomDates(dialog)
    await setWheelValue(countWheel, 1)
    await setWheelValue(unitWheel, 2)
    await expect(
      dialog
        .locator('.hd-quick__edit')
        .getByRole('button', { name: '已经有了', exact: true }),
    ).toBeDisabled()
    await expect(dialog.getByText('就是 12月2日 周三')).toBeVisible()
  })

  test('最多存 8 个自定义日期，满了提示先删一个', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    await gotoDesign(page)
    const { dialog } = await openDatePicker(page)
    const quick = dialog.locator('.hd-quick')
    const countWheel = dialog.getByRole('spinbutton', { name: '数量' })
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) {
      await openCustomDates(dialog)
      await setWheelValue(countWheel, n)
      await dialog
        .locator('.hd-quick__edit')
        .getByRole('button', { name: `存 ${n} 天后`, exact: true })
        .click()
      await expect(dialog.locator('.hd-quick__edit')).toHaveCount(0)
    }
    await expect(quick.locator('.hd-chip')).toHaveCount(10)
    const editRow = await openCustomDates(dialog)
    await expect(editRow).toContainText('最多存 8 个，先点 × 删掉一个。')
    await expect(
      editRow.getByRole('button', { name: '已经有了', exact: true }),
    ).toBeDisabled()
    await setWheelValue(countWheel, 20)
    await expect(
      editRow.getByRole('button', { name: '存 20 天后', exact: true }),
    ).toBeDisabled()
    await setWheelValue(countWheel, 9)
    await quick.getByRole('button', { name: '删除 9 天后', exact: true }).click()
    await expect(editRow).toContainText(
      '从今天往后数，拨好了点「存」。点 × 可以删掉。',
    )
    await expect(
      editRow.getByRole('button', { name: '存 9 天后', exact: true }),
    ).toBeEnabled()
    await editRow
      .getByRole('button', { name: '存 9 天后', exact: true })
      .click()
    await expect(quick.locator('.hd-chip')).toHaveCount(10)
  })
})

test.describe('动效、外观与适配', () => {
  test('减少动态效果：横线和换月直接出现 / 切换，没有动画', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    await gotoDesign(page)
    const section = examples(page)
    const row = checkinRow(page, '喝八杯水')
    await section.getByRole('checkbox', { name: '喝八杯水' }).click()
    await expect(row).toHaveAttribute('data-done', '')
    await expect(row.locator('.hd-strike > svg')).toHaveCount(1)
    const lineState = await row
      .locator('.hd-strike > svg')
      .evaluate((svg) => {
        const style = getComputedStyle(svg)
        return {
          opacity: style.opacity,
          clipPath: style.clipPath,
          running: svg
            .getAnimations()
            .filter((animation) => animation.playState === 'running').length,
        }
      })
    expect(Number(lineState.opacity)).toBe(1)
    expect(lineState.clipPath).not.toContain('100%')
    expect(lineState.running).toBe(0)
    await section.getByRole('checkbox', { name: '喝八杯水' }).click()
    await expect(row).not.toHaveAttribute('data-done')
    await expect(row.locator('.hd-eraser, .hd-crumb')).toHaveCount(0)
    expect(
      await row.evaluate(
        (element) =>
          element
            .getAnimations({ subtree: true })
            .filter((animation) => animation.playState === 'running').length,
      ),
    ).toBe(0)

    const { dialog } = await openDatePicker(page)
    await expect(nowTitle(dialog)).toHaveText('2026年12月')
    await dialog.getByRole('button', { name: '下个月' }).click()
    await expect(nowTitle(dialog)).toHaveText('2027年1月')
    await expect(dialog.locator('.hd-pages')).not.toHaveAttribute(
      'data-moving',
      '',
    )
    expect(
      await dialog.evaluate(
        (element) =>
          element
            .getAnimations({ subtree: true })
            .filter((animation) => animation.playState === 'running').length,
      ),
    ).toBe(0)
    const day = nowPage(dialog).locator(
      'button.hd-day[data-date="2027-01-01"]',
    )
    await day.click()
    await expect(day).toHaveAttribute('aria-pressed', 'true')
    expect(
      await day.evaluate(
        (element) =>
          element
            .getAnimations({ subtree: true })
            .filter((animation) => animation.playState === 'running').length,
      ),
    ).toBe(0)
    await closeDialog(dialog, '取消')
  })

  test('四种马克笔外观在浅色和夜间都正常', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    await gotoDesign(page)
    const theme = page.locator('#root [data-section="theme"]')
    const baseGroup = theme.getByRole('radiogroup', { name: '底色' })
    const markerGroup = theme.getByRole('radiogroup', { name: '马克笔' })
    const markers = [
      ['黄', 'yellow'],
      ['粉', 'pink'],
      ['蓝', 'blue'],
      ['绿', 'green'],
    ] as const
    for (const [baseName, baseKey] of [
      ['浅色纸', 'light'],
      ['夜间手账', 'dark'],
    ] as const) {
      await baseGroup.getByRole('radio', { name: baseName }).click()
      for (const [markerName, markerKey] of markers) {
        await markerGroup
          .getByRole('radio', { name: markerName, exact: true })
          .click()
        await expect(page.locator('html')).toHaveAttribute(
          'data-paper',
          baseKey,
        )
        await expect(page.locator('html')).toHaveAttribute(
          'data-marker',
          markerKey,
        )
        const { dialog } = await openDatePicker(page)
        await expect(dialog).toHaveAttribute('data-paper', baseKey)
        await expect(dialog).toHaveAttribute('data-marker', markerKey)
        const colors = await dialog.evaluate((element) => {
          const selected = element.querySelector<HTMLElement>(
            '.hd-page[data-at] button.hd-day[aria-pressed="true"]',
          )
          return {
            paper: getComputedStyle(element).backgroundColor,
            selected: selected
              ? getComputedStyle(selected, '::before').backgroundColor
              : '',
          }
        })
        expect(colors.paper).toBe(
          baseKey === 'light' ? 'rgb(244, 240, 230)' : 'rgb(34, 33, 30)',
        )
        expect(colors.selected).toBe(
          baseKey === 'light' ? 'rgb(31, 29, 26)' : 'rgb(237, 232, 220)',
        )
        await closeDialog(dialog, '取消')
      }
    }
  })

  test('360 宽加 125% 字号无横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    await gotoDesign(page)
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    const { dialog } = await openDatePicker(page)
    const pageMetrics = await dialog.evaluate((element) => {
      const body = element.querySelector<HTMLElement>('.hd-sheet__body')
      const days = [
        ...element.querySelectorAll<HTMLElement>(
          '.hd-page[data-at="now"] button.hd-day',
        ),
      ]
      return {
        documentOverflow:
          document.documentElement.scrollWidth > window.innerWidth + 1,
        sheetOverflow: element.scrollWidth > element.clientWidth + 1,
        bodyOverflow: body ? body.scrollWidth > body.clientWidth + 1 : true,
        daySizes: days.map((day) => {
          const rect = day.getBoundingClientRect()
          return { width: rect.width, height: rect.height }
        }),
      }
    })
    expect(pageMetrics.documentOverflow).toBe(false)
    expect(pageMetrics.sheetOverflow).toBe(false)
    expect(pageMetrics.bodyOverflow).toBe(false)
    expect(pageMetrics.daySizes.length).toBeGreaterThanOrEqual(28)
    for (const size of pageMetrics.daySizes) {
      expect(size.width).toBeGreaterThanOrEqual(44)
      expect(size.height).toBeGreaterThanOrEqual(44)
    }
    await openCustomDates(dialog)
    await dialog.getByRole('spinbutton', { name: '数量' }).scrollIntoViewIfNeeded()
    const customMetrics = await dialog.evaluate((element) => {
      const body = element.querySelector<HTMLElement>('.hd-sheet__body')
      const wheels = [
        ...element.querySelectorAll<HTMLElement>('.hd-wheel'),
      ]
      const cells = wheels.flatMap((wheel) => [
        ...wheel.querySelectorAll<HTMLElement>(':scope > div'),
      ])
      return {
        documentOverflow:
          document.documentElement.scrollWidth > window.innerWidth + 1,
        sheetOverflow: element.scrollWidth > element.clientWidth + 1,
        bodyOverflow: body ? body.scrollWidth > body.clientWidth + 1 : true,
        cellHeights: cells.map(
          (cell) => cell.getBoundingClientRect().height,
        ),
      }
    })
    expect(customMetrics.documentOverflow).toBe(false)
    expect(customMetrics.sheetOverflow).toBe(false)
    expect(customMetrics.bodyOverflow).toBe(false)
    for (const height of customMetrics.cellHeights) {
      expect(height).toBeCloseTo(ITEM_HEIGHT, 1)
    }
    await closeDialog(dialog, '取消')
  })
})

test.describe('选日期补充修复', () => {
  const TODAY = '2026-12-22'
  const FIXED_TIME = new Date('2026-12-22T09:00:00-08:00')

  function isoFromToday(days: number): string {
    const date = new Date(Date.UTC(2026, 11, 22 + days))
    return date.toISOString().slice(0, 10)
  }

  function dateLabel(iso: string): string {
    const [year, month, day] = iso.split('-').map(Number)
    const date = new Date(Date.UTC(year, month - 1, day))
    const weekdays = ['一', '二', '三', '四', '五', '六', '日']
    const mondayIndex = (date.getUTCDay() + 6) % 7
    const prefix = year === 2026 ? '' : `${year}年`
    return `${prefix}${month}月${day}日 周${weekdays[mondayIndex]}`
  }

  async function expectPagerClean(dialog: Locator): Promise<void> {
    const state = await dialog.evaluate((element) => {
      const pagesRoot = element.querySelector<HTMLElement>('.hd-pages')
      if (!pagesRoot) return null
      const pages = [
        ...pagesRoot.querySelectorAll<HTMLElement>(':scope > .hd-page'),
      ]
      return {
        moving: pagesRoot.hasAttribute('data-moving'),
        rootStyle: pagesRoot.getAttribute('style'),
        pageStyles: pages.map((page) => page.getAttribute('style') ?? ''),
      }
    })
    expect(state).not.toBeNull()
    expect(state?.moving).toBe(false)
    expect(state?.rootStyle ?? '').toBe('')
    expect(state?.pageStyles).toEqual(['', '', ''])
  }

  async function flickCountWheelWithTouch(
    page: Page,
    wheel: Locator,
  ): Promise<void> {
    const box = await wheel.boundingBox()
    if (!box) throw new Error('missing count wheel')
    const x = box.x + box.width / 2
    const startY = box.y + box.height * 0.85
    const endY = box.y + box.height * 0.1
    const client = await page.context().newCDPSession(page)
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x, y: startY, id: 7, radiusX: 2, radiusY: 2, force: 1 },
      ],
    })
    for (let step = 1; step <= 8; step += 1) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            x,
            y: startY + ((endY - startY) * step) / 8,
            id: 7,
            radiusX: 2,
            radiusY: 2,
            force: 1,
          },
        ],
      })
      await page.waitForTimeout(10)
    }
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
    await client.detach()
  }

  async function confirmAtWheelCenter(
    dialog: Locator,
    moveFirst: boolean,
  ): Promise<number> {
    return dialog.evaluate((element, shouldMove) => {
      const wheelElement = element.querySelector<HTMLElement>(
        '[role="spinbutton"][aria-label="数量"]',
      )
      if (!wheelElement) return -1
      if (shouldMove) {
        wheelElement.scrollTop = 19 * 44 + 17
        wheelElement.dispatchEvent(new Event('scroll', { bubbles: true }))
      }
      const centerValue = Math.round(wheelElement.scrollTop / 44) + 1
      const confirm = [...element.querySelectorAll('button')].find(
        (button) =>
          button.querySelector('.hd-btn__label')?.textContent?.trim() ===
          '确定',
      )
      ;(confirm as HTMLElement | undefined)?.click()
      return centerValue
    }, moveFirst)
  }

  async function quickClickAfterWheelMove(
    dialog: Locator,
    name: string,
    moveFirst: boolean,
  ): Promise<void> {
    await dialog.evaluate(
      (element, options) => {
        const wheelElement = element.querySelector<HTMLElement>(
          '[role="spinbutton"][aria-label="数量"]',
        )
        if (options.moveFirst && wheelElement) {
          wheelElement.scrollTop = 19 * 44 + 17
          wheelElement.dispatchEvent(new Event('scroll', { bubbles: true }))
        }
        const quickButton = [
          ...element.querySelectorAll<HTMLButtonElement>('.hd-quick button'),
        ].find(
          (button) => button.textContent?.trim() === options.name,
        )
        quickButton?.click()
      },
      { name, moveFirst },
    )
  }

  function mulberry32(seed: number): () => number {
    let value = seed >>> 0
    return () => {
      value = (value + 0x6d2b79f5) >>> 0
      let next = Math.imul(value ^ (value >>> 15), 1 | value)
      next = (next + Math.imul(next ^ (next >>> 7), 61 | next)) ^ next
      return ((next ^ (next >>> 14)) >>> 0) / 4294967296
    }
  }

  test('1 自定义编辑滚轮还在滑时点确定，存画面中间那一格（触摸惯性 5 次）', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(90_000)
    await page.clock.install({ time: FIXED_TIME })
    await gotoDesign(page)
    for (let round = 0; round < 5; round += 1) {
      const { trigger, dialog } = await openDatePicker(page)
      await openCustomDates(dialog)
      const wheel = dialog.getByRole('spinbutton', { name: '数量' })
      if (browserName === 'chromium') {
        await flickCountWheelWithTouch(page, wheel)
      }
      const center = await confirmAtWheelCenter(
        dialog,
        browserName !== 'chromium',
      )
      expect(center).toBeGreaterThan(3)
      await expect(dialog).toHaveCount(0)
      await expect(trigger).toHaveAccessibleName(
        `日期输入框：${dateLabel(isoFromToday(center))}`,
      )
    }
  })

  test('2 编辑中点今天明天退出编辑并翻到目标月，残余滚动不改值（触摸惯性 5 次）', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(90_000)
    await page.clock.install({ time: FIXED_TIME })
    await gotoDesign(page)
    for (let round = 0; round < 5; round += 1) {
      const { trigger, dialog } = await openDatePicker(page)
      await dialog.getByRole('button', { name: '下个月' }).click()
      await waitPagerSettled(dialog)
      const editRow = await openCustomDates(dialog)
      const wheel = dialog.getByRole('spinbutton', { name: '数量' })
      if (browserName === 'chromium') {
        await flickCountWheelWithTouch(page, wheel)
      }
      const targetName = round % 2 === 0 ? '今天' : '明天'
      await quickClickAfterWheelMove(
        dialog,
        targetName,
        browserName !== 'chromium',
      )
      await expect(editRow).toHaveCount(0)
      await expect(nowTitle(dialog)).toHaveText('2026年12月')
      const targetDate = targetName === '今天' ? TODAY : '2026-12-23'
      await expect(
        nowPage(dialog).locator(
          `button.hd-day[data-date="${targetDate}"]`,
        ),
      ).toHaveAttribute('aria-pressed', 'true')
      await page.waitForTimeout(350)
      await expect(
        nowPage(dialog).locator(
          `button.hd-day[data-date="${targetDate}"]`,
        ),
      ).toHaveAttribute('aria-pressed', 'true')
      await expect(nowTitle(dialog)).toHaveText('2026年12月')
      await closeDialog(dialog, '取消')
      await expect(trigger).toHaveAccessibleName(
        `日期输入框：${dateLabel(TODAY)}`,
      )
    }

    // 非编辑状态下点自己存的日期：选中并翻到那个月。
    {
      const { dialog } = await openDatePicker(page)
      const editRow = await openCustomDates(dialog)
      const countWheel = dialog.getByRole('spinbutton', { name: '数量' })
      const unitWheel = dialog.getByRole('spinbutton', { name: '单位' })
      await setWheelValue(countWheel, 2)
      await setWheelValue(unitWheel, 3)
      await editRow
        .getByRole('button', { name: '存 2 个月后', exact: true })
        .click()
      await expect(editRow).toHaveCount(0)
      await dialog.getByRole('button', { name: '下个月' }).click()
      await waitPagerSettled(dialog)
      await dialog
        .locator('.hd-quick')
        .getByRole('button', { name: '2 个月后', exact: true })
        .click()
      await expect(nowTitle(dialog)).toHaveText('2027年2月')
      await expect(
        nowPage(dialog).locator(
          'button.hd-day[data-date="2027-02-22"]',
        ),
      ).toHaveAttribute('aria-pressed', 'true')
      await closeDialog(dialog, '取消')
    }
  })

  test('3 翻页途中点日期一律不选中；连点箭头和连续左右滑仍正常', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(90_000)
    await page.clock.install({ time: FIXED_TIME })
    await gotoDesign(page)
    const { dialog } = await openDatePicker(page)
    const nextButton = dialog.getByRole('button', { name: '下个月' })
    for (let round = 0; round < 5; round += 1) {
      await dialog
        .locator('.hd-quick')
        .getByRole('button', { name: '今天', exact: true })
        .click()
      await waitPagerSettled(dialog)
      await expect(nowTitle(dialog)).toHaveText('2026年12月')
      await nextButton.click()
      await expect(dialog.locator('.hd-pages')).toHaveAttribute(
        'data-moving',
        'turn',
      )
      await nowPage(dialog)
        .locator('button.hd-day')
        .nth(10 + round)
        .evaluate((element) => {
          ;(element as HTMLElement).click()
        })
      await expect(
        dialog.locator('.hd-page[data-at] button.hd-day[aria-pressed="true"]'),
      ).toHaveCount(1)
      await expect(
        dialog.locator(
          `.hd-page[data-at] button.hd-day[data-date="${TODAY}"][aria-pressed="true"]`,
        ),
      ).toHaveCount(1)
      await waitPagerSettled(dialog)
      await expect(nowTitle(dialog)).toHaveText('2027年1月')
    }
    await expectPagerClean(dialog)
    // 动画结束后可以正常选日期。
    const visibleDay = nowPage(dialog).locator('button.hd-day[data-date]').first()
    const visibleDate = await visibleDay.getAttribute('data-date')
    await visibleDay.click()
    await expect(
      nowPage(dialog).locator(
        `button.hd-day[data-date="${visibleDate}"]`,
      ),
    ).toHaveAttribute('aria-pressed', 'true')

    // 连续左右滑 5 次，滑完仍能正常换月，不会误选日期。
    const swipeTarget = nowPage(dialog).locator('.hd-month')
    const swipeLeft = async (): Promise<void> => {
      if (browserName === 'chromium') {
        await swipeWithTouch(page, swipeTarget, 0.78, 0.2)
      } else {
        await swipeWithMouse(page, swipeTarget, 0.78, 0.2)
      }
    }
    const swipeRight = async (): Promise<void> => {
      if (browserName === 'chromium') {
        await swipeWithTouch(page, swipeTarget, 0.22, 0.8)
      } else {
        await swipeWithMouse(page, swipeTarget, 0.22, 0.8)
      }
    }
    for (let round = 0; round < 5; round += 1) {
      const beforeTitle = await nowTitle(dialog).textContent()
      if (round % 2 === 0) {
        await swipeLeft()
      } else {
        await swipeRight()
      }
      await waitPagerSettled(dialog)
      await expectPagerClean(dialog)
      await expect(nowTitle(dialog)).not.toHaveText(beforeTitle ?? '')
    }
    // 连点箭头 5 次。
    await nextButton.evaluate((element) => {
      for (let index = 0; index < 5; index += 1) {
        ;(element as HTMLElement).click()
      }
    })
    await waitPagerSettled(dialog)
    await expectPagerClean(dialog)
    await expect(nowTitle(dialog)).toBeVisible()
  })

  test('4 翻页途中点快捷按钮或进入编辑，最后停在最后操作的目标月并清掉残留', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.clock.install({ time: FIXED_TIME })
    await gotoDesign(page)

    // 途中点快捷「今天」：先翻完当前动画，再带动画翻回今天所在月，停在正确月份并清干净样式。
    for (let round = 0; round < 5; round += 1) {
      const { dialog } = await openDatePicker(page)
      await dialog.getByRole('button', { name: '下个月' }).click()
      await expect(dialog.locator('.hd-pages')).toHaveAttribute(
        'data-moving',
      )
      const movingAfterQuick = await dialog
        .locator('.hd-quick')
        .getByRole('button', { name: '今天', exact: true })
        .evaluate((element) => {
          ;(element as HTMLElement).click()
          return (
            element
              .closest('[role="dialog"]')
              ?.querySelector('.hd-pages')
              ?.getAttribute('data-moving') ?? null
          )
        })
      expect(movingAfterQuick).toBe('turn')
      await expect(nowTitle(dialog)).toHaveText('2026年12月')
      await expectPagerClean(dialog)
      await expect(
        nowPage(dialog).locator(
          `button.hd-day[data-date="${TODAY}"]`,
        ),
      ).toHaveAttribute('aria-pressed', 'true')
      await page.waitForTimeout(520)
      await expect(nowTitle(dialog)).toHaveText('2026年12月')
      await expectPagerClean(dialog)
      await closeDialog(dialog, '取消')
    }

    // 先存一个 1 个月后、2 个月后，验证途中点快捷的目标月和跳远月残留。
    {
      const { dialog } = await openDatePicker(page)
      for (const months of [1, 2]) {
        await openCustomDates(dialog)
        await setWheelValue(
          dialog.getByRole('spinbutton', { name: '数量' }),
          months,
        )
        await setWheelValue(
          dialog.getByRole('spinbutton', { name: '单位' }),
          3,
        )
        await dialog
          .locator('.hd-quick__edit')
          .getByRole('button', {
            name: `存 ${months} 个月后`,
            exact: true,
          })
          .click()
        await expect(dialog.locator('.hd-quick__edit')).toHaveCount(0)
      }
      await closeDialog(dialog, '取消')

      // 翻页途中点 1 个月后：直接停到 1 月，不再继续翻到 2 月。
      const reopened = await openDatePicker(page)
      const activeDialog = reopened.dialog
      await activeDialog
        .locator('.hd-quick')
        .getByRole('button', { name: '今天', exact: true })
        .click()
      await waitPagerSettled(activeDialog)
      await activeDialog.getByRole('button', { name: '下个月' }).click()
      await expect(activeDialog.locator('.hd-pages')).toHaveAttribute(
        'data-moving',
      )
      await activeDialog
        .locator('.hd-quick')
        .getByRole('button', { name: '1 个月后', exact: true })
        .evaluate((element) => {
          ;(element as HTMLElement).click()
        })
      await expect(nowTitle(activeDialog)).toHaveText('2027年1月')
      await expectPagerClean(activeDialog)
      await expect(
        nowPage(activeDialog).locator(
          'button.hd-day[data-date="2027-01-22"]',
        ),
      ).toHaveAttribute('aria-pressed', 'true')

      // 跳远月动画途中进入自定义编辑：清掉目标残留，之后下个月只到 2 月。
      await activeDialog
        .locator('.hd-quick')
        .getByRole('button', { name: '今天', exact: true })
        .click()
      await waitPagerSettled(activeDialog)
      await activeDialog
        .locator('.hd-quick')
        .getByRole('button', { name: '2 个月后', exact: true })
        .evaluate((element) => {
          ;(element as HTMLElement).click()
        })
      await expect(activeDialog.locator('.hd-pages')).toHaveAttribute(
        'data-moving',
      )
      await activeDialog
        .locator('.hd-quick')
        .getByRole('button', { name: '＋ 自定义', exact: true })
        .evaluate((element) => {
          ;(element as HTMLElement).click()
        })
      const editRow = activeDialog.locator('.hd-quick__edit')
      await expect(editRow).toBeVisible()
      await editRow
        .getByRole('button', { name: '完成', exact: true })
        .click()
      await expect(editRow).toHaveCount(0)
      await expect(nowTitle(activeDialog)).toHaveText('2026年12月')
      await expect(
        nowPage(activeDialog).locator(
          'button.hd-day[data-date="2026-12-25"]',
        ),
      ).toHaveAttribute('aria-pressed', 'true')
      await activeDialog.getByRole('button', { name: '下个月' }).click()
      await waitPagerSettled(activeDialog)
      await expect(nowTitle(activeDialog)).toHaveText('2027年1月')
      await expectPagerClean(activeDialog)
      await closeDialog(activeDialog, '取消')
    }
  })

  test('7 翻到一半时连续点今天和远月自定义日期各 5 次，停在正确月份并选中正确日期', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.clock.install({ time: FIXED_TIME })
    await gotoDesign(page)
    const { dialog } = await openDatePicker(page)
    const editRow = await openCustomDates(dialog)
    await setWheelValue(
      dialog.getByRole('spinbutton', { name: '数量' }),
      2,
    )
    await setWheelValue(
      dialog.getByRole('spinbutton', { name: '单位' }),
      3,
    )
    await editRow
      .getByRole('button', { name: '存 2 个月后', exact: true })
      .click()
    await expect(editRow).toHaveCount(0)

    const pages = dialog.locator('.hd-pages')
    const quick = dialog.locator('.hd-quick')
    const todayButton = quick.getByRole('button', {
      name: '今天',
      exact: true,
    })
    const farButton = quick.getByRole('button', {
      name: '2 个月后',
      exact: true,
    })
    const clickMidFlip = async (button: Locator): Promise<string | null> =>
      button.evaluate((element) => {
        ;(element as HTMLElement).click()
        return (
          element
            .closest('[role="dialog"]')
            ?.querySelector('.hd-pages')
            ?.getAttribute('data-moving') ?? null
        )
      })

    for (let round = 0; round < 5; round += 1) {
      await dialog.getByRole('button', { name: '下个月' }).click()
      await expect(pages).toHaveAttribute('data-moving')
      expect(await clickMidFlip(todayButton)).toBe('turn')
      await expect(nowTitle(dialog)).toHaveText('2026年12月')
      await waitPagerSettled(dialog)
      await expectPagerClean(dialog)
      await expect(
        nowPage(dialog).locator(
          `button.hd-day[data-date="${TODAY}"]`,
        ),
      ).toHaveAttribute('aria-pressed', 'true')

      await dialog.getByRole('button', { name: '下个月' }).click()
      await expect(pages).toHaveAttribute('data-moving')
      expect(await clickMidFlip(farButton)).toBe('turn')
      await expect(nowTitle(dialog)).toHaveText('2027年2月')
      await waitPagerSettled(dialog)
      await expectPagerClean(dialog)
      await expect(
        nowPage(dialog).locator(
          'button.hd-day[data-date="2027-02-22"]',
        ),
      ).toHaveAttribute('aria-pressed', 'true')
    }
    await closeDialog(dialog, '取消')
  })

  test('5 键盘方向键在动画途中跨月不卡半翻，焦点落在日期上', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    await page.clock.install({ time: FIXED_TIME })
    await gotoDesign(page)
    const { dialog } = await openDatePicker(page)

    // 点箭头、聚焦日期、按方向键放在同一个任务里：
    // 动画结束时会把原来那页的日期卸载，分开做时偶尔会在聚焦和按键之间动画结束，
    // 焦点掉回 body、方向键没人接，标题已经换月但日期没拿到焦点。
    const turnThenArrow = async (
      arrow: '下个月' | '上个月',
      fromDate: string,
      key: 'ArrowRight' | 'ArrowLeft',
    ): Promise<void> => {
      const state = await dialog.evaluate(
        (element, options) => {
          const pages = element.querySelector<HTMLElement>('.hd-pages')
          const arrowButton = [
            ...element.querySelectorAll<HTMLButtonElement>('button'),
          ].find(
            (button) => button.getAttribute('aria-label') === options.arrow,
          )
          const day = pages?.querySelector<HTMLButtonElement>(
            `.hd-page[data-at="now"] button.hd-day[data-date="${options.fromDate}"]`,
          )
          if (!arrowButton || !day) {
            return { clicked: false, moving: false, focused: false }
          }
          arrowButton.click()
          const moving = pages?.hasAttribute('data-moving') ?? false
          day.focus()
          const focused = document.activeElement === day
          day.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: options.key,
              bubbles: true,
              cancelable: true,
            }),
          )
          return { clicked: true, moving, focused }
        },
        { arrow, fromDate, key },
      )
      expect(state).toEqual({ clicked: true, moving: true, focused: true })
    }

    // 向后翻页途中 ArrowRight 跨到 1 月。
    await turnThenArrow('下个月', '2026-12-31', 'ArrowRight')
    await expect(nowTitle(dialog)).toHaveText('2027年1月')
    await expect(
      nowPage(dialog).locator('button.hd-day[data-date="2027-01-01"]'),
    ).toBeFocused()
    await expectPagerClean(dialog)

    // 向前翻页途中 ArrowLeft 跨回 12 月。
    await turnThenArrow('上个月', '2027-01-01', 'ArrowLeft')
    await expect(nowTitle(dialog)).toHaveText('2026年12月')
    await expect(
      nowPage(dialog).locator('button.hd-day[data-date="2026-12-31"]'),
    ).toBeFocused()
    await expectPagerClean(dialog)
    await closeDialog(dialog, '取消')
  })

  test('6 进入、退出编辑和删除后焦点落在合理按钮（日期与时间）', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    await page.clock.install({ time: FIXED_TIME })
    await gotoDesign(page)

    // 日期
    const { dialog } = await openDatePicker(page)
    const quick = dialog.locator('.hd-quick')
    const editRow = dialog.locator('.hd-quick__edit')
    await quick
      .getByRole('button', { name: '＋ 自定义', exact: true })
      .click()
    await expect(
      editRow.getByRole('button', { name: '存 3 天后', exact: true }),
    ).toBeFocused()
    await editRow.getByRole('button', { name: '完成', exact: true }).click()
    await expect(
      quick.getByRole('button', { name: '＋ 自定义', exact: true }),
    ).toBeFocused()

    const countWheel = dialog.getByRole('spinbutton', { name: '数量' })
    await quick
      .getByRole('button', { name: '＋ 自定义', exact: true })
      .click()
    await expect(
      editRow.getByRole('button', { name: '存 3 天后', exact: true }),
    ).toBeFocused()
    await setWheelValue(countWheel, 4)
    await editRow
      .getByRole('button', { name: '存 4 天后', exact: true })
      .click()
    await expect(editRow).toHaveCount(0)
    await expect(
      quick.getByRole('button', { name: '＋ 自定义', exact: true }),
    ).toBeFocused()
    await quick
      .getByRole('button', { name: '＋ 自定义', exact: true })
      .click()
    await expect(
      editRow.getByRole('button', { name: '已经有了', exact: true }),
    ).toBeDisabled()
    await expect(
      editRow.getByRole('button', { name: '完成', exact: true }),
    ).toBeFocused()
    await setWheelValue(countWheel, 5)
    await editRow
      .getByRole('button', { name: '存 5 天后', exact: true })
      .click()
    await expect(editRow).toHaveCount(0)
    await expect(
      quick.getByRole('button', { name: '＋ 自定义', exact: true }),
    ).toBeFocused()
    await quick
      .getByRole('button', { name: '＋ 自定义', exact: true })
      .click()
    await quick
      .getByRole('button', { name: '删除 4 天后', exact: true })
      .click()
    await expect(
      quick.getByRole('button', { name: '删除 5 天后', exact: true }),
    ).toBeFocused()
    await quick
      .getByRole('button', { name: '删除 5 天后', exact: true })
      .click()
    await expect(
      editRow.getByRole('button', { name: '完成', exact: true }),
    ).toBeFocused()
    await editRow.getByRole('button', { name: '完成', exact: true }).click()
    await expect(
      quick.getByRole('button', { name: '＋ 自定义', exact: true }),
    ).toBeFocused()
    await closeDialog(dialog, '取消')

    // 时间
    const timeTrigger = triggerFor(page, '时间输入框')
    await timeTrigger.scrollIntoViewIfNeeded()
    await timeTrigger.click()
    const timeDialog = page.getByRole('dialog', { name: '选时间' })
    await waitSheetIn(timeDialog)
    const timeQuick = timeDialog.locator('.hd-quick')
    const timeEditRow = timeDialog.locator('.hd-quick__edit')
    await timeQuick
      .getByRole('button', { name: '＋ 自定义', exact: true })
      .click()
    await expect(
      timeEditRow.getByRole('button', { name: '存 08:25', exact: true }),
    ).toBeFocused()
    await timeEditRow
      .getByRole('button', { name: '完成', exact: true })
      .click()
    await expect(
      timeQuick.getByRole('button', { name: '＋ 自定义', exact: true }),
    ).toBeFocused()
    await timeQuick
      .getByRole('button', { name: '＋ 自定义', exact: true })
      .click()
    await timeEditRow
      .getByRole('button', { name: '存 08:25', exact: true })
      .click()
    await expect(timeEditRow).toHaveCount(0)
    await expect(
      timeQuick.getByRole('button', { name: '＋ 自定义', exact: true }),
    ).toBeFocused()
    await timeQuick
      .getByRole('button', { name: '＋ 自定义', exact: true })
      .click()
    await expect(
      timeEditRow.getByRole('button', { name: '已经有了', exact: true }),
    ).toBeDisabled()
    await expect(
      timeEditRow.getByRole('button', { name: '完成', exact: true }),
    ).toBeFocused()
    await timeDialog
      .getByRole('spinbutton', { name: '小时' })
      .locator('> div')
      .nth(9)
      .evaluate((element) => {
        ;(element as HTMLElement).click()
      })
    await timeDialog
      .getByRole('spinbutton', { name: '分钟' })
      .locator('> div')
      .nth(30)
      .evaluate((element) => {
        ;(element as HTMLElement).click()
      })
    await timeEditRow
      .getByRole('button', { name: '存 09:30', exact: true })
      .click()
    await expect(timeEditRow).toHaveCount(0)
    await expect(
      timeQuick.getByRole('button', { name: '＋ 自定义', exact: true }),
    ).toBeFocused()
    await timeQuick
      .getByRole('button', { name: '＋ 自定义', exact: true })
      .click()
    await timeQuick
      .getByRole('button', { name: '删除 08:25', exact: true })
      .click()
    await expect(
      timeQuick.getByRole('button', { name: '删除 09:30', exact: true }),
    ).toBeFocused()
    await timeQuick
      .getByRole('button', { name: '删除 09:30', exact: true })
      .click()
    await expect(
      timeEditRow.getByRole('button', { name: '完成', exact: true }),
    ).toBeFocused()
    await timeEditRow
      .getByRole('button', { name: '完成', exact: true })
      .click()
    await expect(
      timeQuick.getByRole('button', { name: '＋ 自定义', exact: true }),
    ).toBeFocused()
    await closeDialog(timeDialog, '取消')
  })

  test('随机操作 40 步（两种换月效果 × 3 个种子）最终状态一致', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(240_000)
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    const seeds = [101, 202, 303]
    for (const kind of ['turn', 'slide'] as const) {
      for (const seed of seeds) {
        await gotoDesign(page)
        if (kind === 'slide') {
          await page
            .getByRole('radiogroup', { name: '换月效果' })
            .getByRole('radio', { name: '平移' })
            .click()
        }
        const { trigger, dialog } = await openDatePicker(page)
        const random = mulberry32(seed + (kind === 'slide' ? 1000 : 0))
        const history: string[] = []
        for (let step = 0; step < 40; step += 1) {
          const state = await dialog.evaluate((element) => ({
            editing: Boolean(element.querySelector('.hd-quick__edit')),
            hasBook: Boolean(element.querySelector('.hd-pages')),
          }))
          const options: string[] = state.editing
            ? ['quick', 'toggle']
            : [
                'prev',
                'next',
                'swipe-left',
                'swipe-right',
                'quick',
                'toggle',
                'pick',
              ]
          const action =
            options[Math.floor(random() * options.length)] ?? 'quick'
          let actionInfo = ''
          history.push(
            `${step}:${action}:editing=${state.editing}:book=${state.hasBook}`,
          )
          if (action === 'prev' || action === 'next') {
            await dialog
              .getByRole('button', {
                name: action === 'prev' ? '上个月' : '下个月',
              })
              .evaluate((element) => {
                ;(element as HTMLElement).click()
              })
          } else if (action === 'swipe-left' || action === 'swipe-right') {
            if (state.hasBook) {
              const target = dialog.locator('.hd-pages')
              const box = await target.boundingBox()
              if (box) {
                const left = action === 'swipe-left'
                if (browserName === 'chromium') {
                  await swipeWithTouch(
                    page,
                    target,
                    left ? 0.78 : 0.22,
                    left ? 0.2 : 0.8,
                    { steps: 5, delay: 8 },
                  )
                } else {
                  await swipeWithMouse(
                    page,
                    target,
                    left ? 0.78 : 0.22,
                    left ? 0.2 : 0.8,
                    { steps: 5, delay: 8 },
                  )
                }
              }
            }
          } else if (action === 'quick') {
            // 先在外部取好随机数；找按钮、记录、点击在同一次 evaluate 里同步做完，
            // 避免两次 evaluate 之间界面变化导致点到不存在的按钮。
            const rand = random()
            actionInfo = await dialog.evaluate((element, value) => {
              const buttons = [
                ...element.querySelectorAll<HTMLButtonElement>(
                  '.hd-quick > button:not(.hd-chip--add)',
                ),
              ]
              if (buttons.length === 0) return ''
              const button = buttons[Math.floor(value * buttons.length)]
              const info = `${button.getAttribute('aria-label') ?? ''}|${button.textContent ?? ''}|${button.className}`
              button.click()
              return info
            }, rand)
          } else if (action === 'toggle') {
            if (state.editing) {
              await dialog
                .locator('.hd-quick__edit')
                .getByRole('button', { name: '完成', exact: true })
                .evaluate((element) => {
                  ;(element as HTMLElement).click()
                })
            } else {
              await dialog
                .locator('.hd-quick')
                .getByRole('button', { name: '＋ 自定义', exact: true })
                .evaluate((element) => {
                  ;(element as HTMLElement).click()
                })
            }
          } else if (action === 'pick' && state.hasBook) {
            // 随机数在外面取好；找当前月、数天数、选一天、点击在同一次 evaluate 里同步做完。
            const rand = random()
            await dialog.evaluate((element, value) => {
              const page = element.querySelector<HTMLElement>(
                '.hd-page[data-at="now"]',
              )
              const days = page
                ? [
                    ...page.querySelectorAll<HTMLButtonElement>(
                      'button.hd-day',
                    ),
                  ]
                : []
              if (days.length === 0) return
              days[Math.floor(value * days.length)].click()
            }, rand)
          }
          await page.waitForTimeout(Math.floor(random() * 301))
          if ((await dialog.count()) === 0) {
            throw new Error(
              `dialog closed at kind=${kind} seed=${seed} step=${step} action=${action} info=${actionInfo} history=${history.slice(-6).join(',')}`,
            )
          }
        }

        await waitPagerSettled(dialog)
        if (
          (await dialog.locator('.hd-quick__edit').count()) > 0
        ) {
          await dialog
            .locator('.hd-quick__edit')
            .getByRole('button', { name: '完成', exact: true })
            .click()
          await waitPagerSettled(dialog)
        }

        const consistency = await dialog.evaluate((element) => {
          const pagesRoot = element.querySelector<HTMLElement>('.hd-pages')
          if (!pagesRoot) return null
          const pages = [
            ...pagesRoot.querySelectorAll<HTMLElement>(':scope > .hd-page'),
          ]
          const parsed = pages.map((page) => {
            const title = page.querySelector('.hd-page__title')?.textContent
            const match = title?.match(/^(\d{4})年(\d{1,2})月$/)
            const dates = [
              ...page.querySelectorAll<HTMLButtonElement>('button.hd-day'),
            ].map((day) => day.dataset.date ?? '')
            return {
              at: page.dataset.at,
              year: match ? Number(match[1]) : -1,
              month: match ? Number(match[2]) : -1,
              dates,
            }
          })
          return {
            moving: pagesRoot.hasAttribute('data-moving'),
            rootStyle: pagesRoot.getAttribute('style') ?? '',
            pageStyles: pages.map((page) => page.getAttribute('style') ?? ''),
            parsed,
          }
        })
        expect(consistency).not.toBeNull()
        expect(consistency?.moving).toBe(false)
        expect(consistency?.rootStyle).toBe('')
        expect(consistency?.pageStyles).toEqual(['', '', ''])
        const pages = consistency?.parsed ?? []
        expect(pages.map((item) => item.at)).toEqual([
          'prev',
          'now',
          'next',
        ])
        const serial = (year: number, month: number): number =>
          year * 12 + month - 1
        const nowSerial = serial(pages[1].year, pages[1].month)
        expect(serial(pages[0].year, pages[0].month)).toBe(nowSerial - 1)
        expect(serial(pages[2].year, pages[2].month)).toBe(nowSerial + 1)
        for (const pageInfo of pages) {
          const prefix = `${pageInfo.year}-${String(pageInfo.month).padStart(2, '0')}`
          expect(pageInfo.dates.length).toBeGreaterThanOrEqual(28)
          for (const date of pageInfo.dates) {
            expect(date.startsWith(prefix)).toBe(true)
          }
        }

        const selectedInNow = nowPage(dialog).locator(
          'button.hd-day[aria-pressed="true"]',
        )
        if ((await selectedInNow.count()) === 0) {
          await nowPage(dialog)
            .locator('button.hd-day')
            .nth(15)
            .evaluate((element) => {
              ;(element as HTMLElement).click()
            })
        }
        const selected = nowPage(dialog).locator(
          'button.hd-day[aria-pressed="true"]',
        )
        await expect(selected).toHaveCount(1)
        const selectedLabel = (
          (await selected.getAttribute('aria-label')) ?? ''
        ).replace(/，今天$/, '')
        await dialog
          .getByRole('button', { name: '确定', exact: true })
          .click()
        await expect(dialog).toHaveCount(0)
        await expect(trigger).toHaveAccessibleName(
          `日期输入框：${selectedLabel}`,
        )
      }
    }
  })
})
