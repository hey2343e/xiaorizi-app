// 「还没走」按人、按天记在手机上：当天不再问，过了零点（日期变了）再问。
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../account/auth-context'

const KEY_PREFIX = 'xiaorizi.period.still.'

export function calmStorageKey(username: string | null): string {
  return `${KEY_PREFIX}${username ?? ''}`
}

/** 纯函数：存下的日期和今天一样才算当天按过「还没走」。 */
export function isStillCalmOn(calmDate: string | null, today: string): boolean {
  return calmDate !== null && calmDate === today
}

function readCalm(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeCalm(key: string, date: string): void {
  try {
    window.localStorage.setItem(key, date)
  } catch {
    // 存不了就下次再问，不影响卡片。
  }
}

export function useStillCalm(today: string): {
  calmToday: boolean
  markCalmToday: () => void
} {
  const { state } = useAuth()
  const username =
    state.status === 'authenticated' ? state.user.username : null
  const key = calmStorageKey(username)
  const [stored, setStored] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : readCalm(key),
  )

  useEffect(() => {
    setStored(readCalm(key))
  }, [key])

  const markCalmToday = useCallback(() => {
    writeCalm(key, today)
    setStored(today)
  }, [key, today])

  return { calmToday: isStillCalmOn(stored, today), markCalmToday }
}
