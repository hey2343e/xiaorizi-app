import { useEffect, useMemo } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { Outlet, useLocation, useNavigationType } from 'react-router'
import { DEFAULT_NAV } from '../../shared/schemas/nav'
import { BottomNav } from '../components/ui/BottomNav'
import type { BottomNavItem } from '../components/ui/BottomNav'
import { OfflineBar } from '../components/ui/OfflineBar'
import { useBrowserOnline } from '../lib/useBrowserOnline'
import { FestivalSlot } from '../modules/festival/FestivalSlot'
import {
  computeNavigation,
  pageByPath,
  pageHasBottomNav,
  samePath,
} from './nav'

// 导航设置接口接入前，先传默认导航（任务 4.2）。
const NAV_SETTINGS = DEFAULT_NAV

interface PageFrameProps {
  hasNav: boolean
  nav?: ReactNode
  children: ReactNode
  /** 日历页占满剩下的高度：间距 14px、上边 12px、底部给导航留 84px。 */
  calendar?: boolean
}

/** 布局外框：整页用窗口滚动，内容最宽 480px 居中，左右 20px、上下 20px。 */
function PageFrame({ hasNav, nav, children, calendar = false }: PageFrameProps) {
  const online = useBrowserOnline()
  return (
    <div className="hd-paper flex min-h-dvh flex-col overflow-clip">
      <FestivalSlot part="line" />
      <OfflineBar online={online} />
      <main
        className={[
          'mx-auto flex w-full max-w-[480px] flex-1 flex-col px-5',
          calendar ? 'gap-[14px]' : 'gap-5',
        ].join(' ')}
        style={{
          paddingTop: online
            ? calendar
              ? 'calc(env(safe-area-inset-top) + 12px)'
              : 'calc(env(safe-area-inset-top) + 1.5rem)'
            : '1.5rem',
          paddingBottom: hasNav
            ? calendar
              ? 'calc(env(safe-area-inset-bottom) + 84px)'
              : 'calc(env(safe-area-inset-bottom) + 84px + 1rem)'
            : 'calc(env(safe-area-inset-bottom) + 2rem)',
        }}
      >
        {children}
      </main>
      {nav}
      <FestivalSlot part="air" />
    </div>
  )
}

function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
  } catch {
    return false
  }
}

/** 有底部导航的页面共用的外框路由：切换时导航栏不重新挂载。 */
export function TabLayout() {
  const location = useLocation()
  const page = pageByPath(location.pathname)
  const navigation = useMemo(() => computeNavigation(NAV_SETTINGS), [])
  const items = useMemo<BottomNavItem[]>(
    () =>
      navigation.nav.map((item) => ({
        key: item.id,
        to: item.path,
        label: item.label,
        icon: item.icon,
      })),
    [navigation],
  )
  const showNav = page ? pageHasBottomNav(page, NAV_SETTINGS) : false

  const handleNavigate = (
    item: BottomNavItem,
    event: MouseEvent<HTMLAnchorElement>,
  ): void => {
    if (!samePath(item.to, location.pathname)) return
    // 点当前所在的导航按钮：不重复加历史记录，平滑滚回顶部。
    event.preventDefault()
    window.scrollTo({
      top: 0,
      left: 0,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    })
  }

  return (
    <PageFrame
      hasNav={showNav}
      calendar={page?.id === 'calendar'}
      nav={
        showNav ? (
          <BottomNav
            items={items}
            active={page?.module}
            onNavigate={handleNavigate}
          />
        ) : null
      }
    >
      <Outlet />
    </PageFrame>
  )
}

/** 没有底部导航的页面外框。 */
export function PlainLayout() {
  return (
    <PageFrame hasNav={false}>
      <Outlet />
    </PageFrame>
  )
}

/** 新页面从顶部开始；浏览器返回/前进（POP）时不强行滚动。 */
export function ScrollManager() {
  const location = useLocation()
  const navigationType = useNavigationType()
  useEffect(() => {
    if (navigationType === 'POP') return
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }, [location.pathname, navigationType])
  return null
}
