// 打卡接口：只用会话里的用户 id，请求里不接受任何用户标识。
import type { Context } from 'hono'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { createDb } from '../platform/db.ts'
import {
  createHabit,
  deleteHabit,
  listHabits,
  reorderHabits,
  restoreHabit,
  setHabitCheckin,
  updateHabit,
} from '../services/habits.ts'
import { claimTaskCard } from '../services/makeup.ts'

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

export async function listHabitsHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(await listHabits(db, user.id))
}

export async function createHabitHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  const result = await createHabit(db, user.id, body)
  return c.json({ habit: result.habit }, result.created ? 201 : 200)
}

export async function updateHabitHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  return c.json(
    await updateHabit(db, user.id, c.req.param('id') ?? '', body),
  )
}

export async function reorderHabitsHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  return c.json(await reorderHabits(db, user.id, body))
}

export async function deleteHabitHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(await deleteHabit(db, user.id, c.req.param('id') ?? ''))
}

export async function restoreHabitHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(
    await restoreHabit(db, user.id, c.req.param('id') ?? ''),
  )
}

export async function setHabitCheckinHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  return c.json(
    await setHabitCheckin(
      db,
      user.id,
      c.req.param('id') ?? '',
      c.req.param('date') ?? '',
      body,
    ),
  )
}

export async function claimTaskCardHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  return c.json(await claimTaskCard(db, user.id, body))
}
