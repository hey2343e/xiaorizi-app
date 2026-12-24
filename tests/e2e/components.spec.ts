/// <reference lib="dom" />
import { gotoDesign, gotoHarness } from './helpers.ts'
import { expect, test, type Locator } from '@playwright/test'

async function describedText(locator: Locator): Promise<string> {
  return locator.evaluate((element) => {
    const ids = element.getAttribute('aria-describedby')
    if (!ids) return ''
    return ids
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
  })
}

test.describe('组件角色、名称与状态', () => {
  test.beforeEach(async ({ page }) => {
    await gotoDesign(page)
    await expect(
      page.getByRole('heading', { name: '小日子 · 组件展示页' }),
    ).toBeVisible()
  })

  test('按钮与图标按钮', async ({ page }) => {
    await expect(page.getByRole('button', { name: '主要按钮' })).toBeEnabled()
    await expect(page.getByRole('button', { name: '次要按钮' })).toBeEnabled()
    await expect(page.getByRole('button', { name: '文字按钮' })).toBeEnabled()
    const danger = page.getByRole('button', { name: '删除' }).first()
    await expect(danger).toBeEnabled()
    await expect(danger.locator('svg')).toHaveCount(1)
    await expect(page.getByRole('button', { name: '禁用主要' })).toBeDisabled()
    await expect(page.getByRole('button', { name: '禁用次要' })).toBeDisabled()
    await expect(page.getByRole('button', { name: '禁用危险' })).toBeDisabled()
    const save = page.getByRole('button', { name: '保存', exact: true })
    await expect(save).toBeEnabled()
    await expect(save).not.toHaveAttribute('aria-disabled', 'true')

    await expect(page.getByRole('button', { name: '添加', exact: true })).toBeEnabled()
    await expect(page.getByRole('button', { name: '新建' })).toBeEnabled()
    await expect(page.getByRole('button', { name: '返回' })).toBeEnabled()
    await expect(
      page.getByRole('button', { name: '禁用图标按钮' }),
    ).toBeDisabled()
  })

  test('输入框的角色、名称、说明、错误与禁用', async ({ page }) => {
    const plain = page.getByLabel('默认输入框', { exact: true })
    await expect(plain).toBeVisible()
    await expect(plain).toHaveAttribute('placeholder', '请输入内容')
    await expect.poll(() => describedText(plain)).toBe('说明文字')

    const errorInput = page.getByLabel('出错输入框', { exact: true })
    await expect(errorInput).toHaveAttribute('aria-invalid', 'true')
    await expect
      .poll(() => describedText(errorInput))
      .toBe('请填写正确的名称')

    const disabled = page.getByLabel('禁用输入框', { exact: true })
    await expect(disabled).toBeDisabled()
    await expect.poll(() => describedText(disabled)).toBe('禁用时的说明')

    const date = page
      .getByRole('button', { name: /^日期输入框：/ })
      .first()
    await expect(date).toBeVisible()
    await expect(date).toHaveClass(/hd-input--pick/)
    const time = page
      .getByRole('button', { name: /^时间输入框：/ })
      .first()
    await expect(time).toBeVisible()
    await expect(time).toHaveClass(/hd-input--pick/)
  })

  test('卡片与图标默认隐藏', async ({ page }) => {
    const components = page.locator('[data-section="components"]')
    await expect(components.locator('.hd-card')).toHaveCount(5)
    await expect(components.locator('.hd-card').first()).toContainText(
      '卡片内容',
    )
    const listCards = page.locator('.hd-card--list')
    await expect(listCards).toHaveCount(6)
    const firstListCard = listCards.filter({ hasText: '第一行' })
    await expect(firstListCard).toHaveCount(1)
    await expect(firstListCard.locator('.hd-row')).toHaveCount(2)
    await expect(
      page.locator('[data-section="components"] svg').first(),
    ).toHaveAttribute('aria-hidden', 'true')
  })

  test('开关与复选框', async ({ page }) => {
    const off = page.getByRole('switch', { name: '通知提醒（关）' })
    await expect(off).toHaveAttribute('aria-checked', 'false')
    await expect(off).toBeEnabled()
    const on = page.getByRole('switch', { name: '通知提醒（开）' })
    await expect(on).toHaveAttribute('aria-checked', 'true')
    const disabledOff = page.getByRole('switch', {
      name: '通知提醒（禁用关）',
    })
    await expect(disabledOff).toBeDisabled()
    await expect(disabledOff).toHaveAttribute('aria-checked', 'false')
    const disabledOn = page.getByRole('switch', {
      name: '通知提醒（禁用开）',
    })
    await expect(disabledOn).toBeDisabled()
    await expect(disabledOn).toHaveAttribute('aria-checked', 'true')

    const unchecked = page.getByRole('checkbox', { name: '复选框（未选中）' })
    await expect(unchecked).toHaveAttribute('aria-checked', 'false')
    await expect(unchecked).toBeEnabled()
    const checked = page.getByRole('checkbox', { name: '复选框（已选中）' })
    await expect(checked).toHaveAttribute('aria-checked', 'true')
    const disabledUnchecked = page.getByRole('checkbox', {
      name: '复选框（禁用未选中）',
    })
    await expect(disabledUnchecked).toBeDisabled()
    await expect(disabledUnchecked).toHaveAttribute('aria-checked', 'false')
    const disabledChecked = page.getByRole('checkbox', {
      name: '复选框（禁用已选中）',
    })
    await expect(disabledChecked).toBeDisabled()
    await expect(disabledChecked).toHaveAttribute('aria-checked', 'true')
  })

  test('单选组与多选组的组名、选中、禁用与出错文字', async ({ page }) => {
    const radioGroup = page.getByRole('radiogroup', { name: '日历视图' })
    await expect(radioGroup).toBeVisible()
    await expect(radioGroup.getByRole('radio', { name: '月' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await expect(radioGroup.getByRole('radio', { name: '周' })).toHaveAttribute(
      'aria-checked',
      'false',
    )

    const unselectedGroup = page.getByRole('radiogroup', {
      name: '未选单选组',
    })
    await expect(
      unselectedGroup.getByRole('radio', { name: '甲组一' }),
    ).toHaveAttribute('aria-checked', 'false')

    const disabledGroup = page.getByRole('radiogroup', { name: '禁用单选组' })
    const disabledUnselected = disabledGroup.getByRole('radio', {
      name: '禁用未选',
    })
    const disabledSelected = disabledGroup.getByRole('radio', {
      name: '禁用已选',
    })
    await expect(disabledUnselected).toBeDisabled()
    await expect(disabledSelected).toBeDisabled()
    await expect(disabledSelected).toHaveAttribute('aria-checked', 'true')

    const errorGroup = page.getByRole('radiogroup', { name: '出错单选组' })
    await expect
      .poll(() => describedText(errorGroup))
      .toBe('请选择一项')
    await expect(errorGroup.getByRole('radio', { name: '乙组一' })).toBeEnabled()

    const toggleGroup = page.getByRole('group', { name: '今日症状' })
    await expect(toggleGroup).toBeVisible()
    const headache = toggleGroup.getByRole('button', { name: '头痛' })
    await expect(headache).toHaveAttribute('aria-pressed', 'false')

    const disabledToggleGroup = page.getByRole('group', {
      name: '禁用多选组',
    })
    const disabledToggle = disabledToggleGroup.getByRole('button', {
      name: '禁用已选',
    })
    await expect(disabledToggle).toBeDisabled()
    await expect(disabledToggle).toHaveAttribute('aria-pressed', 'true')
    await expect(
      disabledToggleGroup.getByRole('button', { name: '禁用未选' }),
    ).toBeDisabled()

    const errorToggleGroup = page.getByRole('group', { name: '出错多选组' })
    await expect
      .poll(() => describedText(errorToggleGroup))
      .toBe('至少选择一项')
  })
})

test.describe('键盘操作', () => {
  test('Tab 移动到下一个控件，空格切换，方向键切换单选', async ({ page }) => {
    await gotoDesign(page)

    await page.getByRole('button', { name: '添加', exact: true }).focus()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: '新建' })).toBeFocused()

    const switchInput = page.getByRole('switch', { name: '通知提醒（关）' })
    await switchInput.focus()
    await page.keyboard.press('Space')
    await expect(switchInput).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Space')
    await expect(switchInput).toHaveAttribute('aria-checked', 'false')

    const checkbox = page.getByRole('checkbox', { name: '复选框（未选中）' })
    await checkbox.focus()
    await page.keyboard.press('Space')
    await expect(checkbox).toHaveAttribute('aria-checked', 'true')

    const toggleGroup = page.getByRole('group', { name: '今日症状' })
    const headache = toggleGroup.getByRole('button', { name: '头痛' })
    await headache.focus()
    await page.keyboard.press('Space')
    await expect(headache).toHaveAttribute('aria-pressed', 'true')

    const radioGroup = page.getByRole('radiogroup', { name: '日历视图' })
    const month = radioGroup.getByRole('radio', { name: '月' })
    const week = radioGroup.getByRole('radio', { name: '周' })
    await month.focus()
    await page.keyboard.down('ArrowRight')
    await expect(week).toBeFocused()
    await page.keyboard.up('ArrowRight')
    await expect(week).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.down('ArrowLeft')
    await expect(month).toBeFocused()
    await page.keyboard.up('ArrowLeft')
    await expect(month).toHaveAttribute('aria-checked', 'true')
  })
})

test('所有控件点击区 ≥ 44×44，选项与开关的伪元素扩展也能点到', async ({
  page,
}) => {
  await gotoDesign(page)

  const sizes = await page.evaluate(() => {
    const measure = (selector: string) =>
      [...document.querySelectorAll<HTMLElement>(selector)].map((element) => {
        const rect = element.getBoundingClientRect()
        return { width: rect.width, height: rect.height }
      })
    return {
      buttons: measure('.hd-btn'),
      iconButtons: measure('.hd-icon-btn'),
      inputs: measure('.hd-input'),
      checks: measure('.hd-check'),
      switches: measure('.hd-switch'),
      chips: measure('.hd-chip'),
    }
  })

  for (const box of sizes.buttons) {
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
  }
  for (const box of sizes.iconButtons) {
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
  }
  for (const box of sizes.inputs) {
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
  }
  for (const box of sizes.checks) {
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
  }
  for (const box of sizes.switches) {
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(32)
  }
  for (const box of sizes.chips) {
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(36)
    expect(box.height).toBeLessThan(44)
  }
  expect(sizes.switches.length).toBeGreaterThan(0)
  expect(sizes.chips.length).toBeGreaterThan(0)

  const clickOutsideBox = async (locator: Locator) => {
    await locator.scrollIntoViewIfNeeded()
    const box = await locator.boundingBox()
    if (!box) throw new Error('missing bounding box')
    expect(box.height).toBeLessThan(44)
    const x = box.x + box.width / 2
    const y = box.y - 2
    const hitsTarget = await locator.evaluate(
      (element, point) => {
        const hit = document.elementFromPoint(point.x, point.y)
        return hit !== null && (hit === element || element.contains(hit))
      },
      { x, y },
    )
    expect(hitsTarget).toBe(true)
    await page.mouse.click(x, y)
  }

  const switchInput = page.getByRole('switch', { name: '通知提醒（关）' })
  await clickOutsideBox(switchInput)
  await expect(switchInput).toHaveAttribute('aria-checked', 'true')

  const radioGroup = page.getByRole('radiogroup', { name: '日历视图' })
  const week = radioGroup.getByRole('radio', { name: '周' })
  await clickOutsideBox(week)
  await expect(week).toHaveAttribute('aria-checked', 'true')

  const toggleGroup = page.getByRole('group', { name: '今日症状' })
  const headache = toggleGroup.getByRole('button', { name: '头痛' })
  await clickOutsideBox(headache)
  await expect(headache).toHaveAttribute('aria-pressed', 'true')
})

test('加载按钮：连点只触发一次，300ms 内不显示加载样式，宽度不变窄', async ({
  page,
}) => {
  await gotoHarness(page, 'buttons')
  const button = page.locator('[data-testid="slow"]')
  await button.scrollIntoViewIfNeeded()
  await expect(button).toHaveAccessibleName('保存')
  const before = await button.boundingBox()
  expect(before).not.toBeNull()

  await page.evaluate(() => {
    const element = document.querySelector<HTMLButtonElement>(
      '[data-testid="slow"]',
    )!
    const trace = {
      clickedAt: null as number | null,
      shownAt: null as number | null,
      ariaAt: null as number | null,
      ariaWithoutLoadingAt: null as number | null,
    }
    ;(window as unknown as Record<string, unknown>).__loadingTrace = trace
    element.addEventListener(
      'click',
      () => {
        if (trace.clickedAt === null) trace.clickedAt = performance.now()
      },
      { capture: true, once: true },
    )
    const observer = new MutationObserver(() => {
      const loading = element.hasAttribute('data-loading')
      const aria = element.getAttribute('aria-disabled')
      if (loading && trace.shownAt === null) {
        trace.shownAt = performance.now()
      }
      if (aria !== null) {
        if (trace.ariaAt === null) trace.ariaAt = performance.now()
        if (!loading && trace.ariaWithoutLoadingAt === null) {
          trace.ariaWithoutLoadingAt = performance.now()
        }
      }
    })
    observer.observe(element, {
      attributes: true,
      attributeFilter: ['data-loading', 'aria-disabled'],
    })
    ;(window as unknown as Record<string, unknown>).__loadingObserver = observer
  })
  await button.click()
  // 连点不重复触发
  await button.click({ force: true })
  await button.click({ force: true })
  // 300ms 内不显示：从点下到出现至少 300ms，且 aria-disabled 只和加载样式同时出现
  await expect
    .poll(() => button.getAttribute('data-loading'), { timeout: 2000 })
    .toBe('')
  const trace = await page.evaluate(() => {
    const state = window as unknown as {
      __loadingTrace: {
        clickedAt: number | null
        shownAt: number | null
        ariaAt: number | null
        ariaWithoutLoadingAt: number | null
      }
      __loadingObserver: MutationObserver
    }
    state.__loadingObserver.disconnect()
    return state.__loadingTrace
  })
  expect(trace.clickedAt).not.toBeNull()
  expect(trace.shownAt).not.toBeNull()
  expect((trace.shownAt ?? 0) - (trace.clickedAt ?? 0)).toBeGreaterThanOrEqual(
    285,
  )
  expect(trace.ariaAt).not.toBeNull()
  expect((trace.ariaAt ?? 0) - (trace.clickedAt ?? 0)).toBeGreaterThanOrEqual(
    285,
  )
  expect(trace.ariaWithoutLoadingAt).toBeNull()
  await expect(button).toHaveAttribute('aria-disabled', 'true')
  expect(await button.evaluate((el) => (el as HTMLButtonElement).disabled)).toBe(
    false,
  )
  expect(
    await page.evaluate(
      () => (window as unknown as { __counts: { slow: number } }).__counts.slow,
    ),
  ).toBe(1)
  expect(
    await button.locator('.hd-btn__busy').evaluate((el) => getComputedStyle(el).display),
  ).not.toBe('none')
  expect(
    await button.locator('.hd-btn__label').evaluate((el) => getComputedStyle(el).display),
  ).toBe('none')

  const during = await button.boundingBox()
  expect(during).not.toBeNull()
  expect(during!.width).toBeGreaterThanOrEqual(before!.width - 0.5)
  await expect(button.locator('.hd-btn__busy')).toContainText('保存中')
  await expect(button).toHaveAccessibleName('保存中')

  await expect
    .poll(() => button.getAttribute('aria-disabled'), { timeout: 4000 })
    .toBeNull()
  await expect
    .poll(() => button.getAttribute('data-loading'), { timeout: 2000 })
    .toBeNull()
  await expect(button.locator('.hd-btn__label')).toBeVisible()
  await expect(button.locator('.hd-btn__busy')).toBeHidden()
  await expect(button).toHaveAccessibleName('保存')
  expect(
    await page.evaluate(
      () => (window as unknown as { __counts: { slow: number } }).__counts.slow,
    ),
  ).toBe(1)
})

test('输入框离开时报错、改对后马上消失，aria 关联正确', async ({ page }) => {
  await gotoDesign(page)
  const input = page.getByLabel('昵称', { exact: true })
  await expect(input).not.toHaveAttribute('aria-invalid', 'true')
  await expect
    .poll(() => describedText(input))
    .toBe('离开空着会报错，填写后错误马上消失')

  await input.focus()
  await input.blur()
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText('请填写昵称')).toBeVisible()
  await expect
    .poll(() => describedText(input))
    .toBe('请填写昵称')
  const errorId = await input.getAttribute('aria-describedby')
  expect(errorId).toBeTruthy()
  await expect(page.locator(`[id="${errorId}"]`)).toHaveClass('hd-field__error')
  await expect(page.locator(`[id="${errorId}"] svg`)).toHaveCount(1)

  await input.fill('小明')
  await expect(input).not.toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText('请填写昵称')).toHaveCount(0)
  await expect
    .poll(() => describedText(input))
    .toBe('离开空着会报错，填写后错误马上消失')
})

test('减少动态效果时没有滑动和缩放动画', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await gotoDesign(page)

  const radioGroup = page.getByRole('radiogroup', { name: '日历视图' })
  await radioGroup.getByRole('radio', { name: '周' }).click()
  await expect(radioGroup.getByRole('radio', { name: '周' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await expect(page.locator('.hd-ink-drop')).toHaveCount(0)

  const toggleGroup = page.getByRole('group', { name: '今日症状' })
  const headache = toggleGroup.getByRole('button', { name: '头痛' })
  await headache.click()
  await expect(headache).toHaveAttribute('aria-pressed', 'true')

  const runningAnimations = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.hd-chip')].reduce(
      (count, element) => {
        if (typeof element.getAnimations !== 'function') return count
        return (
          count +
          element
            .getAnimations()
            .filter((animation) => animation.playState === 'running').length
        )
      },
      0,
    ),
  )
  expect(runningAnimations).toBe(0)
})

test('组件卸载后没有残留的动画元素', async ({ page }) => {
  await gotoDesign(page)
  const radioGroup = page.getByRole('radiogroup', { name: '日历视图' })
  await radioGroup.getByRole('radio', { name: '周' }).click()
  await expect(page.locator('.hd-ink-drop')).toHaveCount(1)

  await page.evaluate(() => {
    window.history.pushState({}, '', '/left-design')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(
    page.getByRole('heading', { name: '小日子 · 组件展示页' }),
  ).toHaveCount(0)
  await expect(page.locator('.hd-ink-drop')).toHaveCount(0)
  await expect(page.locator('.hd-options')).toHaveCount(0)

  const runningAnimations = await page.evaluate(() => {
    if (typeof document.getAnimations !== 'function') return 0
    return document
      .getAnimations()
      .filter((animation) => animation.playState === 'running').length
  })
  expect(runningAnimations).toBe(0)
})
