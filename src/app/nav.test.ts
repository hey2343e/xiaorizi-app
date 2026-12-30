import { describe, expect, it } from 'vitest'
import { DEFAULT_NAV } from '../../shared/schemas/nav'
import type { Nav } from '../../shared/schemas/nav'
import { PAGES, getSettingsCategory, computeNavigation, pageHasBottomNav } from './nav'

describe('导航清单与「功能」计算', () => {
  it('默认 5 项时，导航栏是 5 项，「功能」只有分类', () => {
    const result = computeNavigation(DEFAULT_NAV)
    expect(result.nav.map((item) => item.label)).toEqual([
      '今天',
      '日历',
      '学习',
      '社交',
      '我的',
    ])
    expect(result.nav.map((item) => item.path)).toEqual([
      '/',
      '/calendar',
      '/study',
      '/social',
      '/me',
    ])
    expect(result.features.map((item) => item.label)).toEqual(['分类'])
    expect(result.features[0]?.path).toBe('/settings/categories')
  })

  it('去掉社交后，「功能」是社交、分类，社交页收起底部导航', () => {
    const nav: Nav = ['today', 'calendar', 'study', 'me']
    const result = computeNavigation(nav)
    expect(result.nav.map((item) => item.label)).toEqual([
      '今天',
      '日历',
      '学习',
      '我的',
    ])
    expect(result.features.map((item) => item.label)).toEqual(['社交', '分类'])
    expect(result.features.map((item) => item.path)).toEqual([
      '/social',
      '/settings/categories',
    ])
    expect(pageHasBottomNav(PAGES.social, nav)).toBe(false)
    expect(pageHasBottomNav(PAGES.calendar, nav)).toBe(true)
    expect(pageHasBottomNav(PAGES.categories, nav)).toBe(false)
  })

  it('含 period 时导航栏和「功能」都忽略它', () => {
    const result = computeNavigation([
      'today',
      'calendar',
      'study',
      'period',
      'friends',
      'me',
    ])
    expect(result.nav.map((item) => item.id)).toEqual([
      'today',
      'calendar',
      'study',
      'friends',
      'me',
    ])
    expect(result.features.map((item) => item.label)).toEqual(['分类'])
  })

  it('「我的」永远最后，即使设置里写在前面', () => {
    const result = computeNavigation(['me', 'today', 'calendar', 'study'])
    expect(result.nav.map((item) => item.id)).toEqual([
      'today',
      'calendar',
      'study',
      'me',
    ])
  })

  it('每个页面都有路径、名字和图标，上级页面存在', () => {
    for (const page of Object.values(PAGES)) {
      expect(page.path.startsWith('/')).toBe(true)
      expect(page.title.length).toBeGreaterThan(0)
      expect(page.icon.length).toBeGreaterThan(0)
      if (page.parent) expect(PAGES[page.parent]).toBeDefined()
    }
  })

  it('外观第二级前三行是颜色、做完以后、日历样子，都是外观的第三级、没有底部导航', () => {
    expect(getSettingsCategory('appearance').items).toEqual([
      'colors',
      'donePlace',
      'calendarLook',
      'festival',
      'navigation',
    ])
    expect(PAGES.colors).toMatchObject({
      path: '/settings/colors',
      title: '颜色',
      parent: 'appearance',
      icon: 'palette',
    })
    expect(PAGES.donePlace).toMatchObject({
      path: '/settings/done-place',
      title: '做完以后',
      parent: 'appearance',
      icon: 'checkbox-on',
    })
    expect(PAGES.calendarLook).toMatchObject({
      path: '/settings/calendar-look',
      title: '日历样子',
      parent: 'appearance',
      icon: 'calendar',
    })
    for (const id of ['colors', 'donePlace', 'calendarLook'] as const) {
      expect(pageHasBottomNav(PAGES[id], DEFAULT_NAV)).toBe(false)
    }
  })

  it('添加到桌面页挂在外观下面，没有底部导航', () => {
    expect(PAGES.install.path).toBe('/settings/install')
    expect(PAGES.install.title).toBe('添加到桌面')
    expect(PAGES.install.parent).toBe('appearance')
    expect(PAGES.install.icon).toBe('to-desktop')
    expect(pageHasBottomNav(PAGES.install, DEFAULT_NAV)).toBe(false)
  })

  it('习惯管理页挂在学习下面，地址、标题、上级和图标都对', () => {
    expect(PAGES.habits.path).toBe('/study/habits')
    expect(PAGES.habits.title).toBe('习惯')
    expect(PAGES.habits.parent).toBe('study')
    expect(PAGES.habits.icon).toBe('flame')
    expect(pageHasBottomNav(PAGES.habits, DEFAULT_NAV)).toBe(false)
  })

  it('学习页不再是即将推出，四个小格子各有一页即将推出，上一级都是学习', () => {
    expect(PAGES.study.soon).toBeUndefined()
    expect(pageHasBottomNav(PAGES.study, DEFAULT_NAV)).toBe(true)
    expect(PAGES.studyLife).toMatchObject({
      path: '/study/life',
      title: '生活记录',
      parent: 'study',
      icon: 'pencil',
      soon: true,
    })
    expect(PAGES.studyPomodoro).toMatchObject({
      path: '/study/pomodoro',
      title: '番茄钟',
      parent: 'study',
      icon: 'tomato',
      soon: true,
    })
    expect(PAGES.studyReview).toMatchObject({
      path: '/study/review',
      title: '复习',
      parent: 'study',
      icon: 'refresh',
      soon: true,
    })
    expect(PAGES.studyMemo).toMatchObject({
      path: '/study/memo',
      title: '备忘',
      parent: 'study',
      icon: 'note',
      soon: true,
    })
    for (const id of [
      'studyLife',
      'studyPomodoro',
      'studyReview',
      'studyMemo',
    ] as const) {
      expect(pageHasBottomNav(PAGES[id], DEFAULT_NAV)).toBe(false)
    }
  })
})
