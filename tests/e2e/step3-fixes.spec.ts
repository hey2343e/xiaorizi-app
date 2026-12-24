/// <reference lib="dom" />
import { readFileSync, readdirSync } from 'node:fs'
import { gotoDesign, gotoHarness } from './helpers.ts'
import { expect, test } from '@playwright/test'

const MARKERS = ['yellow', 'pink', 'blue', 'green'] as const
const MARKER_COLORS = {
  light: {
    yellow: '#F5D565',
    pink: '#F4B6C8',
    blue: '#A9C8F5',
    green: '#A8DDB5',
  },
  dark: {
    yellow: '#E8C547',
    pink: '#E58FAA',
    blue: '#7FA6E8',
    green: '#7CC79A',
  },
} as const

const DISABLED_ICONS = ['flower.svg', 'flower-outline.svg', 'checkbox-off.svg']

function readSvgFiles(): Record<string, string> {
  const result: Record<string, string> = {}
  for (const dir of ['icons', 'decor']) {
    const url = new URL(`../../src/design/assets/${dir}/`, import.meta.url)
    for (const file of readdirSync(url)) {
      if (!file.endsWith('.svg') || DISABLED_ICONS.includes(file)) continue
      result[file.replace(/\.svg$/, '')] = readFileSync(
        new URL(file, url),
        'utf8',
      ).trim()
    }
  }
  return result
}

test('按钮 300ms 内外观不变，aria-disabled 与 data-loading 同时出现', async ({
  page,
}) => {
  await gotoHarness(page, 'buttons')
  const button = page.locator('[data-testid="slow"]')
  await button.scrollIntoViewIfNeeded()
  const styleOf = () =>
    button.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        background: style.backgroundColor,
        borderColor: style.borderTopColor,
        borderStyle: style.borderTopStyle,
        color: style.color,
        ariaDisabled: element.getAttribute('aria-disabled'),
        loading: element.hasAttribute('data-loading'),
      }
    })

  const before = await styleOf()
  const initial = await page.evaluate(() => {
    const element = document.querySelector<HTMLButtonElement>(
      '[data-testid="slow"]',
    )!
    ;(window as unknown as Record<string, unknown>).__loadingShownAt = null
    ;(window as unknown as Record<string, unknown>).__clickedAt =
      performance.now()
    const observer = new MutationObserver(() => {
      const state = window as unknown as Record<string, unknown>
      if (element.hasAttribute('data-loading') && state.__loadingShownAt === null) {
        state.__loadingShownAt = performance.now()
      }
    })
    observer.observe(element, {
      attributes: true,
      attributeFilter: ['data-loading'],
    })
    ;(window as unknown as Record<string, unknown>).__loadingObserver = observer
    element.click()
    return {
      loadingRightAfterClick: element.hasAttribute('data-loading'),
      ariaDisabled: element.getAttribute('aria-disabled'),
    }
  })
  expect(initial.loadingRightAfterClick).toBe(false)
  expect(initial.ariaDisabled).toBeNull()

  await expect
    .poll(() => button.getAttribute('data-loading'), { timeout: 2000 })
    .toBe('')
  const timing = await page.evaluate(() => {
    const state = window as unknown as {
      __loadingShownAt: number | null
      __clickedAt: number
      __loadingObserver: MutationObserver
    }
    state.__loadingObserver.disconnect()
    return {
      delay:
        state.__loadingShownAt === null
          ? null
          : state.__loadingShownAt - state.__clickedAt,
      counts: (window as unknown as { __counts: { slow: number } }).__counts,
    }
  })
  expect(timing.delay).not.toBeNull()
  expect(timing.delay ?? 0).toBeGreaterThanOrEqual(285)
  expect(timing.counts.slow).toBe(1)

  const during = await styleOf()
  expect(during.ariaDisabled).toBe('true')
  expect(during.background).toBe(before.background)
  expect(during.borderColor).toBe(before.borderColor)
  expect(during.borderStyle).toBe(before.borderStyle)
  expect(during.color).toBe(before.color)
  expect(during.loading).toBe(true)
})

test('150ms 完成的操作全程外观不变，也不出现禁用或加载标记', async ({
  page,
}) => {
  await gotoHarness(page, 'buttons')
  const result = await page.evaluate(async () => {
    const element = document.querySelector<HTMLButtonElement>(
      '[data-testid="short"]',
    )
    if (!element) throw new Error('missing short run button')
    element.scrollIntoView({ block: 'center' })
    const read = () => {
      const style = getComputedStyle(element)
      return {
        background: style.backgroundColor,
        borderColor: style.borderTopColor,
        borderStyle: style.borderTopStyle,
        color: style.color,
        ariaDisabled: element.getAttribute('aria-disabled'),
        loading: element.hasAttribute('data-loading'),
      }
    }
    const before = read()
    element.click()
    const changes: Record<string, unknown>[] = []
    const started = performance.now()
    while (performance.now() - started < 230) {
      await new Promise((resolve) => window.setTimeout(resolve, 10))
      const now = read()
      if (
        now.background !== before.background ||
        now.borderColor !== before.borderColor ||
        now.borderStyle !== before.borderStyle ||
        now.color !== before.color ||
        now.ariaDisabled !== null ||
        now.loading
      ) {
        changes.push({ at: performance.now() - started, ...now })
      }
    }
    return {
      changes,
      runs: (window as unknown as { __counts: { short: number } }).__counts
        .short,
      labelDisplay: getComputedStyle(
        element.querySelector<HTMLElement>('.hd-btn__label')!,
      ).display,
    }
  })
  expect(result.changes).toEqual([])
  expect(result.runs).toBe(1)
  expect(result.labelDisplay).not.toBe('none')
})

test('长文字按钮用真实鼠标按下松开后，加载前后宽度不变窄', async ({
  page,
}) => {
  await gotoHarness(page, 'buttons')
  const button = page.locator('[data-testid="long"]')
  await button.scrollIntoViewIfNeeded()
  const before = await button.boundingBox()
  expect(before).not.toBeNull()

  await page.mouse.move(
    before!.x + before!.width / 2,
    before!.y + before!.height / 2,
  )
  await page.mouse.down()
  await page.waitForTimeout(120)
  await page.mouse.up()

  await expect
    .poll(() => button.getAttribute('data-loading'), { timeout: 2000 })
    .toBe('')
  const during = await button.boundingBox()
  expect(during).not.toBeNull()
  expect(during!.width).toBeGreaterThanOrEqual(before!.width - 0.5)
  expect(
    await page.evaluate(
      () => (window as unknown as { __counts: { long: number } }).__counts.long,
    ),
  ).toBe(1)
  expect(await button.getAttribute('data-loading')).toBe('')
})

test('onClick 返回的 Promise 失败后恢复加载状态并继续抛出错误', async ({
  page,
}) => {
  await gotoHarness(page, 'buttons')
  const button = page.locator('[data-testid="fail"]')
  await button.scrollIntoViewIfNeeded()

  const rejection = page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        window.addEventListener(
          'unhandledrejection',
          (event) => {
            const reason = (event as PromiseRejectionEvent).reason
            resolve(reason instanceof Error ? reason.message : String(reason))
            event.preventDefault()
          },
          { once: true },
        )
      }),
  )

  await button.click()
  await expect
    .poll(() => button.getAttribute('data-loading'), { timeout: 2000 })
    .toBe('')
  await expect(button).toHaveAttribute('aria-disabled', 'true')

  const reason = await Promise.race([
    rejection,
    new Promise<string>((resolve) => {
      setTimeout(() => resolve('__timeout__'), 2500)
    }),
  ])
  expect(reason).toBe('保存失败')

  await expect
    .poll(() => button.getAttribute('data-loading'), { timeout: 2000 })
    .toBeNull()
  await expect
    .poll(() => button.getAttribute('aria-disabled'), { timeout: 2000 })
    .toBeNull()
  await expect(button.locator('.hd-btn__label')).toBeVisible()
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __counts: { fail: number } }).__counts.fail,
    ),
  ).toBe(1)
})

test('四种马克笔在浅色与夜间中任意嵌套都取各自颜色', async ({ page }) => {
  for (const paper of ['light', 'dark'] as const) {
    for (const outer of MARKERS) {
      await gotoDesign(page, `?base=${paper}&marker=${outer}`)
      const values = await page.evaluate((markers) => {
        const host = document.createElement('div')
        document.body.appendChild(host)
        let parent: HTMLElement = host
        const result: { marker: string; value: string }[] = []
        for (const marker of markers) {
          const element = document.createElement('div')
          element.setAttribute('data-marker', marker)
          parent.appendChild(element)
          parent = element
          result.push({
            marker,
            value: getComputedStyle(element)
              .getPropertyValue('--marker')
              .trim()
              .toUpperCase(),
          })
        }
        host.remove()
        return result
      }, [...MARKERS])
      for (const item of values) {
        expect(
          item.value,
          `${paper}/${outer} 内层 ${item.marker}`,
        ).toBe(MARKER_COLORS[paper][item.marker as (typeof MARKERS)[number]])
      }
    }
  }
})

test('图标渲染结果与仓库里的素材文件内容一致', async ({ page }) => {
  const rawFiles = readSvgFiles()
  await gotoDesign(page)
  const rendered = await page.evaluate(() => {
    const section = document.querySelector('[data-section="icons"]')
    if (!section) throw new Error('missing icons section')
    return Object.fromEntries(
      [...section.querySelectorAll<HTMLElement>('.grid > div')].map(
        (cell) => [
          cell.querySelector('span')?.textContent?.replace(/\.svg$/, '') ?? '',
          cell.querySelector('svg')?.outerHTML ?? '',
        ],
      ),
    )
  })
  const mismatches = await page.evaluate(
    ({ rawFiles, rendered }) => {
      const canonical = (svg: string): string => {
        const el = new DOMParser().parseFromString(svg, 'image/svg+xml')
          .documentElement
        if (el.tagName.toLowerCase() !== 'svg') return svg
        const attrs = [...el.attributes]
          .filter(
            (attr) =>
              attr.name !== 'aria-hidden' &&
              attr.name !== 'class' &&
              attr.name !== 'style',
          )
          .map((attr) => `${attr.name}="${attr.value}"`)
          .sort()
          .join(' ')
        const children = [...el.children]
          .map((child) => {
            const childAttrs = [...child.attributes]
              .map((attr) => `${attr.name}="${attr.value}"`)
              .sort()
              .join(' ')
            return `<${child.tagName} ${childAttrs}/>`
          })
          .join('')
        return `${attrs} || ${children}`
      }
      return Object.entries(rawFiles)
        .filter(([name, raw]) => !rendered[name] || canonical(rendered[name]) !== canonical(raw))
        .map(([name]) => name)
    },
    { rawFiles, rendered },
  )
  expect(mismatches).toEqual([])
  expect(Object.keys(rendered).sort()).toEqual(Object.keys(rawFiles).sort())
})

test('换掉素材文件内容时渲染结果跟着变（不是手抄在代码里）', async ({
  page,
}) => {
  await page.route(
    /\/src\/design\/assets\/icons\/alert\.svg\?import&raw$/,
    async (route) => {
      const response = await route.fetch()
      const body = await response.text()
      const changed = body.replace(
        '<path d=\\"M12.1',
        '<path data-from-asset=\\"changed\\" d=\\"M12.1',
      )
      expect(changed).not.toBe(body)
      await route.fulfill({ response, body: changed })
    },
  )
  await gotoDesign(page)
  const attr = await page.evaluate(() => {
    const cells = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-section="icons"] .grid > div',
      ),
    ]
    const cell = cells.find(
      (item) => item.querySelector('span')?.textContent === 'alert',
    )
    return cell?.querySelector('svg path')?.getAttribute('data-from-asset')
  })
  expect(attr).toBe('changed')
})

test('图标与文件名都不超出格子，文件名按 - 换行', async ({
  page,
}) => {
  await gotoDesign(page)
  const overflowingIcons = await page.evaluate(() => {
    const cells = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-section="icons"] .grid > div',
      ),
    ]
    const bad: string[] = []
    for (const cell of cells) {
      const cellRect = cell.getBoundingClientRect()
      for (const svg of cell.querySelectorAll('svg')) {
        const rect = svg.getBoundingClientRect()
        if (
          rect.left < cellRect.left - 0.5 ||
          rect.right > cellRect.right + 0.5 ||
          rect.top < cellRect.top - 0.5 ||
          rect.bottom > cellRect.bottom + 0.5
        ) {
          bad.push(cell.textContent ?? '')
        }
      }
    }
    return bad
  })
  expect(overflowingIcons).toEqual([])

  const wrapStructure = await page.evaluate(() => {
    const names = ['avatar-default', 'calendar-flower', 'chevron-right']
    const spans = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-section="icons"] .grid > div > span',
      ),
    ]
    return names.map((name) => {
      const span = spans.find((item) => item.textContent === name)
      if (!span) {
        return {
          name,
          found: false,
          bad: true,
          segments: [] as string[],
          wordBreak: '',
          whiteSpace: '',
        }
      }
      const segments: string[] = []
      let current = ''
      let bad = false
      for (const node of [...span.childNodes]) {
        if (node.nodeType === Node.TEXT_NODE) {
          current += node.textContent ?? ''
        } else if (node.nodeName === 'WBR') {
          if (!current.endsWith('-')) bad = true
          segments.push(current)
          current = ''
        } else {
          bad = true
        }
      }
      segments.push(current)
      return {
        name,
        found: true,
        bad,
        segments,
        wordBreak: getComputedStyle(span).wordBreak,
        whiteSpace: getComputedStyle(span).whiteSpace,
      }
    })
  })
  expect(wrapStructure).toHaveLength(3)
  for (const item of wrapStructure) {
    expect(item.found, item.name).toBe(true)
    if (!item.found) continue
    expect(item.bad, item.name).toBe(false)
    expect(item.segments.join('')).toBe(item.name)
    expect(item.segments.length).toBeGreaterThan(1)
    for (const segment of item.segments.slice(0, -1)) {
      expect(segment.endsWith('-'), item.name).toBe(true)
    }
    expect(item.wordBreak, item.name).toBe('normal')
    expect(item.whiteSpace, item.name).not.toBe('nowrap')
  }

  await page.setViewportSize({ width: 360, height: 640 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await page.waitForTimeout(80)
  const metrics = await page.evaluate(() => {
    const spans = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-section="icons"] .grid > div > span',
      ),
    ]
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      wordBreaks: spans.map((span) => getComputedStyle(span).wordBreak),
      overflowing: spans
        .filter((span) => {
          const rect = span.getBoundingClientRect()
          const parent = span.parentElement!.getBoundingClientRect()
          return (
            span.scrollWidth > span.clientWidth + 1 ||
            rect.left < parent.left - 1 ||
            rect.right > parent.right + 1
          )
        })
        .map((span) => span.textContent),
    }
  })
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  expect(metrics.wordBreaks.every((value) => value === 'normal')).toBe(true)
  expect(metrics.overflowing).toEqual([])
})

test('控件和状态名成组不拆开，补文字按钮禁用和卡片列表样式', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await gotoDesign(page)
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await page.waitForTimeout(80)
  const metrics = await page.evaluate(() => {
    const section = document.querySelector('[data-section="components"]')
    if (!section) throw new Error('missing components section')
    const labels = [...section.querySelectorAll<HTMLElement>('.hd-text-small')]
    const groups = [...section.querySelectorAll<HTMLElement>('[data-control-group]')]
    return {
      labelCount: labels.length,
      ungrouped: labels
        .filter((label) => !label.closest('[data-control-group]'))
        .map((label) => label.textContent),
      multiControl: groups
        .map((group) => ({
          html: group.innerHTML.slice(0, 80),
          count: group.querySelectorAll(
            '.hd-btn, .hd-icon-btn, .hd-input, .hd-switch, .hd-check, .hd-options, .hd-card',
          ).length,
        }))
        .filter((item) => item.count > 1),
      overflowing: groups
        .filter((group) => {
          const rect = group.getBoundingClientRect()
          const parent = group.parentElement?.getBoundingClientRect()
          return parent ? rect.width > parent.width + 1 : false
        })
        .map((group) => group.textContent),
      groupCount: groups.length,
    }
  })
  expect(metrics.groupCount).toBeGreaterThan(15)
  expect(metrics.ungrouped).toEqual([])
  expect(metrics.multiControl).toEqual([])
  expect(metrics.overflowing).toEqual([])

  const disabledText = page.getByRole('button', { name: '禁用文字' })
  await expect(disabledText).toBeDisabled()
  await expect(page.getByText('文字 · 禁用', { exact: true })).toBeVisible()
  const listCards = page.locator('.hd-card--list')
  await expect(listCards).toHaveCount(6)
  const firstListCard = listCards.filter({ hasText: '第一行' })
  await expect(firstListCard).toHaveCount(1)
  await expect(firstListCard.locator('.hd-row')).toHaveCount(2)
})

test('页面中部用方向键换主题不会改变滚动位置', async ({ page }) => {
  await gotoDesign(page, '?base=light&marker=yellow')
  const markerGroup = page.getByRole('radiogroup', { name: '马克笔' })
  await markerGroup.getByRole('radio', { name: '黄' }).focus()
  await page.evaluate(() => window.scrollTo(0, 1200))
  await page.waitForTimeout(80)
  const beforeMarker = await page.evaluate(() => window.scrollY)
  await page.keyboard.press('ArrowRight')
  await expect(markerGroup.getByRole('radio', { name: '粉' })).toBeChecked()
  await page.waitForTimeout(120)
  const afterMarker = await page.evaluate(() => window.scrollY)
  expect(Math.abs(afterMarker - beforeMarker)).toBeLessThanOrEqual(1)

  const baseGroup = page.getByRole('radiogroup', { name: '底色' })
  await baseGroup.getByRole('radio', { name: '浅色纸' }).focus()
  await page.evaluate(() => window.scrollTo(0, 1500))
  await page.waitForTimeout(80)
  const beforeBase = await page.evaluate(() => window.scrollY)
  await page.keyboard.press('ArrowRight')
  await expect(baseGroup.getByRole('radio', { name: '夜间手账' })).toBeChecked()
  await page.waitForTimeout(120)
  const afterBase = await page.evaluate(() => window.scrollY)
  expect(Math.abs(afterBase - beforeBase)).toBeLessThanOrEqual(1)
})

test('七个基础组件都把 ref 传到真实 DOM 节点', async ({ page }) => {
  await gotoHarness(page, 'refs')
  const refs = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-ref-forwarded]')].map(
      (element) => element.dataset.refForwarded,
    ),
  )
  expect(refs.sort()).toEqual(
    [
      'button',
      'checkbox',
      'icon-button',
      'input',
      'radio-options',
      'switch',
      'toggle-options',
    ].sort(),
  )
  const results = await page.evaluate(
    () =>
      (window as unknown as { __refResults: Record<string, boolean> })
        .__refResults,
  )
  expect(Object.values(results).every(Boolean)).toBe(true)
})
