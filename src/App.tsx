import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { DEFAULT_NAV } from '../shared/schemas/nav'
import { AlertBar } from './components/ui/AlertBar'
import { ErrorState } from './components/ui/ErrorState'
import { Skeleton } from './components/ui/Skeleton'
import { ForbiddenView, RequireAdmin, RequireAuth } from './app/guards'
import {
  PAGE_LIST,
  PAGES,
  SETTINGS_CATEGORIES,
  pageHasBottomNav,
} from './app/nav'
import type { PageId } from './app/nav'
import { PlainLayout, ScrollManager, TabLayout } from './app/layouts'
import { AuthProvider } from './modules/account/auth'
import { PrefsProvider } from './modules/prefs/prefs'
import { useAuth } from './modules/account/auth-context'
import { AccountSettingsPage } from './modules/account/AccountSettingsPage'
import { LoginPage } from './modules/account/LoginPage'
import { RegisterPage } from './modules/account/RegisterPage'
import { RecoverPage } from './modules/account/RecoverPage'
import { RecoveryCodesProvider } from './modules/account/recovery-codes'
import { useRecoveryCodes } from './modules/account/recovery-codes-context'
import { RecoveryCodesView } from './modules/account/RecoveryCodesView'
import { SetupPage } from './modules/account/SetupPage'
import { CategoriesPage } from './modules/categories/CategoriesPage'
import { habitsStore } from './modules/habits/useHabits'
import { PeriodSessionSync } from './modules/period/PeriodSessionSync'
import { MePage } from './modules/me/MePage'
import { NotifySettingsPage } from './modules/settings/NotifySettingsPage'
import { SettingsCategoryPage } from './modules/settings/SettingsCategoryPage'
import { SoonPage } from './modules/settings/SoonPage'
import { TodayPage } from './modules/today/TodayPage'
import { FestivalProvider } from './modules/festival/FestivalProvider'
import { FestivalSettingsPage } from './modules/festival/FestivalSettingsPage'
import { createLazyPage } from './modules/pwa/lazyPage.tsx'

const DesignPage = createLazyPage(() =>
  import('./design/DesignPage').then((module) => ({
    default: module.DesignPage,
  })),
)

const CalendarPage = createLazyPage(() =>
  import('./modules/calendar/CalendarPage').then((module) => ({
    default: module.CalendarPage,
  })),
)

const PushPage = createLazyPage(() =>
  import('./modules/push/PushPage').then((module) => ({
    default: module.PushPage,
  })),
)

const HolidayMarkPage = createLazyPage(() =>
  import('./modules/settings/HolidayMarkPage').then((module) => ({
    default: module.HolidayMarkPage,
  })),
)

const InstallPage = createLazyPage(() =>
  import('./modules/settings/InstallPage').then((module) => ({
    default: module.InstallPage,
  })),
)

const FlowerSettingsPage = createLazyPage(() =>
  import('./modules/settings/FlowerSettingsPage').then((module) => ({
    default: module.FlowerSettingsPage,
  })),
)

const StatsPage = createLazyPage(() =>
  import('./modules/period/StatsPage').then((module) => ({
    default: module.StatsPage,
  })),
)

const AdminUsersPage = createLazyPage(() =>
  import('./modules/admin/AdminUsersPage').then((module) => ({
    default: module.AdminUsersPage,
  })),
)

const StudyPage = createLazyPage(() =>
  import('./modules/study/StudyPage').then((module) => ({
    default: module.StudyPage,
  })),
)

const HabitsPage = createLazyPage(() =>
  import('./modules/habits/HabitsPage').then((module) => ({
    default: module.HabitsPage,
  })),
)

function AccountPaper({ children }: { children: ReactNode }) {
  return <div className="hd-paper min-h-dvh">{children}</div>
}

function LoadingView() {
  return (
    <AccountPaper>
      <main className="hd-cover">
        <Skeleton rows={4} label="正在加载" />
      </main>
    </AccountPaper>
  )
}

function CalendarLoading() {
  return (
    <div className="flex flex-1 flex-col justify-center">
      <Skeleton rows={4} label="正在加载" />
    </div>
  )
}

function PushLoading() {
  return <Skeleton rows={3} label="正在加载" />
}

function AdminLoading() {
  return <Skeleton rows={3} label="正在加载" />
}

function StudyLoading() {
  return <Skeleton rows={4} label="正在加载" />
}

function HabitsLoading() {
  return <Skeleton rows={4} label="正在加载习惯" />
}

/**
 * 在别的页面退出、换人也要把习惯的数据和撤销提示清掉；再登录一定重新拿。
 * 平时不在这里取习惯：只有今天页、学习页、习惯管理页用到时才取。
 */
function HabitsSessionSync() {
  const { state } = useAuth()
  const username =
    state.status === 'authenticated' ? state.user.username : null
  useEffect(() => {
    habitsStore.setAuth(username)
  }, [username])
  return null
}

/** 退出登录或换人时，清掉 ClawBot 的 pending；平时不加载这块代码。 */
function PushPendingCleanup() {
  const { state } = useAuth()
  const lastUserRef = useRef<string | null>(null)
  useEffect(() => {
    const clear = (): void => {
      const key = 'xiaorizi:push:clawbot-pending'
      let hadPending = false
      try {
        hadPending = window.sessionStorage.getItem(key) !== null
        window.sessionStorage.removeItem(key)
      } catch {
        // sessionStorage 不可用时忽略。
      }
      if (!hadPending) return
      void import('./modules/push/pending')
        .then((module) => module.clearClawbotPending())
        .catch(() => undefined)
    }
    if (state.status === 'unauthenticated' || state.status === 'not-configured') {
      clear()
      lastUserRef.current = null
      return
    }
    if (state.status === 'authenticated') {
      if (
        lastUserRef.current !== null &&
        lastUserRef.current !== state.user.username
      ) {
        clear()
      }
      lastUserRef.current = state.user.username
    }
  }, [state])
  return null
}

function ErrorView({
  message,
  onRetry,
}: {
  message?: string
  onRetry: () => void
}) {
  return (
    <AccountPaper>
      <main className="hd-cover">
        <ErrorState
          message={message ?? '加载失败，请稍后重试'}
          retryLabel="重试"
          onRetry={onRetry}
        />
      </main>
    </AccountPaper>
  )
}

function NotConfiguredView({ message }: { message: string }) {
  return (
    <AccountPaper>
      <main className="hd-cover">
        <div className="hd-card hd-form">
          <h2 className="hd-text-title" style={{ margin: 0 }}>
            服务器还没准备好
          </h2>
          <AlertBar tone="warning">{message}</AlertBar>
        </div>
      </main>
    </AccountPaper>
  )
}

function DesignGuard() {
  const { state } = useAuth()
  if (state.status === 'unauthenticated') {
    return <Navigate to="/login" replace />
  }
  if (state.status === 'authenticated' && state.user.role !== 'admin') {
    return <ForbiddenView />
  }
  // 只有管理员才请求 DesignPage 的代码块。
  return <DesignPage fallback={null} />
}

/** 模块的「即将推出」页：在导航栏里保留底部导航，不在就收起并返回「我的」。 */
function ModuleSoonRoute({ pageId }: { pageId: PageId }) {
  const page = PAGES[pageId]
  const inNav = pageHasBottomNav(page, DEFAULT_NAV)
  return (
    <SoonPage pageId={pageId} backParent={inNav ? undefined : 'me'} />
  )
}

/** 设置子页的「即将推出」页：右上角返回上一级。 */
function SettingsSoonRoute({ pageId }: { pageId: PageId }) {
  return <SoonPage pageId={pageId} backParent={PAGES[pageId].parent} />
}

function AppRoutes() {
  const { state, retry } = useAuth()
  const { pendingCodes, continueRecoveryCodes } = useRecoveryCodes()
  if (pendingCodes) {
    return (
      <RecoveryCodesView
        codes={pendingCodes}
        onContinue={continueRecoveryCodes}
      />
    )
  }
  if (state.status === 'loading') return <LoadingView />
  if (state.status === 'error') {
    return <ErrorView message={state.message} onRetry={retry} />
  }
  if (state.status === 'not-configured') {
    return <NotConfiguredView message={state.message} />
  }
  const tabSoonPages = PAGE_LIST.filter(
    (page) => page.module !== undefined && page.soon === true,
  )
  const settingsSoonPages = PAGE_LIST.filter(
    (page) =>
      page.module === undefined && page.soon === true && page.admin !== true,
  )
  const settingsCategories = SETTINGS_CATEGORIES.filter(
    (category) => !category.adminOnly,
  )
  return (
    <>
      <ScrollManager />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/recover" element={<RecoverPage />} />
        <Route path="/setup" element={<SetupPage />} />
        <Route element={<RequireAuth />}>
          <Route element={<TabLayout />}>
            <Route path={PAGES.today.path} element={<TodayPage />} />
            <Route
              path={PAGES.study.path}
              element={<StudyPage fallback={<StudyLoading />} />}
            />
            <Route
              path={PAGES.calendar.path}
              element={<CalendarPage fallback={<CalendarLoading />} />}
            />
            <Route path={PAGES.me.path} element={<MePage />} />
            {tabSoonPages.map((page) => (
              <Route
                key={page.id}
                path={page.path}
                element={<ModuleSoonRoute pageId={page.id} />}
              />
            ))}
          </Route>
          <Route element={<PlainLayout />}>
            <Route
              path={PAGES.colors.path}
              element={<SettingsCategoryPage category="appearance" part="colors" />}
            />
            <Route
              path={PAGES.donePlace.path}
              element={<SettingsCategoryPage category="appearance" part="donePlace" />}
            />
            <Route
              path={PAGES.calendarLook.path}
              element={<SettingsCategoryPage category="appearance" part="calendarLook" />}
            />
            <Route
              path={PAGES.festival.path}
              element={<FestivalSettingsPage />}
            />
            <Route
              path={PAGES.categories.path}
              element={<CategoriesPage />}
            />
            <Route
              path={PAGES.habits.path}
              element={<HabitsPage fallback={<HabitsLoading />} />}
            />
            <Route
              path={`${PAGES.push.path}/*`}
              element={<PushPage fallback={<PushLoading />} />}
            />
            <Route
              path={PAGES.notifications.path}
              element={<NotifySettingsPage />}
            />
            <Route
              path={PAGES.holidays.path}
              element={<HolidayMarkPage fallback={<PushLoading />} />}
            />
            <Route
              path={PAGES.flower.path}
              element={<FlowerSettingsPage fallback={<PushLoading />} />}
            />
            <Route
              path={PAGES.flowerStats.path}
              element={<StatsPage fallback={<PushLoading />} />}
            />
            <Route
              path={PAGES.install.path}
              element={<InstallPage fallback={<PushLoading />} />}
            />
            {settingsSoonPages.map((page) => (
              <Route
                key={page.id}
                path={page.path}
                element={<SettingsSoonRoute pageId={page.id} />}
              />
            ))}
            {settingsCategories.map((category) => (
              <Route
                key={category.id}
                path={PAGES[category.id].path}
                element={
                  <SettingsCategoryPage category={category.id} />
                }
              />
            ))}
          </Route>
          <Route element={<RequireAdmin />}>
            <Route element={<PlainLayout />}>
              <Route
                path={PAGES.admin.path}
                element={<SettingsCategoryPage category="admin" />}
              />
              <Route
                path={PAGES.adminUsers.path}
                element={<AdminUsersPage fallback={<AdminLoading />} />}
              />
            </Route>
          </Route>
          <Route
            path={PAGES.account.path}
            element={<AccountSettingsPage />}
          />
        </Route>
        <Route path={PAGES.design.path} element={<DesignGuard />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  )
}

function App() {
  return (
    <AuthProvider>
      <PrefsProvider>
        <FestivalProvider>
          <RecoveryCodesProvider>
            <PushPendingCleanup />
            <HabitsSessionSync />
            <PeriodSessionSync />
            <AppRoutes />
          </RecoveryCodesProvider>
        </FestivalProvider>
      </PrefsProvider>
    </AuthProvider>
  )
}

export default App
