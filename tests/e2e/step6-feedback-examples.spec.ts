/// <reference lib="dom" />
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import {
  expectHomeAfterLeavingDesign,
  gotoDesign,
  gotoHarness,
  mockAdminSession,
} from './helpers.ts'

async function installPausedClock(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-10-20T08:00:00+08:00') })
}

async function openWithPausedClock(page: Page): Promise<void> {
  await installPausedClock(page)
  await gotoDesign(page)
  await page.clock.pauseAt(new Date('2026-10-20T09:00:00+08:00'))
}

async function openHarnessWithPausedClock(
  page: Page,
  scenario: string,
): Promise<void> {
  await installPausedClock(page)
  await gotoHarness(page, scenario)
  await page.clock.pauseAt(new Date('2026-10-20T09:00:00+08:00'))
}

function feedback(page: Page) {
  return page.locator('[data-section="feedback"]')
}

function toast(page: Page) {
  return page.locator('.hd-toast')
}

test.describe('反馈组件', () => {
  test('EmptyState：默认 sun-doodle 插画、可传插画、次要按钮可键盘点击且点击区 ≥44', async ({
    page,
  }) => {
    await gotoHarness(page, 'empty')
    const empties = page.locator('.hd-empty')
    await expect(empties).toHaveCount(2)
    const sunDoodle = readFileSync(
      new URL('../../src/design/assets/decor/sun-doodle.svg', import.meta.url),
      'utf8',
    )
    const sunPath = sunDoodle.match(/d="([^"]+)"/)?.[1] ?? ''
    expect(sunPath).not.toBe('')
    const info = await empties.evaluateAll((elements) =>
      elements.map((element) => {
        const svg = element.querySelector('svg')!
        const button = element.querySelector('button')!
        const rect = button.getBoundingClientRect()
        return {
          artClass: svg.getAttribute('class'),
          artHtml: svg.innerHTML,
          buttonClass: button.className,
          buttonWidth: rect.width,
          buttonHeight: rect.height,
        }
      }),
    )
    expect(info[0].artClass).toContain('hd-empty__art')
    expect(info[0].artHtml).toContain(sunPath)
    expect(info[0].artHtml).not.toBe(info[1].artHtml)
    expect(info[0].buttonClass).toContain('hd-btn--secondary')
    expect(info[0].buttonWidth).toBeGreaterThanOrEqual(44)
    expect(info[0].buttonHeight).toBeGreaterThanOrEqual(44)

    const add = page.getByRole('button', { name: '添加第一个习惯' })
    await add.click()
    expect(
      await page.evaluate(
        () => (window as unknown as { __emptyClicks: number }).__emptyClicks,
      ),
    ).toBe(1)
    await add.focus()
    await page.keyboard.press('Enter')
    expect(
      await page.evaluate(
        () => (window as unknown as { __emptyClicks: number }).__emptyClicks,
      ),
    ).toBe(2)
  })

  test('Skeleton：300ms 内完成不出现，超过 300ms 才出现，读屏有「正在加载」', async ({
    page,
  }) => {
    await openWithPausedClock(page)
    const section = feedback(page)
    const skeleton = section.locator('.hd-skeleton')

    await section
      .getByRole('button', { name: '很快加载完（不出现骨架）' })
      .click()
    await page.clock.runFor(1000)
    await expect(skeleton).toHaveCount(0)
    await expect(
      section.getByText('150ms 内完成，没有出现骨架屏'),
    ).toBeVisible()

    await section.evaluate((element) => {
      const state = window as unknown as {
        __skeletonCoexist?: boolean
        __skeletonObserver?: MutationObserver
      }
      state.__skeletonCoexist = false
      const check = (): void => {
        if (
          element.querySelector('.hd-skeleton') &&
          element.textContent?.includes('已加载完成')
        ) {
          state.__skeletonCoexist = true
        }
      }
      const observer = new MutationObserver(check)
      observer.observe(element, {
        childList: true,
        subtree: true,
        characterData: true,
      })
      state.__skeletonObserver = observer
    })
    await section
      .getByRole('button', { name: '加载较慢（出现骨架）' })
      .click()
    await page.clock.runFor(299)
    await expect(skeleton).toHaveCount(0)
    await page.clock.runFor(1)
    const skeletonStatus = section
      .getByRole('status')
      .filter({ hasText: '正在加载' })
    await expect(skeletonStatus).toBeVisible()
    await expect(skeletonStatus).toContainText('正在加载')
    await expect(skeleton).toHaveCount(3)
    await page.clock.runFor(599)
    await expect(skeleton).toHaveCount(3)
    await page.clock.runFor(1)
    await expect(skeleton).toHaveCount(0)
    await expect(section.getByText('已加载完成')).toBeVisible()
    expect(
      await page.evaluate(() => {
        const state = window as unknown as {
          __skeletonCoexist?: boolean
          __skeletonObserver?: MutationObserver
        }
        state.__skeletonObserver?.disconnect()
        return state.__skeletonCoexist
      }),
    ).toBe(false)
  })

  test('Skeleton 与 UndoToast 卸载时清理计时器', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript(() => {
      const active = new Map<number, number>()
      const originalSet = window.setTimeout
      const originalClear = window.clearTimeout
      window.setTimeout = ((
        handler: TimerHandler,
        timeout?: number,
        ...args: unknown[]
      ) => {
        const id = originalSet(
          () => {
            active.delete(id)
            if (typeof handler === 'function') handler(...args)
          },
          timeout,
        )
        active.set(id, timeout ?? 0)
        return id
      }) as typeof window.setTimeout
      window.clearTimeout = ((id?: number) => {
        if (id !== undefined) active.delete(id)
        return originalClear(id)
      }) as typeof window.clearTimeout
      ;(window as unknown as { __pendingDelays: () => number[] }).__pendingDelays =
        () => [...active.values()]
    })
    await gotoDesign(page)
    const section = feedback(page)
    await section
      .getByRole('button', { name: '加载较慢（出现骨架）' })
      .click()
    await expect
      .poll(() =>
        page.evaluate(() =>
          (
            window as unknown as { __pendingDelays: () => number[] }
          ).__pendingDelays().includes(300),
        ),
      )
      .toBe(true)
    await section.getByRole('button', { name: '删除一项' }).click()
    await expect
      .poll(() =>
        page.evaluate(() =>
          (
            window as unknown as { __pendingDelays: () => number[] }
          ).__pendingDelays().includes(5000),
        ),
      )
      .toBe(true)

    await page.evaluate(() => {
      window.history.pushState({}, '', '/left-design')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expectHomeAfterLeavingDesign(page)
    await expect(page.locator('canvas')).toHaveCount(0)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const delays = (
            window as unknown as { __pendingDelays: () => number[] }
          ).__pendingDelays()
          return delays.some((delay) => delay === 300 || delay === 900 || delay === 5000)
        }),
      )
      .toBe(false)
    expect(errors).toEqual([])
  })

  test('AlertBar：四种语气、图标、知道了按钮、role 与 data-tone、键盘与点击区', async ({
    page,
  }) => {
    await gotoDesign(page)
    const section = feedback(page)
    const error = section
      .getByRole('alert')
      .filter({ hasText: '保存失败，请检查网络后重试' })
    await expect(error).toHaveCount(1)
    await expect(error).not.toHaveAttribute('data-tone')
    await expect(error.locator('svg')).toHaveCount(1)

    for (const [tone, text] of [
      ['warning', '本月还没有导出备份'],
      ['info', '每天 07:30 发送今日汇总'],
      ['success', '已保存到本地'],
    ] as const) {
      const bar = section.getByRole('status').filter({ hasText: text })
      await expect(bar).toHaveCount(1)
      await expect(bar).toHaveAttribute('data-tone', tone)
      await expect(bar.locator('svg')).toHaveCount(1)
      const button = bar.getByRole('button', { name: '知道了' })
      const rect = await button.boundingBox()
      expect(rect!.width).toBeGreaterThanOrEqual(44)
      expect(rect!.height).toBeGreaterThanOrEqual(44)
    }

    const warning = section
      .getByRole('status')
      .filter({ hasText: '本月还没有导出备份' })
    await warning.getByRole('button', { name: '知道了' }).click()
    await expect(warning).toHaveCount(0)
    await expect(section.locator('.hd-alert')).toHaveCount(3)

    await section
      .getByRole('button', { name: '重新显示警告条' })
      .click()
    await expect(section.locator('.hd-alert')).toHaveCount(4)

    const errorDismiss = section
      .getByRole('alert')
      .filter({ hasText: '保存失败，请检查网络后重试' })
      .getByRole('button', { name: '知道了' })
    await errorDismiss.focus()
    await page.keyboard.press('Enter')
    await expect(section.locator('.hd-alert')).toHaveCount(3)
  })

  test('UndoToast：5 秒后消失、悬停/聚焦/按住暂停、剩余时间正确扣减、连续删除只留最新、撤销、键盘与点击区', async ({
    page,
  }) => {
    await openWithPausedClock(page)
    const section = feedback(page)
    const deleteButton = section.getByRole('button', { name: '删除一项' })

    await deleteButton.click()
    const current = toast(page)
    await expect(current).toHaveCount(1)
    await expect(current).toHaveAttribute('role', 'status')
    await expect(current).toContainText('已删除 · 撤销')
    const undo = current.getByRole('button', { name: '撤销' })
    const box = await undo.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)
    await page.clock.runFor(4999)
    await expect(current).toHaveCount(1)
    await page.clock.runFor(1)
    await expect(current).toHaveCount(0)

    // 鼠标悬停暂停，恢复后只剩余下时间
    await deleteButton.click()
    await expect(current).toHaveCount(1)
    await page.clock.runFor(2000)
    await current.hover()
    await page.clock.runFor(6000)
    await expect(current).toHaveCount(1)
    await page.mouse.move(5, 5)
    await page.clock.runFor(2999)
    await expect(current).toHaveCount(1)
    await page.clock.runFor(1)
    await expect(current).toHaveCount(0)

    // 键盘焦点暂停，且撤销可用键盘触发
    await deleteButton.click()
    await expect(current).toHaveCount(1)
    const focusedUndo = current.getByRole('button', { name: '撤销' })
    await focusedUndo.focus()
    await page.clock.runFor(6000)
    await expect(current).toHaveCount(1)
    await focusedUndo.press('Enter')
    await expect(current).toHaveCount(0)

    // 手指按住暂停
    await deleteButton.click()
    await expect(current).toHaveCount(1)
    await current.evaluate((element) => {
      element.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerType: 'touch',
          pointerId: 88,
        }),
      )
    })
    await page.clock.runFor(6000)
    await expect(current).toHaveCount(1)
    await current.evaluate((element) => {
      element.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          pointerType: 'touch',
          pointerId: 88,
        }),
      )
    })
    await page.clock.runFor(4999)
    await expect(current).toHaveCount(1)
    await page.clock.runFor(1)
    await expect(current).toHaveCount(0)

    // 连续删除只显示最新一条，并按新一条重新计时
    await deleteButton.click()
    await page.clock.runFor(2000)
    await deleteButton.click()
    await expect(current).toHaveCount(1)
    await page.clock.runFor(4999)
    await expect(current).toHaveCount(1)
    await page.clock.runFor(1)
    await expect(current).toHaveCount(0)
  })

  test('UndoToast：换成新的一条时保留悬停、按住、聚焦的暂停状态', async ({
    page,
  }) => {
    await openWithPausedClock(page)
    const section = feedback(page)
    const deleteButton = section.getByRole('button', { name: '删除一项' })
    const current = toast(page)
    const clickDeleteWithoutMoving = (): Promise<void> =>
      page.evaluate(() => {
        const root = document.querySelector('[data-section="feedback"]')
        const button = [...(root?.querySelectorAll('button') ?? [])].find(
          (item) =>
            item.querySelector('.hd-btn__label')?.textContent?.trim() ===
            '删除一项',
        )
        if (!(button instanceof HTMLButtonElement)) {
          throw new Error('missing delete button')
        }
        button.click()
      })

    // 悬停中换成新的一条
    await deleteButton.click()
    await expect(current).toHaveCount(1)
    await current.hover()
    await page.clock.runFor(1000)
    await clickDeleteWithoutMoving()
    await page.clock.runFor(6000)
    await expect(current).toHaveCount(1)
    await page.mouse.move(5, 5)
    await page.clock.runFor(4999)
    await expect(current).toHaveCount(1)
    await page.clock.runFor(1)
    await expect(current).toHaveCount(0)

    // 聚焦中换成新的一条
    await deleteButton.click()
    await expect(current).toHaveCount(1)
    const focusedUndo = current.getByRole('button', { name: '撤销' })
    await focusedUndo.focus()
    await page.clock.runFor(1000)
    await clickDeleteWithoutMoving()
    await page.clock.runFor(6000)
    await expect(current).toHaveCount(1)
    await expect(focusedUndo).toBeFocused()
    await focusedUndo.press('Enter')
    await expect(current).toHaveCount(0)

    // 按住中换成新的一条
    await deleteButton.click()
    await expect(current).toHaveCount(1)
    await current.evaluate((element) => {
      element.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerType: 'touch',
          pointerId: 89,
        }),
      )
    })
    await page.clock.runFor(1000)
    await clickDeleteWithoutMoving()
    await page.clock.runFor(6000)
    await expect(current).toHaveCount(1)
    await current.evaluate((element) => {
      element.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          pointerType: 'touch',
          pointerId: 89,
        }),
      )
    })
    await page.clock.runFor(4999)
    await expect(current).toHaveCount(1)
    await page.clock.runFor(1)
    await expect(current).toHaveCount(0)
  })

  test('UndoToast：新的一条会确认上一条，撤销不确认，超时确认当前条', async ({
    page,
  }) => {
    await openHarnessWithPausedClock(page, 'toast')
    const current = toast(page)
    const readToast = () =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __toast: {
                confirmed: number[]
                undone: number
                dismissed: number[]
              }
            }
          ).__toast,
      )
    await page.getByRole('button', { name: '新的一条' }).click()
    await expect(current).toContainText('已删除 1')
    await page.clock.runFor(2000)
    await page.getByRole('button', { name: '新的一条' }).click()
    await expect(current).toContainText('已删除 2')
    expect((await readToast()).confirmed).toEqual([1])
    await page.clock.runFor(5000)
    await expect(current).toHaveCount(0)
    expect((await readToast()).confirmed).toEqual([1, 2])
    expect((await readToast()).dismissed).toEqual([2])

    await page.getByRole('button', { name: '新的一条' }).click()
    await expect(current).toContainText('已删除 3')
    await current.getByRole('button', { name: '撤销' }).click()
    await expect(current).toHaveCount(0)
    const afterUndo = await readToast()
    expect(afterUndo.undone).toBe(1)
    expect(afterUndo.confirmed).toEqual([1, 2])
    expect(afterUndo.dismissed).toEqual([2, 3])
  })

  test('OfflineBar：跟随浏览器联网状态，也可手动演示', async ({ page }) => {
    await gotoDesign(page)
    const section = feedback(page)
    const offline = section.locator('.hd-offline')
    await expect(offline).toHaveCount(0)

    await page.context().setOffline(true)
    await expect(offline).toBeVisible()
    await expect(offline).toContainText('网络已断开，暂时不能修改')
    await expect(section.getByRole('status').filter({ hasText: '网络已断开，暂时不能修改' })).toHaveCount(1)
    await page.context().setOffline(false)
    await expect(offline).toHaveCount(0)

    await section.getByRole('button', { name: '手动演示离线' }).click()
    await expect(offline).toBeVisible()
    await page.context().setOffline(true)
    await expect
      .poll(() => page.evaluate(() => navigator.onLine))
      .toBe(false)
    await expect(offline).toBeVisible()
    await section.getByRole('button', { name: '恢复联网演示' }).click()
    await expect(offline).toBeVisible()
    await page.context().setOffline(false)
    await expect(offline).toHaveCount(0)
  })

  test('OfflineBar：卸载后清理 online 和 offline 监听', async ({ page }) => {
    await page.addInitScript(() => {
      const listeners = new Map<
        string,
        Set<EventListenerOrEventListenerObject>
      >()
      const add = window.addEventListener
      const remove = window.removeEventListener
      window.addEventListener = ((
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ) => {
        if ((type === 'online' || type === 'offline') && listener) {
          const set = listeners.get(type) ?? new Set()
          set.add(listener)
          listeners.set(type, set)
        }
        Reflect.apply(add, window, [type, listener, options])
      }) as typeof window.addEventListener
      window.removeEventListener = ((
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | EventListenerOptions,
      ) => {
        if ((type === 'online' || type === 'offline') && listener) {
          listeners.get(type)?.delete(listener)
        }
        Reflect.apply(remove, window, [type, listener, options])
      }) as typeof window.removeEventListener
      ;(window as unknown as { __netListeners: () => Record<string, number> }).__netListeners =
        () => ({
          online: listeners.get('online')?.size ?? 0,
          offline: listeners.get('offline')?.size ?? 0,
        })
    })
    const read = () =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __netListeners: () => Record<string, number>
            }
          ).__netListeners(),
      )
    // 先直接打开今天页量一次：今天页自己也听联网、断网，作为后面对照的基准。
    await mockAdminSession(page)
    await page.goto('/')
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    const todayListeners = await read()
    expect(todayListeners.online).toBeGreaterThanOrEqual(1)
    expect(todayListeners.offline).toBeGreaterThanOrEqual(1)

    await gotoDesign(page)
    // 不写死数字，跟前面量过的今天页比：今天页有外框、首页和习惯同步的监听，
    // 展示页没有外框，但今日记录里两份备注各多一个 online 重试监听；
    // 一直在的 PeriodSessionSync 两边都有。清理没做干净时这里会多出来。
    const designListeners = await read()
    expect(designListeners.online).toBe(todayListeners.online - 2)
    expect(designListeners.offline).toBe(todayListeners.offline - 1)
    await page.evaluate(() => {
      window.history.pushState({}, '', '/left-design')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expectHomeAfterLeavingDesign(page)
    await expect(page.locator('canvas')).toHaveCount(0)
    // 离开展示页后和直接打开今天页一样多；展示页的没清理会多出来。
    expect(await read()).toEqual(todayListeners)
    await expect(page.locator('.hd-offline')).toHaveCount(0)
  })

  test('展示页不显示测试用的计数文字', async ({ page }) => {
    await gotoDesign(page)
    await expect(
      page.getByText(
        /已点击按钮|已确认 \d+ 条|已撤销 \d+ 条|整行点击 \d+ 次|编辑 \d+ 次|删除 \d+ 次/,
      ),
    ).toHaveCount(0)
  })

  test('ErrorState：说明原因 + 重试次要按钮，可键盘重试且点击区 ≥44', async ({
    page,
  }) => {
    await gotoDesign(page)
    const section = feedback(page)
    const errorState = section.locator('.hd-empty[role="alert"]')
    await expect(errorState).toContainText('加载失败，请检查网络后重试')
    const retry = errorState.getByRole('button', { name: '重试' })
    await expect(retry).toHaveClass(/hd-btn--secondary/)
    const box = await retry.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)
    await retry.click()
    await expect(section.getByText('第 1 次重试仍未成功，请稍后再试')).toBeVisible()
    await retry.focus()
    await page.keyboard.press('Enter')
    await expect(section.getByText('第 2 次重试仍未成功，请稍后再试')).toBeVisible()
  })

  test('反馈组件在减少动态效果下没有动画', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoDesign(page)
    const section = feedback(page)
    await section.getByRole('button', { name: '删除一项' }).click()
    await expect(toast(page)).toBeVisible()
    const styles = await page.evaluate(() => {
      const toastElement = document.querySelector('.hd-toast')!
      const button = document.querySelector('.hd-toast .hd-btn')!
      return {
        toastAnimation: getComputedStyle(toastElement).animationName,
        buttonTransition: getComputedStyle(button).transitionDuration,
        emptyButtonTransition: getComputedStyle(
          document.querySelector('.hd-empty .hd-btn')!,
        ).transitionDuration,
        running: document
          .getAnimations()
          .filter((animation) => animation.playState === 'running').length,
      }
    })
    expect(styles.toastAnimation).toBe('none')
    expect(styles.buttonTransition).toBe('0s')
    expect(styles.emptyButtonTransition).toBe('0s')
    expect(styles.running).toBe(0)
  })
})

test.describe('示例', () => {
  test('月视图：7 列 5 行、放假笔迹跨周、画法和颜色切换生效、点击选中', async ({
    page,
  }) => {
    await gotoDesign(page)
    const month = page.locator('[data-example="month"]')
    await expect(month.getByText('示例数据')).toBeVisible()
    const weeks = month.locator('.hd-week')
    await expect(weeks).toHaveCount(5)
    for (let index = 0; index < 5; index += 1) {
      await expect(weeks.nth(index).locator('.hd-cell')).toHaveCount(7)
    }
    await expect(month.locator('button.hd-cell')).toHaveCount(31)
    await expect(month.locator('.hd-weekno')).toHaveCount(5)
    for (const week of ['40', '41', '42', '43', '44']) {
      await expect(
        month.locator(`.hd-weekno[aria-label="第 ${week} 周"]`),
      ).toHaveText(week)
    }

    const holidayCells = month.locator('button.hd-cell[data-holiday="wide"]')
    await expect(holidayCells).toHaveCount(7)
    const firstHl = weeks.nth(0).locator('.hd-hl')
    const secondHl = weeks.nth(1).locator('.hd-hl')
    await expect(firstHl).toHaveAttribute('data-ink', 'green')
    await expect(secondHl).toHaveAttribute('data-ink', 'green')
    expect(
      await firstHl.evaluate((el) => ({
        from: el.style.getPropertyValue('--hd-from'),
        days: el.style.getPropertyValue('--hd-days'),
      })),
    ).toEqual({ from: '3', days: '4' })
    expect(
      await secondHl.evaluate((el) => ({
        from: el.style.getPropertyValue('--hd-from'),
        days: el.style.getPropertyValue('--hd-days'),
      })),
    ).toEqual({ from: '0', days: '3' })
    const widePath = await firstHl.locator('.hd-hl__ink').getAttribute('d')
    expect(widePath).toBeTruthy()

    await month.getByRole('radio', { name: '细笔' }).click()
    await expect(month.locator('button.hd-cell[data-holiday="thin"]')).toHaveCount(7)
    const thinPath = await firstHl.locator('.hd-hl__ink').getAttribute('d')
    expect(thinPath).not.toBe(widePath)

    const colorGroup = month.getByRole('radiogroup', { name: '放假笔迹颜色' })
    await expect(colorGroup.getByRole('radio')).toHaveCount(5)
    await colorGroup.getByRole('radio', { name: '蓝' }).click()
    await expect(firstHl).toHaveAttribute('data-ink', 'blue')
    await expect(secondHl).toHaveAttribute('data-ink', 'blue')

    const oct15 = month.getByRole('button', { name: /2026年10月15日/ })
    await oct15.click()
    await expect(oct15).toHaveAttribute('data-selected', '')
    const oct6 = month.getByRole('button', { name: /2026年10月6日/ })
    await expect(oct6).not.toHaveAttribute('data-selected')
  })

  test('月视图：放假笔迹跨周时上一行冲出右边、下一行从左边冲进来', async ({
    page,
  }) => {
    await gotoDesign(page)
    const month = page.locator('[data-example="month"]')
    const weeks = month.locator('.hd-week')
    const first = await weeks
      .nth(0)
      .locator('.hd-hl .hd-hl__ink')
      .evaluate((path) => {
        const svg = path.closest('svg') as SVGSVGElement
        const box = (path as SVGGraphicsElement).getBBox()
        return {
          left: box.x,
          right: box.x + box.width,
          width: svg.viewBox.baseVal.width,
          overflow: getComputedStyle(svg).overflow,
        }
    })
    expect(first.overflow).toBe('visible')
    expect(first.right).toBeGreaterThan(first.width + 8)
    const second = await weeks
      .nth(1)
      .locator('.hd-hl .hd-hl__ink')
      .evaluate((path) => {
        const svg = path.closest('svg') as SVGSVGElement
        const box = (path as SVGGraphicsElement).getBBox()
        return {
          left: box.x,
          right: box.x + box.width,
          width: svg.viewBox.baseVal.width,
          overflow: getComputedStyle(svg).overflow,
        }
    })
    expect(second.overflow).toBe('visible')
    expect(second.left).toBeLessThan(-3)
  })

  test('月视图：日期按钮 aria-label 写清日期、放假、调休上班和当天事项数量', async ({
    page,
  }) => {
    await gotoDesign(page)
    const month = page.locator('[data-example="month"]')
    await expect(
      month.getByRole('button', {
        name: '2026年10月1日 周四，国庆节放假，第 1 天，共 7 天，当天 0 项日程',
      }),
    ).toHaveCount(1)
    await expect(
      month.getByRole('button', {
        name: '2026年10月7日 周三，国庆节放假，第 7 天，共 7 天，当天 0 项日程',
      }),
    ).toHaveCount(1)
    const adjusted = month.getByRole('button', {
      name: '2026年10月10日 周六，调休上班，当天 3 项日程',
    })
    await expect(adjusted).toHaveCount(1)
    await expect(adjusted).not.toHaveAttribute('data-holiday')
    await expect(adjusted.locator('.hd-cell__lunar')).toHaveText('九月')
    const today = month.getByRole('button', {
      name: '2026年10月14日 周三，今天，当天 1 项日程',
    })
    await expect(today).toHaveAttribute('aria-current', 'date')
    await expect(today.locator('.hd-cell__num .hd-cell__circle')).toHaveCount(1)
    const circleInfo = await today.evaluate((element) => {
      const num = element.querySelector('.hd-cell__num')!
      const circle = num.querySelector('.hd-cell__circle')!
      const lunar = element.querySelector('.hd-cell__lunar')!
      const numRect = num.getBoundingClientRect()
      const circleRect = circle.getBoundingClientRect()
      const lunarRect = lunar.getBoundingClientRect()
      return {
        numCenterY: numRect.top + numRect.height / 2,
        circleCenterY: circleRect.top + circleRect.height / 2,
        lunarTop: lunarRect.top,
      }
    })
    expect(
      Math.abs(circleInfo.circleCenterY - circleInfo.numCenterY),
    ).toBeLessThanOrEqual(1)
    expect(circleInfo.circleCenterY).toBeLessThan(circleInfo.lunarTop)

    const holidaySeed = month.getByRole('button', {
      name: /2026年10月5日 周一，国庆节放假/,
    })
    await expect(holidaySeed).toHaveAttribute('data-holiday', 'wide')
    await expect(holidaySeed.locator('.hd-flower--pink')).toHaveCount(1)
    for (const day of [4, 5, 6, 7, 8, 9]) {
      await expect(
        month
          .locator(`button[aria-label*="10月${day}日"]`)
          .locator('.hd-cell__flower'),
      ).toHaveCount(1)
    }
    await expect(month.getByRole('button', { name: /2026年10月14日/ }).locator('.hd-flower')).toHaveCount(0)

    const special = month.locator('.hd-cell__lunar[data-special]')
    const labels = await special.allTextContents()
    expect(labels.sort()).toEqual(['寒露', '国庆节', '重阳节', '霜降'].sort())
    await expect(month.locator('button[aria-label*="10月8日"] .hd-cell__lunar')).toHaveText('寒露')
    await expect(month.locator('button[aria-label*="10月18日"] .hd-cell__lunar')).toHaveText('重阳节')
    await expect(month.locator('button[aria-label*="10月23日"] .hd-cell__lunar')).toHaveText('霜降')
    const oct1Lunar = month.locator(
      'button[aria-label*="10月1日"] .hd-cell__lunar',
    )
    await expect(oct1Lunar).toHaveText('国庆节')
    await expect(oct1Lunar).toHaveAttribute('data-special', '')
    expect(
      await oct1Lunar.evaluate((element) => getComputedStyle(element).fontWeight),
    ).toBe('700')
    await expect(month.locator('button[aria-label*="10月31日"] .hd-cell__lunar')).toHaveText('廿二')
  })

  test('月视图：色条最多 2 条、+N、截止 ⚠、今天圈、选中框、经期小花', async ({
    page,
  }) => {
    await gotoDesign(page)
    const month = page.locator('[data-example="month"]')
    const oct10 = month.getByRole('button', { name: /2026年10月10日/ })
    await expect(oct10.locator('.hd-bar')).toHaveCount(2)
    await expect(oct10.locator('.hd-cell__more')).toHaveText('+1')
    const oct6 = month.getByRole('button', { name: /2026年10月6日/ })
    await expect(oct6).toHaveAttribute('data-selected', '')
    await expect(oct6.locator('.hd-bar svg')).toHaveCount(1)
    await expect(oct6.locator('.hd-bar')).toHaveAttribute('data-cat', 'orange')
    await expect(oct6.locator('.hd-flower--pink')).toHaveCount(1)
    await expect(month.locator('button[aria-label*="10月8日"] .hd-bar svg')).toHaveCount(0)
    const oct23Bar = month.locator('button[aria-label*="10月23日"] .hd-bar')
    await expect(oct23Bar).toContainText('交论文')
    await expect(month.locator('.hd-bar').filter({ hasText: '截止：' })).toHaveCount(0)
    await expect(month.locator('.hd-cell__flower')).toHaveCount(6)
  })

  test('月视图在 360 宽加 125% 字号下不溢出', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await gotoDesign(page)
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await page.waitForTimeout(80)
    const metrics = await page.evaluate(() => {
      const month = document.querySelector<HTMLElement>('[data-example="month"]')!
      const monthRect = month.getBoundingClientRect()
      const cells = [...month.querySelectorAll<HTMLElement>('.hd-cell')]
      return {
        pageScrollWidth: document.documentElement.scrollWidth,
        pageClientWidth: document.documentElement.clientWidth,
        bodyScrollWidth: document.body.scrollWidth,
        monthScrollWidth: month.scrollWidth,
        monthClientWidth: month.clientWidth,
        monthRight: monthRect.right,
        overflowingCells: cells
          .filter((cell) => {
            const rect = cell.getBoundingClientRect()
            return (
              rect.left < monthRect.left - 1 ||
              rect.right > monthRect.right + 1 ||
              cell.scrollWidth > cell.clientWidth + 1
            )
          })
          .map((cell) => cell.textContent),
      }
    })
    expect(metrics.pageScrollWidth).toBeLessThanOrEqual(metrics.pageClientWidth)
    expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.pageClientWidth)
    expect(metrics.monthScrollWidth).toBeLessThanOrEqual(metrics.monthClientWidth + 1)
    expect(metrics.overflowingCells).toEqual([])
  })

  test('示例遵守最多 2 处高亮、1 个主要按钮；今天安排与打卡列表可交互', async ({
    page,
  }) => {
    await gotoDesign(page)
    const section = page.locator('[data-section="examples"]')
    expect(await section.locator('.hd-marker').count()).toBeLessThanOrEqual(2)
    expect(await section.locator('.hd-btn--primary').count()).toBeLessThanOrEqual(1)
    await expect(section.getByRole('heading', { name: '今天页的一组安排' })).toBeVisible()
    await expect(section.locator('.hd-row')).toHaveCount(8)

    const check = section.getByRole('checkbox', { name: '喝八杯水' })
    await expect(check).toHaveAttribute('aria-checked', 'false')
    await check.click()
    await expect(check).toHaveAttribute('aria-checked', 'true')
    const row = section.locator('.hd-row').filter({ hasText: '喝八杯水' })
    await expect(row).toHaveAttribute('data-done', '')
    const decoration = await row
      .locator('.hd-row__title')
      .evaluate((element) => getComputedStyle(element).textDecorationLine)
    expect(decoration).toContain('line-through')
    await check.focus()
    await page.keyboard.press('Space')
    await expect(check).toHaveAttribute('aria-checked', 'false')
    await expect(row).not.toHaveAttribute('data-done')
  })
})
