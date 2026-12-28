import { ApiError } from '../../lib/api.ts'
import { monthSerial } from './calendarMath.ts'
import { createCalendarStore } from './calendarStore.ts'
import type { CalendarItem } from './types.ts'
import type {
  CategoryDto,
  DeleteScope,
  EventDto,
  EventListResult,
  EventMutationResult,
  GetEventResult,
  RestoreRequest,
  UpdateEventRequest,
} from './calendarApi.ts'
import type { CalendarStoreDeps } from './calendarStoreTypes.ts'

export const CATEGORIES: CategoryDto[] = [
  { id: 'study', name: '学习', color: 'blue', isDefault: false, eventCount: 0 },
  { id: 'other', name: '其他', color: 'amber', isDefault: true, eventCount: 0 },
]

export function event(
  patch: Partial<EventDto> & { id: string; date: string },
): EventDto {
  return {
    kind: 'event',
    title: patch.id,
    note: '',
    categoryId: 'study',
    allDay: false,
    startTime: '09:00',
    endTime: '10:00',
    tz: 'Asia/Shanghai',
    remindMinutes: null,
    completedAt: null,
    saveId: `save-${patch.id}`,
    repeat: { type: 'none' },
    rule: { type: 'none' },
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...patch,
  }
}

export function weekly(id: string, date: string): EventDto {
  return event({
    id,
    date,
    repeat: { type: 'weekly' },
    rule: { type: 'rrule', rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO' },
  })
}

export function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  let reject: (error: unknown) => void = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

export function createHarness(options: Partial<CalendarStoreDeps> = {}) {
  const state = {
    listHandler: options.listEvents ??
      (async (): Promise<EventListResult> => ({ events: [], overrides: [] })),
    dailyListHandler: options.listDailyEvents ??
      (async (): Promise<EventListResult> => ({ events: [], overrides: [] })),
    categoryHandler: options.listCategories ??
      (async () => ({ categories: CATEGORIES })),
    completionHandler: options.setCompletion ??
      (async () => ({ event: event({ id: 'x', date: '2026-12-24' }) })),
    deleteHandler: options.deleteEvent ??
      (async () => ({ scope: 'all' as DeleteScope })),
    restoreHandler: options.restoreEvent ??
      (async () => ({ event: event({ id: 'x', date: '2026-12-24' }) })),
    getEventHandler: options.getEvent ??
      (async (): Promise<GetEventResult> => {
        throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
      }),
    updateEventHandler: options.updateEvent ??
      (async (): Promise<EventMutationResult> => {
        throw new ApiError(500, 'INTERNAL', '坏了')
      }),
  }
  const calls = {
    list: [] as Array<{ from: string; to: string }>,
    listDaily: [] as Array<{ from: string; to: string }>,
    completion: [] as Array<{
      eventId: string
      occurrenceDate: string
      completed: boolean
    }>,
    delete: [] as Array<{
      eventId: string
      scope: DeleteScope
      occurrenceDate?: string
    }>,
    restore: [] as Array<{ eventId: string; body: RestoreRequest }>,
    getEvent: [] as string[],
    update: [] as Array<{ eventId: string; body: UpdateEventRequest }>,
  }
  const deps: CalendarStoreDeps = {
    listEvents: (from, to) => {
      calls.list.push({ from, to })
      return state.listHandler(from, to)
    },
    listDailyEvents: (from, to) => {
      calls.listDaily.push({ from, to })
      return state.dailyListHandler(from, to)
    },
    listCategories: () => state.categoryHandler(),
    setCompletion: (eventId, occurrenceDate, completed) => {
      calls.completion.push({ eventId, occurrenceDate, completed })
      return state.completionHandler(eventId, occurrenceDate, completed)
    },
    deleteEvent: (eventId, scope, occurrenceDate) => {
      calls.delete.push({ eventId, scope, occurrenceDate })
      return state.deleteHandler(eventId, scope, occurrenceDate)
    },
    restoreEvent: (eventId, body) => {
      calls.restore.push({ eventId, body })
      return state.restoreHandler(eventId, body)
    },
    getEvent: (eventId) => {
      calls.getEvent.push(eventId)
      return state.getEventHandler(eventId)
    },
    updateEvent: (eventId, body) => {
      calls.update.push({ eventId, body })
      return state.updateEventHandler(eventId, body)
    },
  }
  const store = createCalendarStore(deps)
  return { store, calls, state }
}

export async function flush(): Promise<void> {
  for (let index = 0; index < 12; index += 1) await Promise.resolve()
}

export function findItem(
  store: ReturnType<typeof createCalendarStore>,
  id: string,
  date: string,
): CalendarItem | undefined {
  const serial = monthSerial(Number(date.slice(0, 4)), Number(date.slice(5, 7)))
  return store.getMonthItems(serial).find(
    (item) => item.eventId === id && item.date === date,
  )
}

export const RANGE_DEC = [{ from: '2026-11-01', to: '2027-01-31' }]
export const DEC = monthSerial(2026, 12)
export const JAN = monthSerial(2027, 1)
