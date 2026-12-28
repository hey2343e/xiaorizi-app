// 节日祝福走真的定时程序路径：数据库、按当地时间的筛选、合并、去重、
// 失败重试、跳过和并发都按定时任务来，期望的日期、句子和 key 都写死。
import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_NOTIFY,
  type Notify,
} from '../../shared/schemas/notify.ts'
import { DEFAULT_TIME_ZONE } from '../../shared/logic/timezone.ts'
import { encryptText } from '../platform/crypto.ts'
import { createDb } from '../platform/db.ts'
import { getEncryptionKey } from '../platform/secrets.ts'
import { newUuidV7 } from '../platform/id.ts'
import {
  execSql,
  insertUser,
  prepareDatabase,
  queryAll,
} from '../platform/test-utils.ts'
import type { FetchLike } from '../services/push/http.ts'
import { runReminderJob, type ReminderRunStats } from './reminders.ts'

const ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const SENDKEY_BASE = 'SCTFAKEWISHKEY'

function testEnv(): Env {
  return {
    ...(env as unknown as Record<string, unknown>),
    ENCRYPTION_KEY,
  } as Env
}

function testKey(): Uint8Array {
  const key = getEncryptionKey({ ENCRYPTION_KEY })
  if (!key) throw new Error('测试假密钥应当能解析')
  return key
}

function makeNotify(
  patch: {
    master?: boolean
    summary?: Partial<Notify['summary']>
    wish?: Partial<Notify['wish']>
    tz?: string
  } = {},
): Notify {
  return {
    ...DEFAULT_NOTIFY,
    master: patch.master ?? DEFAULT_NOTIFY.master,
    summary: { ...DEFAULT_NOTIFY.summary, ...patch.summary },
    wish: {
      ...DEFAULT_NOTIFY.wish,
      enabled: patch.wish?.enabled ?? true,
      kinds: patch.wish?.kinds
        ? [...patch.wish.kinds]
        : [...DEFAULT_NOTIFY.wish.kinds],
    },
    tz: patch.tz ?? DEFAULT_TIME_ZONE,
  }
}

class FakePush {
  userIdByKey = new Map<string, string>()
  attempts: Array<{
    userId: string
    title: string
    desp: string
    text: string
  }> = []
  sends: Array<{
    userId: string
    title: string
    desp: string
    text: string
  }> = []
  status = 200
  private nextKey = 0

  register(userId: string): string {
    this.nextKey += 1
    const key = `${SENDKEY_BASE}${String(this.nextKey).padStart(12, '0')}`
    this.userIdByKey.set(key, userId)
    return key
  }

  fetch: FetchLike = async (input, init) => {
    const url = String(input)
    const match = /sctapi\.ftqq\.com\/([^/]+)\.send/.exec(url)
    if (!match) throw new Error(`测试不该请求这个地址：${url}`)
    const userId = this.userIdByKey.get(match[1] ?? '') ?? ''
    const form = new URLSearchParams(String(init?.body ?? ''))
    const title = form.get('title') ?? ''
    const desp = form.get('desp') ?? ''
    const text =
      desp === title ||
      title.length === 0 ||
      (title.endsWith('…') && desp.startsWith(title.slice(0, -1)))
        ? desp
        : `${title}\n${desp.startsWith('【小日子】') ? desp.slice('【小日子】'.length) : desp}`
    const record = { userId, title, desp, text }
    this.attempts.push(record)
    if (this.status === 200) this.sends.push(record)
    return new Response(
      JSON.stringify(
        this.status === 200
          ? { code: 0, message: 'ok' }
          : { code: 500, message: 'factory error' },
      ),
      {
        status: this.status,
        headers: { 'content-type': 'application/json' },
      },
    )
  }

  textsFor(userId: string): string[] {
    return this.sends
      .filter((item) => item.userId === userId)
      .map((item) => item.text)
  }
}

async function seedUser(
  fake: FakePush,
  userId: string,
  notify: Notify,
  effects?: Record<string, unknown>,
): Promise<void> {
  await insertUser(
    userId,
    userId.replace(/[^a-z0-9]/gi, '_').slice(0, 32),
  )
  const sendKey = fake.register(userId)
  const secret = await encryptText(testKey(), sendKey, {
    userId,
    purpose: 'push:serverchan',
  })
  if (!secret) throw new Error('测试加密失败')
  await execSql(
    `INSERT INTO push_channels (
       id, user_id, provider, secret_encrypted, enabled,
       last_success_at, last_error, session_encrypted,
       updates_cursor, last_spoke_at, state, created_at
     ) VALUES (?, ?, 'serverchan', ?, 1, NULL, NULL, NULL, NULL, NULL, 'ok', ?)`,
    [newUuidV7(), userId, secret, '2026-01-01T00:00:00.000Z'],
  )
  await execSql(
    `INSERT INTO user_prefs (user_id, notify, effects) VALUES (?, ?, ?)`,
    [
      userId,
      JSON.stringify(notify),
      effects === undefined ? null : JSON.stringify(effects),
    ],
  )
}

async function setNotify(userId: string, notify: Notify): Promise<void> {
  await execSql(`UPDATE user_prefs SET notify = ? WHERE user_id = ?`, [
    JSON.stringify(notify),
    userId,
  ])
}

async function setEffects(
  userId: string,
  effects: Record<string, unknown>,
): Promise<void> {
  await execSql(`UPDATE user_prefs SET effects = ? WHERE user_id = ?`, [
    JSON.stringify(effects),
    userId,
  ])
}

async function seedEvent(options: {
  id: string
  userId: string
  title: string
  date: string
  startTime: string
  endTime: string
  remindMinutes: number
}): Promise<void> {
  await execSql(
    `INSERT INTO events (
       id, user_id, title, note, kind, category_id, date, all_day,
       start_time, end_time, tz, rule_type, rule_params, remind_minutes,
       completed_at, save_id, visibility, created_at, updated_at, deleted_at
     ) VALUES (?, ?, ?, '', 'event', NULL, ?, 0, ?, ?, ?, 'none', NULL, ?, NULL, '', 'private', ?, ?, NULL)`,
    [
      options.id,
      options.userId,
      options.title,
      options.date,
      options.startTime,
      options.endTime,
      DEFAULT_TIME_ZONE,
      options.remindMinutes,
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
    ],
  )
}

async function runAt(iso: string, fake: FakePush): Promise<ReminderRunStats> {
  return runReminderJob({
    key: testKey(),
    getDb: () => createDb(testEnv()),
    fetch: fake.fetch,
    now: () => Date.parse(iso),
  })
}

interface WishLogRow {
  kind: string
  dedupe_key: string
  status: string
  items: string
}

async function logsFor(userId: string): Promise<WishLogRow[]> {
  return queryAll<WishLogRow>(
    `SELECT kind, dedupe_key, status, items FROM push_log
      WHERE user_id = ? ORDER BY created_at ASC, dedupe_key ASC`,
    [userId],
  )
}

async function keysOf(userId: string): Promise<string[]> {
  const rows = await logsFor(userId)
  return rows.map((row) => row.dedupe_key)
}

beforeEach(async () => {
  await prepareDatabase()
})

describe('开关、合并、单独发、同一分钟别的提醒、没节日的日子', () => {
  it('默认关着：圣诞节只发每日汇总，不留 wish 记录', async () => {
    const fake = new FakePush()
    await seedUser(
      fake,
      'u-wish-off',
      makeNotify({ wish: { enabled: false } }),
    )
    await runAt('2026-12-24T23:30:00Z', fake)
    expect(fake.textsFor('u-wish-off')).toEqual(['【小日子】今天没有安排'])
    const rows = await logsFor('u-wish-off')
    expect(rows.map((row) => row.dedupe_key)).toEqual(['summary:2026-12-25'])
    expect(rows[0]?.kind).toBe('summary')
  })

  it('开着且每日汇总也开着：合成一条，祝福在汇总下面另起一行', async () => {
    const fake = new FakePush()
    await seedUser(fake, 'u-wish-on', makeNotify())
    await runAt('2026-12-24T23:30:00Z', fake)
    expect(fake.textsFor('u-wish-on')).toEqual([
      '【小日子】今天没有安排\n圣诞快乐，天冷，围巾戴好。',
    ])
    const rows = await logsFor('u-wish-on')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      kind: 'summary',
      dedupe_key: 'summary:2026-12-25',
      status: 'sent',
    })
    expect(JSON.parse(rows[0]?.items ?? '{}').keys).toEqual([
      'summary:2026-12-25',
      'wish:2026-12-25',
    ])
  })

  it('每日汇总关着：在同一个时间单独发一条祝福', async () => {
    const fake = new FakePush()
    await seedUser(
      fake,
      'u-wish-nosummary',
      makeNotify({ summary: { enabled: false } }),
    )
    // 07:29 还不发，07:30 才发。
    await runAt('2026-12-24T23:29:00Z', fake)
    expect(fake.textsFor('u-wish-nosummary')).toEqual([])
    await runAt('2026-12-24T23:30:00Z', fake)
    expect(fake.textsFor('u-wish-nosummary')).toEqual([
      '【小日子】圣诞快乐，天冷，围巾戴好。',
    ])
    const rows = await logsFor('u-wish-nosummary')
    expect(rows).toEqual([
      expect.objectContaining({
        kind: 'holiday',
        dedupe_key: 'wish:2026-12-25',
        status: 'sent',
      }),
    ])
  })

  it('同一分钟还有一条日程提醒：汇总、祝福、日程合在一条里，顺序固定', async () => {
    const fake = new FakePush()
    await seedUser(fake, 'u-wish-other', makeNotify())
    await seedEvent({
      id: 'ev-wish-other',
      userId: 'u-wish-other',
      title: '站会',
      date: '2026-12-25',
      startTime: '07:45',
      endTime: '08:15',
      remindMinutes: 15,
    })
    await runAt('2026-12-24T23:30:00Z', fake)
    expect(fake.textsFor('u-wish-other')).toEqual([
      '【小日子】今天：1 个日程\n' +
        '祝你今天收到礼物，没收到就自己拆一个。\n\n' +
        '⏰ 15 分钟后：站会',
    ])
    const rows = await logsFor('u-wish-other')
    expect(JSON.parse(rows[0]?.items ?? '{}').keys).toEqual([
      'summary:2026-12-25',
      'wish:2026-12-25',
      'event:ev-wish-other:2026-12-25@2026-12-25T07:45-15',
    ])
  })

  it('没有节日的那天：开了祝福也不发', async () => {
    const fake = new FakePush()
    await seedUser(fake, 'u-wish-notfest', makeNotify())
    await runAt('2026-12-14T23:30:00Z', fake)
    expect(fake.textsFor('u-wish-notfest')).toEqual([
      '【小日子】今天没有安排',
    ])
    expect(await keysOf('u-wish-notfest')).toEqual(['summary:2026-12-15'])
  })
})

describe('晚到补发、跳过、失败重试都用现有那一套', () => {
  it('晚 5 分钟补发，超过 10 分钟记 skipped，不再发', async () => {
    const fake = new FakePush()
    await seedUser(
      fake,
      'u-wish-skip',
      makeNotify({ summary: { enabled: false } }),
    )
    await runAt('2026-12-24T23:41:00Z', fake)
    expect(fake.textsFor('u-wish-skip')).toEqual([])
    const rows = await logsFor('u-wish-skip')
    expect(rows).toEqual([
      expect.objectContaining({
        dedupe_key: 'wish:2026-12-25',
        status: 'skipped',
      }),
    ])
  })

  it('发失败后重试：还是同一句，成功后记成 sent', async () => {
    const fake = new FakePush()
    await seedUser(
      fake,
      'u-wish-retry',
      makeNotify({ summary: { enabled: false } }),
    )
    fake.status = 500
    await runAt('2026-12-24T23:30:00Z', fake)
    expect(fake.textsFor('u-wish-retry')).toEqual([])
    const failed = await logsFor('u-wish-retry')
    expect(failed[0]).toMatchObject({
      dedupe_key: 'wish:2026-12-25',
      status: 'failed',
    })
    fake.status = 200
    await runAt('2026-12-24T23:31:00Z', fake)
    expect(fake.textsFor('u-wish-retry')).toEqual([
      '【小日子】今晚的灯很好看，路过记得看两眼。',
    ])
    expect(fake.attempts).toHaveLength(2)
    expect(fake.attempts[0]?.text).toBe(fake.attempts[1]?.text)
    const rows = await logsFor('u-wish-retry')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      dedupe_key: 'wish:2026-12-25',
      status: 'sent',
    })
  })
})

describe('只选一类；春节、除夕、元旦、中秋', () => {
  it('只选传统类：圣诞不发，端午发；只选现代类反过来', async () => {
    const fake = new FakePush()
    await seedUser(
      fake,
      'u-wish-trad',
      makeNotify({ wish: { enabled: true, kinds: ['traditional'] } }),
    )
    await seedUser(
      fake,
      'u-wish-mod',
      makeNotify({ wish: { enabled: true, kinds: ['modern'] } }),
    )
    await runAt('2026-12-24T23:30:00Z', fake)
    expect(fake.textsFor('u-wish-trad')).toEqual(['【小日子】今天没有安排'])
    expect(fake.textsFor('u-wish-mod')).toEqual([
      '【小日子】今天没有安排\n今晚的灯很好看，路过记得看两眼。',
    ])
    await runAt('2026-06-18T23:30:00Z', fake)
    expect(fake.textsFor('u-wish-trad')).toEqual([
      '【小日子】今天没有安排',
      '【小日子】今天没有安排\n端午到了，天要热起来了，出门带水。',
    ])
    expect(fake.textsFor('u-wish-mod')).toEqual([
      '【小日子】今天没有安排\n今晚的灯很好看，路过记得看两眼。',
      '【小日子】今天没有安排',
    ])
  })

  it('春节当天、除夕、中秋、元旦都发，句子写死', async () => {
    const fake = new FakePush()
    await seedUser(fake, 'u-wish-on', makeNotify())
    await runAt('2026-02-15T23:30:00Z', fake) // 2026-02-16 除夕
    await runAt('2026-02-16T23:30:00Z', fake) // 2026-02-17 春节
    await runAt('2026-09-24T23:30:00Z', fake) // 2026-09-25 中秋
    await runAt('2026-12-31T23:30:00Z', fake) // 2027-01-01 元旦
    expect(fake.textsFor('u-wish-on')).toEqual([
      '【小日子】今天没有安排\n除夕啦。这一年辛苦了，今晚什么都不用做。',
      '【小日子】今天没有安排\n过年好！新的一年，吃好睡好，天天有小事值得高兴。',
      '【小日子】今天没有安排\n月圆了，今天的事做到这里就好，出去走走。',
      '【小日子】今天没有安排\n新的一年第一天，不急着立目标，先吃顿好的。',
    ])
  })
})

describe('单身狗保护计划', () => {
  it('开着时情人节和七夕不发，每日汇总照常；关掉后同一天还发祝福', async () => {
    const fake = new FakePush()
    await seedUser(fake, 'u-wish-solo', makeNotify(), {
      festivalSolo: true,
    })
    await runAt('2026-02-13T23:30:00Z', fake) // 2026-02-14 情人节
    await runAt('2026-08-18T23:30:00Z', fake) // 2026-08-19 七夕
    expect(fake.textsFor('u-wish-solo')).toEqual([
      '【小日子】今天没有安排',
      '【小日子】今天没有安排',
    ])
    expect(await keysOf('u-wish-solo')).toEqual([
      'summary:2026-02-14',
      'summary:2026-08-19',
    ])
    // 汇总已经发过，关掉计划后同一天还能单独补发那句祝福。
    await setEffects('u-wish-solo', { festivalSolo: false })
    await runAt('2026-08-18T23:31:00Z', fake)
    expect(fake.textsFor('u-wish-solo')).toEqual([
      '【小日子】今天没有安排',
      '【小日子】今天没有安排',
      '【小日子】今晚要是天晴，可以找找织女星，夏天最亮的那几颗里就有它。',
    ])
  })

  it('关着计划时情人节照发', async () => {
    const fake = new FakePush()
    await seedUser(fake, 'u-wish-love', makeNotify(), {
      festivalSolo: false,
    })
    await runAt('2026-02-13T23:30:00Z', fake)
    expect(fake.textsFor('u-wish-love')).toEqual([
      '【小日子】今天没有安排\n今天一个人也很好，给自己买点甜的。',
    ])
    const rows = await logsFor('u-wish-love')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.dedupe_key).toBe('summary:2026-02-14')
    expect(JSON.parse(rows[0]?.items ?? '{}').keys).toEqual([
      'summary:2026-02-14',
      'wish:2026-02-14',
    ])
  })
})

describe('一天几个节日只发一句', () => {
  it('2033-06-01 端午撞儿童节只发端午；保护计划去掉情人节后发元宵', async () => {
    const fake = new FakePush()
    await seedUser(fake, 'u-collide', makeNotify())
    await runAt('2033-05-31T23:30:00Z', fake) // 2033-06-01
    expect(fake.textsFor('u-collide')).toEqual([
      '【小日子】今天没有安排\n端午安康！甜粽子还是咸粽子，今天不吵架，都吃。',
    ])
    expect(fake.textsFor('u-collide').join('\n')).not.toContain('儿童节')
    const collideRows = await logsFor('u-collide')
    expect(collideRows).toHaveLength(1)
    expect(JSON.parse(collideRows[0]?.items ?? '{}').keys).toEqual([
      'summary:2033-06-01',
      'wish:2033-06-01',
    ])
    await seedUser(fake, 'u-solo-collide', makeNotify(), {
      festivalSolo: true,
    })
    await runAt('2033-02-13T23:30:00Z', fake) // 2033-02-14 元宵+情人节
    expect(fake.textsFor('u-solo-collide')).toEqual([
      '【小日子】今天没有安排\n今晚月亮很圆，出门的话抬头看一眼。',
    ])
    const soloRows = await logsFor('u-solo-collide')
    expect(soloRows).toHaveLength(1)
    expect(JSON.parse(soloRows[0]?.items ?? '{}').keys).toEqual([
      'summary:2033-02-14',
      'wish:2033-02-14',
    ])
  })
})

describe('时区、改时间、并发都不能多发', () => {
  it('同一时刻上海在过端午，洛杉矶还没到那天', async () => {
    const fake = new FakePush()
    await seedUser(
      fake,
      'u-tz-shanghai',
      makeNotify({ tz: 'Asia/Shanghai' }),
    )
    await seedUser(fake, 'u-tz-la', makeNotify({ tz: 'America/Los_Angeles' }))
    // 北京 2026-06-19 07:30 = 洛杉矶 2026-06-18 16:30（不是节日）。
    await runAt('2026-06-18T23:30:00Z', fake)
    expect(fake.textsFor('u-tz-shanghai')).toEqual([
      '【小日子】今天没有安排\n吃粽子别贪多，糯米不好消化，留一个明天早上吃。',
    ])
    expect(fake.textsFor('u-tz-la')).toEqual([])
    // 洛杉矶到 2026-06-19 07:30 才发。
    await runAt('2026-06-19T14:30:00Z', fake)
    expect(fake.textsFor('u-tz-la')).toEqual([
      '【小日子】今天没有安排\n端午到了，天要热起来了，出门带水。',
    ])
    expect(fake.textsFor('u-tz-shanghai')).toHaveLength(1)
  })

  it('换时区不重发：同一天已经发过 wish:2026-12-25，换到洛杉矶 07:30 也不再发', async () => {
    const fake = new FakePush()
    await seedUser(fake, 'u-tz-change', makeNotify())
    await runAt('2026-12-24T23:30:00Z', fake) // 上海 2026-12-25 07:30
    expect(fake.textsFor('u-tz-change')).toEqual([
      '【小日子】今天没有安排\n祝你今天收到礼物，没收到就自己拆一个。',
    ])
    await setNotify(
      'u-tz-change',
      makeNotify({ tz: 'America/Los_Angeles' }),
    )
    await runAt('2026-12-25T15:30:00Z', fake) // 洛杉矶 2026-12-25 07:30
    expect(fake.textsFor('u-tz-change')).toHaveLength(1)
    expect(await keysOf('u-tz-change')).toEqual(['summary:2026-12-25'])
  })

  it('改了每日汇总时间不重发：把 07:30 改成 20:00，当天 20:00 不再发', async () => {
    const fake = new FakePush()
    await seedUser(fake, 'u-wish-time', makeNotify())
    await runAt('2026-12-24T23:30:00Z', fake)
    expect(fake.textsFor('u-wish-time')).toEqual([
      '【小日子】今天没有安排\n今晚的灯很好看，路过记得看两眼。',
    ])
    await setNotify(
      'u-wish-time',
      makeNotify({ summary: { time: '20:00' } }),
    )
    await runAt('2026-12-25T12:00:00Z', fake) // 上海 2026-12-25 20:00
    expect(fake.textsFor('u-wish-time')).toHaveLength(1)
  })

  it('同一分钟并发跑两次：只发一条、只留一行记录', async () => {
    const fake = new FakePush()
    await seedUser(fake, 'u-wish-conc', makeNotify())
    const iso = '2026-12-24T23:30:00Z'
    await Promise.all([runAt(iso, fake), runAt(iso, fake)])
    expect(fake.textsFor('u-wish-conc')).toEqual([
      '【小日子】今天没有安排\n祝你今天收到礼物，没收到就自己拆一个。',
    ])
    expect(await logsFor('u-wish-conc')).toHaveLength(1)
  })
})

describe('母亲节、父亲节发新句子；清明、冬至不发', () => {
  it('母亲节父亲节照发，句子是新写的六句之一', async () => {
    const fake = new FakePush()
    await seedUser(fake, 'u-parents', makeNotify())
    await runAt('2026-05-09T23:30:00Z', fake) // 2026-05-10 母亲节
    await runAt('2026-06-20T23:30:00Z', fake) // 2026-06-21 父亲节
    expect(fake.textsFor('u-parents')).toEqual([
      '【小日子】今天没有安排\n她记得你爱吃什么。她爱吃什么，你记得吗？',
      '【小日子】今天没有安排\n他说家里都好，你忙你的。其实他在等你的电话。',
    ])
  })

  it('清明、冬至不发祝福，每日汇总照常', async () => {
    const fake = new FakePush()
    await seedUser(fake, 'u-terms', makeNotify())
    await runAt('2026-04-04T23:30:00Z', fake) // 2026-04-05 清明
    await runAt('2026-12-21T23:30:00Z', fake) // 2026-12-22 冬至
    expect(fake.textsFor('u-terms')).toEqual([
      '【小日子】今天没有安排',
      '【小日子】今天没有安排',
    ])
    expect(await keysOf('u-terms')).toEqual([
      'summary:2026-04-05',
      'summary:2026-12-22',
    ])
  })
})
