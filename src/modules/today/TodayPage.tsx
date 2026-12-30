import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useNavigate } from 'react-router'
import { addDays, formatDateLabel } from '../../../shared/logic/dateTime'
import { AlertBar } from '../../components/ui/AlertBar'
import { EmptyState } from '../../components/ui/EmptyState'
import { IconButton } from '../../components/ui/IconButton'
import { PageHeader } from '../../components/ui/PageHeader'
import { Skeleton } from '../../components/ui/Skeleton'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { useLocalToday } from '../../lib/useLocalToday'
import { usePrefs } from '../prefs/prefs-context'
import { InstallCard } from '../install/InstallCard'
import {
  agendaRangeForDays,
  isAgendaListDate,
} from '../calendar/calendarView'
import type { CalendarNavigationState } from '../calendar/calendarView'
import { calendarStore } from '../calendar/calendarStore'
import type { CalendarItem } from '../calendar/types'
import { useCalendarEditing } from '../calendar/useCalendarEditing'
import type { CalendarEditingSaved } from '../calendar/useCalendarEditing'
import { TodaySchedule } from './TodaySchedule'
import { TodayAlerts } from './TodayAlerts'
import { HabitsToast } from '../habits/HabitsToast'
import { TodayHabits } from '../habits/TodayHabits'
import { useHabits } from '../habits/useHabits'

/**
 * 今天页：日期、以前没做完的、日程。
 * 两块内容直接写进首页，不依赖农历；只有日期后面的小字（节日、节气等）
 * 单独动态加载。小字没加载到只不写小字，不出提示条。
 */
export function TodayPage() {
  const { today, timeZone } = useLocalToday()
  const online = useBrowserOnline()
  const navigate = useNavigate()
  const { effects } = usePrefs()
  const {
    status: habitsStatus,
    habits,
    toast: habitsToast,
    today: habitsToday,
    store: habitsStore,
  } = useHabits()
  const snapshot = useSyncExternalStore(
    calendarStore.subscribe,
    calendarStore.getSnapshot,
  )
  const todayRanges = useMemo(() => agendaRangeForDays(today, 0), [today])
  const requiredKey = useMemo(
    () =>
      todayRanges.map((range) => `${range.from}..${range.to}`).join(','),
    [todayRanges],
  )
  const todayRef = useRef(today)
  todayRef.current = today
  const showLocationToastRef = useRef<
    (date: string, moved: boolean) => void
  >(() => undefined)

  const [dateNote, setDateNote] = useState({
    date: '',
    note: '',
    loaded: false,
  })
  const [noteAttempt, setNoteAttempt] = useState(0)
  const noteLoadedRef = useRef(false)
  const enteredKeyRef = useRef('')
  const enteredDailyKeyRef = useRef('')
  const [presence, setPresence] = useState<{
    today: string
    hasContent: boolean
  } | null>(null)
  const [refreshToken, setRefreshToken] = useState(0)
  const [localToggleToken, setLocalToggleToken] = useState(0)

  // 只要今天前 30 天到今天这一段；每进一次页面都悄悄取一次（严格模式也只取一次）。
  useEffect(() => {
    if (enteredKeyRef.current === requiredKey) return
    enteredKeyRef.current = requiredKey
    calendarStore.enterRanges(todayRanges)
  }, [requiredKey, todayRanges])

  // 首页多取一个 daily=1 请求；拿不到时不影响今天的内容。
  useEffect(() => {
    if (enteredDailyKeyRef.current === today) return
    enteredDailyKeyRef.current = today
    calendarStore.enterDailyRange(today)
  }, [today])

  // 切回前台、恢复联网时安静刷新。
  useEffect(() => {
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        void calendarStore.refresh()
        void calendarStore.refreshDaily()
      }
    }
    const onOnline = (): void => {
      void calendarStore.refresh()
      void calendarStore.refreshDaily()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
    }
  }, [])

  noteLoadedRef.current = dateNote.date === today && dateNote.loaded

  useEffect(() => {
    let cancelled = false
    const fail = (): void => {
      if (!cancelled) setDateNote({ date: today, note: '', loaded: false })
    }
    import('./todayNote').then(
      async ({ todayDateNote }) => {
        try {
          const note = await todayDateNote(today)
          if (cancelled) return
          setDateNote({ date: today, note, loaded: true })
        } catch {
          fail()
        }
      },
      fail,
    )
    return () => {
      cancelled = true
    }
  }, [today, noteAttempt])

  // 小字没下载到时，恢复联网、切回前台再试一次；不弹提示条。
  useEffect(() => {
    const retryNote = (): void => {
      if (noteLoadedRef.current) return
      setNoteAttempt((value) => value + 1)
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') retryNote()
    }
    window.addEventListener('online', retryNote)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('online', retryNote)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const handleSaved = useCallback((info: CalendarEditingSaved) => {
    if (!info.changedDate) return
    if (info.date === todayRef.current) return
    showLocationToastRef.current(info.date, info.mode === 'edit')
  }, [])
  const handleLook = useCallback(
    (date: string) => {
      const state: CalendarNavigationState = {
        calendarFocus: {
          date,
          view: isAgendaListDate(date, todayRef.current) ? 'list' : 'month',
        },
      }
      navigate('/calendar', { state })
    },
    [navigate],
  )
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

  const handleToggle = useCallback((item: CalendarItem) => {
    setLocalToggleToken((value) => value + 1)
    calendarStore.toggleItem(item)
  }, [])
  const handlePresence = useCallback(
    (hasContent: boolean) => {
      setPresence((previous) =>
        previous &&
        previous.today === todayRef.current &&
        previous.hasContent === hasContent
          ? previous
          : { today: todayRef.current, hasContent },
      )
    },
    [],
  )
  const handleRefresh = useCallback(() => {
    setRefreshToken((value) => value + 1)
    void calendarStore.refresh()
    void calendarStore.refreshDaily()
    void habitsStore.refresh()
  }, [habitsStore])

  const rangeMatches = snapshot.rangeLoad.key === requiredKey
  const rangeStatus = rangeMatches ? snapshot.rangeLoad.status : 'loading'
  const rangeFailed = rangeStatus === 'failed'
  const rangeLoaded = rangeMatches && rangeStatus === 'loaded'
  const failed = rangeFailed
  const loading = !failed && !rangeLoaded
  const knownPresence =
    presence && presence.today === today ? presence.hasContent : undefined
  const habitsReady =
    habitsStatus === 'ready' && habitsToday === today
  const hasActiveHabits =
    habitsReady &&
    habits.some((habit) => habit.status === 'active')
  const nothing =
    rangeLoaded &&
    knownPresence === false &&
    !failed &&
    habitsReady &&
    !hasActiveHabits

  const handleRetry = (): void => {
    setNoteAttempt((value) => value + 1)
    if (rangeFailed) void calendarStore.retry()
  }

  const dailyItems = calendarStore.getDailyDeadlines(today, addDays(today, 366))
  const note = dateNote.date === today ? dateNote.note : ''
  const subtitle = [formatDateLabel(today, today), note]
    .filter(Boolean)
    .join(' · ')

  return (
    <>
      <PageHeader
        title="今天"
        subtitle={<span className="hd-num">{subtitle}</span>}
        titleTabIndex={-1}
        actions={[
          nothing ? null : (
            <IconButton
              key="refresh"
              icon="refresh"
              variant="sketch"
              aria-label="刷新"
              onClick={handleRefresh}
            />
          ),
          <IconButton
            key="add"
            icon="plus"
            variant="ink"
            aria-label="添加日程"
            disabled={!online}
            onClick={() => requestAdd(today)}
          />,
        ]}
      />
      <TodayAlerts />
      {failed ? (
        <AlertBar
          tone="warning"
          dismissLabel="重试"
          onDismiss={handleRetry}
        >
          安排没加载出来
        </AlertBar>
      ) : null}
      <InstallCard />
      {loading ? (
        <Skeleton delay={0} rows={4} label="正在加载安排" />
      ) : null}
      {rangeLoaded || failed ? (
        <TodaySchedule
          today={today}
          timeZone={timeZone}
          monthItems={calendarStore.getMonthItems}
          dataVersion={snapshot.version}
          online={online}
          strike={effects.strike}
          refreshToken={refreshToken}
          dailyItems={dailyItems}
          doneToday={effects.doneToday}
          localToggleToken={localToggleToken}
          onToggle={handleToggle}
          onEdit={requestEdit}
          onDelete={requestDelete}
          onPresence={handlePresence}
        />
      ) : null}
      <TodayHabits
        status={habitsStatus}
        habits={habits}
        today={habitsToday}
        strike={effects.strike}
        mode={effects.doneHabits}
        online={online}
        store={habitsStore}
      />
      {nothing ? (
        <EmptyState
          className="flex-1 justify-center pb-[88px]"
          description="今天很轻松"
        />
      ) : null}
      <HabitsToast
        toast={habitsToast}
        onAction={() => habitsStore.toastAction()}
        onDismiss={(key) => habitsStore.dismissToast(key)}
      />
      {overlays}
    </>
  )
}
