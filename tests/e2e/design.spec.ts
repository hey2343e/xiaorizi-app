/// <reference lib="dom" />
import { gotoDesign } from './helpers.ts'
import { expect, test } from '@playwright/test'

const RGB = {
  lightPaper: 'rgb(244, 240, 230)',
  lightInk: 'rgb(31, 29, 26)',
  darkPaper: 'rgb(34, 33, 30)',
  darkInk: 'rgb(237, 232, 220)',
} as const

const SAMPLE_HEX = {
  paper: { light: '#F4F0E6', dark: '#22211E' },
  ink: { light: '#1F1D1A', dark: '#EDE8DC' },
  marker: {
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
  },
} as const

test.describe('/design 布局与分区', () => {
  test('各分区存在且顺序正确', async ({ page }) => {
    await gotoDesign(page)
    const headings = await page.locator('main h2').allTextContents()
    expect(headings.map((text) => text.trim())).toEqual([
      '组合小样',
      '色板',
      '字号层级',
      '图标和装饰',
      '组件及状态',
      '示例',
      '日历页',
      '反馈',
      '底部弹窗',
      '花期切换',
    ])

    const sections = await page
      .locator('main [data-section]')
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-section')),
      )
    expect(sections).toEqual([
      'theme',
      'samples',
      'palette',
      'typography',
      'icons',
      'components',
      'examples',
      'calendar',
      'feedback',
      'sheet',
      'flower',
    ])
  })

  test('360、390、412 宽和 125% 根字号下无横向滚动，吸顶区不占半屏', async ({
    page,
  }) => {
    for (const width of [360, 390, 412]) {
      await page.setViewportSize({ width, height: 640 })
      await gotoDesign(page)
      for (const fontSize of ['100%', '125%']) {
        await page.evaluate((size) => {
          document.documentElement.style.fontSize = size
        }, fontSize)
        await page.waitForTimeout(60)
        const metrics = await page.evaluate(() => {
          const header = document.querySelector<HTMLElement>(
            '[data-section="theme"]',
          )
          return {
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            bodyScrollWidth: document.body.scrollWidth,
            headerHeight: header ? header.getBoundingClientRect().height : 0,
            innerHeight: window.innerHeight,
          }
        })
        expect(metrics.scrollWidth, `${width}px ${fontSize}`).toBeLessThanOrEqual(
          metrics.clientWidth,
        )
        expect(
          metrics.bodyScrollWidth,
          `${width}px ${fontSize} body`,
        ).toBeLessThanOrEqual(metrics.clientWidth)
        if (width === 360 && fontSize === '125%') {
          expect(metrics.headerHeight).toBeLessThanOrEqual(
            metrics.innerHeight / 2,
          )
        }
      }
    }
  })

  test('吸顶切换器不遮挡键盘焦点所在的内容', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await gotoDesign(page)
    const target = page.getByRole('button', { name: '主要', exact: true }).first()
    await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight)
    })
    await target.focus()
    await page.evaluate(() => {
      document.activeElement?.scrollIntoView({ block: 'start' })
    })
    await expect(target).toBeFocused()
    const metrics = await page.evaluate(() => {
      const active = document.activeElement
      const header = document.querySelector('[data-section="theme"]')
      if (!active || !header) throw new Error('missing focused element or header')
      return {
        top: active.getBoundingClientRect().top,
        bottom: active.getBoundingClientRect().bottom,
        headerBottom: header.getBoundingClientRect().bottom,
        innerHeight: window.innerHeight,
      }
    })
    expect(metrics.top).toBeGreaterThanOrEqual(metrics.headerBottom - 1)
    expect(metrics.bottom).toBeLessThanOrEqual(metrics.innerHeight + 1)
  })

  test('8 个小样在浅色页和夜间页里的纸色、墨色、马克笔色都正确', async ({
    page,
  }) => {
    for (const root of [
      { base: 'light', marker: 'green' },
      { base: 'dark', marker: 'pink' },
    ] as const) {
      await gotoDesign(page, `?base=${root.base}&marker=${root.marker}`)
      await expect(page.locator('[data-sample]')).toHaveCount(8)
      const samples = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-sample]')].map(
          (element) => {
            const style = getComputedStyle(element)
            const rect = element.getBoundingClientRect()
            return {
              sample: element.getAttribute('data-sample'),
              paper: element.getAttribute('data-paper'),
              marker: element.getAttribute('data-marker'),
              backgroundColor: style.backgroundColor,
              color: style.color,
              paperValue: style.getPropertyValue('--paper').trim().toUpperCase(),
              inkValue: style.getPropertyValue('--ink').trim().toUpperCase(),
              markerValue: style
                .getPropertyValue('--marker')
                .trim()
                .toUpperCase(),
              left: Math.round(rect.left),
              top: Math.round(rect.top + window.scrollY),
            }
          },
        ),
      )
      expect(samples).toHaveLength(8)
      for (const sample of samples) {
        const paper = sample.paper as 'light' | 'dark'
        const marker = sample.marker as keyof (typeof SAMPLE_HEX.marker)['light']
        expect(sample.sample).toBe(`${marker}-${paper}`)
        const expectedPaper = SAMPLE_HEX.paper[paper]
        const expectedInk = SAMPLE_HEX.ink[paper]
        const expectedMarker = SAMPLE_HEX.marker[paper][marker]
        expect(sample.paperValue).toBe(expectedPaper)
        expect(sample.inkValue).toBe(expectedInk)
        expect(sample.markerValue).toBe(expectedMarker)
        expect(sample.backgroundColor).toBe(
          paper === 'light' ? RGB.lightPaper : RGB.darkPaper,
        )
        expect(sample.color).toBe(
          paper === 'light' ? RGB.lightInk : RGB.darkInk,
        )
      }
      expect(new Set(samples.map((sample) => sample.left)).size).toBe(2)
      expect(new Set(samples.map((sample) => sample.top)).size).toBe(4)

      const pageColors = await page.evaluate(() => ({
        body: getComputedStyle(document.body).backgroundColor,
        page: getComputedStyle(document.querySelector('main')!).backgroundColor,
      }))
      expect(pageColors.body).toBe(pageColors.page)
      expect(pageColors.page).toBe(
        root.base === 'light' ? RGB.lightPaper : RGB.darkPaper,
      )
    }
  })

  test('色板颜色名和色值从令牌实时读取，切换主题后更新', async ({ page }) => {
    await gotoDesign(page, '?base=light&marker=yellow')
    const palette = page.locator('[data-section="palette"]')
    await expect(palette.getByText('纸与墨')).toBeVisible()
    await expect(palette.getByText('马克笔', { exact: true })).toBeVisible()
    await expect(palette.getByText('语义色')).toBeVisible()
    await expect(palette.getByText('类型色')).toBeVisible()
    await expect(palette.getByText('12 分类色')).toBeVisible()
    await expect(palette.getByText('花期色')).toBeVisible()
    await expect(palette.getByText('放假荧光笔')).toBeVisible()
    await expect(palette.locator('.hd-bar')).toHaveCount(12)
    await expect(palette.locator('.hd-dot')).toHaveCount(4)
    await expect(
      palette.getByText('#F4F0E6', { exact: true }).first(),
    ).toBeVisible()
    await expect(
      palette.getByText('#F5D565', { exact: true }).first(),
    ).toBeVisible()
    await expect(
      palette.getByText('#C9EDA8', { exact: true }),
    ).toBeVisible()

    await page
      .getByRole('radiogroup', { name: '底色' })
      .getByRole('radio', { name: '夜间手账' })
      .click()
    await expect(
      palette.getByText('#22211E', { exact: true }).first(),
    ).toBeVisible()
    await expect(
      palette.getByText('#E8C547', { exact: true }).first(),
    ).toBeVisible()
    await expect(
      palette.getByText('#36501F', { exact: true }),
    ).toBeVisible()
    await expect(palette.getByText('#F4F0E6', { exact: true })).toHaveCount(0)
  })

  test('色板每个色值不单独折到下一行，名称太长时名称换行、色值跟着变量名', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await gotoDesign(page)
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    await page.waitForTimeout(80)
    const result = await page.evaluate(() => {
      const palette = document.querySelector('[data-section="palette"]')!
      const rows = [
        ...palette.querySelectorAll<HTMLElement>('[data-palette-row]'),
      ]
      const bad: string[] = []
      for (const row of rows) {
        const values = [
          ...row.querySelectorAll<HTMLElement>('.hd-text-small.hd-num'),
        ].filter((element) => !element.classList.contains('inline-flex'))
        if (values.length === 0) continue
        const tokenSpan = [
          ...row.querySelectorAll<HTMLElement>('span'),
        ].find((element) =>
          /^--[a-z0-9-]+$/.test(element.textContent?.trim() ?? ''),
        )
        const nameSpan = row.querySelector<HTMLElement>(
          '.hd-text-body, .hd-text-strong',
        )
        const rowRect = row.getBoundingClientRect()
        for (const value of values) {
          const valueRect = value.getBoundingClientRect()
          const valueCenter = valueRect.top + valueRect.height / 2
          const rowOverflow =
            valueRect.left < rowRect.left - 0.5 ||
            valueRect.right > rowRect.right + 0.5 ||
            valueRect.top < rowRect.top - 0.5 ||
            valueRect.bottom > rowRect.bottom + 0.5
          if (rowOverflow) bad.push(`${row.textContent}: 色值超出这一行`)
          if (getComputedStyle(value).whiteSpace !== 'nowrap') {
            bad.push(`${row.textContent}: 色值没有禁止换行`)
          }
          if (row.hasAttribute('data-type')) {
            const group = value.parentElement!
            if (getComputedStyle(group).whiteSpace !== 'nowrap') {
              bad.push(`${row.textContent}: 类型色标签和色值可分开换行`)
            }
            const range = document.createRange()
            const textNode = [...group.childNodes].find(
              (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
            )
            if (textNode) {
              range.selectNodeContents(textNode)
              const labelRect = range.getBoundingClientRect()
              const labelCenter = labelRect.top + labelRect.height / 2
              if (Math.abs(labelCenter - valueCenter) > 4) {
                bad.push(`${row.textContent}: 标签和色值不在同一行`)
              }
            }
          } else if (tokenSpan) {
            const tokenRect = tokenSpan.getBoundingClientRect()
            const tokenCenter = tokenRect.top + tokenRect.height / 2
            if (Math.abs(tokenCenter - valueCenter) > 4) {
              bad.push(`${row.textContent}: 变量名和色值不在同一行`)
            }
            if (
              tokenRect.left < rowRect.left - 0.5 ||
              tokenRect.right > rowRect.right + 0.5
            ) {
              bad.push(`${row.textContent}: 变量名超出这一行`)
            }
          } else if (nameSpan) {
            const nameRect = nameSpan.getBoundingClientRect()
            const nameCenter = nameRect.top + nameRect.height / 2
            if (Math.abs(nameCenter - valueCenter) > 4) {
              bad.push(`${row.textContent}: 名称和色值不在同一行`)
            }
          }
        }
      }
      const longNameRow = rows.find((row) =>
        row.textContent?.includes('正文、主要按钮、图标、线条'),
      )
      const longName = longNameRow?.querySelector<HTMLElement>('.hd-text-body')
      const longNameStyle = longName ? getComputedStyle(longName) : null
      const longNameLineHeight = longNameStyle
        ? Number.parseFloat(longNameStyle.lineHeight) ||
          Number.parseFloat(longNameStyle.fontSize) * 1.4
        : 0
      return {
        rowCount: rows.length,
        bad,
        longNameLines: longName
          ? longName.getBoundingClientRect().height / longNameLineHeight
          : 0,
        longNameOverflow: longName
          ? longName.scrollWidth - longName.clientWidth
          : 0,
        pageScrollWidth: document.documentElement.scrollWidth,
        pageClientWidth: document.documentElement.clientWidth,
      }
    })
    expect(result.rowCount).toBeGreaterThan(20)
    expect(result.bad).toEqual([])
    expect(result.longNameLines).toBeGreaterThan(1.2)
    expect(result.longNameOverflow).toBeLessThanOrEqual(1)
    expect(result.pageScrollWidth).toBeLessThanOrEqual(result.pageClientWidth)
  })

  test('字号层级写出名称、大小，并有中文和数字示例', async ({ page }) => {
    await gotoDesign(page)
    const typography = page.locator('[data-section="typography"]')
    for (const name of [
      'display',
      'title',
      'headline',
      'body-strong',
      'body',
      'label',
      'date',
      'sub',
      'small',
      'micro',
    ]) {
      await expect(typography.getByText(name, { exact: true })).toBeVisible()
    }
    await expect(typography.getByText('34px / 2.125rem')).toBeVisible()
    await expect(typography.getByText('14px / 0.875rem')).toBeVisible()
    await expect(
      typography.getByText('小日子 2026-12-22 08:30').first(),
    ).toBeVisible()

    const metrics = await typography.evaluate((section) => {
      const rows = [...section.querySelectorAll('.flex.flex-col.gap-2')]
      return rows.map((row) => {
        const sample = row.querySelector<HTMLElement>('div:nth-child(2)')
        if (!sample) return null
        const style = getComputedStyle(sample)
        return {
          text: sample.textContent ?? '',
          fontSize: style.fontSize,
        }
      })
    })
    expect(metrics.map((item) => item?.fontSize)).toEqual([
      '34px',
      '20px',
      '17px',
      '16px',
      '16px',
      '14px',
      '15px',
      '13px',
      '12px',
      '10px',
    ])
    for (const item of metrics) {
      expect(item?.text).toContain('小日子')
      expect(item?.text).toContain('2026')
    }
  })

  test('图标和装饰每行 4 个并标出文件名（不带 .svg）', async ({ page }) => {
    await gotoDesign(page)
    const section = page.locator('[data-section="icons"]')
    const items = section.locator('.grid > div')
    await expect(items.first()).toBeVisible()
    await expect(section.getByText('alert', { exact: true })).toBeVisible()
    await expect(section.getByText('divider', { exact: true })).toBeVisible()
    await expect(
      section.getByText('today-circle', { exact: true }),
    ).toBeVisible()
    await expect(section.getByText(/\.svg/)).toHaveCount(0)

    const layout = await section.evaluate((element) => {
      const cells = [...element.querySelectorAll<HTMLElement>('.grid > div')]
      return {
        firstRowTops: cells
          .slice(0, 4)
          .map((cell) => Math.round(cell.getBoundingClientRect().top)),
        fifthTop: cells[4]
          ? Math.round(cells[4].getBoundingClientRect().top)
          : null,
        count: cells.length,
      }
    })
    expect(new Set(layout.firstRowTops).size).toBe(1)
    expect(layout.fifthTop).not.toBeNull()
    expect(layout.fifthTop!).toBeGreaterThan(layout.firstRowTops[0])
    expect(layout.count).toBeGreaterThan(4)
  })

  test('没有外部网络请求，没有未捕获错误和控制台报错', async ({ page }) => {
    const externalRequests: string[] = []
    const errors: string[] = []
    page.on('request', (request) => {
      const url = request.url()
      if (!/^https?:/i.test(url)) return
      const parsed = new URL(url)
      if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
        externalRequests.push(url)
      }
    })
    page.on('pageerror', (error) => {
      errors.push(error.message)
    })
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })

    await gotoDesign(page)
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页' }),
    ).toBeVisible()
    await page
      .getByRole('radiogroup', { name: '马克笔' })
      .getByRole('radio', { name: '粉' })
      .click()
    await page
      .getByRole('radiogroup', { name: '底色' })
      .getByRole('radio', { name: '夜间手账' })
      .click()
    await page.waitForTimeout(100)

    expect(externalRequests).toEqual([])
    expect(errors).toEqual([])
  })
})
