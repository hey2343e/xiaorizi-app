import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useNavigate } from 'react-router'
import { formatDateLabel } from '../../../shared/logic/dateTime'
import { AlertBar } from '../../components/ui/AlertBar'
import { EmptyState } from '../../components/ui/EmptyState'
import { IconButton } from '../../components/ui/IconButton'
import { PageHeader } from '../../components/ui/PageHeader'
import { Skeleton } from '../../components/ui/Skeleton'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { useShanghaiToday } from '../../lib/useShanghaiToday'
import { usePrefs } from '../prefs/prefs-context'
import {
  agendaRangeForDays,
  isAgendaListDate,
} from '../calendar/calendarView'
import type { CalendarNavigationState } from '../calendar/calendarView'
import { calendarStore } from '../calendar/calendarStore'
import type { CalendarItem } from '../calendar/types'
import { useCalendarEditing } from '../calendar/useCalendarEditing'
import type { CalendarEditingSaved } from '../calendar/useCalendarEditing'
import type * as TodayScheduleModule from './TodaySchedule'

type LoadedSchedule = {
  status: 'loading' | 'ready' | 'error'
  module?: typeof TodayScheduleModule
}

/**
 * 今天页：日期、以前没做完的、日程。
 * 农历相关的代码（日期小字和安排行）都放在 TodaySchedule 这个动态模块里，
 * 主包不包含；没加载好先只显示日期，加载失败也照常显示日期和「+」。
 */
export function TodayPage() {
  const today = useShanghaiToday()
  const online = useBrowserOnline()
  const navigate = useNavigate()
  const { effects } = usePrefs()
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

  const [moduleState, setModuleState] = useState<LoadedSchedule>({
    status: 'loading',
  })
  const [moduleAttempt, setModuleAttempt] = useState(0)
  const [dateNote, setDateNote] = useState({ date: '', note: '' })
  const [noteAttempt, setNoteAttempt] = useState(0)
  const [presence, setPresence] = useState<{
    today: string
    hasContent: boolean
  } | null>(null)
  const [refreshToken, setRefreshToken] = useState(0)

  // 只要今天前 30 天到今天这一段。
  useEffect(() => {
    calendarStore.setRanges(todayRanges)
  }, [todayRanges])

  // 切回前台、恢复联网时安静刷新。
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

  useEffect(() => {
    let cancelled = false
    setModuleState({ status: 'loading' })
    import('./TodaySchedule').then(
      (module) => {
        if (!cancelled) setModuleState({ status: 'ready', module })
      },
      () => {
        if (!cancelled) setModuleState({ status: 'error' })
      },
    )
    return () => {
      cancelled = true
    }
  }, [moduleAttempt])

  useEffect(() => {
    let cancelled = false
    import('./todayNote').then(
      ({ todayDateNote }) => {
        if (cancelled) return
        try {
          setDateNote({ date: today, note: todayDateNote(today) })
        } catch {
          setDateNote({ date: today, note: '' })
        }
      },
      () => {
        if (!cancelled) setDateNote({ date: today, note: '' })
      },
    )
    return () => {
      cancelled = true
    }
  }, [today, noteAttempt])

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
  }, [])

  const rangeMatches = snapshot.rangeLoad.key === requiredKey
  const rangeStatus = rangeMatches ? snapshot.rangeLoad.status : 'loading'
  const rangeFailed = rangeStatus === 'failed'
  const rangeLoaded = rangeMatches && rangeStatus === 'loaded'
  const moduleFailed = moduleState.status === 'error'
  const failed = rangeFailed || moduleFailed
  const loadedModule =
    moduleState.status === 'ready' ? moduleState.module : undefined
  const moduleReady = loadedModule !== undefined
  const Schedule = loadedModule?.TodaySchedule
  const loading = !failed && (!rangeLoaded || !moduleReady)
  const knownPresence =
    presence && presence.today === today ? presence.hasContent : undefined
  const nothing =
    rangeLoaded && moduleReady && knownPresence === false && !failed

  const handleRetry = (): void => {
    if (moduleFailed) setModuleAttempt((value) => value + 1)
    setNoteAttempt((value) => value + 1)
    if (rangeFailed) void calendarStore.retry()
  }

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
      {failed ? (
        <AlertBar
          tone="warning"
          dismissLabel="重试"
          onDismiss={handleRetry}
        >
          安排没加载出来
        </AlertBar>
      ) : null}
      {loading ? (
        <Skeleton delay={0} rows={4} label="正在加载安排" />
      ) : null}
      {Schedule && (rangeLoaded || failed) ? (
        <Schedule
          today={today}
          monthItems={calendarStore.getMonthItems}
          dataVersion={snapshot.version}
          online={online}
          strike={effects.strike}
          refreshToken={refreshToken}
          onToggle={handleToggle}
          onEdit={requestEdit}
          onDelete={requestDelete}
          onPresence={handlePresence}
        />
      ) : null}
      {nothing ? (
        <EmptyState
          className="flex-1 justify-center pb-[88px]"
          description="今天很轻松"
        />
      ) : null}
      {overlays}
    </>
  )
}
