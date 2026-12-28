/**
 * 日历页（和以后今天页）共用的「加、改、删、撤销提示」：
 * 弹窗、重复删除先问范围、失败提示、已删除撤销，以及「加到/挪到 … 了 · 去看看」。
 * 两种底部提示同时只出现一条，后来的换掉先来的；被换掉的那条不会再触发撤销。
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { ReactNode } from 'react'
import { formatDateLabel } from '../../../shared/logic/dateTime'
import { UndoToast } from '../../components/ui/UndoToast'
import { calendarStore } from './calendarStore'
import { EventSheet } from './EventSheet'
import { ScopeSheet } from './ScopeSheet'
import type { CalendarItem } from './types'

export interface CalendarEditingSaved {
  date: string
  mode: 'add' | 'edit'
  /** 添加总是 true；改日程只有日期真的变了才是 true */
  changedDate: boolean
}

export interface UseCalendarEditingOptions {
  today: string
  online: boolean
  onSaved?: (saved: CalendarEditingSaved) => void
  /** 点「去看看」：去月历选中那一天 */
  onLook?: (date: string) => void
}

export interface UseCalendarEditingResult {
  requestAdd: (date: string, startTime?: string) => void
  requestEdit: (item: CalendarItem) => void
  requestDelete: (item: CalendarItem) => void
  showLocationToast: (date: string, moved: boolean) => void
  overlays: ReactNode
}

interface EditingState {
  mode: 'add' | 'edit'
  date: string
  startTime?: string
  item: CalendarItem | null
}

interface LocationToast {
  key: number
  date: string
  moved: boolean
}

interface ActiveToast {
  kind: 'store' | 'went'
  key: number | string
  message: string
  actionLabel: string
  actionDisabled: boolean
}

export function useCalendarEditing({
  today,
  online,
  onSaved,
  onLook,
}: UseCalendarEditingOptions): UseCalendarEditingResult {
  const snapshot = useSyncExternalStore(
    calendarStore.subscribe,
    calendarStore.getSnapshot,
  )
  const [editing, setEditing] = useState<EditingState | null>(null)
  const [deleting, setDeleting] = useState<CalendarItem | null>(null)
  const [went, setWent] = useState<LocationToast | null>(null)
  const onlineRef = useRef(online)
  const onSavedRef = useRef(onSaved)
  const onLookRef = useRef(onLook)
  const keyRef = useRef(0)
  const lastStoreToastKeyRef = useRef<number | null>(null)
  onlineRef.current = online
  onSavedRef.current = onSaved
  onLookRef.current = onLook

  const storeToast = snapshot.toast
  useEffect(() => {
    if (!storeToast) {
      lastStoreToastKeyRef.current = null
      return
    }
    if (lastStoreToastKeyRef.current === storeToast.key) return
    lastStoreToastKeyRef.current = storeToast.key
    // 存储里的新提示是后来的，换掉旧的「去看看」
    setWent(null)
  }, [storeToast])

  const requestAdd = useCallback((date: string, startTime?: string) => {
    if (!onlineRef.current) return
    setEditing({ mode: 'add', date, startTime, item: null })
  }, [])

  const requestEdit = useCallback((item: CalendarItem) => {
    if (!onlineRef.current) return
    setEditing({ mode: 'edit', date: item.date, item })
  }, [])

  const requestDelete = useCallback((item: CalendarItem) => {
    if (!onlineRef.current) return
    // 新的删除提示会换掉「去看看」；这里只清掉旧提示，不碰撤销请求
    setWent(null)
    if (item.recurring) {
      setDeleting(item)
      return
    }
    calendarStore.deleteItem(item, 'all')
  }, [])

  const showLocationToast = useCallback((date: string, moved: boolean) => {
    // 先把还在的删除提示收掉，避免两条同时出现；只关提示，不触发撤销
    const current = calendarStore.getSnapshot().toast
    if (current) calendarStore.dismissToast(current.key)
    keyRef.current += 1
    setWent({ key: keyRef.current, date, moved })
  }, [])

  const active: ActiveToast | null = went
    ? {
        kind: 'went',
        key: `went-${went.key}`,
        message: `${went.moved ? '挪到' : '加到'} ${formatDateLabel(went.date, today)} 了`,
        actionLabel: '去看看',
        actionDisabled: false,
      }
    : storeToast
      ? {
          kind: 'store',
          key: storeToast.key,
          message: storeToast.message,
          actionLabel: storeToast.actionLabel,
          actionDisabled:
            !online && storeToast.action === 'undo',
        }
      : null
  const activeRef = useRef<ActiveToast | null>(null)
  activeRef.current = active
  const wentRef = useRef<LocationToast | null>(null)
  wentRef.current = went

  const dismissToast = useCallback((key?: string | number) => {
    if (typeof key === 'number') {
      calendarStore.dismissToast(key)
      return
    }
    if (typeof key === 'string') {
      setWent((current) =>
        current && `went-${current.key}` === key ? null : current,
      )
    }
  }, [])

  const handleToastAction = useCallback(() => {
    const current = activeRef.current
    if (!current) return
    if (current.kind === 'store') {
      calendarStore.undoToast()
      return
    }
    const location = wentRef.current
    if (location) onLookRef.current?.(location.date)
  }, [])

  const overlays: ReactNode = (
    <>
      {editing ? (
        <EventSheet
          key={`${editing.mode}-${editing.item?.eventId ?? 'new'}-${editing.item?.originalDate ?? editing.date}`}
          mode={editing.mode}
          date={editing.date}
          startTime={editing.startTime}
          item={editing.item}
          today={today}
          online={online}
          categories={snapshot.categories}
          onClose={() => setEditing(null)}
          onSaved={(savedDate) => {
            const current = editing
            if (!current) return
            const changedDate =
              current.mode === 'add' || savedDate !== current.date
            onSavedRef.current?.({
              date: savedDate,
              mode: current.mode,
              changedDate,
            })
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
            if (onlineRef.current) {
              setWent(null)
              calendarStore.deleteItem(deleting, scope)
            }
            setDeleting(null)
          }}
        />
      ) : null}
      <UndoToast
        open={active !== null}
        toastKey={active?.key ?? 'calendar'}
        message={active?.message}
        actionLabel={active?.actionLabel}
        actionDisabled={active?.actionDisabled ?? false}
        duration={5000}
        onUndo={handleToastAction}
        onDismiss={dismissToast}
        onConfirm={dismissToast}
      />
    </>
  )

  return {
    requestAdd,
    requestEdit,
    requestDelete,
    showLocationToast,
    overlays,
  }
}
