// 月经记录的业务逻辑：周期、每日记录、自定义症状。
// 所有函数都分开收「归谁的」(ownerId) 和「谁在改」(actorId)，不假定两者相同；
// 日志和异常里不输出日期、流量、心情、症状、备注等记录内容。
import { z } from 'zod'
import {
  CUSTOM_SYMPTOM_LIMIT_MESSAGE,
  CUSTOM_SYMPTOM_MAX_COUNT,
  END_BEFORE_START_MESSAGE,
  FUTURE_DATE_MESSAGE,
  ID_TAKEN_MESSAGE,
  OVERLAP_MESSAGE,
  PERIOD_LOG_MAX_RANGE_DAYS,
  PROTECTION_VALUES,
  customSymptomCreateSchema,
  duplicateCustomSymptomMessage,
  isBuiltinSymptomKey,
  isValidPeriodDate,
  normalizeProtection,
  normalizeSymptoms,
  periodCycleCreateSchema,
  periodCyclePatchSchema,
  periodLogPatchSchema,
  type CustomSymptomDto,
  type PeriodCycleDto,
  type PeriodLogDto,
  type PeriodProtection,
} from '../../shared/schemas/index.ts'
import { parseDateParts } from '../../shared/logic/dateTime.ts'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { nowIso } from '../platform/clock.ts'
import { batchRaw, queryRaw, type Database } from '../platform/db.ts'
import { newUuidV7 } from '../platform/id.ts'
import { assertTodayOnEarth } from './makeup.ts'

const NOT_FOUND_MESSAGE = '找不到这条记录'
const BAD_DATE_MESSAGE = '日期不对，请重新选一天'
const PROTECTION_NEEDS_HAD_MESSAGE = '房事不是「有」时不能填保护措施'

function invalidInput(message: string): ApiError {
  return new ApiError(400, ERROR_CODES.INVALID_INPUT, message)
}

function conflictError(message: string): ApiError {
  return new ApiError(409, ERROR_CODES.INVALID_INPUT, message)
}

function notFoundError(): ApiError {
  return new ApiError(404, ERROR_CODES.NOT_FOUND, NOT_FOUND_MESSAGE)
}

function serverError(): ApiError {
  return new ApiError(500, ERROR_CODES.INTERNAL, '服务器开小差了，请稍后再试')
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

interface CycleRow {
  id: string
  owner_user_id: string
  start_date: string
  end_date: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
}

interface SymptomRow {
  id: string
  user_id: string
  name: string
  created_at: string
  deleted_at: string | null
}

interface LogRow {
  id: string
  owner_user_id: string
  date: string
  flow: string | null
  mood: string | null
  symptoms: string
  discharge: string | null
  intimacy: string | null
  protection: string
  note: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
}

function cycleDto(row: CycleRow): PeriodCycleDto {
  return {
    id: row.id,
    startDate: row.start_date,
    endDate: row.end_date,
  }
}

function symptomDto(row: SymptomRow): CustomSymptomDto {
  return {
    id: row.id,
    name: row.name,
    deleted: row.deleted_at !== null,
  }
}

function parseJsonStringArray(raw: string | null): string[] {
  if (raw === null) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string')
  } catch {
    return []
  }
}

function parseProtectionArray(raw: string | null): PeriodProtection[] {
  const values = parseJsonStringArray(raw).filter(
    (item): item is PeriodProtection =>
      (PROTECTION_VALUES as readonly string[]).includes(item),
  )
  return normalizeProtection(values)
}

function emptyLogDto(date: string): PeriodLogDto {
  return {
    date,
    flow: null,
    mood: null,
    symptoms: [],
    discharge: null,
    intimacy: null,
    protection: [],
    note: null,
  }
}

function logDtoFromRow(row: LogRow): PeriodLogDto {
  const flow = row.flow as PeriodLogDto['flow']
  const mood = row.mood as PeriodLogDto['mood']
  const discharge = row.discharge as PeriodLogDto['discharge']
  const intimacy = row.intimacy as PeriodLogDto['intimacy']
  return {
    date: row.date,
    flow: flow ?? null,
    mood: mood ?? null,
    symptoms: normalizeSymptoms(parseJsonStringArray(row.symptoms)),
    discharge: discharge ?? null,
    intimacy: intimacy ?? null,
    protection: parseProtectionArray(row.protection),
    note: row.note ?? null,
  }
}

function resultRows<T>(result: { results?: unknown[] } | undefined): T[] {
  return (result?.results ?? []) as T[]
}

async function loadCycleRow(
  db: Database,
  ownerId: string,
  cycleId: string,
): Promise<CycleRow | null> {
  const rows = await queryRaw<CycleRow>(
    db,
    `SELECT * FROM period_cycles
      WHERE id = ? AND owner_user_id = ?`,
    [cycleId, ownerId],
  )
  return rows[0] ?? null
}

async function loadCycleRowAnyUser(
  db: Database,
  cycleId: string,
): Promise<CycleRow | null> {
  const rows = await queryRaw<CycleRow>(
    db,
    `SELECT * FROM period_cycles WHERE id = ?`,
    [cycleId],
  )
  return rows[0] ?? null
}

async function loadSymptomRow(
  db: Database,
  ownerId: string,
  symptomId: string,
): Promise<SymptomRow | null> {
  const rows = await queryRaw<SymptomRow>(
    db,
    `SELECT * FROM custom_symptoms WHERE id = ? AND user_id = ?`,
    [symptomId, ownerId],
  )
  return rows[0] ?? null
}

async function loadSymptomRowAnyUser(
  db: Database,
  symptomId: string,
): Promise<SymptomRow | null> {
  const rows = await queryRaw<SymptomRow>(
    db,
    `SELECT * FROM custom_symptoms WHERE id = ?`,
    [symptomId],
  )
  return rows[0] ?? null
}

/**
 * 周期重叠判断的 SQL 片段（只看同一个人没删除的其它周期）：
 * - 同一天开始；
 * - 新的开始落在别人的开始到结束之间（头尾都算）；
 * - 有结束的，结束不早于下一次开始；
 * - 别人还没有结束日、但开始更早的，不算重叠。
 * 参数顺序：ownerId, 排除的 id, 开始, 开始, 开始, 结束, 开始, 结束。
 */
const OVERLAP_SUBQUERY = `EXISTS (
  SELECT 1 FROM period_cycles other
   WHERE other.owner_user_id = ?
     AND other.deleted_at IS NULL
     AND other.id <> ?
     AND (
       other.start_date = ?
       OR (
         other.end_date IS NOT NULL
         AND other.start_date <= ?
         AND ? <= other.end_date
       )
       OR (
         ? IS NOT NULL
         AND other.start_date > ?
         AND other.start_date <= ?
       )
     )
)`

function overlapParams(
  ownerId: string,
  excludeId: string,
  startDate: string,
  endDate: string | null,
): unknown[] {
  return [
    ownerId,
    excludeId,
    startDate,
    startDate,
    startDate,
    endDate,
    startDate,
    endDate,
  ]
}

/** 列表：没删除的周期从早到晚；症状包含已删除的，旧记录还要显示名字。 */
export async function listPeriod(
  db: Database,
  ownerId: string,
  actorId: string,
): Promise<{ cycles: PeriodCycleDto[]; symptoms: CustomSymptomDto[] }> {
  void actorId
  const cycles = await queryRaw<CycleRow>(
    db,
    `SELECT * FROM period_cycles
      WHERE owner_user_id = ? AND deleted_at IS NULL
      ORDER BY start_date ASC, id ASC`,
    [ownerId],
  )
  const symptoms = await queryRaw<SymptomRow>(
    db,
    `SELECT * FROM custom_symptoms
      WHERE user_id = ?
      ORDER BY created_at ASC, rowid ASC`,
    [ownerId],
  )
  return {
    cycles: cycles.map(cycleDto),
    symptoms: symptoms.map(symptomDto),
  }
}

/** 新建周期：同一个 id 重发回已有的那条；日期和重叠在写入那条 SQL 里把关。 */
export async function createCycle(
  db: Database,
  ownerId: string,
  actorId: string,
  rawBody: unknown,
): Promise<{ cycle: PeriodCycleDto; created: boolean }> {
  const input = parseWithSchema(periodCycleCreateSchema, rawBody)
  assertTodayOnEarth(input.today)
  const startDate = input.startDate
  const endDate = input.endDate ?? null
  if (startDate > input.today) throw invalidInput(FUTURE_DATE_MESSAGE)
  if (endDate !== null && endDate > input.today) {
    throw invalidInput(FUTURE_DATE_MESSAGE)
  }
  if (endDate !== null && endDate < startDate) {
    throw invalidInput(END_BEFORE_START_MESSAGE)
  }

  const existingById = await loadCycleRowAnyUser(db, input.id)
  if (existingById) {
    if (
      existingById.owner_user_id === ownerId &&
      existingById.deleted_at === null
    ) {
      return { cycle: cycleDto(existingById), created: false }
    }
    throw conflictError(ID_TAKEN_MESSAGE)
  }

  const timestamp = nowIso()
  let results: Awaited<ReturnType<typeof batchRaw>>
  try {
    results = await batchRaw(db, [
      {
        sql: `INSERT INTO period_cycles (
            id, owner_user_id, start_date, end_date, updated_by,
            created_at, updated_at
          )
          SELECT ?, ?, ?, ?, ?, ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM period_cycles WHERE id = ?)
            AND NOT ${OVERLAP_SUBQUERY}
          RETURNING *`,
        params: [
          input.id,
          ownerId,
          startDate,
          endDate,
          actorId,
          timestamp,
          timestamp,
          input.id,
          ...overlapParams(ownerId, input.id, startDate, endDate),
        ],
      },
    ])
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message.includes('UNIQUE constraint failed')) {
      const raced = await loadCycleRowAnyUser(db, input.id)
      if (raced) {
        if (raced.owner_user_id === ownerId && raced.deleted_at === null) {
          return { cycle: cycleDto(raced), created: false }
        }
        throw conflictError(ID_TAKEN_MESSAGE)
      }
    }
    throw error
  }
  const rows = resultRows<CycleRow>(results[0])
  if (rows.length === 0) {
    const raced = await loadCycleRowAnyUser(db, input.id)
    if (raced) {
      if (raced.owner_user_id === ownerId && raced.deleted_at === null) {
        return { cycle: cycleDto(raced), created: false }
      }
      throw conflictError(ID_TAKEN_MESSAGE)
    }
    throw conflictError(OVERLAP_MESSAGE)
  }
  return { cycle: cycleDto(rows[0] as CycleRow), created: true }
}

/** 修改周期：只改带了的字段；别人的、删掉的、没有的一律 404。 */
export async function updateCycle(
  db: Database,
  ownerId: string,
  actorId: string,
  cycleId: string,
  rawBody: unknown,
): Promise<{ cycle: PeriodCycleDto }> {
  const input = parseWithSchema(periodCyclePatchSchema, rawBody)
  assertTodayOnEarth(input.today)
  const existing = await loadCycleRow(db, ownerId, cycleId)
  if (!existing || existing.deleted_at !== null) throw notFoundError()
  const startDate = input.startDate ?? existing.start_date
  const endDate =
    input.endDate !== undefined ? input.endDate : existing.end_date
  if (startDate > input.today) throw invalidInput(FUTURE_DATE_MESSAGE)
  if (endDate !== null && endDate > input.today) {
    throw invalidInput(FUTURE_DATE_MESSAGE)
  }
  if (endDate !== null && endDate < startDate) {
    throw invalidInput(END_BEFORE_START_MESSAGE)
  }
  const timestamp = nowIso()
  const results = await batchRaw(db, [
    {
      sql: `UPDATE period_cycles
        SET start_date = ?, end_date = ?, updated_by = ?, updated_at = ?
        WHERE id = ? AND owner_user_id = ? AND deleted_at IS NULL
          AND NOT ${OVERLAP_SUBQUERY}
        RETURNING *`,
      params: [
        startDate,
        endDate,
        actorId,
        timestamp,
        cycleId,
        ownerId,
        ...overlapParams(ownerId, cycleId, startDate, endDate),
      ],
    },
  ])
  const rows = resultRows<CycleRow>(results[0])
  if (rows.length === 0) {
    const current = await loadCycleRow(db, ownerId, cycleId)
    if (!current || current.deleted_at !== null) throw notFoundError()
    throw conflictError(OVERLAP_MESSAGE)
  }
  return { cycle: cycleDto(rows[0] as CycleRow) }
}

/** 软删除周期：每日记录一条不动。 */
export async function deleteCycle(
  db: Database,
  ownerId: string,
  actorId: string,
  cycleId: string,
): Promise<{ ok: true }> {
  const timestamp = nowIso()
  const results = await batchRaw(db, [
    {
      sql: `UPDATE period_cycles
        SET deleted_at = ?, updated_at = ?, updated_by = ?
        WHERE id = ? AND owner_user_id = ? AND deleted_at IS NULL
        RETURNING id`,
      params: [timestamp, timestamp, actorId, cycleId, ownerId],
    },
  ])
  if (resultRows<{ id: string }>(results[0]).length === 0) {
    throw notFoundError()
  }
  return { ok: true }
}

/** 撤销周期删除：没删除的再撤一次照旧成功；和现有周期重叠时 409 且不写。 */
export async function restoreCycle(
  db: Database,
  ownerId: string,
  actorId: string,
  cycleId: string,
): Promise<{ cycle: PeriodCycleDto }> {
  const existing = await loadCycleRow(db, ownerId, cycleId)
  if (!existing) throw notFoundError()
  if (existing.deleted_at === null) {
    return { cycle: cycleDto(existing) }
  }
  const timestamp = nowIso()
  const results = await batchRaw(db, [
    {
      sql: `UPDATE period_cycles
        SET deleted_at = NULL, updated_by = ?, updated_at = ?
        WHERE id = ? AND owner_user_id = ? AND deleted_at IS NOT NULL
          AND NOT ${OVERLAP_SUBQUERY}
        RETURNING *`,
      params: [
        actorId,
        timestamp,
        cycleId,
        ownerId,
        ...overlapParams(
          ownerId,
          cycleId,
          existing.start_date,
          existing.end_date,
        ),
      ],
    },
  ])
  const rows = resultRows<CycleRow>(results[0])
  if (rows.length > 0) {
    return { cycle: cycleDto(rows[0] as CycleRow) }
  }
  const current = await loadCycleRow(db, ownerId, cycleId)
  if (!current) throw notFoundError()
  if (current.deleted_at === null) {
    return { cycle: cycleDto(current) }
  }
  throw conflictError(OVERLAP_MESSAGE)
}

function dateDiffInclusive(from: string, to: string): number {
  const fromParts = parseDateParts(from)
  const toParts = parseDateParts(to)
  if (!fromParts || !toParts) return 0
  const fromMs = Date.UTC(
    fromParts.year,
    fromParts.month - 1,
    fromParts.day,
  )
  const toMs = Date.UTC(toParts.year, toParts.month - 1, toParts.day)
  return Math.round((toMs - fromMs) / 86_400_000) + 1
}

/** 查询一段日期（头尾都算）的每日记录，最多 400 天。 */
export async function listDailyLogs(
  db: Database,
  ownerId: string,
  actorId: string,
  rawFrom: unknown,
  rawTo: unknown,
): Promise<{ logs: PeriodLogDto[] }> {
  void actorId
  if (typeof rawFrom !== 'string' || typeof rawTo !== 'string') {
    throw invalidInput(BAD_DATE_MESSAGE)
  }
  const from = rawFrom
  const to = rawTo
  if (!isValidPeriodDate(from) || !isValidPeriodDate(to)) {
    throw invalidInput(BAD_DATE_MESSAGE)
  }
  if (to < from) {
    throw invalidInput('结束日期不能早于开始日期')
  }
  if (dateDiffInclusive(from, to) > PERIOD_LOG_MAX_RANGE_DAYS) {
    throw invalidInput(`一次最多查 ${PERIOD_LOG_MAX_RANGE_DAYS} 天`)
  }
  const rows = await queryRaw<LogRow>(
    db,
    `SELECT * FROM daily_logs
      WHERE owner_user_id = ? AND date >= ? AND date <= ?
      ORDER BY date ASC`,
    [ownerId, from, to],
  )
  return { logs: rows.map(logDtoFromRow) }
}

interface CustomSymptomCheckRow {
  id: string
  deleted_at: string | null
}

function validateSymptomList(
  symptoms: readonly string[],
  existingSymptoms: readonly string[],
  ownedCustom: Map<string, CustomSymptomCheckRow>,
): string[] {
  for (const key of symptoms) {
    if (isBuiltinSymptomKey(key)) continue
    if (!key.startsWith('custom:')) {
      throw invalidInput('症状不对')
    }
    const id = key.slice('custom:'.length)
    if (id.length === 0) throw invalidInput('症状不对')
    const row = ownedCustom.get(id)
    if (!row) throw invalidInput('症状不对')
    if (row.deleted_at !== null) {
      const alreadyThere = existingSymptoms.includes(key)
      if (!alreadyThere) {
        throw invalidInput('这个症状已经删掉了')
      }
    }
  }
  return normalizeSymptoms(symptoms)
}

/** 只改这一天带了的几项；一条 SQL 合并，两台手机同时改不同的两样也都在。 */
export async function updateDailyLog(
  db: Database,
  ownerId: string,
  actorId: string,
  date: string,
  rawBody: unknown,
): Promise<{ log: PeriodLogDto }> {
  const input = parseWithSchema(periodLogPatchSchema, rawBody)
  assertTodayOnEarth(input.today)
  if (!isValidPeriodDate(date)) throw invalidInput(BAD_DATE_MESSAGE)
  if (date > input.today) throw invalidInput(FUTURE_DATE_MESSAGE)

  const existingRows = await queryRaw<LogRow>(
    db,
    `SELECT * FROM daily_logs WHERE owner_user_id = ? AND date = ?`,
    [ownerId, date],
  )
  const existing = existingRows[0] ?? null
  const existingSymptoms = existing
    ? parseJsonStringArray(existing.symptoms)
    : []
  const existingIntimacy = existing?.intimacy ?? null

  const hasFlow = input.flow !== undefined
  const hasMood = input.mood !== undefined
  const hasSymptoms = input.symptoms !== undefined
  const hasDischarge = input.discharge !== undefined
  const hasIntimacy = input.intimacy !== undefined
  const hasProtection = input.protection !== undefined
  const hasNote = input.note !== undefined

  let symptomsJson = '[]'
  if (hasSymptoms) {
    const rawSymptoms = input.symptoms ?? []
    const customIds = rawSymptoms
      .filter((key) => key.startsWith('custom:'))
      .map((key) => key.slice('custom:'.length))
      .filter((id) => id.length > 0)
    const ownedCustom = new Map<string, CustomSymptomCheckRow>()
    if (customIds.length > 0) {
      const uniqueIds = [...new Set(customIds)]
      const placeholders = uniqueIds.map(() => '?').join(', ')
      const rows = await queryRaw<CustomSymptomCheckRow>(
        db,
        `SELECT id, deleted_at FROM custom_symptoms
          WHERE user_id = ? AND id IN (${placeholders})`,
        [ownerId, ...uniqueIds],
      )
      for (const row of rows) ownedCustom.set(row.id, row)
    }
    const normalized = validateSymptomList(
      rawSymptoms,
      existingSymptoms,
      ownedCustom,
    )
    symptomsJson = JSON.stringify(normalized)
  }

  const effectiveIntimacy = hasIntimacy
    ? input.intimacy
    : existingIntimacy
  const protectionValue = hasProtection
    ? (input.protection ?? [])
    : undefined
  if (
    protectionValue !== undefined &&
    protectionValue.length > 0 &&
    effectiveIntimacy !== 'had'
  ) {
    throw invalidInput(PROTECTION_NEEDS_HAD_MESSAGE)
  }

  const flowValue = hasFlow ? (input.flow ?? null) : null
  const moodValue = hasMood ? (input.mood ?? null) : null
  const dischargeValue = hasDischarge ? (input.discharge ?? null) : null
  const intimacyValue = hasIntimacy ? (input.intimacy ?? null) : null
  const protectionJson = protectionValue
    ? JSON.stringify(protectionValue)
    : '[]'
  const noteValue = hasNote ? (input.note ?? null) : null

  const timestamp = nowIso()
  const results = await batchRaw(db, [
    {
      sql: `INSERT INTO daily_logs (
          id, owner_user_id, date, flow, mood, symptoms, discharge,
          intimacy, protection, note, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_user_id, date) DO UPDATE SET
          flow = CASE WHEN ? = 1 THEN excluded.flow ELSE daily_logs.flow END,
          mood = CASE WHEN ? = 1 THEN excluded.mood ELSE daily_logs.mood END,
          symptoms = CASE WHEN ? = 1 THEN excluded.symptoms ELSE daily_logs.symptoms END,
          discharge = CASE WHEN ? = 1 THEN excluded.discharge ELSE daily_logs.discharge END,
          intimacy = CASE WHEN ? = 1 THEN excluded.intimacy ELSE daily_logs.intimacy END,
          protection = CASE
            WHEN ? = 1 AND excluded.intimacy IS NOT 'had' THEN '[]'
            WHEN ? = 1 THEN excluded.protection
            WHEN daily_logs.intimacy IS NOT 'had' THEN '[]'
            ELSE daily_logs.protection
          END,
          note = CASE WHEN ? = 1 THEN excluded.note ELSE daily_logs.note END,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
        RETURNING *`,
      params: [
        newUuidV7(),
        ownerId,
        date,
        flowValue,
        moodValue,
        hasSymptoms ? symptomsJson : '[]',
        dischargeValue,
        intimacyValue,
        protectionJson,
        noteValue,
        actorId,
        timestamp,
        timestamp,
        hasFlow ? 1 : 0,
        hasMood ? 1 : 0,
        hasSymptoms ? 1 : 0,
        hasDischarge ? 1 : 0,
        hasIntimacy ? 1 : 0,
        hasIntimacy ? 1 : 0,
        hasProtection ? 1 : 0,
        hasNote ? 1 : 0,
      ],
    },
    {
      sql: `DELETE FROM daily_logs
        WHERE owner_user_id = ? AND date = ?
          AND flow IS NULL
          AND mood IS NULL
          AND discharge IS NULL
          AND intimacy IS NULL
          AND note IS NULL
          AND symptoms = '[]'
          AND protection = '[]'`,
      params: [ownerId, date],
    },
  ])
  const rows = resultRows<LogRow>(results[0])
  if (rows.length === 0) return { log: emptyLogDto(date) }
  return { log: logDtoFromRow(rows[0] as LogRow) }
}

/** 新建自定义症状：同一个 id 重发不多一条；有同名没删的就回已有的那个。 */
export async function createSymptom(
  db: Database,
  ownerId: string,
  actorId: string,
  rawBody: unknown,
): Promise<{ symptom: CustomSymptomDto; created: boolean }> {
  void actorId
  const input = parseWithSchema(customSymptomCreateSchema, rawBody)
  const existingById = await loadSymptomRowAnyUser(db, input.id)
  if (existingById) {
    if (
      existingById.user_id === ownerId &&
      existingById.deleted_at === null
    ) {
      return { symptom: symptomDto(existingById), created: false }
    }
    throw conflictError(ID_TAKEN_MESSAGE)
  }
  const existingByName = await queryRaw<SymptomRow>(
    db,
    `SELECT * FROM custom_symptoms
      WHERE user_id = ? AND deleted_at IS NULL AND name = ?`,
    [ownerId, input.name],
  )
  if (existingByName.length > 0) {
    return { symptom: symptomDto(existingByName[0] as SymptomRow), created: false }
  }

  let results: Awaited<ReturnType<typeof batchRaw>>
  try {
    results = await batchRaw(db, [
      {
        sql: `INSERT INTO custom_symptoms (
            id, user_id, name, created_at
          )
          SELECT ?, ?, ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM custom_symptoms WHERE id = ?)
            AND NOT EXISTS (
              SELECT 1 FROM custom_symptoms
               WHERE user_id = ? AND deleted_at IS NULL AND name = ?
            )
            AND (
              SELECT COUNT(*) FROM custom_symptoms
               WHERE user_id = ? AND deleted_at IS NULL
            ) < ?
          RETURNING *`,
        params: [
          input.id,
          ownerId,
          input.name,
          nowIso(),
          input.id,
          ownerId,
          input.name,
          ownerId,
          CUSTOM_SYMPTOM_MAX_COUNT,
        ],
      },
    ])
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message.includes('UNIQUE constraint failed')) {
      const racedById = await loadSymptomRowAnyUser(db, input.id)
      if (racedById) {
        if (racedById.user_id === ownerId && racedById.deleted_at === null) {
          return { symptom: symptomDto(racedById), created: false }
        }
        throw conflictError(ID_TAKEN_MESSAGE)
      }
      const racedByName = await queryRaw<SymptomRow>(
        db,
        `SELECT * FROM custom_symptoms
          WHERE user_id = ? AND deleted_at IS NULL AND name = ?`,
        [ownerId, input.name],
      )
      if (racedByName.length > 0) {
        return {
          symptom: symptomDto(racedByName[0] as SymptomRow),
          created: false,
        }
      }
    }
    throw error
  }
  const rows = resultRows<SymptomRow>(results[0])
  if (rows.length > 0) {
    return { symptom: symptomDto(rows[0] as SymptomRow), created: true }
  }
  const racedById = await loadSymptomRowAnyUser(db, input.id)
  if (racedById) {
    if (racedById.user_id === ownerId && racedById.deleted_at === null) {
      return { symptom: symptomDto(racedById), created: false }
    }
    throw conflictError(ID_TAKEN_MESSAGE)
  }
  const racedByName = await queryRaw<SymptomRow>(
    db,
    `SELECT * FROM custom_symptoms
      WHERE user_id = ? AND deleted_at IS NULL AND name = ?`,
    [ownerId, input.name],
  )
  if (racedByName.length > 0) {
    return { symptom: symptomDto(racedByName[0] as SymptomRow), created: false }
  }
  const countRows = await queryRaw<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM custom_symptoms
      WHERE user_id = ? AND deleted_at IS NULL`,
    [ownerId],
  )
  if (Number(countRows[0]?.count ?? 0) >= CUSTOM_SYMPTOM_MAX_COUNT) {
    throw invalidInput(CUSTOM_SYMPTOM_LIMIT_MESSAGE)
  }
  throw serverError()
}

/** 删除自定义症状：只写 deleted_at，以前的记录不动。 */
export async function deleteSymptom(
  db: Database,
  ownerId: string,
  actorId: string,
  symptomId: string,
): Promise<{ ok: true }> {
  void actorId
  const results = await batchRaw(db, [
    {
      sql: `UPDATE custom_symptoms SET deleted_at = ?
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL
        RETURNING id`,
      params: [nowIso(), symptomId, ownerId],
    },
  ])
  if (resultRows<{ id: string }>(results[0]).length === 0) {
    throw notFoundError()
  }
  return { ok: true }
}

/** 撤销自定义症状删除：只清 deleted_at；同名已存在时 409。 */
export async function restoreSymptom(
  db: Database,
  ownerId: string,
  actorId: string,
  symptomId: string,
): Promise<{ symptom: CustomSymptomDto }> {
  void actorId
  const existing = await loadSymptomRow(db, ownerId, symptomId)
  if (!existing) throw notFoundError()
  if (existing.deleted_at === null) {
    return { symptom: symptomDto(existing) }
  }
  const results = await batchRaw(db, [
    {
      sql: `UPDATE custom_symptoms SET deleted_at = NULL
        WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM custom_symptoms s
             WHERE s.user_id = ? AND s.deleted_at IS NULL
               AND s.name = custom_symptoms.name
               AND s.id <> custom_symptoms.id
          )
          AND (
            SELECT COUNT(*) FROM custom_symptoms s2
             WHERE s2.user_id = ? AND s2.deleted_at IS NULL
          ) < ?
        RETURNING *`,
      params: [
        symptomId,
        ownerId,
        ownerId,
        ownerId,
        CUSTOM_SYMPTOM_MAX_COUNT,
      ],
    },
  ])
  const rows = resultRows<SymptomRow>(results[0])
  if (rows.length > 0) {
    return { symptom: symptomDto(rows[0] as SymptomRow) }
  }
  const current = await loadSymptomRow(db, ownerId, symptomId)
  if (!current) throw notFoundError()
  if (current.deleted_at === null) {
    return { symptom: symptomDto(current) }
  }
  const duplicate = await queryRaw<{ id: string }>(
    db,
    `SELECT id FROM custom_symptoms
      WHERE user_id = ? AND deleted_at IS NULL AND name = ? AND id <> ?`,
    [ownerId, current.name, symptomId],
  )
  if (duplicate.length > 0) {
    throw conflictError(duplicateCustomSymptomMessage(current.name))
  }
  throw invalidInput(CUSTOM_SYMPTOM_LIMIT_MESSAGE)
}
