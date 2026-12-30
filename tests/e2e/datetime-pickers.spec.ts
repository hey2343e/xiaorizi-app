/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test'
import { gotoDesign } from './helpers.ts'

test.use({ timezoneId: 'America/Los_Angeles' })

const ITEM_HEIGHT = 44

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

async function openPicker(
  page: Page,
  label: string,
  title: string,
  options: { waitAnimation?: boolean } = {},
): Promise<{ trigger: Locator; dialog: Locator }> {
  const trigger = triggerFor(page, label)
  await trigger.scrollIntoViewIfNeeded()
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: title })
  if (options.waitAnimation === false) {
    await expect(dialog).toBeVisible()
  } else {
    await waitSheetIn(dialog)
  }
  return { trigger, dialog }
}

async function closeDialog(
  dialog: Locator,
  name: '取消' | '确定' = '取消',
): Promise<void> {
  await dialog.getByRole('button', { name, exact: true }).click()
  await expect(dialog).toHaveCount(0)
}

async function clickWheelCell(wheel: Locator, index: number): Promise<void> {
  await wheel.locator('> div').nth(index).evaluate((element) => {
    ;(element as HTMLElement).click()
  })
  await expect(wheel).toHaveAttribute('aria-valuenow', String(index))
}

async function setDraftTime(
  dialog: Locator,
  hour: number,
  minute: number,
): Promise<void> {
  const hourWheel = dialog.getByRole('spinbutton', { name: '小时' })
  const minuteWheel = dialog.getByRole('spinbutton', { name: '分钟' })
  await clickWheelCell(hourWheel, hour)
  await clickWheelCell(minuteWheel, minute)
}

async function resetPickerTime(
  page: Page,
  label: string,
  hour: number,
  minute: number,
): Promise<void> {
  const { trigger, dialog } = await openPicker(page, label, '选时间')
  await setDraftTime(dialog, hour, minute)
  await closeDialog(dialog, '确定')
  const time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  await expect(trigger).toHaveAccessibleName(`${label}：${time}`)
}

async function waitBothWheelsSettled(dialog: Locator): Promise<void> {
  await dialog.evaluate(async (dialogElement) => {
    const wheels = [
      ...dialogElement.querySelectorAll<HTMLElement>('.hd-wheel'),
    ]
    await Promise.all(
      wheels.map(
        (wheel) =>
          new Promise<void>((resolve) => {
            const start = performance.now()
            let last = wheel.scrollTop
            let stableSince = performance.now()
            const tick = (): void => {
              const now = performance.now()
              const current = wheel.scrollTop
              if (Math.abs(current - last) > 0.5) {
                last = current
                stableSince = now
              }
              if (now - stableSince >= 240 || now - start >= 5000) {
                resolve()
                return
              }
              requestAnimationFrame(tick)
            }
            requestAnimationFrame(tick)
          }),
      ),
    )
  })
}

async function readWheelState(dialog: Locator): Promise<
  Array<{
    center: number
    activeText: string
    activeIsCenter: boolean
    valueNow: number
  }>
> {
  return dialog.evaluate((dialogElement) => {
    const wheels = [
      ...dialogElement.querySelectorAll<HTMLElement>('.hd-wheel'),
    ]
    return wheels.map((wheel) => {
      const center = Math.round(wheel.scrollTop / 44)
      const active = wheel.querySelector<HTMLElement>('[data-on]')
      return {
        center,
        activeText: active?.textContent?.trim() ?? '',
        activeIsCenter: active === wheel.children[center],
        valueNow: Number(wheel.getAttribute('aria-valuenow')),
      }
    })
  })
}

async function assertQuickTimeResult(
  dialog: Locator,
  trigger: Locator,
  label: string,
  time: string,
): Promise<void> {
  const [hour, minute] = time.split(':').map(Number)
  const expected = [hour, minute].map((value) => ({
    center: value,
    activeText: String(value).padStart(2, '0'),
    activeIsCenter: true,
    valueNow: value,
  }))
  await expect
    .poll(() => readWheelState(dialog), { timeout: 5000 })
    .toEqual(expected)
  await waitBothWheelsSettled(dialog)
  const state = await readWheelState(dialog)
  expect(state).toEqual(expected)
  await closeDialog(dialog, '确定')
  await expect(trigger).toHaveAccessibleName(`${label}：${time}`)
}

async function touchFlickHourWithCdp(
  page: Page,
  hourWheel: Locator,
  quickButton: Locator,
): Promise<void> {
  const box = await hourWheel.boundingBox()
  if (!box) throw new Error('missing wheel')
  const x = box.x + box.width / 2
  const startY = box.y + box.height * 0.8
  const endY = box.y + box.height * 0.2
  const client = await page.context().newCDPSession(page)
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y: startY, id: 1, radiusX: 2, radiusY: 2, force: 1 }],
  })
  const steps = 8
  for (let step = 1; step <= steps; step += 1) {
    const y = startY + ((endY - startY) * step) / steps
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y, id: 1, radiusX: 2, radiusY: 2, force: 1 }],
    })
    await page.waitForTimeout(10)
  }
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  })
  await client.detach()
  await quickButton.evaluate((element) => {
    ;(element as HTMLButtonElement).click()
  })
}

async function webkitMoveAndClickQuick(
  hourWheel: Locator,
  time: string,
  simulatePullback: boolean,
): Promise<void> {
  await hourWheel.evaluate(
    (element, options) => {
      const wheel = element as HTMLElement
      if (options.simulatePullback) {
        const originalScrollTo = wheel.scrollTo.bind(wheel)
        originalScrollTo({ top: 4 * 44, behavior: 'smooth' })
        let smoothCalls = 0
        wheel.scrollTo = ((target?: ScrollToOptions | number, y?: number) => {
          if (
            target &&
            typeof target === 'object' &&
            target.behavior === 'smooth'
          ) {
            smoothCalls += 1
            if (smoothCalls === 1) {
              // 模拟惯性把滚轮拉回别的格。
              wheel.scrollTop = 3 * 44
              wheel.dispatchEvent(new Event('scroll', { bubbles: true }))
              return
            }
          }
          if (target && typeof target === 'object') {
            originalScrollTo(target)
          } else {
            originalScrollTo(target as number, y as number)
          }
        }) as typeof wheel.scrollTo
      } else {
        wheel.scrollTo({ top: 15 * 44, behavior: 'smooth' })
      }
      const dialog = wheel.closest('[role="dialog"]')
      const button = [
        ...(dialog?.querySelectorAll('button') ?? []),
      ].find((item) => item.textContent?.trim() === options.time)
      if (!button) throw new Error('missing quick time button')
      ;(button as HTMLButtonElement).click()
    },
    { time, simulatePullback },
  )
}

async function dragMouse(
  page: Page,
  locator: Locator,
  deltaY: number,
  onMove?: () => Promise<void>,
): Promise<void> {
  const box = await locator.boundingBox()
  if (!box) throw new Error('missing drag target')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + deltaY, { steps: 10 })
  if (onMove) await onMove()
  await page.mouse.up()
}

test.describe('选日期', () => {
  test('选日期、换月、方向键跨月、取消与确定', async ({ page }) => {
    // 洛杉矶 2026-12-22 09:00，今天按手机当地时区算。
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    await gotoDesign(page)
    const trigger = triggerFor(page, '日期输入框')
    await expect(trigger).toHaveAccessibleName('日期输入框：12月22日 周二')
    await trigger.scrollIntoViewIfNeeded()
    await trigger.click()
    let dialog = page.getByRole('dialog', { name: '选日期' })
    await waitSheetIn(dialog)

    await expect(dialog.locator('.hd-page[data-at="now"] .hd-month > .hd-day')).toHaveCount(42)
    await expect(dialog.locator('.hd-page[data-at="now"] .hd-page__title')).toHaveText('2026年12月')
    const selected = dialog.locator('.hd-page[data-at] .hd-day[aria-pressed="true"]')
    await expect(selected).toHaveAttribute('aria-label', '12月22日 周二，今天')
    await expect(
      dialog.locator('.hd-page[data-at] button.hd-day[aria-current="date"]'),
    ).toHaveCount(1)
    await expect(
      dialog.locator(
        '.hd-page[data-at] button.hd-day[aria-current="date"] .hd-cell__circle',
      ),
    ).toHaveCSS('display', 'none')

    await dialog.getByRole('button', { name: '下个月' }).click()
    await expect(dialog.locator('.hd-page[data-at="now"] .hd-page__title')).toHaveText('2027年1月')
    await dialog.getByRole('button', { name: '上个月' }).click()
    await dialog.getByRole('button', { name: '上个月' }).click()
    await expect(dialog.locator('.hd-page[data-at="now"] .hd-page__title')).toHaveText('2026年11月')
    await expect(dialog.locator('.hd-page[data-at="now"] .hd-month > .hd-day')).toHaveCount(42)

    // 点“明天”选中并跳到那个月；取消不改原值。
    await dialog.getByRole('button', { name: '明天', exact: true }).click()
    await expect(dialog.locator('.hd-page[data-at="now"] .hd-page__title')).toHaveText('2026年12月')
    await expect(
      dialog.locator('.hd-page[data-at] button.hd-day[data-date="2026-12-23"]'),
    ).toHaveAttribute('aria-pressed', 'true')
    await closeDialog(dialog, '取消')
    await expect(trigger).toHaveAccessibleName('日期输入框：12月22日 周二')

    // 再次打开从原值重新开始，方向键跨月自动换月。
    await trigger.click()
    dialog = page.getByRole('dialog', { name: '选日期' })
    await waitSheetIn(dialog)
    await expect(dialog.locator('.hd-page[data-at="now"] .hd-page__title')).toHaveText('2026年12月')
    const day31 = dialog.locator(
      '.hd-page[data-at] button.hd-day[data-date="2026-12-31"]',
    )
    await day31.focus()
    await page.keyboard.press('ArrowRight')
    await expect(dialog.locator('.hd-page[data-at="now"] .hd-page__title')).toHaveText('2027年1月')
    const day1 = dialog.locator(
      '.hd-page[data-at] button.hd-day[data-date="2027-01-01"]',
    )
    await expect(day1).toBeFocused()
    await day1.click()
    await expect(day1).toHaveAttribute('aria-pressed', 'true')
    await closeDialog(dialog, '确定')
    await expect(trigger).toHaveAccessibleName('日期输入框：2027年1月1日 周五')

    // 重新打开从新值开始；快捷“今天”跳回本月。
    await trigger.click()
    dialog = page.getByRole('dialog', { name: '选日期' })
    await waitSheetIn(dialog)
    await expect(dialog.locator('.hd-page[data-at="now"] .hd-page__title')).toHaveText('2027年1月')
    await dialog.getByRole('button', { name: '今天', exact: true }).click()
    await expect(dialog.locator('.hd-page[data-at="now"] .hd-page__title')).toHaveText('2026年12月')
    await expect(
      dialog.locator('.hd-page[data-at] button.hd-day[data-date="2026-12-22"]'),
    ).toHaveAttribute('aria-pressed', 'true')
    await closeDialog(dialog, '取消')
    await expect(trigger).toHaveAccessibleName('日期输入框：2027年1月1日 周五')
  })

  test('选日期：拍好后滑动翻月，翻完能点选日期', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    await gotoDesign(page)
    const trigger = triggerFor(page, '日期输入框')
    await trigger.scrollIntoViewIfNeeded()
    await trigger.click()
    const panel = page.getByRole('dialog', { name: '选日期' })
    await waitSheetIn(panel)
    await expect
      .poll(() =>
        page.evaluate(() =>
          Boolean(
            document.querySelector(
              'canvas.hd-paper-flip, .hd-leaf[data-idle]',
            ),
          ),
        ),
      )
      .toBe(true)
    await page.waitForTimeout(500)
    const book = panel.locator('.hd-book .hd-pages')
    const box = await book.boundingBox()
    if (!box) throw new Error('找不到选日期的月历')
    const y = box.y + box.height / 2
    const startX = box.x + box.width * 0.82
    const endX = box.x + box.width * 0.18
    await page.mouse.move(startX, y)
    await page.mouse.down()
    for (let step = 1; step <= 8; step += 1) {
      await page.mouse.move(startX + ((endX - startX) * step) / 8, y)
      await page.waitForTimeout(6)
    }
    await page.mouse.up()
    await expect(
      panel.locator('.hd-page[data-at="now"] .hd-page__title'),
    ).toHaveText('2027年1月', { timeout: 5000 })
    const day = panel.locator(
      '.hd-page[data-at="now"] button.hd-day[data-date="2027-01-05"]',
    )
    await day.click()
    await expect(day).toHaveAttribute('aria-pressed', 'true')
  })

  test('空日期显示占位文字，星期天开始的月份也固定 6 行', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-02-01T09:00:00-08:00') })
    await gotoDesign(page)
    const trigger = triggerFor(page, '出错的日期输入框')
    await expect(trigger).toHaveText('选日期')
    await expect(trigger).toHaveAccessibleName('出错的日期输入框：未选')
    await trigger.scrollIntoViewIfNeeded()
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: '选日期' })
    await waitSheetIn(dialog)
    await expect(dialog.locator('.hd-page[data-at="now"] .hd-page__title')).toHaveText('2026年2月')
    await expect(dialog.locator('.hd-page[data-at="now"] .hd-month > .hd-day')).toHaveCount(42)
    await expect(
      dialog.locator('.hd-page[data-at] button.hd-day[data-date="2026-02-01"]'),
    ).toHaveAttribute('aria-pressed', 'true')
    await expect(
      dialog.locator('.hd-page[data-at] button.hd-day[data-date="2026-02-01"]'),
    ).toHaveAttribute('aria-current', 'date')
    await expect(
      dialog.locator('.hd-page[data-at] button.hd-day[data-date="2026-02-01"]'),
    ).toHaveAttribute('data-weekend', '')
    await expect(
      dialog.locator('.hd-page[data-at] button.hd-day[data-date="2026-02-02"]'),
    ).not.toHaveAttribute('data-weekend')
    await closeDialog(dialog, '取消')
  })
})

test.describe('选时间', () => {
  test('打开即在正确位置；常用时间、点格、键盘绕回、取消和确定', async ({
    page,
  }) => {
    await gotoDesign(page)
    await expect(triggerFor(page, '时间输入框')).toHaveAccessibleName(
      '时间输入框：08:25',
    )
    const { trigger, dialog } = await openPicker(
      page,
      '时间输入框',
      '选时间',
    )
    const hourWheel = dialog.getByRole('spinbutton', { name: '小时' })
    const minuteWheel = dialog.getByRole('spinbutton', { name: '分钟' })
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '8')
    await expect(minuteWheel).toHaveAttribute('aria-valuenow', '25')

    // 点常用时间立刻改对外值，滚轮滚动途中的事件不改值。
    await page.evaluate(() => {
      const state = window as unknown as { __hourValues: string[] }
      state.__hourValues = []
      const dialogElement = document.querySelector('[role="dialog"]')
      const hour = dialogElement?.querySelector(
        '[role="spinbutton"][aria-label="小时"]',
      )
      if (!hour) return
      const observer = new MutationObserver(() => {
        state.__hourValues.push(hour.getAttribute('aria-valuenow') ?? '')
      })
      observer.observe(hour, {
        attributes: true,
        attributeFilter: ['aria-valuenow'],
      })
    })
    await dialog.getByRole('button', { name: '18:00', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '18:00', exact: true })).toHaveAttribute(
      'data-state',
      'on',
    )
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '18')
    await expect(minuteWheel).toHaveAttribute('aria-valuenow', '0')
    await expect
      .poll(() => hourWheel.evaluate((element) => element.scrollTop))
      .toBe(18 * ITEM_HEIGHT)
    await dialog.getByRole('button', { name: '23:59', exact: true }).click()
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '23')
    const hourValues = await page.evaluate(
      () =>
        (window as unknown as { __hourValues: string[] }).__hourValues,
    )
    expect(hourValues).not.toContain('19')
    expect(hourValues).not.toContain('20')
    await expect
      .poll(() => hourWheel.evaluate((element) => element.scrollTop))
      .toBe(23 * ITEM_HEIGHT)
    await expect
      .poll(() => minuteWheel.evaluate((element) => element.scrollTop))
      .toBe(59 * ITEM_HEIGHT)

    // 点某一格会滚过去。
    const cell10 = hourWheel.locator('> div').nth(10)
    await cell10.click()
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '10')
    await expect
      .poll(() => hourWheel.evaluate((element) => element.scrollTop))
      .toBe(10 * ITEM_HEIGHT)

    // 键盘上下键到头绕回；PageUp/PageDown 五格。
    await hourWheel.focus()
    await page.keyboard.press('ArrowUp')
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '9')
    await page.keyboard.press('PageDown')
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '14')
    await hourWheel.focus()
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '0')
    await page.keyboard.press('ArrowUp')
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '23')
    await page.keyboard.press('ArrowDown')
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '0')
    await page.keyboard.press('PageUp')
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '19')
    await page.keyboard.press('PageDown')
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '0')

    await minuteWheel.focus()
    await page.keyboard.press('ArrowDown')
    await expect(minuteWheel).toHaveAttribute('aria-valuenow', '0')
    await page.keyboard.press('ArrowUp')
    await expect(minuteWheel).toHaveAttribute('aria-valuenow', '59')
    await page.keyboard.press('PageUp')
    await expect(minuteWheel).toHaveAttribute('aria-valuenow', '54')
    await page.keyboard.press('PageDown')
    await expect(minuteWheel).toHaveAttribute('aria-valuenow', '59')

    // 取消保留原值；再次打开从原值开始。
    await closeDialog(dialog, '取消')
    await expect(trigger).toHaveAccessibleName('时间输入框：08:25')
    await trigger.click()
    const reopened = page.getByRole('dialog', { name: '选时间' })
    await waitSheetIn(reopened)
    await expect(
      reopened.getByRole('spinbutton', { name: '小时' }),
    ).toHaveAttribute('aria-valuenow', '8')
    await expect(
      reopened.getByRole('spinbutton', { name: '分钟' }),
    ).toHaveAttribute('aria-valuenow', '25')

    // 确定才改值。
    await reopened.getByRole('button', { name: '12:00', exact: true }).click()
    await closeDialog(reopened, '确定')
    await expect(trigger).toHaveAccessibleName('时间输入框：12:00')
  })

  test('空的时间从当地当前整点开始，滚轮第一帧就在目标位置', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-10-20T09:37:00-07:00') })
    await gotoDesign(page)
    const trigger = triggerFor(page, '空的时间输入框')
    await expect(trigger).toHaveText('选时间')
    await expect(trigger).toHaveAccessibleName('空的时间输入框：未选')
    await trigger.scrollIntoViewIfNeeded()
    const firstFrame = await trigger.evaluate((button) => {
      ;(button as HTMLButtonElement).click()
      return new Promise<{ hour: number; minute: number }>((resolve) => {
        requestAnimationFrame(() => {
          const dialog = document.querySelector('[role="dialog"]')
          const hour = dialog?.querySelector<HTMLElement>(
            '[role="spinbutton"][aria-label="小时"]',
          )
          const minute = dialog?.querySelector<HTMLElement>(
            '[role="spinbutton"][aria-label="分钟"]',
          )
          resolve({
            hour: hour?.scrollTop ?? -1,
            minute: minute?.scrollTop ?? -1,
          })
        })
      })
    })
    expect(firstFrame).toEqual({
      hour: 9 * ITEM_HEIGHT,
      minute: 0,
    })
    const dialog = page.getByRole('dialog', { name: '选时间' })
    await expect(
      dialog.getByRole('spinbutton', { name: '小时' }),
    ).toHaveAttribute('aria-valuenow', '9')
    await expect(
      dialog.getByRole('spinbutton', { name: '分钟' }),
    ).toHaveAttribute('aria-valuenow', '0')
    await closeDialog(dialog, '取消')
    await expect(trigger).toHaveText('选时间')
  })

  test('鼠标拖动选值、滑动中点确定取当前最近一格', async ({ page }) => {
    await gotoDesign(page)
    const { trigger, dialog } = await openPicker(
      page,
      '时间输入框',
      '选时间',
    )
    const hourWheel = dialog.getByRole('spinbutton', { name: '小时' })
    const minuteWheel = dialog.getByRole('spinbutton', { name: '分钟' })

    await dragMouse(page, hourWheel, -3 * ITEM_HEIGHT, async () => {
      await expect(hourWheel).toHaveAttribute('data-dragging', '')
    })
    await expect(hourWheel).not.toHaveAttribute('data-dragging')
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '11')
    await expect
      .poll(() => hourWheel.evaluate((element) => element.scrollTop))
      .toBe(11 * ITEM_HEIGHT)

    // 惯性还没停稳时点确定：取滚轮当前最近的一格（21），不丢刚拨的数。
    const result = await page.evaluate(() => {
      const dialogElement = document.querySelector('[role="dialog"]')
      const hour = dialogElement?.querySelector<HTMLElement>(
        '[role="spinbutton"][aria-label="小时"]',
      )
      const confirm = [...(dialogElement?.querySelectorAll('button') ?? [])].find(
        (button) =>
          button.querySelector('.hd-btn__label')?.textContent?.trim() ===
          '确定',
      )
      if (!hour || !confirm) return false
      hour.scrollTop = 21 * 44 + 10
      hour.dispatchEvent(new Event('scroll', { bubbles: true }))
      confirm.click()
      return true
    })
    expect(result).toBe(true)
    await expect(trigger).toHaveAccessibleName('时间输入框：21:25')
    await expect(dialog).toHaveCount(0)
    await expect(minuteWheel).toHaveCount(0)
  })

  test('滚轮到 00 时上下拉不关弹窗，标题区下拉仍能关闭', async ({
    page,
  }) => {
    await gotoDesign(page)
    const { dialog } = await openPicker(page, '时间输入框', '选时间')
    const hourWheel = dialog.getByRole('spinbutton', { name: '小时' })
    await clickWheelCell(hourWheel, 0)
    await expect
      .poll(() => hourWheel.evaluate((element) => element.scrollTop))
      .toBe(0)

    // 鼠标在 00 的滚轮上往下拉，弹窗不能跟着动或关闭。
    await dragMouse(page, hourWheel, 180)
    await expect(dialog).toBeVisible()
    await expect(dialog).not.toHaveAttribute('data-dragging', '')
    expect(
      await dialog.evaluate((element) =>
        element.style.getPropertyValue('--hd-drag'),
      ),
    ).toBe('0px')

    // 触摸事件在滚轮上向下拉也不触发弹窗关闭。
    const box = await hourWheel.boundingBox()
    if (!box) throw new Error('missing wheel')
    await hourWheel.evaluate(
      (wheel, point) => {
        const fire = (type: string, clientY: number) => {
          const event = new Event(type, { bubbles: true, cancelable: true })
          const touch = {
            identifier: 88,
            target: wheel,
            clientX: point.x,
            clientY,
            pageX: point.x,
            pageY: clientY,
          }
          Object.defineProperty(event, 'touches', {
            value: type === 'touchend' || type === 'touchcancel' ? [] : [touch],
          })
          Object.defineProperty(event, 'changedTouches', { value: [touch] })
          Object.defineProperty(event, 'targetTouches', {
            value: type === 'touchend' || type === 'touchcancel' ? [] : [touch],
          })
          wheel.dispatchEvent(event)
        }
        fire('touchstart', point.y)
        for (let dy = 20; dy <= 180; dy += 20) {
          fire('touchmove', point.y + dy)
        }
        fire('touchend', point.y + 180)
      },
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    )
    await expect(dialog).toBeVisible()
    await expect(dialog).not.toHaveAttribute('data-dragging', '')
    expect(
      await dialog.evaluate((element) =>
        element.style.getPropertyValue('--hd-drag'),
      ),
    ).toBe('0px')

    // 从两个滚轮中间的冒号往下拉也不拖动弹窗。
    await expect(dialog.locator('.hd-wheels')).toHaveAttribute(
      'data-sheet-no-drag',
      '',
    )
    const colon = dialog.locator('.hd-wheels > b')
    const colonBox = await colon.boundingBox()
    if (!colonBox) throw new Error('missing colon')
    await colon.evaluate(
      (element, point) => {
        const fire = (type: string, clientY: number) => {
          const event = new Event(type, { bubbles: true, cancelable: true })
          const touch = {
            identifier: 77,
            target: element,
            clientX: point.x,
            clientY,
            pageX: point.x,
            pageY: clientY,
          }
          Object.defineProperty(event, 'touches', {
            value: type === 'touchend' || type === 'touchcancel' ? [] : [touch],
          })
          Object.defineProperty(event, 'changedTouches', { value: [touch] })
          Object.defineProperty(event, 'targetTouches', {
            value: type === 'touchend' || type === 'touchcancel' ? [] : [touch],
          })
          element.dispatchEvent(event)
        }
        fire('touchstart', point.y)
        for (let dy = 20; dy <= 180; dy += 20) {
          fire('touchmove', point.y + dy)
        }
        fire('touchend', point.y + 180)
      },
      {
        x: colonBox.x + colonBox.width / 2,
        y: colonBox.y + colonBox.height / 2,
      },
    )
    await expect(dialog).toBeVisible()
    await expect(dialog).not.toHaveAttribute('data-dragging', '')
    expect(
      await dialog.evaluate((element) =>
        element.style.getPropertyValue('--hd-drag'),
      ),
    ).toBe('0px')

    // 标题区下拉仍可关闭。
    await dragMouse(page, dialog.locator('.hd-sheet__head'), 180)
    await expect(dialog).toHaveCount(0)
  })

  test('自定义常用时间：存、删、编辑状态、已经有了、共用和最多 8 个', async ({
    page,
  }) => {
    await gotoDesign(page)
    const { dialog } = await openPicker(page, '时间输入框', '选时间')
    const quick = dialog.locator('.hd-quick')
    const editRow = dialog.locator('.hd-quick__edit')

    // 存 08:25，按时间排序，退出编辑并标记刚存好。
    await dialog.getByRole('button', { name: '＋ 自定义', exact: true }).click()
    await expect(editRow).toBeVisible()
    await expect(editRow.getByRole('button', { name: '存 08:25', exact: true })).toBeEnabled()
    await editRow.getByRole('button', { name: '存 08:25', exact: true }).click()
    await expect(editRow).toHaveCount(0)
    await expect(quick.locator('.hd-chip')).toHaveText([
      '08:00',
      '08:25',
      '12:00',
      '18:00',
      '23:59',
    ])
    await expect(quick.locator('.hd-chip--new')).toHaveText('08:25')
    await expect(
      quick.getByRole('button', { name: '08:25', exact: true }),
    ).toHaveAttribute('data-state', 'on')

    // 编辑时自己存的带 ×，默认的四个不能删。
    await dialog.getByRole('button', { name: '＋ 自定义', exact: true }).click()
    await expect(
      quick.getByRole('button', { name: '删除 08:25', exact: true }),
    ).toBeVisible()
    await expect(
      quick.getByRole('button', { name: '删除 08:00', exact: true }),
    ).toHaveCount(0)
    await expect(
      quick.getByRole('button', { name: '08:00', exact: true }),
    ).toBeVisible()

    // 已经有了：不可点。
    await quick.getByRole('button', { name: '12:00', exact: true }).click()
    await expect(editRow).toContainText('拨到想要的时间，再点「存」。')
    await expect(
      editRow.getByRole('button', { name: '已经有了', exact: true }),
    ).toBeDisabled()

    // 再存 09:30（滚轮变，按钮数字跟着变）。
    await setDraftTime(dialog, 9, 30)
    await expect(editRow.getByRole('button', { name: '存 09:30', exact: true })).toBeEnabled()
    await editRow.getByRole('button', { name: '存 09:30', exact: true }).click()
    await expect(editRow).toHaveCount(0)
    await expect(quick.locator('.hd-chip')).toHaveText([
      '08:00',
      '08:25',
      '09:30',
      '12:00',
      '18:00',
      '23:59',
    ])

    // 编辑时删掉 08:25，仍留在编辑状态；完成退出。
    await dialog.getByRole('button', { name: '＋ 自定义', exact: true }).click()
    await quick.getByRole('button', { name: '删除 08:25', exact: true }).click()
    await expect(editRow).toBeVisible()
    await expect(
      quick.getByRole('button', { name: '删除 08:25', exact: true }),
    ).toHaveCount(0)
    await expect(
      quick.getByRole('button', { name: '删除 09:30', exact: true }),
    ).toBeVisible()
    await editRow.getByRole('button', { name: '完成', exact: true }).click()
    await expect(editRow).toHaveCount(0)
    await expect(quick.locator('.hd-chip')).toHaveText([
      '08:00',
      '09:30',
      '12:00',
      '18:00',
      '23:59',
    ])

    // 两个时间输入框共用同一份自定义时间：真的打开另一个输入框。
    await closeDialog(dialog, '取消')
    await triggerFor(page, '空的时间输入框').click()
    const otherDialog = page.getByRole('dialog', { name: '选时间' })
    await waitSheetIn(otherDialog)
    await expect(
      otherDialog.getByRole('button', { name: '09:30', exact: true }),
    ).toBeVisible()
    await otherDialog
      .getByRole('button', { name: '09:30', exact: true })
      .click()
    await expect(
      otherDialog.getByRole('spinbutton', { name: '小时' }),
    ).toHaveAttribute('aria-valuenow', '9')
    await expect(
      otherDialog.getByRole('spinbutton', { name: '分钟' }),
    ).toHaveAttribute('aria-valuenow', '30')
    await closeDialog(otherDialog, '取消')

    // 重新开一个页面状态是空的（刷新后清空、不写 localStorage）。
    await page.reload()
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页' }),
    ).toBeVisible({ timeout: 15000 })
    await triggerFor(page, '时间输入框').scrollIntoViewIfNeeded()
    await triggerFor(page, '时间输入框').click()
    const freshDialog = page.getByRole('dialog', { name: '选时间' })
    await waitSheetIn(freshDialog)
    await expect(
      freshDialog.getByRole('button', { name: '09:30', exact: true }),
    ).toHaveCount(0)
    await closeDialog(freshDialog, '取消')
    expect(
      await page.evaluate(() => localStorage.getItem('xrz-own-times')),
    ).toBeNull()
  })

  test('最多存 8 个自定义时间，满了提示先删一个', async ({ page }) => {
    await gotoDesign(page)
    const { dialog } = await openPicker(page, '空的时间输入框', '选时间')
    const quick = dialog.locator('.hd-quick')
    const editRow = dialog.locator('.hd-quick__edit')
    const times = [
      '01:01',
      '02:02',
      '03:03',
      '04:04',
      '05:05',
      '06:06',
      '07:07',
      '08:08',
    ]
    for (const time of times) {
      const [hour, minute] = time.split(':').map(Number)
      await dialog.getByRole('button', { name: '＋ 自定义', exact: true }).click()
      await setDraftTime(dialog, hour, minute)
      await editRow.getByRole('button', { name: `存 ${time}`, exact: true }).click()
      await expect(editRow).toHaveCount(0)
    }
    await expect(quick.locator('.hd-chip')).toHaveCount(12)
    await dialog.getByRole('button', { name: '＋ 自定义', exact: true }).click()
    await expect(editRow).toContainText('最多存 8 个，先点 × 删掉一个。')
    await expect(
      editRow.getByRole('button', { name: '已经有了', exact: true }),
    ).toBeDisabled()
    await quick.getByRole('button', { name: '删除 08:08', exact: true }).click()
    await expect(editRow).toContainText('拨好了点「存」。点 × 可以删掉。')
    await expect(
      editRow.getByRole('button', { name: '存 08:08', exact: true }),
    ).toBeEnabled()
    await editRow.getByRole('button', { name: '存 08:08', exact: true }).click()
    await expect(quick.locator('.hd-chip')).toHaveCount(12)
  })

  test('减少动态效果时直接跳到位，没有平滑滚动', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoDesign(page)
    const { dialog } = await openPicker(
      page,
      '时间输入框',
      '选时间',
      { waitAnimation: false },
    )
    const result = await dialog.evaluate(async (dialogElement) => {
      const state = window as unknown as { __smoothScrolls: number }
      state.__smoothScrolls = 0
      const original = Element.prototype.scrollTo
      const spy = function (this: Element, ...args: unknown[]): void {
        const options = args[0] as ScrollToOptions | undefined
        if (
          options &&
          typeof options === 'object' &&
          options.behavior === 'smooth'
        ) {
          state.__smoothScrolls += 1
        }
        ;(original as (...params: unknown[]) => void).apply(this, args)
      }
      Element.prototype.scrollTo = spy as typeof Element.prototype.scrollTo
      const quickButton = [...dialogElement.querySelectorAll('button')].find(
        (button) => button.textContent?.trim() === '23:59',
      )
      quickButton?.click()
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve())
      })
      const wheels = [
        ...dialogElement.querySelectorAll<HTMLElement>('.hd-wheel'),
      ]
      return {
        hourTop: wheels[0]?.scrollTop ?? -1,
        minuteTop: wheels[1]?.scrollTop ?? -1,
      }
    })
    expect(result).toEqual({
      hourTop: 23 * ITEM_HEIGHT,
      minuteTop: 59 * ITEM_HEIGHT,
    })
    await expect(
      dialog.getByRole('spinbutton', { name: '小时' }),
    ).toHaveAttribute('aria-valuenow', '23')
    expect(
      await page.evaluate(
        () => (window as unknown as { __smoothScrolls: number }).__smoothScrolls,
      ),
    ).toBe(0)
  })

  test('读屏名称带各自标签，有报错时能读到；出错日期选好后去掉报错', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-12-22T09:00:00-08:00') })
    await gotoDesign(page)

    await expect(triggerFor(page, '时间输入框')).toHaveAccessibleName(
      '时间输入框：08:25',
    )
    await expect(triggerFor(page, '空的时间输入框')).toHaveAccessibleName(
      '空的时间输入框：未选',
    )
    await expect(triggerFor(page, '日期输入框')).toHaveAccessibleName(
      '日期输入框：12月22日 周二',
    )

    const errorField = pickerField(page, '出错的日期输入框')
    const errorTrigger = triggerFor(page, '出错的日期输入框')
    await expect(errorTrigger).toHaveAccessibleName('出错的日期输入框：未选')
    await expect(errorTrigger).toHaveAttribute('aria-invalid', 'true')
    await expect(errorTrigger).toHaveAccessibleDescription('请选择日期')
    await expect(errorField.locator('.hd-field__error')).toHaveText(
      '请选择日期',
    )

    await errorTrigger.scrollIntoViewIfNeeded()
    await errorTrigger.click()
    const dialog = page.getByRole('dialog', { name: '选日期' })
    await waitSheetIn(dialog)
    await dialog.getByRole('button', { name: '今天', exact: true }).click()
    await closeDialog(dialog, '确定')

    await expect(errorTrigger).toHaveAccessibleName(
      '出错的日期输入框：12月22日 周二',
    )
    await expect(errorField.locator('.hd-field__error')).toHaveCount(0)
    await expect(errorTrigger).not.toHaveAttribute('aria-invalid')
    await expect(errorTrigger).not.toHaveAttribute('aria-describedby')
    await expect(errorTrigger).not.toHaveAccessibleDescription(/请选择日期/)
  })

  test('点按钮不给焦点时，打开面板前先让按钮获焦，关闭后焦点回到按钮', async ({
    page,
  }) => {
    await gotoDesign(page)
    for (const { label, title, useEscape } of [
      { label: '时间输入框', title: '选时间', useEscape: false },
      { label: '日期输入框', title: '选日期', useEscape: true },
    ]) {
      const trigger = triggerFor(page, label)
      await trigger.scrollIntoViewIfNeeded()
      await page.evaluate(() => {
        const active = document.activeElement
        if (active instanceof HTMLElement) active.blur()
      })
      await trigger.evaluate((element) => {
        ;(element as HTMLButtonElement).click()
      })
      const dialog = page.getByRole('dialog', { name: title })
      await waitSheetIn(dialog)
      if (useEscape) {
        await page.keyboard.press('Escape')
      } else {
        await dialog.getByRole('button', { name: '取消', exact: true }).click()
      }
      await expect(dialog).toHaveCount(0)
      await expect(trigger).toBeFocused()
    }
  })

  test('鼠标在滚轮边缘按下、移出松开后，回来不按键不能继续拖动', async ({
    page,
  }) => {
    await gotoDesign(page)
    const { dialog } = await openPicker(page, '时间输入框', '选时间')
    const hourWheel = dialog.getByRole('spinbutton', { name: '小时' })
    const box = await hourWheel.boundingBox()
    if (!box) throw new Error('missing wheel')
    const startX = box.x + box.width - 2
    const startY = box.y + box.height / 2
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(box.x - 80, startY, { steps: 5 })
    await page.mouse.up()

    const before = await hourWheel.evaluate((element) => element.scrollTop)
    await page.mouse.move(box.x + box.width / 2, startY)
    await page.mouse.move(
      box.x + box.width / 2,
      startY + ITEM_HEIGHT * 2,
      { steps: 8 },
    )
    const after = await hourWheel.evaluate((element) => element.scrollTop)
    expect(after).toBe(before)
    await expect(hourWheel).not.toHaveAttribute('data-dragging')
    await expect(dialog).toBeVisible()
    await closeDialog(dialog, '取消')
  })

  test('残余惯性反复拉回时重试最多 3 次后直接跳到位，定时器会停', async ({
    page,
  }) => {
    await gotoDesign(page)
    const { dialog } = await openPicker(page, '时间输入框', '选时间')
    const hourWheel = dialog.getByRole('spinbutton', { name: '小时' })
    await dialog.evaluate((dialogElement) => {
      const nativeSetTimeout = window.setTimeout.bind(window)
      const nativeClearTimeout = window.clearTimeout.bind(window)
      const active = new Set<number>()
      let timerCalls = 0
      window.setTimeout = ((
        handler: TimerHandler,
        timeout?: number,
        ...args: unknown[]
      ) => {
        let id = 0
        const wrapped =
          typeof handler === 'function'
            ? (...inner: unknown[]) => {
                if (timeout === 90) active.delete(id)
                ;(handler as (...params: unknown[]) => void)(...inner)
              }
            : handler
        id = nativeSetTimeout(wrapped, timeout, ...args)
        if (timeout === 90) {
          timerCalls += 1
          active.add(id)
        }
        return id
      }) as typeof window.setTimeout
      window.clearTimeout = ((id?: number) => {
        if (id !== undefined) active.delete(id)
        nativeClearTimeout(id)
      }) as typeof window.clearTimeout

      const wheel = dialogElement.querySelector<HTMLElement>(
        '[role="spinbutton"][aria-label="小时"]',
      )!
      const originalScrollTo = wheel.scrollTo.bind(wheel) as (
        options?: ScrollToOptions | number,
        y?: number,
      ) => void
      let smoothCalls = 0
      let autoJumps = 0
      wheel.scrollTo = ((options?: ScrollToOptions | number, y?: number) => {
        if (options && typeof options === 'object') {
          if (options.behavior === 'smooth') {
            smoothCalls += 1
            // 模拟残余惯性：每次平滑滚动后都被拉回 03 附近。
            wheel.scrollTop = 3 * 44
            wheel.dispatchEvent(new Event('scroll', { bubbles: true }))
            return
          }
          if (options.behavior === 'auto' && options.top === 18 * 44) {
            autoJumps += 1
          }
          originalScrollTo(options)
          return
        }
        originalScrollTo(options as number, y as number)
      }) as typeof wheel.scrollTo

      ;(
        window as unknown as {
          __wheelStats: () => {
            active: number
            timerCalls: number
            smoothCalls: number
            autoJumps: number
          }
        }
      ).__wheelStats = () => ({
        active: active.size,
        timerCalls,
        smoothCalls,
        autoJumps,
      })
    })

    await dialog.getByRole('button', { name: '18:00', exact: true }).click()
    await expect
      .poll(() => hourWheel.evaluate((element) => element.scrollTop))
      .toBe(18 * ITEM_HEIGHT)
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                __wheelStats: () => { active: number }
              }
            ).__wheelStats().active,
        ),
      )
      .toBe(0)
    const settled = await page.evaluate(() =>
      (
        window as unknown as {
          __wheelStats: () => {
            active: number
            timerCalls: number
            smoothCalls: number
            autoJumps: number
          }
        }
      ).__wheelStats(),
    )
    expect(settled.smoothCalls).toBe(4)
    expect(settled.autoJumps).toBe(1)
    await page.waitForTimeout(350)
    const later = await page.evaluate(() =>
      (
        window as unknown as {
          __wheelStats: () => {
            active: number
            timerCalls: number
            smoothCalls: number
            autoJumps: number
          }
        }
      ).__wheelStats(),
    )
    expect(later.active).toBe(0)
    expect(later.timerCalls).toBe(settled.timerCalls)
    await expect(hourWheel).toHaveAttribute('aria-valuenow', '18')
    expect(
      await hourWheel.locator('> div[data-on]').textContent(),
    ).toBe('18')
    await closeDialog(dialog, '确定')
    await expect(triggerFor(page, '时间输入框')).toHaveAccessibleName(
      '时间输入框：18:00',
    )
  })

  test('程序滚动途中用户伸手拨轮时以用户为准，确定值等于画面中间的格', async ({
    page,
  }) => {
    await gotoDesign(page)
    const { trigger, dialog } = await openPicker(
      page,
      '时间输入框',
      '选时间',
    )
    const hourWheel = dialog.getByRole('spinbutton', { name: '小时' })
    await dialog.getByRole('button', { name: '23:59', exact: true }).click()
    await dragMouse(page, hourWheel, ITEM_HEIGHT * 3, async () => {
      await expect(hourWheel).toHaveAttribute('data-dragging', '')
    })
    await expect
      .poll(
        async () => {
          const wheels = await readWheelState(dialog)
          return (
            wheels.length === 2 &&
            wheels[0].center !== 23 &&
            wheels.every(
              (wheel) =>
                wheel.activeIsCenter &&
                wheel.activeText ===
                  String(wheel.center).padStart(2, '0') &&
                wheel.valueNow === wheel.center,
            )
          )
        },
        { timeout: 5000 },
      )
      .toBe(true)
    await waitBothWheelsSettled(dialog)
    const state = await readWheelState(dialog)
    expect(state[0].center).not.toBe(23)
    for (const wheel of state) {
      expect(wheel.activeIsCenter).toBe(true)
      expect(wheel.activeText).toBe(
        String(wheel.center).padStart(2, '0'),
      )
      expect(wheel.valueNow).toBe(wheel.center)
    }
    const expected = `${String(state[0].center).padStart(2, '0')}:${String(
      state[1].center,
    ).padStart(2, '0')}`
    await closeDialog(dialog, '确定')
    await expect(trigger).toHaveAccessibleName(`时间输入框：${expected}`)
  })

  test('原值 08:25 快拨小时、还在滑时点 08:00 连续 6 次都取到 08:00', async ({
    page,
    browserName,
  }) => {
    await gotoDesign(page)
    const label = '时间输入框'
    for (let round = 0; round < 6; round += 1) {
      if (round > 0) await resetPickerTime(page, label, 8, 25)
      const { trigger, dialog } = await openPicker(page, label, '选时间')
      const hourWheel = dialog.getByRole('spinbutton', { name: '小时' })
      const quick = dialog.getByRole('button', {
        name: '08:00',
        exact: true,
      })
      if (browserName === 'chromium') {
        await touchFlickHourWithCdp(page, hourWheel, quick)
      } else {
        await webkitMoveAndClickQuick(hourWheel, '08:00', false)
      }
      await assertQuickTimeResult(dialog, trigger, label, '08:00')
    }
  })

  test('快拨小时、还在滑时点 18:00 连续 6 次，残余惯性拉回也回到 18:00', async ({
    page,
    browserName,
  }) => {
    await gotoDesign(page)
    const label = '时间输入框'
    for (let round = 0; round < 6; round += 1) {
      const { trigger, dialog } = await openPicker(page, label, '选时间')
      const hourWheel = dialog.getByRole('spinbutton', { name: '小时' })
      const quick = dialog.getByRole('button', {
        name: '18:00',
        exact: true,
      })
      if (browserName === 'chromium') {
        await touchFlickHourWithCdp(page, hourWheel, quick)
      } else {
        await webkitMoveAndClickQuick(hourWheel, '18:00', true)
      }
      await assertQuickTimeResult(dialog, trigger, label, '18:00')
    }
  })
})

test.describe('主题、尺寸与无障碍', () => {
  test('夜间和花期下弹窗、日期、滚轮颜色正确', async ({ page }) => {
    await gotoDesign(page, '?base=dark&marker=pink')
    const datePicker = await openPicker(page, '日期输入框', '选日期')
    await expect(datePicker.dialog).toHaveAttribute('data-paper', 'dark')
    await expect(datePicker.dialog).toHaveAttribute('data-marker', 'pink')
    expect(
      await datePicker.dialog.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      ),
    ).toBe('rgb(34, 33, 30)')
    expect(
      await datePicker.dialog
        .locator('.hd-page[data-at] .hd-day[aria-pressed="true"]')
        .evaluate(
          (element) => getComputedStyle(element, '::before').backgroundColor,
        ),
    ).toBe('rgb(237, 232, 220)')
    await closeDialog(datePicker.dialog, '取消')

    const timePicker = await openPicker(page, '时间输入框', '选时间')
    await expect(timePicker.dialog).toHaveAttribute('data-paper', 'dark')
    await expect(timePicker.dialog).toHaveAttribute('data-marker', 'pink')
    expect(
      await timePicker.dialog
        .locator('.hd-wheels')
        .evaluate(
          (element) => getComputedStyle(element, '::before').backgroundColor,
        ),
    ).toBe('rgb(229, 143, 170)')
    await closeDialog(timePicker.dialog, '取消')

    // 切到花期后，弹窗要自己带 data-mode（弹窗挂在 body 下，不继承页面容器）。
    const modeGroup = page
      .locator('#root [data-section="theme"]')
      .getByRole('radiogroup', { name: '模式' })
    await modeGroup.getByRole('radio', { name: '花期' }).click()
    await expect(page.locator('#root main')).toHaveAttribute(
      'data-mode',
      'flower',
    )
    await expect(page.locator('[data-flower-transition="old"]')).toHaveCount(
      0,
      { timeout: 8000 },
    )
    const flowerTime = await openPicker(page, '时间输入框', '选时间')
    await expect(flowerTime.dialog).toHaveAttribute('data-mode', 'flower')
    await expect(flowerTime.dialog).toHaveAttribute('data-paper', 'dark')
    expect(
      await flowerTime.dialog.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      ),
    ).toBe('rgb(42, 33, 36)')
    expect(
      await flowerTime.dialog
        .locator('.hd-wheels')
        .evaluate(
          (element) => getComputedStyle(element, '::before').backgroundColor,
        ),
    ).toBe('rgb(229, 143, 170)')
    await closeDialog(flowerTime.dialog, '取消')
  })

  test('360 宽加 125% 字号无横向溢出，每格 44 且数字和马克笔对齐', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await gotoDesign(page)
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    const datePicker = await openPicker(page, '日期输入框', '选日期')
    const dateCheck = await datePicker.dialog.evaluate((dialogElement) => {
      const sheetBody = dialogElement.querySelector<HTMLElement>(
        '.hd-sheet__body',
      )!
      const days = [
        ...dialogElement.querySelectorAll<HTMLElement>(
          '.hd-page[data-at] button.hd-day',
        ),
      ]
      return {
        documentOverflow:
          document.documentElement.scrollWidth > window.innerWidth + 1,
        sheetOverflow: dialogElement.scrollWidth > dialogElement.clientWidth + 1,
        bodyOverflow: sheetBody.scrollWidth > sheetBody.clientWidth + 1,
        daySizes: days.map((day) => {
          const rect = day.getBoundingClientRect()
          return { width: rect.width, height: rect.height }
        }),
      }
    })
    expect(dateCheck.documentOverflow).toBe(false)
    expect(dateCheck.sheetOverflow).toBe(false)
    expect(dateCheck.bodyOverflow).toBe(false)
    expect(dateCheck.daySizes.length).toBeGreaterThanOrEqual(28)
    for (const size of dateCheck.daySizes) {
      expect(size.width).toBeGreaterThanOrEqual(44)
      expect(size.height).toBeGreaterThanOrEqual(44)
    }
    await closeDialog(datePicker.dialog, '取消')

    const timePicker = await openPicker(page, '时间输入框', '选时间')
    const timeCheck = await timePicker.dialog.evaluate((dialogElement) => {
      const sheetBody = dialogElement.querySelector<HTMLElement>(
        '.hd-sheet__body',
      )!
      const wheels = dialogElement.querySelector<HTMLElement>('.hd-wheels')!
      const hourWheel = dialogElement.querySelector<HTMLElement>('.hd-wheel')!
      const cells = [...hourWheel.querySelectorAll<HTMLElement>(':scope > div')]
      const active = hourWheel.querySelector<HTMLElement>('[data-on]')!
      const colon = dialogElement.querySelector<HTMLElement>('.hd-wheels > b')!
      const wheelsRect = wheels.getBoundingClientRect()
      const activeRect = active.getBoundingClientRect()
      const colonRect = colon.getBoundingClientRect()
      return {
        documentOverflow:
          document.documentElement.scrollWidth > window.innerWidth + 1,
        sheetOverflow: dialogElement.scrollWidth > dialogElement.clientWidth + 1,
        bodyOverflow: sheetBody.scrollWidth > sheetBody.clientWidth + 1,
        cellHeights: cells.map((cell) => cell.getBoundingClientRect().height),
        wheelCenter: wheelsRect.top + wheelsRect.height / 2,
        activeCenter: activeRect.top + activeRect.height / 2,
        colonCenter: colonRect.top + colonRect.height / 2,
      }
    })
    expect(timeCheck.documentOverflow).toBe(false)
    expect(timeCheck.sheetOverflow).toBe(false)
    expect(timeCheck.bodyOverflow).toBe(false)
    for (const height of timeCheck.cellHeights) {
      expect(height).toBeCloseTo(44, 1)
    }
    expect(Math.abs(timeCheck.activeCenter - timeCheck.wheelCenter)).toBeLessThan(1)
    expect(Math.abs(timeCheck.colonCenter - timeCheck.wheelCenter)).toBeLessThan(1)
    await closeDialog(timePicker.dialog, '取消')
  })

  test('弹窗套弹窗：Esc 和下滑只关最上层，焦点回到打开它的按钮', async ({
    page,
  }) => {
    await gotoDesign(page)
    const openOuter = page.getByRole('button', {
      name: '查看弹窗效果',
      exact: true,
    })
    await openOuter.scrollIntoViewIfNeeded()
    await openOuter.click()
    const outer = page.locator('.hd-sheet').filter({ hasText: '编辑记录' })
    await waitSheetIn(outer)

    const dateTrigger = triggerFor(page, '弹窗里的日期')
    await dateTrigger.scrollIntoViewIfNeeded()
    await dateTrigger.click()
    const innerDate = page.getByRole('dialog', { name: '选日期' })
    await waitSheetIn(innerDate)
    await expect(outer).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(innerDate).toHaveCount(0)
    await expect(outer).toBeVisible()
    await expect(dateTrigger).toBeFocused()

    const timeTrigger = triggerFor(page, '弹窗里的时间')
    await timeTrigger.scrollIntoViewIfNeeded()
    await timeTrigger.click()
    const innerTime = page.getByRole('dialog', { name: '选时间' })
    await waitSheetIn(innerTime)
    await expect(outer).toBeVisible()
    await dragMouse(page, innerTime.locator('.hd-sheet__head'), 180)
    await expect(innerTime).toHaveCount(0)
    await expect(outer).toBeVisible()
    await expect(timeTrigger).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(outer).toHaveCount(0)
    await expect(openOuter).toBeFocused()
  })

  test('读屏名称和当前值正确', async ({ page }) => {
    await gotoDesign(page)
    const timeTrigger = triggerFor(page, '时间输入框')
    await expect(timeTrigger).toHaveAccessibleName('时间输入框：08:25')
    const { dialog } = await openPicker(page, '时间输入框', '选时间')
    await expect(
      dialog.getByRole('spinbutton', { name: '小时' }),
    ).toHaveAttribute('aria-valuenow', '8')
    await expect(
      dialog.getByRole('spinbutton', { name: '分钟' }),
    ).toHaveAttribute('aria-valuenow', '25')
    await expect(
      dialog.getByRole('group', { name: '常用时间' }),
    ).toBeVisible()
    await dialog.getByRole('button', { name: '18:00', exact: true }).click()
    await expect(
      dialog.getByRole('spinbutton', { name: '小时' }),
    ).toHaveAttribute('aria-valuenow', '18')
    await expect(
      dialog.getByRole('spinbutton', { name: '小时' }),
    ).toHaveAttribute('aria-valuetext', '18')
    await expect(
      dialog.getByRole('spinbutton', { name: '分钟' }),
    ).toHaveAttribute('aria-valuetext', '00')
    await closeDialog(dialog, '取消')

    const dateTrigger = triggerFor(page, '日期输入框')
    await expect(dateTrigger).toHaveAccessibleName(
      /^日期输入框：\d+月\d+日 周[一二三四五六日]$/,
    )
    const datePicker = await openPicker(page, '日期输入框', '选日期')
    await expect(
      datePicker.dialog.locator('.hd-page[data-at] .hd-day[aria-current="date"]'),
    ).toHaveAttribute('aria-current', 'date')
    await expect(
      datePicker.dialog.locator('.hd-page[data-at] .hd-day[aria-pressed="true"]'),
    ).toHaveAttribute('aria-pressed', 'true')
    await closeDialog(datePicker.dialog, '取消')
  })
})
