// 日程、重复规则、单次改动、完成与撤销的业务逻辑。
// 所有读写都带当前登录用户 id；请求里不接受任何用户标识。
import { z } from 'zod'
import {
  asRecurrenceOption,
  eventInputSchema,
  eventPatchSchema,
  eventInputShape,
  eventDateSchema,
  isValidEventDate,
  type EventInput,
  type EventKind,
  type EventPatch,
} from '../../shared/schemas/index.ts'
import { parseJsonValue } from '../../shared/schemas/parse.ts'
import { parseDateParts } from '../../shared/logic/dateTime.ts'
import {
  buildRule,
  firstOccurrence,
  occurrenceNumber,
  parseRule,
  parseRuleWithMonthday,
  splitRecurrence,
} from '../../shared/logic/recurrence.ts'
import type {
  RecurrenceOption,
  RecurrenceRule,
} from '../../shared/logic/recurrence.ts'
import {
  planEventSeriesChange,
  type SeriesEvent,
  type SeriesOverride,
} from '../../shared/logic/eventSeries.ts'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { nowIso, nowMs } from '../platform/clock.ts'
import {
  batchRaw,
  queryRaw,
  type Database,
  type RawBatchStatement,
} from '../platform/db.ts'
import { newUuidV7 } from '../platform/id.ts'
import { ensurePresetCategories } from './categories.ts'

const STALE_MESSAGE = '这条安排已经变了，刷新一下再改'
const NEVER_MESSAGE = '这样一次都轮不到，换个星期或者晚一点结束'
const DEFAULT_TZ = 'Asia/Shanghai'
const MAX_RANGE_DAYS = 400
const MAX_DAILY_RANGE_DAYS = 367
const UUID_V7_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

let lastIssuedMs = -1

function nextUpdatedAt(previous: string): string {
  const previousMs = Date.parse(previous)
  const base = Number.isFinite(previousMs)
    ? Math.max(nowMs(), previousMs + 1)
    : nowMs()
  const ms = Math.max(base, lastIssuedMs + 1)
  lastIssuedMs = ms
  return new Date(ms).toISOString()
}

function invalidInput(message: string): ApiError {
  return new ApiError(400, ERROR_CODES.INVALID_INPUT, message)
}

function staleError(): ApiError {
  return new ApiError(409, ERROR_CODES.INVALID_INPUT, STALE_MESSAGE)
}

function conflictError(message = '这个编号已经被占用了'): ApiError {
  return new ApiError(409, ERROR_CODES.INVALID_INPUT, message)
}

function notFoundError(): ApiError {
  return new ApiError(404, ERROR_CODES.NOT_FOUND, '找不到这条安排')
}

function parseWithSchema<T>(
  schema: {
    safeParse: (
      value: unknown,
    ) => { success: true; data: T } | { success: false; error: z.ZodError }
  },
  raw: unknown,
): T {
  const result = schema.safeParse(raw)
  if (result.success) return result.data
  const message = result.error.issues[0]?.message ?? ''
  if (/[\u4e00-\u9fff]/.test(message)) throw invalidInput(message)
  throw invalidInput('请求内容不完整或格式不对')
}

export interface EventDto {
  id: string
  kind: EventKind
  title: string
  note: string
  categoryId: string | null
  date: string
  allDay: boolean
  startTime: string | null
  endTime: string | null
  tz: string
  remindMinutes: number | null
  completedAt: string | null
  saveId: string
  repeat: RecurrenceOption
  rule: RecurrenceRule
  createdAt: string
  updatedAt: string
}

export interface EventOverrideDto {
  id: string
  eventId: string
  occurrenceDate: string
  action: 'cancel' | 'modify'
  patch: EventPatch
  completedAt: string | null
}

export interface EventListResult {
  events: EventDto[]
  overrides: EventOverrideDto[]
}

interface EventRow {
  id: string
  user_id: string
  title: string
  note: string
  kind: string
  category_id: string | null
  date: string
  all_day: number
  start_time: string | null
  end_time: string | null
  tz: string
  rule_type: string
  rule_params: string | null
  remind_minutes: number | null
  quadrant: number | null
  completed_at: string | null
  save_id: string
  visibility: string
  created_at: string
  updated_at: string
  deleted_at: string | null
}

interface OverrideRow {
  id: string
  event_id: string
  user_id: string
  occurrence_date: string
  action: string
  patch: string | null
  completed_at: string | null
}

interface CategoryContext {
  activeIds: Set<string>
  defaultId: string | null
}

async function loadCategoryContext(
  db: Database,
  userId: string,
): Promise<CategoryContext> {
  const loadRows = () =>
    queryRaw<{ id: string; is_default: number }>(
      db,
      `SELECT id, is_default FROM categories
       WHERE user_id = ? AND deleted_at IS NULL`,
      [userId],
    )
  let rows = await loadRows()
  if (rows.length === 0) {
    await ensurePresetCategories(db, userId)
    rows = await loadRows()
  }
  const activeIds = new Set(rows.map((row) => row.id))
  const defaultRow = rows.find((row) => Number(row.is_default) === 1)
  return { activeIds, defaultId: defaultRow?.id ?? null }
}

function normalizeCategoryForRead(
  raw: string | null,
  ctx: CategoryContext,
): string | null {
  if (raw !== null && ctx.activeIds.has(raw)) return raw
  return ctx.defaultId
}

function parseStoredRule(row: Pick<
  EventRow,
  'date' | 'rule_type' | 'rule_params'
>): { rule: RecurrenceRule; repeat: RecurrenceOption } {
  if (row.rule_type !== 'rrule') {
    return { rule: { type: 'none' }, repeat: { type: 'none' } }
  }
  const value = parseJsonValue(row.rule_params)
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value)
  ) {
    return { rule: { type: 'none' }, repeat: { type: 'none' } }
  }
  const rrule = (value as Record<string, unknown>).rrule
  if (typeof rrule !== 'string') {
    return { rule: { type: 'none' }, repeat: { type: 'none' } }
  }
  try {
    const repeat = parseRuleWithMonthday(row.date, rrule)
    return { rule: { type: 'rrule', rrule }, repeat }
  } catch {
    return { rule: { type: 'none' }, repeat: { type: 'none' } }
  }
}

function parsePatchForRead(
  raw: string | null,
  ctx: CategoryContext,
): EventPatch {
  const value = parseJsonValue(raw)
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value)
  ) {
    return {}
  }
  const parsed = eventPatchSchema.safeParse(value)
  if (!parsed.success) return {}
  const patch = { ...parsed.data } as EventPatch
  if (Object.prototype.hasOwnProperty.call(patch, 'categoryId')) {
    patch.categoryId = normalizeCategoryForRead(
      patch.categoryId ?? null,
      ctx,
    )
  }
  return patch
}

function parsePatchForPlan(raw: string | null): EventPatch {
  const value = parseJsonValue(raw)
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value)
  ) {
    return {}
  }
  const parsed = eventPatchSchema.safeParse(value)
  return parsed.success ? parsed.data : {}
}

function toEventDto(row: EventRow, ctx: CategoryContext): EventDto {
  const { rule, repeat } = parseStoredRule(row)
  return {
    id: row.id,
    kind: row.kind === 'deadline' ? 'deadline' : 'event',
    title: row.title,
    note: row.note,
    categoryId: normalizeCategoryForRead(row.category_id, ctx),
    date: row.date,
    allDay: Number(row.all_day) === 1,
    startTime: row.start_time,
    endTime: row.end_time,
    tz: row.tz,
    remindMinutes: row.remind_minutes,
    completedAt: row.completed_at,
    saveId: row.save_id,
    repeat,
    rule,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function toOverrideDto(
  row: OverrideRow,
  ctx: CategoryContext,
): EventOverrideDto {
  return {
    id: row.id,
    eventId: row.event_id,
    occurrenceDate: row.occurrence_date,
    action: row.action === 'cancel' ? 'cancel' : 'modify',
    patch: parsePatchForRead(row.patch, ctx),
    completedAt: row.completed_at,
  }
}

function patchDateOf(raw: string | null): string | null {
  const value = parseJsonValue(raw)
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value)
  ) {
    return null
  }
  const date = (value as Record<string, unknown>).date
  return typeof date === 'string' && isValidEventDate(date) ? date : null
}

function dayNumber(date: string): number {
  const parts = parseDateParts(date)
  if (!parts) return Number.NaN
  return Math.round(
    Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000,
  )
}

export async function listEvents(
  db: Database,
  userId: string,
  range: { from?: string; to?: string; daily?: boolean },
): Promise<EventListResult> {
  const fromResult = eventDateSchema.safeParse(range.from)
  if (!fromResult.success) throw invalidInput('日期不对，请重新选一天')
  const toResult = eventDateSchema.safeParse(range.to)
  if (!toResult.success) throw invalidInput('日期不对，请重新选一天')
  const from = fromResult.data
  const to = toResult.data
  if (from > to) throw invalidInput('开始日期不能晚于结束日期')
  const dailyOnly = range.daily === true
  const rangeDays = dayNumber(to) - dayNumber(from) + 1
  const maxRangeDays = dailyOnly ? MAX_DAILY_RANGE_DAYS : MAX_RANGE_DAYS
  if (rangeDays > maxRangeDays) {
    throw invalidInput(`一次最多看 ${maxRangeDays} 天`)
  }

  const dailyValueSql = (column: string): string =>
    `(${column} IS NOT NULL AND ${column} = CAST(${column} AS INTEGER) AND ${column} BETWEEN 4320 AND 528479 AND CAST(${column} / 1440 AS INTEGER) IN (3, 7, 30, 366))`
  const effectiveRemindSql = `(CASE json_type(ov.patch, '$.remindMinutes')
    WHEN 'integer' THEN json_extract(ov.patch, '$.remindMinutes')
    WHEN 'real' THEN json_extract(ov.patch, '$.remindMinutes')
    WHEN 'null' THEN NULL
    ELSE e.remind_minutes END)`
  const dailyMatchSql = `(
    (e.kind = 'deadline' AND ${dailyValueSql('e.remind_minutes')})
    OR EXISTS (
      SELECT 1 FROM event_overrides ov
       WHERE ov.event_id = e.id AND ov.user_id = e.user_id
         AND ov.action = 'modify'
         AND json_valid(ov.patch)
         AND (CASE json_type(ov.patch, '$.kind')
                WHEN 'text' THEN json_extract(ov.patch, '$.kind')
                ELSE e.kind END) = 'deadline'
         AND ${dailyValueSql(effectiveRemindSql)}
    )
  )`
  const dailyFilter = dailyOnly ? `AND ${dailyMatchSql}` : ''

  const ctx = await loadCategoryContext(db, userId)
  const eventRows = await queryRaw<EventRow>(
    db,
    `SELECT e.* FROM events e
     WHERE e.user_id = ? AND e.deleted_at IS NULL
       AND (
         (e.rule_type = 'none' AND e.date >= ? AND e.date <= ?)
         OR (e.rule_type <> 'none' AND e.date <= ?)
         OR (
           e.rule_type <> 'none' AND EXISTS (
             SELECT 1 FROM event_overrides o
             WHERE o.event_id = e.id AND o.user_id = ?
               AND o.action = 'modify'
               AND json_valid(o.patch)
               AND json_extract(o.patch, '$.date') >= ?
               AND json_extract(o.patch, '$.date') <= ?
           )
         )
       )
     ${dailyFilter}
     ORDER BY e.date ASC, e.id ASC`,
    [userId, from, to, to, userId, from, to],
  )
  const overrideRows = await queryRaw<OverrideRow>(
    db,
    `SELECT o.* FROM event_overrides o
     JOIN events e ON e.id = o.event_id
     WHERE o.user_id = ? AND e.user_id = ?
       AND e.deleted_at IS NULL
       AND e.rule_type <> 'none'
       AND (
         (o.occurrence_date >= ? AND o.occurrence_date <= ?)
         OR (
           o.action = 'modify'
           AND json_valid(o.patch)
           AND json_extract(o.patch, '$.date') >= ?
           AND json_extract(o.patch, '$.date') <= ?
         )
       )
       ${dailyFilter}`,
    [userId, userId, from, to, from, to],
  )
  const filteredOverrides = overrideRows.filter((row) => {
    if (row.occurrence_date >= from && row.occurrence_date <= to) return true
    const patchDate = patchDateOf(row.patch)
    return patchDate !== null && patchDate >= from && patchDate <= to
  })
  return {
    events: eventRows.map((row) => toEventDto(row, ctx)),
    overrides: filteredOverrides.map((row) => toOverrideDto(row, ctx)),
  }
}

export async function getEvent(
  db: Database,
  userId: string,
  eventId: string,
): Promise<{
  event: EventDto
  overrides: EventOverrideDto[]
  deleted: boolean
}> {
  if (!eventIdSchema.safeParse(eventId).success) {
    throw notFoundError()
  }
  const row = await loadEventRowById(db, eventId, userId)
  if (!row) throw notFoundError()
  const ctx = await loadCategoryContext(db, userId)
  const overrides = await loadOverrideRows(db, eventId, userId)
  return {
    event: toEventDto(row, ctx),
    overrides: overrides.map((item) => toOverrideDto(item, ctx)),
    deleted: row.deleted_at !== null,
  }
}

const eventIdSchema = z.string().regex(UUID_V7_PATTERN, {
  message: '编号格式不对',
})

const saveIdSchema = z
  .string({ message: '缺少保存编号' })
  .min(1, { message: '缺少保存编号' })

const createEventBodySchema = z
  .object({
    id: eventIdSchema,
    saveId: saveIdSchema.optional(),
    ...eventInputShape,
  })
  .strict()

const patchEventBodySchema = z
  .object({
    scope: z.enum(['one', 'after', 'all'], {
      message: '范围只能是只这一次、这次和以后或全部',
    }),
    occurrenceDate: eventDateSchema,
    baseSaveId: z
      .string({ message: '缺少打开时的编号' })
      .min(1, { message: '缺少打开时的编号' }),
    saveId: saveIdSchema,
    input: eventInputSchema,
    newId: eventIdSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.scope === 'after' && value.newId === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['newId'],
        message: '这次和以后要带新编号',
      })
    }
    if (value.scope !== 'after' && value.newId !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['newId'],
        message: '这个操作不需要新编号',
      })
    }
  })

const restoreBodySchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('all') }).strict(),
  z
    .object({
      scope: z.literal('one'),
      occurrenceDate: eventDateSchema,
    })
    .strict(),
  z
    .object({
      scope: z.literal('after'),
      rrule: z.string(),
    })
    .strict(),
])

const completionBodySchema = z
  .object({
    occurrenceDate: eventDateSchema,
    completed: z.boolean(),
  })
  .strict()

function normalizeOptionForBuild(
  firstDate: string,
  option: RecurrenceOption,
): RecurrenceOption {
  const parts = parseDateParts(firstDate)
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
      end: option.end,
    }
  }
  return option
}

function buildRuleFromInput(input: EventInput): RecurrenceRule {
  const option = normalizeOptionForBuild(
    input.date,
    asRecurrenceOption(input.repeat),
  )
  try {
    const rule = buildRule(input.date, option)
    if (
      rule.type === 'rrule' &&
      firstOccurrence(input.date, rule) === null
    ) {
      throw invalidInput(NEVER_MESSAGE)
    }
    return rule
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof RangeError) {
      if (error.message.includes('结束日期不能早于首次日期')) {
        throw invalidInput(NEVER_MESSAGE)
      }
      throw invalidInput(error.message)
    }
    throw error
  }
}

function serializeRule(rule: RecurrenceRule): {
  ruleType: string
  ruleParams: string | null
} {
  if (rule.type === 'none') {
    return { ruleType: 'none', ruleParams: null }
  }
  return {
    ruleType: 'rrule',
    ruleParams: JSON.stringify({ rrule: rule.rrule }),
  }
}

function seriesEventFromRow(row: EventRow, rule: RecurrenceRule): SeriesEvent {
  return {
    kind: row.kind === 'deadline' ? 'deadline' : 'event',
    title: row.title,
    note: row.note,
    categoryId: row.category_id,
    date: row.date,
    allDay: Number(row.all_day) === 1,
    startTime: row.start_time,
    endTime: row.end_time,
    remindMinutes: row.remind_minutes,
    rule,
    completedAt: row.completed_at,
  }
}

function seriesOverridesFromRows(rows: OverrideRow[]): SeriesOverride[] {
  return rows.map((row) => ({
    occurrenceDate: row.occurrence_date,
    action: row.action === 'cancel' ? 'cancel' : 'modify',
    patch: parsePatchForPlan(row.patch),
    completedAt: row.completed_at,
  }))
}

function visibleRawCategory(
  row: EventRow,
  overrides: OverrideRow[],
  occurrenceDate: string,
): string | null {
  const override = overrides.find(
    (item) => item.occurrence_date === occurrenceDate,
  )
  if (override && override.action === 'modify') {
    const value = parseJsonValue(override.patch)
    if (
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      Object.prototype.hasOwnProperty.call(value, 'categoryId')
    ) {
      const raw = (value as Record<string, unknown>).categoryId
      return typeof raw === 'string' ? raw : null
    }
  }
  return row.category_id
}

function resolveCategoryForWrite(params: {
  ctx: CategoryContext
  input: EventInput
  existingRow?: EventRow
  currentVisibleCategory?: string | null
}): string | null {
  const { ctx, input, existingRow, currentVisibleCategory } = params
  if (input.categoryId === undefined || input.categoryId === null) {
    if (!ctx.defaultId) throw invalidInput('找不到默认分类')
    return ctx.defaultId
  }
  const value = input.categoryId
  if (ctx.activeIds.has(value)) return value
  if (
    existingRow !== undefined &&
    currentVisibleCategory !== undefined &&
    value === currentVisibleCategory
  ) {
    return value
  }
  throw invalidInput('找不到这个分类')
}

function hasCancelOverride(
  rows: OverrideRow[],
  occurrenceDate: string,
): boolean {
  return rows.some(
    (row) =>
      row.occurrence_date === occurrenceDate && row.action === 'cancel',
  )
}

function isActualOccurrence(
  row: EventRow,
  rule: RecurrenceRule,
  occurrenceDate: string,
): boolean {
  if (rule.type === 'none') return occurrenceDate === row.date
  try {
    return occurrenceNumber(row.date, rule, occurrenceDate) !== null
  } catch {
    return false
  }
}

function guardEventSql(): string {
  return `EXISTS (
    SELECT 1 FROM events
    WHERE id = ? AND user_id = ? AND updated_at = ? AND deleted_at IS NULL
  )`
}

interface OverrideRecord {
  id: string
  occurrenceDate: string
  action: 'cancel' | 'modify'
  patch: string
  completedAt: string | null
}

function canonicalValue(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalValue(item)).join(',')}]`
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).sort(
      ([first], [second]) => (first < second ? -1 : first > second ? 1 : 0),
    )
    return `{${entries
      .map(
        ([key, item]) =>
          `${JSON.stringify(key)}:${canonicalValue(item)}`,
      )
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function overrideEquals(
  row: OverrideRow,
  desired: SeriesOverride,
): boolean {
  const action = row.action === 'cancel' ? 'cancel' : 'modify'
  if (action !== desired.action) return false
  if ((row.completed_at ?? null) !== (desired.completedAt ?? null)) {
    return false
  }
  const oldPatch = parsePatchForPlan(row.patch)
  return canonicalValue(oldPatch) === canonicalValue(desired.patch)
}

function overrideRecords(
  overrides: readonly SeriesOverride[],
  oldRows: OverrideRow[],
): OverrideRecord[] {
  const oldIds = new Map(
    oldRows.map((row) => [row.occurrence_date, row.id]),
  )
  return overrides.map((override) => ({
    id: oldIds.get(override.occurrenceDate) ?? newUuidV7(),
    occurrenceDate: override.occurrenceDate,
    action: override.action,
    patch: JSON.stringify(override.patch),
    completedAt: override.completedAt ?? null,
  }))
}

function rewriteOverridesStatements(params: {
  eventId: string
  userId: string
  guardUpdatedAt: string
  overrides: readonly SeriesOverride[]
  oldRows: OverrideRow[]
}): RawBatchStatement[] {
  const { eventId, userId, guardUpdatedAt, overrides, oldRows } = params
  const oldByDate = new Map(
    oldRows.map((row) => [row.occurrence_date, row]),
  )
  const desiredByDate = new Map(
    overrides.map((override) => [override.occurrenceDate, override]),
  )
  const datesToRemove: string[] = []
  for (const oldRow of oldRows) {
    const desired = desiredByDate.get(oldRow.occurrence_date)
    if (!desired || !overrideEquals(oldRow, desired)) {
      datesToRemove.push(oldRow.occurrence_date)
    }
  }
  const rowsToInsert: SeriesOverride[] = []
  for (const desired of overrides) {
    const oldRow = oldByDate.get(desired.occurrenceDate)
    if (!oldRow || !overrideEquals(oldRow, desired)) {
      rowsToInsert.push(desired)
    }
  }
  const statements: RawBatchStatement[] = []
  if (datesToRemove.length > 0) {
    statements.push({
      sql: `DELETE FROM event_overrides
        WHERE event_id = ? AND user_id = ?
          AND occurrence_date IN (SELECT value FROM json_each(?))
          AND ${guardEventSql()}`,
      params: [
        eventId,
        userId,
        JSON.stringify(datesToRemove),
        eventId,
        userId,
        guardUpdatedAt,
      ],
    })
  }
  if (rowsToInsert.length > 0) {
    const records = overrideRecords(rowsToInsert, oldRows)
    statements.push({
      sql: `INSERT INTO event_overrides (
          id, event_id, user_id, occurrence_date, action, patch, completed_at
        )
        SELECT
          json_extract(value, '$.id'),
          ?, ?,
          json_extract(value, '$.occurrenceDate'),
          json_extract(value, '$.action'),
          json_extract(value, '$.patch'),
          json_extract(value, '$.completedAt')
        FROM json_each(?)
        WHERE ${guardEventSql()}`,
      params: [
        eventId,
        userId,
        JSON.stringify(records),
        eventId,
        userId,
        guardUpdatedAt,
      ],
    })
  }
  return statements
}

function eventFieldsParams(state: SeriesEvent): {
  ruleType: string
  ruleParams: string | null
  fields: unknown[]
} {
  const serialized = serializeRule(state.rule)
  return {
    ruleType: serialized.ruleType,
    ruleParams: serialized.ruleParams,
    fields: [
      state.kind,
      state.title,
      state.note,
      state.categoryId,
      state.date,
      state.allDay ? 1 : 0,
      state.startTime,
      state.endTime,
      serialized.ruleType,
      serialized.ruleParams,
      state.remindMinutes,
      state.completedAt,
    ],
  }
}

async function loadEventRowById(
  db: Database,
  id: string,
  userId: string,
): Promise<EventRow | null> {
  const rows = await queryRaw<EventRow>(
    db,
    `SELECT * FROM events WHERE id = ? AND user_id = ?`,
    [id, userId],
  )
  return rows[0] ?? null
}

async function loadEventRowAnyUser(
  db: Database,
  id: string,
): Promise<EventRow | null> {
  const rows = await queryRaw<EventRow>(
    db,
    `SELECT * FROM events WHERE id = ?`,
    [id],
  )
  return rows[0] ?? null
}

async function loadOverrideRows(
  db: Database,
  eventId: string,
  userId: string,
): Promise<OverrideRow[]> {
  return queryRaw<OverrideRow>(
    db,
    `SELECT * FROM event_overrides
     WHERE event_id = ? AND user_id = ?
     ORDER BY occurrence_date ASC`,
    [eventId, userId],
  )
}

async function eventDtoById(
  db: Database,
  id: string,
  userId: string,
  ctx: CategoryContext,
): Promise<EventDto> {
  const row = await loadEventRowById(db, id, userId)
  if (!row) throw notFoundError()
  return toEventDto(row, ctx)
}

export async function createEvent(
  db: Database,
  userId: string,
  rawBody: unknown,
): Promise<{ event: EventDto }> {
  const parsed = parseWithSchema(createEventBodySchema, rawBody)
  const { id, saveId: inputSaveId, ...rest } = parsed
  const saveId = inputSaveId ?? newUuidV7()
  const input = parseWithSchema(eventInputSchema, rest)
  const rule = buildRuleFromInput(input)
  const serialized = serializeRule(rule)
  const existing = await loadEventRowAnyUser(db, id)
  if (existing) throw conflictError()
  const ctx = await loadCategoryContext(db, userId)
  const categoryId = resolveCategoryForWrite({ ctx, input })
  const timestamp = nowIso()
  const results = await batchRaw(db, [
    {
      sql: `INSERT INTO events (
          id, user_id, title, note, kind, category_id, date, all_day,
          start_time, end_time, tz, rule_type, rule_params,
          remind_minutes, save_id, created_at, updated_at
        )
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM events WHERE id = ?)
        RETURNING id`,
      params: [
        id,
        userId,
        input.title,
        input.note,
        input.kind,
        categoryId,
        input.date,
        input.allDay ? 1 : 0,
        input.startTime,
        input.endTime,
        DEFAULT_TZ,
        serialized.ruleType,
        serialized.ruleParams,
        input.remindMinutes,
        saveId,
        timestamp,
        timestamp,
        id,
      ],
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length === 0) throw conflictError()
  return { event: await eventDtoById(db, id, userId, ctx) }
}

function mapPlanRangeError(error: unknown): never {
  if (error instanceof RangeError) {
    if (error.message === '这条安排已经变了，刷新一下再改') {
      throw staleError()
    }
    throw invalidInput(error.message)
  }
  throw error
}

export async function updateEvent(
  db: Database,
  userId: string,
  eventId: string,
  rawBody: unknown,
): Promise<{ event: EventDto; newEvent?: EventDto }> {
  const body = parseWithSchema(patchEventBodySchema, rawBody)
  const newId = body.newId
  const MAX_RETRIES = 3

  for (let retry = 0; retry <= MAX_RETRIES; retry += 1) {
    const requestedRow = await loadEventRowById(db, eventId, userId)
    if (!requestedRow || requestedRow.deleted_at !== null) {
      throw notFoundError()
    }
    if (body.scope === 'after' && newId !== undefined) {
      const existingNew = await loadEventRowAnyUser(db, newId)
      if (existingNew) throw conflictError()
    }
    if (requestedRow.save_id !== body.baseSaveId) {
      throw staleError()
    }

    const targetRow = requestedRow
    const effectiveScope: 'one' | 'after' | 'all' = body.scope
    const targetRuleInfo = parseStoredRule(targetRow)
    if (effectiveScope !== 'all' && targetRuleInfo.rule.type === 'none') {
      throw invalidInput('不重复的日程只能用全部')
    }
    const overridesRows = await loadOverrideRows(db, targetRow.id, userId)

    const occurrenceDate = body.occurrenceDate
    if (
      !isActualOccurrence(targetRow, targetRuleInfo.rule, occurrenceDate) ||
      hasCancelOverride(overridesRows, occurrenceDate)
    ) {
      throw staleError()
    }

    const ctx = await loadCategoryContext(db, userId)
    const resolvedCategoryId = resolveCategoryForWrite({
      ctx,
      input: body.input,
      existingRow: targetRow,
      currentVisibleCategory: visibleRawCategory(
        targetRow,
        overridesRows,
        occurrenceDate,
      ),
    })
    const inputWithCategory: EventInput = {
      ...body.input,
      categoryId: resolvedCategoryId,
    }

    let plan: ReturnType<typeof planEventSeriesChange>
    try {
      plan = planEventSeriesChange({
        event: seriesEventFromRow(targetRow, targetRuleInfo.rule),
        overrides: seriesOverridesFromRows(overridesRows),
        scope: effectiveScope,
        occurrenceDate,
        input: inputWithCategory,
        normalizeCategory: (value) =>
          normalizeCategoryForRead(value, ctx),
      })
    } catch (error) {
      mapPlanRangeError(error)
    }

    const guardUpdatedAt = nextUpdatedAt(targetRow.updated_at)
    const oldFields = eventFieldsParams(plan.event).fields
    const newSaveId = body.saveId

    if (plan.scope === 'all' || plan.scope === 'one') {
      const isOne = plan.scope === 'one'
      const updateSql = isOne
        ? `UPDATE events SET save_id = ?, updated_at = ?
           WHERE id = ? AND user_id = ? AND deleted_at IS NULL
             AND updated_at = ?
           RETURNING id`
        : `UPDATE events SET
             kind = ?, title = ?, note = ?, category_id = ?, date = ?,
             all_day = ?, start_time = ?, end_time = ?, rule_type = ?,
             rule_params = ?, remind_minutes = ?, completed_at = ?,
             save_id = ?, updated_at = ?
           WHERE id = ? AND user_id = ? AND deleted_at IS NULL
             AND updated_at = ?
           RETURNING id`
      const updateParams = isOne
        ? [newSaveId, guardUpdatedAt, targetRow.id, userId, targetRow.updated_at]
        : [
            ...oldFields,
            newSaveId,
            guardUpdatedAt,
            targetRow.id,
            userId,
            targetRow.updated_at,
          ]
      const statements: RawBatchStatement[] = [
        { sql: updateSql, params: updateParams },
      ]
      if (isOne) {
        const desired = plan.overrides.find(
          (item) => item.occurrenceDate === occurrenceDate,
        )
        const existing = overridesRows.find(
          (item) => item.occurrence_date === occurrenceDate,
        )
        if (desired) {
          statements.push({
            sql: `INSERT INTO event_overrides (
                id, event_id, user_id, occurrence_date, action, patch,
                completed_at
              )
              SELECT ?, ?, ?, ?, ?, ?, ?
              WHERE ${guardEventSql()}
              ON CONFLICT(event_id, occurrence_date) DO UPDATE SET
                action = excluded.action,
                patch = excluded.patch,
                completed_at = excluded.completed_at`,
            params: [
              existing?.id ?? newUuidV7(),
              targetRow.id,
              userId,
              occurrenceDate,
              desired.action,
              JSON.stringify(desired.patch),
              desired.completedAt ?? null,
              targetRow.id,
              userId,
              guardUpdatedAt,
            ],
          })
        } else {
          statements.push({
            sql: `DELETE FROM event_overrides
              WHERE event_id = ? AND user_id = ? AND occurrence_date = ?
                AND ${guardEventSql()}`,
            params: [
              targetRow.id,
              userId,
              occurrenceDate,
              targetRow.id,
              userId,
              guardUpdatedAt,
            ],
          })
        }
      } else {
        statements.push(
          ...rewriteOverridesStatements({
            eventId: targetRow.id,
            userId,
            guardUpdatedAt,
            overrides: plan.overrides,
            oldRows: overridesRows,
          }),
        )
      }
      const results = await batchRaw(db, statements)
      const updatedRows = (results[0]?.results ?? []) as Array<{ id: string }>
      if (updatedRows.length === 0) continue
      return { event: await eventDtoById(db, targetRow.id, userId, ctx) }
    }

    // scope === 'after' 拆分
    if (!plan.newEvent || newId === undefined) throw staleError()
    const newCreatedAt = nowIso()
    const statements: RawBatchStatement[] = [
      {
        sql: `UPDATE events SET
            kind = ?, title = ?, note = ?, category_id = ?, date = ?,
            all_day = ?, start_time = ?, end_time = ?, rule_type = ?,
            rule_params = ?, remind_minutes = ?, completed_at = ?,
            save_id = ?, updated_at = ?
          WHERE id = ? AND user_id = ? AND deleted_at IS NULL
            AND updated_at = ?
          RETURNING id`,
        params: [
          ...oldFields,
          newSaveId,
          guardUpdatedAt,
          targetRow.id,
          userId,
          targetRow.updated_at,
        ],
      },
      ...rewriteOverridesStatements({
        eventId: targetRow.id,
        userId,
        guardUpdatedAt,
        overrides: plan.overrides,
        oldRows: overridesRows,
      }),
    ]
    const newEventInsertIndex = statements.length
    const newParams = (() => {
      const fields = plan.newEvent
      const serialized = serializeRule(fields.rule)
      return [
        newId,
        userId,
        fields.title,
        fields.note,
        fields.kind,
        fields.categoryId,
        fields.date,
        fields.allDay ? 1 : 0,
        fields.startTime,
        fields.endTime,
        DEFAULT_TZ,
        serialized.ruleType,
        serialized.ruleParams,
        fields.remindMinutes,
        fields.completedAt,
        newSaveId,
        newCreatedAt,
        guardUpdatedAt,
        targetRow.id,
        userId,
        guardUpdatedAt,
      ]
    })()
    statements.push({
      sql: `INSERT INTO events (
          id, user_id, title, note, kind, category_id, date, all_day,
          start_time, end_time, tz, rule_type, rule_params,
          remind_minutes, completed_at, save_id, created_at, updated_at
        )
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE ${guardEventSql()}
        RETURNING id`,
      params: newParams,
    })
    const newOverrides = plan.newOverrides ?? []
    if (newOverrides.length > 0) {
      const records = newOverrides.map((override) => ({
        id: newUuidV7(),
        occurrenceDate: override.occurrenceDate,
        action: override.action,
        patch: JSON.stringify(override.patch),
        completedAt: override.completedAt ?? null,
      }))
      statements.push({
        sql: `INSERT INTO event_overrides (
            id, event_id, user_id, occurrence_date, action, patch, completed_at
          )
          SELECT
            json_extract(value, '$.id'),
            ?, ?,
            json_extract(value, '$.occurrenceDate'),
            json_extract(value, '$.action'),
            json_extract(value, '$.patch'),
            json_extract(value, '$.completedAt')
          FROM json_each(?)
          WHERE EXISTS (
            SELECT 1 FROM events
            WHERE id = ? AND user_id = ? AND updated_at = ?
              AND deleted_at IS NULL
          )`,
        params: [
          newId,
          userId,
          JSON.stringify(records),
          newId,
          userId,
          guardUpdatedAt,
        ],
      })
    }

    let results
    try {
      results = await batchRaw(db, statements)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (message.includes('UNIQUE constraint failed')) {
        throw conflictError()
      }
      throw error
    }
    const oldUpdatedRows = (results[0]?.results ?? []) as Array<{ id: string }>
    if (oldUpdatedRows.length === 0) continue
    const newRows = (results[newEventInsertIndex]?.results ?? []) as Array<{
      id: string
    }>
    if (newRows.length === 0) {
      const existingNew = await loadEventRowAnyUser(db, newId)
      if (existingNew) throw conflictError()
      throw staleError()
    }
    return {
      event: await eventDtoById(db, targetRow.id, userId, ctx),
      newEvent: await eventDtoById(db, newId, userId, ctx),
    }
  }
  throw staleError()
}

export async function deleteEvent(
  db: Database,
  userId: string,
  eventId: string,
  query: { scope?: string; occurrenceDate?: string },
): Promise<{
  scope: 'one' | 'after' | 'all'
  previousRrule?: string
  previousSaveId: string
  saveId: string
}> {
  const scope = query.scope
  if (scope !== 'one' && scope !== 'after' && scope !== 'all') {
    throw invalidInput('范围只能是只这一次、这次和以后或全部')
  }
  let occurrenceDate: string | null = null
  if (scope !== 'all') {
    const parsed = eventDateSchema.safeParse(query.occurrenceDate)
    if (!parsed.success) throw invalidInput('日期不对，请重新选一天')
    occurrenceDate = parsed.data
  }
  const row = await loadEventRowById(db, eventId, userId)
  if (!row || row.deleted_at !== null) throw notFoundError()
  const previousSaveId = row.save_id
  const saveId = newUuidV7()
  const ruleInfo = parseStoredRule(row)
  const overridesRows = await loadOverrideRows(db, row.id, userId)

  let actualScope: 'one' | 'after' | 'all' = scope
  let previousRrule: string | undefined
  if (scope !== 'all') {
    if (occurrenceDate === null) throw invalidInput('日期不对，请重新选一天')
    if (ruleInfo.rule.type === 'none') {
      if (occurrenceDate !== row.date) throw staleError()
      actualScope = 'all'
    } else {
      if (
        !isActualOccurrence(row, ruleInfo.rule, occurrenceDate) ||
        hasCancelOverride(overridesRows, occurrenceDate)
      ) {
        throw staleError()
      }
      const ordinal = (() => {
        try {
          return occurrenceNumber(
            row.date,
            ruleInfo.rule,
            occurrenceDate,
          )
        } catch {
          return null
        }
      })()
      if (ordinal === null) throw staleError()
      if (ordinal === 1 && scope === 'after') {
        actualScope = 'all'
      } else {
        actualScope = scope
        previousRrule =
          ruleInfo.rule.type === 'rrule' ? ruleInfo.rule.rrule : undefined
      }
    }
  }

  if (actualScope === 'all') {
    const timestamp = nowIso()
    const newTs = nextUpdatedAt(row.updated_at)
    const results = await batchRaw(db, [
      {
        sql: `UPDATE events SET deleted_at = ?, save_id = ?, updated_at = ?
          WHERE id = ? AND user_id = ? AND deleted_at IS NULL
            AND updated_at = ?
          RETURNING id`,
        params: [
          timestamp,
          saveId,
          newTs,
          row.id,
          userId,
          row.updated_at,
        ],
      },
    ])
    const rows = (results[0]?.results ?? []) as Array<{ id: string }>
    if (rows.length === 0) throw staleError()
    return { scope: 'all', previousSaveId, saveId }
  }

  const newTs = nextUpdatedAt(row.updated_at)
  if (actualScope === 'one') {
    if (occurrenceDate === null) throw staleError()
    const results = await batchRaw(db, [
      {
        sql: `UPDATE events SET save_id = ?, updated_at = ?
          WHERE id = ? AND user_id = ? AND deleted_at IS NULL
            AND updated_at = ?
          RETURNING id`,
        params: [saveId, newTs, row.id, userId, row.updated_at],
      },
      {
        sql: `INSERT INTO event_overrides (
            id, event_id, user_id, occurrence_date, action, patch,
            completed_at
          )
          SELECT ?, ?, ?, ?, 'cancel', '{}', NULL
          WHERE ${guardEventSql()}
          ON CONFLICT(event_id, occurrence_date) DO UPDATE SET
            action = 'cancel'`,
        params: [
          newUuidV7(),
          row.id,
          userId,
          occurrenceDate,
          row.id,
          userId,
          newTs,
        ],
      },
    ])
    const rows = (results[0]?.results ?? []) as Array<{ id: string }>
    if (rows.length === 0) throw staleError()
    return { scope: 'one', previousSaveId, saveId }
  }

  // actualScope === 'after'
  if (occurrenceDate === null) throw staleError()
  let split
  try {
    split = splitRecurrence(row.date, ruleInfo.rule, occurrenceDate)
  } catch {
    throw staleError()
  }
  if (!split.before) {
    const timestamp = nowIso()
    const results = await batchRaw(db, [
      {
        sql: `UPDATE events SET deleted_at = ?, save_id = ?, updated_at = ?
          WHERE id = ? AND user_id = ? AND deleted_at IS NULL
            AND updated_at = ?
          RETURNING id`,
        params: [
          timestamp,
          saveId,
          newTs,
          row.id,
          userId,
          row.updated_at,
        ],
      },
    ])
    const rows = (results[0]?.results ?? []) as Array<{ id: string }>
    if (rows.length === 0) throw staleError()
    return { scope: 'all', previousSaveId, saveId }
  }
  const beforeSerialized = serializeRule(split.before.rule)
  const results = await batchRaw(db, [
    {
      sql: `UPDATE events SET rule_type = ?, rule_params = ?, save_id = ?,
          updated_at = ?
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL
          AND updated_at = ?
        RETURNING id`,
      params: [
        beforeSerialized.ruleType,
        beforeSerialized.ruleParams,
        saveId,
        newTs,
        row.id,
        userId,
        row.updated_at,
      ],
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length === 0) throw staleError()
  return { scope: 'after', previousRrule, previousSaveId, saveId }
}

export async function restoreEvent(
  db: Database,
  userId: string,
  eventId: string,
  rawBody: unknown,
): Promise<{
  event: EventDto
  previousSaveId: string
  saveId: string
}> {
  const body = parseWithSchema(restoreBodySchema, rawBody)
  const row = await loadEventRowById(db, eventId, userId)
  if (!row) throw notFoundError()
  const previousSaveId = row.save_id
  const saveId = newUuidV7()
  const ctx = await loadCategoryContext(db, userId)

  if (body.scope === 'all') {
    const newTs = nextUpdatedAt(row.updated_at)
    const results = await batchRaw(db, [
      {
        sql: `UPDATE events SET deleted_at = NULL, save_id = ?, updated_at = ?
          WHERE id = ? AND user_id = ? AND updated_at = ?
          RETURNING id`,
        params: [saveId, newTs, row.id, userId, row.updated_at],
      },
    ])
    const rows = (results[0]?.results ?? []) as Array<{ id: string }>
    if (rows.length === 0) throw staleError()
    return {
      event: await eventDtoById(db, row.id, userId, ctx),
      previousSaveId,
      saveId,
    }
  }

  if (row.deleted_at !== null) throw staleError()

  if (body.scope === 'one') {
    const overrideRows = await queryRaw<OverrideRow>(
      db,
      `SELECT * FROM event_overrides
       WHERE event_id = ? AND user_id = ? AND occurrence_date = ?`,
      [row.id, userId, body.occurrenceDate],
    )
    const override = overrideRows[0]
    if (!override) {
      throw new ApiError(
        404,
        ERROR_CODES.NOT_FOUND,
        '找不到这条取消记录',
      )
    }
    if (override.action !== 'cancel') {
      return {
        event: await eventDtoById(db, row.id, userId, ctx),
        previousSaveId,
        saveId: previousSaveId,
      }
    }
    const patch = parsePatchForPlan(override.patch)
    const shouldDelete =
      Object.keys(patch).length === 0 && override.completed_at === null
    const newTs = nextUpdatedAt(row.updated_at)
    const statements: RawBatchStatement[] = [
      {
        sql: `UPDATE events SET save_id = ?, updated_at = ?
          WHERE id = ? AND user_id = ? AND deleted_at IS NULL
            AND updated_at = ?
          RETURNING id`,
        params: [saveId, newTs, row.id, userId, row.updated_at],
      },
    ]
    if (shouldDelete) {
      statements.push({
        sql: `DELETE FROM event_overrides
          WHERE id = ? AND event_id = ? AND user_id = ?
            AND ${guardEventSql()}`,
        params: [override.id, row.id, userId, row.id, userId, newTs],
      })
    } else {
      statements.push({
        sql: `UPDATE event_overrides SET action = 'modify'
          WHERE id = ? AND event_id = ? AND user_id = ?
            AND ${guardEventSql()}`,
        params: [override.id, row.id, userId, row.id, userId, newTs],
      })
    }
    const results = await batchRaw(db, statements)
    const rows = (results[0]?.results ?? []) as Array<{ id: string }>
    if (rows.length === 0) throw staleError()
    return {
      event: await eventDtoById(db, row.id, userId, ctx),
      previousSaveId,
      saveId,
    }
  }

  // scope === 'after'
  try {
    parseRule(row.date, body.rrule)
  } catch (error) {
    if (error instanceof RangeError) throw invalidInput(error.message)
    throw invalidInput('重复规则不对')
  }
  const serialized = serializeRule({ type: 'rrule', rrule: body.rrule })
  const newTs = nextUpdatedAt(row.updated_at)
  const results = await batchRaw(db, [
    {
      sql: `UPDATE events SET rule_type = ?, rule_params = ?, save_id = ?,
          updated_at = ?
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL
          AND updated_at = ?
        RETURNING id`,
      params: [
        serialized.ruleType,
        serialized.ruleParams,
        saveId,
        newTs,
        row.id,
        userId,
        row.updated_at,
      ],
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length === 0) throw staleError()
  return {
    event: await eventDtoById(db, row.id, userId, ctx),
    previousSaveId,
    saveId,
  }
}

export async function setEventCompletion(
  db: Database,
  userId: string,
  eventId: string,
  rawBody: unknown,
): Promise<{ event: EventDto }> {
  const body = parseWithSchema(completionBodySchema, rawBody)
  const row = await loadEventRowById(db, eventId, userId)
  if (!row || row.deleted_at !== null) throw notFoundError()
  const ruleInfo = parseStoredRule(row)
  const ctx = await loadCategoryContext(db, userId)
  const timestamp = nowIso()

  if (ruleInfo.rule.type === 'none') {
    if (body.occurrenceDate !== row.date) throw staleError()
    if (body.completed) {
      if (row.completed_at !== null) {
        return { event: toEventDto(row, ctx) }
      }
      const newTs = nextUpdatedAt(row.updated_at)
      const results = await batchRaw(db, [
        {
          sql: `UPDATE events SET completed_at = ?, updated_at = ?
            WHERE id = ? AND user_id = ? AND deleted_at IS NULL
              AND updated_at = ? AND completed_at IS NULL
            RETURNING id`,
          params: [timestamp, newTs, row.id, userId, row.updated_at],
        },
      ])
      const rows = (results[0]?.results ?? []) as Array<{ id: string }>
      if (rows.length === 0) throw staleError()
      return { event: await eventDtoById(db, row.id, userId, ctx) }
    }
    if (row.completed_at === null) {
      return { event: toEventDto(row, ctx) }
    }
    const newTs = nextUpdatedAt(row.updated_at)
    const results = await batchRaw(db, [
      {
        sql: `UPDATE events SET completed_at = NULL, updated_at = ?
          WHERE id = ? AND user_id = ? AND deleted_at IS NULL
            AND updated_at = ? AND completed_at IS NOT NULL
          RETURNING id`,
        params: [newTs, row.id, userId, row.updated_at],
      },
    ])
    const rows = (results[0]?.results ?? []) as Array<{ id: string }>
    if (rows.length === 0) throw staleError()
    return { event: await eventDtoById(db, row.id, userId, ctx) }
  }

  if (!isActualOccurrence(row, ruleInfo.rule, body.occurrenceDate)) {
    throw staleError()
  }
  const overrideRows = await loadOverrideRows(db, row.id, userId)
  const existing = overrideRows.find(
    (item) => item.occurrence_date === body.occurrenceDate,
  )
  if (existing?.action === 'cancel') throw staleError()

  if (body.completed) {
    if (
      existing &&
      existing.action === 'modify' &&
      existing.completed_at !== null
    ) {
      return { event: toEventDto(row, ctx) }
    }
    const newTs = nextUpdatedAt(row.updated_at)
    const results = await batchRaw(db, [
      {
        sql: `UPDATE events SET updated_at = ?
          WHERE id = ? AND user_id = ? AND deleted_at IS NULL
            AND updated_at = ?
          RETURNING id`,
        params: [newTs, row.id, userId, row.updated_at],
      },
      {
        sql: `INSERT INTO event_overrides (
            id, event_id, user_id, occurrence_date, action, patch,
            completed_at
          )
          SELECT ?, ?, ?, ?, 'modify', '{}', ?
          WHERE ${guardEventSql()}
          ON CONFLICT(event_id, occurrence_date) DO UPDATE SET
            action = 'modify',
            completed_at = COALESCE(
              event_overrides.completed_at, excluded.completed_at
            )`,
        params: [
          existing?.id ?? newUuidV7(),
          row.id,
          userId,
          body.occurrenceDate,
          timestamp,
          row.id,
          userId,
          newTs,
        ],
      },
    ])
    const rows = (results[0]?.results ?? []) as Array<{ id: string }>
    if (rows.length === 0) throw staleError()
    return { event: await eventDtoById(db, row.id, userId, ctx) }
  }

  if (
    !existing ||
    existing.action !== 'modify' ||
    existing.completed_at === null
  ) {
    return { event: toEventDto(row, ctx) }
  }
  const patch = parsePatchForPlan(existing.patch)
  const shouldDelete = Object.keys(patch).length === 0
  const newTs = nextUpdatedAt(row.updated_at)
  const statements: RawBatchStatement[] = [
    {
      sql: `UPDATE events SET updated_at = ?
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL
          AND updated_at = ?
        RETURNING id`,
      params: [newTs, row.id, userId, row.updated_at],
    },
  ]
  if (shouldDelete) {
    statements.push({
      sql: `DELETE FROM event_overrides
        WHERE id = ? AND event_id = ? AND user_id = ?
          AND ${guardEventSql()}`,
      params: [existing.id, row.id, userId, row.id, userId, newTs],
    })
  } else {
    statements.push({
      sql: `UPDATE event_overrides SET completed_at = NULL
        WHERE id = ? AND event_id = ? AND user_id = ?
          AND ${guardEventSql()}`,
      params: [existing.id, row.id, userId, row.id, userId, newTs],
    })
  }
  const results = await batchRaw(db, statements)
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length === 0) throw staleError()
  return { event: await eventDtoById(db, row.id, userId, ctx) }
}
