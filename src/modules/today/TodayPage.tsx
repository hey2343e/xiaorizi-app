import { formatDateLabel } from '../../../shared/logic/dateTime'
import { EmptyState } from '../../components/ui/EmptyState'
import { PageHeader } from '../../components/ui/PageHeader'
import { useShanghaiToday } from '../../lib/useShanghaiToday'

/** 今天页：现在只有空状态；日期按北京时间算，过了半夜自己会变。 */
export function TodayPage() {
  const today = useShanghaiToday()

  return (
    <>
      <PageHeader
        title="今天"
        subtitle={formatDateLabel(today, today)}
        titleTabIndex={-1}
      />
      <EmptyState
        className="flex-1 justify-center pb-[88px]"
        description="今天很轻松"
      />
    </>
  )
}
