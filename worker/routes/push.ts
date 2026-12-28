// 微信推送接口（没有页面）：只用会话里的用户 id，请求里不接受用户标识。
// 没配 ENCRYPTION_KEY 时：GET 返回 ready=false，其他接口 503。
import type { Context } from 'hono'
import {
  CLAWBOT_POLL_WAIT_MAX_MS,
  clawbotCheckBodySchema,
  pushPendingBodySchema,
  pushTestBodySchema,
  serverchanBindBodySchema,
} from '../../shared/schemas/index.ts'
import { ApiError, ERROR_CODES } from '../errors.ts'
import { nowMs } from '../platform/clock.ts'
import { createDb } from '../platform/db.ts'
import {
  getAssistantConfig,
  getEncryptionKey,
} from '../platform/secrets.ts'
import {
  bindServerchan,
  checkClawbotPending,
  deleteChannel,
  getPushStatus,
  helloClawbot,
  pollClawbot,
  sendTest,
  startClawbotQr,
  type PushServiceDeps,
} from '../services/push/service.ts'

function makeDeps(c: Context): PushServiceDeps {
  const user = c.get('authUser')
  return {
    key: getEncryptionKey(c.env),
    assistant: getAssistantConfig(c.env),
    role: user?.role,
    fetch: (input, init) => globalThis.fetch(input, init),
    now: nowMs,
    random: () => Math.floor(Math.random() * 0x1_0000_0000),
  }
}

/** 两个密钥都配好，而且当前是管理员账号，才由微信助理代发。 */
function isAssistantAccount(c: Context): boolean {
  const user = c.get('authUser')
  return user?.role === 'admin' && getAssistantConfig(c.env) !== null
}

/** 微信助理账号不用 ClawBot：这些接口一律 409，不碰微信。 */
function rejectAssistantClawbot(c: Context): void {
  if (isAssistantAccount(c)) {
    throw new ApiError(
      409,
      'CONFLICT',
      '微信助理代发时不使用 ClawBot',
    )
  }
}

function requireReady(c: Context): void {
  if (getEncryptionKey(c.env) === null) {
    throw new ApiError(
      503,
      ERROR_CODES.NOT_CONFIGURED,
      '服务器还没配好微信推送',
    )
  }
}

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

function parseBody<T>(
  schema: {
    safeParse: (
      value: unknown,
    ) => { success: true; data: T } | { success: false }
  },
  raw: unknown,
): T {
  const result = schema.safeParse(raw)
  if (!result.success) {
    throw new ApiError(
      400,
      ERROR_CODES.INVALID_INPUT,
      '请求内容不完整或格式不对',
    )
  }
  return result.data
}

export async function getPushHandler(c: Context): Promise<Response> {
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(await getPushStatus(db, user.id, makeDeps(c)))
}

export async function startClawbotQrHandler(c: Context): Promise<Response> {
  requireReady(c)
  rejectAssistantClawbot(c)
  const user = c.get('authUser')
  return c.json(await startClawbotQr(user.id, makeDeps(c)))
}

export async function checkClawbotHandler(c: Context): Promise<Response> {
  requireReady(c)
  rejectAssistantClawbot(c)
  const user = c.get('authUser')
  const body = parseBody(clawbotCheckBodySchema, await readBody(c))
  return c.json(
    await checkClawbotPending(
      user.id,
      body.pending,
      body.code,
      makeDeps(c),
    ),
  )
}

export async function helloClawbotHandler(c: Context): Promise<Response> {
  requireReady(c)
  rejectAssistantClawbot(c)
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = parseBody(pushPendingBodySchema, await readBody(c))
  return c.json(await helloClawbot(db, user.id, body.pending, makeDeps(c)))
}

export async function bindServerchanHandler(c: Context): Promise<Response> {
  requireReady(c)
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = parseBody(serverchanBindBodySchema, await readBody(c))
  return c.json(
    await bindServerchan(db, user.id, body.sendKey, makeDeps(c)),
  )
}

export async function deleteClawbotHandler(c: Context): Promise<Response> {
  requireReady(c)
  rejectAssistantClawbot(c)
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json({
    push: await deleteChannel(db, user.id, 'clawbot', makeDeps(c)),
  })
}

export async function deleteServerchanHandler(c: Context): Promise<Response> {
  requireReady(c)
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json({
    push: await deleteChannel(db, user.id, 'serverchan', makeDeps(c)),
  })
}

export async function pollClawbotHandler(c: Context): Promise<Response> {
  requireReady(c)
  rejectAssistantClawbot(c)
  const user = c.get('authUser')
  const db = createDb(c.env)
  return c.json(
    await pollClawbot(db, user.id, makeDeps(c), {
      timeoutMs: CLAWBOT_POLL_WAIT_MAX_MS,
    }),
  )
}

export async function sendTestHandler(c: Context): Promise<Response> {
  requireReady(c)
  const user = c.get('authUser')
  const db = createDb(c.env)
  const body = parseBody(pushTestBodySchema, await readBody(c))
  return c.json(await sendTest(db, user.id, body.via, makeDeps(c)))
}
