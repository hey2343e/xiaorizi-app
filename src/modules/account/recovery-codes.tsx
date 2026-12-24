import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useAuth } from './auth-context'
import { RecoveryCodesContext } from './recovery-codes-context'

interface PendingRecoveryCodes {
  codes: string[]
  continueTo?: string
}

export function RecoveryCodesProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { state: authState } = useAuth()
  const [pending, setPending] = useState<PendingRecoveryCodes | null>(null)
  const focusTitleRef = useRef(false)
  const focusPathRef = useRef<string | null>(null)

  const showRecoveryCodes = useCallback(
    (codes: string[], continueTo?: string) => {
      setPending({ codes, continueTo })
    },
    [],
  )

  const clearRecoveryCodes = useCallback(() => {
    setPending(null)
  }, [])

  const continueRecoveryCodes = useCallback(() => {
    const target = pending?.continueTo
    focusTitleRef.current = true
    focusPathRef.current = target ?? null
    setPending(null)
    if (target) navigate(target, { replace: true })
  }, [navigate, pending])

  // 退出登录或会话失效时，没确认的恢复码不能留在内存里。
  useEffect(() => {
    if (authState.status === 'unauthenticated') setPending(null)
  }, [authState.status])

  // 点「继续」后，把焦点移到新页面的标题。
  useEffect(() => {
    if (pending !== null || !focusTitleRef.current) return
    if (focusPathRef.current !== null && location.pathname !== focusPathRef.current) {
      return
    }
    focusTitleRef.current = false
    focusPathRef.current = null
    const title = document.querySelector<HTMLElement>(
      '#root main [data-page-title]',
    )
    title?.focus()
  }, [pending, location.pathname])

  const value = useMemo(
    () => ({
      pendingCodes: pending?.codes ?? null,
      showRecoveryCodes,
      clearRecoveryCodes,
      continueRecoveryCodes,
    }),
    [pending?.codes, showRecoveryCodes, clearRecoveryCodes, continueRecoveryCodes],
  )

  return (
    <RecoveryCodesContext.Provider value={value}>
      {children}
    </RecoveryCodesContext.Provider>
  )
}
