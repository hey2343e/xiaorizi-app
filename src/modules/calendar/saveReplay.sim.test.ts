/**
 * 固定随机种子的模拟测试：真 worker 服务、真日历仓库、真 runEventSave，
 * 数据库用 node:sqlite 内存库跑 migrations/ 里的 SQL。每组都检查：
 * 别的手机改的内容没被盖掉、弹窗说存好了服务器上就是表单的样子、
 * 没有凭空多出日程、没别人没换范围最后一次正常时一定存得上。
 */
import { describe, expect, it } from 'vitest'
import { v7 as uuidv7 } from 'uuid'
import {
  addDays,
  parseDateParts,
  weekdayIndexMonday,
} from '../../../shared/logic/dateTime.ts'
import {
  WEEKDAYS,
  buildRule,
  occurrenceAt,
  occurrenceNumber,
  type RecurrenceOption,
  type Weekday,
} from '../../../shared/logic/recurrence.ts'
import { expandCalendar } from '../../../shared/logic/calendarItems.ts'
import type { EventInput } from '../../../shared/schemas/index.ts'
import { ApiError, NetworkError } from '../../lib/api.ts'
import {
  dateMonthSerial,
  firstDateOfMonth,
  lastDateOfMonth,
  type CalendarDateRange,
} from './calendarMath.ts'
import { createCalendarStore } from './calendarStore.ts'
import type {
  CalendarStoreDeps,
  CalendarStoreType,
} from './calendarStoreTypes.ts'
import type {
  CategoryDto,
  DeleteScope,
  EventDto,
  EventListResult,
  EventOverrideDto,
} from './calendarApi.ts'
import {
  runEventSave,
  type EventSaveApi,
  type EventSaveHost,
} from './eventSaveFlow.ts'
import {
  applyFormRepeatChoice,
  blankEventForm,
  changeFormDate,
  eventFormFromDto,
  formRepeatForSave,
  shiftEndForStart,
  toEventInput,
  type EventFormState,
} from './eventForm.ts'
import {
  applyRepeatChoice,
  repeatSame,
  resolveRepeatDates,
} from './eventRepeat.ts'
import type { ReplayAttempt } from './saveReplay.ts'

const load = (specifier: string): Promise<Record<string, unknown>> =>
  import(/* @vite-ignore */ specifier) as Promise<Record<string, unknown>>

const USER = 'u1'
const TODAY = '2026-12-24'
const NOW = new Date('2026-12-24T09:00:00+08:00')

interface WorkerEvents {
  listEvents: (
    db: unknown,
    userId: string,
    range: { from?: string; to?: string },
  ) => Promise<EventListResult>
  createEvent: (
    db: unknown,
    userId: string,
    body: unknown,
  ) => Promise<{ event: EventDto }>
  updateEvent: (
    db: unknown,
    userId: string,
    eventId: string,
    body: unknown,
  ) => Promise<{ event: EventDto; newEvent?: EventDto }>
  getEvent: (
    db: unknown,
    userId: string,
    eventId: string,
  ) => Promise<{
    event: EventDto
    overrides: EventOverrideDto[]
    deleted: boolean
  }>
  deleteEvent: (
    db: unknown,
    userId: string,
    eventId: string,
    query: { scope?: string; occurrenceDate?: string },
  ) => Promise<{
    scope: DeleteScope
    previousRrule?: string
    previousSaveId: string
    saveId: string
  }>
  setEventCompletion: (
    db: unknown,
    userId: string,
    eventId: string,
    body: unknown,
  ) => Promise<{ event: EventDto }>
  restoreEvent: (
    db: unknown,
    userId: string,
    eventId: string,
    body: unknown,
  ) => Promise<{
    event: EventDto
    previousSaveId: string
    saveId: string
  }>
}

interface WorkerCategories {
  listCategories: (
    db: unknown,
    userId: string,
  ) => Promise<{ categories: CategoryDto[] }>
}

interface NativeStatement {
  all(...params: unknown[]): Record<string, unknown>[]
}
interface NativeDatabase {
  exec(sql: string): void
  prepare(sql: string): NativeStatement
}

interface BoundStatement {
  sql: string
  params: unknown[]
  bind(...args: unknown[]): BoundStatement
  all(): { results: unknown[] }
  execute(): { results: unknown[] }
}

function createSqliteDb(
  sqlite: { DatabaseSync: new (path: string) => NativeDatabase },
  migrationSql: string[],
): {
  native: NativeDatabase
  db: unknown
} {
  const native = new sqlite.DatabaseSync(':memory:')
  for (const sql of migrationSql) {
    native.exec(sql.replace(/--> statement-breakpoint/g, ''))
  }
  const makeStatement = (sql: string, params: unknown[]): BoundStatement => {
    const statement: BoundStatement = {
      sql,
      params,
      bind(...args: unknown[]) {
        return makeStatement(
          sql,
          args.map((value) => (value === undefined ? null : value)),
        )
      },
      execute() {
        const stmt = native.prepare(sql)
        const rows = stmt.all(...params)
        return { results: rows }
      },
      all() {
        return statement.execute()
      },
    }
    return statement
  }
  const client = {
    prepare(sql: string) {
      return makeStatement(sql, [])
    },
    batch(list: BoundStatement[]) {
      native.exec('BEGIN')
      try {
        const out = list.map((item) => item.execute())
        native.exec('COMMIT')
        return out
      } catch (error) {
        try {
          native.exec('ROLLBACK')
        } catch {
          // 回滚失败保持原错误
        }
        throw error
      }
    },
  }
  return { native, db: { $client: client } }
}

function isWorkerApiError(
  error: unknown,
): error is { status: number; code?: string; message?: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof (error as { status?: unknown }).status === 'number'
  )
}

async function callWorker<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task()
  } catch (error) {
    if (isWorkerApiError(error)) {
      throw new ApiError(
        error.status,
        error.code ?? 'ERROR',
        error.message ?? '出错了',
      )
    }
    throw error
  }
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state += 0x6d2b79f5
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function randInt(rand: () => number, min: number, max: number): number {
  return min + Math.floor(rand() * (max - min + 1))
}

function pick<T>(rand: () => number, list: readonly T[]): T {
  const item = list[Math.floor(rand() * list.length)]
  if (item === undefined) throw new Error('随机列表是空的')
  return item
}

function monthRangeOfSerial(serial: number): CalendarDateRange {
  return { from: firstDateOfMonth(serial), to: lastDateOfMonth(serial) }
}

function monthRangeOfDate(date: string): CalendarDateRange {
  return monthRangeOfSerial(dateMonthSerial(date))
}

function monthOf(date: string): number {
  return dateMonthSerial(date)
}

const DATE_POOL = [
  '2026-02-28',
  '2026-03-01',
  '2026-12-01',
  '2026-12-15',
  '2026-12-16',
  '2026-12-22',
  '2027-01-05',
  '2027-02-15',
  '2027-02-28',
] as const

interface InitialConfig {
  date: string
  repeat: EventInput['repeat']
  clickedDate: string
  title: string
  startTime: string
  endTime: string
  categoryId: string
  note: string
}

function occurrenceList(
  date: string,
  repeat: EventInput['repeat'],
  max: number,
): string[] {
  const rule = buildRule(date, repeat as RecurrenceOption)
  const list: string[] = []
  for (let ordinal = 1; ordinal <= max; ordinal += 1) {
    const value = occurrenceAt(date, rule, ordinal)
    if (value === null) break
    list.push(value)
  }
  return list
}

function makeInitialConfig(
  rand: () => number,
  kind: string,
  categoryIds: readonly string[],
): InitialConfig {
  const startHour = randInt(rand, 8, 18)
  const startTime = `${String(startHour).padStart(2, '0')}:00`
  const endTime = `${String((startHour + 1) % 24).padStart(2, '0')}:00`
  const base = {
    title: pick(rand, ['初始甲', '初始乙', '周会', '纪念日']),
    startTime,
    endTime,
    categoryId: pick(rand, categoryIds),
    note: pick(rand, ['', '原来的备注']),
  }
  if (kind === 'none') {
    return {
      ...base,
      date: pick(rand, ['2026-12-15', '2026-12-16', '2026-12-24']),
      repeat: { type: 'none' },
      clickedDate: '',
    }
  }
  if (kind === 'weekly') {
    const date = '2026-12-01'
    const repeat: EventInput['repeat'] = { type: 'weekly' }
    const list = occurrenceList(date, repeat, 6)
    return {
      ...base,
      date,
      repeat,
      clickedDate: list[randInt(rand, 0, Math.min(3, list.length - 1))] ?? date,
    }
  }
  if (kind === 'multiWeekday') {
    const date = '2026-12-01'
    const repeat: EventInput['repeat'] =
      rand() < 0.5
        ? {
            type: 'custom',
            n: 1,
            unit: 'week',
            weekdays: ['TU', 'TH'],
            end: { type: 'never' },
          }
        : { type: 'workday' }
    const list = occurrenceList(date, repeat, 6)
    return {
      ...base,
      date,
      repeat,
      clickedDate: list[randInt(rand, 0, Math.min(3, list.length - 1))] ?? date,
    }
  }
  if (kind === 'monthly31') {
    const date = '2026-01-31'
    const repeat: EventInput['repeat'] = { type: 'monthly' }
    const list = occurrenceList(date, repeat, 4)
    const clickedDate =
      rand() < 0.5
        ? (list[1] ?? '2026-02-28')
        : (list[randInt(rand, 0, list.length - 1)] ?? date)
    return { ...base, date, repeat, clickedDate }
  }
  if (kind === 'yearly') {
    const date = '2025-12-28'
    const repeat: EventInput['repeat'] = { type: 'yearly' }
    const list = occurrenceList(date, repeat, 3)
    return {
      ...base,
      date,
      repeat,
      clickedDate: list[1] ?? '2026-12-28',
    }
  }
  if (kind === 'customCount') {
    const date = '2026-12-01'
    const count = randInt(rand, 4, 7)
    const repeat: EventInput['repeat'] = {
      type: 'custom',
      n: 1,
      unit: 'week',
      weekdays: ['TU'],
      end: { type: 'count', count },
    }
    const list = occurrenceList(date, repeat, count)
    return {
      ...base,
      date,
      repeat,
      clickedDate:
        list[randInt(rand, 0, Math.min(3, list.length - 1))] ?? date,
    }
  }
  const date = '2026-12-01'
  const repeat: EventInput['repeat'] = {
    type: 'custom',
    n: rand() < 0.5 ? 1 : 2,
    unit: 'week',
    weekdays: ['TU'],
    end: { type: 'until', date: '2027-12-31' },
  }
  const list = occurrenceList(date, repeat, 6)
  return {
    ...base,
    date,
    repeat,
    clickedDate: list[randInt(rand, 0, Math.min(3, list.length - 1))] ?? date,
  }
}

function initialInput(config: InitialConfig): EventInput {
  return {
    kind: 'event',
    title: config.title,
    note: config.note,
    date: config.date,
    allDay: false,
    startTime: config.startTime,
    endTime: config.endTime,
    categoryId: config.categoryId,
    remindMinutes: null,
    repeat: config.repeat,
  }
}

function randomRepeatChoice(
  rand: () => number,
  referenceDate: string,
): RecurrenceOption {
  const kind = pick(rand, [
    'none',
    'daily',
    'workday',
    'weekly',
    'monthly',
    'yearly',
    'customDay',
    'customWeek',
    'customMonth',
    'customYear',
  ] as const)
  if (
    kind === 'none' ||
    kind === 'daily' ||
    kind === 'workday' ||
    kind === 'weekly' ||
    kind === 'monthly' ||
    kind === 'yearly'
  ) {
    return { type: kind }
  }
  if (kind === 'customDay') {
    const end = pick(rand, ['never', 'until', 'count'] as const)
    return {
      type: 'custom',
      n: randInt(rand, 1, 3),
      unit: 'day',
      end:
        end === 'until'
          ? { type: 'until', date: '2028-12-31' }
          : end === 'count'
            ? { type: 'count', count: randInt(rand, 1, 20) }
            : { type: 'never' },
    }
  }
  if (kind === 'customWeek') {
    const weekday = WEEKDAYS[weekdayIndexMonday(referenceDate)] as Weekday
    const weekdays: Weekday[] = [weekday]
    if (rand() < 0.4) {
      const extra = pick(rand, WEEKDAYS)
      if (extra !== weekday) weekdays.push(extra)
    }
    const end = pick(rand, ['never', 'until', 'count'] as const)
    return {
      type: 'custom',
      n: randInt(rand, 1, 2),
      unit: 'week',
      weekdays,
      end:
        end === 'until'
          ? { type: 'until', date: '2028-12-31' }
          : end === 'count'
            ? { type: 'count', count: randInt(rand, 1, 20) }
            : { type: 'never' },
    }
  }
  if (kind === 'customMonth') {
    const end = pick(rand, ['never', 'until', 'count'] as const)
    return {
      type: 'custom',
      n: randInt(rand, 1, 3),
      unit: 'month',
      end:
        end === 'until'
          ? { type: 'until', date: '2028-12-31' }
          : end === 'count'
            ? { type: 'count', count: randInt(rand, 1, 20) }
            : { type: 'never' },
    }
  }
  const end = pick(rand, ['never', 'until', 'count'] as const)
  return {
    type: 'custom',
    n: randInt(rand, 1, 2),
    unit: 'year',
    end:
      end === 'until'
        ? { type: 'until', date: '2028-12-31' }
        : end === 'count'
          ? { type: 'count', count: randInt(rand, 1, 20) }
          : { type: 'never' },
  }
}

function applyRandomFormEdit(params: {
  rand: () => number
  form: EventFormState
  initial: EventFormState
  repeatTouched: boolean
  repeatEditSeq: number
}): { form: EventFormState; repeatTouched: boolean; repeatEditSeq: number } {
  const { rand, initial } = params
  let form = params.form
  let repeatTouched = params.repeatTouched
  let repeatEditSeq = params.repeatEditSeq
  const ops = randInt(rand, 1, 2)
  for (let step = 0; step < ops; step += 1) {
    const op = pick(rand, ['title', 'note', 'time', 'date', 'repeat'] as const)
    if (op === 'title') {
      form = {
        ...form,
        title: pick(rand, ['第一版', '第二版', '改过的标题', '标题丙']),
      }
    } else if (op === 'note') {
      form = {
        ...form,
        note: pick(rand, ['', '自己的备注', '补充一句', '备注乙']),
      }
    } else if (op === 'time') {
      if (form.kind === 'event' && !form.allDay) {
        const start = pick(rand, ['08:00', '10:00', '12:00', '15:00', '18:00'])
        form = {
          ...form,
          eventStart: start,
          eventEnd: shiftEndForStart(form.eventStart, form.eventEnd, start),
        }
      }
    } else if (op === 'date') {
      const newDate = pick(rand, DATE_POOL)
      form = changeFormDate(form, newDate, {
        repeatTouched,
        initialRepeat: initial.repeat,
        initialDate: initial.date,
      })
    } else {
      const referenceDate = resolveRepeatDates({
        initialDate: initial.date,
        originalDate: initial.originalDate,
        formDate: form.date,
      }).referenceDate
      repeatEditSeq += 1
      const rawChoice = randomRepeatChoice(rand, referenceDate)
      const resolved = applyRepeatChoice(initial.repeat, rawChoice, {
        formDate: form.date,
        initialDate: initial.date,
        originalDate: initial.originalDate,
      })
      const expected = changeFormDate(initial, form.date, {
        repeatTouched: false,
        initialRepeat: initial.repeat,
        initialDate: initial.date,
      }).repeat
      repeatTouched = !repeatSame(resolved, expected)
      form = applyFormRepeatChoice(form, rawChoice, initial)
    }
  }
  return { form, repeatTouched, repeatEditSeq }
}

function ruleOccursOn(event: EventDto, date: string): boolean {
  if (event.rule.type === 'none') return event.date === date
  try {
    return occurrenceNumber(event.date, event.rule, date) !== null
  } catch {
    return false
  }
}

function occurrencesOf(event: EventDto, max = 8): string[] {
  if (event.rule.type === 'none') return [event.date]
  const list: string[] = []
  for (let ordinal = 1; ordinal <= max; ordinal += 1) {
    const value = occurrenceAt(event.date, event.rule, ordinal)
    if (value === null) break
    list.push(value)
  }
  return list
}

function inputFromEvent(
  event: EventDto,
  changes: Partial<EventInput> = {},
): EventInput {
  return {
    kind: event.kind,
    title: event.title,
    note: event.note,
    date: event.date,
    allDay: event.allDay,
    startTime: event.startTime,
    endTime: event.endTime,
    categoryId: event.categoryId,
    remindMinutes: event.remindMinutes,
    repeat: event.repeat,
    ...changes,
  }
}

function patched<T>(
  patch: Record<string, unknown>,
  key: string,
  base: T,
): T {
  if (Object.prototype.hasOwnProperty.call(patch, key) && patch[key] !== undefined) {
    return patch[key] as T
  }
  return base
}

/** 按 UI 里点开那一次看到的样子，拼出发给接口的 EventInput。 */
function occurrenceInput(
  event: EventDto,
  overrides: readonly EventOverrideDto[],
  occurrenceDate: string,
  changes: Partial<EventInput> = {},
): EventInput {
  const override = overrides.find(
    (item) => item.occurrenceDate === occurrenceDate && item.action === 'modify',
  )
  const patch = (override?.patch ?? {}) as Record<string, unknown>
  const patchDate = patch.date
  return {
    kind: patched(patch, 'kind', event.kind),
    title: patched(patch, 'title', event.title),
    note: patched(patch, 'note', event.note),
    date: typeof patchDate === 'string' ? patchDate : occurrenceDate,
    allDay: patched(patch, 'allDay', event.allDay),
    startTime: patched(patch, 'startTime', event.startTime),
    endTime: patched(patch, 'endTime', event.endTime),
    categoryId: patched(patch, 'categoryId', event.categoryId),
    remindMinutes: patched(patch, 'remindMinutes', event.remindMinutes),
    repeat: event.repeat,
    ...changes,
  }
}

function repeatRuleKey(repeat: EventInput['repeat'], date: string): string {
  try {
    const parts = parseDateParts(date)
    let option = repeat as RecurrenceOption
    if (
      parts &&
      (option.type === 'monthly' || option.type === 'yearly') &&
      option.monthday === parts.day
    ) {
      option =
        option.type === 'monthly'
          ? { type: 'monthly' }
          : { type: 'yearly' }
    }
    const rule = buildRule(date, option)
    return rule.type === 'rrule'
      ? rule.rrule.replace(';INTERVAL=1', '')
      : 'none'
  } catch {
    return JSON.stringify(repeat)
  }
}

function sameNonDate(
  item: {
    kind: EventInput['kind']
    title: string
    note: string
    allDay: boolean
    startTime: string | null
    endTime: string | null
    remindMinutes: number | null
    categoryId: string | null
  },
  formInput: EventInput,
): boolean {
  return (
    item.kind === formInput.kind &&
    item.title === formInput.title &&
    item.note === formInput.note &&
    item.allDay === formInput.allDay &&
    item.startTime === formInput.startTime &&
    item.endTime === formInput.endTime &&
    item.remindMinutes === formInput.remindMinutes &&
    (item.categoryId ?? null) === (formInput.categoryId ?? null)
  )
}

function checkServerShowsSavedForm(params: {
  events: ReadonlyMap<string, EventDto>
  overrides: readonly EventOverrideDto[]
  formInput: EventInput
  groupIndex: number
}): void {
  const { events, overrides, formInput, groupIndex } = params
  const dates = new Set<string>([formInput.date])
  for (const event of events.values()) dates.add(event.date)
  for (const override of overrides) {
    dates.add(override.occurrenceDate)
    const patchDate = (override.patch as Record<string, unknown>).date
    if (typeof patchDate === 'string') dates.add(patchDate)
  }
  const ranges = new Map<string, CalendarDateRange>()
  for (const date of dates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    const range = monthRangeOfDate(date)
    ranges.set(`${range.from}..${range.to}`, range)
  }
  const items = [...ranges.values()].flatMap((range) =>
    expandCalendar(
      [...events.values()],
      [...overrides],
      range.from,
      range.to,
    ),
  )
  const serverHasStartDate = [...events.values()].some(
    (event) => event.date === formInput.date,
  )
  const formDateIsOccurrence = [...events.values()].some(
    (event) =>
      event.date === formInput.date || ruleOccursOn(event, formInput.date),
  )
  const shown = items.some(
    (item) =>
      sameNonDate(item, formInput) &&
      (item.date === formInput.date ||
        serverHasStartDate ||
        !formDateIsOccurrence),
  )
  const baseMatches = [...events.values()].some((event) => {
    const ruleKey =
      event.rule.type === 'rrule'
        ? event.rule.rrule.replace(';INTERVAL=1', '')
        : 'none'
    return (
      sameNonDate(event, formInput) &&
      ruleKey === repeatRuleKey(formInput.repeat, formInput.date) &&
      (event.date === formInput.date || !ruleOccursOn(event, formInput.date))
    )
  })
  if (!shown && !baseMatches) {
    throw new Error(
      `第 ${groupIndex} 组：弹窗说存好了，服务器上却没有表单里的样子`,
    )
  }
}

interface ForeignEventFields {
  title?: string
  note?: string
  date?: string
  startTime?: string | null
  endTime?: string | null
}
interface ForeignOverrideFields {
  title?: string
  note?: string
  date?: string
}

interface ForeignTracker {
  eventFields: Map<string, ForeignEventFields>
  overrides: Map<
    string,
    {
      eventId: string
      occurrenceDate: string
      fields: ForeignOverrideFields
    }
  >
  deleted: Set<string>
  completedEvent: Map<string, { marker: string; ruleBefore: string }>
  completedOverrides: Map<
    string,
    {
      eventId: string
      occurrenceDate: string
      marker: string
      ruleBefore: string
    }
  >
  record: number
}

function createForeignTracker(): ForeignTracker {
  return {
    eventFields: new Map(),
    overrides: new Map(),
    deleted: new Set(),
    completedEvent: new Map(),
    completedOverrides: new Map(),
    record: 0,
  }
}

function overrideKey(eventId: string, occurrenceDate: string): string {
  return `${eventId}|${occurrenceDate}`
}

function clearForeignForEvent(tracker: ForeignTracker, eventId: string): void {
  tracker.eventFields.delete(eventId)
  tracker.completedEvent.delete(eventId)
  for (const key of [...tracker.overrides.keys()]) {
    const item = tracker.overrides.get(key)
    if (item?.eventId === eventId) tracker.overrides.delete(key)
  }
  for (const key of [...tracker.completedOverrides.keys()]) {
    const item = tracker.completedOverrides.get(key)
    if (item?.eventId === eventId) tracker.completedOverrides.delete(key)
  }
}

function clearOverrideFieldForEvent(
  tracker: ForeignTracker,
  eventId: string,
  field: 'title' | 'note',
): void {
  for (const [key, item] of [...tracker.overrides]) {
    if (item.eventId !== eventId) continue
    delete item.fields[field]
    if (Object.keys(item.fields).length === 0) tracker.overrides.delete(key)
  }
}

async function checkForeign(params: {
  worker: WorkerEvents
  db: unknown
  tracker: ForeignTracker
  groupIndex: number
}): Promise<void> {
  const { worker, db, tracker, groupIndex } = params
  const cache = new Map<
    string,
    { event: EventDto; overrides: EventOverrideDto[]; deleted: boolean } | null
  >()
  const fetch = async (
    id: string,
  ): Promise<{
    event: EventDto
    overrides: EventOverrideDto[]
    deleted: boolean
  } | null> => {
    if (cache.has(id)) return cache.get(id) ?? null
    try {
      const result = await worker.getEvent(db, USER, id)
      cache.set(id, result)
      return result
    } catch {
      cache.set(id, null)
      return null
    }
  }
  for (const eventId of tracker.deleted) {
    const current = await fetch(eventId)
    if (current && !current.deleted) {
      throw new Error(
        `第 ${groupIndex} 组：另一台手机删掉的日程又被写回来了`,
      )
    }
  }
  for (const [eventId, fields] of tracker.eventFields) {
    const current = await fetch(eventId)
    if (!current || current.deleted) continue
    const event = current.event
    if (fields.title !== undefined && event.title !== fields.title) {
      throw new Error(
        `第 ${groupIndex} 组：另一台手机改的标题被盖掉了（现在=${event.title}，应该=${fields.title}）`,
      )
    }
    if (fields.note !== undefined && event.note !== fields.note) {
      throw new Error(
        `第 ${groupIndex} 组：另一台手机改的备注被盖掉了（现在=${event.note}，应该=${fields.note}）`,
      )
    }
    if (fields.date !== undefined && event.date !== fields.date) {
      throw new Error(
        `第 ${groupIndex} 组：另一台手机挪的日期被盖掉了（现在=${event.date}，应该=${fields.date}）`,
      )
    }
    if (
      (fields.startTime !== undefined &&
        event.startTime !== fields.startTime) ||
      (fields.endTime !== undefined && event.endTime !== fields.endTime)
    ) {
      throw new Error(`第 ${groupIndex} 组：另一台手机改的时间被盖掉了`)
    }
  }
  for (const item of tracker.overrides.values()) {
    const current = await fetch(item.eventId)
    if (!current || current.deleted) continue
    const matches = (override: EventOverrideDto): boolean => {
      if (override.action !== 'modify') return false
      const patch = override.patch as Record<string, unknown>
      if (
        item.fields.title !== undefined &&
        patch.title !== item.fields.title
      ) {
        return false
      }
      if (
        item.fields.note !== undefined &&
        patch.note !== item.fields.note
      ) {
        return false
      }
      if (
        item.fields.date !== undefined &&
        patch.date !== item.fields.date
      ) {
        return false
      }
      return true
    }
    const exact = current.overrides.find(
      (entry) => entry.occurrenceDate === item.occurrenceDate,
    )
    if (exact && matches(exact)) continue
    if (current.overrides.some(matches)) continue
    throw new Error(
      `第 ${groupIndex} 组：另一台手机单独改的那一次不见了或内容被盖掉了`,
    )
  }
  for (const [eventId, expected] of tracker.completedEvent) {
    const current = await fetch(eventId)
    if (!current || current.deleted) continue
    if (current.event.completedAt === expected.marker) continue
    if (JSON.stringify(current.event.rule) !== expected.ruleBefore) continue
    throw new Error(`第 ${groupIndex} 组：另一台手机勾的完成被盖掉了`)
  }
  for (const item of tracker.completedOverrides.values()) {
    const current = await fetch(item.eventId)
    if (!current || current.deleted) continue
    const hasMarker = current.overrides.some(
      (entry) => entry.completedAt === item.marker,
    )
    if (hasMarker) continue
    if (JSON.stringify(current.event.rule) !== item.ruleBefore) continue
    throw new Error(
      `第 ${groupIndex} 组：另一台手机勾的那一次完成被盖掉了`,
    )
  }
}

async function tableSnapshot(
  worker: WorkerEvents,
  db: unknown,
  ids: readonly string[],
): Promise<{
  events: Map<string, EventDto>
  overrides: EventOverrideDto[]
}> {
  const events = new Map<string, EventDto>()
  const overrides: EventOverrideDto[] = []
  for (const id of ids) {
    try {
      const result = await worker.getEvent(db, USER, id)
      if (result.deleted) continue
      events.set(result.event.id, result.event)
      overrides.push(...result.overrides)
    } catch {
      // 没有这条日程
    }
  }
  return { events, overrides }
}

function moveToOtherMonth(date: string, rand: () => number): string {
  const originalMonth = monthOf(date)
  for (let step = 0; step < 10; step += 1) {
    const candidate = addDays(date, randInt(rand, 40, 110))
    if (monthOf(candidate) !== originalMonth) return candidate
  }
  return addDays(date, 70)
}

describe('真服务器 + 真仓库 + 真保存流程的随机模拟', () => {
  it('固定种子跑 3000 多组：范围、回应丢失、晚到、别的手机、悄悄重取', async () => {
    const sqlite = (await load('node:sqlite')) as unknown as {
      DatabaseSync: new (path: string) => NativeDatabase
    }
    const fs = (await load('node:fs')) as unknown as {
      readdirSync(path: string): string[]
      readFileSync(path: string, encoding: string): string
    }
    const migrationsDir = new URL('../../../migrations/', import.meta.url)
      .pathname
    const migrationSql = fs
      .readdirSync(migrationsDir)
      .filter((name) => name.endsWith('.sql'))
      .sort()
      .map((name) => fs.readFileSync(`${migrationsDir}/${name}`, 'utf8'))
    const { native, db } = createSqliteDb(sqlite, migrationSql)
    const worker = (await load(
      new URL('../../../worker/services/events.ts', import.meta.url).pathname,
    )) as unknown as WorkerEvents
    const categoriesModule = (await load(
      new URL('../../../worker/services/categories.ts', import.meta.url)
        .pathname,
    )) as unknown as WorkerCategories

    native.exec(
      `INSERT INTO users (
        id, username, nickname, password_hash, password_salt,
        password_iterations, role
      ) VALUES ('${USER}', 'sim', 'sim', 'h', 's', 100000, 'user')`,
    )
    await worker.listEvents(db, USER, { from: '2026-01-01', to: '2026-01-31' })
    const categories = (
      await categoriesModule.listCategories(db, USER)
    ).categories
    const categoryIds = categories.map((item) => item.id)

    const rand = mulberry32(0x1a04b)
    const groups = 3000
    const stats = {
      savedGroups: 0,
      lockedGroups: 0,
      lostResponseGroups: 0,
      lateGroups: 0,
      foreignGroups: 0,
      scopeChangeGroups: 0,
      missingMonthGroups: 0,
      serverErrorSavedGroups: 0,
      addGroups: 0,
      occurrenceNotFoundGroups: 0,
      silentRefetches: 0,
      bActions: 0,
    }

    for (let groupIndex = 0; groupIndex < groups; groupIndex += 1) {
      native.exec('DELETE FROM event_overrides; DELETE FROM events;')
      const kinds = [
        'none',
        'weekly',
        'multiWeekday',
        'monthly31',
        'yearly',
        'customCount',
        'customUntil',
      ] as const
      const kind = pick(rand, kinds)
      const config = makeInitialConfig(rand, kind, categoryIds)
      const isAdd = rand() < 0.15
      if (isAdd) stats.addGroups += 1
      let clickedDate = config.clickedDate || config.date
      const eventId = uuidv7()
      const createId = uuidv7()
      const splitId = uuidv7()
      const allowedIds = new Set<string>(
        isAdd ? [createId, splitId] : [eventId, splitId],
      )

      let failRangeFrom: string | null = null
      let missingMonthInRefresh = false
      const deps: CalendarStoreDeps = {
        listEvents: async (from, to) => {
          if (failRangeFrom === from) throw new NetworkError()
          return callWorker(() =>
            worker.listEvents(db, USER, { from, to }),
          )
        },
        listCategories: async () => ({ categories }),
        setCompletion: async (id, occurrenceDate, completed) =>
          callWorker(() =>
            worker.setEventCompletion(db, USER, id, {
              occurrenceDate,
              completed,
            }),
          ),
        deleteEvent: async (id, scope, occurrenceDate) =>
          callWorker(() =>
            worker.deleteEvent(db, USER, id, { scope, occurrenceDate }),
          ),
        restoreEvent: async (id, body) =>
          callWorker(() => worker.restoreEvent(db, USER, id, body)),
      }
      const store: CalendarStoreType = createCalendarStore(deps)
      store.setAuth(`sim-${groupIndex}`)

      const tracker = createForeignTracker()
      let initial: EventFormState = blankEventForm({
        date: config.date,
        today: TODAY,
        now: NOW,
        categoryId: config.categoryId,
      })

      if (isAdd) {
        const blank = blankEventForm({
          date: config.date,
          today: TODAY,
          now: NOW,
          categoryId: config.categoryId,
        })
        initial = {
          ...blank,
          title: config.title,
          note: config.note,
          eventStart: config.startTime,
          eventEnd: config.endTime,
          repeat: structuredClone(config.repeat) as EventInput['repeat'],
        }
        clickedDate = config.date
        const baseSerial = monthOf(config.date)
        store.setRanges([
          monthRangeOfSerial(baseSerial - 1),
          monthRangeOfSerial(baseSerial),
          monthRangeOfSerial(baseSerial + 1),
        ])
        await waitReady(store)
      } else {
        const input = initialInput(config)
        await callWorker(() =>
          worker.createEvent(db, USER, {
            id: eventId,
            saveId: uuidv7(),
            ...input,
          }),
        )
        // 先带 0 到 2 个单次改动（挪过、改过标题、删掉、勾完成）。
        const initialOverrides = buildInitialOverrides(
          rand,
          input,
          clickedDate,
        )
        for (const item of initialOverrides) {
          await applyInitialOverride({
            worker,
            db,
            eventId,
            item,
          })
        }
        const baseSerial = monthOf(clickedDate)
        store.setRanges([
          monthRangeOfSerial(baseSerial - 1),
          monthRangeOfSerial(baseSerial),
          monthRangeOfSerial(baseSerial + 1),
        ])
        await waitReady(store)
      }

      const silentRefetch = async (
        alwaysTryFail = false,
      ): Promise<void> => {
        const ranges = [
          monthRangeOfSerial(monthOf(clickedDate) - 1),
          monthRangeOfSerial(monthOf(clickedDate)),
          monthRangeOfSerial(monthOf(clickedDate) + 1),
        ]
        if (alwaysTryFail || rand() < 0.6) {
          failRangeFrom = pick(rand, ranges).from
        } else {
          failRangeFrom = null
        }
        stats.silentRefetches += 1
        await store.refresh()
        if (failRangeFrom !== null) {
          missingMonthInRefresh = true
        }
        failRangeFrom = null
      }

      // 有些组在打开弹窗前，另一台手机先改动，再有一个月没取到，
      // 让本地拼起来的数据新旧不一。
      let preOpenForeign: {
        target: string
        kind: 'event' | 'override'
        occurrenceDate: string
        fields: ForeignEventFields | ForeignOverrideFields
      } | null = null
      if (!isAdd && rand() < 0.1) {
        const active = await activeSnapshot(worker, db, [eventId])
        const current = active.find((item) => item.event.id === eventId)
        if (current) {
          const sequence = randInt(rand, 1, 9999)
          const value = `开弹窗前另一台手机${groupIndex}-${sequence}`
          try {
            await callWorker(() =>
              worker.updateEvent(db, USER, eventId, {
                scope: 'all',
                occurrenceDate: current.event.date,
                baseSaveId: current.event.saveId,
                saveId: uuidv7(),
                input: inputFromEvent(current.event, { note: value }),
              }),
            )
            preOpenForeign = {
              target: eventId,
              kind: 'event',
              occurrenceDate: current.event.date,
              fields: { note: value },
            }
            await silentRefetch(true)
          } catch {
            preOpenForeign = null
          }
        }
      }

      let opened = { baseSaveId: '', stale: false }
      let baseSaveId = ''
      let form: EventFormState
      if (isAdd) {
        form = initial
      } else {
        const localEvent = store.getEvent(eventId)
        const localOverride = store.getOverride(eventId, clickedDate)
        const displayDate =
          localOverride?.action === 'modify' &&
          typeof (localOverride.patch as Record<string, unknown>).date ===
            'string'
            ? ((localOverride.patch as Record<string, unknown>).date as string)
            : clickedDate
        opened = store.getOpenedSaveId(eventId, clickedDate, displayDate)
        if (localEvent) {
          initial = eventFormFromDto({
            event: localEvent,
            override: localOverride,
            occurrenceDate: clickedDate,
            displayDate,
            categories,
            today: TODAY,
            now: NOW,
          })
        } else {
          const blank = blankEventForm({
            date: clickedDate,
            today: TODAY,
            now: NOW,
            categoryId: config.categoryId,
          })
          initial = {
            ...blank,
            title: config.title,
            note: config.note,
            eventStart: config.startTime,
            eventEnd: config.endTime,
            repeat: structuredClone(config.repeat) as EventInput['repeat'],
          }
        }
        form = initial
        baseSaveId = opened.baseSaveId
        if (opened.stale) {
          await silentRefetch(rand() < 0.5)
        }
        // 只有弹窗打开时的编号确实和服务器不一样（会被服务器拒绝）时，
        // 才把开弹窗前的 B 改动记为必须保留；否则 A 看到了新内容再改同字段是正常的。
        if (preOpenForeign) {
          const serverCurrent = await safeGetEvent(worker, db, eventId)
          if (
            serverCurrent &&
            !serverCurrent.deleted &&
            baseSaveId !== serverCurrent.event.saveId
          ) {
            recordForeign(tracker, preOpenForeign)
          }
        }
      }

      let repeatTouched = false
      let repeatEditSeq = 0
      let attempts: ReplayAttempt[] = []
      let selectedScope: DeleteScope =
        !isAdd && initial.repeat.type !== 'none'
          ? pick(rand, ['one', 'after', 'all'] as const)
          : 'all'
      let previousScope: DeleteScope = selectedScope
      let hadScopeChange = false
      let hadForeign = Boolean(preOpenForeign)
      let hadLostResponse = false
      let hadLate = false
      let hadServerErrorSaved = false
      const plannedSaves = randInt(rand, 1, 4)

      type ClickOutcome =
        | 'normal'
        | 'notSent'
        | 'lostAfterCommit'
        | 'serverErrorAfterCommit'
        | 'late'
      let clickOutcome: ClickOutcome = 'normal'
      const pendingLate: Array<{
        click: number
        run: () => Promise<unknown>
      }> = []
      let lastSuccessfulSaveIds: string[] = []
      let lastSavedFormInput: EventInput | null = null
      const clickIndexRef = { value: 0 }

      const runFaulted = async <T,>(
        action: () => Promise<T>,
      ): Promise<T> => {
        const outcome = clickOutcome
        if (outcome === 'notSent') throw new NetworkError()
        if (outcome === 'late') {
          pendingLate.push({
            click: clickIndexRef.value,
            run: async () => {
              try {
                await action()
              } catch {
                // 晚到的请求结果已经没人等
              }
            },
          })
          throw new NetworkError()
        }
        const result = await callWorker(action)
        if (outcome === 'lostAfterCommit') throw new NetworkError()
        if (outcome === 'serverErrorAfterCommit') {
          throw new ApiError(500, 'INTERNAL', '坏了')
        }
        return result
      }

      const api: EventSaveApi = {
        createEvent: async (input, id, saveId) => {
          const result = await runFaulted(async () => {
            const value = await worker.createEvent(db, USER, {
              id,
              saveId,
              ...input,
            })
            lastSuccessfulSaveIds = [value.event.saveId]
            return value
          })
          return result
        },
        updateEvent: async (eventIdToSave, body) => {
          const result = await runFaulted(async () => {
            const value = await worker.updateEvent(
              db,
              USER,
              eventIdToSave,
              body,
            )
            lastSuccessfulSaveIds = [
              value.event.saveId,
              ...(value.newEvent ? [value.newEvent.saveId] : []),
            ]
            return value
          })
          return result
        },
        getEvent: async (id) =>
          callWorker(() => worker.getEvent(db, USER, id)),
      }
      const host: EventSaveHost = {
        refresh: () => store.refresh(),
        getEvent: (id) => store.getEvent(id),
        getOverrides: (id) => store.getEventOverrides(id),
        putEvent: (event) => store.putEvent(event),
        applyMutation: (params) => store.applySavedMutation(params),
        applyFetchedEvent: (event, overrides, previousSaveId) =>
          store.applyServerEvent(event, overrides, previousSaveId),
        followSaveId: (id, base) => store.followSaveId(id, base),
      }

      for (
        let saveIndex = 0;
        saveIndex < plannedSaves;
        saveIndex += 1
      ) {
        clickIndexRef.value = saveIndex
        if (saveIndex > 0 || rand() < 0.85) {
          const edited = applyRandomFormEdit({
            rand,
            form,
            initial,
            repeatTouched,
            repeatEditSeq,
          })
          form = edited.form
          repeatTouched = edited.repeatTouched
          repeatEditSeq = edited.repeatEditSeq
        }
        if (!isAdd && initial.repeat.type !== 'none' && repeatTouched &&
          selectedScope === 'one') {
          selectedScope = pick(rand, ['after', 'all'] as const)
        }
        if (
          !isAdd &&
          rand() < 0.25 &&
          initial.repeat.type !== 'none'
        ) {
          selectedScope = repeatTouched
            ? pick(rand, ['after', 'all'] as const)
            : pick(rand, ['one', 'after', 'all'] as const)
        }
        if (selectedScope !== previousScope) {
          hadScopeChange = true
          previousScope = selectedScope
        }
        if (isAdd) selectedScope = 'all'

        // 弹窗开着：随机另一台手机插进来，再随机悄悄重取（可能一个月没取到）。
        if (rand() < (saveIndex === 0 ? 0.32 : 0.45)) {
          const did = await performBAction({
            rand,
            worker,
            db,
            groupIndex,
            sequence: saveIndex,
            allowedIds,
            clickedDate,
            tracker,
          })
          if (did) {
            stats.bActions += 1
            hadForeign = true
          }
        }
        if (saveIndex > 0 && rand() < 0.35) {
          await silentRefetch(false)
        }

        clickOutcome = pick(rand, [
          'normal',
          'normal',
          'normal',
          'notSent',
          'notSent',
          'lostAfterCommit',
          'lostAfterCommit',
          'lostAfterCommit',
          'serverErrorAfterCommit',
          'serverErrorAfterCommit',
          'late',
          'late',
        ] as const)
        if (clickOutcome === 'lostAfterCommit') {
          hadLostResponse = true
        } else if (clickOutcome === 'late') {
          hadLate = true
        } else if (clickOutcome === 'serverErrorAfterCommit') {
          hadServerErrorSaved = true
        }
        lastSuccessfulSaveIds = []
        lastSavedFormInput = null

        const formInput = toEventInput(
          form,
          formRepeatForSave(initial, form),
        )
        const beforeFinalSnapshot =
          saveIndex === plannedSaves - 1
            ? await activeSnapshot(worker, db, [...allowedIds])
            : null
        const attemptsBeforeFinal =
          saveIndex === plannedSaves - 1
            ? structuredClone(attempts)
            : null

        const result = await runEventSave({
          host,
          api,
          mode: isAdd ? 'add' : 'edit',
          form,
          initial,
          eventId: isAdd ? undefined : eventId,
          occurrenceDate: isAdd ? undefined : clickedDate,
          scope: selectedScope,
          baseSaveId: isAdd ? undefined : baseSaveId,
          createId: isAdd ? createId : undefined,
          splitId,
          attempts,
          repeatEditSeq,
        })
        if (result.kind === 'network' || result.kind === 'failed') {
          if (result.attempts) attempts = [...result.attempts]
        }
        if (result.kind === 'saved') {
          stats.savedGroups += 1
          lastSavedFormInput = structuredClone(formInput)
          const snapshot = await tableSnapshot(
            worker,
            db,
            [...allowedIds],
          )
          checkServerShowsSavedForm({
            events: snapshot.events,
            overrides: snapshot.overrides,
            formInput,
            groupIndex,
          })
          checkSavedScope({
            snapshot,
            formInput,
            initial,
            clickedDate,
            selectedScope,
            isAdd,
            groupIndex,
            lastSuccessfulSaveIds,
          })
        }
        if (result.kind === 'conflict' && result.locked) {
          stats.lockedGroups += 1
        }
        if (
          saveIndex === plannedSaves - 1 &&
          result.kind !== 'saved' &&
          result.kind !== 'conflict' &&
          result.kind !== 'deleted'
        ) {
          // 下面在循环外按「没别人、没换范围、最后一次正常」统一判断。
        }
        if (
          saveIndex === plannedSaves - 1 &&
          result.kind === 'conflict' &&
          !hadForeign &&
          !hadScopeChange &&
          clickOutcome === 'normal'
        ) {
          // 只有「接着存时那一次找不到地方」可以锁住，单独数出来。
          const finalItems = beforeFinalSnapshot ?? []
          const exception = couldBeOccurrenceNotFound({
            attempts: attemptsBeforeFinal ?? [],
            snapshot: {
              events: finalItems.map((item) => item.event),
              overrides: finalItems.flatMap((item) => item.overrides),
            },
            formInput,
            selectedScope,
            repeatEditSeq,
          })
          if (exception) {
            stats.occurrenceNotFoundGroups += 1
          } else {
            throw new Error(
              `第 ${groupIndex} 组：没有别的手机、没换范围、最后一次正常，却锁住了`,
            )
          }
        }
        if (
          saveIndex === plannedSaves - 1 &&
          !hadForeign &&
          !hadScopeChange &&
          clickOutcome === 'normal' &&
          result.kind !== 'saved' &&
          result.kind !== 'conflict'
        ) {
          throw new Error(
            `第 ${groupIndex} 组：没有别的手机、最后一次正常，却停在 ${result.kind}`,
          )
        }

        // 晚到的请求：等 A 下一次存完才到服务器。
        for (let index = pendingLate.length - 1; index >= 0; index -= 1) {
          const item = pendingLate[index]
          if (item && item.click < saveIndex) {
            pendingLate.splice(index, 1)
            await item.run()
          }
        }

        if (result.kind === 'saved' || result.kind === 'conflict' ||
          result.kind === 'deleted') {
          break
        }
      }
      for (const item of pendingLate) await item.run()
      pendingLate.length = 0
      if (lastSavedFormInput !== null) {
        // 晚到的旧请求到了服务器以后，刚才存好的新内容不能被它改掉。
        const snapshot = await tableSnapshot(worker, db, [...allowedIds])
        checkServerShowsSavedForm({
          events: snapshot.events,
          overrides: snapshot.overrides,
          formInput: lastSavedFormInput,
          groupIndex,
        })
      }

      const allIds = native
        .prepare(`SELECT id FROM events WHERE user_id = ?`)
        .all(USER)
        .map((row) => String(row.id))
      for (const id of allIds) {
        if (!allowedIds.has(id)) {
          throw new Error(`第 ${groupIndex} 组：凭空多出一条日程 ${id}`)
        }
      }
      await checkForeign({ worker, db, tracker, groupIndex })
      if (hadForeign) stats.foreignGroups += 1
      if (missingMonthInRefresh) stats.missingMonthGroups += 1
      if (hadLostResponse) stats.lostResponseGroups += 1
      if (hadLate) stats.lateGroups += 1
      if (hadScopeChange) stats.scopeChangeGroups += 1
      if (hadServerErrorSaved) stats.serverErrorSavedGroups += 1
    }

    expect(groups).toBeGreaterThanOrEqual(3000)
    expect(stats.savedGroups).toBeGreaterThan(0)
    expect(stats.lockedGroups).toBeGreaterThan(0)
    expect(stats.lostResponseGroups).toBeGreaterThan(0)
    expect(stats.lateGroups).toBeGreaterThan(0)
    expect(stats.foreignGroups).toBeGreaterThan(0)
    expect(stats.scopeChangeGroups).toBeGreaterThan(0)
    expect(stats.missingMonthGroups).toBeGreaterThan(0)
    expect(stats.addGroups).toBeGreaterThan(0)
    console.log(
      JSON.stringify({
        groups,
        ...stats,
        occurrenceNotFoundGroups: stats.occurrenceNotFoundGroups,
      }),
    )
  }, 90000)
})

type BForeign = {
  target: string
  kind: 'event' | 'override'
  occurrenceDate: string
  fields: ForeignEventFields | ForeignOverrideFields
}

function recordForeign(
  tracker: ForeignTracker,
  item: BForeign,
): void {
  tracker.record += 1
  if (item.kind === 'event') {
    const existing = tracker.eventFields.get(item.target) ?? {}
    tracker.eventFields.set(item.target, {
      ...existing,
      ...(item.fields as ForeignEventFields),
    })
  } else {
    const key = overrideKey(item.target, item.occurrenceDate)
    const existing = tracker.overrides.get(key)
    tracker.overrides.set(key, {
      eventId: item.target,
      occurrenceDate: item.occurrenceDate,
      fields: {
        ...(existing?.fields ?? {}),
        ...(item.fields as ForeignOverrideFields),
      },
    })
  }
}

async function activeSnapshot(
  worker: WorkerEvents,
  db: unknown,
  ids: readonly string[],
): Promise<Array<{ event: EventDto; overrides: EventOverrideDto[] }>> {
  const list: Array<{ event: EventDto; overrides: EventOverrideDto[] }> = []
  for (const id of ids) {
    const result = await safeGetEvent(worker, db, id)
    if (result && !result.deleted) {
      list.push({ event: result.event, overrides: result.overrides })
    }
  }
  return list
}

async function safeGetEvent(
  worker: WorkerEvents,
  db: unknown,
  id: string,
): Promise<{
  event: EventDto
  overrides: EventOverrideDto[]
  deleted: boolean
} | null> {
  try {
    return await worker.getEvent(db, USER, id)
  } catch {
    return null
  }
}

async function waitReady(store: CalendarStoreType): Promise<void> {
  for (let step = 0; step < 2000; step += 1) {
    if (store.getSnapshot().status !== 'loading') return
    await Promise.resolve()
  }
  throw new Error('日历仓库一直没加载完')
}

interface InitialOverrideSpec {
  type: 'title' | 'move' | 'cancel' | 'complete'
  occurrenceDate: string
  value?: string
}

function buildInitialOverrides(
  rand: () => number,
  input: EventInput,
  clickedDate: string,
): InitialOverrideSpec[] {
  const occurrences = occurrenceList(
    input.date,
    input.repeat,
    7,
  )
  if (occurrences.length === 0) return []
  const count = randInt(rand, 0, 2)
  const pool = [...occurrences].sort(() => rand() - 0.5)
  const used = new Set<string>()
  const result: InitialOverrideSpec[] = []
  for (const occurrenceDate of pool) {
    if (result.length >= count) break
    if (used.has(occurrenceDate)) continue
    let type = pick(rand, ['title', 'move', 'cancel', 'complete'] as const)
    if (type === 'cancel' && occurrenceDate === clickedDate) {
      type = 'title'
    }
    used.add(occurrenceDate)
    if (type === 'title') {
      result.push({
        type,
        occurrenceDate,
        value: `初始单次标题${randInt(rand, 1, 3)}`,
      })
    } else if (type === 'move') {
      result.push({
        type,
        occurrenceDate,
        value: addDays(occurrenceDate, randInt(rand, 1, 2)),
      })
    } else {
      result.push({ type, occurrenceDate })
    }
  }
  return result
}

async function applyInitialOverride(params: {
  worker: WorkerEvents
  db: unknown
  eventId: string
  item: InitialOverrideSpec
}): Promise<void> {
  const { worker, db, eventId, item } = params
  const current = await safeGetEvent(worker, db, eventId)
  if (!current || current.deleted) return
  try {
    if (item.type === 'complete') {
      await callWorker(() =>
        worker.setEventCompletion(db, USER, eventId, {
          occurrenceDate: item.occurrenceDate,
          completed: true,
        }),
      )
      return
    }
    if (item.type === 'cancel') {
      await callWorker(() =>
        worker.deleteEvent(db, USER, eventId, {
          scope: 'one',
          occurrenceDate: item.occurrenceDate,
        }),
      )
      return
    }
    const input = occurrenceInput(
      current.event,
      current.overrides,
      item.occurrenceDate,
      item.type === 'title'
        ? { title: item.value ?? '单次改' }
        : { date: item.value ?? item.occurrenceDate },
    )
    await callWorker(() =>
      worker.updateEvent(db, USER, eventId, {
        scope: 'one',
        occurrenceDate: item.occurrenceDate,
        baseSaveId: current.event.saveId,
        saveId: uuidv7(),
        input,
      }),
    )
  } catch {
    // 随机的初始单次改动做不上就跳过
  }
}

async function performBAction(params: {
  rand: () => number
  worker: WorkerEvents
  db: unknown
  groupIndex: number
  sequence: number
  allowedIds: ReadonlySet<string>
  clickedDate: string
  tracker: ForeignTracker
}): Promise<boolean> {
  const { rand, worker, db, groupIndex, sequence, allowedIds, clickedDate, tracker } = params
  const active = await activeSnapshot(worker, db, [...allowedIds])
  if (active.length === 0) return false
  const action = pick(rand, [
    'wholeNote',
    'wholeTitle',
    'wholeTime',
    'clickedOccurrence',
    'otherOccurrence',
    'moveOccurrence',
    'delete',
    'complete',
  ] as const)
  const sequenceId = `${groupIndex}-${sequence}-${randInt(rand, 1, 99999)}`
  const main = active.find((item) => item.overrides !== undefined) ?? active[0]
  if (!main) return false
  try {
    if (action === 'delete') {
      const target = pick(rand, active)
      await callWorker(() =>
        worker.deleteEvent(db, USER, target.event.id, { scope: 'all' }),
      )
      clearForeignForEvent(tracker, target.event.id)
      tracker.deleted.add(target.event.id)
      return true
    }
    if (action === 'wholeNote' || action === 'wholeTitle' || action === 'wholeTime') {
      const target = pick(rand, active)
      const event = target.event
      let changes: Partial<EventInput>
      let fields: ForeignEventFields
      if (action === 'wholeTitle') {
        const value = `另一台改标题${sequenceId}`
        changes = { title: value }
        fields = { title: value }
      } else if (action === 'wholeNote') {
        const value = `另一台改备注${sequenceId}`
        changes = { note: value }
        fields = { note: value }
      } else if (event.kind === 'event' && !event.allDay) {
        const currentHour = event.startTime
          ? Number(event.startTime.slice(0, 2))
          : -1
        const choices: number[] = []
        for (let hour = 7; hour <= 20; hour += 1) {
          if (hour !== currentHour) choices.push(hour)
        }
        const hour = pick(rand, choices)
        const startTime = `${String(hour).padStart(2, '0')}:00`
        const endTime = `${String((hour + 1) % 24).padStart(2, '0')}:00`
        changes = { startTime, endTime }
        fields = { startTime, endTime }
      } else {
        const value = `另一台改备注${sequenceId}`
        changes = { note: value }
        fields = { note: value }
      }
      await callWorker(() =>
        worker.updateEvent(db, USER, event.id, {
          scope: 'all',
          occurrenceDate: event.date,
          baseSaveId: event.saveId,
          saveId: uuidv7(),
          input: inputFromEvent(event, changes),
        }),
      )
      if (action === 'wholeTitle') {
        clearOverrideFieldForEvent(tracker, event.id, 'title')
      } else if (action === 'wholeNote') {
        clearOverrideFieldForEvent(tracker, event.id, 'note')
      }
      recordForeign(tracker, {
        target: event.id,
        kind: 'event',
        occurrenceDate: event.date,
        fields,
      })
      return true
    }
    if (action === 'clickedOccurrence' || action === 'otherOccurrence') {
      let chosen:
        | { event: EventDto; overrides: EventOverrideDto[]; date: string }
        | null = null
      const shuffled = [...active].sort(() => rand() - 0.5)
      for (const candidate of shuffled) {
        const event = candidate.event
        if (event.rule.type === 'none') {
          const date = event.date
          if (action === 'otherOccurrence') continue
          chosen = { event, overrides: candidate.overrides, date }
          break
        }
        const list = occurrencesOf(event, 8).filter(
          (date) =>
            !candidate.overrides.some(
              (item) => item.occurrenceDate === date && item.action === 'cancel',
            ),
        )
        if (action === 'clickedOccurrence') {
          if (list.includes(clickedDate)) {
            chosen = { event, overrides: candidate.overrides, date: clickedDate }
            break
          }
        } else {
          const others = list.filter((date) => date !== clickedDate)
          if (others.length > 0) {
            chosen = {
              event,
              overrides: candidate.overrides,
              date: pick(rand, others),
            }
            break
          }
        }
      }
      if (!chosen) return false
      const value = `另一台单次标题${sequenceId}`
      const baseInput = occurrenceInput(
        chosen.event,
        chosen.overrides,
        chosen.date,
        { title: value },
      )
      if (chosen.event.rule.type === 'none') {
        await callWorker(() =>
          worker.updateEvent(db, USER, chosen.event.id, {
            scope: 'all',
            occurrenceDate: chosen.event.date,
            baseSaveId: chosen.event.saveId,
            saveId: uuidv7(),
            input: inputFromEvent(chosen.event, { title: value }),
          }),
        )
        recordForeign(tracker, {
          target: chosen.event.id,
          kind: 'event',
          occurrenceDate: chosen.event.date,
          fields: { title: value },
        })
      } else {
        await callWorker(() =>
          worker.updateEvent(db, USER, chosen.event.id, {
            scope: 'one',
            occurrenceDate: chosen.date,
            baseSaveId: chosen.event.saveId,
            saveId: uuidv7(),
            input: baseInput,
          }),
        )
        recordForeign(tracker, {
          target: chosen.event.id,
          kind: 'override',
          occurrenceDate: chosen.date,
          fields: { title: value },
        })
      }
      return true
    }
    if (action === 'moveOccurrence') {
      const target = pick(rand, active)
      const event = target.event
      const noteValue = `另一台挪动备注${sequenceId}`
      if (event.rule.type === 'none') {
        const newDate = moveToOtherMonth(event.date, rand)
        await callWorker(() =>
          worker.updateEvent(db, USER, event.id, {
            scope: 'all',
            occurrenceDate: event.date,
            baseSaveId: event.saveId,
            saveId: uuidv7(),
            input: inputFromEvent(event, { date: newDate, note: noteValue }),
          }),
        )
        recordForeign(tracker, {
          target: event.id,
          kind: 'event',
          occurrenceDate: event.date,
          fields: { date: newDate, note: noteValue },
        })
        return true
      }
      const list = occurrencesOf(event, 8).filter(
        (date) =>
          !target.overrides.some(
            (item) => item.occurrenceDate === date && item.action === 'cancel',
          ),
      )
      if (list.length === 0) return false
      const date = pick(rand, list)
      const newDate = moveToOtherMonth(
        occurrenceInput(event, target.overrides, date).date,
        rand,
      )
      const input = occurrenceInput(event, target.overrides, date, {
        date: newDate,
        note: noteValue,
      })
      await callWorker(() =>
        worker.updateEvent(db, USER, event.id, {
          scope: 'one',
          occurrenceDate: date,
          baseSaveId: event.saveId,
          saveId: uuidv7(),
          input,
        }),
      )
      recordForeign(tracker, {
        target: event.id,
        kind: 'override',
        occurrenceDate: date,
        fields: { date: newDate, note: noteValue },
      })
      return true
    }
    // complete
    const target = pick(rand, active)
    const event = target.event
    let occurrenceDate: string
    if (event.rule.type === 'none') {
      occurrenceDate = event.date
    } else {
      const list = occurrencesOf(event, 8).filter(
        (date) =>
          !target.overrides.some(
            (item) => item.occurrenceDate === date && item.action === 'cancel',
          ),
      )
      if (list.length === 0) return false
      occurrenceDate = list.includes(clickedDate) && rand() < 0.5
        ? clickedDate
        : pick(rand, list)
    }
    await callWorker(() =>
      worker.setEventCompletion(db, USER, event.id, {
        occurrenceDate,
        completed: true,
      }),
    )
    const after = await safeGetEvent(worker, db, event.id)
    if (after && !after.deleted) {
      if (event.rule.type === 'none') {
        if (after.event.completedAt !== null) {
          tracker.completedEvent.set(event.id, {
            marker: after.event.completedAt,
            ruleBefore: JSON.stringify(event.rule),
          })
        }
      } else {
        const override = after.overrides.find(
          (entry) => entry.occurrenceDate === occurrenceDate,
        )
        if (override?.completedAt) {
          tracker.completedOverrides.set(
            overrideKey(event.id, occurrenceDate),
            {
              eventId: event.id,
              occurrenceDate,
              marker: override.completedAt,
              ruleBefore: JSON.stringify(event.rule),
            },
          )
        }
      }
    }
    return true
  } catch {
    return false
  }
}

function checkSavedScope(params: {
  snapshot: {
    events: Map<string, EventDto>
    overrides: EventOverrideDto[]
  }
  formInput: EventInput
  initial: EventFormState
  clickedDate: string
  selectedScope: DeleteScope
  isAdd: boolean
  groupIndex: number
  lastSuccessfulSaveIds: readonly string[]
}): void {
  const {
    snapshot,
    formInput,
    initial,
    clickedDate,
    selectedScope,
    isAdd,
    groupIndex,
    lastSuccessfulSaveIds,
  } = params
  void isAdd
  void lastSuccessfulSaveIds
  if (selectedScope !== 'one' || initial.repeat.type === 'none') return
  const dates = new Set<string>([formInput.date, clickedDate])
  for (const override of snapshot.overrides) {
    dates.add(override.occurrenceDate)
    const patchDate = (override.patch as Record<string, unknown>).date
    if (typeof patchDate === 'string') dates.add(patchDate)
  }
  const ranges = new Map<string, CalendarDateRange>()
  for (const date of dates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    const range = monthRangeOfDate(date)
    ranges.set(`${range.from}..${range.to}`, range)
  }
  const items = [...ranges.values()].flatMap((range) =>
    expandCalendar(
      [...snapshot.events.values()],
      [...snapshot.overrides],
      range.from,
      range.to,
    ),
  )
  const clickedItem = items.find(
    (item) => item.originalDate === clickedDate,
  )
  if (!clickedItem) {
    throw new Error(`第 ${groupIndex} 组：只这一次存好了，点开那一次却不见了`)
  }
  if (!sameNonDate(clickedItem, formInput)) {
    throw new Error(
      `第 ${groupIndex} 组：只这一次存好了，点开那一次却不是表单里的样子`,
    )
  }
  if (clickedItem.date !== formInput.date) {
    throw new Error(
      `第 ${groupIndex} 组：只这一次存好了，点开那一次的日期不对`,
    )
  }
}

function couldBeOccurrenceNotFound(params: {
  attempts: readonly ReplayAttempt[]
  snapshot: { events: EventDto[]; overrides: EventOverrideDto[] }
  formInput: EventInput
  selectedScope: DeleteScope
  repeatEditSeq: number
}): boolean {
  const { attempts, snapshot, formInput, selectedScope } = params
  if (attempts.length === 0) return false
  for (const attempt of attempts) {
    const matchEvent = snapshot.events.find(
      (event) => event.saveId === attempt.saveId,
    )
    if (!matchEvent) continue
    if (sameAttemptForm(attempt, formInput)) continue
    if (matchEvent.rule.type === 'none') continue
    const key = attempt.occurrenceDate
    const overrides = snapshot.overrides.filter(
      (item) => item.eventId === matchEvent.id,
    )
    const originalStillThere =
      ruleOccursOn(matchEvent, key) &&
      !overrides.some(
        (item) => item.occurrenceDate === key && item.action === 'cancel',
      )
    const overrideAtKey = overrides.find((item) => item.occurrenceDate === key)
    const displayed =
      overrideAtKey?.action === 'modify' &&
      typeof (overrideAtKey.patch as Record<string, unknown>).date === 'string'
        ? ((overrideAtKey.patch as Record<string, unknown>).date as string)
        : key
    const originalWorks = originalStillThere && displayed === attempt.input.date
    const sentStillWorks =
      ruleOccursOn(matchEvent, attempt.input.date) &&
      !overrides.some(
        (item) =>
          item.occurrenceDate === attempt.input.date &&
          item.action === 'cancel',
      )
    const located = originalWorks
      ? key
      : sentStillWorks
        ? attempt.input.date
        : null
    if (located === null) return true
    if (attempt.kind === 'update' && selectedScope !== attempt.selectedScope) {
      return false
    }
  }
  return false
}

function sameAttemptForm(
  attempt: ReplayAttempt,
  input: EventInput,
): boolean {
  const a = {
    ...attempt.input,
    repeat: attempt.formRepeat,
  }
  return (
    a.kind === input.kind &&
    a.title === input.title &&
    a.note === input.note &&
    a.date === input.date &&
    a.allDay === input.allDay &&
    a.startTime === input.startTime &&
    a.endTime === input.endTime &&
    (a.categoryId ?? null) === (input.categoryId ?? null) &&
    a.remindMinutes === input.remindMinutes &&
    repeatSame(a.repeat as RecurrenceOption, input.repeat as RecurrenceOption)
  )
}
