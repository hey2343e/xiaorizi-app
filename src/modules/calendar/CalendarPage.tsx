import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useLocation, useNavigate } from 'react-router'
import {
  parseDateParts,
  shanghaiClock,
  todayShanghai,
} from '../../../shared/logic/dateTime'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { usePrefs } from '../prefs/prefs-context'
import { isAgendaListDate } from './agenda'
import { NO_CALENDAR_ITEMS } from './calendarView'
import { calendarStore } from './calendarStore'
import type { CalendarItem } from './types'
import { MonthCalendar } from './MonthView'
import { useCalendarEditing } from './useCalendarEditing'
import type { CalendarEditingSaved } from './useCalendarEditing'
import type {
  CalendarFocusRequest,
  CalendarNavigationState,
  CalendarView,
} from './calendarView'

/** 读今天页「去看看」带来的日期和视图；格式不对就当没有。 */
function readNavigationFocus(state: unknown): CalendarFocusRequest | null {
  if (typeof state !== 'object' || state === null) return null
  const focus = (state as CalendarNavigationState).calendarFocus
  if (typeof focus !== 'object' || focus === null) return null
  const { date, view } = focus
  if (
    typeof date !== 'string' ||
    parseDateParts(date) === null ||
    (view !== 'month' && view !== 'list')
  ) {
    return null
  }
  return { date, view, key: 1 }
}

/** 按北京时间算的今天；过了半夜或从后台切回来都会更新。 */
function useShanghaiToday(): string {
  const [today, setToday] = useState(() => todayShanghai(Date.now()))

  useEffect(() => {
    let timer: number | undefined
    const schedule = (): void => {
      if (timer !== undefined) window.clearTimeout(timer)
      const now = Date.now()
      setToday(todayShanghai(now))
      const parts = parseDateParts(shanghaiClock(now).date)
      const nextMidnight = parts
        ? Date.UTC(parts.year, parts.month - 1, parts.day + 1) -
          8 * 60 * 60 * 1000
        : now + 60 * 1000
      timer = window.setTimeout(
        schedule,
        Math.max(1000, nextMidnight - now + 50),
      )
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') schedule()
    }
    schedule()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', schedule)
    window.addEventListener('pageshow', schedule)
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', schedule)
      window.removeEventListener('pageshow', schedule)
    }
  }, [])

  return today
}

/** 日历页：从设置和浏览器拿换月效果、打卡横线、联网状态，日程来自仓库。 */
export function CalendarPage() {
  const { effects } = usePrefs()
  const online = useBrowserOnline()
  const today = useShanghaiToday()
  const location = useLocation()
  const navigate = useNavigate()
  const snapshot = useSyncExternalStore(
    calendarStore.subscribe,
    calendarStore.getSnapshot,
  )
  const [focusRequest, setFocusRequest] = useState<CalendarFocusRequest | null>(
    () => readNavigationFocus(location.state),
  )
  const focusSeqRef = useRef(focusRequest ? focusRequest.key : 0)
  const clearNavigationStateRef = useRef(focusRequest !== null)
  const enteredRangesRef = useRef(false)
  const viewRef = useRef<CalendarView>('month')
  const todayRef = useRef(today)
  todayRef.current = today
  const showLocationToastRef = useRef<
    (date: string, moved: boolean) => void
  >(() => undefined)

  useEffect(() => {
    if (!clearNavigationStateRef.current) return
    clearNavigationStateRef.current = false
    // 跳转要求已经交给页头处理，换掉历史记录里的这份内容，前进后退不再重放。
    navigate(location.pathname, { replace: true, state: null })
  }, [location.pathname, navigate])

  useEffect(() => {
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        void calendarStore.refresh()
      }
    }
    const onOnline = (): void => {
      void calendarStore.refresh()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
    }
  }, [])

  const handleToggle = useCallback((item: CalendarItem) => {
    calendarStore.toggleItem(item)
  }, [])
  const handleMove = useCallback((item: CalendarItem, to: string) => {
    return calendarStore.moveItem(item, to)
  }, [])
  const handleRangesChange = useCallback(
    (ranges: Parameters<typeof calendarStore.setRanges>[0]) => {
      if (!enteredRangesRef.current) {
        enteredRangesRef.current = true
        // 进页面第一次设段：同一段也要悄悄取一次，分类跟着同一批取。
        calendarStore.enterRanges(ranges)
        return
      }
      calendarStore.setRanges(ranges)
    },
    [],
  )
  const handleRetry = useCallback(() => {
    void calendarStore.retry()
  }, [])
  const handleViewChange = useCallback((next: CalendarView) => {
    viewRef.current = next
  }, [])
  const handleLook = useCallback((date: string) => {
    focusSeqRef.current += 1
    setFocusRequest({
      date,
      key: focusSeqRef.current,
      view: 'month',
    })
  }, [])
  const handleSaved = useCallback((info: CalendarEditingSaved) => {
    if (viewRef.current === 'list') {
      if (!info.changedDate) return
      if (isAgendaListDate(info.date, todayRef.current)) {
        focusSeqRef.current += 1
        setFocusRequest({ date: info.date, key: focusSeqRef.current })
      } else {
        showLocationToastRef.current(
          info.date,
          info.mode === 'edit',
        )
      }
      return
    }
    if (viewRef.current === 'month') {
      focusSeqRef.current += 1
      setFocusRequest({ date: info.date, key: focusSeqRef.current })
    }
  }, [])

  const {
    requestAdd,
    requestEdit,
    requestDelete,
    showLocationToast,
    overlays,
  } = useCalendarEditing({
    today,
    online,
    onSaved: handleSaved,
    onLook: handleLook,
  })
  showLocationToastRef.current = showLocationToast

  return (
    <>
      <MonthCalendar
        items={NO_CALENDAR_ITEMS}
        monthItems={calendarStore.getMonthItems}
        status={snapshot.status}
        loadFailed={snapshot.loadFailed}
        dataVersion={snapshot.version}
        rangeLoad={snapshot.rangeLoad}
        onViewChange={handleViewChange}
        onRetry={handleRetry}
        onRangesChange={handleRangesChange}
        onToggle={handleToggle}
        onMove={handleMove}
        onEdit={requestEdit}
        onDelete={requestDelete}
        onAdd={requestAdd}
        focusRequest={focusRequest}
        online={online}
        today={today}
        monthTurn={effects.monthTurn}
        strike={effects.strike}
      />
      {overlays}
    </>
  )
}
