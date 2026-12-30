// 月经记录取数的 React 入口：只有用到月经数据的页面才会调用它，才会请求 /api/period。
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { currentTimeZone, localToday } from '../../../shared/logic/dateTime.ts'
import { useAuth } from '../account/auth-context'
import { useLocalToday } from '../../lib/useLocalToday'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { periodApi } from './periodApi'
import { createPeriodStore } from './periodStore'
import type { PeriodSnapshot, PeriodStore } from './periodStore'

export const periodStore: PeriodStore = createPeriodStore({
  api: periodApi,
  initialToday: localToday(Date.now(), currentTimeZone()),
})

const EMPTY_SNAPSHOT: PeriodSnapshot = {
  owner: null,
  status: 'loading',
  today: localToday(Date.now(), currentTimeZone()),
  online: true,
  cycles: [],
  symptoms: [],
  logs: {},
  noteDrafts: {},
  noteFailed: [],
  loadedMonths: [],
  toast: null,
}

export function usePeriod() {
  const { state: authState } = useAuth()
  const username =
    authState.status === 'authenticated' ? authState.user.username : null
  const { today, timeZone } = useLocalToday()
  const online = useBrowserOnline()
  const snapshot = useSyncExternalStore(
    periodStore.subscribe,
    periodStore.getSnapshot,
  )
  const wasOnline = useRef(online)

  useEffect(() => {
    periodStore.setAuth(username)
    periodStore.setToday(today)
    periodStore.syncOnline(online)
    if (username !== null) periodStore.ensureLoaded()
    const cameOnline = online && !wasOnline.current
    wasOnline.current = online
    // 正在用花期页面时恢复联网，照旧刷新一次；没草稿时重存不会多发。
    if (cameOnline && username !== null) void periodStore.refresh()
  }, [username, today, online])

  // 切回前台时悄悄刷新一次；已经有内容时失败不打扰。
  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void periodStore.refresh()
    }
    const onPageShow = (): void => {
      void periodStore.refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [])

  // 还没切到当前登录的人时，不能把上一个人的记录显示出来。
  const safeSnapshot =
    snapshot.owner === username ? snapshot : { ...EMPTY_SNAPSHOT, today }

  return {
    ...safeSnapshot,
    today,
    timeZone,
    online,
    store: periodStore,
  }
}
