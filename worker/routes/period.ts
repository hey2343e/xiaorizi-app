// 月经记录接口：只用会话里的用户 id，请求里不接受任何用户标识。
// 传「归谁的」和「谁在改」两个 id，这次两者都是会话里的用户，以后共享只改这里。
import type { Context } from 'hono'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { createDb } from '../platform/db.ts'
import {
  createCycle,
  createSymptom,
  deleteCycle,
  deleteSymptom,
  listDailyLogs,
  listPeriod,
  restoreCycle,
  restoreSymptom,
  updateCycle,
  updateDailyLog,
} from '../services/period.ts'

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

export async function listPeriodHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(await listPeriod(db, user.id, user.id))
}

export async function createCycleHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  const result = await createCycle(db, user.id, user.id, body)
  return c.json({ cycle: result.cycle }, result.created ? 201 : 200)
}

export async function updateCycleHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  return c.json(
    await updateCycle(db, user.id, user.id, c.req.param('id') ?? '', body),
  )
}

export async function deleteCycleHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(
    await deleteCycle(db, user.id, user.id, c.req.param('id') ?? ''),
  )
}

export async function restoreCycleHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(
    await restoreCycle(db, user.id, user.id, c.req.param('id') ?? ''),
  )
}

export async function listPeriodLogsHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(
    await listDailyLogs(
      db,
      user.id,
      user.id,
      c.req.query('from'),
      c.req.query('to'),
    ),
  )
}

export async function updatePeriodLogHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  return c.json(
    await updateDailyLog(
      db,
      user.id,
      user.id,
      c.req.param('date') ?? '',
      body,
    ),
  )
}

export async function createSymptomHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  const result = await createSymptom(db, user.id, user.id, body)
  return c.json({ symptom: result.symptom }, result.created ? 201 : 200)
}

export async function deleteSymptomHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(
    await deleteSymptom(db, user.id, user.id, c.req.param('id') ?? ''),
  )
}

export async function restoreSymptomHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(
    await restoreSymptom(db, user.id, user.id, c.req.param('id') ?? ''),
  )
}
