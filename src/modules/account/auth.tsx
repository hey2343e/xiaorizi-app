import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import {
  api,
  ApiError,
  beginAuthSession,
  endAuthSession,
  NetworkError,
  setUnauthorizedHandler,
} from '../../lib/api'
import { AuthContext } from './auth-context'
import type { AuthStatus } from './auth-context'
import type { AuthPrefs, MeUser } from '../../lib/api'
import { setPendingLoginNotice } from './login-notice'
import { prefsStore } from '../prefs/prefsStore'
import { calendarStore } from '../calendar/calendarStore'

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const [state, setState] = useState<AuthStatus>({ status: 'loading' })
  const stateRef = useRef(state)
  const checkSeqRef = useRef(0)
  stateRef.current = state

  const check = useCallback(async () => {
    checkSeqRef.current += 1
    const seq = checkSeqRef.current
    setState({ status: 'loading' })
    try {
      const { user, prefs } = await api.me()
      if (seq !== checkSeqRef.current) return
      // 顺序：先按新登录的人结束旧用户的跨退出请求（换人立刻中断），
      // 再切偏好状态和登录态显示界面，保证中断不晚于新界面显示。
      beginAuthSession(user.username)
      prefsStore.setAuth(user.username, prefs)
      calendarStore.setAuth(user.username)
      setState({ status: 'authenticated', user, prefs })
    } catch (error) {
      if (seq !== checkSeqRef.current) return
      if (error instanceof ApiError && error.code === 'NOT_CONFIGURED') {
        setState({ status: 'not-configured', message: error.message })
      } else if (error instanceof ApiError && error.status === 401) {
        setState({ status: 'unauthenticated' })
      } else if (error instanceof NetworkError) {
        setState({ status: 'error', message: error.message })
      } else {
        setState({ status: 'error', message: '加载失败，请稍后重试' })
      }
    }
  }, [])

  useEffect(() => {
    void check()
  }, [check])

  const retry = useCallback(() => {
    void check()
  }, [check])

  const setUser = useCallback(
    (user: MeUser, prefs?: AuthPrefs | null) => {
      // 顺序：登录接口返回成功 → 先按新登录的人中断旧用户的跨退出请求
      // （换了人才中断，同一个人继续等）→ 再切偏好状态 → 最后显示新界面，
      // 保证中断不晚于界面显示，新用户看不到旧用户的新恢复码。
      beginAuthSession(user.username)
      prefsStore.setAuth(user.username, prefs)
      calendarStore.setAuth(user.username)
      setState({ status: 'authenticated', user, prefs })
    },
    [],
  )

  const clear = useCallback(() => {
    endAuthSession()
    prefsStore.signOut()
    calendarStore.signOut()
    setState((prev) =>
      prev.status === 'unauthenticated' ? prev : { status: 'unauthenticated' },
    )
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (stateRef.current.status !== 'authenticated') return
      endAuthSession()
      prefsStore.signOut()
      calendarStore.signOut()
      setPendingLoginNotice({
        tone: 'info',
        text: '登录已过期，请重新登录',
      })
      setState({ status: 'unauthenticated' })
      navigate('/login', {
        replace: true,
        state: { sessionExpired: true },
      })
    })
    return () => setUnauthorizedHandler(null)
  }, [navigate])

  const value = useMemo(
    () => ({ state, retry, setUser, clear }),
    [state, retry, setUser, clear],
  )

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  )
}
