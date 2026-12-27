// 分类的业务逻辑：预设、列表与事件数、新增、改名改色、软删除。
// 所有读写都只使用传入的当前登录用户 id。
import { z } from 'zod'
import {
  CATEGORY_MAX_COUNT,
  CATEGORY_PRESETS,
  categoryCreateSchema,
  categoryPatchSchema,
} from '../../shared/schemas/index.ts'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { nowIso } from '../platform/clock.ts'
import { batchRaw, queryRaw, type Database } from '../platform/db.ts'
import { newUuidV7 } from '../platform/id.ts'

export interface CategoryDto {
  id: string
  name: string
  color: string
  isDefault: boolean
  eventCount: number
}

interface CategoryRow {
  id: string
  name: string
  color: string
  is_default: number
  event_count: number | string
}

function invalidInput(message: string): ApiError {
  return new ApiError(400, ERROR_CODES.INVALID_INPUT, message)
}

function parseWithSchema<T>(
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: z.ZodError } },
  raw: unknown,
): T {
  const result = schema.safeParse(raw)
  if (result.success) return result.data
  const message = result.error.issues[0]?.message ?? ''
  if (/[\u4e00-\u9fff]/.test(message)) throw invalidInput(message)
  throw invalidInput('请求内容不完整或格式不对')
}

export function duplicateCategoryMessage(name: string): string {
  return `已经有「${name}」了，换一个`
}

/**
 * 这个人一条分类都没有时（删掉的也算有），用一条 INSERT … SELECT … WHERE NOT EXISTS
 * 建 8 个预设；两个请求同时到也只会有 8 个。
 */
export async function ensurePresetCategories(
  db: Database,
  userId: string,
): Promise<void> {
  const timestamp = nowIso()
  const placeholders = CATEGORY_PRESETS.map(() => '(?, ?, ?, ?, ?)').join(', ')
  const params: unknown[] = []
  for (const [index, preset] of CATEGORY_PRESETS.entries()) {
    params.push(
      newUuidV7(),
      preset.name,
      preset.color,
      index,
      preset.isDefault ? 1 : 0,
    )
  }
  params.push(userId, timestamp, timestamp, userId)
  await batchRaw(db, [
    {
      sql: `WITH presets(id, name, color, sort, is_default) AS (
          VALUES ${placeholders}
        )
        INSERT INTO categories (
          id, user_id, name, color, sort, is_default, created_at, updated_at
        )
        SELECT id, ?, name, color, sort, is_default, ?, ?
        FROM presets
        WHERE NOT EXISTS (SELECT 1 FROM categories WHERE user_id = ?)`,
      params,
    },
  ])
}

async function queryCategoryDtos(
  db: Database,
  userId: string,
): Promise<CategoryDto[]> {
  const rows = await queryRaw<CategoryRow>(
    db,
    `WITH active AS (
       SELECT id, is_default FROM categories
       WHERE user_id = ? AND deleted_at IS NULL
     ),
     counts AS (
       SELECT CASE
         WHEN e.category_id IS NOT NULL
           AND EXISTS (SELECT 1 FROM active a WHERE a.id = e.category_id)
           THEN e.category_id
         ELSE (SELECT id FROM active WHERE is_default = 1 LIMIT 1)
       END AS category_id,
       COUNT(*) AS event_count
       FROM events e
       WHERE e.user_id = ? AND e.deleted_at IS NULL
       GROUP BY 1
     )
     SELECT c.id AS id, c.name AS name, c.color AS color,
            c.is_default AS is_default,
            COALESCE(cnt.event_count, 0) AS event_count
     FROM categories c
     LEFT JOIN counts cnt ON cnt.category_id = c.id
     WHERE c.user_id = ? AND c.deleted_at IS NULL
     ORDER BY c.is_default ASC, c.sort ASC, c.created_at ASC, c.id ASC`,
    [userId, userId, userId],
  )
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    color: row.color,
    isDefault: Number(row.is_default) === 1,
    eventCount: Number(row.event_count),
  }))
}

export async function listCategories(
  db: Database,
  userId: string,
): Promise<{ categories: CategoryDto[] }> {
  await ensurePresetCategories(db, userId)
  return { categories: await queryCategoryDtos(db, userId) }
}

export async function createCategory(
  db: Database,
  userId: string,
  rawBody: unknown,
): Promise<{ category: CategoryDto }> {
  const input = parseWithSchema(categoryCreateSchema, rawBody)
  await ensurePresetCategories(db, userId)
  const id = newUuidV7()
  const timestamp = nowIso()
  const results = await batchRaw(db, [
    {
      sql: `INSERT INTO categories (
          id, user_id, name, color, sort, is_default, created_at, updated_at
        )
        SELECT ?, ?, ?, ?,
          COALESCE((
            SELECT MAX(sort) FROM categories
            WHERE user_id = ? AND deleted_at IS NULL
          ), -1) + 1,
          0, ?, ?
        WHERE NOT EXISTS (
            SELECT 1 FROM categories
            WHERE user_id = ? AND deleted_at IS NULL AND name = ?
          )
          AND (
            SELECT COUNT(*) FROM categories
            WHERE user_id = ? AND deleted_at IS NULL
          ) < ?
        RETURNING id`,
      params: [
        id,
        userId,
        input.name,
        input.color,
        userId,
        timestamp,
        timestamp,
        userId,
        input.name,
        userId,
        CATEGORY_MAX_COUNT,
      ],
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length === 0) {
    const duplicate = await queryRaw<{ id: string }>(
      db,
      `SELECT id FROM categories
       WHERE user_id = ? AND deleted_at IS NULL AND name = ?`,
      [userId, input.name],
    )
    if (duplicate.length > 0) {
      throw invalidInput(duplicateCategoryMessage(input.name))
    }
    throw invalidInput(`分类最多 ${CATEGORY_MAX_COUNT} 个`)
  }
  return {
    category: {
      id,
      name: input.name,
      color: input.color,
      isDefault: false,
      eventCount: 0,
    },
  }
}

export async function updateCategory(
  db: Database,
  userId: string,
  categoryId: string,
  rawBody: unknown,
): Promise<{ category: CategoryDto }> {
  const input = parseWithSchema(categoryPatchSchema, rawBody)
  const existing = await queryRaw<{ id: string }>(
    db,
    `SELECT id FROM categories
     WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [categoryId, userId],
  )
  if (existing.length === 0) {
    throw new ApiError(404, ERROR_CODES.NOT_FOUND, '找不到这个分类')
  }
  const sets: string[] = []
  const params: unknown[] = []
  if (input.name !== undefined) {
    sets.push('name = ?')
    params.push(input.name)
  }
  if (input.color !== undefined) {
    sets.push('color = ?')
    params.push(input.color)
  }
  sets.push('updated_at = ?')
  params.push(nowIso())
  params.push(categoryId, userId)
  let duplicateClause = ''
  if (input.name !== undefined) {
    duplicateClause = `AND NOT EXISTS (
      SELECT 1 FROM categories c2
      WHERE c2.user_id = ? AND c2.deleted_at IS NULL
        AND c2.name = ? AND c2.id <> ?
    )`
    params.push(userId, input.name, categoryId)
  }
  const results = await batchRaw(db, [
    {
      sql: `UPDATE categories
        SET ${sets.join(', ')}
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL
        ${duplicateClause}
        RETURNING id`,
      params,
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length === 0) {
    if (input.name !== undefined) {
      const duplicate = await queryRaw<{ id: string }>(
        db,
        `SELECT id FROM categories
         WHERE user_id = ? AND deleted_at IS NULL
           AND name = ? AND id <> ?`,
        [userId, input.name, categoryId],
      )
      if (duplicate.length > 0) {
        throw invalidInput(duplicateCategoryMessage(input.name))
      }
    }
    throw new ApiError(404, ERROR_CODES.NOT_FOUND, '找不到这个分类')
  }
  const categories = await queryCategoryDtos(db, userId)
  const category = categories.find((item) => item.id === categoryId)
  if (!category) {
    throw new ApiError(404, ERROR_CODES.NOT_FOUND, '找不到这个分类')
  }
  return { category }
}

export async function deleteCategory(
  db: Database,
  userId: string,
  categoryId: string,
): Promise<{ ok: true }> {
  const existing = await queryRaw<{ id: string; is_default: number }>(
    db,
    `SELECT id, is_default FROM categories
     WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [categoryId, userId],
  )
  if (existing.length === 0) {
    throw new ApiError(404, ERROR_CODES.NOT_FOUND, '找不到这个分类')
  }
  if (Number(existing[0].is_default) === 1) {
    throw invalidInput(
      '这一个删不掉。删了别的分类，里面的安排会放到这里。',
    )
  }
  const timestamp = nowIso()
  const results = await batchRaw(db, [
    {
      sql: `UPDATE categories
        SET deleted_at = ?, updated_at = ?
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL AND is_default = 0
        RETURNING id`,
      params: [timestamp, timestamp, categoryId, userId],
    },
  ])
  const rows = (results[0]?.results ?? []) as Array<{ id: string }>
  if (rows.length === 0) {
    throw new ApiError(404, ERROR_CODES.NOT_FOUND, '找不到这个分类')
  }
  return { ok: true }
}
