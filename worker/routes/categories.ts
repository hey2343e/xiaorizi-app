// 分类接口：只用会话里的用户 id，请求里不接受用户标识。
import type { Context } from 'hono'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { createDb } from '../platform/db.ts'
import {
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
} from '../services/categories.ts'

async function readBody(c: Context): Promise<unknown> {
  const body: unknown = await c.req.json().catch(() => null)
  if (body === null) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '请求内容不完整或格式不对',
    )
  }
  return body
}

export async function listCategoriesHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(await listCategories(db, user.id))
}

export async function createCategoryHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  const result = await createCategory(db, user.id, body)
  return c.json(result, 201)
}

export async function updateCategoryHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  const result = await updateCategory(
    db,
    user.id,
    c.req.param('id') ?? '',
    body,
  )
  return c.json(result)
}

export async function deleteCategoryHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(await deleteCategory(db, user.id, c.req.param('id') ?? ''))
}
