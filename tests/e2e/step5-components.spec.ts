/// <reference lib="dom" />
import { gotoDesign } from './helpers.ts'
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

test.describe('列表', () => {
  test('整行点击、键盘、链接、行内开关与完成/设置高度', async ({ page }) => {
    await gotoDesign(page)
    const section = page.locator('[data-showcase="list"]')
    const count = page.locator('[data-row-clicks]')
    await expect(count).toHaveAttribute('data-row-clicks', '0')

    const row = section.getByRole('button', { name: /组会/ })
    expect(await row.evaluate((el) => el.tagName)).toBe('BUTTON')
    const rowBox = await row.boundingBox()
    expect(rowBox!.height).toBeGreaterThanOrEqual(44)
    await row.click()
    await expect(count).toHaveAttribute('data-row-clicks', '1')

    await row.focus()
    await page.keyboard.press('Enter')
    await expect(count).toHaveAttribute('data-row-clicks', '2')

    const link = section.getByRole('link', { name: /链接行/ })
    expect(await link.evaluate((el) => el.tagName)).toBe('A')
    await expect(link).toHaveAttribute('href', '#list-link')

    const toggle = section.getByRole('switch', { name: '列表行开关' })
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(count).toHaveAttribute('data-row-clicks', '2')

    const doneRow = section.locator('.hd-row[data-done]')
    await expect(doneRow).toHaveCount(1)
    const settingRow = section.locator('.hd-row--setting')
    await expect(settingRow).toHaveCount(1)
    const settingBox = await settingRow.boundingBox()
    expect(settingBox!.height).toBeGreaterThanOrEqual(60)
  })

  test('超长文字不撑破，点击区不小于 44', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await gotoDesign(page)
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await page.waitForTimeout(80)
    const metrics = await page.evaluate(() => {
      const section = document.querySelector('[data-showcase="list"]')
      if (!section) throw new Error('missing list showcase')
      const rows = [
        ...section.querySelectorAll<HTMLElement>('a.hd-row, button.hd-row'),
      ]
      return {
        pageScrollWidth: document.documentElement.scrollWidth,
        pageClientWidth: document.documentElement.clientWidth,
        rows: rows.map((element) => {
          const rect = element.getBoundingClientRect()
          return {
            tag: element.tagName,
            width: rect.width,
            height: rect.height,
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
          }
        }),
        longRow: [...section.querySelectorAll<HTMLElement>('.hd-row')]
          .filter((element) => element.textContent?.includes('特别特别长'))
          .map((element) => ({
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
          })),
      }
    })
    expect(metrics.pageScrollWidth).toBeLessThanOrEqual(metrics.pageClientWidth)
    expect(metrics.rows.length).toBeGreaterThanOrEqual(2)
    for (const item of metrics.rows) {
      expect(item.width).toBeGreaterThanOrEqual(44)
      expect(item.height).toBeGreaterThanOrEqual(44)
      expect(item.scrollWidth).toBeLessThanOrEqual(item.clientWidth + 1)
    }
    expect(metrics.longRow).toHaveLength(1)
    expect(metrics.longRow[0].scrollWidth).toBeLessThanOrEqual(
      metrics.longRow[0].clientWidth + 1,
    )
  })
})

test.describe('左滑操作', () => {
  test('触摸左滑展开、右滑收起，一次只开一行，点别处和滚动收起', async ({
    page,
  }) => {
    await gotoDesign(page)
    const section = page.locator('[data-showcase="swipe-row"]')
    const rows = section.locator('[data-swipe-row]')
    await expect(rows).toHaveCount(2)
    await rows.first().scrollIntoViewIfNeeded()
    await page.waitForTimeout(180)

    const swipe = async (index: number, fromRatio: number, dx: number) => {
      await page.evaluate(
        ({ index, fromRatio, dx }) => {
          const row = document.querySelectorAll('[data-swipe-row]')[index]
          if (!row) throw new Error('missing swipe row')
          const foreground = row.children[1] as HTMLElement
          const rect = foreground.getBoundingClientRect()
          const startX = rect.left + rect.width * fromRatio
          const y = rect.top + rect.height / 2
          const fire = (type: string, x: number) => {
            foreground.dispatchEvent(
              new PointerEvent(type, {
                bubbles: true,
                cancelable: true,
                pointerId: 21,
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
        { index, fromRatio, dx },
      )
      await page.waitForTimeout(300)
    }

    const foregroundTouchAction = await rows
      .first()
      .locator(':scope > div')
      .nth(1)
      .evaluate((el) => getComputedStyle(el).touchAction)
    expect(foregroundTouchAction).toBe('pan-y')

    await swipe(0, 0.8, -120)
    await expect(rows.first()).toHaveAttribute('data-open', '')
    await expect(
      rows.first().getByRole('button', { name: /^删除：/ }),
    ).toBeVisible()

    // 收起时露不出来的按钮不能被点到
    await swipe(0, 0.5, 120)
    await expect(rows.first()).not.toHaveAttribute('data-open')
    const hiddenHit = await page.evaluate(() => {
      const row = document.querySelectorAll('[data-swipe-row]')[0]
      const deleteButton = [...row.querySelectorAll('button')].find(
        (button) => button.textContent === '删除',
      )
      if (!deleteButton) throw new Error('missing delete')
      const rect = deleteButton.getBoundingClientRect()
      const hit = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      )
      return {
        hitIsDelete:
          hit === deleteButton || deleteButton.contains(hit as Node),
        pointerEvents: getComputedStyle(deleteButton.parentElement!)
          .pointerEvents,
      }
    })
    expect(hiddenHit.hitIsDelete).toBe(false)
    expect(hiddenHit.pointerEvents).toBe('none')

    // 一次只开一行
    await swipe(0, 0.8, -120)
    await expect(rows.nth(0)).toHaveAttribute('data-open', '')
    await swipe(1, 0.8, -120)
    await expect(rows.nth(1)).toHaveAttribute('data-open', '')
    await expect(rows.nth(0)).not.toHaveAttribute('data-open')

    // 点别处收起
    await section.locator('h3').first().click()
    await expect(rows.nth(1)).not.toHaveAttribute('data-open')

    // 滚动收起
    await swipe(0, 0.8, -120)
    await expect(rows.nth(0)).toHaveAttribute('data-open', '')
    await page.evaluate(() => window.scrollBy(0, 80))
    await expect(rows.nth(0)).not.toHaveAttribute('data-open')
  })

  test('从屏幕最左缘开始的滑动不触发，竖向和斜向手势不误触', async ({ page }) => {
    await gotoDesign(page)
    const section = page.locator('[data-showcase="swipe-row"]')
    const row = section.locator('[data-swipe-row]').first()
    await row.scrollIntoViewIfNeeded()
    // 等滚动停稳，避免滚动事件干扰手势判定
    await page.evaluate(async () => {
      let last = window.scrollY
      let stable = 0
      for (let i = 0; i < 30; i += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        if (Math.abs(window.scrollY - last) < 0.5) {
          stable += 1
          if (stable >= 3) return
        } else {
          stable = 0
        }
        last = window.scrollY
      }
    })

    await page.evaluate(() => {
      const rowElement = document.querySelectorAll('[data-swipe-row]')[0]
      const foreground = rowElement.children[1] as HTMLElement
      const rect = foreground.getBoundingClientRect()
      const y = rect.top + rect.height / 2
      const fire = (type: string, x: number, yPos: number) => {
        foreground.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 22,
            pointerType: 'touch',
            isPrimary: true,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
            clientX: x,
            clientY: yPos,
          }),
        )
      }
      // 左缘 5px 开始
      fire('pointerdown', 5, y)
      fire('pointermove', -80, y)
      fire('pointerup', -80, y)
      // 竖向滑动
      fire('pointerdown', rect.left + rect.width * 0.7, y)
      fire('pointermove', rect.left + rect.width * 0.7, y + 30)
      fire('pointermove', rect.left + rect.width * 0.7, y + 90)
      fire('pointerup', rect.left + rect.width * 0.7, y + 90)
      // 斜向滑动：横向 -60、竖向 -200，仍属于竖向滚动
      const startX = rect.left + rect.width * 0.7
      fire('pointerdown', startX, y)
      fire('pointermove', startX - 30, y - 100)
      fire('pointermove', startX - 60, y - 200)
      fire('pointerup', startX - 60, y - 200)
    })
    await page.waitForTimeout(250)
    await expect(row).not.toHaveAttribute('data-open')
    await expect(
      row.locator(':scope > div').nth(1),
    ).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
  })

  test('键盘能聚焦编辑和删除，读屏可读；收起时点不到，回车能执行', async ({
    page,
  }) => {
    await gotoDesign(page)
    const section = page.locator('[data-showcase="swipe-row"]')
    const row = section.locator('[data-swipe-row]').first()
    await row.scrollIntoViewIfNeeded()
    const edit = row.getByRole('button', { name: /^编辑：/ })
    const remove = row.getByRole('button', { name: /^删除：/ })
    await expect(edit).toHaveCount(1)
    await expect(remove).toHaveCount(1)
    expect(await remove.getAttribute('aria-label')).toContain(
      '第一条：左滑或键盘聚焦操作按钮',
    )

    // 收起时点在删除按钮位置上不会触发
    const deleteBox = await remove.boundingBox()
    await page.mouse.click(
      deleteBox!.x + deleteBox!.width / 2,
      deleteBox!.y + deleteBox!.height / 2,
    )
    await expect(page.locator('[data-delete-count]')).toHaveAttribute(
      'data-delete-count',
      '0',
    )

    await edit.focus()
    await expect(row).toHaveAttribute('data-open', '')
    await expect(edit).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(remove).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-delete-count]')).toHaveAttribute(
      'data-delete-count',
      '1',
    )
    await expect(row).not.toHaveAttribute('data-open')
    const focusedHidden = await page.evaluate(() => {
      const active = document.activeElement
      if (!active) return true
      const action = active.closest('.hd-swipe__actions, button')
      const rowElement = document.querySelectorAll('[data-swipe-row]')[0]
      return (
        action !== null ||
        rowElement === null ||
        !rowElement.contains(active) ||
        (active instanceof HTMLElement &&
          (active.offsetWidth === 0 || active.offsetHeight === 0))
      )
    })
    expect(focusedHidden).toBe(false)
  })
})

test.describe('页头', () => {
  test('滚动后换成居中小标题，滚回还原，读屏不重复且不固定在页面顶部', async ({
    page,
  }) => {
    await gotoDesign(page)
    const frame = page.locator('[data-phone-frame="page-header"]')
    const scrollRoot = frame.locator('[data-scroll-root="page-header"]')
    await frame.scrollIntoViewIfNeeded()
    const mini = page.locator('[data-phone-frame="page-header"] .hd-topbar-mini')
    await expect(mini).not.toHaveAttribute('data-visible', '')
    await expect(mini).toHaveAttribute('aria-hidden', 'true')
    await expect(
      frame.getByRole('heading', { name: '今天', exact: true }),
    ).toHaveCount(1)
    await expect(frame.locator('.hd-topbar__tools button')).toHaveCount(3)

    await scrollRoot.evaluate((el) => {
      el.scrollTop = 300
    })
    await expect(mini).toHaveAttribute('data-visible', '')
    await expect(mini).toHaveAttribute('aria-hidden', 'true')
    await page.waitForTimeout(320)
    const layout = await page.evaluate(() => {
      const frameElement = document.querySelector(
        '[data-phone-frame="page-header"]',
      )!
      const miniElement = frameElement.querySelector('.hd-topbar-mini')!
      return {
        frameTop: frameElement.getBoundingClientRect().top,
        miniTop: miniElement.getBoundingClientRect().top,
        windowHeight: window.innerHeight,
        frameBottom: frameElement.getBoundingClientRect().bottom,
      }
    })
    expect(Math.abs(layout.miniTop - layout.frameTop)).toBeLessThanOrEqual(4)
    expect(layout.miniTop).toBeGreaterThan(10)

    await scrollRoot.evaluate((el) => {
      el.scrollTop = 0
    })
    await expect(mini).not.toHaveAttribute('data-visible', '')
  })
})

test.describe('底部导航', () => {
  test('当前项 aria-current、点击切换不离开页面、键盘可用', async ({
    page,
  }) => {
    await gotoDesign(page)
    const nav = page.getByRole('navigation', { name: '底部导航 4 项' })
    const today = nav.getByRole('link', { name: '今天' })
    const calendar = nav.getByRole('link', { name: '日历' })
    await expect(today).toHaveAttribute('aria-current', 'page')
    await expect(calendar).not.toHaveAttribute('aria-current')
    await expect(today.locator('svg')).toHaveCount(1)
    await expect(today.locator('span')).toHaveText('今天')
    expect(await today.evaluate((el) => el.tagName)).toBe('A')

    await calendar.click()
    await expect(calendar).toHaveAttribute('aria-current', 'page')
    await expect(today).not.toHaveAttribute('aria-current')
    await expect(page).toHaveURL('/design')

    await nav.getByRole('link', { name: '学习' }).focus()
    await page.keyboard.press('Enter')
    await expect(nav.getByRole('link', { name: '学习' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await expect(page).toHaveURL('/design')
  })

  test('4 项和 5 项等宽，360 宽加 125% 字号不溢出，框内固定', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await gotoDesign(page)
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await page.waitForTimeout(80)
    const metrics = await page.evaluate(() => {
      const inspect = (frameName: string) => {
        const frame = document.querySelector<HTMLElement>(
          `[data-phone-frame="${frameName}"]`,
        )
        if (!frame) throw new Error(`missing ${frameName}`)
        const nav = frame.querySelector<HTMLElement>('.hd-nav')
        if (!nav) throw new Error(`missing nav in ${frameName}`)
        const frameRect = frame.getBoundingClientRect()
        const navRect = nav.getBoundingClientRect()
        const items = [...nav.querySelectorAll<HTMLElement>('.hd-nav__item')]
        return {
          frameRect: frameRect.toJSON(),
          navRect: navRect.toJSON(),
          widths: items.map((item) => item.getBoundingClientRect().width),
          labelOverflow: items.map((item) => {
            const label = item.querySelector('span')!
            return label.scrollWidth - label.clientWidth
          }),
          navMinHeight: getComputedStyle(nav).minHeight,
        }
      }
      return {
        pageScrollWidth: document.documentElement.scrollWidth,
        pageClientWidth: document.documentElement.clientWidth,
        nav4: inspect('bottom-nav-4'),
        nav5: inspect('bottom-nav-5'),
      }
    })
    expect(metrics.pageScrollWidth).toBeLessThanOrEqual(metrics.pageClientWidth)
    expect(metrics.nav4.widths).toHaveLength(4)
    expect(metrics.nav5.widths).toHaveLength(5)
    for (const widths of [metrics.nav4.widths, metrics.nav5.widths]) {
      expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(0.5)
      expect(widths.every((width) => width >= 44)).toBe(true)
    }
    expect(metrics.nav4.labelOverflow.every((value) => value <= 1)).toBe(true)
    expect(metrics.nav5.labelOverflow.every((value) => value <= 1)).toBe(true)
    for (const nav of [metrics.nav4, metrics.nav5]) {
      expect(nav.navRect.bottom).toBeLessThanOrEqual(nav.frameRect.bottom + 1)
      expect(nav.navRect.bottom).toBeGreaterThanOrEqual(
        nav.frameRect.bottom - 3,
      )
      expect(nav.navRect.top).toBeGreaterThan(nav.frameRect.top)
      expect(Number.parseFloat(nav.navMinHeight)).toBeGreaterThanOrEqual(84)
    }
    // 导航固定在手机框底部，而不是页面视口底部
    const nav4Bottom = metrics.nav4.navRect.bottom
    const viewportHeight = 640
    expect(Math.abs(nav4Bottom - viewportHeight)).toBeGreaterThan(20)
  })
})

test.describe('底部弹窗', () => {
  test('焦点进入与返回、焦点不跑出弹窗、Esc 和点遮罩都能关闭', async ({
    page,
  }) => {
    await gotoDesign(page)
    const openButton = page.getByRole('button', {
      name: '查看弹窗效果',
      exact: true,
    })
    await openButton.scrollIntoViewIfNeeded()
    await openButton.click()
    await expect(page.getByRole('dialog', { name: '编辑记录' })).toBeVisible()
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.closest('.hd-sheet') !== null),
      )
      .toBe(true)

    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press('Tab')
      expect(
        await page.evaluate(
          () => document.activeElement?.closest('.hd-sheet') !== null,
        ),
      ).toBe(true)
    }

    await page.keyboard.press('Escape')
    await sheetClosed(page)
    await expect(openButton).toBeFocused()

    // 点遮罩关闭
    await openButton.click()
    await expect(page.locator('.hd-sheet')).toBeVisible()
    await page.mouse.click(195, 10)
    await sheetClosed(page)
    await expect(openButton).toBeFocused()
  })

  test('下滑关闭、下滑不足弹回、内部滚动不误关、背后不滚动', async ({
    page,
  }) => {
    await gotoDesign(page)
    const { button } = await openSheet(page)
    const sheet = page.locator('.hd-sheet')
    const body = page.locator('.hd-sheet__body')
    await expect(body).toBeVisible()
    expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(
      true,
    )
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).overflow))
      .toBe('hidden')

    // 下滑不足弹回
    let grip = await page.locator('.hd-sheet__grip').boundingBox()
    await page.mouse.move(grip!.x + grip!.width / 2, grip!.y + grip!.height / 2)
    await page.mouse.down()
    await page.mouse.move(
      grip!.x + grip!.width / 2,
      grip!.y + grip!.height / 2 + 20,
      { steps: 5 },
    )
    await page.mouse.up()
    await expect
      .poll(() => sheet.evaluate((el) => el.style.getPropertyValue('--hd-drag')))
      .toBe('0px')
    await expect(sheet).toBeVisible()

    // 背后页面不滚动
    const beforeScroll = await page.evaluate(() => window.scrollY)
    await page.mouse.move(195, 10)
    try {
      await page.mouse.wheel(0, 400)
    } catch {
      // 移动版 WebKit 不支持鼠标滚轮
    }
    await page.waitForTimeout(120)
    expect(await page.evaluate(() => window.scrollY)).toBe(beforeScroll)

    // 内部滚动时下滑不关闭
    await body.evaluate((el) => {
      el.scrollTop = 120
    })
    const bodyBox = await body.boundingBox()
    await page.mouse.move(
      bodyBox!.x + bodyBox!.width / 2,
      bodyBox!.y + bodyBox!.height / 2,
    )
    await page.mouse.down()
    await page.mouse.move(
      bodyBox!.x + bodyBox!.width / 2,
      bodyBox!.y + bodyBox!.height / 2 + 120,
      { steps: 8 },
    )
    await page.mouse.up()
    await expect(sheet).toBeVisible()
    expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await page.waitForTimeout(120)

    // 内容滚到顶时下滑可关闭
    await body.evaluate((el) => {
      el.scrollTop = 0
    })
    const topBox = await page.locator('.hd-sheet__body p').first().boundingBox()
    await page.mouse.move(
      topBox!.x + topBox!.width / 2,
      topBox!.y + topBox!.height / 2,
    )
    await page.mouse.down()
    await page.mouse.move(
      topBox!.x + topBox!.width / 2,
      topBox!.y + topBox!.height / 2 + 160,
      { steps: 10 },
    )
    await page.mouse.up()
    await sheetClosed(page)
    await expect(button).toBeFocused()

    // 拖动条下滑关闭
    await openSheet(page)
    grip = await page.locator('.hd-sheet__grip').boundingBox()
    await page.mouse.move(grip!.x + grip!.width / 2, grip!.y + grip!.height / 2)
    await page.mouse.down()
    await page.mouse.move(
      grip!.x + grip!.width / 2,
      grip!.y + grip!.height / 2 + 240,
      { steps: 12 },
    )
    await page.mouse.up()
    await sheetClosed(page)

    // 标题区下滑关闭（触摸事件）
    await openSheet(page)
    const headBox = await page.locator('.hd-sheet__head').boundingBox()
    await page.evaluate(
      ({ x, y }) => {
        const sheetElement = document.querySelector('.hd-sheet')!
        const head = sheetElement.querySelector('.hd-sheet__head')!
        const makeEvent = (type: string, clientY: number) => {
          const event = new Event(type, { bubbles: true, cancelable: true })
          const touch = {
            identifier: 33,
            target: head,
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
        head.dispatchEvent(makeEvent('touchstart', y))
        for (let dy = 20; dy <= 160; dy += 20) {
          head.dispatchEvent(makeEvent('touchmove', y + dy))
        }
        head.dispatchEvent(makeEvent('touchend', y + 160))
      },
      { x: headBox!.x + headBox!.width / 2, y: headBox!.y + headBox!.height / 2 },
    )
    await sheetClosed(page)
  })

  test('反复开关 5 次无残留，主题属性同时传给弹窗和遮罩', async ({
    page,
  }) => {
    await gotoDesign(page, '?base=dark&marker=pink')
    for (let i = 0; i < 5; i += 1) {
      const { button } = await openSheet(page)
      const sheet = page.locator('.hd-sheet')
      const scrim = page.locator('.hd-scrim')
      await expect(sheet).toHaveAttribute('data-paper', 'dark')
      await expect(sheet).toHaveAttribute('data-marker', 'pink')
      await expect(scrim).toHaveAttribute('data-paper', 'dark')
      await expect(scrim).toHaveAttribute('data-marker', 'pink')
      expect(
        await sheet.evaluate((el) => getComputedStyle(el).backgroundColor),
      ).toBe('rgb(34, 33, 30)')
      await page.keyboard.press('Escape')
      await sheetClosed(page)
      await expect(button).toBeFocused()
      expect(
        await page.evaluate(() => getComputedStyle(document.body).overflow),
      ).not.toBe('hidden')
    }
    await expect(page.locator('.hd-sheet__body')).toHaveCount(0)
  })

  test('visualViewport 变小时写入 --hd-keyboard，输入框仍可见；关闭清理监听', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const listeners = new Map<string, Set<(event: Event) => void>>()
      const initialHeight = window.innerHeight
      const mock = {
        height: initialHeight,
        offsetTop: 0,
        width: 390,
        scale: 1,
        get pageTop() {
          return 0
        },
        addEventListener(type: string, listener: (event: Event) => void) {
          const set = listeners.get(type) ?? new Set()
          set.add(listener)
          listeners.set(type, set)
        },
        removeEventListener(type: string, listener: (event: Event) => void) {
          listeners.get(type)?.delete(listener)
        },
        listenerCount() {
          let count = 0
          for (const set of listeners.values()) count += set.size
          return count
        },
      }
      Object.defineProperty(window, 'visualViewport', {
        configurable: true,
        get: () => mock,
      })
      ;(window as unknown as { __shrinkViewport: (amount: number) => void })
        .__shrinkViewport = (amount: number) => {
        mock.height = window.innerHeight - amount
        for (const listener of listeners.get('resize') ?? []) {
          listener(new Event('resize'))
        }
      }
      ;(window as unknown as { __viewportListenerCount: () => number })
        .__viewportListenerCount = () => mock.listenerCount()
    })
    await gotoDesign(page)
    const { button } = await openSheet(page)
    const sheet = page.locator('.hd-sheet')
    const input = page.getByLabel('靠下的备注')
    await page.locator('.hd-sheet__body').evaluate((el) => {
      el.scrollTop = 0
    })
    await input.focus()
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __viewportListenerCount: () => number }).__viewportListenerCount(),
      ),
    ).toBeGreaterThan(0)

    await page.evaluate(
      () =>
        (window as unknown as { __shrinkViewport: (amount: number) => void }).__shrinkViewport(
          300,
        ),
    )
    await expect
      .poll(() =>
        sheet.evaluate((el) => el.style.getPropertyValue('--hd-keyboard')),
      )
      .toBe('300px')
    await page.waitForTimeout(320)
    const layout = await page.evaluate(() => {
      const sheetElement = document.querySelector('.hd-sheet')!
      const inputElement = document.activeElement as HTMLElement
      return {
        viewportBottom: window.innerHeight - 300,
        sheetBottom: sheetElement.getBoundingClientRect().bottom,
        inputTop: inputElement.getBoundingClientRect().top,
        inputBottom: inputElement.getBoundingClientRect().bottom,
      }
    })
    expect(layout.sheetBottom).toBeLessThanOrEqual(layout.viewportBottom + 1)
    expect(layout.inputTop).toBeGreaterThanOrEqual(0)
    expect(layout.inputBottom).toBeLessThanOrEqual(layout.viewportBottom + 1)
    expect(
      await page.locator('.hd-sheet__body').evaluate((el) => el.scrollTop),
    ).toBeGreaterThan(0)

    await page.keyboard.press('Escape')
    await sheetClosed(page)
    await expect(button).toBeFocused()
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __viewportListenerCount: () => number }).__viewportListenerCount(),
      ),
    ).toBe(0)
  })

  test('减少动态效果时直接出现和消失', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoDesign(page)
    const openButton = page.getByRole('button', {
      name: '查看弹窗效果',
      exact: true,
    })
    await openButton.scrollIntoViewIfNeeded()
    await openButton.click()
    const sheet = page.locator('.hd-sheet')
    await expect(sheet).toBeVisible()
    const animations = await page.evaluate(() => ({
      scrim: getComputedStyle(document.querySelector('.hd-scrim')!).animationName,
      sheet: getComputedStyle(document.querySelector('.hd-sheet')!).animationName,
      running: document
        .getAnimations()
        .filter((animation) => animation.playState === 'running').length,
    }))
    expect(animations.scrim).toBe('none')
    expect(animations.sheet).toBe('none')
    expect(animations.running).toBe(0)

    await page.keyboard.press('Escape')
    await expect(page.locator('.hd-sheet')).toHaveCount(0)
  })
})
