// 一行习惯：学习页、今天页、补打昨天共用。样子和文字见 docs/02 第 9.10 节。
import { useRef } from 'react'
import type { ReactNode } from 'react'
import { addDays, formatDateLabel } from '../../../shared/logic/dateTime.ts'
import type { HabitDto } from '../../../shared/schemas/habit.ts'
import { Checkbox } from '../../components/ui/Checkbox'
import { Icon } from '../../components/ui/Icon'
import { ListRow } from '../../components/ui/List'
import type { StrikeKind } from '../../design/assets/strike'
import { habitStreak } from './habitForm'

export interface HabitRowProps {
  habit: HabitDto
  /** 这一行打哪一天：今天或昨天（以后补更早的也用这个） */
  day: string
  today: string
  strike: StrikeKind
  online: boolean
  /** 今天页前面多一个打卡色的圆点 */
  dot?: boolean
  /** 学习页名字下面写最长天数；今天页只写「还没开始」 */
  longest?: boolean
  /** 补打卡面板里没有卡时没打的那一行不能点 */
  disabled?: boolean
  onToggle: (habit: HabitDto, day: string) => void
}

function dayPrefix(day: string, today: string): string {
  if (day === today) return ''
  if (day === addDays(today, -1)) return '昨天：'
  return `${formatDateLabel(day, today)}：`
}

export function HabitRow({
  habit,
  day,
  today,
  strike,
  online,
  dot = false,
  longest = false,
  disabled = false,
  onToggle,
}: HabitRowProps) {
  const done = habit.dates.includes(day)
  const streak = habitStreak(habit, today)
  const isToday = day === today
  const interactive = online && !disabled
  const still = useRef(done)
  if (!done) still.current = false
  const flame = isToday && streak.current > 0

  let subtitle: ReactNode
  if (!isToday) {
    subtitle = undefined
  } else if (longest) {
    subtitle = (
      <span className="hd-num">
        {streak.longest > 0 ? `最长 ${streak.longest} 天` : '还没开始'}
      </span>
    )
  } else if (streak.current === 0 && streak.longest === 0) {
    subtitle = <span className="hd-num">还没开始</span>
  } else {
    subtitle = undefined
  }

  return (
    <ListRow
      dot={dot}
      type="checkin"
      title={habit.name}
      subtitle={subtitle}
      done={done}
      strikeKind={strike}
      tag={
        flame ? (
          <span
            className="hd-streak"
            data-lit={done ? '' : undefined}
            data-still={still.current ? '' : undefined}
          >
            <Icon name="flame" />
            <span className="sr-only">连续 </span>
            {streak.current} 天
          </span>
        ) : undefined
      }
      onClick={interactive ? () => onToggle(habit, day) : undefined}
      hideMainFromAT
      control={
        <Checkbox
          aria-label={`${dayPrefix(day, today)}${habit.name}`}
          checked={done}
          disabled={!interactive}
          onCheckedChange={() => {
            if (!interactive) return
            onToggle(habit, day)
          }}
        />
      }
    />
  )
}
