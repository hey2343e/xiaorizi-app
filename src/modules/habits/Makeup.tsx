// 学习页「补打以前的」：按日子分组，先露两天，能补的用卡、今天补的能取消。
import { useMemo, useState } from 'react'
import { formatDateLabel } from '../../../shared/logic/dateTime.ts'
import type { HabitDto } from '../../../shared/schemas/habit.ts'
import type {
  MakeupCards,
  MakeupSettings,
} from '../../../shared/schemas/makeup.ts'
import {
  MAKEUP_TASK_OPEN,
  effectiveMakeupEvery,
} from '../../../shared/schemas/makeup.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Icon } from '../../components/ui/Icon'
import { ListRow } from '../../components/ui/List'
import type { StrikeKind } from '../../design/assets/strike'
import { HabitRow } from './HabitRow'
import { makeupSection, nextMakeupAward } from './makeupLogic'

export interface MakeupProps {
  habits: readonly HabitDto[]
  cards: MakeupCards | null
  makeup: MakeupSettings
  today: string
  timeZone: string
  strike: StrikeKind
  online: boolean
  onToggle: (habit: HabitDto, day: string) => void
  onClaim: () => void | Promise<unknown>
}

function Ticket({ count }: { count: number }) {
  return (
    <span
      className="hd-streak"
      data-lit={count > 0 ? '' : undefined}
      data-still=""
    >
      <Icon name="ticket" />
      <span className="sr-only">补打卡 </span>
      {count} 张
    </span>
  )
}

export function Makeup({
  habits,
  cards,
  makeup,
  today,
  timeZone,
  strike,
  online,
  onToggle,
  onClaim,
}: MakeupProps) {
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const section = useMemo(
    () =>
      makeupSection({
        habits,
        cards,
        makeup,
        today,
        timeZone,
        online,
      }),
    [habits, cards, makeup, today, timeZone, online],
  )
  const every = effectiveMakeupEvery(makeup.every, MAKEUP_TASK_OPEN)
  const near = useMemo(
    () => nextMakeupAward(habits, every, today),
    [habits, every, today],
  )
  const leftCards = cards?.left ?? 0
  const shown = all ? section.days : section.days.slice(0, 2)
  const task = makeup.task.trim()
  const claimed = cards?.lastClaimDate === today
  const showTask = MAKEUP_TASK_OPEN && task !== ''

  return (
    <Card list>
      <button
        type="button"
        className="hd-row"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="hd-row__main">
          <span className="hd-text-strong">补打以前的</span>
          {section.left > 0 ? (
            <span className="hd-row__sub hd-num block">
              最近 {section.reach} 天有 {section.left} 次没打
            </span>
          ) : null}
        </span>
        <span className="hd-row__end">
          <Ticket count={leftCards} />
          <Icon name={open ? 'chevron-up' : 'chevron-down'} />
        </span>
      </button>

      {open ? (
        <>
          {shown.map((day) => (
            <div
              key={day.date}
              role="group"
              aria-label={formatDateLabel(day.date, today)}
            >
              <p className="hd-text-sub hd-num pt-3">{day.label}</p>
              {day.items.map((item) => (
                <HabitRow
                  key={item.habit.id}
                  habit={item.habit}
                  day={day.date}
                  today={today}
                  strike={strike}
                  online={online}
                  disabled={!item.canToggle}
                  onToggle={onToggle}
                />
              ))}
            </div>
          ))}
          {section.days.length > 2 ? (
            <Button
              variant="text"
              className="-ml-3"
              aria-expanded={all}
              onClick={() => setAll((value) => !value)}
            >
              {all ? '收起' : `再往前 ${section.days.length - 2} 天`}
            </Button>
          ) : null}
          {every || showTask ? (
            <div className="pt-3">
              <p className="hd-text-sub">
                {leftCards > 0 ? '再领一张' : '没有补打卡了，这样能领'}
              </p>
              {showTask ? (
                <ListRow
                  setting
                  title={
                    <span className="hd-num">
                      {task} {makeup.minutes} 分钟
                    </span>
                  }
                  subtitle="一天领一次"
                  control={
                    <Button
                      variant="text"
                      className="-mr-3"
                      disabled={!online || claimed}
                      onClick={() => {
                        void onClaim()
                      }}
                    >
                      {claimed ? '领过了' : '做完了'}
                    </Button>
                  }
                />
              ) : null}
              {every ? (
                <ListRow
                  setting
                  title={
                    <span className="hd-num">每连着打卡 {every} 天</span>
                  }
                  subtitle={
                    near ? (
                      <span className="hd-num">
                        「{near.habit.name}」再打 {near.daysLeft} 天就送
                      </span>
                    ) : (
                      '满了自动送'
                    )
                  }
                />
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </Card>
  )
}
