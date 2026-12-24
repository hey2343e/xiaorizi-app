import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  parseDateParts,
  shanghaiClock,
  todayShanghai,
} from '../../../shared/logic/dateTime'
import { UndoToast } from '../../components/ui/UndoToast'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { usePrefs } from '../prefs/prefs-context'
import { NO_CALENDAR_ITEMS } from './calendarView'
import { calendarStore } from './calendarStore'
import type { CalendarItem } from './types'
import { MonthCalendar } from './MonthView'
import { ScopeSheet } from './ScopeSheet'
import { EventSheet } from './EventSheet'
import type { CalendarFocusRequest } from './calendarView'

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
  const [deleting, setDeleting] = useState<CalendarItem | null>(null)
  const [editing, setEditing] = useState<{
    mode: 'add' | 'edit'
    date: string
    item: CalendarItem | null
  } | null>(null)
  const [focusRequest, setFocusRequest] = useState<CalendarFocusRequest | null>(null)
  const focusSeqRef = useRef(0)
  const loadedOnMount = useRef(snapshot.status === 'ready')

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

  const requestAdd = (date: string): void => {
    if (!online) return
    setEditing({ mode: 'add', date, item: null })
  }

  const requestEdit = (item: CalendarItem): void => {
    if (!online) return
    setEditing({ mode: 'edit', date: item.date, item })
  }

  const requestDelete = (item: CalendarItem): void => {
    if (!online) return
    if (item.recurring) {
      setDeleting(item)
      return
    }
    calendarStore.deleteItem(item, 'all')
  }

  const toast = snapshot.toast
  return (
    <>
      <MonthCalendar
        items={NO_CALENDAR_ITEMS}
        monthItems={calendarStore.getMonthItems}
        status={snapshot.status}
        loadFailed={snapshot.loadFailed}
        onRetry={() => {
          void calendarStore.retry()
        }}
        onRangesChange={(ranges) => calendarStore.setRanges(ranges)}
        onToggle={(item) => calendarStore.toggleItem(item)}
        onEdit={requestEdit}
        onDelete={requestDelete}
        onAdd={requestAdd}
        focusRequest={focusRequest}
        online={online}
        today={today}
        monthTurn={effects.monthTurn}
        strike={effects.strike}
      />
      {editing ? (
        <EventSheet
          key={`${editing.mode}-${editing.item?.eventId ?? 'new'}-${editing.item?.originalDate ?? editing.date}`}
          mode={editing.mode}
          date={editing.date}
          item={editing.item}
          today={today}
          online={online}
          categories={snapshot.categories}
          onClose={() => setEditing(null)}
          onSaved={(savedDate) => {
            if (savedDate !== editing.date) {
              focusSeqRef.current += 1
              setFocusRequest({ date: savedDate, key: focusSeqRef.current })
            }
          }}
        />
      ) : null}
      {deleting ? (
        <ScopeSheet
          open
          mode="delete"
          date={deleting.originalDate}
          onClose={() => setDeleting(null)}
          onConfirm={(scope) => {
            if (online) calendarStore.deleteItem(deleting, scope)
            setDeleting(null)
          }}
        />
      ) : null}
      <UndoToast
        open={toast !== null}
        toastKey={toast?.key ?? 'calendar'}
        message={toast?.message}
        actionLabel={toast?.actionLabel}
        actionDisabled={!online && toast?.action === 'undo'}
        duration={5000}
        onUndo={() => calendarStore.undoToast()}
        onDismiss={(key) =>
          calendarStore.dismissToast(
            typeof key === 'number' ? key : undefined,
          )
        }
        onConfirm={(key) =>
          calendarStore.dismissToast(
            typeof key === 'number' ? key : undefined,
          )
        }
      />
    </>
  )
}
