import { createContext, useContext } from 'react'
import type { MeUser } from '../../lib/api'

export type AuthStatus =
  | { status: 'loading' }
  | { status: 'error'; message?: string }
  | { status: 'not-configured'; message: string }
  | { status: 'unauthenticated' }
  | { status: 'authenticated'; user: MeUser }

export interface AuthContextValue {
  state: AuthStatus
  retry: () => void
  setUser: (user: MeUser) => void
  clear: () => void
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return context
}
