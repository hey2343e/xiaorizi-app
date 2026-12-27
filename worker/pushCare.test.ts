import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encryptText } from './platform/crypto.ts'
import { createDb } from './platform/db.ts'
import { getEncryptionKey } from './platform/secrets.ts'
import { newUuidV7 } from './platform/id.ts'
import {
  createCountingDb,
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
  type DbOperationCounter,
} from './platform/test-utils.ts'
import { DEFAULT_NOTIFY } from '../shared/schemas/notify.ts'
import type { ClawbotCare } from '../shared/logic/clawbotCare.ts'
import { DEFAULT_CLAWBOT_CARE } from '../shared/logic/clawbotCare.ts'
import { DEFAULT_TIME_ZONE } from '../shared/logic/timezone.ts'
import {
  deliver,
  dispatchNearDayNudges,
  getPushStatus,
  pollClawbotOnce,
  type ChannelRow,
  type PushServiceDeps,
} from './services/push/service.ts'
import type { FetchLike } from './services/push/http.ts'
import { runPollClawbot, selectClawbotChannels } from './jobs/pollClawbot.ts'
import { zonedDateTimeToInstant } from '../shared/logic/timezone.ts'

const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const ILINK_BASE = 'https://ilinkai.weixin.qq.com'
const MS_PER_MINUTE = 60_000
const MS_PER_HOUR = 60 * MS_PER_MINUTE
const NOW = Date.UTC(2026, 11, 15, 12, 0, 0)
const FRIEND_SECRET = 'FAKEFRIENDTEXTONLYFORTEST'
const SENDKEY = 'SCTFAKEKEYFORTEST0000'
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const

let output: string[] = []

beforeEach(async () => {
  await prepareDatabase()
  output = []
  for (const method of CONSOLE_METHODS) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push(args.map((arg) => String(arg)).join(' '))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

function testEnv(): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    ENCRYPTION_KEY,
  } as Env
}

function testEnvWithDb(DB: Env['DB']): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    ENCRYPTION_KEY,
    DB,
  } as Env
}

function db() {
  return createDb(testEnv())
}

function testKey(): Uint8Array {
  const key = getEncryptionKey({ ENCRYPTION_KEY })
  if (!key) throw new Error('测试假密钥应当能解析')
  return key
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function careWith(partial: Partial<ClawbotCare>): ClawbotCare {
  return {
    ...DEFAULT_CLAWBOT_CARE,
    ...partial,
    ten: { ...DEFAULT_CLAWBOT_CARE.ten, ...(partial.ten ?? {}) },
    nudge: { ...DEFAULT_CLAWBOT_CARE.nudge, ...(partial.nudge ?? {}) },
  }
}

async function setCare(
  userId: string,
  care: ClawbotCare,
  options: { tz?: string; master?: boolean } = {},
): Promise<void> {
  const notify = {
    ...DEFAULT_NOTIFY,
    master: options.master ?? true,
    clawbot: care,
    tz: options.tz ?? DEFAULT_TIME_ZONE,
  }
  await execSql(
    `INSERT INTO user_prefs (user_id, notify) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET notify = excluded.notify`,
    [userId, JSON.stringify(notify)],
  )
}

interface SeedOptions {
  userId: string
  state?: string
  lastSpokeAt?: string | null
  cursor?: string
  session?: string | null
  createdAt?: string
  care?: ClawbotCare
  tz?: string
  master?: boolean
}

async function seedClawbot(options: SeedOptions): Promise<ChannelRow> {
  const userId = options.userId
  await insertUser(
    userId,
    userId.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
  )
  const secretEncrypted = await encryptText(
    testKey(),
    JSON.stringify({
      token: `FAKETOKEN-${userId}`,
      userId: `fake-wx-${userId}`,
      botId: 'fake-bot-id',
      base: ILINK_BASE,
    }),
    { userId, purpose: 'push:clawbot' },
  )
  const sessionPlain = options.session === undefined ? 'FAKECONTEXT0000' : options.session
  const sessionEncrypted =
    sessionPlain === null
      ? null
      : await encryptText(testKey(), sessionPlain, {
          userId,
          purpose: 'push:clawbot-session',
        })
  if (!secretEncrypted || (sessionPlain !== null && !sessionEncrypted)) {
    throw new Error('测试加密失败')
  }
  const lastSpokeAt =
    options.lastSpokeAt === undefined
      ? new Date(NOW - 30_000).toISOString()
      : options.lastSpokeAt
  const createdAt =
    options.createdAt ?? new Date(NOW - 48 * MS_PER_HOUR).toISOString()
  await execSql(
    `INSERT INTO push_channels (
       id, user_id, provider, secret_encrypted, enabled,
       last_success_at, last_error, session_encrypted,
       updates_cursor, last_spoke_at, state, created_at
     ) VALUES (?, ?, 'clawbot', ?, 1, NULL, NULL, ?, ?, ?, ?, ?)`,
    [
      newUuidV7(),
      userId,
      secretEncrypted,
      sessionEncrypted,
      options.cursor ?? 'cursor-0',
      lastSpokeAt,
      options.state ?? 'ok',
      createdAt,
    ],
  )
  await setCare(userId, options.care ?? DEFAULT_CLAWBOT_CARE, {
    tz: options.tz,
    master: options.master,
  })
  const rows = await queryAll<ChannelRow>(
    `SELECT p.*, up.notify AS prefs_notify
       FROM push_channels p
       LEFT JOIN user_prefs up ON up.user_id = p.user_id
      WHERE p.user_id = ? AND p.provider = 'clawbot'`,
    [userId],
  )
  if (!rows[0]) throw new Error('找不到测试频道')
  return rows[0]
}

async function seedServerchan(userId: string): Promise<void> {
  const encrypted = await encryptText(testKey(), SENDKEY, {
    userId,
    purpose: 'push:serverchan',
  })
  if (!encrypted) throw new Error('测试加密失败')
  await execSql(
    `INSERT INTO push_channels (
       id, user_id, provider, secret_encrypted, enabled,
       last_success_at, last_error, session_encrypted,
       updates_cursor, last_spoke_at, state, created_at
     ) VALUES (?, ?, 'serverchan', ?, 1, NULL, NULL, NULL, NULL, NULL, 'ok', ?)`,
    [
      newUuidV7(),
      userId,
      encrypted,
      new Date(NOW - 48 * MS_PER_HOUR).toISOString(),
    ],
  )
}

interface FakeCall {
  kind: 'updates' | 'send' | 'serverchan'
  token?: string
  cursor?: string
  text?: string
}

class FakePush {
  calls: FakeCall[] = []
  updates: (cursor: string) => unknown = (cursor) => ({
    ret: 0,
    msgs: [],
    get_updates_buf: cursor,
  })
  sendClawbot: (text: string) => unknown = () => ({
    ret: 0,
    message_id: 'fake-message-id',
  })
  serverchan: () => unknown = () => ({ code: 0 })

  fetch: FetchLike = async (input, init) => {
    const url = String(input)
    const headers = (init?.headers ?? {}) as Record<string, string>
    if (url.includes('/ilink/bot/getupdates')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        get_updates_buf?: string
      }
      const cursor = body.get_updates_buf ?? ''
      this.calls.push({
        kind: 'updates',
        token: (headers.Authorization ?? '').replace(/^Bearer /, ''),
        cursor,
      })
      return json(this.updates(cursor))
    }
    if (url.includes('/ilink/bot/sendmessage')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        msg?: { item_list?: Array<{ text_item?: { text?: string } }> }
      }
      const text = body.msg?.item_list?.[0]?.text_item?.text ?? ''
      this.calls.push({
        kind: 'send',
        token: (headers.Authorization ?? '').replace(/^Bearer /, ''),
        text,
      })
      return json(this.sendClawbot(text))
    }
    if (url.includes('sctapi.ftqq.com')) {
      const form = new URLSearchParams(String(init?.body ?? ''))
      this.calls.push({ kind: 'serverchan', text: form.get('desp') ?? '' })
      return json(this.serverchan())
    }
    throw new Error(`unexpected fake fetch ${url}`)
  }

  sends(): string[] {
    return this.calls.filter((c) => c.kind === 'send').map((c) => c.text ?? '')
  }

  serverchanSends(): string[] {
    return this.calls
      .filter((c) => c.kind === 'serverchan')
      .map((c) => c.text ?? '')
  }
}

function deps(
  fake: FakePush,
  options: {
    now?: number
    role?: 'admin' | 'user'
    assistant?: { url: string; key: string } | null
  } = {},
): PushServiceDeps {
  const now = options.now ?? NOW
  return {
    key: testKey(),
    fetch: fake.fetch,
    now: () => now,
    random: () => 1,
    role: options.role,
    assistant: options.assistant ?? null,
  }
}

function spokeUpdate(
  userId: string,
  options: {
    cursor?: string
    createTime?: number | null
    messageId?: string | number | null
    text?: string
    items?: unknown
  } = {},
): unknown {
  const createTime =
    options.createTime === undefined ? NOW - 500 : options.createTime
  return {
    ret: 0,
    get_updates_buf: options.cursor ?? 'cursor-1',
    msgs: [
      {
        from_user_id: `fake-wx-${userId}`,
        ...(createTime === null ? {} : { create_time_ms: createTime }),
        ...(options.messageId === undefined || options.messageId === null
          ? {}
          : { message_id: options.messageId }),
        context_token: 'FAKECONTEXT0000',
        item_list:
          options.items ??
          [{ type: 1, text_item: { text: options.text ?? FRIEND_SECRET } }],
      },
    ],
  }
}

async function logsFor(userId: string) {
  return queryAll<{ kind: string; dedupe_key: string; status: string; items: string; error: string | null }>(
    `SELECT kind, dedupe_key, status, items, error FROM push_log WHERE user_id = ? ORDER BY created_at`,
    [userId],
  )
}

describe('刷新用的话和自动回', () => {
  it('getUpdates 只比对本人文字消息：前后空格、多句只算一次，图片语音表情不算', async () => {
    const row = await seedClawbot({
      userId: 'u-word',
      care: careWith({ word: '在', reply: '收到' }),
    })
    const fake = new FakePush()
    fake.updates = () => ({
      ret: 0,
      get_updates_buf: 'c1',
      msgs: [
        {
          from_user_id: 'fake-wx-u-word',
          create_time_ms: NOW - 3000,
          item_list: [{ type: 1, text_item: { text: '  在  ' } }],
        },
        {
          from_user_id: 'fake-wx-u-word',
          create_time_ms: NOW - 1000,
          item_list: [{ type: 3, emoji_item: { text: '在' } }],
        },
      ],
    })
    const before = fake.calls.length
    const result = await pollClawbotOnce(db(), 'u-word', row, deps(fake), {
      timeoutMs: 100,
    })
    expect(result).toBe('spoke')
    expect(fake.calls.length).toBeGreaterThan(before)
    expect(fake.sends()).toEqual(['【小日子】收到'])
    const after = await queryAll<{ last_spoke_at: string | null }>(
      `SELECT last_spoke_at FROM push_channels WHERE user_id = 'u-word'`,
    )
    expect(after[0].last_spoke_at).toBe(new Date(NOW - 1000).toISOString())
    // 回复算 1 条
    const status = await getPushStatus(db(), 'u-word', deps(fake))
    expect(status.clawbot.remaining).toBe(9)
    // 接口返回和日志里都不含他发的话
    expect(JSON.stringify(status)).not.toContain(FRIEND_SECRET)
    expect(output.join('\n')).not.toContain(FRIEND_SECRET)
    // 只有文字、且不含原话
    expect(JSON.stringify(fake.calls)).not.toContain(FRIEND_SECRET)
  })

  it('说的不是刷新用的话、或没有文字（图片/语音/表情）都不回', async () => {
    for (const [name, items] of [
      ['other', [{ type: 1, text_item: { text: '别的' } }]],
      ['image', [{ type: 2, image_item: { url: 'x' } }]],
      ['voice', [{ type: 3, voice_item: { text: '' } }]],
      ['emoji', [{ type: 4, emoji_item: { text: '在' } }]],
      ['empty', []],
    ] as const) {
      await prepareDatabase()
      const row = await seedClawbot({
        userId: `u-no-${name}`,
        care: careWith({ word: '在', reply: '收到' }),
      })
      const fake = new FakePush()
      fake.updates = () =>
        spokeUpdate(`u-no-${name}`, { items })
      const result = await pollClawbotOnce(
        db(),
        `u-no-${name}`,
        row,
        deps(fake),
        { timeoutMs: 100 },
      )
      expect(result, name).toBe('spoke')
      expect(fake.sends(), name).toEqual([])
    }
  })

  it('不回（reply=null）就不发；回了发不出去不重试、也不改用 Server酱', async () => {
    const row = await seedClawbot({
      userId: 'u-noreply',
      care: careWith({ word: '在', reply: null }),
    })
    const fake = new FakePush()
    fake.updates = () => spokeUpdate('u-noreply', { text: '在' })
    await pollClawbotOnce(db(), 'u-noreply', row, deps(fake), {
      timeoutMs: 100,
    })
    expect(fake.sends()).toEqual([])
    expect(fake.serverchanSends()).toEqual([])

    await prepareDatabase()
    const row2 = await seedClawbot({
      userId: 'u-fail',
      care: careWith({ word: '在', reply: '收到' }),
    })
    await seedServerchan('u-fail')
    const fake2 = new FakePush()
    fake2.updates = () => spokeUpdate('u-fail', { text: '在' })
    fake2.sendClawbot = () => ({ ret: -1 })
    await pollClawbotOnce(db(), 'u-fail', row2, deps(fake2), {
      timeoutMs: 100,
    })
    expect(fake2.serverchanSends()).toEqual([])
    expect((await logsFor('u-fail')).filter((l) => l.kind === 'alert')).toHaveLength(1)
    // 同一句话不会因为没发出去又再来一遍
    const fake3 = new FakePush()
    fake3.updates = () => spokeUpdate('u-fail', { text: '在', cursor: 'cursor-2' })
    await pollClawbotOnce(db(), 'u-fail', row2, deps(fake3), {
      timeoutMs: 100,
    })
    expect(fake3.sends()).toEqual([])
    expect(fake3.serverchanSends()).toEqual([])
  })

  it('上一次占位还没跑完时，同一句话重来也不再回', async () => {
    const spokeAt = new Date(NOW - 500).toISOString()
    const row = await seedClawbot({
      userId: 'u-pending-reply',
      care: careWith({ word: '/', reply: '收到' }),
    })
    await execSql(
      `INSERT INTO push_log (id, user_id, kind, dedupe_key, status, items, error, created_at)
       VALUES (?, 'u-pending-reply', 'alert', ?, 'pending', ?, NULL, ?)`,
      [
        newUuidV7(),
        `reply:${spokeAt}`,
        JSON.stringify({ keys: [`reply:${spokeAt}`], tried: [] }),
        new Date(NOW).toISOString(),
      ],
    )
    const fake = new FakePush()
    fake.updates = () => spokeUpdate('u-pending-reply', { text: '/' })
    const result = await pollClawbotOnce(
      db(),
      'u-pending-reply',
      row,
      deps(fake),
      { timeoutMs: 100 },
    )
    expect(result).toBe('spoke')
    expect(fake.sends()).toEqual([])
    expect((await logsFor('u-pending-reply')).filter((l) => l.kind === 'alert')).toHaveLength(1)
  })

  it('同一次收到好几句里有刷新用的话只回一次，条数从最后一句算起', async () => {
    const row = await seedClawbot({
      userId: 'u-multi',
      care: careWith({ word: '/', reply: '收到' }),
    })
    const fake = new FakePush()
    fake.updates = () => ({
      ret: 0,
      get_updates_buf: 'c-multi',
      msgs: [
        {
          from_user_id: 'fake-wx-u-multi',
          create_time_ms: NOW - 5000,
          context_token: 'context-old',
          item_list: [{ type: 1, text_item: { text: '/' } }],
        },
        {
          from_user_id: 'fake-wx-u-multi',
          create_time_ms: NOW - 1000,
          context_token: 'FAKECONTEXT0000',
          item_list: [{ type: 1, text_item: { text: '别的' } }],
        },
      ],
    })
    await pollClawbotOnce(db(), 'u-multi', row, deps(fake), { timeoutMs: 100 })
    expect(fake.sends()).toEqual(['【小日子】收到'])
    const rows = await queryAll<{ last_spoke_at: string }>(
      `SELECT last_spoke_at FROM push_channels WHERE user_id = 'u-multi'`,
    )
    expect(rows[0].last_spoke_at).toBe(new Date(NOW - 1000).toISOString())
  })

  it('网页和定时同时收到同一句话，只回一次', async () => {
    const row = await seedClawbot({
      userId: 'u-race',
      care: careWith({ word: '/', reply: '收到' }),
    })
    const fake = new FakePush()
    fake.updates = () => spokeUpdate('u-race', { text: '/', cursor: 'c-race' })
    const rowA = { ...row, updates_cursor: 'c-race' }
    const rowB = { ...row, updates_cursor: 'c-race' }
    // 两条都先读到同一句（用同一个旧进度，迫使两条都跑出 spoke 逻辑）
    const result = await Promise.all([
      pollClawbotOnce(db(), 'u-race', rowA, deps(fake), { timeoutMs: 100 }),
      pollClawbotOnce(db(), 'u-race', rowB, deps(fake), { timeoutMs: 100 }),
    ])
    expect(result.sort()).toEqual(['none', 'spoke'])
    expect(fake.sends()).toEqual(['【小日子】收到'])
    expect((await logsFor('u-race')).filter((l) => l.kind === 'alert')).toHaveLength(1)
  })

  it('同一句先后被两路收到：正常时间、没有时间、比现在晚都只回一次', async () => {
    const cases: Array<{
      name: string
      createTime: number | null
      messageId?: string
      nowA: number
      nowB: number
    }> = [
      {
        name: '正常时间有编号',
        createTime: NOW - 500,
        messageId: 'msg-normal-id',
        nowA: NOW,
        nowB: NOW + 1000,
      },
      {
        name: '正常时间没编号',
        createTime: NOW - 500,
        nowA: NOW,
        nowB: NOW + 1000,
      },
      {
        name: '没有时间有编号',
        createTime: null,
        messageId: 'msg-no-time-id',
        nowA: NOW,
        nowB: NOW + 1000,
      },
      {
        name: '没有时间没编号',
        createTime: null,
        nowA: NOW,
        nowB: NOW + 1000,
      },
      {
        name: '时间比现在晚',
        createTime: NOW + 5000,
        nowA: NOW,
        nowB: NOW + 1000,
      },
    ]
    for (const item of cases) {
      await prepareDatabase()
      const userId = `u-same-${item.name}`
      const row = await seedClawbot({
        userId,
        care: careWith({ word: '/', reply: '收到' }),
      })
      const fake = new FakePush()
      fake.updates = () =>
        spokeUpdate(userId, {
          cursor: 'c-same',
          createTime: item.createTime,
          messageId: item.messageId,
          text: '/',
        })
      await pollClawbotOnce(db(), userId, row, deps(fake, { now: item.nowA }), {
        timeoutMs: 100,
      })
      await pollClawbotOnce(db(), userId, row, deps(fake, { now: item.nowB }), {
        timeoutMs: 100,
      })
      expect(fake.sends(), item.name).toEqual(['【小日子】收到'])
      expect(
        (await logsFor(userId)).filter((l) => l.kind === 'alert'),
        item.name,
      ).toHaveLength(1)
    }
  })

  it('没有编号没有时间、进度没变：反复收 5 次也不自动回，也不改最后说话时间', async () => {
    for (const variant of ['same-cursor', 'missing-cursor'] as const) {
      await prepareDatabase()
      const userId = `u-no-key-${variant}`
      const originalSpokeAt = new Date(NOW - 21 * MS_PER_HOUR).toISOString()
      await seedClawbot({
        userId,
        care: careWith({ word: '/', reply: '收到' }),
        lastSpokeAt: originalSpokeAt,
        cursor: 'cursor-0',
      })
      const fake = new FakePush()
      fake.updates = (cursor) => {
        const msg = {
          from_user_id: `fake-wx-${userId}`,
          context_token: 'FAKECONTEXT0000',
          item_list: [{ type: 1, text_item: { text: '/' } }],
        }
        if (variant === 'same-cursor') {
          return { ret: 0, get_updates_buf: cursor, msgs: [msg] }
        }
        return { ret: 0, msgs: [msg] }
      }
      for (let i = 0; i < 5; i += 1) {
        const rows = await queryAll<ChannelRow>(
          `SELECT p.*, up.notify AS prefs_notify
             FROM push_channels p
             LEFT JOIN user_prefs up ON up.user_id = p.user_id
            WHERE p.user_id = ? AND p.provider = 'clawbot'`,
          [userId],
        )
        const row = rows[0]
        if (!row) throw new Error('找不到测试频道')
        await pollClawbotOnce(
          db(),
          userId,
          row,
          deps(fake, { now: NOW + i * MS_PER_MINUTE }),
          { timeoutMs: 100 },
        )
      }
      expect(fake.sends(), variant).toEqual([])
      const after = await queryAll<{ last_spoke_at: string | null }>(
        `SELECT last_spoke_at FROM push_channels
          WHERE user_id = ? AND provider = 'clawbot'`,
        [userId],
      )
      expect(after[0].last_spoke_at, variant).toBe(originalSpokeAt)
    }
  })

  it('没有编号没有时间、进度真的变了才回一次；之后进度没变不再回，也不改最后说话时间', async () => {
    const userId = 'u-no-key-advance'
    await seedClawbot({
      userId,
      care: careWith({ word: '/', reply: '收到' }),
      lastSpokeAt: new Date(NOW - 5 * MS_PER_HOUR).toISOString(),
      cursor: 'cursor-0',
    })
    const fake = new FakePush()
    let advanced = false
    fake.updates = (cursor) => {
      const msg = {
        from_user_id: `fake-wx-${userId}`,
        context_token: 'FAKECONTEXT0000',
        item_list: [{ type: 1, text_item: { text: '/' } }],
      }
      if (!advanced) {
        advanced = true
        return { ret: 0, get_updates_buf: 'cursor-1', msgs: [msg] }
      }
      return { ret: 0, get_updates_buf: cursor, msgs: [msg] }
    }
    const readRow = async (): Promise<ChannelRow> => {
      const rows = await queryAll<ChannelRow>(
        `SELECT p.*, up.notify AS prefs_notify
           FROM push_channels p
           LEFT JOIN user_prefs up ON up.user_id = p.user_id
          WHERE p.user_id = ? AND p.provider = 'clawbot'`,
        [userId],
      )
      const row = rows[0]
      if (!row) throw new Error('找不到测试频道')
      return row
    }
    await pollClawbotOnce(db(), userId, await readRow(), deps(fake, { now: NOW }), {
      timeoutMs: 100,
    })
    expect(fake.sends()).toEqual(['【小日子】收到'])
    const afterFirst = await queryAll<{ last_spoke_at: string | null }>(
      `SELECT last_spoke_at FROM push_channels WHERE user_id = ? AND provider = 'clawbot'`,
      [userId],
    )
    expect(afterFirst[0].last_spoke_at).toBe(new Date(NOW).toISOString())
    for (let i = 1; i <= 3; i += 1) {
      await pollClawbotOnce(
        db(),
        userId,
        await readRow(),
        deps(fake, { now: NOW + i * MS_PER_MINUTE }),
        { timeoutMs: 100 },
      )
    }
    expect(fake.sends()).toEqual(['【小日子】收到'])
    const after = await queryAll<{ last_spoke_at: string | null }>(
      `SELECT last_spoke_at FROM push_channels WHERE user_id = ? AND provider = 'clawbot'`,
      [userId],
    )
    expect(after[0].last_spoke_at).toBe(new Date(NOW).toISOString())
  })

  it('有编号没有时间、进度没变：照旧回一次，但不改最后说话时间', async () => {
    const userId = 'u-id-no-time'
    const originalSpokeAt = new Date(NOW - 21 * MS_PER_HOUR).toISOString()
    await seedClawbot({
      userId,
      care: careWith({ word: '/', reply: '收到' }),
      lastSpokeAt: originalSpokeAt,
      cursor: 'cursor-0',
    })
    const fake = new FakePush()
    fake.updates = () =>
      spokeUpdate(userId, {
        cursor: 'cursor-0',
        createTime: null,
        messageId: 'msg-same-id',
        text: '/',
      })
    for (let i = 0; i < 3; i += 1) {
      const rows = await queryAll<ChannelRow>(
        `SELECT p.*, up.notify AS prefs_notify
           FROM push_channels p
           LEFT JOIN user_prefs up ON up.user_id = p.user_id
          WHERE p.user_id = ? AND p.provider = 'clawbot'`,
        [userId],
      )
      const row = rows[0]
      if (!row) throw new Error('找不到测试频道')
      await pollClawbotOnce(
        db(),
        userId,
        row,
        deps(fake, { now: NOW + i * MS_PER_MINUTE }),
        { timeoutMs: 100 },
      )
    }
    expect(fake.sends()).toEqual(['【小日子】收到'])
    const after = await queryAll<{ last_spoke_at: string | null }>(
      `SELECT last_spoke_at FROM push_channels WHERE user_id = ? AND provider = 'clawbot'`,
      [userId],
    )
    expect(after[0].last_spoke_at).toBe(originalSpokeAt)
  })

  it('另一路已经收到更晚的一句时，这一句刷新用的话仍然回；按那一句的编号去重', async () => {
    const row = await seedClawbot({
      userId: 'u-older-slash',
      care: careWith({ word: '/', reply: '收到' }),
    })
    const fake = new FakePush()
    let call = 0
    fake.updates = () => {
      call += 1
      if (call === 1) {
        return {
          ret: 0,
          get_updates_buf: 'c-other',
          msgs: [
            {
              message_id: 'msg-other',
              from_user_id: 'fake-wx-u-older-slash',
              create_time_ms: NOW - 1000,
              context_token: 'FAKECONTEXT0000',
              item_list: [{ type: 1, text_item: { text: '别的' } }],
            },
          ],
        }
      }
      return {
        ret: 0,
        get_updates_buf: 'c-slash',
        msgs: [
          {
            message_id: 'msg-slash-older',
            from_user_id: 'fake-wx-u-older-slash',
            create_time_ms: NOW - 5000,
            context_token: 'FAKECONTEXT0000',
            item_list: [{ type: 1, text_item: { text: '/' } }],
          },
        ],
      }
    }
    await pollClawbotOnce(db(), 'u-older-slash', row, deps(fake), {
      timeoutMs: 100,
    })
    await pollClawbotOnce(db(), 'u-older-slash', row, deps(fake), {
      timeoutMs: 100,
    })
    expect(fake.sends()).toEqual(['【小日子】收到'])
    const logs = (await logsFor('u-older-slash')).filter(
      (l) => l.kind === 'alert',
    )
    expect(logs).toHaveLength(1)
    expect(logs[0].dedupe_key).toBe('reply:msg-slash-older')
  })

  it('一路收到「/」，另一路收到「/」加后面一句别的，两种先后都只回一次、都不漏', async () => {
    for (const order of ['slash-first', 'both-first'] as const) {
      await prepareDatabase()
      const userId = `u-split-${order}`
      const row = await seedClawbot({
        userId,
        care: careWith({ word: '/', reply: '收到' }),
      })
      const slashMsg = {
        message_id: 'msg-slash',
        from_user_id: `fake-wx-${userId}`,
        create_time_ms: NOW - 5000,
        context_token: 'FAKECONTEXT0000',
        item_list: [{ type: 1, text_item: { text: '/' } }],
      }
      const otherMsg = {
        message_id: 'msg-after',
        from_user_id: `fake-wx-${userId}`,
        create_time_ms: NOW - 1000,
        context_token: 'FAKECONTEXT0000',
        item_list: [{ type: 1, text_item: { text: '别的' } }],
      }
      const onlySlash = {
        ret: 0,
        get_updates_buf: 'c-slash',
        msgs: [slashMsg],
      }
      const both = {
        ret: 0,
        get_updates_buf: 'c-both',
        msgs: [slashMsg, otherMsg],
      }
      const fake = new FakePush()
      let call = 0
      fake.updates = () => {
        call += 1
        if (call === 1) return order === 'slash-first' ? onlySlash : both
        return order === 'slash-first' ? both : onlySlash
      }
      await pollClawbotOnce(db(), userId, row, deps(fake), { timeoutMs: 100 })
      await pollClawbotOnce(db(), userId, row, deps(fake), { timeoutMs: 100 })
      expect(fake.sends(), order).toEqual(['【小日子】收到'])
      expect(
        (await logsFor(userId)).filter((l) => l.kind === 'alert'),
        order,
      ).toHaveLength(1)
    }
  })

  it('换绑后的旧进度收到刷新用的话也不回', async () => {
    const row = await seedClawbot({
      userId: 'u-rebind-reply',
      care: careWith({ word: '/', reply: '收到' }),
    })
    await execSql(
      `UPDATE push_channels SET id = ?, updates_cursor = 'c-new-binding'
        WHERE id = ? AND user_id = 'u-rebind-reply'`,
      [newUuidV7(), row.id],
    )
    const fake = new FakePush()
    fake.updates = () =>
      spokeUpdate('u-rebind-reply', {
        cursor: 'c-old',
        messageId: 'msg-old-binding',
        text: '/',
      })
    await pollClawbotOnce(db(), 'u-rebind-reply', row, deps(fake), {
      timeoutMs: 100,
    })
    expect(fake.sends()).toEqual([])
  })
})

describe('几条没回提醒我', () => {
  it('第 8 条才接一次，写真的条数；第 9 条不再接', async () => {
    const row = await seedClawbot({
      userId: 'u-ten',
      care: careWith({}),
      lastSpokeAt: new Date(NOW - 10_000).toISOString(),
    })
    expect(row.id).toBeTruthy()
    const fake = new FakePush()
    for (let i = 1; i <= 9; i += 1) {
      await deliver(
        db(),
        {
          userId: 'u-ten',
          title: `消息${i}`,
          lines: [],
          kind: 'summary',
          dedupeKey: `k-${i}`,
          via: 'clawbot',
        },
        deps(fake),
      )
    }
    const sends = fake.sends()
    expect(sends[7]).toBe(
      '【小日子】消息8\n连着 8 条没回了，回我一个「/」，就能接着收提醒',
    )
    expect(sends[8]).not.toContain('条没回了')
    // 第 8 条里记下了 tenSaid
    const logs = await logsFor('u-ten')
    expect(JSON.parse(logs[7].items).tenSaid).toBe(true)
    expect(JSON.parse(logs[8].items).tenSaid).toBeUndefined()
  })

  it('可改第几条、话和刷新用的话；关了就不接', async () => {
    await seedClawbot({
      userId: 'u-ten-custom',
      care: careWith({
        word: '在',
        ten: {
          enabled: true,
          at: 9,
          text: '还有 {几条} 条，回「{刷新用的话}」',
        },
      }),
      lastSpokeAt: new Date(NOW - 10_000).toISOString(),
    })
    const fake = new FakePush()
    for (let i = 1; i <= 9; i += 1) {
      await deliver(
        db(),
        {
          userId: 'u-ten-custom',
          title: `m${i}`,
          lines: [],
          kind: 'summary',
          dedupeKey: `kc-${i}`,
          via: 'clawbot',
        },
        deps(fake),
      )
    }
    expect(fake.sends()[7]).toBe('【小日子】m8')
    expect(fake.sends()[8]).toBe(
      '【小日子】m9\n（还能再发 1 条，回我一个字就能接着收）\n还有 9 条，回「在」',
    )

    await prepareDatabase()
    await seedClawbot({
      userId: 'u-ten-off',
      care: careWith({ ten: { enabled: false, at: 8 } }),
      lastSpokeAt: new Date(NOW - 10_000).toISOString(),
    })
    const fake2 = new FakePush()
    for (let i = 1; i <= 8; i += 1) {
      await deliver(
        db(),
        {
          userId: 'u-ten-off',
          title: `o${i}`,
          lines: [],
          kind: 'summary',
          dedupeKey: `ko-${i}`,
          via: 'clawbot',
        },
        deps(fake2),
      )
    }
    expect(fake2.sends().join('\n')).not.toContain('条没回了')
  })

  it('那一条改用 Server酱 时不带这句、也不算说过；下次 ClawBot 成功再接上', async () => {
    const row = await seedClawbot({
      userId: 'u-ten-fallback',
      care: careWith({}),
      lastSpokeAt: new Date(NOW - 10_000).toISOString(),
    })
    await seedServerchan('u-ten-fallback')
    const fake = new FakePush()
    for (let i = 1; i <= 7; i += 1) {
      await deliver(
        db(),
        {
          userId: 'u-ten-fallback',
          title: `f${i}`,
          lines: [],
          kind: 'summary',
          dedupeKey: `kf-${i}`,
          via: 'clawbot',
        },
        deps(fake),
      )
    }
    fake.sendClawbot = () => ({ ret: -2 })
    const fallback = await deliver(
      db(),
      {
        userId: 'u-ten-fallback',
        title: 'f8',
        lines: [],
        kind: 'summary',
        dedupeKey: 'kf-8',
        via: 'auto',
      },
      deps(fake),
    )
    expect(fallback).toMatchObject({ status: 'sent', via: 'serverchan', fellBack: true })
    expect(fake.serverchanSends().at(-1)).not.toContain('条没回了')
    const logs = await logsFor('u-ten-fallback')
    expect(logs.every((l) => JSON.parse(l.items).tenSaid !== true)).toBe(true)
    // 真的说一次话，把停了的状态变回正常（说话时间还是同一个，条数仍从这次说话数）
    fake.sendClawbot = () => ({ ret: 0, message_id: 'ok' })
    fake.updates = () =>
      spokeUpdate('u-ten-fallback', {
        cursor: 'cursor-after-speak',
        createTime: NOW - 10_000,
        text: '别的',
      })
    await pollClawbotOnce(db(), 'u-ten-fallback', row, deps(fake), {
      timeoutMs: 100,
    })
    const sendsBefore = fake.sends().length
    // 真的发出去第 9 条，仍然算第 8 条并接上这句
    await deliver(
      db(),
      {
        userId: 'u-ten-fallback',
        title: 'f9',
        lines: [],
        kind: 'summary',
        dedupeKey: 'kf-9',
        via: 'clawbot',
      },
      deps(fake),
    )
    expect(fake.sends().length).toBe(sendsBefore + 1)
    expect(fake.sends().at(-1)).toContain('f9')
    expect(fake.sends().at(-1)).toContain('连着 8 条没回了')
  })

  it('快满一天那句不接，算说过了；总长不超 1500 字且接的这句完整', async () => {
    const row = await seedClawbot({
      userId: 'u-ten-nudge',
      care: careWith({}),
      lastSpokeAt: new Date(NOW - 21 * MS_PER_HOUR).toISOString(),
    })
    // 先发 7 条，再去发「快满一天」（第 8 条）
    const fake = new FakePush()
    for (let i = 1; i <= 7; i += 1) {
      await deliver(
        db(),
        {
          userId: 'u-ten-nudge',
          title: `n${i}`,
          lines: [],
          kind: 'summary',
          dedupeKey: `kn-${i}`,
          via: 'clawbot',
        },
        deps(fake, { now: NOW - 21 * MS_PER_HOUR + i * 1000 }),
      )
    }
    await dispatchNearDayNudges(db(), [row], new Set(), deps(fake), NOW)
    const nudgeText = fake.sends().at(-1) ?? ''
    expect(nudgeText).toContain('快一天没说话了')
    expect(nudgeText).not.toContain('条没回了')
    await deliver(
      db(),
      {
        userId: 'u-ten-nudge',
        title: 'after',
        lines: [],
        kind: 'summary',
        dedupeKey: 'kn-after',
        via: 'clawbot',
      },
      deps(fake),
    )
    expect(fake.sends().at(-1)).not.toContain('条没回了')

    await prepareDatabase()
    await seedClawbot({
      userId: 'u-long',
      care: careWith({}),
      lastSpokeAt: new Date(NOW - 10_000).toISOString(),
    })
    const fake2 = new FakePush()
    for (let i = 1; i <= 8; i += 1) {
      await deliver(
        db(),
        {
          userId: 'u-long',
          title: `l${i}`,
          lines: i === 8 ? ['字'.repeat(1500)] : [],
          kind: 'summary',
          dedupeKey: `kl-${i}`,
          via: 'clawbot',
        },
        deps(fake2),
      )
    }
    const last = fake2.sends().at(-1) ?? ''
    expect(last.length).toBeLessThanOrEqual(1500)
    expect(last.endsWith('连着 8 条没回了，回我一个「/」，就能接着收提醒')).toBe(true)
  })
})

describe('快满一天提醒', () => {
  it('满 20 小时、不到 24 小时、ClawBot 正常、开着才发；只用 ClawBot 不改用 Server酱', async () => {
    const row = await seedClawbot({
      userId: 'u-nudge-send',
      care: careWith({}),
      lastSpokeAt: new Date(NOW - 20 * MS_PER_HOUR - 60_000).toISOString(),
    })
    await seedServerchan('u-nudge-send')
    const fake = new FakePush()
    const sent = await dispatchNearDayNudges(db(), [row], new Set(), deps(fake), NOW)
    expect(sent).toBe(1)
    expect(fake.sends()).toHaveLength(1)
    expect(fake.sends()[0]).toBe(
      '【小日子】快一天没说话了，回我一个「/」，就能接着收提醒',
    )
    expect(fake.serverchanSends()).toEqual([])
    const logs = await logsFor('u-nudge-send')
    expect(logs).toHaveLength(1)
    expect(logs[0].kind).toBe('alert')
    expect(logs[0].dedupe_key).toBe(
      `nudge:${new Date(NOW - 20 * MS_PER_HOUR - 60_000).toISOString()}`,
    )
    expect(JSON.parse(logs[0].items).tenSaid).toBe(true)
    // 同一分钟再跑不再发
    const fake2 = new FakePush()
    await dispatchNearDayNudges(db(), [row], new Set(), deps(fake2), NOW)
    expect(fake2.sends()).toEqual([])
  })

  it('不到 20 小时、满 24 小时、关了开关、关了全部提醒、条数用完、停了/断开都不发', async () => {
    const cases: Array<{
      name: string
      options: Partial<SeedOptions>
      now?: number
    }> = [
      {
        name: 'too-early',
        options: { lastSpokeAt: new Date(NOW - 20 * MS_PER_HOUR + 60_000).toISOString() },
      },
      {
        name: 'too-late',
        options: { lastSpokeAt: new Date(NOW - 24 * MS_PER_HOUR).toISOString() },
      },
      {
        name: 'nudge-off',
        options: {
          care: careWith({ nudge: { enabled: false } }),
          lastSpokeAt: new Date(NOW - 21 * MS_PER_HOUR).toISOString(),
        },
      },
      {
        name: 'master-off',
        options: {
          master: false,
          lastSpokeAt: new Date(NOW - 21 * MS_PER_HOUR).toISOString(),
        },
      },
      {
        name: 'paused',
        options: {
          state: 'paused',
          lastSpokeAt: new Date(NOW - 21 * MS_PER_HOUR).toISOString(),
        },
      },
      {
        name: 'broken',
        options: {
          state: 'broken',
          lastSpokeAt: new Date(NOW - 21 * MS_PER_HOUR).toISOString(),
        },
      },
    ]
    for (const item of cases) {
      await prepareDatabase()
      const row = await seedClawbot({
        userId: `u-nudge-${item.name}`,
        ...item.options,
      })
      const fake = new FakePush()
      await dispatchNearDayNudges(db(), [row], new Set(), deps(fake), item.now ?? NOW)
      expect(fake.sends(), item.name).toEqual([])
    }
    // 条数用完：先发满 10 条
    await prepareDatabase()
    const row = await seedClawbot({
      userId: 'u-nudge-full',
      lastSpokeAt: new Date(NOW - 21 * MS_PER_HOUR).toISOString(),
    })
    const fake = new FakePush()
    for (let i = 1; i <= 10; i += 1) {
      await deliver(
        db(),
        {
          userId: 'u-nudge-full',
          title: `x${i}`,
          lines: [],
          kind: 'summary',
          dedupeKey: `kx-${i}`,
          via: 'clawbot',
        },
        deps(fake, { now: NOW - 21 * MS_PER_HOUR + i * 1000 }),
      )
    }
    const fake2 = new FakePush()
    await dispatchNearDayNudges(db(), [row], new Set(), deps(fake2), NOW)
    expect(fake2.sends()).toEqual([])
  })

  it('发不出去不改用 Server酱，也不再试', async () => {
    const row = await seedClawbot({
      userId: 'u-nudge-fail',
      lastSpokeAt: new Date(NOW - 21 * MS_PER_HOUR).toISOString(),
    })
    await seedServerchan('u-nudge-fail')
    const fake = new FakePush()
    fake.sendClawbot = () => ({ ret: -1 })
    await dispatchNearDayNudges(db(), [row], new Set(), deps(fake), NOW)
    expect(fake.sends()).toHaveLength(1)
    expect(fake.serverchanSends()).toEqual([])
    const fake2 = new FakePush()
    await dispatchNearDayNudges(
      db(),
      [row],
      new Set(),
      deps(fake2),
      NOW + MS_PER_MINUTE,
    )
    expect(fake2.sends()).toEqual([])
    expect(fake2.serverchanSends()).toEqual([])
  })

  it('发之前用库里最新的 last_spoke_at 再对一次，变了就不发也不占位', async () => {
    const oldSpokeAt = new Date(NOW - 21 * MS_PER_HOUR).toISOString()
    const row = await seedClawbot({
      userId: 'u-nudge-spoke-again',
      lastSpokeAt: oldSpokeAt,
    })
    // 选完人以后，他在网页那边又说了话，库里已经是最新的时间。
    await execSql(
      `UPDATE push_channels SET last_spoke_at = ?
        WHERE user_id = 'u-nudge-spoke-again' AND provider = 'clawbot'`,
      [new Date(NOW - 60_000).toISOString()],
    )
    const fake = new FakePush()
    await dispatchNearDayNudges(db(), [row], new Set(), deps(fake), NOW)
    expect(fake.sends()).toEqual([])
    expect(fake.calls).toEqual([])
    expect(await logsFor('u-nudge-spoke-again')).toEqual([])
  })

  it('一次最多发 10 个快满一天，按提醒时间从早到晚，多的下一分钟接着发', async () => {
    const total = 25
    for (let i = 0; i < total; i += 1) {
      await seedClawbot({
        userId: `u-nudge-cap-${String(i).padStart(2, '0')}`,
        lastSpokeAt: new Date(
          NOW - 23 * MS_PER_HOUR + i * MS_PER_MINUTE,
        ).toISOString(),
        createdAt: new Date(NOW - 48 * MS_PER_HOUR).toISOString(),
      })
    }
    const rows = await queryAll<ChannelRow>(
      `SELECT p.id, p.user_id, p.provider, p.secret_encrypted, p.enabled,
              p.last_success_at, p.last_error, p.session_encrypted,
              p.updates_cursor, p.last_spoke_at, p.state, p.created_at,
              up.notify AS prefs_notify
         FROM push_channels p
         LEFT JOIN user_prefs up ON up.user_id = p.user_id
        WHERE p.provider = 'clawbot'`,
    )
    const sentUsers = async (): Promise<string[]> =>
      (
        await queryAll<{ user_id: string }>(
          `SELECT DISTINCT user_id FROM push_log
            WHERE kind = 'alert' AND dedupe_key LIKE 'nudge:%'
            ORDER BY user_id`,
        )
      ).map((row) => row.user_id)

    for (let round = 0; round < 3; round += 1) {
      const fake = new FakePush()
      const now = NOW + round * MS_PER_MINUTE
      await dispatchNearDayNudges(db(), rows, new Set(), deps(fake, { now }), now)
      expect(fake.sends(), `第 ${round + 1} 轮`).toHaveLength(
        round === 2 ? total - 20 : 10,
      )
    }
    const users = await sentUsers()
    expect(users).toEqual(
      Array.from(
        { length: total },
        (_, i) => `u-nudge-cap-${String(i).padStart(2, '0')}`,
      ),
    )
    // 第一轮按提醒时间从早到晚：最早说的先发
    const firstTen = await queryAll<{ user_id: string }>(
      `SELECT user_id FROM push_log
        WHERE kind = 'alert' AND dedupe_key LIKE 'nudge:%'
          AND created_at = ?
        ORDER BY user_id`,
      [new Date(NOW).toISOString()],
    )
    expect(firstTen.map((row) => row.user_id)).toEqual(
      Array.from(
        { length: 10 },
        (_, i) => `u-nudge-cap-${String(i).padStart(2, '0')}`,
      ),
    )
  })

  it('120 个人等着提醒：第一次就发 10 个，12 次以内发完，一次运行查询留足余量', async () => {
    const total = 120
    for (let i = 0; i < total; i += 1) {
      await seedClawbot({
        userId: `u-nudge-120-${String(i).padStart(3, '0')}`,
        lastSpokeAt: new Date(
          NOW - 23 * MS_PER_HOUR + i * MS_PER_MINUTE,
        ).toISOString(),
        createdAt: new Date(NOW - 48 * MS_PER_HOUR).toISOString(),
      })
    }
    const rows = await queryAll<ChannelRow>(
      `SELECT p.id, p.user_id, p.provider, p.secret_encrypted, p.enabled,
              p.last_success_at, p.last_error, p.session_encrypted,
              p.updates_cursor, p.last_spoke_at, p.state, p.created_at,
              up.notify AS prefs_notify
         FROM push_channels p
         LEFT JOIN user_prefs up ON up.user_id = p.user_id
        WHERE p.provider = 'clawbot'`,
    )
    expect(rows).toHaveLength(total)
    const counter: DbOperationCounter = {
      prepare: 0,
      bind: 0,
      exec: 0,
      batch: 0,
    }
    const countingDb = createCountingDb(counter)
    const sentPerRound: number[] = []
    for (let round = 0; round < 12; round += 1) {
      const fake = new FakePush()
      const now = NOW + round * MS_PER_MINUTE
      await dispatchNearDayNudges(
        createDb(testEnvWithDb(countingDb)),
        rows,
        new Set(),
        deps(fake, { now }),
        now,
      )
      const sent = fake.sends().length
      sentPerRound.push(sent)
      expect(sent, `第 ${round + 1} 轮`).toBeLessThanOrEqual(10)
      if (round === 0) {
        expect(sent).toBe(10)
        const operations =
          counter.prepare + counter.bind + counter.exec + counter.batch
        expect(operations).toBeLessThan(1000)
      }
    }
    expect(sentPerRound.reduce((sum, value) => sum + value, 0)).toBe(total)
    const sentUsers = await queryAll<{ count: number }>(
      `SELECT COUNT(DISTINCT user_id) AS count FROM push_log
        WHERE kind = 'alert' AND dedupe_key LIKE 'nudge:%'`,
    )
    expect(sentUsers[0].count).toBe(total)
  })

  it('50 个人一起到点：一次运行对外请求不超过 45，最多 10 个快满一天', async () => {
    for (let i = 0; i < 50; i += 1) {
      await seedClawbot({
        userId: `u-nudge-50-${String(i).padStart(2, '0')}`,
        care: careWith({ word: '在', reply: '收到' }),
        lastSpokeAt: new Date(
          NOW - 23 * MS_PER_HOUR + i * 10_000,
        ).toISOString(),
        createdAt: new Date(NOW - 48 * MS_PER_HOUR).toISOString(),
        cursor: `cursor-50-${i}`,
      })
    }
    const fake = new FakePush()
    fake.updates = () => {
      const last = fake.calls.filter((call) => call.kind === 'updates').at(-1)
      const token = last?.token ?? ''
      const userId = token.replace(/^FAKETOKEN-/, '')
      return {
        ret: 0,
        get_updates_buf: `next-${last?.cursor ?? ''}`,
        msgs: [
          {
            message_id: `msg-${userId}`,
            from_user_id: `fake-wx-${userId}`,
            create_time_ms: NOW - 500,
            context_token: 'FAKECONTEXT0000',
            item_list: [{ type: 1, text_item: { text: '在' } }],
          },
        ],
      }
    }
    await runPollClawbot({
      key: testKey(),
      getDb: () => db(),
      fetch: fake.fetch,
      now: () => NOW,
      random: () => 1,
      assistant: false,
    })
    expect(fake.calls.length).toBeLessThanOrEqual(45)
    expect(fake.sends().filter((text) => text.includes('快一天没说话了')).length)
      .toBeLessThanOrEqual(10)
    expect(fake.sends().filter((text) => text === '【小日子】收到').length).toBe(
      10,
    )
  })

  it('查发送记录只查最近 24 小时的', async () => {
    const row = await seedClawbot({
      userId: 'u-nudge-window',
      lastSpokeAt: new Date(NOW - 21 * MS_PER_HOUR).toISOString(),
    })
    const statements: string[] = []
    const rawDb = Reflect.get(env, 'DB') as Env['DB']
    const spyDb = new Proxy(rawDb as unknown as object, {
      get(target, prop) {
        const value = Reflect.get(target, prop)
        if (typeof value !== 'function') return value
        if (prop === 'prepare') {
          return (query: string) => {
            statements.push(query)
            return (value as (q: string) => unknown).call(target, query)
          }
        }
        return (...args: unknown[]) =>
          (value as (...a: unknown[]) => unknown).apply(target, args)
      },
    }) as unknown as Env['DB']
    // 直接走定时任务里的合并查询路径：给 dispatch 看发送记录的那条 SQL。
    const fake = new FakePush()
    await dispatchNearDayNudges(
      createDb(testEnvWithDb(spyDb)),
      [row],
      new Set(),
      deps(fake),
      NOW,
    )
    const logQuery = statements.find(
      (sql) => sql.includes('FROM push_log') && sql.includes('items LIKE'),
    )
    expect(logQuery).toBeTruthy()
    expect(logQuery).toMatch(/created_at\s*(>=|>)\s*\?/)
  })

  it('同时跑两个只发一句；按存着的时区算夜里', async () => {
    const row = await seedClawbot({
      userId: 'u-nudge-race',
      lastSpokeAt: new Date(NOW - 21 * MS_PER_HOUR).toISOString(),
    })
    const fake = new FakePush()
    const results = await Promise.all([
      dispatchNearDayNudges(db(), [row], new Set(), deps(fake), NOW),
      dispatchNearDayNudges(db(), [row], new Set(), deps(fake), NOW),
    ])
    expect(results.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(2)
    expect(fake.sends()).toHaveLength(1)

    // 洛杉矶当地 23:30 不发
    await prepareDatabase()
    const laNow = Date.UTC(2026, 11, 16, 7, 30, 0) // 洛杉矶 2026-12-15 23:30 PST
    const laRow = await seedClawbot({
      userId: 'u-nudge-la-night',
      tz: 'America/Los_Angeles',
      lastSpokeAt: new Date(laNow - 21 * MS_PER_HOUR).toISOString(),
      createdAt: new Date(laNow - 48 * MS_PER_HOUR).toISOString(),
    })
    const fakeLa = new FakePush()
    await dispatchNearDayNudges(db(), [laRow], new Set(), deps(fakeLa, { now: laNow }), laNow)
    expect(fakeLa.sends()).toEqual([])
  })

  it('定时 Worker 一次运行里：5 个人要回一句、2 个人要提醒，请求不超过 45，日志里没有字', async () => {
    const durations: number[] = []
    const measurements: Array<{
      external: number
      sends: number
      db: DbOperationCounter
    }> = []
    for (let round = 0; round < 3; round += 1) {
      await prepareDatabase()
      output = []
      for (let i = 0; i < 5; i += 1) {
        await seedClawbot({
          userId: `u-measure-reply-${i}`,
          care: careWith({ word: '在', reply: `回一句秘密${i}` }),
          lastSpokeAt: new Date(NOW - 5 * MS_PER_MINUTE).toISOString(),
          cursor: `cursor-reply-${i}`,
        })
      }
      for (let i = 0; i < 2; i += 1) {
        await seedClawbot({
          userId: `u-measure-nudge-${i}`,
          care: careWith({}),
          lastSpokeAt: new Date(NOW - 21 * MS_PER_HOUR).toISOString(),
        })
      }
      // 其余 3 个平常的，这一分钟被选到也不说话
      for (let i = 0; i < 3; i += 1) {
        await seedClawbot({
          userId: `u-measure-idle-${i}`,
          lastSpokeAt: new Date(NOW - 5 * MS_PER_MINUTE).toISOString(),
        })
      }
      const fake = new FakePush()
      fake.updates = (cursor) => {
        const match = /^cursor-reply-(\d+)$/.exec(cursor)
        if (!match) return { ret: 0, msgs: [], get_updates_buf: cursor }
        const index = Number(match[1])
        const userId = `u-measure-reply-${index}`
        return {
          ret: 0,
          get_updates_buf: `next-${cursor}`,
          msgs: [
            {
              from_user_id: `fake-wx-${userId}`,
              create_time_ms: NOW - 500,
              context_token: 'FAKECONTEXT0000',
              item_list: [{ type: 1, text_item: { text: '在' } }],
            },
          ],
        }
      }
      const counter: DbOperationCounter = {
        prepare: 0,
        bind: 0,
        exec: 0,
        batch: 0,
      }
      const countingDb = createCountingDb(counter)
      const jobDeps = {
        key: testKey(),
        getDb: () => createDb(testEnvWithDb(countingDb)),
        fetch: fake.fetch,
        now: () => NOW,
        random: () => 1,
        assistant: false,
      }
      const startedAt = performance.now()
      await runPollClawbot(jobDeps)
      const elapsed = Math.max(0, Math.round(performance.now() - startedAt))
      durations.push(elapsed)
      const sends = fake.sends()
      expect(sends.length).toBeGreaterThanOrEqual(7)
      expect(sends.filter((t) => t.includes('回一句秘密')).length).toBe(5)
      expect(sends.filter((t) => t.includes('快一天没说话了')).length).toBe(2)
      expect(fake.calls.length).toBeLessThanOrEqual(45)
      measurements.push({
        external: fake.calls.length,
        sends: sends.length,
        db: { ...counter },
      })
      const logText = output.join('\n')
      for (const secret of [
        FRIEND_SECRET,
        '回一句秘密',
        '快一天没说话了',
        '在',
      ]) {
        expect(logText, `日志出现 ${secret}`).not.toContain(secret)
      }
      const dbText = JSON.stringify(
        await queryAll(`SELECT * FROM push_log`),
      )
      for (const secret of [FRIEND_SECRET, '回一句秘密', '快一天没说话了']) {
        expect(dbText, `push_log 出现 ${secret}`).not.toContain(secret)
      }
    }
    const average =
      Math.round(
        (durations.reduce((sum, value) => sum + value, 0) / durations.length) *
          100,
      ) / 100
    const max = Math.max(...durations)
    vi.restoreAllMocks()
    console.log(
      `MEASURE cron-care avg=${average}ms max=${max}ms rounds=${JSON.stringify(measurements)}`,
    )
    expect(Math.max(...measurements.map((m) => m.external))).toBeLessThanOrEqual(45)
  })

  it('夜里才变成要提醒：早上 8 点还不到 24 小时就 8 点发，否则不发', async () => {
    const tz = 'Asia/Shanghai'
    const almost = zonedDateTimeToInstant('2026-12-15', '11:00', tz)
    const row = await seedClawbot({
      userId: 'u-night-enable',
      tz,
      lastSpokeAt: new Date(almost).toISOString(),
      createdAt: new Date(almost - MS_PER_HOUR).toISOString(),
    })
    const before = zonedDateTimeToInstant('2026-12-16', '07:59', tz)
    const atEight = zonedDateTimeToInstant('2026-12-16', '08:00', tz)
    const fakeBefore = new FakePush()
    await dispatchNearDayNudges(db(), [row], new Set(), deps(fakeBefore, { now: before }), before)
    expect(fakeBefore.sends()).toEqual([])
    const fakeAt = new FakePush()
    await dispatchNearDayNudges(db(), [row], new Set(), deps(fakeAt, { now: atEight }), atEight)
    expect(fakeAt.sends()).toHaveLength(1)

    await prepareDatabase()
    const exact = zonedDateTimeToInstant('2026-12-15', '08:00', tz)
    const row2 = await seedClawbot({
      userId: 'u-night-enable-exact',
      tz,
      lastSpokeAt: new Date(exact).toISOString(),
      createdAt: new Date(exact - MS_PER_HOUR).toISOString(),
    })
    const fakeExact = new FakePush()
    await dispatchNearDayNudges(
      db(),
      [row2],
      new Set(),
      deps(fakeExact, { now: zonedDateTimeToInstant('2026-12-16', '08:00', tz) }),
      zonedDateTimeToInstant('2026-12-16', '08:00', tz),
    )
    expect(fakeExact.sends()).toEqual([])
  })

  it('选人：停了的在前，自动回的每分钟收、排在平常的前面；超过 10 个轮换', async () => {
    for (let i = 0; i < 12; i += 1) {
      const userId = `u-sel-reply-${i}`
      await seedClawbot({
        userId,
        care: careWith({ word: '在', reply: '收到' }),
        lastSpokeAt: new Date(NOW - 5 * MS_PER_MINUTE).toISOString(),
      })
    }
    const rows = await queryAll<ChannelRow>(
      `SELECT p.id, p.user_id, p.provider, p.secret_encrypted, p.enabled,
              p.last_success_at, p.last_error, p.session_encrypted,
              p.updates_cursor, p.last_spoke_at, p.state, p.created_at,
              up.notify AS prefs_notify
         FROM push_channels p
         LEFT JOIN user_prefs up ON up.user_id = p.user_id`,
    )
    // 自动回的不管平时分到哪一分钟都要收，且一次最多 10 个
    for (let minute = 0; minute < 4; minute += 1) {
      const selected = selectClawbotChannels(
        rows,
        NOW + minute * MS_PER_MINUTE,
      )
      expect(selected).toHaveLength(10)
      expect(selected.every((row) => row.user_id.startsWith('u-sel-reply-'))).toBe(
        true,
      )
    }
    // 12 个人多轮都轮得到
    const seen = new Set<string>()
    for (let minute = 0; minute < 6; minute += 1) {
      for (const row of selectClawbotChannels(
        rows,
        NOW + minute * MS_PER_MINUTE,
      )) {
        seen.add(row.user_id)
      }
    }
    expect(seen.size).toBe(12)

    // 停了的排在自动回的前面
    await execSql(
      `UPDATE push_channels SET state = 'paused' WHERE user_id = 'u-sel-reply-0'`,
    )
    const withPaused = await queryAll<ChannelRow>(
      `SELECT p.id, p.user_id, p.provider, p.secret_encrypted, p.enabled,
              p.last_success_at, p.last_error, p.session_encrypted,
              p.updates_cursor, p.last_spoke_at, p.state, p.created_at,
              up.notify AS prefs_notify
         FROM push_channels p
         LEFT JOIN user_prefs up ON up.user_id = p.user_id`,
    )
    const selected = selectClawbotChannels(withPaused, NOW)
    expect(selected[0].user_id).toBe('u-sel-reply-0')
  })

  it('存着的时区决定几点提醒：洛杉矶、北京、夏令时换表、半小时时区、四种说话时间', async () => {
    const cases: Array<{
      tz: string
      spokeDate: string
      spokeTime: string
      remindDate: string
      remindTime: string
    }> = [
      {
        tz: 'Asia/Shanghai',
        spokeDate: '2026-12-15',
        spokeTime: '02:30',
        remindDate: '2026-12-15',
        remindTime: '22:30',
      },
      {
        tz: 'Asia/Shanghai',
        spokeDate: '2026-12-15',
        spokeTime: '03:10',
        remindDate: '2026-12-15',
        remindTime: '22:50',
      },
      {
        tz: 'Asia/Shanghai',
        spokeDate: '2026-12-15',
        spokeTime: '12:00',
        remindDate: '2026-12-16',
        remindTime: '08:00',
      },
      {
        tz: 'Asia/Shanghai',
        spokeDate: '2026-12-15',
        spokeTime: '23:30',
        remindDate: '2026-12-16',
        remindTime: '19:30',
      },
      {
        tz: 'America/Los_Angeles',
        spokeDate: '2026-12-15',
        spokeTime: '02:30',
        remindDate: '2026-12-15',
        remindTime: '22:30',
      },
      {
        tz: 'America/Los_Angeles',
        spokeDate: '2026-12-15',
        spokeTime: '03:10',
        remindDate: '2026-12-15',
        remindTime: '22:50',
      },
      {
        tz: 'America/Los_Angeles',
        spokeDate: '2026-12-15',
        spokeTime: '12:00',
        remindDate: '2026-12-16',
        remindTime: '08:00',
      },
      {
        tz: 'America/Los_Angeles',
        spokeDate: '2026-12-15',
        spokeTime: '23:30',
        remindDate: '2026-12-16',
        remindTime: '19:30',
      },
      {
        // 2026-03-08 洛杉矶换夏令时：20 小时后的当地钟点跳了一小时
        tz: 'America/Los_Angeles',
        spokeDate: '2026-03-07',
        spokeTime: '12:00',
        remindDate: '2026-03-08',
        remindTime: '09:00',
      },
      {
        tz: 'Asia/Kolkata',
        spokeDate: '2026-12-15',
        spokeTime: '02:30',
        remindDate: '2026-12-15',
        remindTime: '22:30',
      },
      {
        tz: 'Asia/Kolkata',
        spokeDate: '2026-12-15',
        spokeTime: '03:10',
        remindDate: '2026-12-15',
        remindTime: '22:50',
      },
      {
        tz: 'Asia/Kolkata',
        spokeDate: '2026-12-15',
        spokeTime: '12:00',
        remindDate: '2026-12-16',
        remindTime: '08:00',
      },
      {
        tz: 'Asia/Kolkata',
        spokeDate: '2026-12-15',
        spokeTime: '23:30',
        remindDate: '2026-12-16',
        remindTime: '19:30',
      },
    ]
    for (const [index, item] of cases.entries()) {
      await prepareDatabase()
      const spokeMs = zonedDateTimeToInstant(
        item.spokeDate,
        item.spokeTime,
        item.tz,
      )
      const remindMs = zonedDateTimeToInstant(
        item.remindDate,
        item.remindTime,
        item.tz,
      )
      const userId = `u-tz-${index}`
      const row = await seedClawbot({
        userId,
        tz: item.tz,
        lastSpokeAt: new Date(spokeMs).toISOString(),
        createdAt: new Date(spokeMs - MS_PER_HOUR).toISOString(),
      })
      const fakeBefore = new FakePush()
      await dispatchNearDayNudges(
        db(),
        [row],
        new Set(),
        deps(fakeBefore, { now: remindMs - MS_PER_MINUTE }),
        remindMs - MS_PER_MINUTE,
      )
      expect(fakeBefore.sends(), `${item.tz} ${item.spokeTime} 前一分钟`).toEqual([])
      const fakeAt = new FakePush()
      await dispatchNearDayNudges(
        db(),
        [row],
        new Set(),
        deps(fakeAt, { now: remindMs }),
        remindMs,
      )
      expect(
        fakeAt.sends(),
        `${item.tz} ${item.spokeTime} 应在 ${item.remindTime}`,
      ).toHaveLength(1)
    }
  })

  it('管理员由微信助理代发时，定时跳过；接口照样能存', async () => {
    const row = await seedClawbot({
      userId: 'u-admin',
      care: careWith({ word: '在', reply: '收到' }),
      lastSpokeAt: new Date(NOW - 21 * MS_PER_HOUR).toISOString(),
    })
    await execSql(`UPDATE users SET role = 'admin' WHERE id = 'u-admin'`)
    const fake = new FakePush()
    fake.updates = () => spokeUpdate('u-admin', { text: '在' })
    await runPollClawbot({
      key: testKey(),
      getDb: () => db(),
      fetch: fake.fetch,
      now: () => NOW,
      random: () => 1,
      assistant: true,
    })
    expect(fake.calls).toEqual([])
    expect(row.id).toBeTruthy()
    // 服务端照样能存（prefs 层不按角色拦）
    await setCare('u-admin', careWith({ word: '不', reply: null }))
    const stored = await queryAll<{ notify: string }>(
      `SELECT notify FROM user_prefs WHERE user_id = 'u-admin'`,
    )
    expect(JSON.parse(stored[0].notify).clawbot.word).toBe('不')
  })
})
