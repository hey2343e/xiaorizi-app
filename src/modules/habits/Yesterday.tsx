// 学习页的「补打昨天的」：默认收着，点开列昨天没打的；今天补的留在原处划掉、能取消。
import { useMemo, useState } from 'react'
import type { HabitDto } from '../../../shared/schemas/habit'
import { Card } from '../../components/ui/Card'
import { Icon } from '../../components/ui/Icon'
import type { StrikeKind } from '../../design/assets/strike'
import { HabitRow } from './HabitRow'
import { yesterdaySection } from './yesterday'

export interface YesterdayProps {
  habits: readonly HabitDto[]
  today: string
  timeZone: string
  strike: StrikeKind
  online: boolean
  onToggle: (habit: HabitDto, day: string) => void
}

export function Yesterday({
  habits,
  today,
  timeZone,
  strike,
  online,
  onToggle,
}: YesterdayProps) {
  const [open, setOpen] = useState(false)
  const section = useMemo(
    () => yesterdaySection(habits, today, timeZone),
    [habits, today, timeZone],
  )
  if (section.items.length === 0) return null
  return (
    <Card list>
      <button
        type="button"
        className="hd-row"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="hd-row__main">
          <span className="hd-text-strong">补打昨天的</span>
        </span>
        <span className="hd-row__end">
          <span className="hd-text-sub hd-num">
            {section.left > 0 ? `${section.left} 个` : '都补上了'}
          </span>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} />
        </span>
      </button>
      {open
        ? section.items.map(({ habit }) => (
            <HabitRow
              key={habit.id}
              habit={habit}
              day={section.yday}
              today={today}
              strike={strike}
              online={online}
              onToggle={onToggle}
            />
          ))
        : null}
    </Card>
  )
}
