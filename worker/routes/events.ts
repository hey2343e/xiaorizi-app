// 日程接口：只用会话里的用户 id，请求里不接受任何用户标识。
import type { Context } from 'hono'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { createDb } from '../platform/db.ts'
import {
  createEvent,
  deleteEvent,
  getEvent,
  listEvents,
  restoreEvent,
  setEventCompletion,
  updateEvent,
} from '../services/events.ts'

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

export async function listEventsHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(
    await listEvents(db, user.id, {
      from: c.req.query('from'),
      to: c.req.query('to'),
      daily: c.req.query('daily') === '1',
    }),
  )
}

export async function createEventHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  return c.json(await createEvent(db, user.id, body), 201)
}

export async function getEventHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(await getEvent(db, user.id, c.req.param('id') ?? ''))
}

export async function updateEventHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  return c.json(
    await updateEvent(
      db,
      user.id,
      c.req.param('id') ?? '',
      body,
    ),
  )
}

export async function deleteEventHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(
    await deleteEvent(db, user.id, c.req.param('id') ?? '', {
      scope: c.req.query('scope'),
      occurrenceDate: c.req.query('occurrenceDate'),
    }),
  )
}

export async function restoreEventHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  return c.json(
    await restoreEvent(db, user.id, c.req.param('id') ?? '', body),
  )
}

export async function setEventCompletionHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = await readBody(c)
  return c.json(
    await setEventCompletion(
      db,
      user.id,
      c.req.param('id') ?? '',
      body,
    ),
  )
}
