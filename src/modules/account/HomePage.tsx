import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../../lib/api'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { useAuth } from './auth-context'
import { Brand } from './Brand'

export function HomePage() {
  const navigate = useNavigate()
  const { state, clear } = useAuth()
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (state.status === 'unauthenticated') {
      navigate('/login', { replace: true })
    }
  }, [state, navigate])

  if (state.status !== 'authenticated') return null

  const user = state.user
  const displayName = user.nickname || user.username

  const handleLogout = async (): Promise<void> => {
    setError(null)
    try {
      await api.logout()
      clear()
      navigate('/login', { replace: true })
    } catch {
      setError('退出失败，请稍后再试')
    }
  }

  return (
    <div className="hd-paper min-h-dvh">
      <main className="hd-cover">
        <Brand />
        <div
          className="hd-card hd-form"
          style={{ justifyItems: 'center', textAlign: 'center' }}
        >
          <div>
            <h2
              tabIndex={-1}
              data-page-title=""
              className="hd-text-title"
              style={{ margin: 0 }}
            >
              你好，{displayName}
            </h2>
            <p className="hd-text-body" style={{ margin: '8px 0 0' }}>
              已经登录了，日历和打卡还在做。
            </p>
          </div>
          {error ? <AlertBar tone="warning">{error}</AlertBar> : null}
          <Button variant="text" onClick={() => navigate('/settings/account')}>
            账号设置
          </Button>
          <Button
            variant="secondary"
            onClick={handleLogout}
            loadingLabel="正在退出"
          >
            退出登录
          </Button>
          {user.role === 'admin' ? (
            <Button variant="text" onClick={() => navigate('/design')}>
              查看组件展示页
            </Button>
          ) : null}
        </div>
      </main>
    </div>
  )
}
