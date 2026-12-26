/**
 * 今天页日期后面的小字，和列表视图同一个算法（放假、调休、节日、节气）。
 * 先把只含农历库的那块单独取回来，没取到就整次失败；这样恢复联网、切回前台再试时能重新下载。
 */
export async function todayDateNote(date: string): Promise<string> {
  await import('lunar-javascript')
  const { agendaDayNote } = await import('../calendar/calendarText')
  return agendaDayNote(date)
}
