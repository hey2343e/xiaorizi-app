import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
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
import type { CalendarFocusRequest, CalendarView } from './calendarView'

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
  const snapshot = useSyncExternalStore(
    calendarStore.subscribe,
    calendarStore.getSnapshot,
  )
  const [focusRequest, setFocusRequest] = useState<CalendarFocusRequest | null>(
    null,
  )
  const focusSeqRef = useRef(0)
  const loadedOnMount = useRef(snapshot.status === 'ready')
  const viewRef = useRef<CalendarView>('month')
  const todayRef = useRef(today)
  todayRef.current = today
  const showLocationToastRef = useRef<
    (date: string, moved: boolean) => void
  >(() => undefined)

  useEffect(() => {
    if (loadedOnMount.current) void calendarStore.refresh()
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
  const handleRangesChange = useCallback(
    (ranges: Parameters<typeof calendarStore.setRanges>[0]) => {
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
