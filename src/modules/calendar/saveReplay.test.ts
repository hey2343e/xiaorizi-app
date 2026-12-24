import { describe, expect, it } from 'vitest'
import {
  addDays,
  weekdayIndexMonday,
} from '../../../shared/logic/dateTime.ts'
import {
  WEEKDAYS,
  buildRule,
  firstOccurrence,
  occurrenceAt,
  occurrenceNumber,
  parseRuleWithMonthday,
  type RecurrenceOption,
  type RecurrenceRule,
  type Weekday,
} from '../../../shared/logic/recurrence.ts'
import { planEventSeriesChange } from '../../../shared/logic/eventSeries.ts'
import { expandCalendar } from '../../../shared/logic/calendarItems.ts'
import type { EventInput } from '../../../shared/schemas/index.ts'
import { ApiError, NetworkError } from '../../lib/api.ts'
import type {
  CategoryDto,
  EventDto,
  EventListResult,
  EventMutationResult,
  EventOverrideDto,
  UpdateEventRequest,
} from './calendarApi.ts'
import { mergeRangeResponse } from './calendarData.ts'
import {
  dateMonthSerial,
  firstDateOfMonth,
  lastDateOfMonth,
  type CalendarDateRange,
} from './calendarMath.ts'
import type { VerifiedData } from './calendarStoreTypes.ts'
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
import { eventContentKey } from './eventSave.ts'
import {
  runEventSave,
  type EventSaveHost,
  type SaveAttemptInfo,
} from './eventSaveFlow.ts'
import {
  analyzeReplay,
  resolveContinueTarget,
  type ReplayAttempt,
} from './saveReplay.ts'

const CATEGORIES: CategoryDto[] = [
  { id: 'study', name: '学习', color: 'blue', isDefault: false, eventCount: 0 },
  { id: 'other', name: '其他', color: 'amber', isDefault: true, eventCount: 0 },
]
const DEFAULT_CATEGORY = 'other'
const TZ = 'Asia/Shanghai'

function activeCategoryId(value: string | null | undefined): string {
  return value === 'study' ? 'study' : DEFAULT_CATEGORY
}

function normalizeCategoryValue(value: string | null | undefined): string {
  return activeCategoryId(value)
}

function normalizedOptionForBuild(
  date: string,
  option: RecurrenceOption,
): RecurrenceOption {
  const parts = parseDatePartsForRule(date)
  if (!parts) return option
  if (option.type === 'monthly' || option.type === 'yearly') {
    if (option.monthday === parts.day) {
      return option.type === 'monthly'
        ? { type: 'monthly' }
        : { type: 'yearly' }
    }
    return option
  }
  if (
    option.type === 'custom' &&
    (option.unit === 'month' || option.unit === 'year') &&
    option.monthday === parts.day
  ) {
    return {
      type: 'custom',
      n: option.n,
      unit: option.unit,
      ...(option.weekdays !== undefined
        ? { weekdays: [...option.weekdays] }
        : {}),
      end: option.end,
    }
  }
  return option
}

function parseDatePartsForRule(
  date: string,
): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return null
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  }
}

function ruleForInput(input: EventInput): RecurrenceRule {
  try {
    const rule = buildRule(
      input.date,
      normalizedOptionForBuild(
        input.date,
        input.repeat as RecurrenceOption,
      ),
    )
    if (rule.type === 'rrule' && firstOccurrence(input.date, rule) === null) {
      throw new ApiError(400, 'INVALID_INPUT', '一次都轮不到')
    }
    return rule
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(400, 'INVALID_INPUT', '重复规则不对')
  }
}

function repeatFromRule(
  date: string,
  rule: RecurrenceRule,
): EventInput['repeat'] {
  if (rule.type !== 'rrule') return { type: 'none' }
  return parseRuleWithMonthday(date, rule.rrule) as EventInput['repeat']
}

function toSeriesEvent(event: EventDto) {
  return {
    kind: event.kind,
    title: event.title,
    note: event.note,
    categoryId: event.categoryId,
    date: event.date,
    allDay: event.allDay,
    startTime: event.startTime,
    endTime: event.endTime,
    remindMinutes: event.remindMinutes,
    rule: event.rule,
    completedAt: event.completedAt,
  }
}

interface StoredEvent {
  event: EventDto
  deleted: boolean
}

/** 内存假服务器：createEvent、updateEvent、listEvents 按 worker/services/events.ts 的规则做。 */
class FakeServer {
  private records = new Map<string, StoredEvent>()
  private overrides = new Map<string, EventOverrideDto>()
  private clock = Date.parse('2026-06-01T00:00:00.000Z')
  private overrideSeq = 0
  mutations: number = 0

  private nextUpdatedAt(previous: string): string {
    const prevMs = Date.parse(previous)
    const base = Number.isFinite(prevMs)
      ? Math.max(this.clock, prevMs + 1)
      : this.clock
    const ms = Math.max(base, this.clock + 1)
    this.clock = ms
    return new Date(ms).toISOString()
  }

  private cloneEvent(event: EventDto): EventDto {
    return structuredClone({
      ...event,
      categoryId: normalizeCategoryValue(event.categoryId),
    })
  }

  private eventOverrides(eventId: string): EventOverrideDto[] {
    const list: EventOverrideDto[] = []
    for (const override of this.overrides.values()) {
      if (override.eventId === eventId) list.push(structuredClone(override))
    }
    return list
  }

  private replaceOverrides(
    eventId: string,
    overrides: readonly {
      occurrenceDate: string
      action: 'cancel' | 'modify'
      patch: Record<string, unknown>
      completedAt?: string | null
    }[],
  ): void {
    for (const [id, override] of [...this.overrides]) {
      if (override.eventId === eventId) this.overrides.delete(id)
    }
    for (const override of overrides) {
      this.overrideSeq += 1
      const id = `ov-${eventId}-${this.overrideSeq}`
      this.overrides.set(id, {
        id,
        eventId,
        occurrenceDate: override.occurrenceDate,
        action: override.action,
        patch: structuredClone(override.patch) as EventOverrideDto['patch'],
        completedAt: override.completedAt ?? null,
      })
    }
  }

  private hasCancelOverride(eventId: string, occurrenceDate: string): boolean {
    return this.eventOverrides(eventId).some(
      (item) =>
        item.occurrenceDate === occurrenceDate && item.action === 'cancel',
    )
  }

  private makeEvent(params: {
    id: string
    input: EventInput
    rule: RecurrenceRule
    createdAt: string
    updatedAt: string
    completedAt: string | null
  }): EventDto {
    return {
      id: params.id,
      kind: params.input.kind,
      title: params.input.title,
      note: params.input.note,
      categoryId: activeCategoryId(params.input.categoryId),
      date: params.input.date,
      allDay: params.input.allDay,
      startTime: params.input.startTime,
      endTime: params.input.endTime,
      tz: TZ,
      remindMinutes: params.input.remindMinutes,
      completedAt: params.completedAt,
      repeat: repeatFromRule(params.input.date, params.rule),
      rule: params.rule,
      createdAt: params.createdAt,
      updatedAt: params.updatedAt,
    }
  }

  seed(event: EventDto, overrides: EventOverrideDto[] = []): void {
    const copy = structuredClone(event)
    copy.categoryId = normalizeCategoryValue(copy.categoryId)
    this.records.set(copy.id, { event: copy, deleted: false })
    for (const override of overrides) {
      this.overrides.set(override.id, structuredClone(override))
    }
  }

  getEvent(id: string): EventDto | undefined {
    const record = this.records.get(id)
    if (!record || record.deleted) return undefined
    return this.cloneEvent(record.event)
  }

  allVerified(): VerifiedData {
    const events = new Map<string, EventDto>()
    const overrides = new Map<string, EventOverrideDto>()
    for (const [id, record] of this.records) {
      if (record.deleted) continue
      events.set(id, this.cloneEvent(record.event))
    }
    for (const [id, override] of this.overrides) {
      const eventId = override.eventId
      const record = this.records.get(eventId)
      if (!record || record.deleted) continue
      overrides.set(id, structuredClone(override))
    }
    return { ok: true, events, overrides }
  }

  activeIds(): string[] {
    return [...this.records.entries()]
      .filter(([, record]) => !record.deleted)
      .map(([id]) => id)
  }

  async createEvent(
    input: EventInput,
    id: string,
  ): Promise<EventMutationResult> {
    const rule = ruleForInput(input)
    const existing = this.records.get(id)
    if (existing) {
      const newTs = this.nextUpdatedAt(existing.event.updatedAt)
      const next = this.makeEvent({
        id,
        input,
        rule,
        createdAt: existing.event.createdAt,
        updatedAt: newTs,
        completedAt: existing.event.completedAt,
      })
      this.records.set(id, { event: next, deleted: false })
      this.mutations += 1
      return { event: this.cloneEvent(next) }
    }
    const timestamp = this.nextUpdatedAt('')
    const next = this.makeEvent({
      id,
      input,
      rule,
      createdAt: timestamp,
      updatedAt: timestamp,
      completedAt: null,
    })
    this.records.set(id, { event: next, deleted: false })
    this.mutations += 1
    return { event: this.cloneEvent(next) }
  }

  async updateEvent(
    id: string,
    body: UpdateEventRequest,
  ): Promise<EventMutationResult> {
    const record = this.records.get(id)
    if (!record || record.deleted) {
      throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
    }
    if (body.scope === 'after' && body.newId !== undefined) {
      const existingNew = this.records.get(body.newId)
      if (existingNew) {
        if (existingNew.deleted) {
          throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
        }
        const fresh = this.records.get(id)
        if (!fresh || fresh.deleted) {
          throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
        }
        return {
          event: this.cloneEvent(fresh.event),
          newEvent: this.cloneEvent(existingNew.event),
          alreadySaved: true,
        }
      }
    }
    const target = record.event
    if (target.updatedAt !== body.updatedAt) {
      throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
    }
    if (body.scope !== 'all' && target.rule.type === 'none') {
      throw new ApiError(400, 'INVALID_INPUT', '不重复的日程只能用全部')
    }
    const existingOverrides = this.eventOverrides(id)
    let actualOccurrence: boolean
    try {
      actualOccurrence =
        occurrenceNumber(target.date, target.rule, body.occurrenceDate) !== null
    } catch {
      actualOccurrence = false
    }
    if (
      !actualOccurrence ||
      this.hasCancelOverride(id, body.occurrenceDate)
    ) {
      throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
    }
    const input: EventInput = {
      ...body.input,
      categoryId: activeCategoryId(body.input.categoryId),
    }
    let plan
    try {
      plan = planEventSeriesChange({
        event: toSeriesEvent(target),
        overrides: existingOverrides.map((item) => ({
          occurrenceDate: item.occurrenceDate,
          action: item.action,
          patch: item.patch,
          completedAt: item.completedAt,
        })),
        scope: body.scope,
        occurrenceDate: body.occurrenceDate,
        input,
        normalizeCategory: (value) => normalizeCategoryValue(value),
      })
    } catch (error) {
      if (error instanceof RangeError) {
        throw new ApiError(400, 'INVALID_INPUT', error.message)
      }
      throw error
    }
    const guardUpdatedAt = this.nextUpdatedAt(target.updatedAt)
    if (plan.scope === 'all' || plan.scope === 'one') {
      if (plan.scope === 'one') {
        const nextTarget: EventDto = {
          ...target,
          updatedAt: guardUpdatedAt,
        }
        this.records.set(id, { event: nextTarget, deleted: false })
        const desired = plan.overrides.find(
          (item) => item.occurrenceDate === body.occurrenceDate,
        )
        const nextOverrides = this.eventOverrides(id).filter(
          (item) => item.occurrenceDate !== body.occurrenceDate,
        )
        if (desired) {
          this.overrideSeq += 1
          nextOverrides.push({
            id: `ov-${id}-${this.overrideSeq}`,
            eventId: id,
            occurrenceDate: desired.occurrenceDate,
            action: desired.action,
            patch: structuredClone(desired.patch) as EventOverrideDto['patch'],
            completedAt: desired.completedAt ?? null,
          })
        }
        this.replaceOverrides(id, nextOverrides)
        this.mutations += 1
        return { event: this.cloneEvent(nextTarget) }
      }
      const fields = plan.event
      const nextEvent: EventDto = {
        ...target,
        kind: fields.kind,
        title: fields.title,
        note: fields.note,
        categoryId: activeCategoryId(fields.categoryId),
        date: fields.date,
        allDay: fields.allDay,
        startTime: fields.startTime,
        endTime: fields.endTime,
        remindMinutes: fields.remindMinutes,
        completedAt: fields.completedAt,
        rule: fields.rule,
        repeat: repeatFromRule(fields.date, fields.rule),
        updatedAt: guardUpdatedAt,
      }
      this.records.set(id, { event: nextEvent, deleted: false })
      this.replaceOverrides(id, plan.overrides)
      this.mutations += 1
      return { event: this.cloneEvent(nextEvent) }
    }
    if (!plan.newEvent || body.newId === undefined) {
      throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
    }
    const oldFields = plan.event
    const nextOld: EventDto = {
      ...target,
      kind: oldFields.kind,
      title: oldFields.title,
      note: oldFields.note,
      categoryId: activeCategoryId(oldFields.categoryId),
      date: oldFields.date,
      allDay: oldFields.allDay,
      startTime: oldFields.startTime,
      endTime: oldFields.endTime,
      remindMinutes: oldFields.remindMinutes,
      completedAt: oldFields.completedAt,
      rule: oldFields.rule,
      repeat: repeatFromRule(oldFields.date, oldFields.rule),
      updatedAt: guardUpdatedAt,
    }
    this.records.set(id, { event: nextOld, deleted: false })
    this.replaceOverrides(id, plan.overrides)
    const newFields = plan.newEvent
    const nextNew: EventDto = {
      id: body.newId,
      kind: newFields.kind,
      title: newFields.title,
      note: newFields.note,
      categoryId: activeCategoryId(newFields.categoryId),
      date: newFields.date,
      allDay: newFields.allDay,
      startTime: newFields.startTime,
      endTime: newFields.endTime,
      tz: TZ,
      remindMinutes: newFields.remindMinutes,
      completedAt: newFields.completedAt,
      rule: newFields.rule,
      repeat: repeatFromRule(newFields.date, newFields.rule),
      createdAt: guardUpdatedAt,
      updatedAt: guardUpdatedAt,
    }
    this.records.set(body.newId, { event: nextNew, deleted: false })
    this.replaceOverrides(body.newId, plan.newOverrides ?? [])
    this.mutations += 1
    return {
      event: this.cloneEvent(nextOld),
      newEvent: this.cloneEvent(nextNew),
    }
  }

  async listEvents(from: string, to: string): Promise<EventListResult> {
    const events: EventDto[] = []
    const overrides: EventOverrideDto[] = []
    for (const [id, record] of this.records) {
      if (record.deleted) continue
      const event = record.event
      const eventOverrides = this.eventOverrides(id)
      const matches =
        event.rule.type === 'none'
          ? event.date >= from && event.date <= to
          : event.date <= to ||
            eventOverrides.some((item) => {
              if (item.action !== 'modify') return false
              const patchDate = (item.patch as Record<string, unknown>).date
              return (
                typeof patchDate === 'string' &&
                patchDate >= from &&
                patchDate <= to
              )
            })
      if (!matches) continue
      events.push(this.cloneEvent(event))
      if (event.rule.type !== 'none') {
        for (const item of eventOverrides) {
          const patchDate = (item.patch as Record<string, unknown>).date
          if (
            (item.occurrenceDate >= from && item.occurrenceDate <= to) ||
            (item.action === 'modify' &&
              typeof patchDate === 'string' &&
              patchDate >= from &&
              patchDate <= to)
          ) {
            overrides.push(structuredClone(item))
          }
        }
      }
    }
    return { events, overrides }
  }

  deleteAll(id: string): void {
    const record = this.records.get(id)
    if (!record || record.deleted) return
    record.deleted = true
    record.event.updatedAt = this.nextUpdatedAt(record.event.updatedAt)
    this.mutations += 1
  }

  setCompletion(
    id: string,
    occurrenceDate: string,
    completed: boolean,
  ): string | null {
    const record = this.records.get(id)
    if (!record || record.deleted) {
      throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
    }
    const event = record.event
    this.clock += 1
    const timestamp = new Date(this.clock).toISOString()
    if (event.rule.type === 'none') {
      if (occurrenceDate !== event.date) {
        throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
      }
      if (completed && event.completedAt === null) {
        event.completedAt = timestamp
        event.updatedAt = this.nextUpdatedAt(event.updatedAt)
        return timestamp
      } else if (!completed && event.completedAt !== null) {
        event.completedAt = null
        event.updatedAt = this.nextUpdatedAt(event.updatedAt)
      }
      return null
    }
    if (occurrenceNumber(event.date, event.rule, occurrenceDate) === null) {
      throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
    }
    const list = this.eventOverrides(id)
    const existing = list.find((item) => item.occurrenceDate === occurrenceDate)
    if (existing?.action === 'cancel') {
      throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
    }
    if (completed) {
      if (existing?.action === 'modify' && existing.completedAt !== null) {
        return existing.completedAt
      }
      event.updatedAt = this.nextUpdatedAt(event.updatedAt)
      const next = list.filter((item) => item.occurrenceDate !== occurrenceDate)
      this.overrideSeq += 1
      next.push({
        id: `ov-${id}-${this.overrideSeq}`,
        eventId: id,
        occurrenceDate,
        action: 'modify',
        patch: existing?.action === 'modify'
          ? structuredClone(existing.patch)
          : {},
        completedAt: timestamp,
      })
      this.replaceOverrides(id, next)
      return timestamp
    }
    if (
      !existing ||
      existing.action !== 'modify' ||
      existing.completedAt === null
    ) {
      return null
    }
    event.updatedAt = this.nextUpdatedAt(event.updatedAt)
    const patch = existing.patch as Record<string, unknown>
    const next = list.filter((item) => item.occurrenceDate !== occurrenceDate)
    if (Object.keys(patch).length > 0) {
      next.push({ ...existing, completedAt: null })
    }
    this.replaceOverrides(id, next)
    return null
  }

  async foreignContent(
    id: string,
    changes: Partial<EventInput>,
  ): Promise<EventDto> {
    const event = this.getEvent(id)
    if (!event) throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
    const result = await this.updateEvent(id, {
      scope: 'all',
      occurrenceDate: event.date,
      updatedAt: event.updatedAt,
      input: {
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
      },
    })
    return result.event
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
): InitialConfig {
  const startHour = randInt(rand, 8, 18)
  const startTime = `${String(startHour).padStart(2, '0')}:00`
  const endTime = `${String((startHour + 1) % 24).padStart(2, '0')}:00`
  const base = {
    title: pick(rand, ['初始甲', '初始乙', '周会', '纪念日']),
    startTime,
    endTime,
    categoryId: pick(rand, ['study', 'other']),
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

function initialEventFromConfig(
  server: FakeServer,
  id: string,
  config: InitialConfig,
): EventDto {
  const input = initialInput(config)
  const rule = ruleForInput(input)
  const timestamp = '2026-11-01T00:00:00.000Z'
  const event: EventDto = {
    id,
    kind: 'event',
    title: input.title,
    note: input.note,
    categoryId: activeCategoryId(input.categoryId),
    date: input.date,
    allDay: false,
    startTime: input.startTime,
    endTime: input.endTime,
    tz: TZ,
    remindMinutes: null,
    completedAt: null,
    repeat: repeatFromRule(input.date, rule),
    rule,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  server.seed(event)
  return event
}

function makeOverrides(
  rand: () => number,
  event: EventDto,
  clickedDate: string,
): EventOverrideDto[] {
  if (event.rule.type === 'none') return []
  const occurrences: string[] = []
  for (let ordinal = 1; ordinal <= 6; ordinal += 1) {
    const value = occurrenceAt(event.date, event.rule, ordinal)
    if (value === null) break
    occurrences.push(value)
  }
  const overrides: EventOverrideDto[] = []
  let seq = 0
  const addOverride = (
    occurrenceDate: string,
    action: 'cancel' | 'modify',
    patch: Record<string, unknown>,
    completedAt: string | null = null,
  ): void => {
    seq += 1
    overrides.push({
      id: `init-ov-${event.id}-${seq}`,
      eventId: event.id,
      occurrenceDate,
      action,
      patch: patch as EventOverrideDto['patch'],
      completedAt,
    })
  }
  const clickedOrdinal = occurrences.indexOf(clickedDate)
  const candidateOrdinals = occurrences
    .map((date, index) => ({ date, index }))
    .filter((item) => item.index !== clickedOrdinal)
  const shuffled = [...candidateOrdinals].sort(() => rand() - 0.5)
  const otherCount = rand() < 0.7 ? randInt(rand, 1, Math.min(3, shuffled.length)) : 0
  for (const item of shuffled.slice(0, otherCount)) {
    const type = pick(rand, ['title', 'move', 'cancel', 'complete'] as const)
    if (type === 'title') {
      addOverride(item.date, 'modify', { title: `单次标题${randInt(rand, 1, 3)}` })
    } else if (type === 'move') {
      addOverride(item.date, 'modify', { date: addDays(item.date, randInt(rand, 1, 2)) })
    } else if (type === 'cancel') {
      if (item.index !== 0) addOverride(item.date, 'cancel', {})
    } else {
      addOverride(item.date, 'modify', {}, '2026-11-02T00:00:00.000Z')
    }
  }
  if (rand() < 0.35 && clickedOrdinal >= 0) {
    const type = pick(rand, ['title', 'move', 'complete'] as const)
    if (type === 'title') {
      addOverride(clickedDate, 'modify', {
        title: `单次改${randInt(rand, 1, 3)}`,
      })
    } else if (type === 'move') {
      addOverride(clickedDate, 'modify', {
        date: addDays(clickedDate, randInt(rand, 1, 2)),
      })
    } else {
      addOverride(clickedDate, 'modify', {}, '2026-11-02T00:00:00.000Z')
    }
  }
  return overrides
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
    const base: RecurrenceOption = {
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
    return base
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

function monthRangeOf(date: string): CalendarDateRange {
  const serial = dateMonthSerial(date)
  return { from: firstDateOfMonth(serial), to: lastDateOfMonth(serial) }
}

function hasCompletionMarker(
  server: FakeServer,
  eventId: string,
  marker: string,
): boolean {
  const verified = server.allVerified()
  const event = verified.events.get(eventId)
  if (!event) return true
  if (event.completedAt === marker) return true
  for (const override of verified.overrides.values()) {
    if (override.eventId === eventId && override.completedAt === marker) {
      return true
    }
  }
  return false
}

interface ForeignRecord {
  kind: 'note' | 'time' | 'complete' | 'delete'
  eventId: string
  value?: string
  startTime?: string
  endTime?: string
  occurrenceDate?: string
  completionMarker?: string
  ruleBefore?: string
}

function checkForeign(params: {
  server: FakeServer
  foreign: readonly ForeignRecord[]
  groupIndex: number
}): void {
  const { server, foreign, groupIndex } = params
  const verified = server.allVerified()
  for (const record of foreign) {
    const event = verified.events.get(record.eventId)
    if (record.kind === 'delete') {
      if (event) {
        throw new Error(
          `第 ${groupIndex} 组：另一台手机删掉的日程又被写回来了`,
        )
      }
      continue
    }
    if (!event) continue
    if (record.kind === 'note' && event.note !== record.value) {
      throw new Error(
        `第 ${groupIndex} 组：另一台手机改的备注被盖掉了（现在=${event.note}，应该=${record.value}）`,
      )
    }
    if (
      record.kind === 'time' &&
      (event.startTime !== record.startTime ||
        event.endTime !== record.endTime)
    ) {
      throw new Error(`第 ${groupIndex} 组：另一台手机改的时间被盖掉了`)
    }
    if (record.kind === 'complete' && record.completionMarker !== undefined) {
      if (hasCompletionMarker(server, record.eventId, record.completionMarker)) {
        continue
      }
      if (JSON.stringify(event.rule) !== record.ruleBefore) continue
      throw new Error(`第 ${groupIndex} 组：另一台手机勾的完成被盖掉了`)
    }
  }
}

function repeatRuleKey(
  repeat: EventInput['repeat'],
  date: string,
): string {
  try {
    const rule = buildRule(
      date,
      normalizedOptionForBuild(date, repeat as RecurrenceOption),
    )
    return rule.type === 'rrule'
      ? rule.rrule.replace(';INTERVAL=1', '')
      : 'none'
  } catch {
    return JSON.stringify(repeat)
  }
}

function repeatSameAtDate(
  a: EventInput['repeat'],
  b: EventInput['repeat'],
  date: string,
): boolean {
  return repeatRuleKey(a, date) === repeatRuleKey(b, date)
}

function checkServerShowsSavedForm(params: {
  server: FakeServer
  formInput: EventInput
  groupIndex: number
}): void {
  const { server, formInput, groupIndex } = params
  const snap = server.allVerified()
  const dates = new Set<string>([formInput.date])
  for (const event of snap.events.values()) dates.add(event.date)
  for (const override of snap.overrides.values()) {
    dates.add(override.occurrenceDate)
    const patchDate = (override.patch as Record<string, unknown>).date
    if (typeof patchDate === 'string') dates.add(patchDate)
  }
  const ranges = new Map<string, CalendarDateRange>()
  for (const date of dates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    const range = monthRangeOf(date)
    ranges.set(`${range.from}..${range.to}`, range)
  }
  const items = [...ranges.values()].flatMap((range) =>
    expandCalendar(
      [...snap.events.values()],
      [...snap.overrides.values()],
      range.from,
      range.to,
    ),
  )
  const sameNonDate = (item: {
    kind: EventInput['kind']
    title: string
    note: string
    allDay: boolean
    startTime: string | null
    endTime: string | null
    remindMinutes: number | null
    categoryId: string | null
  }): boolean =>
    item.kind === formInput.kind &&
    item.title === formInput.title &&
    item.note === formInput.note &&
    item.allDay === formInput.allDay &&
    item.startTime === formInput.startTime &&
    item.endTime === formInput.endTime &&
    item.remindMinutes === formInput.remindMinutes &&
    normalizeCategoryValue(item.categoryId) ===
      normalizeCategoryValue(formInput.categoryId)
  const ruleOccursOn = (event: EventDto, date: string): boolean => {
    try {
      return occurrenceNumber(event.date, event.rule, date) !== null
    } catch {
      return false
    }
  }
  const serverHasStartDate = [...snap.events.values()].some(
    (event) => event.date === formInput.date,
  )
  const formDateIsOccurrence = [...snap.events.values()].some(
    (event) =>
      event.date === formInput.date || ruleOccursOn(event, formInput.date),
  )
  const shown = items.some(
    (item) =>
      sameNonDate(item) &&
      (item.date === formInput.date ||
        serverHasStartDate ||
        !formDateIsOccurrence),
  )
  const baseMatches = [...snap.events.values()].some((event) => {
    const ruleKey =
      event.rule.type === 'rrule'
        ? event.rule.rrule.replace(';INTERVAL=1', '')
        : 'none'
    return (
      sameNonDate(event) &&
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

function checkSavedLooksLikeForm(params: {
  groupIndex: number
  formInput: EventInput
  sentInput: EventInput
  result: EventMutationResult
  formRepeat: EventInput['repeat']
}): void {
  const { groupIndex, formInput, sentInput, formRepeat } = params
  const sameContent =
    sentInput.kind === formInput.kind &&
    sentInput.title === formInput.title &&
    sentInput.note === formInput.note &&
    sentInput.date === formInput.date &&
    sentInput.allDay === formInput.allDay &&
    sentInput.startTime === formInput.startTime &&
    sentInput.endTime === formInput.endTime &&
    (sentInput.categoryId ?? null) === (formInput.categoryId ?? null) &&
    sentInput.remindMinutes === formInput.remindMinutes
  if (!sameContent) {
    throw new Error(
      `第 ${groupIndex} 组：弹窗说存好了，发出去的内容却不是现在表单里的`,
    )
  }
  if (!repeatSameAtDate(sentInput.repeat, formRepeat, formInput.date)) {
    const sent = sentInput.repeat
    const form = formRepeat
    const allowedSplitCount =
      sent.type === 'custom' &&
      form.type === 'custom' &&
      sent.n === form.n &&
      sent.unit === form.unit &&
      sent.end.type === 'count' &&
      form.end.type === 'count' &&
      sent.end.count <= form.end.count &&
      repeatSameAtDate(
        { ...sent, end: form.end },
        form,
        formInput.date,
      )
    if (!allowedSplitCount) {
      throw new Error(
        `第 ${groupIndex} 组：弹窗说存好了，重复却不是表单里的（除非这次和以后分段的次数变了） date=${formInput.date} sent=${JSON.stringify(sent)} form=${JSON.stringify(form)}`,
      )
    }
  }
  if (!params.result.event) {
    throw new Error(`第 ${groupIndex} 组：存好了却没有返回日程`)
  }
}

describe('回应丢了以后再存的随机测试', () => {
  it('固定随机种子跑 3200 组，各种日程、范围、丢回应和别的手机改动', async () => {
    const rand = mulberry32(0x1a04)
    const groups = 3200
    let lostResponseGroups = 0
    let foreignGroups = 0
    let lockedGroups = 0
    let savedGroups = 0
    const initialErrors: string[] = []

    for (let groupIndex = 0; groupIndex < groups; groupIndex += 1) {
      const server = new FakeServer()
      const kinds = [
        'none',
        'weekly',
        'multiWeekday',
        'monthly31',
        'yearly',
        'customCount',
        'customUntil',
      ] as const
      const kind = typesPick(rand, kinds)
      const config = makeInitialConfig(rand, kind)
      const isAdd = rand() < 0.18
      const eventId = `e-${groupIndex}`
      const createId = `c-${groupIndex}`
      const splitId = `s-${groupIndex}`
      const targetId = isAdd ? createId : eventId
      let initialIds: string[] = []
      let clickedDate = config.clickedDate || config.date
      let initial: EventFormState
      if (isAdd) {
        const blank = blankEventForm({
          date: config.date,
          today: '2026-12-24',
          now: new Date('2026-12-24T09:00:00+08:00'),
          categoryId: activeCategoryId(config.categoryId),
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
      } else {
        const event = initialEventFromConfig(server, eventId, config)
        const eventOffsets = makeOverrides(rand, event, clickedDate)
        server.seed(event, eventOffsets)
        initialIds = [eventId]
        const clickedOverride = eventOffsets.find(
          (item) => item.occurrenceDate === clickedDate,
        )
        const displayDate =
          clickedOverride?.action === 'modify' &&
          typeof (clickedOverride.patch as Record<string, unknown>).date ===
            'string'
            ? ((clickedOverride.patch as Record<string, unknown>).date as string)
            : clickedDate
        initial = eventFormFromDto({
          event,
          override: clickedOverride,
          occurrenceDate: clickedDate,
          displayDate,
          categories: CATEGORIES,
          today: '2026-12-24',
          now: new Date('2026-12-24T09:00:00+08:00'),
        })
      }
      let form = initial
      let repeatTouched = false
      let repeatEditSeq = 0
      let attempts: SaveAttemptInfo[] = []
      let selectedScope: 'one' | 'after' | 'all' =
        !isAdd && initial.repeat.type !== 'none'
          ? pick(rand, ['one', 'after', 'all'] as const)
          : 'all'
      const activeRanges = [monthRangeOf(
        isAdd
          ? form.date
          : (form.date),
      )]
      const localEvents = new Map<string, EventDto>()
      const localOverrides = new Map<string, EventOverrideDto>()
      const mergeLocal = (result: EventListResult, range: CalendarDateRange) => {
        mergeRangeResponse(
          localEvents,
          localOverrides,
          range.from,
          range.to,
          result,
        )
      }
      const fetchIntoLocal = async (ranges: readonly CalendarDateRange[]) => {
        for (const range of ranges) {
          const result = await server.listEvents(range.from, range.to)
          mergeLocal(result, range)
        }
      }
      if (!isAdd) {
        await fetchIntoLocal(activeRanges)
      }
      const host: EventSaveHost = {
        refresh: async () => true,
        verify: async (extraRanges = []) => {
          const ranges: CalendarDateRange[] = []
          const seen = new Set<string>()
          for (const range of [...activeRanges, ...extraRanges]) {
            const key = `${range.from}..${range.to}`
            if (seen.has(key)) continue
            seen.add(key)
            ranges.push(range)
          }
          for (const range of ranges) {
            const result = await server.listEvents(range.from, range.to)
            mergeLocal(result, range)
          }
          return {
            ok: true,
            events: new Map(localEvents),
            overrides: new Map(localOverrides),
          }
        },
        getEvent: (id) => localEvents.get(id),
        getOverrides: (id) => {
          const list: EventOverrideDto[] = []
          for (const override of localOverrides.values()) {
            if (override.eventId === id) list.push(structuredClone(override))
          }
          return list
        },
        getCategories: () => CATEGORIES,
        putEvent: (event) => {
          localEvents.set(event.id, structuredClone(event))
        },
        applyMutation: (params) => {
          localEvents.set(params.result.event.id, structuredClone(params.result.event))
          if (params.result.newEvent) {
            localEvents.set(params.result.newEvent.id, structuredClone(params.result.newEvent))
          }
          for (const [id, override] of [...localOverrides]) {
            if (
              override.eventId === params.eventId ||
              (params.result.newEvent && override.eventId === params.result.newEvent.id)
            ) {
              localOverrides.delete(id)
            }
          }
          for (const event of [params.result.event, params.result.newEvent]) {
            if (!event) continue
            for (const override of [...server.allVerified().overrides.values()]) {
              if (override.eventId === event.id) {
                localOverrides.set(override.id, structuredClone(override))
              }
            }
          }
        },
      }
      const plannedSaves = randInt(rand, 1, 4)
      const foreignRecords: ForeignRecord[] = []
      let groupHadLost = false
      let groupHadForeign = false
      let stop = false
      for (let saveIndex = 0; saveIndex < plannedSaves && !stop; saveIndex += 1) {
        if (saveIndex > 0) {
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
          if (rand() < 0.12) {
            selectedScope =
              !isAdd && initial.repeat.type !== 'none'
                ? repeatTouched
                  ? pick(rand, ['after', 'all'] as const)
                  : pick(rand, ['one', 'after', 'all'] as const)
                : 'all'
          }
          if (rand() < 0.38) {
            const options: Array<'note' | 'time' | 'complete' | 'delete'> = [
              'note',
              'time',
              'complete',
            ]
            if (!isAdd) options.push('delete')
            const action = pick(rand, options)
            groupHadForeign = true
            try {
              if (action === 'note') {
                const value = `另一台手机的备注${groupIndex}-${saveIndex}`
                await server.foreignContent(targetId, { note: value })
                for (let i = foreignRecords.length - 1; i >= 0; i -= 1) {
                  const item = foreignRecords[i]
                  if (item && item.kind === 'note' && item.eventId === targetId) {
                    foreignRecords.splice(i, 1)
                  }
                }
                foreignRecords.push({
                  kind: 'note',
                  eventId: targetId,
                  value,
                })
              } else if (action === 'time') {
                const currentServer = server.getEvent(targetId)
                const currentHour = currentServer?.startTime
                  ? Number(currentServer.startTime.slice(0, 2))
                  : -1
                const formHour = Number(form.eventStart.slice(0, 2))
                const choices: number[] = []
                for (let hour = 7; hour <= 20; hour += 1) {
                  if (hour !== currentHour && hour !== formHour) {
                    choices.push(hour)
                  }
                }
                if (choices.length === 0) throw new Error('没有别的小时可选')
                const startHour = pick(rand, choices)
                const startTime = `${String(startHour).padStart(2, '0')}:00`
                const endTime = `${String((startHour + 1) % 24).padStart(2, '0')}:00`
                await server.foreignContent(targetId, { startTime, endTime })
                for (let i = foreignRecords.length - 1; i >= 0; i -= 1) {
                  const item = foreignRecords[i]
                  if (item && item.kind === 'time' && item.eventId === targetId) {
                    foreignRecords.splice(i, 1)
                  }
                }
                foreignRecords.push({
                  kind: 'time',
                  eventId: targetId,
                  startTime,
                  endTime,
                })
              } else if (action === 'complete') {
                const current = server.getEvent(targetId)
                if (current) {
                  const occurrenceDate =
                    current.rule.type === 'none'
                      ? current.date
                      : (() => {
                          try {
                            if (
                              occurrenceNumber(
                                current.date,
                                current.rule,
                                clickedDate,
                              ) !== null
                            ) {
                              return clickedDate
                            }
                          } catch {
                            // 用首次日期。
                          }
                          return current.date
                        })()
                  try {
                    const currentEvent = server.getEvent(targetId)
                    const marker = server.setCompletion(
                      targetId,
                      occurrenceDate,
                      true,
                    )
                    if (marker !== null && currentEvent) {
                      foreignRecords.push({
                        kind: 'complete',
                        eventId: targetId,
                        occurrenceDate,
                        completionMarker: marker,
                        ruleBefore: JSON.stringify(currentEvent.rule),
                      })
                    }
                  } catch {
                    // 这个日子不能勾完成，跳过。
                  }
                }
              } else {
                server.deleteAll(targetId)
                foreignRecords.push({ kind: 'delete', eventId: targetId })
              }
            } catch {
              // 另一台手机这次没改成，不影响这组。
            }
          }
        } else if (rand() < 0.8) {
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
        const outcome = pick(rand, [
          'normal',
          'notSent',
          'lostAfterCommit',
        ] as const)
        if (outcome === 'lostAfterCommit') {
          groupHadLost = true
        }
        const originalCreate = server.createEvent.bind(server)
        const originalUpdate = server.updateEvent.bind(server)
        let sentInputForCheck: EventInput | null = null
        let resultForCheck: EventMutationResult | null = null
        const api = {
          createEvent: async (input: EventInput, id?: string) => {
            if (outcome === 'notSent') throw new NetworkError()
            const result = await originalCreate(input, id ?? '')
            if (outcome === 'lostAfterCommit') throw new NetworkError()
            sentInputForCheck = structuredClone(input)
            resultForCheck = result as EventMutationResult
            return result
          },
          updateEvent: async (id: string, body: UpdateEventRequest) => {
            if (outcome === 'notSent') throw new NetworkError()
            const result = await originalUpdate(id, body)
            if (outcome === 'lostAfterCommit') throw new NetworkError()
            sentInputForCheck = structuredClone(body.input)
            resultForCheck = result as EventMutationResult
            return result
          },
        }
        const formInput = toEventInput(
          form,
          formRepeatForSave(initial, form),
        )
        if (
          !isAdd &&
          initial.repeat.type !== 'none' &&
          repeatTouched &&
          selectedScope === 'one'
        ) {
          selectedScope = pick(rand, ['after', 'all'] as const)
        }
        const resolvedScope = !isAdd && initial.repeat.type !== 'none'
          ? selectedScope
          : 'all'
        let verifiedBeforeFinal: VerifiedData | null = null
        let attemptsBeforeFinal: ReplayAttempt[] = []
        if (saveIndex === plannedSaves - 1) {
          verifiedBeforeFinal = server.allVerified()
          attemptsBeforeFinal = structuredClone(attempts)
        }
        const result = await runEventSave({
          host,
          mode: isAdd ? 'add' : 'edit',
          form,
          initial,
          eventId: isAdd ? undefined : eventId,
          occurrenceDate: isAdd ? undefined : clickedDate,
          scope: resolvedScope,
          updatedAt: isAdd
            ? undefined
            : (host.getEvent(eventId)?.updatedAt ?? ''),
          createId: isAdd ? createId : undefined,
          splitId,
          attempts,
          initialEventKey: isAdd ? '' : eventContentKey(localEvents.get(eventId) ?? initialEventToDto(initial, eventId)),
          repeatEditSeq,
          api,
        })
        if (result.kind === 'network' || result.kind === 'failed') {
          if (result.attempt) attempts = [...attempts, result.attempt]
        }
        if (result.kind === 'saved') {
          savedGroups += 1
          checkServerShowsSavedForm({ server, formInput, groupIndex })
          if (resultForCheck && sentInputForCheck) {
            try {
              checkSavedLooksLikeForm({
                groupIndex,
                formInput,
                sentInput: sentInputForCheck,
                result: resultForCheck,
                formRepeat: formInput.repeat,
              })
            } catch (error) {
              initialErrors.push(String(error))
              throw error
            }
          }
        }
        checkForeign({ server, foreign: foreignRecords, groupIndex })
        if (result.kind === 'conflict' && result.locked) {
          lockedGroups += 1
          if (
            saveIndex === plannedSaves - 1 &&
            foreignRecords.length === 0 &&
            outcome === 'normal'
          ) {
            const analysis = verifiedBeforeFinal
              ? analyzeReplay({
                  attempts: attemptsBeforeFinal,
                  verified: verifiedBeforeFinal,
                  categories: CATEGORIES,
                })
              : null
            let allowed = false
            if (
              analysis?.kind === 'matched' &&
              verifiedBeforeFinal
            ) {
              const matched = attemptsBeforeFinal[analysis.attemptIndex]
              if (matched) {
                const resolution = resolveContinueTarget({
                  matched,
                  expected: analysis.expected,
                  currentInput: formInput,
                  currentScope: resolvedScope,
                  verified: verifiedBeforeFinal,
                  categories: CATEGORIES,
                  repeatEditSeq,
                })
                allowed =
                  resolution.kind === 'locked' ||
                  resolution.kind === 'deleted'
              }
            }
            if (!allowed) {
              throw new Error(
                `第 ${groupIndex} 组：没有别的手机、最后一次正常，却锁住了`,
              )
            }
          }
          stop = true
        } else if (result.kind === 'saved') {
          stop = true
        } else if (result.kind === 'deleted') {
          stop = true
        } else if (result.kind === 'aborted') {
          stop = true
        } else if (
          saveIndex === plannedSaves - 1 &&
          foreignRecords.length === 0 &&
          outcome === 'normal'
        ) {
          throw new Error(
            `第 ${groupIndex} 组：没有别的手机、最后一次正常，却停在 ${result.kind}`,
          )
        }
        const allowedIds = new Set<string>([
          ...initialIds,
          ...(isAdd ? [createId] : []),
          splitId,
        ])
        for (const id of server.activeIds()) {
          if (!allowedIds.has(id)) {
            throw new Error(`第 ${groupIndex} 组：凭空多出一条日程 ${id}`)
          }
        }
      }
      if (groupHadLost) lostResponseGroups += 1
      if (groupHadForeign) foreignGroups += 1
    }
    expect(savedGroups).toBeGreaterThan(0)
    expect(lostResponseGroups).toBeGreaterThan(0)
    expect(foreignGroups).toBeGreaterThan(0)
    expect(lockedGroups).toBeGreaterThan(0)
    expect(initialErrors).toEqual([])
    expect(groups).toBeGreaterThanOrEqual(3000)
  }, 60000)
})

function typesPick<T extends string>(
  rand: () => number,
  list: readonly T[],
): T {
  return pick(rand, list)
}

function initialEventToDto(
  form: EventFormState,
  id: string,
): EventDto {
  const input = toEventInput(form, form.repeat)
  const rule = ruleForInput(input)
  return {
    id,
    kind: input.kind,
    title: input.title,
    note: input.note,
    categoryId: activeCategoryId(input.categoryId),
    date: input.date,
    allDay: input.allDay,
    startTime: input.startTime,
    endTime: input.endTime,
    tz: TZ,
    remindMinutes: input.remindMinutes,
    completedAt: null,
    repeat: repeatFromRule(input.date, rule),
    rule,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  }
}
