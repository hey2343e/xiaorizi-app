import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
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
  decideFetchedEdit,
  editBaselineFromFetched,
  eventFormFromDto,
  isEventFormDirty,
  resolveActiveCategoryId,
  scopeHintsForForm,
  type EventFormState,
} from './eventForm.ts'
import { dailyValueOrLast } from './deadlineDaily.ts'
import { repeatSame } from './eventRepeat.ts'
import { EventSheetFields } from './EventSheetFields.tsx'
import {
  EventSheetSubSheets,
  type EventSubName,
} from './EventSheetSubSheets.tsx'
import { scrollToFirstFieldError } from './eventUi.ts'
import { currentTimeZone } from '../../../shared/logic/dateTime.ts'
import {
  runEventSave,
  type EventSaveHost,
  type SaveAttemptInfo,
  type SaveFlowResult,
} from './eventSaveFlow.ts'
import type { CalendarItem } from './types.ts'

type AlertKind = 'save' | 'conflict' | 'deleted' | null

function hasMoreContent(
  form: EventFormState,
  categories: readonly CategoryDto[],
): boolean {
  return (
    form.repeat.type !== 'none' ||
    (form.kind !== 'deadline' && form.remindMinutes !== null) ||
    form.note.trim() !== '' ||
    form.categoryId !== resolveActiveCategoryId(null, categories)
  )
}

export interface EventSheetProps {
  mode: 'add' | 'edit'
  date: string
  /** 点空白加日程时定好的开始时间 */
  startTime?: string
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
  startTime,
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
  const openedNowRef = useRef(Date.now())
  const [localInfo] = useState(() => {
    const timeZone = currentTimeZone()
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
            now: openedNowRef.current,
            timeZone,
          }),
          eventFirstDate: event.date,
          recurring: event.repeat.type !== 'none',
          originalDate: editItem.originalDate,
          displayDate: editItem.date,
          eventId: event.id,
        }
      }
      return {
        form: blankEventForm({
          date: editItem.date,
          today,
          now: openedNowRef.current,
          timeZone,
          categoryId: resolveActiveCategoryId(null, categories),
        }),
        eventFirstDate: editItem.date,
        recurring: false,
        originalDate: editItem.originalDate,
        displayDate: editItem.date,
        eventId: editItem.eventId,
      }
    }
    return {
      form: blankEventForm({
        date,
        today,
        now: openedNowRef.current,
        timeZone,
        categoryId: resolveActiveCategoryId(null, categories),
        startTime,
      }),
      eventFirstDate: date,
      recurring: false,
      originalDate: editItem?.originalDate ?? date,
      displayDate: date,
      eventId: editItem?.eventId ?? '',
    }
  })
  const [initial, setInitial] = useState<EventFormState>(localInfo.form)
  const [form, setForm] = useState<EventFormState>(localInfo.form)
  const formRef = useRef<EventFormState>(localInfo.form)
  /** 弹窗没关之前，关了再开「每天提醒」还把刚才选的恢复出来。 */
  const lastDailyRef = useRef<number | null>(
    localInfo.form.deadlineRemindMinutes,
  )
  const [eventFirstDate, setEventFirstDate] = useState(localInfo.eventFirstDate)
  const [recurring, setRecurring] = useState(localInfo.recurring)
  const [baseSaveId, setBaseSaveId] = useState('')
  const [displayDate, setDisplayDate] = useState(localInfo.displayDate)
  const [ready, setReady] = useState(!isEdit)
  const [loading, setLoading] = useState(isEdit)
  const [loadFailed, setLoadFailed] = useState(false)
  const [repeatTouched, setRepeatTouched] = useState(false)
  const [more, setMore] = useState(
    () => isEdit && hasMoreContent(localInfo.form, categories),
  )
  const [sub, setSub] = useState<EventSubName>('')
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleted, setDeleted] = useState(false)
  const [conflictLocked, setConflictLocked] = useState(false)
  const [alert, setAlert] = useState<AlertKind>(null)
  const [newId] = useState(() => uuidv7())
  const [splitId] = useState(() => uuidv7())
  const alertRef = useRef<HTMLDivElement>(null)
  const savingRef = useRef(false)
  const failedAttemptsRef = useRef<SaveAttemptInfo[]>([])
  const repeatEditSeqRef = useRef(0)
  const needsVerifyOnCloseRef = useRef(false)
  const aliveRef = useRef(true)
  const fetchTokenRef = useRef(0)
  const autoLoadStartedRef = useRef(false)
  const categoriesRef = useRef(categories)
  const todayRef = useRef(today)
  categoriesRef.current = categories
  todayRef.current = today

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const applyForm = (next: EventFormState): void => {
    formRef.current = next
    setForm(next)
  }

  const changeForm = (
    updater: (previous: EventFormState) => EventFormState,
  ): void => {
    setForm((previous) => {
      const next = updater(previous)
      formRef.current = next
      return next
    })
  }

  const loadEvent = useCallback(() => {
    if (!isEdit || localInfo.eventId === '') return
    const token = fetchTokenRef.current + 1
    fetchTokenRef.current = token
    setLoading(true)
    setLoadFailed(false)
    void calendarStore.loadEventForEdit(localInfo.eventId).then(
      (result) => {
        if (!aliveRef.current || token !== fetchTokenRef.current) return
        if (result.kind === 'network') {
          setLoading(false)
          setLoadFailed(true)
          return
        }
        if (result.kind === 'aborted') {
          setLoading(false)
          return
        }
        if (result.kind === 'deleted') {
          setLoading(false)
          setLoadFailed(false)
          setDeleted(true)
          setAlert('deleted')
          return
        }
        const baseline = editBaselineFromFetched({
          event: result.event,
          overrides: result.overrides,
          originalDate: localInfo.originalDate,
          categories: categoriesRef.current,
          today: todayRef.current,
          now: openedNowRef.current,
          timeZone: currentTimeZone(),
        })
        const decision = decideFetchedEdit({
          localForm: localInfo.form,
          currentForm: formRef.current,
          baseline,
        })
        setEventFirstDate(decision.baseline.eventFirstDate)
        setRecurring(decision.baseline.recurring)
        setBaseSaveId(decision.baseline.baseSaveId)
        setDisplayDate(decision.baseline.displayDate)
        setInitial(decision.baseline.form)
        setReady(true)
        setLoading(false)
        setLoadFailed(false)
        if (decision.outcome === 'gone' || decision.outcome === 'lock') {
          setConflictLocked(true)
          setAlert('conflict')
          return
        }
        if (decision.outcome === 'replace') {
          applyForm(decision.form)
          lastDailyRef.current = decision.form.deadlineRemindMinutes
          setRepeatTouched(false)
        }
        setMore(
          (previous) =>
            previous ||
            hasMoreContent(
              decision.baseline.form,
              categoriesRef.current,
            ),
        )
      },
      () => {
        if (!aliveRef.current || token !== fetchTokenRef.current) return
        setLoading(false)
        setLoadFailed(true)
      },
    )
  }, [isEdit, localInfo])

  useEffect(() => {
    if (!isEdit || autoLoadStartedRef.current) return
    autoLoadStartedRef.current = true
    loadEvent()
  }, [isEdit, loadEvent])

  useEffect(() => {
    if (!alert && !loadFailed) return
    const frame = requestAnimationFrame(() => {
      alertRef.current?.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth',
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [alert, loadFailed])

  const dead = form.kind === 'deadline'
  const sameTime = !dead && !form.allDay && form.eventStart === form.eventEnd
  const dirty = isEventFormDirty(initial, form)
  const hints = isEdit
    ? scopeHintsForForm(initial, form, eventFirstDate)
    : { multiWeekday: false, dateOnly: false }

  const forceClose = (): void => {
    aliveRef.current = false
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

  const applyResult = (result: SaveFlowResult): void => {
    if (result.kind === 'saved') {
      savingRef.current = false
      setSaving(false)
      failedAttemptsRef.current = []
      needsVerifyOnCloseRef.current = false
      aliveRef.current = false
      onSaved(result.savedDate)
      onClose()
      void calendarStore.refresh()
      return
    }
    savingRef.current = false
    setSaving(false)
    if (result.kind === 'conflict') {
      needsVerifyOnCloseRef.current = true
      setConflictLocked(true)
      setAlert('conflict')
      return
    }
    if (result.kind === 'deleted') {
      setDeleted(true)
      setAlert('deleted')
      return
    }
    if (result.kind === 'network') {
      if (result.attempts) {
        failedAttemptsRef.current = [...result.attempts]
      }
      needsVerifyOnCloseRef.current = true
      setAlert('save')
      return
    }
    if (result.kind === 'failed') {
      if (result.attempts) {
        failedAttemptsRef.current = [...result.attempts]
      }
      needsVerifyOnCloseRef.current = true
      setAlert('save')
    }
  }

  const startSave = (scope?: DeleteScope): void => {
    if (
      savingRef.current ||
      deleted ||
      !online ||
      !ready ||
      loading ||
      conflictLocked
    ) {
      return
    }
    if (!form.title.trim() || sameTime) {
      setTried(true)
      scrollToFirstFieldError()
      return
    }
    if (isEdit && recurring && scope === undefined) {
      setSub('scope')
      return
    }
    savingRef.current = true
    setSaving(true)
    setAlert(null)
    const host: EventSaveHost = {
      refresh: () => calendarStore.refresh(),
      getEvent: (eventId) => calendarStore.getEvent(eventId),
      getOverrides: (eventId) => calendarStore.getEventOverrides(eventId),
      putEvent: (event) => calendarStore.putEvent(event),
      applyMutation: (params) => calendarStore.applySavedMutation(params),
      applyFetchedEvent: (event, overrides) =>
        calendarStore.applyServerEvent(event, overrides),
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
      return calendarStore.runEventTask(item.eventId, async () =>
        runEventSave({
          host,
          mode: 'edit',
          form,
          initial,
          eventId: item.eventId,
          occurrenceDate: localInfo.originalDate,
          scope: scope ?? 'all',
          baseSaveId,
          splitId,
          attempts: failedAttemptsRef.current,
          repeatEditSeq: repeatEditSeqRef.current,
        }),
      )
    }
    void run().then(
      (result) => applyResult(result),
      () => applyResult({ kind: 'failed' }),
    )
  }

  const saveRepeatChoice = (choice: EventFormState['repeat']): void => {
    repeatEditSeqRef.current += 1
    const expected = changeFormDate(initial, form.date, {
      repeatTouched: false,
      initialRepeat: initial.repeat,
      initialDate: initial.date,
    }).repeat
    setRepeatTouched(!repeatSame(choice, expected))
    changeForm((previous) => ({ ...previous, repeat: choice }))
    setSub('')
  }

  const convertDeadlineToDaily = (): void => {
    repeatEditSeqRef.current += 1
    const choice: EventFormState['repeat'] = { type: 'none' }
    const expected = changeFormDate(initial, form.date, {
      repeatTouched: false,
      initialRepeat: initial.repeat,
      initialDate: initial.date,
    }).repeat
    setRepeatTouched(!repeatSame(choice, expected))
    const dailyValue = dailyValueOrLast(
      lastDailyRef.current ?? formRef.current.deadlineRemindMinutes,
    )
    lastDailyRef.current = dailyValue
    changeForm((previous) => ({
      ...previous,
      repeat: choice,
      deadlineRemindMinutes: dailyValue,
    }))
    setSub('')
  }

  const toggleDailyReminder = (on: boolean): void => {
    if (on) {
      const dailyValue = dailyValueOrLast(
        lastDailyRef.current ?? formRef.current.deadlineRemindMinutes,
      )
      lastDailyRef.current = dailyValue
      changeForm((previous) => ({
        ...previous,
        deadlineRemindMinutes: dailyValue,
      }))
      return
    }
    if (formRef.current.deadlineRemindMinutes !== null) {
      lastDailyRef.current = formRef.current.deadlineRemindMinutes
    }
    changeForm((previous) => ({ ...previous, deadlineRemindMinutes: null }))
  }

  const saveDailyReminder = (value: number): void => {
    lastDailyRef.current = value
    changeForm((previous) => ({
      ...previous,
      deadlineRemindMinutes: value,
    }))
    setSub('')
  }

  const deleteTargetFor = (): CalendarItem | null => {
    if (!item) return null
    return {
      ...item,
      originalDate: localInfo.originalDate,
      date: displayDate,
      recurring,
    }
  }

  const handleDelete = (): void => {
    if (
      !isEdit ||
      !item ||
      deleted ||
      savingRef.current ||
      !online ||
      loading ||
      !ready
    ) {
      return
    }
    if (recurring) {
      setSub('deleteScope')
      return
    }
    const target = deleteTargetFor()
    if (target) calendarStore.deleteItem(target, 'all')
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
  const saveDisabled =
    !online || deleted || conflictLocked || (!ready && !loading)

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
              loading={saving || loading}
              loadingLabel={loading ? '加载中' : '保存中'}
              disabled={saveDisabled}
              onClick={() => startSave()}
            >
              保存
            </Button>
          </>
        }
      >
        <div className="flex min-w-0 flex-col gap-4">
          {loadFailed ? (
            <AlertBar
              ref={alertRef}
              tone="warning"
              dismissLabel="重试"
              onDismiss={loadEvent}
            >
              安排没加载出来
            </AlertBar>
          ) : null}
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
            saving={saving || loading || !ready}
            isEdit={isEdit}
            customDates={customDates}
            customTimes={customTimes}
            monthTurn={prefs.effects.monthTurn}
            onCustomDatesChange={(dates) => prefs.updateCustomDates(dates)}
            onCustomTimesChange={(times) => prefs.updateCustomTimes(times)}
            notify={prefs.notify}
            now={Date.now()}
            timeZone={currentTimeZone()}
            onToggleDaily={toggleDailyReminder}
            onFormChange={changeForm}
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
        originalDate={localInfo.originalDate}
        today={today}
        categories={categories}
        online={online}
        hints={hints}
        repeatTouched={repeatTouched}
        onSub={setSub}
        onForceClose={forceClose}
        onSaveRepeat={saveRepeatChoice}
        onConvertToDaily={convertDeadlineToDaily}
        onSaveDaily={saveDailyReminder}
        onSaveRemind={(value) => {
          changeForm((previous) => ({ ...previous, remindMinutes: value }))
          setSub('')
        }}
        onCategorySaved={(saved) => calendarStore.putCategory(saved)}
        onCategoryStale={() => {
          void calendarStore.refreshCategories()
        }}
        onConfirmCategory={(categoryId) => {
          changeForm((previous) => ({ ...previous, categoryId }))
          setSub('')
        }}
        onConfirmScope={(scope) => {
          setSub('')
          startSave(scope)
        }}
        onConfirmDeleteScope={(scope) => {
          if (!online) return
          const target = deleteTargetFor()
          if (isEdit && target) calendarStore.deleteItem(target, scope)
          aliveRef.current = false
          setSub('')
          onClose()
        }}
      />
    </>
  )
}
