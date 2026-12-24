import { useEffect, useState } from 'react'
import { formatTodayLabel } from '../../../shared/logic/dateTime'
import { EmptyState } from '../../components/ui/EmptyState'
import { PageHeader } from '../../components/ui/PageHeader'

/** 今天页：现在只有空状态；日期按北京时间算，从后台切回来会刷新。 */
export function TodayPage() {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const update = (): void => {
      if (document.visibilityState === 'hidden') return
      setNow(Date.now())
    }
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)
    window.addEventListener('pageshow', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
      window.removeEventListener('pageshow', update)
    }
  }, [])

  return (
    <>
      <PageHeader
        title="今天"
        subtitle={formatTodayLabel(now)}
        titleTabIndex={-1}
      />
      <EmptyState
        className="flex-1 justify-center pb-[88px]"
        description="今天很轻松"
      />
    </>
  )
}
