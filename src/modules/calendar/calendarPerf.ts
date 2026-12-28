/**
 * 日历渲染的轻量计数，只数重画了哪些格子和算了几次农历，不受机器快慢影响。
 * 供测试确认：没变的格子和周不重画、算过的不再算、新月份分几次画完。
 */
interface PerfState {
  cells: number
  weeks: number
  pages: number
  noteComputes: number
  holidayComputes: number
  highlightComputes: number
  deferredSteps: number
  cellDates: Set<string>
  weekKeys: Set<string>
}

function fresh(): PerfState {
  return {
    cells: 0,
    weeks: 0,
    pages: 0,
    noteComputes: 0,
    holidayComputes: 0,
    highlightComputes: 0,
    deferredSteps: 0,
    cellDates: new Set(),
    weekKeys: new Set(),
  }
}

let state: PerfState = fresh()

export const calendarPerf = {
  /** 一个格子重画一次 */
  cell(date: string): void {
    state.cells += 1
    state.cellDates.add(date)
  },
  /** 一周重画一次 */
  week(key: string): void {
    state.weeks += 1
    state.weekKeys.add(key)
  },
  page(): void {
    state.pages += 1
  },
  note(): void {
    state.noteComputes += 1
  },
  holiday(): void {
    state.holidayComputes += 1
  },
  highlight(): void {
    state.highlightComputes += 1
  },
  deferredStep(): void {
    state.deferredSteps += 1
  },
  reset(): void {
    state = fresh()
  },
  snapshot(): {
    cells: number
    weeks: number
    pages: number
    noteComputes: number
    holidayComputes: number
    highlightComputes: number
    deferredSteps: number
    uniqueCells: number
    uniqueWeeks: number
  } {
    return {
      cells: state.cells,
      weeks: state.weeks,
      pages: state.pages,
      noteComputes: state.noteComputes,
      holidayComputes: state.holidayComputes,
      highlightComputes: state.highlightComputes,
      deferredSteps: state.deferredSteps,
      uniqueCells: state.cellDates.size,
      uniqueWeeks: state.weekKeys.size,
    }
  },
}

if (typeof window !== 'undefined') {
  ;(window as unknown as { __calendarPerf?: typeof calendarPerf }).__calendarPerf =
    calendarPerf
}
