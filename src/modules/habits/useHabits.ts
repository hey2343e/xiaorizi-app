// 习惯取数的 React 入口：学习页、今天页、管理页都调这个 hook，共用同一份数据。
import { useEffect, useSyncExternalStore } from 'react'
import { currentTimeZone, localToday } from '../../../shared/logic/dateTime.ts'
import { useAuth } from '../account/auth-context'
import { useLocalToday } from '../../lib/useLocalToday'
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
  const { today } = useLocalToday()
  const snapshot = useSyncExternalStore(
    habitsStore.subscribe,
    habitsStore.getSnapshot,
  )

  useEffect(() => {
    habitsStore.setAuth(username)
    habitsStore.setToday(today)
    if (username !== null) habitsStore.ensureLoaded()
  }, [username, today])

  // 还没切到当前登录的人时，不能把上一个人的习惯显示出来。
  const safeSnapshot =
    snapshot.owner === username ? snapshot : EMPTY_SNAPSHOT

  return {
    ...safeSnapshot,
    today,
    store: habitsStore,
  }
}
