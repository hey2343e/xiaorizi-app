import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { normalizeUsername } from '../../../shared/schemas'

export interface AccountLock {
  locked: boolean
  lockLeft: number
  lockRef: RefObject<HTMLDivElement | null>
  registerLock: (username: string, seconds: number) => void
}

/**
 * 登录页、忘记密码、账号设置共用的锁定倒计时：
 * 按规范化后的用户名分别记录，每秒更新一次，锁定提示出现时把焦点移过去。
 */
export function useAccountLock(username: string): AccountLock {
  const [locks, setLocks] = useState<Record<string, number>>({})
  const [, setTick] = useState(0)
  const [lockFocusNonce, setLockFocusNonce] = useState(0)
  const lockRef = useRef<HTMLDivElement>(null)

  const normalizedUsername = normalizeUsername(username)
  const lockDeadline = locks[normalizedUsername]
  const lockLeft =
    lockDeadline === undefined
      ? 0
      : Math.max(0, Math.ceil((lockDeadline - Date.now()) / 1000))
  const locked = lockLeft > 0
  const hasLocks = Object.keys(locks).length > 0

  useEffect(() => {
    if (!hasLocks) return
    const timer = window.setInterval(() => {
      const now = Date.now()
      setLocks((prev) => {
        let changed = false
        const next: Record<string, number> = {}
        for (const [name, deadline] of Object.entries(prev)) {
          if (deadline > now) next[name] = deadline
          else changed = true
        }
        return changed ? next : prev
      })
      setTick((value) => value + 1)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [hasLocks])

  useEffect(() => {
    if (lockFocusNonce === 0) return
    lockRef.current?.focus()
  }, [lockFocusNonce])

  const registerLock = useCallback((rawUsername: string, seconds: number) => {
    const deadline = Date.now() + seconds * 1000
    setLocks((prev) => ({
      ...prev,
      [normalizeUsername(rawUsername)]: deadline,
    }))
    setLockFocusNonce((value) => value + 1)
  }, [])

  return { locked, lockLeft, lockRef, registerLock }
}
