import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { flushSync } from 'react-dom'
import { useLocation, useNavigate } from 'react-router'
import { parseDateParts } from '../../../shared/logic/dateTime'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { useLocalToday } from '../../lib/useLocalToday'
import {
  cancelFlowerTransition,
  playFlowerTransition,
  preloadFlowers,
} from '../../design/assets/flowers/flowerTransition'
import flowersPink from '../../design/assets/flowers/flowers-pink.webp'
import flowersYellow from '../../design/assets/flowers/flowers-yellow.webp'
import { useAuth } from '../account/auth-context'
import { FlowerCalendar } from '../period/FlowerCalendar'
import {
  hasSeenFlowerHint,
  markFlowerHintSeen,
} from '../period/flowerHint'
import {
  setPlainFlowerCycles,
  usePlainFlowerDates,
} from '../period/flowerMarks'
import { periodStore } from '../period/usePeriod'
import {
  setFlowerModeState,
  stopFlowerRouteWatch,
  useFlowerMode,
  watchFlowerRoute,
} from '../period/flowerSession'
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

/** 日历页：从设置和浏览器拿换月效果、打卡横线、联网状态，日程来自仓库。 */
export function CalendarPage() {
  const { effects, periodItems, showPeriodDots, notify } = usePrefs()
  const { state: authState } = useAuth()
  const username =
    authState.status === 'authenticated' ? authState.user.username : null
  const online = useBrowserOnline()
  const { today } = useLocalToday()
  const location = useLocation()
  const navigate = useNavigate()
  const flower = useFlowerMode()
  const activeFlower = flower && periodItems.enabled
  const prefsReady = notify !== null
  const showPlainFlowers =
    !activeFlower &&
    prefsReady &&
    periodItems.enabled &&
    showPeriodDots
  const flowerDates = usePlainFlowerDates(
    showPlainFlowers,
    username,
    today,
  )
  const [hintSeen, setHintSeen] = useState(() =>
    hasSeenFlowerHint(username),
  )
  useEffect(() => {
    setHintSeen(hasSeenFlowerHint(username))
  }, [username])
  const wasFlowerRef = useRef(false)
  useEffect(() => {
    if (activeFlower) {
      wasFlowerRef.current = true
      return
    }
    if (!wasFlowerRef.current) return
    wasFlowerRef.current = false
    if (username === null) return
    const snapshot = periodStore.getSnapshot()
    if (snapshot.owner === username && snapshot.status === 'ready') {
      setPlainFlowerCycles(username, snapshot.cycles)
    }
  }, [activeFlower, username])
  const [announcement, setAnnouncement] = useState('')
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
    preloadFlowers({ pink: flowersPink, yellow: flowersYellow })
    stopFlowerRouteWatch()
    return () => {
      cancelFlowerTransition()
      watchFlowerRoute()
    }
  }, [])

  useEffect(() => {
    const onVisibility = (): void => {
      if (document.visibilityState !== 'hidden') return
      cancelFlowerTransition()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    if (!flower || periodItems.enabled) return
    cancelFlowerTransition()
    setFlowerModeState(false)
  }, [flower, periodItems.enabled])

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
    if (
      viewRef.current === 'month' ||
      viewRef.current === 'day' ||
      viewRef.current === 'week'
    ) {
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

  const changeFlower = useCallback(
    (next: boolean, animate: boolean) => {
      if (next && !periodItems.enabled) return
      if (next) {
        markFlowerHintSeen(username)
        setHintSeen(true)
      }
      const apply = (): void => {
        flushSync(() => {
          setFlowerModeState(next)
          setAnnouncement(
            next ? '已切换到花期模式' : '已回到普通日历',
          )
        })
      }
      if (!animate) {
        cancelFlowerTransition()
        apply()
        return
      }
      const paper = document.querySelector<HTMLElement>('.hd-paper')
      const nav = document.querySelector<HTMLElement>('nav.hd-nav')
      const layers = [paper, nav].filter(
        (layer): layer is HTMLElement => layer !== null,
      )
      void playFlowerTransition({
        toFlower: next,
        layers,
        onSwitch: apply,
      }).catch(() => undefined)
    },
    [periodItems.enabled, username],
  )

  return (
    <>
      {activeFlower ? (
        <FlowerCalendar
          onToggleFlower={() => changeFlower(false, true)}
          onBackToPlain={() => changeFlower(false, false)}
        />
      ) : (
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
          flowerEnabled={periodItems.enabled}
          flowerDates={flowerDates}
          showFlowerHint={
            prefsReady && periodItems.enabled && !hintSeen
          }
          onToggleFlower={() => changeFlower(true, true)}
          focusRequest={focusRequest}
          online={online}
          today={today}
          monthTurn={effects.monthTurn}
          dayTurn={effects.dayTurn}
          holidayPen={effects.holidayPen}
          holidayInk={effects.holidayInk}
          strike={effects.strike}
          categories={snapshot.categories}
          listStyle={effects.listStyle}
          sessionKey={
            authState.status === 'authenticated'
              ? authState.user.username
              : undefined
          }
        />
      )}
      {overlays}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
    </>
  )
}
