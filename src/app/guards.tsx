import type { ReactNode } from 'react'
import { Navigate, Outlet, useNavigate } from 'react-router'
import { Button } from '../components/ui/Button'
import { useAuth } from '../modules/account/auth-context'

/** 未登录去登录页（replace）。 */
export function RequireAuth() {
  const { state } = useAuth()
  if (state.status === 'unauthenticated') {
    return <Navigate to="/login" replace />
  }
  if (state.status !== 'authenticated') return null
  return <Outlet />
}

export function ForbiddenView() {
  const navigate = useNavigate()
  return (
    <div className="hd-paper min-h-dvh">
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
    </div>
  )
}

/** 管理员页面保护：不是管理员就显示现有的「没有权限」页。 */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const { state } = useAuth()
  if (state.status === 'unauthenticated') {
    return <Navigate to="/login" replace />
  }
  if (state.status === 'authenticated' && state.user.role !== 'admin') {
    return <ForbiddenView />
  }
  if (state.status !== 'authenticated') return null
  return <>{children}</>
}
