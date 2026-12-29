// 点一下习惯：打上时手机轻轻震 10 毫秒，取消不震；真正的读写在 store 里。
import { useCallback } from 'react'
import type { HabitDto } from '../../../shared/schemas/habit.ts'
import type { HabitsStore } from './habitsStore'

export function useHabitToggle(store: HabitsStore) {
  return useCallback(
    (habit: HabitDto, day: string) => {
      if (!habit.dates.includes(day)) navigator.vibrate?.(10)
      store.toggleCheckin(habit.id, day)
    },
    [store],
  )
}
