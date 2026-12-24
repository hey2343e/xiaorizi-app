/// <reference lib="dom" />
import { gotoDesign, gotoHarness } from './helpers.ts'
import { expect, test, type Page } from '@playwright/test'

async function openSheet(page: Page, name = '查看弹窗效果') {
  const button = page.getByRole('button', { name, exact: true })
  await button.scrollIntoViewIfNeeded()
  await button.click()
  const dialog = page.getByRole('dialog', { name: '编辑记录' })
  await expect(dialog).toBeVisible()
  await expect
    .poll(() =>
      page
        .locator('.hd-sheet')
        .evaluate((el) => el.style.getPropertyValue('--hd-drag')),
    )
    .toBe('0px')
  await page.locator('.hd-sheet').evaluate(async (el) => {
    await Promise.all(
      el.getAnimations().map((animation) => animation.finished.catch(() => {})),
    )
  })
  return { button, dialog }
}

async function sheetClosed(page: Page) {
  await expect(page.locator('.hd-sheet')).toHaveCount(0)
  await expect(page.locator('.hd-scrim')).toHaveCount(0)
}

async function swipeHarnessRow(page: Page, dx: number, pointerId = 41) {
  await page.evaluate(
    ({ dx, pointerId }) => {
      const row = document.querySelector('[data-swipe-row]')
      if (!row) throw new Error('missing swipe row')
      const foreground = row.children[1] as HTMLElement
      const rect = foreground.getBoundingClientRect()
      const startX = rect.left + rect.width * 0.8
      const y = rect.top + rect.height / 2
      const fire = (type: string, x: number) => {
        foreground.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId,
            pointerType: 'touch',
            isPrimary: true,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
            clientX: x,
            clientY: y,
          }),
        )
      }
      fire('pointerdown', startX)
      fire('pointermove', startX + dx / 2)
      fire('pointermove', startX + dx)
      fire('pointerup', startX + dx)
    },
    { dx, pointerId },
  )
}

test.describe('底部弹窗修复', () => {
  test('textarea 滚到中间时下滑不关闭、不开始拖动', async ({ page }) => {
    await gotoDesign(page)
    await openSheet(page)
    const sheet = page.locator('.hd-sheet')
    const textarea = page.locator('#sheet-long-note')
    await textarea.scrollIntoViewIfNeeded()
    const scrolled = await textarea.evaluate((el) => {
      el.scrollTop = 80
      return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }
    })
    expect(scrolled.scrollHeight).toBeGreaterThan(scrolled.clientHeight)
    expect(scrolled.scrollTop).toBeGreaterThan(0)

    await page.evaluate(() => {
      const area = document.querySelector('#sheet-long-note')!
      const rect = area.getBoundingClientRect()
      const x = rect.left + rect.width / 2
      const y = rect.top + rect.height / 2
      const makeEvent = (type: string, clientY: number) => {
        const event = new Event(type, { bubbles: true, cancelable: true })
        const touch = {
          identifier: 51,
          target: area,
          clientX: x,
          clientY,
          pageX: x,
          pageY: clientY,
        }
        Object.defineProperty(event, 'touches', {
          value: type === 'touchend' || type === 'touchcancel' ? [] : [touch],
        })
        Object.defineProperty(event, 'changedTouches', { value: [touch] })
        Object.defineProperty(event, 'targetTouches', {
          value: type === 'touchend' || type === 'touchcancel' ? [] : [touch],
        })
        return event
      }
      area.dispatchEvent(makeEvent('touchstart', y))
      for (let dy = 20; dy <= 200; dy += 20) {
        area.dispatchEvent(makeEvent('touchmove', y + dy))
      }
      area.dispatchEvent(makeEvent('touchend', y + 200))
    })
    await page.waitForTimeout(80)
    await expect(sheet).toBeVisible()
    expect(await sheet.evaluate((el) => el.hasAttribute('data-dragging'))).toBe(
      false,
    )
    expect(
      await sheet.evaluate((el) => el.style.getPropertyValue('--hd-drag')),
    ).toBe('0px')
    expect(await textarea.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  })

  test('下滑松手关闭时保留 --hd-drag，重新打开归零；拖动时加 data-dragging', async ({
    page,
  }) => {
    await gotoDesign(page)
    await openSheet(page)
    const sheet = page.locator('.hd-sheet')
    const grip = await page.locator('.hd-sheet__grip').boundingBox()

    await page.evaluate(() => {
      const element = document.querySelector('.hd-sheet')!
      const trace: { drag: string; state: string | null; connected: boolean }[] = []
      const snap = () => {
        trace.push({
          drag: (element as HTMLElement).style.getPropertyValue('--hd-drag'),
          state: element.getAttribute('data-state'),
          connected: element.isConnected,
        })
      }
      ;(window as unknown as Record<string, unknown>).__dragTrace = trace
      snap()
      const observer = new MutationObserver(snap)
      observer.observe(element, {
        attributes: true,
        attributeFilter: ['style', 'data-state'],
      })
      ;(window as unknown as Record<string, unknown>).__dragObserver = observer
    })

    await page.mouse.move(grip!.x + grip!.width / 2, grip!.y + grip!.height / 2)
    await page.mouse.down()
    await page.mouse.move(
      grip!.x + grip!.width / 2,
      grip!.y + grip!.height / 2 + 240,
      { steps: 12 },
    )
    await expect(sheet).toHaveAttribute('data-dragging', '')
    await page.mouse.up()
    await sheetClosed(page)

    const trace = await page.evaluate(() => {
      const record = window as unknown as {
        __dragTrace: { drag: string; state: string | null; connected: boolean }[]
        __dragObserver: MutationObserver
      }
      record.__dragObserver.disconnect()
      return record.__dragTrace
    })
    const closedSnapshots = trace.filter(
      (item) => item.connected && item.state === 'closed',
    )
    expect(closedSnapshots.length).toBeGreaterThan(0)
    for (const snapshot of closedSnapshots) {
      expect(Number.parseFloat(snapshot.drag)).toBeGreaterThan(0)
    }

    await openSheet(page)
    await expect
      .poll(() =>
        page
          .locator('.hd-sheet')
          .evaluate((el) => el.style.getPropertyValue('--hd-drag')),
      )
      .toBe('0px')
  })

  test('父组件拒绝关闭时归零弹回并去掉 data-dragging', async ({ page }) => {
    await gotoHarness(page, 'sheet-reject')
    const sheet = page.locator('.hd-sheet')
    await expect(sheet).toBeVisible()
    await sheet.evaluate(async (el) => {
      await Promise.all(
        el.getAnimations().map((animation) => animation.finished.catch(() => {})),
      )
    })
    const grip = await page.locator('.hd-sheet__grip').boundingBox()
    await page.mouse.move(grip!.x + grip!.width / 2, grip!.y + grip!.height / 2)
    await page.mouse.down()
    await page.mouse.move(
      grip!.x + grip!.width / 2,
      grip!.y + grip!.height / 2 + 180,
      { steps: 8 },
    )
    await expect(sheet).toHaveAttribute('data-dragging', '')
    await page.mouse.up()
    await expect
      .poll(() => sheet.evaluate((el) => el.style.getPropertyValue('--hd-drag')))
      .toBe('0px')
    await expect(sheet).not.toHaveAttribute('data-dragging')
    await expect(sheet).toBeVisible()
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __rejectCount: number }).__rejectCount,
      ),
    ).toBeGreaterThan(0)
  })

  test('桌面鼠标在输入框里拖选文字不触发下滑关闭', async ({ page }) => {
    await gotoDesign(page)
    await openSheet(page)
    const sheet = page.locator('.hd-sheet')
    const input = page.getByLabel('记录标题', { exact: true })
    await input.fill('拖选这段文字不应该关闭弹窗')
    const box = await input.boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.move(box!.x + box!.width - 40, box!.y + box!.height / 2)
    await page.mouse.down()
    await page.mouse.move(box!.x + box!.width - 80, box!.y + box!.height / 2)
    await page.mouse.move(box!.x + box!.width - 80, box!.y + box!.height / 2 + 220, {
      steps: 10,
    })
    await page.mouse.up()
    await page.waitForTimeout(80)
    await expect(sheet).toBeVisible()
    expect(await sheet.evaluate((el) => el.hasAttribute('data-dragging'))).toBe(
      false,
    )
    expect(
      await sheet.evaluate((el) => el.style.getPropertyValue('--hd-drag')),
    ).toBe('0px')
  })

  test('双指放大（visualViewport.scale ≠ 1）时不计算键盘高度', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const listeners = new Map<string, Set<(event: Event) => void>>()
      const mock = {
        height: window.innerHeight,
        offsetTop: 0,
        width: 390,
        scale: 1,
        addEventListener(type: string, listener: (event: Event) => void) {
          const set = listeners.get(type) ?? new Set()
          set.add(listener)
          listeners.set(type, set)
        },
        removeEventListener(type: string, listener: (event: Event) => void) {
          listeners.get(type)?.delete(listener)
        },
      }
      Object.defineProperty(window, 'visualViewport', {
        configurable: true,
        get: () => mock,
      })
      ;(window as unknown as Record<string, unknown>).__setViewport = (
        scale: number,
        shrink: number,
      ) => {
        mock.scale = scale
        mock.height = window.innerHeight - shrink
        for (const listener of listeners.get('resize') ?? []) {
          listener(new Event('resize'))
        }
      }
    })
    await gotoDesign(page)
    await openSheet(page)
    const sheet = page.locator('.hd-sheet')
    await page.evaluate(() =>
      (
        window as unknown as {
          __setViewport: (scale: number, shrink: number) => void
        }
      ).__setViewport(2, 300),
    )
    await expect
      .poll(() =>
        sheet.evaluate((el) => el.style.getPropertyValue('--hd-keyboard')),
      )
      .toBe('0px')
    await page.evaluate(() =>
      (
        window as unknown as {
          __setViewport: (scale: number, shrink: number) => void
        }
      ).__setViewport(1, 300),
    )
    await expect
      .poll(() =>
        sheet.evaluate((el) => el.style.getPropertyValue('--hd-keyboard')),
      )
      .toBe('300px')
  })

  test('标题区一指拖动时第二指落下：取消拖动并弹回，这次手势不关闭', async ({
    page,
  }) => {
    await gotoDesign(page)
    await openSheet(page)
    const sheet = page.locator('.hd-sheet')
    const headBox = await page.locator('.hd-sheet__head').boundingBox()
    expect(headBox).not.toBeNull()
    await page.evaluate(
      ({ x, y }) => {
        const head = document.querySelector('.hd-sheet__head')!
        const makeTouch = (id: number, clientY: number) => ({
          identifier: id,
          target: head,
          clientX: x,
          clientY,
          pageX: x,
          pageY: clientY,
        })
        const fire = (
          type: string,
          active: Record<string, unknown>[],
          changed: Record<string, unknown>[],
        ): void => {
          const event = new Event(type, { bubbles: true, cancelable: true })
          Object.defineProperty(event, 'touches', { value: active })
          Object.defineProperty(event, 'targetTouches', { value: active })
          Object.defineProperty(event, 'changedTouches', { value: changed })
          head.dispatchEvent(event)
        }
        const first = makeTouch(61, y)
        fire('touchstart', [first], [first])
        const moved = makeTouch(61, y + 200)
        fire('touchmove', [moved], [moved])
        const second = makeTouch(62, y + 220)
        fire('touchstart', [moved, second], [second])
        const movedBoth = makeTouch(61, y + 240)
        fire('touchmove', [movedBoth, second], [movedBoth, second])
        fire('touchend', [second], [movedBoth])
        fire('touchend', [], [second])
      },
      { x: headBox!.x + headBox!.width / 2, y: headBox!.y + headBox!.height / 2 },
    )
    await expect(sheet).toBeVisible()
    await expect(sheet).not.toHaveAttribute('data-dragging')
    await expect
      .poll(() => sheet.evaluate((el) => el.style.getPropertyValue('--hd-drag')))
      .toBe('0px')
    await page.waitForTimeout(80)
    await expect(sheet).toBeVisible()
  })
})

test.describe('左滑行修复', () => {
  test('滑动中第二根手指落下被忽略，第一根手指继续完成展开', async ({
    page,
  }) => {
    await gotoHarness(page, 'swipe')
    const row = page.locator('[data-swipe-row]')
    await page.evaluate(() => {
      const rowElement = document.querySelector('[data-swipe-row]')!
      const foreground = rowElement.children[1] as HTMLElement
      const rect = foreground.getBoundingClientRect()
      const startX = rect.left + rect.width * 0.8
      const y = rect.top + rect.height / 2
      const fire = (type: string, pointerId: number, x: number, yPos = y) => {
        foreground.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId,
            pointerType: 'touch',
            isPrimary: pointerId === 1,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
            clientX: x,
            clientY: yPos,
          }),
        )
      }
      fire('pointerdown', 1, startX)
      fire('pointermove', 1, startX - 60)
      fire('pointerdown', 2, startX - 10)
      fire('pointermove', 2, startX - 30, y + 10)
      fire('pointerup', 2, startX - 30, y + 10)
      fire('pointermove', 1, startX - 120)
      fire('pointerup', 1, startX - 120)
    })
    await expect(row).toHaveAttribute('data-open', '')
    await expect
      .poll(() =>
        row
          .locator(':scope > div')
          .nth(1)
          .evaluate((el) => getComputedStyle(el).transform),
      )
      .not.toBe('matrix(1, 0, 0, 1, 0, 0)')
  })

  test('展开时第一次点内容只收起不触发点击；马上点删除不被吞；操作后焦点不留在隐藏按钮', async ({
    page,
  }) => {
    await gotoHarness(page, 'swipe')
    const row = page.locator('[data-swipe-row]')
    const contentButton = row.locator('button.hd-row')
    const remove = row.getByRole('button', { name: '删除：组会' })
    await expect(remove).toHaveCount(1)
    await expect(remove).toHaveAttribute('aria-label', '删除：组会')

    await swipeHarnessRow(page, -120, 41)
    await expect(row).toHaveAttribute('data-open', '')
    await contentButton.click()
    await expect(row).not.toHaveAttribute('data-open')
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __swipe: { contentClicks: number } }).__swipe
            .contentClicks,
      ),
    ).toBe(0)

    await swipeHarnessRow(page, -120, 42)
    await expect(row).toHaveAttribute('data-open', '')
    const removeBox = await remove.boundingBox()
    expect(removeBox).not.toBeNull()
    await page.mouse.click(
      removeBox!.x + removeBox!.width / 2,
      removeBox!.y + removeBox!.height / 2,
    )
    await expect(row).not.toHaveAttribute('data-open')
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __swipe: { deletes: number } }).__swipe
            .deletes,
      ),
    ).toBe(1)
    const focusState = await page.evaluate(() => {
      const active = document.activeElement
      const rowElement = document.querySelector('[data-swipe-row]')!
      if (!active) return { insideRow: false, inActions: true, visible: false }
      const rect = active.getBoundingClientRect()
      return {
        insideRow: rowElement.contains(active),
        inActions: active.closest('.hd-swipe__actions') !== null,
        visible: rect.width > 0 && rect.height > 0,
      }
    })
    expect(focusState).toEqual({
      insideRow: true,
      inActions: false,
      visible: true,
    })
  })

  test('Tab 到屏幕外的行时自动滚动不收起；焦点离开这一行才收起', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 500 })
    await gotoHarness(page, 'swipe-tab')
    const row = page.locator('[data-swipe-row]')
    const edit = row.getByRole('button', { name: '编辑：键盘行' })
    const remove = row.getByRole('button', { name: '删除：键盘行' })
    const before = page.locator('#before-swipe')
    await before.focus()
    await page.keyboard.press('Tab')
    await expect(edit).toBeFocused()
    await expect(row).toHaveAttribute('data-open', '')
    await page.waitForTimeout(80)
    await expect(row).toHaveAttribute('data-open', '')
    const editBox = await edit.boundingBox()
    expect(editBox).not.toBeNull()
    expect(editBox!.y).toBeGreaterThanOrEqual(0)
    expect(editBox!.y + editBox!.height).toBeLessThanOrEqual(500)

    await page.keyboard.press('Tab')
    await expect(remove).toBeFocused()
    await expect(row).toHaveAttribute('data-open', '')

    await page.keyboard.press('Tab')
    await expect(page.locator('#after-swipe')).toBeFocused()
    await expect(row).not.toHaveAttribute('data-open')
  })

  test('鼠标按下未拖动、在行外松开后，再悬停不会变成拖动', async ({
    page,
  }) => {
    await gotoHarness(page, 'swipe')
    const row = page.locator('[data-swipe-row]')
    const content = row.locator('.hd-swipe__content')
    const box = await content.boundingBox()
    expect(box).not.toBeNull()
    const x = box!.x + box!.width / 2
    const y = box!.y + box!.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + 180)
    await page.mouse.up()
    await page.mouse.move(box!.x + box!.width * 0.8, y)
    await page.mouse.move(box!.x + box!.width * 0.3, y)
    await page.waitForTimeout(40)
    await expect(row).not.toHaveAttribute('data-dragging')
    await expect(row).not.toHaveAttribute('data-open')
    expect(
      await row.evaluate((el) => el.style.getPropertyValue('--hd-swipe')),
    ).toBe('0px')
  })

  test('左滑点编辑后马上再左滑点删除不被吞掉', async ({ page }) => {
    await gotoHarness(page, 'swipe')
    const row = page.locator('[data-swipe-row]')
    const content = row.locator('.hd-swipe__content')
    const edit = row.getByRole('button', { name: '编辑：组会' })
    const remove = row.getByRole('button', { name: '删除：组会' })
    const box = await content.boundingBox()
    expect(box).not.toBeNull()
    const y = box!.y + box!.height / 2
    const dragLeft = async (): Promise<void> => {
      const startX = box!.x + box!.width * 0.5
      await page.mouse.move(startX, y)
      await page.mouse.down()
      await page.mouse.move(startX - 60, y)
      await page.mouse.move(startX - 120, y)
      await page.mouse.up()
    }
    await dragLeft()
    await expect(row).toHaveAttribute('data-open', '')
    await edit.click()
    await expect(row).not.toHaveAttribute('data-open')
    await dragLeft()
    await expect(row).toHaveAttribute('data-open', '')
    await remove.click()
    expect(
      await page.evaluate(
        () => (window as unknown as { __swipe: unknown }).__swipe,
      ),
    ).toEqual({ contentClicks: 0, edits: 1, deletes: 1 })
  })

  test('Safari 点按钮不给焦点时，编辑后再左滑点删除仍然有效', async ({ page }) => {
    await gotoHarness(page, 'swipe')
    const row = page.locator('[data-swipe-row]')
    const content = row.locator('.hd-swipe__content')
    await page.evaluate(() => {
      document.addEventListener(
        'mousedown',
        (event) => {
          if (!(event.target as Element).closest('.hd-swipe__actions')) return
          event.preventDefault()
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur()
          }
        },
        true,
      )
    })
    const box = await content.boundingBox()
    expect(box).not.toBeNull()
    const y = box!.y + box!.height / 2
    for (const name of ['编辑：组会', '删除：组会']) {
      const startX = box!.x + box!.width * 0.5
      await page.mouse.move(startX, y)
      await page.mouse.down()
      await page.mouse.move(startX - 60, y)
      await page.mouse.move(startX - 120, y)
      await page.mouse.up()
      await expect(row).toHaveAttribute('data-open', '')
      await row.getByRole('button', { name }).click()
      await expect(row).not.toHaveAttribute('data-open')
    }
    expect(
      await page.evaluate(
        () => (window as unknown as { __swipe: unknown }).__swipe,
      ),
    ).toEqual({ contentClicks: 0, edits: 1, deletes: 1 })
  })
})

test.describe('单选组与列表修复', () => {
  test('方向键选中超出可视区的选项时滚到刚好可见；带 Alt/Ctrl/Meta 不拦截', async ({
    page,
  }) => {
    await gotoHarness(page, 'radio')
    const container = page.locator('#radio-scroll')
    const first = page.getByRole('radio', { name: '选项编号 0' })
    await first.focus()
    await expect(first).toHaveAttribute('aria-checked', 'true')
    await container.evaluate((el) => {
      el.scrollTop = 0
    })
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('ArrowRight')
    }
    const sixth = page.getByRole('radio', { name: '选项编号 6' })
    await expect(sixth).toBeFocused()
    await expect(sixth).toHaveAttribute('aria-checked', 'true')
    const metrics = await sixth.evaluate((element) => {
      const containerElement = document.getElementById('radio-scroll')!
      const rect = element.getBoundingClientRect()
      const box = containerElement.getBoundingClientRect()
      return {
        top: rect.top,
        bottom: rect.bottom,
        boxTop: box.top,
        boxBottom: box.bottom,
        scrollTop: containerElement.scrollTop,
      }
    })
    expect(metrics.scrollTop).toBeGreaterThan(0)
    expect(metrics.top).toBeGreaterThanOrEqual(metrics.boxTop - 1)
    expect(metrics.bottom).toBeLessThanOrEqual(metrics.boxBottom + 1)

    await page.keyboard.press('Alt+ArrowRight')
    await page.keyboard.press('Control+ArrowRight')
    await page.keyboard.press('Meta+ArrowRight')
    await expect(sixth).toBeFocused()
    await expect(sixth).toHaveAttribute('aria-checked', 'true')
    const seventh = page.getByRole('radio', { name: '选项编号 7' })
    await expect(seventh).toHaveAttribute('aria-checked', 'false')
  })

  test('站内地址用 react-router Link 不整页重载；主区域按钮与行内控件并列不嵌套', async ({
    page,
  }) => {
    await gotoHarness(page, 'list')
    await page.evaluate(() => {
      ;(window as unknown as Record<string, unknown>).__noReload = 'keep'
    })
    const link = page.getByRole('link', { name: /内部链接行/ })
    await expect(link).toHaveAttribute('href', '/next')
    await link.click()
    await expect(page).toHaveURL(/\/next$/)
    expect(
      await page.evaluate(
        () =>
          (window as unknown as Record<string, unknown>).__noReload,
      ),
    ).toBe('keep')

    await gotoHarness(page, 'list')
    const mainButton = page.getByRole('button', { name: /行内开关行/ })
    const control = page.getByRole('switch', { name: '行内开关' })
    const structure = await page.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find((el) =>
        el.textContent?.includes('行内开关行'),
      )
      const toggle = document.querySelector('[role="switch"]')
      if (!button || !toggle) throw new Error('missing row parts')
      return {
        nested: button.contains(toggle),
        sameRow: button.parentElement === toggle.closest('.hd-row'),
        sibling: button.nextElementSibling?.contains(toggle) ?? false,
      }
    })
    expect(structure).toEqual({ nested: false, sameRow: true, sibling: true })
    await mainButton.click()
    expect(
      await page.evaluate(
        () => (window as unknown as { __rowClicks: number }).__rowClicks,
      ),
    ).toBe(1)
    await control.click()
    await expect(control).toHaveAttribute('aria-checked', 'true')
    expect(
      await page.evaluate(
        () => (window as unknown as { __rowClicks: number }).__rowClicks,
      ),
    ).toBe(1)
  })

  test('/design 懒加载：未进入展示页路由时不加载展示页代码', async ({ page }) => {
    const requested: string[] = []
    page.on('request', (request) => requested.push(request.url()))
    await page.goto('/somewhere-else')
    await page.waitForTimeout(120)
    expect(
      requested.some((url) => /DesignPage|showcase/.test(url)),
    ).toBe(false)
    await gotoDesign(page)
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页' }),
    ).toBeVisible()
  })
})
