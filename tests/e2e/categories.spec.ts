/// <reference lib="dom" />
import { randomBytes } from 'node:crypto'
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { accountAt } from './accounts.ts'

interface CategoryUser {
  username: string
  nickname: string
  password: string
}

interface CategoryItem {
  id: string
  name: string
  color: string
  isDefault: boolean
  eventCount: number
}

function userAt(testInfo: TestInfo, slot: number): CategoryUser {
  return accountAt(testInfo, 'categoryUsers', slot)
}

async function loginApi(page: Page, user: CategoryUser): Promise<void> {
  const statusRes = await page.request.get('/api/setup/status')
  expect(statusRes.ok()).toBe(true)
  const origin = new URL(statusRes.url()).origin
  const loginRes = await page.request.post('/api/auth/login', {
    headers: { origin },
    data: { username: user.username, password: user.password },
  })
  expect(loginRes.ok(), `登录 ${user.username}`).toBe(true)
}

async function gotoCategories(page: Page, expectedRows = 8): Promise<void> {
  await page.goto('/settings/categories')
  await expect(page).toHaveURL(/\/settings\/categories$/)
  await expect(
    page.getByRole('heading', { name: '分类', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(
    expectedRows,
    { timeout: 15000 },
  )
}

async function loginAndGotoCategories(
  page: Page,
  user: CategoryUser,
  expectedRows = 8,
): Promise<void> {
  await loginApi(page, user)
  await gotoCategories(page, expectedRows)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function categoryRow(page: Page, name: string): Locator {
  return page.locator('.hd-row').filter({
    has: page.locator('.hd-row__title', {
      hasText: new RegExp(`^${escapeRegExp(name)}$`),
    }),
  })
}

async function rowNames(page: Page): Promise<string[]> {
  return page.locator('.hd-card--list .hd-row__title').allTextContents()
}

async function rowColors(page: Page): Promise<string[]> {
  return page
    .locator('.hd-card--list .hd-row .hd-swatch')
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-cat') ?? ''),
    )
}

function newDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: '新分类' })
}

function editDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: '改分类' })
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

async function dragSheetDown(page: Page, dialog: Locator): Promise<void> {
  await waitSheetIn(dialog)
  const head = dialog.locator('.hd-sheet__head')
  const box = await head.boundingBox()
  if (!box) throw new Error('missing sheet head')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 180, { steps: 8 })
  await page.mouse.up()
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => {
    const sheetBody = document.querySelector<HTMLElement>('.hd-sheet__body')
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
      sheetScrollWidth: sheetBody?.scrollWidth ?? null,
      sheetClientWidth: sheetBody?.clientWidth ?? null,
    }
  })
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  if (
    metrics.sheetScrollWidth !== null &&
    metrics.sheetClientWidth !== null
  ) {
    expect(metrics.sheetScrollWidth).toBeLessThanOrEqual(
      metrics.sheetClientWidth + 1,
    )
  }
}

function uuidV7(): string {
  const bytes = randomBytes(16)
  bytes[6] = (bytes[6] & 0x0f) | 0x70
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

async function listCategories(page: Page): Promise<CategoryItem[]> {
  return page.evaluate(async () => {
    const res = await fetch('/api/categories')
    const body = (await res.json()) as { categories: CategoryItem[] }
    return body.categories
  })
}

async function createEvent(
  page: Page,
  categoryId: string,
  title: string,
  repeat: 'none' | 'weekly',
): Promise<void> {
  const id = uuidV7()
  const result = await page.evaluate(
    async ({ id, categoryId, title, repeat }) => {
      const res = await fetch('/api/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id,
          kind: 'event',
          title,
          note: '',
          date: '2026-12-15',
          allDay: false,
          startTime: '09:00',
          endTime: '10:00',
          categoryId,
          remindMinutes: null,
          repeat: { type: repeat },
        }),
      })
      return { status: res.status, body: await res.text() }
    },
    { id, categoryId, title, repeat },
  )
  expect(result.status, result.body).toBe(201)
}

async function setTheme(
  page: Page,
  base: 'light' | 'dark',
): Promise<void> {
  const status = await page.evaluate(async (themeBase) => {
    const res = await fetch('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        theme: { v: 1, marker: 'yellow', base: themeBase },
      }),
    })
    return res.status
  }, base)
  expect(status).toBe(200)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-paper', base)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8)
}

async function setInputWithComposition(
  input: Locator,
  text: string,
): Promise<void> {
  await input.evaluate((element, value) => {
    const inputElement = element as HTMLInputElement
    inputElement.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    )
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set
    setter?.call(inputElement, value)
    inputElement.dispatchEvent(new Event('input', { bubbles: true }))
  }, text)
}

async function finishComposition(input: Locator): Promise<void> {
  await input.evaluate((element) => {
    const inputElement = element as HTMLInputElement
    inputElement.dispatchEvent(
      new CompositionEvent('compositionend', {
        bubbles: true,
        data: inputElement.value,
      }),
    )
  })
}

interface ColorNodeMetrics {
  rows: number[]
  rects: Array<{ width: number; height: number }>
}

async function colorMetrics(dialog: Locator): Promise<ColorNodeMetrics> {
  return dialog.locator('.hd-color').evaluateAll((elements) => {
    const grouped = new Map<number, number>()
    const rects: Array<{ width: number; height: number }> = []
    for (const element of elements) {
      const rect = element.getBoundingClientRect()
      const top = Math.round(rect.top)
      grouped.set(top, (grouped.get(top) ?? 0) + 1)
      rects.push({ width: rect.width, height: rect.height })
    }
    return {
      rows: [...grouped.entries()]
        .sort((left, right) => left[0] - right[0])
        .map(([, count]) => count),
      rects,
    }
  })
}

test('从「我的」功能格子进入：8 个预设顺序、颜色、「其他」最后，右上角返回', async ({
  page,
}, testInfo) => {
  await loginApi(page, userAt(testInfo, 0))
  await page.goto('/me')
  await expect(
    page.getByRole('heading', { name: '我的', level: 1 }),
  ).toBeVisible({ timeout: 15000 })

  const tile = page.getByRole('link', { name: '分类', exact: true })
  await expect(tile).toBeVisible()
  await expect(tile).not.toContainText('即将推出')
  await tile.click()
  await expect(page).toHaveURL(/\/settings\/categories$/)
  await expect(
    page.getByRole('heading', { name: '分类', level: 1 }),
  ).toBeVisible()
  await expect(
    page.getByText('给安排分类，月历上按颜色区分', { exact: true }),
  ).toBeVisible()
  await expect(page.locator('nav.hd-nav')).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8)

  expect(await rowNames(page)).toEqual([
    '学习',
    '课程',
    '作业考试',
    '生活',
    '运动',
    '娱乐',
    '社交',
    '其他',
  ])
  expect(await rowColors(page)).toEqual([
    'blue',
    'green',
    'orange',
    'amber',
    'teal',
    'pink',
    'purple',
    'gray',
  ])
  await expect(page.locator('.hd-card--list')).not.toContainText('个安排')
  const rows = page.locator('.hd-card--list .hd-row')
  await expect(rows.last().locator('.hd-row__title')).toHaveText('其他')

  const plus = page.getByRole('button', { name: '新分类' })
  const back = page.getByRole('button', { name: '返回我的' })
  await expect(plus).toBeEnabled()
  await expect(back).toBeVisible()
  for (const button of [plus, back]) {
    const box = await button.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)
  }
  await back.click()
  await expect(page).toHaveURL(/\/me$/)
  await expect(
    page.getByRole('heading', { name: '我的', level: 1 }),
  ).toBeVisible()
})

test('新增分类排在「其他」前面，刷新还在；改名、改颜色刷新还在', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 1),
  )

  await page.getByRole('button', { name: '新分类' }).click()
  const add = newDialog(page)
  await waitSheetIn(add)
  await expect(
    add.getByRole('heading', { name: '新分类' }),
  ).toBeFocused()
  await expect(add.getByLabel('名字', { exact: true })).not.toBeFocused()
  const colors = add.getByRole('radiogroup', { name: '颜色' })
  await expect(
    colors.getByRole('radio', { name: '天蓝', exact: true }),
  ).toHaveAttribute('aria-checked', 'true')
  await expect(add.locator('.hd-text-sub')).toContainText(
    '月历上的小色条就是这个颜色',
  )

  await add.getByLabel('名字', { exact: true }).fill('兼职')
  await add.getByRole('button', { name: '保存', exact: true }).click()
  await expect(add).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9)
  expect(await rowNames(page)).toEqual([
    '学习',
    '课程',
    '作业考试',
    '生活',
    '运动',
    '娱乐',
    '社交',
    '兼职',
    '其他',
  ])
  await expect(
    categoryRow(page, '兼职').locator('.hd-swatch'),
  ).toHaveAttribute('data-cat', 'sky')

  await page.reload()
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9)
  await expect(categoryRow(page, '兼职')).toBeVisible()
  await expect(page.locator('.hd-card--list .hd-row').last()).toContainText(
    '其他',
  )

  await categoryRow(page, '兼职').click()
  const edit = editDialog(page)
  await waitSheetIn(edit)
  const nameInput = edit.getByLabel('名字', { exact: true })
  await expect(nameInput).toHaveValue('兼职')
  await nameInput.fill('副业')
  await edit
    .getByRole('radiogroup', { name: '颜色' })
    .getByRole('radio', { name: '红', exact: true })
    .click()
  await edit.getByRole('button', { name: '保存', exact: true }).click()
  await expect(edit).toHaveCount(0)
  await expect(categoryRow(page, '副业')).toBeVisible()
  await expect(
    categoryRow(page, '副业').locator('.hd-swatch'),
  ).toHaveAttribute('data-cat', 'red')

  await page.reload()
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9)
  await expect(categoryRow(page, '副业')).toBeVisible()
  await expect(
    categoryRow(page, '副业').locator('.hd-swatch'),
  ).toHaveAttribute('data-cat', 'red')
  await expect(categoryRow(page, '兼职')).toHaveCount(0)
})

test('名字校验：空的、只有空格、重名、10 和 11 个字、输入法不吞字不提前报错；颜色重复只提醒', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 2),
  )

  let postCount = 0
  let patchCount = 0
  await page.route('**/api/categories**', async (route) => {
    if (route.request().method() === 'POST') postCount += 1
    if (route.request().method() === 'PATCH') patchCount += 1
    await route.continue()
  })

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  const save = dialog.getByRole('button', { name: '保存', exact: true })

  await save.click()
  await expect(dialog.locator('.hd-field__error')).toContainText(
    '写个名字吧',
  )
  await expect(dialog).toBeVisible()

  await input.fill('   ')
  await expect(dialog.locator('.hd-field__error')).toContainText(
    '写个名字吧',
  )
  await save.click()
  await expect(dialog).toBeVisible()

  await input.fill('  学习  ')
  await expect(dialog.locator('.hd-field__error')).toContainText(
    '已经有「学习」了，换一个',
  )
  await save.click()
  await expect(dialog).toBeVisible()
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8)
  expect(postCount).toBe(0)

  // 输入法组合期间不能吞字，也不能在没打完时报错。
  await input.fill('')
  await setInputWithComposition(input, '学习')
  await expect(input).toHaveValue('学习')
  await expect(dialog.locator('.hd-field__error')).toHaveCount(0)
  await finishComposition(input)
  await expect(input).toHaveValue('学习')
  await expect(dialog.locator('.hd-field__error')).toContainText(
    '已经有「学习」了，换一个',
  )

  await input.fill('0123456789')
  await expect(dialog.locator('.hd-field__error')).toHaveCount(0)
  await expect(input).toHaveValue('0123456789')
  await input.fill('01234567890')
  await expect(input).toHaveValue('0123456789')

  const colors = dialog.getByRole('radiogroup', { name: '颜色' })
  await colors.getByRole('radio', { name: '蓝', exact: true }).click()
  await expect(dialog.locator('.hd-text-sub')).toContainText(
    '「学习」也是这个颜色，月历上会分不清',
  )
  await save.click()
  await expect(dialog).toHaveCount(0)
  expect(postCount).toBe(1)
  await expect(categoryRow(page, '0123456789')).toBeVisible()
  await expect(
    categoryRow(page, '0123456789').locator('.hd-swatch'),
  ).toHaveAttribute('data-cat', 'blue')
  await page.reload()
  await expect(categoryRow(page, '0123456789')).toBeVisible()

  // 改分类名字：点「完成」只收键盘，不保存；拼音选字时不能收；点空白收、滑动不收。
  await categoryRow(page, '0123456789').click()
  const edit = editDialog(page)
  await waitSheetIn(edit)
  const editInput = edit.getByLabel('名字', { exact: true })
  await expect(editInput).toHaveValue('0123456789')
  await editInput.focus()
  await editInput.evaluate((input) => {
    input.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    )
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
        isComposing: true,
      }),
    )
    input.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true }),
    )
  })
  await expect(editInput).toBeFocused()
  await editInput.evaluate((input) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(event, 'keyCode', { value: 229 })
    input.dispatchEvent(event)
  })
  await expect(editInput).toBeFocused()
  await editInput.press('Enter')
  await expect(editInput).not.toBeFocused()
  await expect(editInput).toHaveValue('0123456789')
  await expect(edit).toBeVisible()
  expect(patchCount).toBe(0)

  await editInput.focus()
  await edit.locator('.hd-text-title').click()
  await expect(editInput).not.toBeFocused()
  await expect(edit).toBeVisible()
  await expect(page.getByRole('dialog', { name: '改的不要了？' })).toHaveCount(0)

  await editInput.fill('改一半')
  await editInput.focus()
  const editHeadBox = await edit.locator('.hd-sheet__head').boundingBox()
  expect(editHeadBox).not.toBeNull()
  await page.mouse.move(
    editHeadBox!.x + editHeadBox!.width / 2,
    editHeadBox!.y + editHeadBox!.height / 2,
  )
  await page.mouse.down()
  await page.mouse.move(
    editHeadBox!.x + editHeadBox!.width / 2 - 40,
    editHeadBox!.y + editHeadBox!.height / 2 + 20,
    { steps: 5 },
  )
  await page.mouse.up()
  await expect(editInput).toBeFocused()
  await expect(edit).toBeVisible()
  await expect(editInput).toHaveValue('改一半')
  await editInput.fill('0123456789')

  // 焦点在输入框时点颜色选项、保存都一次就中。
  const editColors = edit.getByRole('radiogroup', { name: '颜色' })
  await editInput.focus()
  await editColors.getByRole('radio', { name: '红', exact: true }).click()
  await expect(
    editColors.getByRole('radio', { name: '红', exact: true }),
  ).toHaveAttribute('aria-checked', 'true')
  await editColors.getByRole('radio', { name: '蓝', exact: true }).click()
  await expect(
    editColors.getByRole('radio', { name: '蓝', exact: true }),
  ).toHaveAttribute('aria-checked', 'true')
  await editInput.focus()
  await edit.getByRole('button', { name: '保存', exact: true }).click()
  await expect(edit).toHaveCount(0)
  expect(patchCount).toBe(1)
  await expect(categoryRow(page, '0123456789')).toBeVisible()
  await expect(
    categoryRow(page, '0123456789').locator('.hd-swatch'),
  ).toHaveAttribute('data-cat', 'blue')
})

test('删除：确认写清数量和去向；重复日程只算 1 个；没有安排写「里面没有安排。」；先留着不删；删后「其他」变多', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 3),
  )
  await page.setViewportSize({ width: 390, height: 420 })

  const categories = await listCategories(page)
  const sport = categories.find((item) => item.name === '运动')
  if (!sport) throw new Error('缺少运动分类')
  await createEvent(page, sport.id, '每周跑步', 'weekly')
  await createEvent(page, sport.id, '一次拉伸', 'none')
  await page.reload()
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8)
  await expect(categoryRow(page, '运动')).toContainText('2 个安排')

  await categoryRow(page, '运动').click()
  const edit = editDialog(page)
  await waitSheetIn(edit)
  await edit.getByRole('button', { name: '删除', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '删掉「运动」？' })
  await waitSheetIn(confirm)
  await expect(confirm).toContainText(
    '里面的 2 个安排不会删，会放到「其他」，颜色也跟着变。',
  )
  const deleteBox = await confirm
    .getByRole('button', { name: '删掉', exact: true })
    .boundingBox()
  const keepBox = await confirm
    .getByRole('button', { name: '先留着', exact: true })
    .boundingBox()
  expect(deleteBox).not.toBeNull()
  expect(keepBox).not.toBeNull()
  expect(deleteBox!.x).toBeLessThan(keepBox!.x)

  const editSheet = page.locator('.hd-sheet').filter({
    has: page.locator('.hd-text-title', { hasText: '改分类' }),
  })
  const scrollBefore = await editSheet
    .locator('.hd-sheet__body')
    .evaluate((element) => element.scrollTop)
  await confirm.getByRole('button', { name: '先留着', exact: true }).click()
  await expect(confirm).toHaveCount(0)
  await expect(edit).toBeVisible()
  await expect(edit.getByLabel('名字', { exact: true })).toHaveValue('运动')
  expect(
    await editSheet
      .locator('.hd-sheet__body')
      .evaluate((element) => element.scrollTop),
  ).toBe(scrollBefore)
  await expect(
    edit.getByRole('button', { name: '删除', exact: true }),
  ).toBeFocused()
  await edit.getByRole('button', { name: '取消', exact: true }).click()
  await expect(edit).toHaveCount(0)
  await expect(categoryRow(page, '运动')).toContainText('2 个安排')

  await categoryRow(page, '课程').click()
  const editCourse = editDialog(page)
  await waitSheetIn(editCourse)
  await editCourse.getByRole('button', { name: '删除', exact: true }).click()
  const confirmCourse = page.getByRole('dialog', { name: '删掉「课程」？' })
  await waitSheetIn(confirmCourse)
  await expect(confirmCourse).toContainText('里面没有安排。')
  await confirmCourse
    .getByRole('button', { name: '先留着', exact: true })
    .click()
  await expect(confirmCourse).toHaveCount(0)
  await editCourse.getByRole('button', { name: '取消', exact: true }).click()
  await expect(editCourse).toHaveCount(0)
  await expect(categoryRow(page, '课程')).toBeVisible()

  await categoryRow(page, '运动').click()
  const editSport = editDialog(page)
  await waitSheetIn(editSport)
  await editSport.getByRole('button', { name: '删除', exact: true }).click()
  const confirmSport = page.getByRole('dialog', { name: '删掉「运动」？' })
  await waitSheetIn(confirmSport)
  await confirmSport.getByRole('button', { name: '删掉', exact: true }).click()
  await expect(confirmSport).toHaveCount(0)
  await expect(editSport).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(7)
  await expect(categoryRow(page, '运动')).toHaveCount(0)
  await expect(categoryRow(page, '其他')).toContainText('2 个安排')
  await expect
    .poll(async () => {
      const after = await listCategories(page)
      return {
        names: after.map((item) => item.name),
        otherCount: after.find((item) => item.isDefault)?.eventCount,
      }
    })
    .toEqual({
      names: ['学习', '课程', '作业考试', '生活', '娱乐', '社交', '其他'],
      otherCount: 2,
    })
})

test('「其他」改过名：没有删除按钮、还在最后、删别的分类时写新名字', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 4),
  )

  await categoryRow(page, '其他').click()
  const edit = editDialog(page)
  await waitSheetIn(edit)
  await expect(
    edit.getByRole('button', { name: '删除', exact: true }),
  ).toHaveCount(0)
  await expect(edit).toContainText(
    '这一个删不掉。删了别的分类，里面的安排会放到这里。',
  )
  await edit.getByLabel('名字', { exact: true }).fill('杂事')
  await edit.getByRole('button', { name: '保存', exact: true }).click()
  await expect(edit).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row').last()).toContainText(
    '杂事',
  )
  await page.reload()
  await expect(page.locator('.hd-card--list .hd-row').last()).toContainText(
    '杂事',
  )
  expect((await rowNames(page)).at(-1)).toBe('杂事')

  await categoryRow(page, '杂事').click()
  const renamed = editDialog(page)
  await waitSheetIn(renamed)
  await expect(
    renamed.getByRole('button', { name: '删除', exact: true }),
  ).toHaveCount(0)
  await expect(renamed).toContainText(
    '这一个删不掉。删了别的分类，里面的安排会放到这里。',
  )
  await renamed.getByRole('button', { name: '取消', exact: true }).click()
  await expect(renamed).toHaveCount(0)

  const categories = await listCategories(page)
  const sportCategory = categories.find((item) => item.name === '运动')
  if (!sportCategory) throw new Error('缺少运动分类')
  await createEvent(page, sportCategory.id, '运动会', 'none')
  await page.reload()
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8)
  await expect(categoryRow(page, '运动')).toContainText('1 个安排')

  await categoryRow(page, '运动').click()
  const sport = editDialog(page)
  await waitSheetIn(sport)
  await sport.getByRole('button', { name: '删除', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '删掉「运动」？' })
  await waitSheetIn(confirm)
  await expect(confirm).toContainText('会放到「杂事」，颜色也跟着变。')
  await expect(confirm).not.toContainText('会放到「其他」')
  await confirm.getByRole('button', { name: '先留着', exact: true }).click()
  await expect(confirm).toHaveCount(0)
  await sport.getByRole('button', { name: '取消', exact: true }).click()
})

test('没存上保留内容并提示，再点保存只多一个', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 5),
  )

  let postCount = 0
  await page.route('**/api/categories', async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      postCount += 1
      if (postCount === 1) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
        })
        return
      }
    }
    await route.continue()
  })

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('兼职')
  await dialog
    .getByRole('radiogroup', { name: '颜色' })
    .getByRole('radio', { name: '青', exact: true })
    .click()
  await dialog.getByRole('button', { name: '保存', exact: true }).click()

  const alert = dialog.locator('.hd-alert')
  await expect(alert).toContainText(
    '没存上，写的都还在，再点一次「保存」',
  )
  await expect(alert).toBeInViewport()
  await expect(input).toHaveValue('兼职')
  await expect(
    dialog
      .getByRole('radiogroup', { name: '颜色' })
      .getByRole('radio', { name: '青', exact: true }),
  ).toHaveAttribute('aria-checked', 'true')

  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9)
  await expect(categoryRow(page, '兼职')).toBeVisible()
  expect(postCount).toBe(2)
  const stored = await listCategories(page)
  expect(stored.filter((item) => item.name === '兼职')).toHaveLength(1)
  await page.reload()
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9)
  expect((await rowNames(page)).filter((name) => name === '兼职')).toHaveLength(
    1,
  )
})

test('服务器存好了但回应丢了：再存被说重名时先取列表，同名同颜色就是刚才存的', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 6),
  )

  let firstPost = true
  await page.route('**/api/categories', async (route) => {
    const request = route.request()
    if (request.method() === 'POST' && firstPost) {
      firstPost = false
      const response = await route.fetch()
      expect(response.status()).toBe(201)
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
      return
    }
    await route.continue()
  })

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('绘画')
  const colors = dialog.getByRole('radiogroup', { name: '颜色' })
  await colors.getByRole('radio', { name: '红', exact: true }).click()
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.locator('.hd-alert')).toContainText(
    '没存上，写的都还在，再点一次「保存」',
  )
  await expect(input).toHaveValue('绘画')

  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9)
  await expect(categoryRow(page, '绘画')).toBeVisible()
  await expect(
    categoryRow(page, '绘画').locator('.hd-swatch'),
  ).toHaveAttribute('data-cat', 'red')
  await expect(page.getByText(/已经有「绘画」了/)).toHaveCount(0)
  const stored = await listCategories(page)
  expect(stored.filter((item) => item.name === '绘画')).toHaveLength(1)
})

test('连点两下「保存」只发一个请求，只多一个分类', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 7),
  )

  let postCount = 0
  await page.route('**/api/categories', async (route) => {
    if (route.request().method() === 'POST') {
      postCount += 1
      const response = await route.fetch()
      await new Promise((resolve) => setTimeout(resolve, 250))
      await route.fulfill({ response })
      return
    }
    await route.continue()
  })

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  await dialog.getByLabel('名字', { exact: true }).fill('兼职')
  const save = dialog.getByRole('button', { name: '保存', exact: true })
  await save.evaluate((element) => {
    const button = element as HTMLButtonElement
    button.click()
    button.click()
  })
  await expect(dialog).toHaveCount(0)
  expect(postCount).toBe(1)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9)
  const stored = await listCategories(page)
  expect(stored.filter((item) => item.name === '兼职')).toHaveLength(1)
})

test('服务器说重名（另一台手机刚加的）时输入框显示一样的提示', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 8),
  )

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('绘画')

  const created = await page.evaluate(async () => {
    const res = await fetch('/api/categories', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '绘画', color: 'purple' }),
    })
    return res.status
  })
  expect(created).toBe(201)

  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.locator('.hd-field__error')).toContainText(
    '已经有「绘画」了，换一个',
  )
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  const leave = page.getByRole('dialog', { name: '写的不要了？' })
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.reload()
  await expect(categoryRow(page, '绘画')).toBeVisible()
})

test('有没存的内容就关：取消、下滑、点遮罩、Esc 都先问；改分类问「改的不要了？」', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 9),
  )

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('兼职')

  const leave = page.getByRole('dialog', { name: '写的不要了？' })
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(leave).toBeVisible()
  await expect(leave).toContainText('还没保存，关掉就没有了。')
  await leave.getByRole('button', { name: '接着写', exact: true }).click()
  await expect(leave).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(input).toHaveValue('兼职')

  await dragSheetDown(page, dialog)
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '接着写', exact: true }).click()
  await expect(leave).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(input).toHaveValue('兼职')

  await page.locator('.hd-scrim').last().click({ position: { x: 8, y: 8 } })
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '接着写', exact: true }).click()
  await expect(leave).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(input).toHaveValue('兼职')

  await page.keyboard.press('Escape')
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(leave).toHaveCount(0)
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8)

  await categoryRow(page, '学习').click()
  const edit = editDialog(page)
  await waitSheetIn(edit)
  await edit.getByLabel('名字', { exact: true }).fill('读书')
  await edit.getByRole('button', { name: '取消', exact: true }).click()
  const editLeave = page.getByRole('dialog', { name: '改的不要了？' })
  await expect(editLeave).toBeVisible()
  await editLeave.getByRole('button', { name: '接着写', exact: true }).click()
  await expect(editLeave).toHaveCount(0)
  await expect(edit.getByLabel('名字', { exact: true })).toHaveValue('读书')
  await page.keyboard.press('Escape')
  await expect(editLeave).toBeVisible()
  await editLeave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(edit).toHaveCount(0)
  await expect(categoryRow(page, '学习')).toBeVisible()
})

test('没改过直接关：取消、Esc、点遮罩、下滑都不问', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 10),
  )
  const leaveWrite = page.getByRole('dialog', { name: '写的不要了？' })
  const leaveEdit = page.getByRole('dialog', { name: '改的不要了？' })

  for (const method of ['cancel', 'escape', 'scrim', 'drag'] as const) {
    await page.getByRole('button', { name: '新分类' }).click()
    const dialog = newDialog(page)
    await waitSheetIn(dialog)
    if (method === 'cancel') {
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
    } else if (method === 'escape') {
      await page.keyboard.press('Escape')
    } else if (method === 'scrim') {
      await page.locator('.hd-scrim').last().click({ position: { x: 8, y: 8 } })
    } else {
      await dragSheetDown(page, dialog)
    }
    await expect(dialog).toHaveCount(0)
    await expect(leaveWrite).toHaveCount(0)
  }

  await categoryRow(page, '学习').click()
  const edit = editDialog(page)
  await waitSheetIn(edit)
  await edit.getByRole('button', { name: '取消', exact: true }).click()
  await expect(edit).toHaveCount(0)
  await expect(leaveEdit).toHaveCount(0)

  await categoryRow(page, '学习').click()
  const edit2 = editDialog(page)
  await waitSheetIn(edit2)
  await page.keyboard.press('Escape')
  await expect(edit2).toHaveCount(0)
  await expect(leaveEdit).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8)
})

test('加载中骨架屏、加载失败提示条加「重试」能恢复', async ({
  page,
}, testInfo) => {
  await loginApi(page, userAt(testInfo, 11))

  let failList = true
  await page.route('**/api/categories', async (route) => {
    if (route.request().method() === 'GET' && failList) {
      await new Promise((resolve) => setTimeout(resolve, 1200))
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
      return
    }
    await route.continue()
  })

  await page.goto('/settings/categories')
  await expect(
    page.getByRole('heading', { name: '分类', level: 1 }),
  ).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.hd-skeleton').first()).toBeVisible({
    timeout: 2000,
  })
  const alert = page.locator('.hd-alert')
  await expect(alert).toContainText('分类没加载出来', { timeout: 4000 })
  await expect(page.getByRole('button', { name: '新分类' })).toBeDisabled()

  failList = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8, {
    timeout: 15000,
  })
  await expect(page.getByRole('button', { name: '新分类' })).toBeEnabled()
  await expect(page.locator('.hd-alert')).toHaveCount(0)
})

test('断网时提示、不能点「+」也不能点每一行；恢复后又能点', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 12),
  )

  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toContainText(
    '网络已断开，暂时不能修改',
  )
  await expect(page.getByRole('button', { name: '新分类' })).toBeDisabled()
  const row = categoryRow(page, '学习')
  expect(await row.evaluate((element) => element.tagName)).toBe('DIV')
  await row.click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await page.context().setOffline(false)
  await expect(page.locator('.hd-offline')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '新分类' })).toBeEnabled()
  const onlineRow = categoryRow(page, '学习')
  await expect(onlineRow).toHaveRole('button')
  await onlineRow.click()
  await expect(editDialog(page)).toBeVisible()
  await editDialog(page).getByRole('button', { name: '取消', exact: true }).click()
  await expect(editDialog(page)).toHaveCount(0)
})

test('320、360、390 宽和字号 125% 不横向滚动，浅色和夜间各看一次；键盘方向键选颜色；弹窗内容能滚、底部按钮可见', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 13),
  )

  for (const base of ['light', 'dark'] as const) {
    await setTheme(page, base)
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 780 })
      await expectNoHorizontalOverflow(page)
      await page.getByRole('button', { name: '新分类' }).click()
      const dialog = newDialog(page)
      await waitSheetIn(dialog)
      await expectNoHorizontalOverflow(page)
      const metrics = await colorMetrics(dialog)
      expect(metrics.rows).toEqual([6, 6])
      for (const rect of metrics.rects) {
        expect(rect.height).toBeGreaterThanOrEqual(44)
        if (width >= 360) {
          expect(rect.width).toBeGreaterThanOrEqual(44)
        }
      }
      for (const name of ['取消', '保存']) {
        const box = await dialog
          .getByRole('button', { name, exact: true })
          .boundingBox()
        expect(box).not.toBeNull()
        expect(box!.height).toBeGreaterThanOrEqual(44)
      }
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '125%'
      })
      await expectNoHorizontalOverflow(page)
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      await expect(dialog).toHaveCount(0)
    }
  }

  await setTheme(page, 'light')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = ''
  })
  await page.getByRole('button', { name: '新分类' }).click()
  const keyboardDialog = newDialog(page)
  await waitSheetIn(keyboardDialog)
  const colors = keyboardDialog.getByRole('radiogroup', { name: '颜色' })
  const sky = colors.getByRole('radio', { name: '天蓝', exact: true })
  const teal = colors.getByRole('radio', { name: '青', exact: true })
  await expect(sky).toHaveAttribute('aria-checked', 'true')
  await sky.focus()
  await page.keyboard.press('ArrowRight')
  await expect(teal).toBeFocused()
  await expect(teal).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('ArrowLeft')
  await expect(sky).toBeFocused()
  await expect(sky).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(teal).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('ArrowUp')
  await expect(sky).toHaveAttribute('aria-checked', 'true')
  await keyboardDialog
    .getByRole('button', { name: '取消', exact: true })
    .click()
  await expect(keyboardDialog).toHaveCount(0)

  await page.setViewportSize({ width: 390, height: 360 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })
  await categoryRow(page, '学习').click()
  const tallDialog = editDialog(page)
  await waitSheetIn(tallDialog)
  const scrollInfo = await tallDialog.locator('.hd-sheet__body').evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }))
  expect(scrollInfo.scrollHeight).toBeGreaterThan(scrollInfo.clientHeight)
  const saveBox = await tallDialog
    .getByRole('button', { name: '保存', exact: true })
    .boundingBox()
  expect(saveBox).not.toBeNull()
  expect(saveBox!.y).toBeGreaterThanOrEqual(0)
  expect(saveBox!.y + saveBox!.height).toBeLessThanOrEqual(360)
  await expectNoHorizontalOverflow(page)
  await tallDialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(tallDialog).toHaveCount(0)
})

test('换人登录后看不到前一个人的分类', async ({
  page,
}, testInfo) => {
  const userA = userAt(testInfo, 14)
  const userB = userAt(testInfo, 15)
  await loginAndGotoCategories(page, userA)

  const created = await page.evaluate(async () => {
    const res = await fetch('/api/categories', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '甲专属', color: 'red' }),
    })
    return res.status
  })
  expect(created).toBe(201)
  await page.reload()
  await expect(categoryRow(page, '甲专属')).toBeVisible()

  await page.getByRole('button', { name: '返回我的' }).click()
  await expect(page).toHaveURL(/\/me$/)
  await page.getByRole('link', { name: '账号和数据' }).click()
  await expect(page).toHaveURL(/\/settings\/account-data$/)
  await page.getByRole('link', { name: '账号与安全' }).click()
  await expect(page).toHaveURL(/\/settings\/account$/)
  // 测试服务器可能还没有管理员；挡住 setup/status，退出后登录页才不会被带去 /setup。
  await page.route('**/api/setup/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"needed":false}',
    }),
  )
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page).toHaveURL(/\/login$/)

  const statusRes = await page.request.get('/api/setup/status')
  const { needed } = (await statusRes.json()) as { needed: boolean }
  if (needed) {
    await loginApi(page, userB)
    await gotoCategories(page)
  } else {
    await page.getByLabel('用户名').fill(userB.username)
    await page.getByLabel('密码', { exact: true }).fill(userB.password)
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(
      page.getByRole('heading', { name: '今天', level: 1 }),
    ).toBeVisible({ timeout: 15000 })
    await page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name: '我的', exact: true })
      .click()
    await expect(page).toHaveURL(/\/me$/)
    await page.getByRole('link', { name: '分类', exact: true }).click()
    await expect(page).toHaveURL(/\/settings\/categories$/)
    await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8, {
      timeout: 15000,
    })
  }
  await expect(categoryRow(page, '甲专属')).toHaveCount(0)
  expect(await rowNames(page)).toEqual([
    '学习',
    '课程',
    '作业考试',
    '生活',
    '运动',
    '娱乐',
    '社交',
    '其他',
  ])
})

test('删除收到 404 也当作删好了：第一次回应丢了，再点「删掉」关弹窗并刷新列表', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 16),
  )

  await categoryRow(page, '运动').click()
  const edit = editDialog(page)
  await waitSheetIn(edit)
  await edit.getByRole('button', { name: '删除', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '删掉「运动」？' })
  await waitSheetIn(confirm)

  let deleteCount = 0
  await page.route('**/api/categories/*', async (route) => {
    if (route.request().method() === 'DELETE') {
      deleteCount += 1
      if (deleteCount === 1) {
        const response = await route.fetch()
        expect(response.status()).toBe(200)
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
        })
        return
      }
    }
    await route.continue()
  })

  await confirm.getByRole('button', { name: '删掉', exact: true }).click()
  await expect(confirm.locator('.hd-alert')).toContainText('没删掉，再试一次')
  await expect(confirm).toBeVisible()

  await confirm.getByRole('button', { name: '删掉', exact: true }).click()
  await expect(confirm).toHaveCount(0)
  await expect(edit).toHaveCount(0)
  await expect(categoryRow(page, '运动')).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(7)
  const stored = await listCategories(page)
  expect(stored.find((item) => item.name === '运动')).toBeUndefined()
})

test('改的分类已在别的手机删掉：提示条、保存不能点，关掉不问「改的不要了？」，列表重新取', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 17),
  )

  const categories = await listCategories(page)
  const study = categories.find((item) => item.name === '学习')
  if (!study) throw new Error('缺少学习分类')

  await categoryRow(page, '学习').click()
  const edit = editDialog(page)
  await waitSheetIn(edit)
  const input = edit.getByLabel('名字', { exact: true })
  await input.fill('读书')

  const deleteStatus = await page.evaluate(async (id) => {
    const res = await fetch(`/api/categories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
    return res.status
  }, study.id)
  expect(deleteStatus).toBe(200)

  let getCount = 0
  await page.route('**/api/categories', async (route) => {
    if (route.request().method() === 'GET') getCount += 1
    await route.continue()
  })

  const save = edit.getByRole('button', { name: '保存', exact: true })
  await save.click()
  await expect(edit.locator('.hd-alert')).toContainText(
    '这个分类已经删掉了，不能再改',
  )
  await expect(save).toBeDisabled()

  await edit.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '改的不要了？' })).toHaveCount(0)
  await expect(edit).toHaveCount(0)
  await expect(categoryRow(page, '学习')).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(7)
  expect(getCount).toBeGreaterThanOrEqual(1)
})

test('满 30 个：提示条直接写服务器回的「分类最多 30 个」', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 18),
  )

  const created = await page.evaluate(async () => {
    const colors = [
      'red',
      'pink',
      'purple',
      'indigo',
      'gray',
      'blue',
      'sky',
      'teal',
      'green',
      'lime',
      'amber',
      'orange',
    ]
    let count = 0
    for (let index = 0; index < 22; index += 1) {
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: `额外${index}`,
          color: colors[index % colors.length],
        }),
      })
      if (res.status !== 201) return { ok: false, status: res.status, count }
      count += 1
    }
    return { ok: true, status: 201, count }
  })
  expect(created.ok).toBe(true)
  expect(created.count).toBe(22)

  await page.reload()
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(30, {
    timeout: 15000,
  })
  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('第三十一')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  const alert = dialog.locator('.hd-alert')
  await expect(alert).toContainText('分类最多 30 个')
  await expect(alert).not.toContainText('没存上')
  await expect(dialog).toBeVisible()
  await expect(input).toHaveValue('第三十一')
  expect(await listCategories(page)).toHaveLength(30)
})

test('新建回应丢了：取消关弹窗后悄悄重新取列表，多出来的不自动删', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 19),
  )

  let firstPost = true
  let postHandled = false
  let getCountAfterPost = 0
  await page.route('**/api/categories', async (route) => {
    const request = route.request()
    if (request.method() === 'GET' && postHandled) getCountAfterPost += 1
    if (request.method() === 'POST' && firstPost) {
      firstPost = false
      const response = await route.fetch()
      expect(response.status()).toBe(201)
      postHandled = true
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
      return
    }
    await route.continue()
  })

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('绘画')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.locator('.hd-alert')).toContainText(
    '没存上，写的都还在，再点一次「保存」',
  )
  await expect(input).toHaveValue('绘画')

  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  const leave = page.getByRole('dialog', { name: '写的不要了？' })
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9)
  await expect(categoryRow(page, '绘画')).toBeVisible()
  await expect(
    categoryRow(page, '绘画').locator('.hd-swatch'),
  ).toHaveAttribute('data-cat', 'sky')
  expect(getCountAfterPost).toBe(1)
  const stored = await listCategories(page)
  expect(stored.filter((item) => item.name === '绘画')).toHaveLength(1)
})

test('新建回应丢了换颜色再存：颜色不同的不当成刚才存的，列表悄悄刷新；多出来的不自动删', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 20),
  )

  let firstPost = true
  await page.route('**/api/categories', async (route) => {
    const request = route.request()
    if (request.method() === 'POST' && firstPost) {
      firstPost = false
      const response = await route.fetch()
      expect(response.status()).toBe(201)
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
      return
    }
    await route.continue()
  })

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('绘画')
  const colors = dialog.getByRole('radiogroup', { name: '颜色' })
  await colors.getByRole('radio', { name: '红', exact: true }).click()
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.locator('.hd-alert')).toContainText(
    '没存上，写的都还在，再点一次「保存」',
  )

  await colors.getByRole('radio', { name: '蓝', exact: true }).click()
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.locator('.hd-field__error')).toContainText(
    '已经有「绘画」了，换一个',
  )
  await expect(dialog).toBeVisible()
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9)
  await expect(categoryRow(page, '绘画')).toBeVisible()
  await expect(
    categoryRow(page, '绘画').locator('.hd-swatch'),
  ).toHaveAttribute('data-cat', 'red')

  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  const leave = page.getByRole('dialog', { name: '写的不要了？' })
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9)
  const stored = await listCategories(page)
  expect(stored.filter((item) => item.name === '绘画')).toHaveLength(1)
  expect(stored.find((item) => item.name === '绘画')?.color).toBe('red')
})

test('新建回应丢了之后改名再存：两笔都在，列表都显示', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 21),
  )

  let firstPost = true
  await page.route('**/api/categories', async (route) => {
    const request = route.request()
    if (request.method() === 'POST' && firstPost) {
      firstPost = false
      const response = await route.fetch()
      expect(response.status()).toBe(201)
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
      return
    }
    await route.continue()
  })

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('绘画')
  await dialog
    .getByRole('radiogroup', { name: '颜色' })
    .getByRole('radio', { name: '红', exact: true })
    .click()
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.locator('.hd-alert')).toContainText(
    '没存上，写的都还在，再点一次「保存」',
  )

  await input.fill('手工')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(10)
  await expect(categoryRow(page, '绘画')).toBeVisible()
  await expect(categoryRow(page, '手工')).toBeVisible()
  await page.reload()
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(10)
  await expect(categoryRow(page, '绘画')).toBeVisible()
  await expect(categoryRow(page, '手工')).toBeVisible()
})

test('「刚才存进去的」不认打开弹窗前就有的：先报错再重名仍不认', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 22),
  )

  const created = await page.evaluate(async () => {
    const res = await fetch('/api/categories', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '绘画', color: 'red' }),
    })
    return { status: res.status, body: await res.text() }
  })
  expect(created.status, created.body).toBe(201)

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('绘画')
  await dialog
    .getByRole('radiogroup', { name: '颜色' })
    .getByRole('radio', { name: '红', exact: true })
    .click()

  let firstPost = true
  await page.route('**/api/categories', async (route) => {
    if (route.request().method() === 'POST' && firstPost) {
      firstPost = false
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
      return
    }
    await route.continue()
  })

  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.locator('.hd-alert')).toContainText(
    '没存上，写的都还在，再点一次「保存」',
  )
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.locator('.hd-field__error')).toContainText(
    '已经有「绘画」了，换一个',
  )
  await expect(dialog).toBeVisible()

  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  const leave = page.getByRole('dialog', { name: '写的不要了？' })
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9)
  const stored = await listCategories(page)
  expect(stored.filter((item) => item.name === '绘画')).toHaveLength(1)
})

test('第一次就被说重名不算出过错：再点保存还是重名，不认别人的分类', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 23),
  )

  const snapshotResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/categories') &&
      response.request().method() === 'GET',
  )
  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  await snapshotResponse

  const created = await page.evaluate(async () => {
    const res = await fetch('/api/categories', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '绘画', color: 'red' }),
    })
    return res.status
  })
  expect(created).toBe(201)

  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('绘画')
  await dialog
    .getByRole('radiogroup', { name: '颜色' })
    .getByRole('radio', { name: '红', exact: true })
    .click()

  let listGets = 0
  await page.route('**/api/categories', async (route) => {
    if (route.request().method() === 'GET') listGets += 1
    await route.continue()
  })

  const save = dialog.getByRole('button', { name: '保存', exact: true })
  await save.click()
  await expect(dialog.locator('.hd-field__error')).toContainText(
    '已经有「绘画」了，换一个',
  )
  await expect(dialog).toBeVisible()
  await save.click()
  await expect(dialog.locator('.hd-field__error')).toContainText(
    '已经有「绘画」了，换一个',
  )
  await expect(dialog).toBeVisible()
  expect(listGets).toBe(0)

  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  const leave = page.getByRole('dialog', { name: '写的不要了？' })
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  const stored = await listCategories(page)
  expect(stored.filter((item) => item.name === '绘画')).toHaveLength(1)
})

test('名字有错滚到看不见的地方：点保存滚到红字并把焦点放回输入框', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 24),
  )
  await page.setViewportSize({ width: 390, height: 360 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })

  await categoryRow(page, '学习').click()
  const edit = editDialog(page)
  await waitSheetIn(edit)
  const input = edit.getByLabel('名字', { exact: true })
  await input.fill('')
  await edit
    .getByRole('radiogroup', { name: '颜色' })
    .getByRole('radio', { name: '红', exact: true })
    .click()
  const error = edit.locator('.hd-field__error')
  await expect(error).toContainText('写个名字吧')
  const body = edit.locator('.hd-sheet__body')
  await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  const hiddenBefore = await error.evaluate((element) => {
    const bodyElement = element.closest('.hd-sheet__body')
    if (!bodyElement) return false
    const errorRect = element.getBoundingClientRect()
    const bodyRect = bodyElement.getBoundingClientRect()
    return (
      errorRect.bottom <= bodyRect.top + 1 ||
      errorRect.top >= bodyRect.bottom - 1
    )
  })
  expect(hiddenBefore).toBe(true)

  await edit.getByRole('button', { name: '保存', exact: true }).click()
  await expect(input).toBeFocused()
  await expect(error).toBeInViewport()
  const visibleAfter = await error.evaluate((element) => {
    const bodyElement = element.closest('.hd-sheet__body')
    if (!bodyElement) return false
    const errorRect = element.getBoundingClientRect()
    const bodyRect = bodyElement.getBoundingClientRect()
    return (
      errorRect.top >= bodyRect.top - 1 &&
      errorRect.bottom <= bodyRect.bottom + 1
    )
  })
  expect(visibleAfter).toBe(true)
})

test('保存失败的提示条在滚下去以后也滚回看得见的地方', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 25),
  )
  await page.setViewportSize({ width: 390, height: 360 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
  })

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  await dialog.getByLabel('名字', { exact: true }).fill('兼职')
  const body = dialog.locator('.hd-sheet__body')
  await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })

  await page.route('**/api/categories', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
      })
      return
    }
    await route.continue()
  })

  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  const alert = dialog.locator('.hd-alert')
  await expect(alert).toContainText('没存上，写的都还在，再点一次「保存」')
  await expect(alert).toBeInViewport()
  const visible = await alert.evaluate((element) => {
    const bodyElement = element.closest('.hd-sheet__body')
    if (!bodyElement) return false
    const alertRect = element.getBoundingClientRect()
    const bodyRect = bodyElement.getBoundingClientRect()
    return (
      alertRect.top >= bodyRect.top - 1 &&
      alertRect.bottom <= bodyRect.bottom + 1
    )
  })
  expect(visible).toBe(true)
  await expect(dialog.getByLabel('名字', { exact: true })).toHaveValue('兼职')
})

test('断网时「保存」「删掉」不能点，写的内容留着，恢复后能接着存', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 26),
  )

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('兼职')
  const colors = dialog.getByRole('radiogroup', { name: '颜色' })
  await colors.getByRole('radio', { name: '青', exact: true }).click()
  const save = dialog.getByRole('button', { name: '保存', exact: true })

  await page.context().setOffline(true)
  await expect(page.locator('.hd-offline')).toContainText(
    '网络已断开，暂时不能修改',
  )
  await expect(save).toBeDisabled()
  await expect(input).toHaveValue('兼职')
  await expect(
    colors.getByRole('radio', { name: '青', exact: true }),
  ).toHaveAttribute('aria-checked', 'true')

  await page.context().setOffline(false)
  await expect(page.locator('.hd-offline')).toHaveCount(0)
  await expect(save).toBeEnabled()
  await save.click()
  await expect(dialog).toHaveCount(0)
  await expect(categoryRow(page, '兼职')).toBeVisible()
  await expect(
    categoryRow(page, '兼职').locator('.hd-swatch'),
  ).toHaveAttribute('data-cat', 'teal')

  await categoryRow(page, '兼职').click()
  const edit = editDialog(page)
  await waitSheetIn(edit)
  await edit.getByRole('button', { name: '删除', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '删掉「兼职」？' })
  await waitSheetIn(confirm)
  const deleteButton = confirm.getByRole('button', {
    name: '删掉',
    exact: true,
  })
  await page.context().setOffline(true)
  await expect(deleteButton).toBeDisabled()
  await expect(confirm).toBeVisible()
  await page.context().setOffline(false)
  await expect(deleteButton).toBeEnabled()
  await confirm.getByRole('button', { name: '先留着', exact: true }).click()
  await expect(confirm).toHaveCount(0)
  await expect(edit).toBeVisible()
})

test('存好以后悄悄重新取数量，别的分类的变化也会显示', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 27),
  )

  let postHandled = false
  await page.route('**/api/categories', async (route) => {
    const method = route.request().method()
    if (method === 'POST') {
      postHandled = true
      await route.continue()
      return
    }
    if (method === 'GET' && postHandled) {
      const response = await route.fetch()
      const body = (await response.json()) as {
        categories: CategoryItem[]
      }
      const modified = {
        categories: body.categories.map((item) =>
          item.name === '运动' ? { ...item, eventCount: 1 } : item,
        ),
      }
      await route.fulfill({
        response,
        contentType: 'application/json',
        body: JSON.stringify(modified),
      })
      return
    }
    await route.continue()
  })

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  await dialog.getByLabel('名字', { exact: true }).fill('兼职')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(9)
  await expect(categoryRow(page, '运动')).toContainText('1 个安排')
  await expect(categoryRow(page, '兼职')).toBeVisible()
})

test('保存卡住 20 秒：当作网络断开，提示没存上，内容还在', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 28),
  )

  let releaseRoute!: () => void
  const routeGate = new Promise<void>((resolve) => {
    releaseRoute = resolve
  })
  await page.route('**/api/categories', async (route) => {
    if (route.request().method() === 'POST') {
      await routeGate
      await route.abort().catch(() => undefined)
      return
    }
    await route.continue()
  })

  await page.getByRole('button', { name: '新分类' }).click()
  const dialog = newDialog(page)
  await waitSheetIn(dialog)
  const input = dialog.getByLabel('名字', { exact: true })
  await input.fill('兼职')

  await page.clock.install()
  const postRequest = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/categories',
  )
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await postRequest
  await page.clock.fastForward(20000)
  await expect(dialog.locator('.hd-alert')).toContainText(
    '没存上，写的都还在，再点一次「保存」',
  )
  await expect(input).toHaveValue('兼职')
  releaseRoute()
})

test('改名回应丢了再取消：关掉弹窗时悄悄重取，列表变成服务器上的样子', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 29),
  )

  await categoryRow(page, '学习').click()
  const edit = editDialog(page)
  await waitSheetIn(edit)
  const input = edit.getByLabel('名字', { exact: true })
  await input.fill('读书')

  let patchCount = 0
  await page.route('**/api/categories/*', async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.continue()
      return
    }
    patchCount += 1
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
    })
  })

  await edit.getByRole('button', { name: '保存', exact: true }).click()
  await expect(edit.locator('.hd-alert')).toContainText(
    '没存上，写的都还在，再点一次「保存」',
  )
  expect(patchCount).toBe(1)

  await edit.getByRole('button', { name: '取消', exact: true }).click()
  const leave = page.getByRole('dialog', { name: '改的不要了？' })
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: '不要了', exact: true }).click()
  await expect(edit).toHaveCount(0)
  await expect(categoryRow(page, '读书')).toBeVisible()
  await expect(categoryRow(page, '学习')).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(8)
})

test('删除回应丢了再「先留着」：关掉确认时悄悄重取，列表变成服务器上的样子', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 50),
  )

  await categoryRow(page, '运动').click()
  const edit = editDialog(page)
  await waitSheetIn(edit)
  await edit.getByRole('button', { name: '删除', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '删掉「运动」？' })
  await waitSheetIn(confirm)

  let deleteCount = 0
  await page.route('**/api/categories/*', async (route) => {
    if (route.request().method() !== 'DELETE') {
      await route.continue()
      return
    }
    deleteCount += 1
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"error":{"code":"INTERNAL","message":"服务器开小差了，请稍后再试"}}',
    })
  })

  await confirm.getByRole('button', { name: '删掉', exact: true }).click()
  await expect(confirm.locator('.hd-alert')).toContainText('没删掉，再试一次')
  await expect(confirm).toBeVisible()
  expect(deleteCount).toBe(1)

  await confirm.getByRole('button', { name: '先留着', exact: true }).click()
  await expect(confirm).toHaveCount(0)
  await expect(edit).toBeVisible()
  await expect(categoryRow(page, '运动')).toHaveCount(0)
  await expect(page.locator('.hd-card--list .hd-row')).toHaveCount(7)

  await edit.getByRole('button', { name: '取消', exact: true }).click()
  await expect(edit).toHaveCount(0)
})

test('打开弹窗先取列表卡 6 秒：点保存后 3 秒内新建请求已经发出，用页面已有的列表', async ({
  page,
}, testInfo) => {
  await loginAndGotoCategories(
    page,
    userAt(testInfo, 37),
  )

  let listGetCount = 0
  let releaseList!: () => void
  const listGate = new Promise<void>((resolve) => {
    releaseList = resolve
  })
  await page.route('**/api/categories', async (route) => {
    const request = route.request()
    if (request.method() === 'GET') {
      listGetCount += 1
      if (listGetCount === 1) {
        await listGate
        await route.continue().catch(() => undefined)
        return
      }
    }
    await route.continue()
  })

  try {
    await page.getByRole('button', { name: '新分类' }).click()
    const dialog = newDialog(page)
    await waitSheetIn(dialog)
    await dialog.getByLabel('名字', { exact: true }).fill('兼职')

    const postRequest = page.waitForRequest(
      (request) =>
        request.method() === 'POST' &&
        new URL(request.url()).pathname === '/api/categories',
      { timeout: 3000 },
    )
    const clickedAt = Date.now()
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await postRequest
    expect(Date.now() - clickedAt).toBeLessThan(3000)
    expect(listGetCount).toBeGreaterThanOrEqual(1)

    await expect(dialog).toHaveCount(0)
    await expect(categoryRow(page, '兼职')).toBeVisible()
    const stored = await listCategories(page)
    expect(stored.filter((item) => item.name === '兼职')).toHaveLength(1)
  } finally {
    releaseList()
  }
})
