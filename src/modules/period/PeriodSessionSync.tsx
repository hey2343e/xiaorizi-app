// 一直在的外壳：换账号清掉上一个人的记录；联网或回到前台时，有没存上的备注
// 就自己重存（先看服务器），没有草稿时不发请求；这里不取数。
import { useEffect } from 'react'
import { useAuth } from '../account/auth-context'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { periodStore } from './usePeriod'

export function PeriodSessionSync() {
  const { state } = useAuth()
  const username =
    state.status === 'authenticated' ? state.user.username : null
  const online = useBrowserOnline()
  useEffect(() => {
    periodStore.setAuth(username)
  }, [username])
  useEffect(() => {
    periodStore.syncOnline(online)
  }, [online])
  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') {
        periodStore.retryFailedNotes()
      }
    }
    const onPageShow = (): void => {
      periodStore.retryFailedNotes()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [])
  return null
}
