// 习惯取数的 React 入口：学习页、今天页、管理页都调这个 hook，共用同一份数据。
import { useEffect, useSyncExternalStore } from 'react'
import { currentTimeZone, localToday } from '../../../shared/logic/dateTime.ts'
import { useAuth } from '../account/auth-context'
import { useLocalToday } from '../../lib/useLocalToday'
import { usePrefs } from '../prefs/prefs-context'
import { habitsApi } from './habitsApi'
import { createHabitsStore } from './habitsStore'
import type { HabitsSnapshot, HabitsStore } from './habitsStore'

export const habitsStore: HabitsStore = createHabitsStore({
  api: habitsApi,
  initialToday: localToday(Date.now(), currentTimeZone()),
})

const EMPTY_SNAPSHOT: HabitsSnapshot = {
  owner: null,
  status: 'loading',
  habits: [],
  cards: null,
  toast: null,
}

export function useHabits() {
  const { state: authState } = useAuth()
  const username =
    authState.status === 'authenticated' ? authState.user.username : null
  const { today, timeZone } = useLocalToday()
  const { effects } = usePrefs()
  const snapshot = useSyncExternalStore(
    habitsStore.subscribe,
    habitsStore.getSnapshot,
  )

  useEffect(() => {
    habitsStore.setAuth(username)
    habitsStore.setToday(today)
    if (username !== null) habitsStore.ensureLoaded()
  }, [username, today])

  useEffect(() => {
    habitsStore.setMakeup(effects.makeup)
  }, [effects.makeup])

  // 切回前台、恢复联网时悄悄对一次服务器；同一个人两页共用这份数据。
  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void habitsStore.refresh()
    }
    const onOnline = (): void => {
      void habitsStore.refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [])

  // 还没切到当前登录的人时，不能把上一个人的习惯显示出来。
  const safeSnapshot =
    snapshot.owner === username ? snapshot : EMPTY_SNAPSHOT

  return {
    ...safeSnapshot,
    today,
    timeZone,
    store: habitsStore,
  }
}
