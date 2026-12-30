import type { NavModuleId } from '../../shared/schemas/nav'
import type { IconName } from '../components/ui/Icon'

/** 页面编号。路径、名字、图标、上级路径都只写在这个清单里。 */
export type PageId =
  | 'today'
  | 'calendar'
  | 'flowerStats'
  | 'study'
  | 'social'
  | 'me'
  | 'categories'
  | 'habits'
  | 'studyLife'
  | 'studyPomodoro'
  | 'studyReview'
  | 'studyMemo'
  | 'appearance'
  | 'colors'
  | 'donePlace'
  | 'calendarLook'
  | 'install'
  | 'festival'
  | 'reminders'
  | 'schedule'
  | 'flower'
  | 'accountData'
  | 'admin'
  | 'navigation'
  | 'push'
  | 'notifications'
  | 'semester'
  | 'timetableImport'
  | 'holidays'
  | 'account'
  | 'data'
  | 'adminUsers'
  | 'design'

/** 导航栏里能出现的模块（period 不是页面，不在此列）。 */
export type TabModuleId = Exclude<NavModuleId, 'period'>

export interface PageDef {
  id: PageId
  path: string
  title: string
  /** 右上角返回按钮去的上一级 */
  parent?: PageId
  /** 属于哪个导航模块（只有导航栏里的页面有） */
  module?: TabModuleId
  icon: IconName
  /** 内容还没做，显示「即将推出」 */
  soon?: boolean
  /** 仅管理员可看 */
  admin?: boolean
}

/** 页面总表（docs/03 第 1 节、本任务表 4.1）。 */
export const PAGES: Record<PageId, PageDef> = {
  today: {
    id: 'today',
    path: '/',
    title: '今天',
    module: 'today',
    icon: 'nav-today',
  },
  calendar: {
    id: 'calendar',
    path: '/calendar',
    title: '日历',
    module: 'calendar',
    icon: 'calendar',
  },
  flowerStats: {
    id: 'flowerStats',
    path: '/calendar/flower-stats',
    title: '统计',
    parent: 'calendar',
    icon: 'chart',
  },
  study: {
    id: 'study',
    path: '/study',
    title: '学习',
    module: 'study',
    icon: 'study',
  },
  social: {
    id: 'social',
    path: '/social',
    title: '社交',
    module: 'friends',
    icon: 'friends',
    soon: true,
  },
  me: {
    id: 'me',
    path: '/me',
    title: '我的',
    module: 'me',
    icon: 'me',
  },
  categories: {
    id: 'categories',
    path: '/settings/categories',
    title: '分类',
    parent: 'me',
    icon: 'tag',
  },
  habits: {
    id: 'habits',
    path: '/study/habits',
    title: '习惯',
    parent: 'study',
    icon: 'flame',
  },
  studyLife: {
    id: 'studyLife',
    path: '/study/life',
    title: '生活记录',
    parent: 'study',
    icon: 'pencil',
    soon: true,
  },
  studyPomodoro: {
    id: 'studyPomodoro',
    path: '/study/pomodoro',
    title: '番茄钟',
    parent: 'study',
    icon: 'tomato',
    soon: true,
  },
  studyReview: {
    id: 'studyReview',
    path: '/study/review',
    title: '复习',
    parent: 'study',
    icon: 'refresh',
    soon: true,
  },
  studyMemo: {
    id: 'studyMemo',
    path: '/study/memo',
    title: '备忘',
    parent: 'study',
    icon: 'note',
    soon: true,
  },
  appearance: {
    id: 'appearance',
    path: '/settings/appearance',
    title: '外观',
    parent: 'me',
    icon: 'palette',
  },
  colors: {
    id: 'colors',
    path: '/settings/colors',
    title: '颜色',
    parent: 'appearance',
    icon: 'palette',
  },
  donePlace: {
    id: 'donePlace',
    path: '/settings/done-place',
    title: '做完以后',
    parent: 'appearance',
    icon: 'checkbox-on',
  },
  calendarLook: {
    id: 'calendarLook',
    path: '/settings/calendar-look',
    title: '日历样子',
    parent: 'appearance',
    icon: 'calendar',
  },
  install: {
    id: 'install',
    path: '/settings/install',
    title: '添加到桌面',
    parent: 'appearance',
    icon: 'to-desktop',
  },
  festival: {
    id: 'festival',
    path: '/settings/festival',
    title: '节日装扮',
    parent: 'appearance',
    icon: 'star',
  },
  reminders: {
    id: 'reminders',
    path: '/settings/reminders',
    title: '提醒',
    parent: 'me',
    icon: 'bell',
  },
  schedule: {
    id: 'schedule',
    path: '/settings/schedule',
    title: '日历和课表',
    parent: 'me',
    icon: 'calendar',
  },
  flower: {
    id: 'flower',
    path: '/settings/flower',
    title: '花期',
    parent: 'me',
    icon: 'calendar-flower',
  },
  accountData: {
    id: 'accountData',
    path: '/settings/account-data',
    title: '账号和数据',
    parent: 'me',
    icon: 'lock',
  },
  admin: {
    id: 'admin',
    path: '/admin',
    title: '管理',
    parent: 'me',
    icon: 'key',
    admin: true,
  },
  navigation: {
    id: 'navigation',
    path: '/settings/navigation',
    title: '导航栏',
    parent: 'appearance',
    icon: 'nav-bar',
    soon: true,
  },
  push: {
    id: 'push',
    path: '/settings/push',
    title: '微信推送',
    parent: 'reminders',
    icon: 'send',
  },
  notifications: {
    id: 'notifications',
    path: '/settings/notifications',
    title: '消息提醒',
    parent: 'reminders',
    icon: 'bell',
  },
  semester: {
    id: 'semester',
    path: '/settings/semester',
    title: '学期与作息',
    parent: 'schedule',
    icon: 'clock',
    soon: true,
  },
  timetableImport: {
    id: 'timetableImport',
    path: '/settings/timetable-import',
    title: '课表导入',
    parent: 'schedule',
    icon: 'study',
    soon: true,
  },
  holidays: {
    id: 'holidays',
    path: '/settings/holidays',
    title: '放假标记',
    parent: 'schedule',
    icon: 'calendar',
  },
  account: {
    id: 'account',
    path: '/settings/account',
    title: '账号与安全',
    parent: 'accountData',
    icon: 'lock',
  },
  data: {
    id: 'data',
    path: '/settings/data',
    title: '数据导出',
    parent: 'accountData',
    icon: 'export',
    soon: true,
  },
  adminUsers: {
    id: 'adminUsers',
    path: '/admin/users',
    title: '邀请码和用户',
    parent: 'admin',
    icon: 'friends',
    admin: true,
  },
  design: {
    id: 'design',
    path: '/design',
    title: '组件展示页',
    parent: 'admin',
    icon: 'image',
    admin: true,
  },
}

export const PAGE_LIST: readonly PageDef[] = Object.values(PAGES)

/** 和路由匹配规则一致：忽略末尾斜杠和大小写（根路径仍是「/」）。 */
export function normalizePath(pathname: string): string {
  const stripped = pathname.toLowerCase().replace(/\/+$/, '')
  return stripped === '' ? '/' : stripped
}

export function samePath(left: string, right: string): boolean {
  return normalizePath(left) === normalizePath(right)
}

const PAGE_BY_PATH = new Map<string, PageDef>(
  PAGE_LIST.map((page) => [normalizePath(page.path), page]),
)

export function pageByPath(pathname: string): PageDef | undefined {
  return PAGE_BY_PATH.get(normalizePath(pathname))
}

export interface NavLinkItem {
  id: string
  path: string
  label: string
  icon: IconName
  soon: boolean
}

export interface NavigationResult {
  /** 底部导航栏显示的项目（按设置顺序，「我的」永远最后） */
  nav: NavLinkItem[]
  /** 「我的」页「功能」宫格：没放进导航栏的模块，最后永远是「分类」 */
  features: NavLinkItem[]
}

const SETTINGS_MODULES: readonly TabModuleId[] = [
  'today',
  'calendar',
  'study',
  'friends',
]

function moduleItem(id: TabModuleId): NavLinkItem {
  const page =
    id === 'friends'
      ? PAGES.social
      : id === 'today'
        ? PAGES.today
        : id === 'calendar'
          ? PAGES.calendar
          : id === 'study'
            ? PAGES.study
            : PAGES.me
  return {
    id,
    path: page.path,
    label: page.title,
    icon: page.icon,
    soon: page.soon === true,
  }
}

const CATEGORY_FEATURE: NavLinkItem = {
  id: PAGES.categories.id,
  path: PAGES.categories.path,
  label: PAGES.categories.title,
  icon: PAGES.categories.icon,
  soon: PAGES.categories.soon === true,
}

/**
 * 用同一个纯函数算底部导航栏和「功能」宫格。
 * - period 不是页面，哪里都忽略；
 * - 「我的」不管设置里放哪儿，永远最后；
 * - 没放进导航栏的模块按固定顺序收进「功能」，最后再加「分类」。
 */
export function computeNavigation(
  nav: readonly NavModuleId[],
): NavigationResult {
  const ordered: TabModuleId[] = []
  for (const id of nav) {
    if (id === 'period' || id === 'me') continue
    if (ordered.includes(id)) continue
    if (!SETTINGS_MODULES.includes(id)) continue
    ordered.push(id)
  }
  ordered.push('me')
  const navItems = ordered.map(moduleItem)
  const inNav = new Set(navItems.map((item) => item.id))
  const features = SETTINGS_MODULES.filter((id) => !inNav.has(id)).map(
    moduleItem,
  )
  features.push(CATEGORY_FEATURE)
  return { nav: navItems, features }
}

/** 这个页面现在有没有底部导航栏（「即将推出」模块不在导航栏里时收起）。 */
export function pageHasBottomNav(
  page: PageDef,
  nav: readonly NavModuleId[],
): boolean {
  if (!page.module) return false
  return computeNavigation(nav).nav.some((item) => item.id === page.module)
}

export type CategoryId =
  | 'appearance'
  | 'reminders'
  | 'schedule'
  | 'accountData'
  | 'admin'

export interface SettingsCategoryDef {
  id: CategoryId
  title: string
  icon: IconName
  adminOnly?: boolean
  /** 里面各行的页面（按显示顺序） */
  items: readonly PageId[]
}

const CATEGORY_ORDER: readonly CategoryId[] = [
  'appearance',
  'reminders',
  'schedule',
  'accountData',
  'admin',
]

const CATEGORY_DEFS: Record<CategoryId, SettingsCategoryDef> = {
  appearance: {
    id: 'appearance',
    title: PAGES.appearance.title,
    icon: PAGES.appearance.icon,
    items: [
      'colors',
      'donePlace',
      'calendarLook',
      'festival',
      'navigation',
    ],
  },
  reminders: {
    id: 'reminders',
    title: PAGES.reminders.title,
    icon: PAGES.reminders.icon,
    items: ['push', 'notifications'],
  },
  schedule: {
    id: 'schedule',
    title: PAGES.schedule.title,
    icon: PAGES.schedule.icon,
    items: ['semester', 'timetableImport', 'holidays'],
  },
  accountData: {
    id: 'accountData',
    title: PAGES.accountData.title,
    icon: PAGES.accountData.icon,
    items: ['account', 'data'],
  },
  admin: {
    id: 'admin',
    title: PAGES.admin.title,
    icon: PAGES.admin.icon,
    adminOnly: true,
    items: ['adminUsers', 'design'],
  },
}

export const SETTINGS_CATEGORIES: readonly SettingsCategoryDef[] =
  CATEGORY_ORDER.map((id) => CATEGORY_DEFS[id])

export function getSettingsCategory(id: CategoryId): SettingsCategoryDef {
  return CATEGORY_DEFS[id]
}
