import { Suspense, lazy } from 'react'
import type { ReactNode } from 'react'
import { Navigate, Route, Routes, useNavigate } from 'react-router'
import { AlertBar } from './components/ui/AlertBar'
import { Button } from './components/ui/Button'
import { ErrorState } from './components/ui/ErrorState'
import { Skeleton } from './components/ui/Skeleton'
import { AuthProvider } from './modules/account/auth'
import { useAuth } from './modules/account/auth-context'
import { AccountSettingsPage } from './modules/account/AccountSettingsPage'
import { HomePage } from './modules/account/HomePage'
import { LoginPage } from './modules/account/LoginPage'
import { RecoverPage } from './modules/account/RecoverPage'
import { RecoveryCodesProvider } from './modules/account/recovery-codes'
import { useRecoveryCodes } from './modules/account/recovery-codes-context'
import { RecoveryCodesView } from './modules/account/RecoveryCodesView'
import { SetupPage } from './modules/account/SetupPage'

const DesignPage = lazy(() =>
  import('./design/DesignPage').then((module) => ({
    default: module.DesignPage,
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

function ForbiddenView() {
  const navigate = useNavigate()
  return (
    <AccountPaper>
      <main className="hd-cover">
        <div
          className="hd-card hd-form"
          style={{ justifyItems: 'center', textAlign: 'center' }}
        >
          <div>
            <h1 className="hd-text-title" style={{ margin: 0 }}>
              没有权限
            </h1>
            <p className="hd-text-body" style={{ margin: '8px 0 0' }}>
              这个页面只有管理员能看。
            </p>
          </div>
          <Button variant="secondary" onClick={() => navigate('/')}>
            回首页
          </Button>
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
  return (
    <Suspense fallback={null}>
      <DesignPage />
    </Suspense>
  )
}

function AccountSettingsGuard() {
  const { state } = useAuth()
  if (state.status === 'unauthenticated') {
    return <Navigate to="/login" replace />
  }
  if (state.status !== 'authenticated') return null
  return <AccountSettingsPage />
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
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/recover" element={<RecoverPage />} />
      <Route path="/setup" element={<SetupPage />} />
      <Route path="/" element={<HomePage />} />
      <Route path="/settings/account" element={<AccountSettingsGuard />} />
      <Route path="/design" element={<DesignGuard />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

function App() {
  return (
    <AuthProvider>
      <RecoveryCodesProvider>
        <AppRoutes />
      </RecoveryCodesProvider>
    </AuthProvider>
  )
}

export default App
