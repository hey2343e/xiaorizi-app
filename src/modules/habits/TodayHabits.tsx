// 今天页日程下面的「打卡 2/5」：只打今天的，不能补；没有习惯或全暂停时整块不出现。
import { AlertBar } from '../../components/ui/AlertBar'
import { Skeleton } from '../../components/ui/Skeleton'
import type { DoneHabitMode } from '../../../shared/schemas/effects'
import type { HabitDto } from '../../../shared/schemas/habit'
import type { StrikeKind } from '../../design/assets/strike'
import { DayHabits } from './DayHabits'
import type { HabitsStatus, HabitsStore } from './habitsStore'
import { useHabitToggle } from './useHabitToggle'

export interface TodayHabitsProps {
  status: HabitsStatus
  habits: readonly HabitDto[]
  today: string
  strike: StrikeKind
  mode: DoneHabitMode
  online: boolean
  store: HabitsStore
}

export function TodayHabits({
  status,
  habits,
  today,
  strike,
  mode,
  online,
  store,
}: TodayHabitsProps) {
  const toggle = useHabitToggle(store)

  if (status === 'error') {
    return (
      <AlertBar
        tone="warning"
        dismissLabel="重试"
        onDismiss={() => store.retry()}
      >
        习惯没加载出来
      </AlertBar>
    )
  }
  if (status === 'loading') {
    return <Skeleton delay={0} rows={3} label="正在加载习惯" />
  }

  const active = habits.filter((habit) => habit.status === 'active')
  if (active.length === 0) return null
  const done = active.filter((habit) => habit.dates.includes(today)).length
  return (
    <section
      className="flex min-w-0 flex-col gap-2"
      aria-label="打卡"
    >
      <h3 className="hd-text-headline">
        打卡{' '}
        <span className="hd-text-sub hd-num">
          {done === active.length ? '今天的都打完了' : `${done}/${active.length}`}
        </span>
      </h3>
      <DayHabits
        habits={active}
        today={today}
        mode={mode}
        strike={strike}
        online={online}
        dot
        onToggle={toggle}
      />
    </section>
  )
}
