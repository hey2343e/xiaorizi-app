/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { gotoDesign } from './helpers.ts'

const SHOWCASE = '[data-showcase="period-log"]'

function section(page: Page) {
  return page.locator(SHOWCASE)
}

function mainForm(page: Page) {
  return section(page).getByRole('group', { name: '今日记录', exact: true })
}

function offlineForm(page: Page) {
  return section(page).getByRole('group', { name: '断网时', exact: true })
}

async function leverPoint(
  slider: ReturnType<Page['locator']>,
  ratio: number,
): Promise<{ x: number; y: number }> {
  const box = await slider.boundingBox()
  if (!box) throw new Error('找不到拨杆')
  return {
    x: box.x + 20 + ratio * (box.width - 40),
    y: box.y + box.height / 2,
  }
}

test.describe('今日记录：流量拨杆', () => {
  test('拖、点刻度、方向键、删除键回到没记；拖的时候页面不跟着滚', async ({
    page,
  }) => {
    await gotoDesign(page)
    const form = mainForm(page)
    const slider = form.getByRole('slider', { name: '流量' })
    await slider.scrollIntoViewIfNeeded()
    const label = form.locator('.hd-log__name em').first()

    await expect(slider).toHaveAttribute('aria-valuetext', '没记')
    await expect(slider).toHaveAttribute('data-none', '')
    await expect(label).toHaveText('没记')
    await expect(label).toHaveAttribute('data-none', 'true')

    // 点第二档刻度（中）
    const tick = await leverPoint(slider, 2 / 3)
    await page.mouse.click(tick.x, tick.y)
    await expect(slider).toHaveAttribute('aria-valuetext', '中')
    await expect(label).toHaveText('中')
    await expect(label).not.toHaveAttribute('data-none')

    // 从左边拖到右边（多），途中页面不滚
    const before = await page.evaluate(() => window.scrollY)
    const start = await leverPoint(slider, 0.1)
    const end = await leverPoint(slider, 0.92)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y + 5, { steps: 10 })
    expect(await page.evaluate(() => window.scrollY)).toBe(before)
    await page.mouse.up()
    await expect(slider).toHaveAttribute('aria-valuetext', '多')
    await expect(label).toHaveText('多')

    // 方向键换档
    await slider.focus()
    await page.keyboard.press('ArrowLeft')
    await expect(slider).toHaveAttribute('aria-valuetext', '中')
    await page.keyboard.press('ArrowRight')
    await expect(slider).toHaveAttribute('aria-valuetext', '多')
    await page.keyboard.press('Home')
    await expect(slider).toHaveAttribute('aria-valuetext', '无')
    await expect(label).toHaveText('无')
    await expect(label).not.toHaveAttribute('data-none')

    // 删除键回到没记
    await page.keyboard.press('Delete')
    await expect(slider).toHaveAttribute('aria-valuetext', '没记')
    await expect(label).toHaveText('没记')
    await expect(label).toHaveAttribute('data-none', 'true')

    // 再点一次已选的那档也变回没记
    const noneTick = await leverPoint(slider, 0)
    await page.mouse.click(noneTick.x, noneTick.y)
    await expect(slider).toHaveAttribute('aria-valuetext', '无')
    await page.mouse.click(noneTick.x, noneTick.y)
    await expect(slider).toHaveAttribute('aria-valuetext', '没记')
  })
})

test.describe('今日记录：心情花盘', () => {
  test('点开再选、按住滑过去松手、选已选的变没记、Esc 和返回键关掉、焦点回到按钮', async ({
    page,
  }) => {
    await gotoDesign(page)
    const form = mainForm(page)
    const mood = form.getByRole('button', { name: /^心情：/ })
    await mood.scrollIntoViewIfNeeded()
    await expect(mood).toHaveAttribute('aria-label', '心情：没记')

    // 点开再选
    await mood.click()
    const bloom = page.locator('.hd-bloom')
    await expect(bloom).toBeVisible()
    await expect(bloom).toHaveAttribute('data-mode', 'flower')
    await expect(bloom.locator('.hd-petal')).toHaveCount(7)
    await page.getByRole('button', { name: '开心', exact: true }).click()
    await expect(bloom).toHaveCount(0)
    await expect(mood).toHaveAttribute('aria-label', '心情：开心')
    await expect(mood).toBeFocused()

    // 选已选的变没记
    await mood.click()
    await page.getByRole('button', { name: '开心', exact: true }).click()
    await expect(mood).toHaveAttribute('aria-label', '心情：没记')

    // 按住开花，滑到第三片「敏感」松手
    const moodBox = await mood.boundingBox()
    if (!moodBox) throw new Error('找不到心情按钮')
    await page.mouse.move(
      moodBox.x + moodBox.width / 2,
      moodBox.y + moodBox.height / 2,
    )
    await page.mouse.down()
    await expect(bloom).toBeVisible()
    const core = await bloom.locator('.hd-bloom__core').boundingBox()
    if (!core) throw new Error('找不到花心')
    const angle = (2 * Math.PI * 2) / 7
    const cx = core.x + core.width / 2
    const cy = core.y + core.height / 2
    await page.mouse.move(cx + Math.sin(angle) * 90, cy - Math.cos(angle) * 90, {
      steps: 8,
    })
    await page.mouse.up()
    await expect(bloom).toHaveCount(0)
    await expect(mood).toHaveAttribute('aria-label', '心情：敏感')
    await expect(mood).toBeFocused()

    // Esc 关掉
    await mood.click()
    await expect(bloom).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(bloom).toHaveCount(0)
    await expect(mood).toBeFocused()

    // 手机返回键关掉，不离开页面
    await mood.click()
    await expect(bloom).toBeVisible()
    await page.goBack()
    await expect(bloom).toHaveCount(0)
    await expect(page).toHaveURL(/\/design/)
    await expect(mood).toBeFocused()
  })

  test('花盘靠屏幕最边上时不超出', async ({ page }) => {
    await gotoDesign(page)
    const form = mainForm(page)
    const mood = form.getByRole('button', { name: /^心情：/ })
    await mood.scrollIntoViewIfNeeded()

    for (const width of [320, 412]) {
      await page.setViewportSize({ width, height: 720 })
      await expect(page.locator(SHOWCASE)).toBeVisible()
      await mood.scrollIntoViewIfNeeded()
      const box = await mood.boundingBox()
      if (!box) throw new Error('找不到心情按钮')
      // 点在按钮最右边，靠近屏幕右边
      await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2)
      const bloom = page.locator('.hd-bloom')
      await expect(bloom).toBeVisible()
      const metrics = await page.evaluate(() => {
        const vw = window.innerWidth
        const vh = window.innerHeight
        const core = document.querySelector('.hd-bloom__core')!.getBoundingClientRect()
        const petals = [
          ...document.querySelectorAll<HTMLElement>('.hd-petal'),
        ].map((petal) => {
          const rect = petal.getBoundingClientRect()
          return {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
          }
        })
        return {
          vw,
          vh,
          core: {
            left: core.left,
            right: core.right,
            top: core.top,
            bottom: core.bottom,
          },
          petals,
        }
      })
      expect(metrics.core.left).toBeGreaterThanOrEqual(-1)
      expect(metrics.core.right).toBeLessThanOrEqual(metrics.vw + 1)
      expect(metrics.core.top).toBeGreaterThanOrEqual(-1)
      expect(metrics.core.bottom).toBeLessThanOrEqual(metrics.vh + 1)
      for (const rect of metrics.petals) {
        expect(rect.left).toBeGreaterThanOrEqual(-1)
        expect(rect.right).toBeLessThanOrEqual(metrics.vw + 1)
        expect(rect.top).toBeGreaterThanOrEqual(-1)
        expect(rect.bottom).toBeLessThanOrEqual(metrics.vh + 1)
      }
      await page.keyboard.press('Escape')
      await expect(bloom).toHaveCount(0)
    }
  })

  test('减少动态效果时花盘直接出现', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoDesign(page)
    const mood = mainForm(page).getByRole('button', { name: /^心情：/ })
    await mood.scrollIntoViewIfNeeded()
    await mood.click()
    const bloom = page.locator('.hd-bloom')
    await expect(bloom).toBeVisible()
    const animations = await page.evaluate(() => {
      const element = document.querySelector('.hd-bloom')!
      return {
        bloom: getComputedStyle(element).animationName,
        petals: [
          ...document.querySelectorAll<HTMLElement>('.hd-petal'),
        ].map((petal) => getComputedStyle(petal).animationName),
        running: element.getAnimations({ subtree: true }).filter(
          (animation) => animation.playState === 'running',
        ).length,
      }
    })
    expect(animations.bloom).toBe('none')
    expect(animations.petals.every((name) => name === 'none')).toBe(true)
    expect(animations.running).toBe(0)
  })

  test('没有心情图时没有失败请求、控制台没有报错', async ({ page }) => {
    const errors: string[] = []
    const failed: string[] = []
    const moodRequests: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    page.on('requestfailed', (request) => failed.push(request.url()))
    page.on('request', (request) => {
      if (/\/moods\/[^/]+\.webp(\?|$)/.test(request.url())) {
        moodRequests.push(request.url())
      }
    })
    await gotoDesign(page)
    const mood = mainForm(page).getByRole('button', { name: /^心情：/ })
    await mood.scrollIntoViewIfNeeded()
    await mood.click()
    const bloom = page.locator('.hd-bloom')
    await expect(bloom).toBeVisible()
    // 没有图就只显示名字，不出现坏掉的图
    const images = await bloom.locator('img').evaluateAll((elements) =>
      elements.map((element) => ({
        src: element.getAttribute('src') ?? '',
        complete: (element as HTMLImageElement).complete,
        width: (element as HTMLImageElement).naturalWidth,
      })),
    )
    for (const image of images) {
      expect(image.src).not.toBe('')
      expect(image.complete).toBe(true)
      expect(image.width).toBeGreaterThan(0)
    }
    expect(await bloom.locator('img').count()).toBe(0)
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await expect(bloom).toHaveCount(0)
    await page.waitForTimeout(100)
    expect(moodRequests).toEqual([])
    expect(failed).toEqual([])
    expect(errors).toEqual([])
  })
})

test.describe('今日记录：症状', () => {
  test('加、选、删；删掉的自定义症状只在那天本来就选了时显示；断网时点不动', async ({
    page,
  }) => {
    await gotoDesign(page)
    const form = mainForm(page)
    const symptoms = form.getByRole('toolbar', { name: '症状', exact: true })

    // 删掉但那天选了的「老毛病」还显示；没选的不显示
    await expect(
      symptoms.getByRole('button', { name: '老毛病', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true')

    // 选内置症状
    const pain = symptoms.getByRole('button', { name: '痛经', exact: true })
    await pain.click()
    await expect(pain).toHaveAttribute('aria-pressed', 'true')
    await pain.click()
    await expect(pain).toHaveAttribute('aria-pressed', 'false')

    // 加一个自定义症状，自动选上
    await symptoms.getByRole('button', { name: /自定义/ }).click()
    const input = symptoms.getByRole('textbox', { name: /新症状的名字/ })
    await expect(input).toBeFocused()
    await input.fill('肩膀酸')
    await input.press('Enter')
    await expect(input).toHaveCount(0)
    const newChip = symptoms.getByRole('button', {
      name: '肩膀酸',
      exact: true,
    })
    await expect(newChip).toBeVisible()
    await expect(newChip).toHaveAttribute('aria-pressed', 'true')

    // 和内置同名：选上已有的，不重复新建
    await symptoms.getByRole('button', { name: /自定义/ }).click()
    const input2 = symptoms.getByRole('textbox', { name: /新症状的名字/ })
    await input2.fill('痛经')
    await input2.press('Enter')
    await expect(form.locator('.hd-log__tip')).toContainText('已经有')
    await expect(pain).toHaveAttribute('aria-pressed', 'true')
    await expect(
      symptoms.getByRole('button', { name: /删除 痛经/ }),
    ).toHaveCount(0)

    // 输入时自己加的带 ×，点了删掉
    await symptoms.getByRole('button', { name: /自定义/ }).click()
    const remove = symptoms.getByRole('button', { name: /删除 肩膀酸/ })
    await expect(remove).toBeVisible()
    await remove.click()
    await expect(
      symptoms.getByRole('button', { name: '肩膀酸', exact: true }),
    ).toHaveCount(0)
    await expect(symptoms.getByRole('button', { name: /删除 肩膀酸/ })).toHaveCount(0)

    // 断网时能看不能点
    const offline = offlineForm(page)
    const offlinePain = offline.getByRole('button', { name: /痛经/ })
    await expect(offlinePain).toBeDisabled()
    await expect(offlinePain).toHaveAttribute('aria-pressed', 'true')
    const box = await offlinePain.boundingBox()
    if (box) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    }
    await expect(offlinePain).toHaveAttribute('aria-pressed', 'true')
    await expect(
      offline.getByRole('button', { name: /自定义/ }),
    ).toBeDisabled()
    await expect(offline.locator('textarea')).toBeDisabled()
    await expect(offline.locator('.hd-lever')).toHaveAttribute('inert', '')
    await expect(
      offline.getByRole('radio', { name: /断网时，无/ }).first(),
    ).toBeDisabled()
  })
})

test.describe('今日记录：布局和表单区分', () => {
  test('320、360、412 宽，字放大到最大档：没有横向滚动、没有字被切掉', async ({
    page,
  }) => {
    for (const width of [320, 360, 412]) {
      await page.setViewportSize({ width, height: 760 })
      await gotoDesign(page)
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '125%'
      })
      const form = mainForm(page)
      // 打开保护措施，把展开的内容也算进来
      await form.getByRole('radio', { name: '有', exact: true }).click()
      await expect(form.locator('.hd-unfold[data-open]')).toBeVisible()
      await page.waitForTimeout(80)
      const metrics = await page.evaluate(() => {
        const root = document.querySelector<HTMLElement>(
          '[data-showcase="period-log"]',
        )!
        const overflow: string[] = []
        const clipped: string[] = []
        const range = document.createRange()
        for (const element of [...root.querySelectorAll<HTMLElement>('*')]) {
          const style = getComputedStyle(element)
          if (style.display === 'none' || style.visibility === 'hidden') continue
          const rect = element.getBoundingClientRect()
          if (rect.width === 0 && rect.height === 0) continue
          if (rect.left < -0.5 || rect.right > window.innerWidth + 0.5) {
            overflow.push(
              `${element.tagName}.${element.className}: ${rect.left.toFixed(1)}..${rect.right.toFixed(1)}`,
            )
          }
          if (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT') continue
          for (const node of [...element.childNodes]) {
            if (
              node.nodeType !== Node.TEXT_NODE ||
              (node.textContent ?? '').trim() === ''
            ) {
              continue
            }
            range.selectNodeContents(node)
            for (const textRect of [...range.getClientRects()]) {
              if (
                textRect.left < rect.left - 3 ||
                textRect.right > rect.right + 3 ||
                textRect.top < rect.top - 3 ||
                textRect.bottom > rect.bottom + 3
              ) {
                clipped.push(
                  `${element.tagName}.${element.className}: ${node.textContent?.trim()} (${textRect.left.toFixed(1)}..${textRect.right.toFixed(1)} / ${rect.left.toFixed(1)}..${rect.right.toFixed(1)})`,
                )
              }
            }
          }
        }
        for (const field of [
          ...root.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>(
            'textarea, input',
          ),
        ]) {
          // .hd-grow 的隐藏镜像和输入框边框差 2px，多行时只允许多出这一点。
          if (
            field.scrollWidth > field.clientWidth + 1 ||
            field.scrollHeight > field.clientHeight + 2
          ) {
            clipped.push(
              `输入框溢出：${field.getAttribute('aria-label') ?? ''} (${field.scrollWidth}/${field.clientWidth}, ${field.scrollHeight}/${field.clientHeight})`,
            )
          }
        }
        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          bodyScrollWidth: document.body.scrollWidth,
          rootScrollWidth: root.scrollWidth,
          rootClientWidth: root.clientWidth,
          overflow,
          clipped,
        }
      })
      expect(metrics.scrollWidth, `${width}px`).toBeLessThanOrEqual(
        metrics.clientWidth,
      )
      expect(metrics.bodyScrollWidth, `${width}px`).toBeLessThanOrEqual(
        metrics.clientWidth,
      )
      expect(metrics.rootScrollWidth, `${width}px`).toBeLessThanOrEqual(
        metrics.rootClientWidth + 1,
      )
      expect(metrics.overflow, `${width}px`).toEqual([])
      expect(metrics.clipped, `${width}px`).toEqual([])
    }
  })

  test('同页两份表单的 id 和读屏名字不撞', async ({ page }) => {
    await gotoDesign(page)
    const ids = await page
      .locator(`${SHOWCASE} [id]`)
      .evaluateAll((elements) => elements.map((element) => element.id))
    expect(new Set(ids).size).toBe(ids.length)

    const main = mainForm(page)
    const offline = offlineForm(page)
    // 两份表单的外层名字不同
    await expect(main).toHaveAttribute('aria-label', '今日记录')
    await expect(offline).toHaveAttribute('aria-label', '断网时')
    // 同为流量拨杆，读屏名字不同
    await expect(main.getByRole('slider', { name: '流量' })).toBeVisible()
    await expect(offline.getByRole('slider', { name: '断网时，流量' })).toBeVisible()
    // 同为备注输入框，读屏名字不同
    await expect(main.getByRole('textbox', { name: '备注' })).toBeVisible()
    await expect(
      offline.getByRole('textbox', { name: '断网时，备注' }),
    ).toBeVisible()
  })
})
