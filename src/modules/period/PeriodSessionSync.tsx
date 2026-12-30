// 退出、登录过期、换账号时清掉上一个人的月经记录和还在路上的回答；这里不取数。
import { useEffect } from 'react'
import { useAuth } from '../account/auth-context'
import { periodStore } from './usePeriod'

export function PeriodSessionSync() {
  const { state } = useAuth()
  const username =
    state.status === 'authenticated' ? state.user.username : null
  useEffect(() => {
    periodStore.setAuth(username)
  }, [username])
  return null
}
