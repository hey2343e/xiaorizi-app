/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test'
import { gotoDesign } from './helpers.ts'

async function openSheet(page: Page) {
  const button = page.getByRole('button', { name: '查看弹窗效果', exact: true })
  await button.scrollIntoViewIfNeeded()
  await button.click()
  await expect(page.getByRole('dialog', { name: '编辑记录' })).toBeVisible()
}

test.describe('展示页设计清单', () => {
  test('SwipeRow 使用 hd-swipe 类名、位移写进 --hd-swipe、拖动时加 data-dragging', async ({
    page,
  }) => {
    await gotoDesign(page)
    const rows = page.locator('[data-showcase="swipe-row"] .hd-swipe')
    await expect(rows).toHaveCount(2)
    const structure = await rows.first().evaluate((row) => {
      const actions = row.querySelector<HTMLElement>('.hd-swipe__actions')!
      const content = row.querySelector<HTMLElement>('.hd-swipe__content')!
      return {
        rowClass: row.className,
        actionsClass: actions.className,
        contentClass: content.className,
        contentInline: {
          transform: content.style.transform,
          transition: content.style.transition,
          background: content.style.background,
        },
      }
    })
    expect(structure.rowClass).toContain('hd-swipe')
    expect(structure.actionsClass).toContain('hd-swipe__actions')
    expect(structure.actionsClass).not.toContain('bg-card')
    expect(structure.contentClass).toContain('hd-swipe__content')
    expect(structure.contentClass).not.toContain('bg-card')
    expect(structure.contentInline).toEqual({
      transform: '',
      transition: '',
      background: '',
    })

    const drag = await rows.first().evaluate((row) => {
      const content = row.querySelector<HTMLElement>('.hd-swipe__content')!
      const rect = content.getBoundingClientRect()
      const startX = rect.left + rect.width * 0.8
      const y = rect.top + rect.height / 2
      const fire = (type: string, x: number) => {
        content.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 71,
            pointerType: 'touch',
            isPrimary: true,
            button: 0,
            buttons: 1,
            clientX: x,
            clientY: y,
          }),
        )
      }
      fire('pointerdown', startX)
      fire('pointermove', startX - 60)
      return {
        dragging: row.hasAttribute('data-dragging'),
        swipe: row.style.getPropertyValue('--hd-swipe'),
      }
    })
    expect(drag.dragging).toBe(true)
    expect(Number.parseFloat(drag.swipe)).toBeLessThan(0)
    await rows.first().evaluate((row) => {
      const content = row.querySelector<HTMLElement>('.hd-swipe__content')!
      const rect = content.getBoundingClientRect()
      content.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          cancelable: true,
          pointerId: 71,
          pointerType: 'touch',
          isPrimary: true,
          button: 0,
          buttons: 0,
          clientX: rect.left,
          clientY: rect.top + rect.height / 2,
        }),
      )
    })
    await expect(rows.first()).not.toHaveAttribute('data-dragging')
  })

  test('底部弹窗打开时焦点在标题；标题只出现一次；查看弹窗效果不折行', async ({
    page,
  }) => {
    await gotoDesign(page)
    await expect(
      page.locator('main').getByRole('heading', { name: '底部弹窗' }),
    ).toHaveCount(1)
    const openButton = page.getByRole('button', {
      name: '查看弹窗效果',
      exact: true,
    })
    const nowrap = await openButton.evaluate((button) => ({
      whiteSpace: getComputedStyle(button).whiteSpace,
      labelWhiteSpace: getComputedStyle(
        button.querySelector('.hd-btn__label')!,
      ).whiteSpace,
      height: button.getBoundingClientRect().height,
      scrollWidth: button.scrollWidth,
      clientWidth: button.clientWidth,
    }))
    expect(
      nowrap.whiteSpace === 'nowrap' ||
        nowrap.labelWhiteSpace === 'nowrap',
    ).toBe(true)
    expect(nowrap.scrollWidth).toBeLessThanOrEqual(nowrap.clientWidth + 1)

    await openSheet(page)
    const focused = await page.evaluate(() => {
      const active = document.activeElement
      return {
        role: active?.tagName,
        text: active?.textContent?.trim() ?? '',
        insideInput: active?.tagName === 'INPUT',
        inSheet: active?.closest('.hd-sheet') !== null,
        titleClass: active?.className ?? '',
      }
    })
    expect(focused).toMatchObject({
      role: 'H2',
      text: '编辑记录',
      insideInput: false,
      inSheet: true,
    })
    expect(focused.titleClass).toContain('hd-text-title')
  })

  test('顶部切换器去掉「主题」、标签等宽、选项左对齐、底部有分割线', async ({
    page,
  }) => {
    await gotoDesign(page)
    const switcher = page.locator('[data-section="theme"]')
    await expect(switcher.getByText('主题', { exact: true })).toHaveCount(0)
    const metrics = await switcher.evaluate((section) => {
      const labels = [...section.querySelectorAll<HTMLElement>('.hd-text-small')]
      const groups = [...section.querySelectorAll<HTMLElement>('[role="radiogroup"]')]
      return {
        labelWidths: labels.map((label) => label.getBoundingClientRect().width),
        groupLefts: groups.map((group) => group.getBoundingClientRect().left),
        dividerCount: section.querySelectorAll('.hd-divider').length,
        dividerBox: section.querySelector('.hd-divider')?.getBoundingClientRect().toJSON(),
        sectionBox: section.getBoundingClientRect().toJSON(),
      }
    })
    expect(metrics.labelWidths).toHaveLength(3)
    expect(
      Math.max(...metrics.labelWidths) - Math.min(...metrics.labelWidths),
    ).toBeLessThan(0.5)
    expect(metrics.groupLefts).toHaveLength(3)
    expect(
      Math.max(...metrics.groupLefts) - Math.min(...metrics.groupLefts),
    ).toBeLessThan(0.5)
    expect(metrics.dividerCount).toBeGreaterThanOrEqual(1)
    expect(metrics.dividerBox!.top).toBeGreaterThanOrEqual(
      metrics.sectionBox!.top,
    )
    expect(metrics.dividerBox!.bottom).toBeLessThanOrEqual(
      metrics.sectionBox!.bottom + 1,
    )
  })

  test('主题样例每块上方有名字，分区标题用 hd-text-title 且字号一致', async ({
    page,
  }) => {
    await gotoDesign(page)
    const samples = page.locator('[data-section="samples"]')
    await expect(samples.locator('[data-sample]')).toHaveCount(8)
    const info = await samples.evaluate((section) => {
      const cards = [...section.querySelectorAll<HTMLElement>('[data-sample]')]
      return cards.map((card) => {
        const wrapper = card.parentElement!
        const label = wrapper.querySelector<HTMLElement>('span')!
        const cardRect = card.getBoundingClientRect()
        const labelRect = label.getBoundingClientRect()
        return {
          name: card.getAttribute('data-sample'),
          label: label.textContent?.trim(),
          labelAbove: labelRect.bottom <= cardRect.top + 1,
        }
      })
    })
    expect(info.map((item) => item.label)).toEqual([
      '黄 · 浅色',
      '黄 · 夜间',
      '粉 · 浅色',
      '粉 · 夜间',
      '蓝 · 浅色',
      '蓝 · 夜间',
      '绿 · 浅色',
      '绿 · 夜间',
    ])
    expect(info.every((item) => item.labelAbove)).toBe(true)

    const headings = await page.locator('main h2').evaluateAll((elements) =>
      elements.map((element) => ({
        text: element.textContent?.trim(),
        className: element.className,
        fontSize: getComputedStyle(element).fontSize,
      })),
    )
    expect(headings.length).toBeGreaterThan(0)
    for (const heading of headings) {
      expect(heading.className).toContain('hd-text-title')
      expect(heading.fontSize).toBe('20px')
    }
    const subsections = await page
      .locator('[data-section="components"] > div > section > h3')
      .evaluateAll((elements) =>
        elements.map((element) => element.className),
      )
    expect(subsections.length).toBeGreaterThan(0)
    expect(subsections.every((name) => name.includes('hd-text-strong'))).toBe(
      true,
    )
  })

  test('分区间距 40px，小标题之间 24px', async ({ page }) => {
    await gotoDesign(page)
    const result = await page.evaluate(() => {
      const content = document.querySelector<HTMLElement>(
        'main .flex.flex-col.gap-10',
      )
      if (!content) throw new Error('missing sections container')
      const sections = [...content.children].filter(
        (child): child is HTMLElement =>
          child instanceof HTMLElement && child.hasAttribute('data-section'),
      )
      const sectionGaps = sections.slice(1).map((section, index) => {
        const prev = sections[index].getBoundingClientRect()
        const next = section.getBoundingClientRect()
        return Math.round(next.top - prev.bottom)
      })
      const palette = document.querySelector('[data-section="palette"]')!
      const paletteSubsections = [
        ...palette.querySelectorAll<HTMLElement>(':scope > div > div'),
      ]
      const subGaps = paletteSubsections.slice(1).map((item, index) => {
        const prev = paletteSubsections[index].getBoundingClientRect()
        const next = item.getBoundingClientRect()
        return Math.round(next.top - prev.bottom)
      })
      return { sectionGaps, subGaps }
    })
    expect(result.sectionGaps.length).toBeGreaterThan(0)
    expect(result.sectionGaps.every((gap) => gap === 40)).toBe(true)
    expect(result.subGaps.length).toBeGreaterThan(0)
    expect(result.subGaps.every((gap) => gap === 24)).toBe(true)
  })

  test('状态名统一 hd-text-small + ink-2；输入框/选项/卡片标签在上，按钮/开关标签在右', async ({
    page,
  }) => {
    await gotoDesign(page)
    const result = await page.evaluate(() => {
      const section = document.querySelector('[data-section="components"]')!
      const labels = [...section.querySelectorAll<HTMLElement>('.hd-text-small')]
      const labelColors = [...new Set(labels.map((label) => getComputedStyle(label).color))]
      const groups = [
        ...section.querySelectorAll<HTMLElement>('[data-control-group]'),
      ]
      const fieldLabels = groups
        .filter((group) =>
          group.querySelector('.hd-input, .hd-options, .hd-card'),
        )
        .map((group) => {
          const label = group.querySelector<HTMLElement>('.hd-text-small')
          const control = group.querySelector<HTMLElement>(
            '.hd-input, .hd-options, .hd-card',
          )
          if (!label || !control) return false
          return label.getBoundingClientRect().bottom <= control.getBoundingClientRect().top + 1
        })
      const sideLabels = groups
        .filter(
          (group) =>
            !group.querySelector('.hd-input, .hd-options, .hd-card') &&
            group.querySelector('.hd-btn, .hd-icon-btn, .hd-switch'),
        )
        .map((group) => {
          const label = group.querySelector<HTMLElement>('.hd-text-small')
          const control = group.querySelector<HTMLElement>(
            '.hd-btn, .hd-icon-btn, .hd-switch',
          )
          if (!label || !control) return false
          return label.getBoundingClientRect().left >= control.getBoundingClientRect().right - 1
        })
      return { labelColors, fieldLabels, sideLabels }
    })
    expect(result.labelColors).toEqual(['rgb(94, 89, 79)'])
    expect(result.fieldLabels.length).toBeGreaterThan(0)
    expect(result.fieldLabels.every(Boolean)).toBe(true)
    expect(result.sideLabels.length).toBeGreaterThan(0)
    expect(result.sideLabels.every(Boolean)).toBe(true)
  })

  test('分类色每行 4 个、名字在色块下面，色值不换行', async ({ page }) => {
    await gotoDesign(page)
    const result = await page.evaluate(() => {
      const palette = document.querySelector('[data-section="palette"]')!
      const grid = [...palette.querySelectorAll('.grid-cols-4')].find((element) =>
        element.querySelectorAll('.hd-bar').length === 12,
      )
      if (!grid) throw new Error('missing category grid')
      const cells = [...grid.children] as HTMLElement[]
      const firstRowTops = cells
        .slice(0, 4)
        .map((cell) => Math.round(cell.getBoundingClientRect().top))
      const fifthTop = Math.round(cells[4].getBoundingClientRect().top)
      const namesBelow = cells.every((cell) => {
        const bar = cell.querySelector('.hd-bar')!
        const name = cell.querySelector('span:nth-child(2)')!
        return name.getBoundingClientRect().top >= bar.getBoundingClientRect().bottom - 1
      })
      const nowrap = [
        ...palette.querySelectorAll<HTMLElement>('.whitespace-nowrap'),
      ].every((element) => getComputedStyle(element).whiteSpace === 'nowrap')
      return { firstRowTops, fifthTop, namesBelow, nowrap }
    })
    expect(new Set(result.firstRowTops).size).toBe(1)
    expect(result.fifthTop).toBeGreaterThan(result.firstRowTops[0])
    expect(result.namesBelow).toBe(true)
    expect(result.nowrap).toBe(true)
  })

  test('display 示例文字短且一行放得下', async ({ page }) => {
    await gotoDesign(page)
    const display = page.locator('[data-section="typography"] .hd-text-display')
    const metrics = await display.evaluate((element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return {
        text: element.textContent?.trim(),
        lines: range.getClientRects().length,
        height: element.getBoundingClientRect().height,
        fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }
    })
    expect(metrics.text).toBe('小日子 2026')
    expect(metrics.lines).toBe(1)
    expect(metrics.height).toBeLessThan(metrics.fontSize * 1.4)
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
  })

  test('页头示例「+」在最右边', async ({ page }) => {
    await gotoDesign(page)
    const tools = page.locator(
      '[data-phone-frame="page-header"] .hd-topbar__tools button',
    )
    await expect(tools).toHaveCount(3)
    await expect(tools.last()).toHaveAttribute('aria-label', '记一笔')
    const positions = await tools.evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().right),
    )
    expect(positions[2]).toBeGreaterThanOrEqual(positions[0])
    expect(positions[2]).toBeGreaterThanOrEqual(positions[1])
  })

  test('列表示例拆成两张卡：今天的事项每行有图标，设置每行没有图标', async ({
    page,
  }) => {
    await gotoDesign(page)
    const cards = page.locator('[data-showcase="list"] .hd-card--list')
    await expect(cards).toHaveCount(2)
    const first = await cards.nth(0).evaluate((card) => ({
      title: card.previousElementSibling?.textContent?.trim(),
      rows: card.querySelectorAll('.hd-row').length,
      icons: card.querySelectorAll('.hd-row .hd-row__icon').length,
    }))
    const second = await cards.nth(1).evaluate((card) => ({
      title: card.previousElementSibling?.textContent?.trim(),
      rows: card.querySelectorAll('.hd-row').length,
      icons: card.querySelectorAll('.hd-row .hd-row__icon').length,
    }))
    expect(first.title).toBe('今天的事项')
    expect(first.rows).toBeGreaterThan(0)
    expect(first.icons).toBe(first.rows)
    expect(second.title).toBe('设置')
    expect(second.rows).toBeGreaterThan(0)
    expect(second.icons).toBe(0)
  })
})
