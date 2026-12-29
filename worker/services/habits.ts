// 打卡习惯与打卡记录的业务逻辑。
// 所有读写都只使用传入的当前登录用户 id；日志和异常里不输出习惯名字。
import { z } from 'zod'
import {
  HABIT_MAX_COUNT,
  habitCheckinSchema,
  habitCreateSchema,
  habitLimitMessage,
  habitOrderSchema,
  habitPatchSchema,
  duplicateHabitMessage,
  type HabitDto,
  type HabitStatus,
} from '../../shared/schemas/index.ts'
import { isValidDateString } from '../../shared/logic/dateTime.ts'
// @ts-expect-error 旧纯函数文件里的导入没有写扩展名，tsconfig.worker 用 nodenext 会报路径扩展名
import { canCheckIn } from '../../shared/logic/streak'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { nowIso, nowMs } from '../platform/clock.ts'
import { batchRaw, queryRaw, type Database } from '../platform/db.ts'
import { newUuidV7 } from '../platform/id.ts'

const ORDER_STALE_MESSAGE = '习惯有变化，刷新一下再排'
const TODAY_ERROR_MESSAGE = '手机的日期不对，看看时间设置'
const PAUSED_MESSAGE = '这个习惯暂停了'
const NOT_FOUND_MESSAGE = '找不到这个习惯'
const ID_TAKEN_MESSAGE = '这个编号已经被占用了'

function invalidInput(message: string): ApiError {
  return new ApiError(400, ERROR_CODES.INVALID_INPUT, message)
}

function conflictError(message: string): ApiError {
  return new ApiError(409, ERROR_CODES.INVALID_INPUT, message)
}

function notFoundError(): ApiError {
  return new ApiError(404, ERROR_CODES.NOT_FOUND, NOT_FOUND_MESSAGE)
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

interface HabitRow {
  id: string
  user_id: string
  name: string
  sort: number
  status: string
  created_at: string
  updated_at: string
  deleted_at: string | null
}

interface HabitListRow {
  id: string
  name: string
  status: string
  dates: string
}

function toStatus(value: string): HabitStatus {
  return value === 'paused' ? 'paused' : 'active'
}

function parseDates(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string')
  } catch {
    return []
  }
}

async function loadHabitRow(
  db: Database,
  userId: string,
  habitId: string,
): Promise<HabitRow | null> {
  const rows = await queryRaw<HabitRow>(
    db,
    `SELECT * FROM habits WHERE id = ? AND user_id = ?`,
    [habitId, userId],
  )
  return rows[0] ?? null
}

async function loadHabitRowAnyUser(
  db: Database,
  habitId: string,
): Promise<HabitRow | null> {
  const rows = await queryRaw<HabitRow>(
    db,
    `SELECT * FROM habits WHERE id = ?`,
    [habitId],
  )
  return rows[0] ?? null
}

async function loadHabitDates(
  db: Database,
  habitId: string,
): Promise<string[]> {
  const rows = await queryRaw<{ dates: string }>(
    db,
    `SELECT COALESCE((
       SELECT json_group_array(d)
       FROM (
         SELECT date AS d FROM habit_checkins
          WHERE habit_id = ?
          ORDER BY date ASC
       )
     ), '[]') AS dates`,
    [habitId],
  )
  return parseDates(rows[0]?.dates ?? '[]')
}

async function habitDtoById(
  db: Database,
  userId: string,
  habitId: string,
): Promise<HabitDto> {
  const row = await loadHabitRow(db, userId, habitId)
  if (!row || row.deleted_at !== null) throw notFoundError()
  return {
    id: row.id,
    name: row.name,
    status: toStatus(row.status),
    dates: await loadHabitDates(db, habitId),
  }
}

async function existingHabitDto(
  db: Database,
  row: HabitRow,
): Promise<HabitDto> {
  return {
    id: row.id,
    name: row.name,
    status: toStatus(row.status),
    dates: await loadHabitDates(db, row.id),
  }
}

/** 列表：进行中的在前、暂停的在后，各自按 sort、created_at、id 排。 */
export async function listHabits(
  db: Database,
  userId: string,
): Promise<{ habits: HabitDto[] }> {
  const rows = await queryRaw<HabitListRow>(
    db,
    `SELECT h.id AS id, h.name AS name, h.status AS status,
            COALESCE((
              SELECT json_group_array(c.date)
              FROM (
                SELECT date FROM habit_checkins
                 WHERE habit_id = h.id
                 ORDER BY date ASC
              ) AS c
            ), '[]') AS dates
       FROM habits h
      WHERE h.user_id = ? AND h.deleted_at IS NULL
      ORDER BY CASE WHEN h.status = 'active' THEN 0 ELSE 1 END,
               h.sort ASC, h.created_at ASC, h.id ASC`,
    [userId],
  )
  return {
    habits: rows.map((row) => ({
      id: row.id,
      name: row.name,
      status: toStatus(row.status),
      dates: parseDates(row.dates),
    })),
  }
}

/** 新建；同一个 id 重发回已有的那条；别人的 id 或已删除的 id 回 409。 */
export async function createHabit(
  db: Database,
  userId: string,
  rawBody: unknown,
): Promise<{ habit: HabitDto; created: boolean }> {
  const input = parseWithSchema(habitCreateSchema, rawBody)
  const existingById = await loadHabitRowAnyUser(db, input.id)
  if (existingById) {
    if (existingById.user_id === userId && existingById.deleted_at === null) {
      return { habit: await existingHabitDto(db, existingById), created: false }
    }
    throw conflictError(ID_TAKEN_MESSAGE)
  }
  const timestamp = nowIso()
  let results: Awaited<ReturnType<typeof batchRaw>>
  try {
    results = await batchRaw(db, [
      {
        sql: `INSERT INTO habits (
            id, user_id, name, sort, status, created_at, updated_at
          )
          SELECT ?, ?, ?,
            COALESCE((
              SELECT MAX(sort) FROM habits
               WHERE user_id = ? AND deleted_at IS NULL
            ), -1) + 1,
            'active', ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM habits WHERE id = ?)
            AND NOT EXISTS (
              SELECT 1 FROM habits
               WHERE user_id = ? AND deleted_at IS NULL AND name = ?
            )
            AND (
              SELECT COUNT(*) FROM habits
               WHERE user_id = ? AND deleted_at IS NULL
            ) < ?
          RETURNING id`,
        params: [
          input.id,
          userId,
          input.name,
          userId,
          timestamp,
          timestamp,
          input.id,
          userId,
          input.name,
          userId,
          HABIT_MAX_COUNT,
        ],
      },
    ])
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message.includes('UNIQUE constraint failed')) {
      const raced = await loadHabitRowAnyUser(db, input.id)
      if (raced) {
        if (raced.user_id === userId && raced.deleted_at === null) {
          return { habit: await existingHabitDto(db, raced), created: false }
        }
        throw conflictError(ID_TAKEN_MESSAGE)
      }
    }
    throw error
  }
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length === 0) {
    const raced = await loadHabitRowAnyUser(db, input.id)
    if (raced) {
      if (raced.user_id === userId && raced.deleted_at === null) {
        return { habit: await existingHabitDto(db, raced), created: false }
      }
      throw conflictError(ID_TAKEN_MESSAGE)
    }
    const duplicate = await queryRaw<{ id: string }>(
      db,
      `SELECT id FROM habits
        WHERE user_id = ? AND deleted_at IS NULL AND name = ?`,
      [userId, input.name],
    )
    if (duplicate.length > 0) {
      throw invalidInput(duplicateHabitMessage(input.name))
    }
    throw invalidInput(habitLimitMessage())
  }
  return {
    habit: await habitDtoById(db, userId, input.id),
    created: true,
  }
}

/** 改名或暂停/继续；别人的、删掉的、没有的一律 404。 */
export async function updateHabit(
  db: Database,
  userId: string,
  habitId: string,
  rawBody: unknown,
): Promise<{ habit: HabitDto }> {
  const input = parseWithSchema(habitPatchSchema, rawBody)
  const sets: string[] = []
  const params: unknown[] = []
  if (input.name !== undefined) {
    sets.push('name = ?')
    params.push(input.name)
  }
  if (input.status !== undefined) {
    sets.push('status = ?')
    params.push(input.status)
    if (input.status === 'active') {
      // 暂停的再「继续」一次，排到所有没删除的最后；本来就在进行的，sort 不动。
      sets.push(`sort = CASE
        WHEN status = 'paused' THEN COALESCE((
          SELECT MAX(sort) FROM habits
           WHERE user_id = ? AND deleted_at IS NULL
        ), -1) + 1
        ELSE sort
      END`)
      params.push(userId)
    }
  }
  sets.push('updated_at = ?')
  params.push(nowIso())
  params.push(habitId, userId)
  let duplicateClause = ''
  if (input.name !== undefined) {
    duplicateClause = `AND NOT EXISTS (
      SELECT 1 FROM habits h2
       WHERE h2.user_id = ? AND h2.deleted_at IS NULL
         AND h2.name = ? AND h2.id <> ?
    )`
    params.push(userId, input.name, habitId)
  }
  const results = await batchRaw(db, [
    {
      sql: `UPDATE habits
        SET ${sets.join(', ')}
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL
        ${duplicateClause}
        RETURNING id`,
      params,
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length === 0) {
    const existing = await loadHabitRow(db, userId, habitId)
    if (!existing || existing.deleted_at !== null) throw notFoundError()
    if (input.name !== undefined) {
      const duplicate = await queryRaw<{ id: string }>(
        db,
        `SELECT id FROM habits
          WHERE user_id = ? AND deleted_at IS NULL
            AND name = ? AND id <> ?`,
        [userId, input.name, habitId],
      )
      if (duplicate.length > 0) {
        throw invalidInput(duplicateHabitMessage(input.name))
      }
    }
    throw notFoundError()
  }
  return { habit: await habitDtoById(db, userId, habitId) }
}

/** 重排：ids 必须正好是全部进行中的，不多不少不重复；对不上一条都不写。 */
export async function reorderHabits(
  db: Database,
  userId: string,
  rawBody: unknown,
): Promise<{ ok: true }> {
  const input = parseWithSchema(habitOrderSchema, rawBody)
  const idsJson = JSON.stringify(input.ids)
  const timestamp = nowIso()
  const results = await batchRaw(db, [
    {
      sql: `UPDATE habits
        SET sort = (
              SELECT CAST(j.key AS INTEGER)
                FROM json_each(?) AS j
               WHERE j.value = habits.id
            ),
            updated_at = ?
        WHERE user_id = ?
          AND deleted_at IS NULL
          AND status = 'active'
          AND json_array_length(?) = (
            SELECT COUNT(*) FROM habits
             WHERE user_id = ? AND deleted_at IS NULL AND status = 'active'
          )
          AND (
            SELECT COUNT(DISTINCT j.value) FROM json_each(?) AS j
          ) = json_array_length(?)
          AND (
            SELECT COUNT(*)
              FROM json_each(?) AS j
              JOIN habits h
                ON h.id = j.value
               AND h.user_id = ?
               AND h.deleted_at IS NULL
               AND h.status = 'active'
          ) = json_array_length(?)
        RETURNING id`,
      params: [
        idsJson,
        timestamp,
        userId,
        idsJson,
        userId,
        idsJson,
        idsJson,
        idsJson,
        userId,
        idsJson,
      ],
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length !== input.ids.length) {
    throw conflictError(ORDER_STALE_MESSAGE)
  }
  return { ok: true }
}

/** 软删除：只写 deleted_at，打卡记录一条不动。 */
export async function deleteHabit(
  db: Database,
  userId: string,
  habitId: string,
): Promise<{ ok: true }> {
  const results = await batchRaw(db, [
    {
      sql: `UPDATE habits SET deleted_at = ?
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL
        RETURNING id`,
      params: [nowIso(), habitId, userId],
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length === 0) throw notFoundError()
  return { ok: true }
}

/** 撤销删除：回到原来的位置、状态；满 10 个或重名时拒绝且不写。 */
export async function restoreHabit(
  db: Database,
  userId: string,
  habitId: string,
): Promise<{ habit: HabitDto }> {
  const existing = await loadHabitRow(db, userId, habitId)
  if (!existing) throw notFoundError()
  if (existing.deleted_at === null) {
    return { habit: await existingHabitDto(db, existing) }
  }
  const results = await batchRaw(db, [
    {
      sql: `UPDATE habits SET deleted_at = NULL
        WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM habits h
             WHERE h.user_id = ? AND h.deleted_at IS NULL
               AND h.name = habits.name
          )
          AND (
            SELECT COUNT(*) FROM habits h2
             WHERE h2.user_id = ? AND h2.deleted_at IS NULL
          ) < ?
        RETURNING id`,
      params: [habitId, userId, userId, userId, HABIT_MAX_COUNT],
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length > 0) {
    return { habit: await habitDtoById(db, userId, habitId) }
  }
  const current = await loadHabitRow(db, userId, habitId)
  if (!current) throw notFoundError()
  if (current.deleted_at === null) {
    return { habit: await existingHabitDto(db, current) }
  }
  const duplicate = await queryRaw<{ id: string }>(
    db,
    `SELECT id FROM habits
      WHERE user_id = ? AND deleted_at IS NULL AND name = ?`,
    [userId, current.name],
  )
  if (duplicate.length > 0) {
    throw invalidInput(duplicateHabitMessage(current.name))
  }
  throw invalidInput(habitLimitMessage())
}

/**
 * 今天是哪天：手机传来的 today 必须正好是此刻地球上某个地方的今天
 * （世界时减 12 小时到加 14 小时之间的日期）。
 */
function assertTodayOnEarth(today: string): void {
  const now = nowMs()
  const earliest = new Date(now - 12 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
  const latest = new Date(now + 14 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
  if (
    !isValidDateString(today) ||
    today < earliest ||
    today > latest
  ) {
    throw invalidInput(TODAY_ERROR_MESSAGE)
  }
}

/** 「哪几天能打」的唯一判断入口；以后放宽只改这一个函数。 */
function checkCheckinDate(date: string, today: string): boolean {
  const result = canCheckIn(date, today)
  if (result.ok) return true
  throw invalidInput(result.message)
}

async function habitStateForCheckin(
  db: Database,
  userId: string,
  habitId: string,
): Promise<'active' | 'paused'> {
  const rows = await queryRaw<{ status: string }>(
    db,
    `SELECT status FROM habits
      WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [habitId, userId],
  )
  if (rows.length === 0) throw notFoundError()
  if (rows[0].status !== 'active') throw invalidInput(PAUSED_MESSAGE)
  return 'active'
}

/** 打卡或取消打卡：重复发结果一样；暂停的、删除的、别人的都不行。 */
export async function setHabitCheckin(
  db: Database,
  userId: string,
  habitId: string,
  date: string,
  rawBody: unknown,
): Promise<{ date: string; done: boolean }> {
  const input = parseWithSchema(habitCheckinSchema, rawBody)
  assertTodayOnEarth(input.today)
  checkCheckinDate(date, input.today)
  if (input.done) {
    const results = await batchRaw(db, [
      {
        sql: `INSERT INTO habit_checkins (
            id, habit_id, user_id, date, created_at
          )
          SELECT ?, ?, ?, ?, ?
          WHERE EXISTS (
            SELECT 1 FROM habits
             WHERE id = ? AND user_id = ?
               AND deleted_at IS NULL AND status = 'active'
          )
          ON CONFLICT(habit_id, date) DO UPDATE SET date = excluded.date
          RETURNING id`,
        params: [
          newUuidV7(),
          habitId,
          userId,
          date,
          nowIso(),
          habitId,
          userId,
        ],
      },
    ])
    const rows = (results[0]?.results ?? []) as Array<{ id: string }>
    if (rows.length === 0) {
      await habitStateForCheckin(db, userId, habitId)
      throw new ApiError(
        500,
        ERROR_CODES.INTERNAL,
        '服务器开小差了，请稍后再试',
      )
    }
    return { date, done: true }
  }
  const results = await batchRaw(db, [
    {
      sql: `DELETE FROM habit_checkins
        WHERE habit_id = ? AND user_id = ? AND date = ?
          AND EXISTS (
            SELECT 1 FROM habits
             WHERE id = ? AND user_id = ?
               AND deleted_at IS NULL AND status = 'active'
          )
        RETURNING id`,
      params: [habitId, userId, date, habitId, userId],
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length === 0) {
    await habitStateForCheckin(db, userId, habitId)
  }
  return { date, done: false }
}
