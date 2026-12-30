// 今天的习惯列表：做完的放哪（收成一行/排到下面）和学习页、今天页共用。
import { useEffect, useRef, useState } from 'react'
import type { DoneHabitMode } from '../../../shared/schemas/effects'
import type { HabitDto } from '../../../shared/schemas/habit'
import { SettleList } from '../../components/ui/SettleList'
import { doneSignature } from '../../components/ui/settleList'
import type { StrikeKind } from '../../design/assets/strike'
import { HabitRow } from './HabitRow'

export interface DayHabitsProps {
  habits: readonly HabitDto[]
  today: string
  mode: DoneHabitMode
  strike: StrikeKind
  online: boolean
  dot?: boolean
  longest?: boolean
  onToggle: (habit: HabitDto, day: string) => void
}

export function DayHabits({
  habits,
  today,
  mode,
  strike,
  online,
  dot = false,
  longest = false,
  onToggle,
}: DayHabitsProps) {
  const doneSig = doneSignature(
    habits,
    (habit) => habit.id,
    (habit) => habit.dates.includes(today),
  )
  const [localToken, setLocalToken] = useState(0)
  const [externalEpoch, setExternalEpoch] = useState(0)
  const prevSigRef = useRef(doneSig)
  const prevLocalRef = useRef(localToken)

  // 自己勾的等 1.3 秒；别的设备改的、重新拿列表后变了的直接按新的放。
  useEffect(() => {
    const previous = prevSigRef.current
    prevSigRef.current = doneSig
    const localChanged = prevLocalRef.current !== localToken
    prevLocalRef.current = localToken
    if (previous === doneSig) return
    if (localChanged) return
    setExternalEpoch((value) => value + 1)
  }, [doneSig, localToken])

  return (
    <SettleList
      items={habits}
      itemKey={(habit) => habit.id}
      done={(habit) => habit.dates.includes(today)}
      mode={mode}
      word="打完的"
      immediateKey={`${today}|${externalEpoch}`}
      renderRow={(habit) => (
        <HabitRow
          key={habit.id}
          habit={habit}
          day={today}
          today={today}
          strike={strike}
          online={online}
          dot={dot}
          longest={longest}
          onToggle={(item, day) => {
            setLocalToken((value) => value + 1)
            onToggle(item, day)
          }}
        />
      )}
    />
  )
}
