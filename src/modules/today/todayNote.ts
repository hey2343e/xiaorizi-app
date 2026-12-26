import { agendaDayNote } from '../calendar/agenda'

/** 今天页日期后面的小字，和列表视图同一个算法（放假、调休、节日、节气）。 */
export function todayDateNote(date: string): string {
  return agendaDayNote(date)
}
