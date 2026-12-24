import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { api, ApiError, NetworkError } from '../../lib/api'
import { AuthContext } from './auth-context'
import type { AuthStatus } from './auth-context'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthStatus>({ status: 'loading' })

  const check = useCallback(async () => {
    setState({ status: 'loading' })
    try {
      const { user } = await api.me()
      setState({ status: 'authenticated', user })
    } catch (error) {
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

  return (
    <AuthContext.Provider
      value={{
        state,
        retry: () => void check(),
        setUser: (user) => setState({ status: 'authenticated', user }),
        clear: () => setState({ status: 'unauthenticated' }),
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
