import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { v7 as uuidv7 } from 'uuid'
import { AlertBar } from '../../components/ui/AlertBar.tsx'
import { BottomSheet } from '../../components/ui/BottomSheet.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { usePrefs } from '../prefs/prefs-context.ts'
import type { CategoryDto, DeleteScope } from './calendarApi.ts'
import { calendarStore } from './calendarStore.ts'
import {
  blankEventForm,
  changeFormDate,
  eventFormFromDto,
  isEventFormDirty,
  resolveActiveCategoryId,
  scopeHintsForForm,
  type EventFormState,
} from './eventForm.ts'
import { repeatSame } from './eventRepeat.ts'
import { eventContentKey } from './eventSave.ts'
import { EventSheetFields } from './EventSheetFields.tsx'
import {
  EventSheetSubSheets,
  type EventSubName,
} from './EventSheetSubSheets.tsx'
import { scrollToFirstFieldError } from './eventUi.ts'
import {
  runEventSave,
  type EventSaveHost,
  type SaveAttemptInfo,
  type SaveFlowResult,
} from './eventSaveFlow.ts'
import type { CalendarItem } from './types.ts'

type AlertKind = 'save' | 'conflict' | 'deleted' | null

export interface EventSheetProps {
  mode: 'add' | 'edit'
  date: string
  item: CalendarItem | null
  today: string
  online: boolean
  categories: readonly CategoryDto[]
  onClose: () => void
  onSaved: (savedDate: string) => void
}

export function EventSheet({
  mode,
  date,
  item,
  today,
  online,
  categories,
  onClose,
  onSaved,
}: EventSheetProps) {
  const prefs = usePrefs()
  const customDates = prefs.customDates ?? []
  const customTimes = prefs.customTimes ?? []
  useSyncExternalStore(calendarStore.subscribe, calendarStore.getSnapshot)

  const isEdit = mode === 'edit' && item !== null
  const editItem = isEdit ? item : null
  const [initialInfo] = useState(() => {
    if (isEdit && editItem) {
      const event = calendarStore.getEvent(editItem.eventId)
      const override = calendarStore.getOverride(
        editItem.eventId,
        editItem.originalDate,
      )
      if (event) {
        return {
          form: eventFormFromDto({
            event,
            override,
            occurrenceDate: editItem.originalDate,
            displayDate: editItem.date,
            categories,
            today,
            now: Date.now(),
          }),
          deleted: false,
          eventFirstDate: event.date,
          eventId: event.id,
          originalDate: editItem.originalDate,
          recurring: event.repeat.type !== 'none',
          updatedAt: event.updatedAt,
          eventKey: eventContentKey(event),
        }
      }
    }
    return {
      form: blankEventForm({
        date,
        today,
        now: Date.now(),
        categoryId: resolveActiveCategoryId(null, categories),
      }),
      deleted: false,
      eventFirstDate: date,
      eventId: editItem?.eventId ?? '',
      originalDate: editItem?.originalDate ?? date,
      recurring: false,
      updatedAt: '',
      eventKey: '',
    }
  })
  const initial = initialInfo.form
  const [form, setForm] = useState<EventFormState>(initialInfo.form)
  const [repeatTouched, setRepeatTouched] = useState(false)
  const [more, setMore] = useState(
    isEdit &&
      (initial.repeat.type !== 'none' ||
        initial.remindMinutes !== null ||
        initial.note.trim() !== '' ||
        initial.categoryId !== resolveActiveCategoryId(null, categories)),
  )
  const [sub, setSub] = useState<EventSubName>('')
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleted, setDeleted] = useState(initialInfo.deleted)
  const [conflictLocked, setConflictLocked] = useState(false)
  const [alert, setAlert] = useState<AlertKind>(
    initialInfo.deleted ? 'deleted' : null,
  )
  const [newId] = useState(() => uuidv7())
  const [splitId] = useState(() => uuidv7())
  const alertRef = useRef<HTMLDivElement>(null)
  const savingRef = useRef(false)
  const updatedAtRef = useRef(initialInfo.updatedAt)
  const failedAttemptsRef = useRef<SaveAttemptInfo[]>([])
  const repeatEditSeqRef = useRef(0)
  const needsVerifyOnCloseRef = useRef(false)

  const latestEvent = isEdit && item ? calendarStore.getEvent(item.eventId) : undefined
  useEffect(() => {
    if (!isEdit || !latestEvent || savingRef.current) return
    if (
      latestEvent.updatedAt !== updatedAtRef.current &&
      eventContentKey(latestEvent) === initialInfo.eventKey
    ) {
      updatedAtRef.current = latestEvent.updatedAt
    }
  }, [isEdit, latestEvent, initialInfo.eventKey])

  useEffect(() => {
    if (!alert) return
    const frame = requestAnimationFrame(() => {
      alertRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(frame)
  }, [alert])

  const dead = form.kind === 'deadline'
  const sameTime = !dead && !form.allDay && form.eventStart === form.eventEnd
  const dirty = isEventFormDirty(initial, form)
  const hints = isEdit
    ? scopeHintsForForm(initial, form, initialInfo.eventFirstDate)
    : { multiWeekday: false, dateOnly: false }

  const forceClose = (): void => {
    if (needsVerifyOnCloseRef.current) {
      needsVerifyOnCloseRef.current = false
      void calendarStore.verifyRanges()
    }
    setSub('')
    onClose()
  }

  const requestClose = (): void => {
    if (savingRef.current) return
    const ask = isEdit
      ? dirty
      : form.title.trim().length > 0 || form.note.trim().length > 0
    if (ask) setSub('leave')
    else forceClose()
  }

  const syncOwnUpdatedAt = (): void => {
    if (!isEdit || !item) return
    const latest = calendarStore.getEvent(item.eventId)
    if (latest && eventContentKey(latest) === initialInfo.eventKey) {
      updatedAtRef.current = latest.updatedAt
    }
  }

  const applyResult = (result: SaveFlowResult): void => {
    if (result.kind === 'saved') {
      savingRef.current = false
      setSaving(false)
      failedAttemptsRef.current = []
      needsVerifyOnCloseRef.current = false
      onSaved(result.savedDate)
      onClose()
      return
    }
    savingRef.current = false
    setSaving(false)
    if (result.kind === 'conflict') {
      needsVerifyOnCloseRef.current = true
      if (result.locked) {
        setConflictLocked(true)
        setAlert('conflict')
        return
      }
      if (result.eventId === initialInfo.eventId) {
        updatedAtRef.current = result.updatedAt
      }
      setConflictLocked(false)
      setAlert('save')
      return
    }
    if (result.kind === 'deleted') {
      setDeleted(true)
      setAlert('deleted')
      return
    }
    if (result.kind === 'network') {
      if (result.attempt) {
        failedAttemptsRef.current = [...failedAttemptsRef.current, result.attempt]
      }
      needsVerifyOnCloseRef.current = true
      setAlert('save')
      return
    }
    if (result.kind === 'failed') {
      if (result.attempt) {
        failedAttemptsRef.current = [...failedAttemptsRef.current, result.attempt]
      }
      needsVerifyOnCloseRef.current = true
      setAlert('save')
    }
  }

  const startSave = (scope?: DeleteScope): void => {
    if (savingRef.current || deleted || !online) return
    if (!form.title.trim() || sameTime) {
      setTried(true)
      scrollToFirstFieldError()
      return
    }
    if (isEdit && initialInfo.recurring && scope === undefined) {
      setSub('scope')
      return
    }
    savingRef.current = true
    setSaving(true)
    setAlert(null)
    const host: EventSaveHost = {
      refresh: () => calendarStore.refresh(),
      verify: (extraRanges) => calendarStore.verifyRanges(extraRanges),
      getEvent: (eventId) => calendarStore.getEvent(eventId),
      getOverrides: (eventId) => calendarStore.getEventOverrides(eventId),
      getCategories: () => calendarStore.getSnapshot().categories,
      putEvent: (event) => calendarStore.putEvent(event),
      applyMutation: (params) => calendarStore.applySavedMutation(params),
    }
    const run = async (): Promise<SaveFlowResult> => {
      if (!isEdit || !item) {
        return runEventSave({
          host,
          mode: 'add',
          form,
          initial,
          createId: newId,
          attempts: failedAttemptsRef.current,
          repeatEditSeq: repeatEditSeqRef.current,
        })
      }
      return calendarStore.runEventTask(item.eventId, async () => {
        syncOwnUpdatedAt()
        return runEventSave({
          host,
          mode: 'edit',
          form,
          initial,
          eventId: item.eventId,
          occurrenceDate: item.originalDate,
          scope: scope ?? 'all',
          updatedAt: updatedAtRef.current,
          splitId,
          attempts: failedAttemptsRef.current,
          initialEventKey: initialInfo.eventKey,
          initialUpdatedAt: initialInfo.updatedAt,
          repeatEditSeq: repeatEditSeqRef.current,
        })
      })
    }
    void run().then(
      (result) => applyResult(result),
      () => applyResult({ kind: 'failed' }),
    )
  }

  const handleDelete = (): void => {
    if (!isEdit || !item || deleted || savingRef.current || !online) return
    if (initialInfo.recurring) {
      setSub('deleteScope')
      return
    }
    calendarStore.deleteItem(item, 'all')
    forceClose()
  }

  const alertText =
    alert === 'deleted'
      ? '这个安排已经删掉了，不能再改'
      : alert === 'conflict'
        ? '这条安排已经变了，刷新一下再改'
        : alert === 'save'
          ? '没存上，写的都还在，再点一次「保存」'
          : null
  const saveDisabled = !online || deleted || conflictLocked

  return (
    <>
      <BottomSheet
        open
        onOpenChange={(next) => {
          if (!next) requestClose()
        }}
        title={isEdit ? '改日程' : '添加日程'}
        footer={
          <>
            <Button
              variant="secondary"
              block
              disabled={saving}
              onClick={requestClose}
            >
              取消
            </Button>
            <Button
              variant="primary"
              block
              loading={saving}
              loadingLabel="保存中"
              disabled={saveDisabled}
              onClick={() => startSave()}
            >
              保存
            </Button>
          </>
        }
      >
        <div className="flex min-w-0 flex-col gap-4">
          {alertText ? <AlertBar ref={alertRef}>{alertText}</AlertBar> : null}
          {!online && !deleted ? (
            <p className="hd-text-sub" style={{ margin: 0 }}>
              网络已断开，暂时不能修改
            </p>
          ) : null}
          <EventSheetFields
            form={form}
            initialRepeat={initial.repeat}
            initialDate={initial.date}
            repeatTouched={repeatTouched}
            today={today}
            tried={tried}
            categories={categories}
            more={more}
            onMore={() => setMore(true)}
            online={online}
            deleted={deleted}
            saving={saving}
            isEdit={isEdit}
            customDates={customDates}
            customTimes={customTimes}
            monthTurn={prefs.effects.monthTurn}
            onCustomDatesChange={(dates) => prefs.updateCustomDates(dates)}
            onCustomTimesChange={(times) => prefs.updateCustomTimes(times)}
            onFormChange={setForm}
            onOpenSub={(name) => setSub(name)}
            onDelete={handleDelete}
          />
        </div>
      </BottomSheet>
      <EventSheetSubSheets
        sub={sub}
        form={form}
        initial={initial}
        isEdit={isEdit}
        item={item}
        originalDate={initialInfo.originalDate}
        today={today}
        categories={categories}
        online={online}
        hints={hints}
        repeatTouched={repeatTouched}
        onSub={setSub}
        onForceClose={forceClose}
        onSaveRepeat={(choice) => {
          repeatEditSeqRef.current += 1
          const expected = changeFormDate(initial, form.date, {
            repeatTouched: false,
            initialRepeat: initial.repeat,
            initialDate: initial.date,
          }).repeat
          setRepeatTouched(!repeatSame(choice, expected))
          setForm((previous) => ({ ...previous, repeat: choice }))
          setSub('')
        }}
        onSaveRemind={(value) => {
          setForm((previous) => ({ ...previous, remindMinutes: value }))
          setSub('')
        }}
        onCategorySaved={(saved) => calendarStore.putCategory(saved)}
        onCategoryStale={() => {
          void calendarStore.refreshCategories()
        }}
        onConfirmCategory={(categoryId) => {
          setForm((previous) => ({ ...previous, categoryId }))
          setSub('')
        }}
        onConfirmScope={(scope) => {
          setSub('')
          startSave(scope)
        }}
        onConfirmDeleteScope={(scope) => {
          if (!online) return
          if (isEdit && item) calendarStore.deleteItem(item, scope)
          setSub('')
          onClose()
        }}
      />
    </>
  )
}
