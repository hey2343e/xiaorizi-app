import { describe, expect, it, vi } from 'vitest'
import type { FetchLike } from './http.ts'
import {
  SENDKEY_ERRORS,
  checkSendKey,
  maskSendKey,
  sendServerchan,
  type SendServerchanResult,
  type ServerchanDeps,
} from './serverchan.ts'

// 假 SendKey：字面上就是测试用的，不是任何真实密钥。
const FAKE_SENDKEY = 'SCTFAKEKEYFORTEST0000'
const FAKE_SENDKEY_LAST4 = '0000'
const NOW = 1_767_225_600_000

function makeDeps(fetchImpl: FetchLike): ServerchanDeps {
  return { fetch: fetchImpl, now: () => NOW }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function mockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): {
  fetch: FetchLike
  calls: Array<{ url: string; init?: RequestInit }>
} {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    return handler(url, init)
  })
  return { fetch: fetchFn as unknown as FetchLike, calls }
}

function hangingFetch(): FetchLike {
  return (_url, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new Error('aborted'))
      })
    })
}

async function timeoutResult<T>(
  start: () => Promise<T>,
  advanceMs: number,
): Promise<T> {
  vi.useFakeTimers()
  try {
    const promise = start()
    await vi.advanceTimersByTimeAsync(advanceMs)
    return await promise
  } finally {
    vi.useRealTimers()
  }
}

function send(
  deps: ServerchanDeps,
  overrides: Record<string, unknown> = {},
): Promise<SendServerchanResult> {
  return sendServerchan(
    {
      sendKey: FAKE_SENDKEY,
      title: '【小日子】测试标题',
      desp: '第一行\n第二行',
      ...overrides,
    } as { sendKey: string; title: string; desp: string },
    deps,
  )
}

describe('checkSendKey 格式检查', () => {
  it('先去掉前后空白和换行，合格返回 null', () => {
    expect(checkSendKey(FAKE_SENDKEY)).toBeNull()
    expect(checkSendKey(`  \n\t${FAKE_SENDKEY}\r\n  `)).toBeNull()
    expect(checkSendKey(`SCT${'A'.repeat(17)}`)).toBeNull() // 长度 20
    expect(checkSendKey(`SCT${'A'.repeat(125)}`)).toBeNull() // 长度 128
    expect(checkSendKey(`S4TfakeKeyForTest${'9'.repeat(10)}`)).not.toBeNull()
    expect(checkSendKey(`SCTfakeKeyForTest12345`)).toBeNull()
  })

  it('没填、空串、只有空白都报还没填', () => {
    for (const value of ['', '   ', '\n\t\r']) {
      expect(checkSendKey(value), JSON.stringify(value)).toBe(
        SENDKEY_ERRORS.empty,
      )
      expect(checkSendKey(value)).toBe('还没填 SendKey')
    }
  })

  it('sctp、scx- 开头报 Server酱 Max（不分大小写）', () => {
    for (const value of [
      `sctp${'A'.repeat(20)}`,
      `SCTP${'A'.repeat(20)}`,
      `scx-${'A'.repeat(20)}`,
      `SCX-${'A'.repeat(20)}`,
    ]) {
      expect(checkSendKey(value), value).toBe(SENDKEY_ERRORS.max)
      expect(checkSendKey(value)).toBe(
        '这是 Server酱 Max 的，发不到微信，要 SCT 开头的那种',
      )
    }
  })

  it('不是 SCT 开头、长度不在 20 到 128、含非字母数字都报不太像', () => {
    const bad = [
      'SCT1234567890123456', // 19 位
      `SCT${'A'.repeat(126)}`, // 129 位
      'sctFAKEKEYFORTEST0000', // 小写 sct
      'FAKEKEYFORTEST00000000',
      'SCT_FAKEKEYFORTEST0000',
      'SCT-FAKEKEYFORTEST0000',
      'SCTFAKEKEYFORTEST0000中文',
      'SCT FAKEKEYFORTEST000',
      `SCT${'A'.repeat(5)}`,
    ]
    for (const value of bad) {
      expect(checkSendKey(value), value).toBe(SENDKEY_ERRORS.shape)
      expect(checkSendKey(value)).toBe(
        '不太像，SendKey 是 SCT 开头的一长串，重新复制一遍',
      )
    }
  })
})

describe('maskSendKey 打码', () => {
  it('只露最后 4 位，前面不出现', () => {
    const masked = maskSendKey(FAKE_SENDKEY)
    expect(masked).toBe(`****${FAKE_SENDKEY_LAST4}`)
    expect(masked).not.toContain('SCT')
    expect(masked).not.toContain(FAKE_SENDKEY.slice(0, 10))
    expect(masked.endsWith(FAKE_SENDKEY_LAST4)).toBe(true)
  })

  it('带前后空白先去掉；太短的只给星号', () => {
    expect(maskSendKey(` ${FAKE_SENDKEY}\n`)).toBe('****0000')
    expect(maskSendKey('')).toBe('****')
    expect(maskSendKey('abcd')).toBe('****')
    expect(maskSendKey('abcde')).toBe('****bcde')
  })
})

describe('sendServerchan 发消息', () => {
  it('POST 地址、表单格式、不跟随跳转、只发一个请求', async () => {
    const mock = mockFetch(() => jsonResponse({ code: 0, message: '' }))
    const result = await send(makeDeps(mock.fetch), {
      title: '【小日子】标题 & 符号',
      desp: '第一行\n第二行 [点我](https://example.test)',
    })
    expect(result).toEqual({ status: 'sent' })
    expect(mock.calls).toHaveLength(1)
    const call = mock.calls[0]
    expect(call.url).toBe(
      `https://sctapi.ftqq.com/${FAKE_SENDKEY}.send`,
    )
    expect(call.init?.method).toBe('POST')
    expect(call.init?.redirect).toBe('manual')
    expect(call.init?.signal).toBeInstanceOf(AbortSignal)
    expect(call.init?.headers).toEqual({
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
    })
    const form = new URLSearchParams(String(call.init?.body))
    expect(form.get('title')).toBe('【小日子】标题 & 符号')
    expect(form.get('desp')).toBe('第一行\n第二行 [点我](https://example.test)')
  })

  it('title 和 desp 原样放进表单，不被截断改字', async () => {
    const mock = mockFetch(() => jsonResponse({ code: 0 }))
    const title = '标题'.repeat(20)
    const desp = '正文'.repeat(1000)
    await send(makeDeps(mock.fetch), { title, desp })
    const form = new URLSearchParams(String(mock.calls[0].init?.body))
    expect(form.get('title')).toBe(title)
    expect(form.get('desp')).toBe(desp)
  })

  it('code 0 是 sent；40001 且没有额度字样是 badKey', async () => {
    const sent = mockFetch(() => jsonResponse({ code: 0, message: 'ok' }))
    expect(await send(makeDeps(sent.fetch))).toEqual({ status: 'sent' })
    const missingMessage = mockFetch(() => jsonResponse({ code: 0 }))
    expect(await send(makeDeps(missingMessage.fetch))).toEqual({ status: 'sent' })

    const badKey = mockFetch(() =>
      jsonResponse({ code: 40001, message: '[AUTH]错误的Key' }),
    )
    expect(await send(makeDeps(badKey.fetch))).toEqual({ status: 'badKey' })
    const badKeyNoMessage = mockFetch(() => jsonResponse({ code: 40001 }))
    expect(await send(makeDeps(badKeyNoMessage.fetch))).toEqual({
      status: 'badKey',
    })
  })

  it('文字里有次数/超过/上限就是 quota，不管 code 是几', async () => {
    const cases: Array<[number, string]> = [
      [0, '今天次数已用完'],
      [40001, '发送次数超过限制'],
      [40002, '超过上限'],
      [500, '上限'],
      [40001, '次数'],
    ]
    for (const [code, message] of cases) {
      const mock = mockFetch(() => jsonResponse({ code, message }))
      expect(
        await send(makeDeps(mock.fetch)),
        `${code} ${message}`,
      ).toEqual({ status: 'quota' })
    }
  })


  it('错误说明在 info 里也看：code 40001 但说次数/上限是 quota，不是 badKey', async () => {
    const cases: Array<[Record<string, unknown>, unknown]> = [
      [{ code: 40001, message: '', info: '今天次数已用完' }, { status: 'quota' }],
      [{ code: 40001, info: '超过上限' }, { status: 'quota' }],
      [
        { code: 40001, message: '[AUTH]错误的Key', info: '发送次数超过限制' },
        { status: 'quota' },
      ],
      [
        { code: 40001, message: '', info: '[AUTH]错误的Key' },
        { status: 'badKey' },
      ],
      [
        { code: 40001, message: '[AUTH]错误的Key', info: '错误的Key' },
        { status: 'badKey' },
      ],
    ]
    for (const [body, expected] of cases) {
      const mock = mockFetch(() => jsonResponse(body))
      expect(
        await send(makeDeps(mock.fetch)),
        JSON.stringify(body),
      ).toEqual(expected)
    }
    const badInfo = mockFetch(() =>
      jsonResponse({ code: 0, info: 123 }),
    )
    expect(await send(makeDeps(badInfo.fetch))).toEqual({
      status: 'failed',
      reason: 'invalidResponse',
      code: null,
    })
  })

  it('HTTP 400 的 info 里说次数也是 quota', async () => {
    const mock = mockFetch(() =>
      jsonResponse(
        { code: 40001, message: '', info: '今日次数已用完' },
        400,
      ),
    )
    expect(await send(makeDeps(mock.fetch))).toEqual({ status: 'quota' })
  })

  it('HTTP 429 是 limited，不读正文', async () => {
    const mock = mockFetch(
      () => jsonResponse({ code: 0, message: 'ok' }, 429),
    )
    expect(await send(makeDeps(mock.fetch))).toEqual({ status: 'limited' })
  })

  it('HTTP 400 带真实错误正文：认出 code 40001 是 badKey', async () => {
    const body =
      '{"message":"[AUTH]错误的Key","code":40001,"info":"错误的Key","args":[null],"scode":461}'
    const mock = mockFetch(
      () =>
        new Response(body, {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }),
    )
    expect(await send(makeDeps(mock.fetch))).toEqual({ status: 'badKey' })
    expect(mock.calls).toHaveLength(1)
  })

  it('HTTP 4xx 正文有次数/超过/上限也是 quota（429 除外）', async () => {
    const cases: Array<[number, number, string]> = [
      [400, 0, '今天次数已用完'],
      [403, 40001, '发送次数超过限制'],
      [404, 40002, '超过上限'],
    ]
    for (const [status, code, message] of cases) {
      const mock = mockFetch(() => jsonResponse({ code, message }, status))
      expect(
        await send(makeDeps(mock.fetch)),
        `${status} ${code} ${message}`,
      ).toEqual({ status: 'quota' })
    }
    const limited = mockFetch(
      () => jsonResponse({ code: 0, message: '次数超过' }, 429),
    )
    expect(await send(makeDeps(limited.fetch))).toEqual({ status: 'limited' })
  })

  it('HTTP 4xx 认不出的都是 failed http，code 是 0 也不能算 sent', async () => {
    const cases: Array<[number, unknown]> = [
      [400, { code: 0, message: 'ok' }],
      [400, { code: 0 }],
      [400, { code: 40002, message: 'other' }],
      [400, { code: '40001', message: '[AUTH]错误的Key' }],
      [400, { code: 40001, message: 123 }],
      [401, { code: 40002, message: 'other' }],
    ]
    for (const [status, body] of cases) {
      const mock = mockFetch(() => jsonResponse(body, status))
      expect(
        await send(makeDeps(mock.fetch)),
        `${status} ${JSON.stringify(body)}`,
      ).toEqual({ status: 'failed', reason: 'http', code: status })
    }
    for (const status of [400, 404, 499]) {
      const notJson = mockFetch(
        () => new Response('not json', { status }),
      )
      expect(await send(makeDeps(notJson.fetch)), String(status)).toEqual({
        status: 'failed',
        reason: 'http',
        code: status,
      })
    }
    const tooLarge = mockFetch(
      () =>
        new Response(
          `{"code":40001,"pad":"${'a'.repeat(256 * 1024)}"}`,
          { status: 400 },
        ),
    )
    expect(await send(makeDeps(tooLarge.fetch))).toEqual({
      status: 'failed',
      reason: 'http',
      code: 400,
    })
  })

  it('HTTP 5xx 和 3xx 照旧不读正文：5xx 带 40001 也算 failed http', async () => {
    const serverError = mockFetch(() =>
      jsonResponse({ code: 40001, message: '[AUTH]错误的Key' }, 500),
    )
    expect(await send(makeDeps(serverError.fetch))).toEqual({
      status: 'failed',
      reason: 'http',
      code: 500,
    })
    const redirect = mockFetch(
      () =>
        new Response(
          JSON.stringify({ code: 40001, message: '[AUTH]错误的Key' }),
          {
            status: 302,
            headers: { location: 'https://example.test' },
          },
        ),
    )
    expect(await send(makeDeps(redirect.fetch))).toEqual({
      status: 'failed',
      reason: 'redirectStatus',
      code: 302,
    })
  })

  it('超时、断线是 unconfirmed，不自动重发', async () => {
    expect(
      await timeoutResult(
        () => send(makeDeps(hangingFetch())),
        15_000,
      ),
    ).toEqual({ status: 'unconfirmed', reason: 'timeout' })
    const network = makeDeps(async () => {
      throw new Error('network failure')
    })
    expect(await send(network)).toEqual({
      status: 'unconfirmed',
      reason: 'network',
    })
  })

  it('3xx、4xx、5xx、其他 code、坏 JSON、字段类型不对、过大都 failed', async () => {
    const redirect = mockFetch(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://example.test' },
        }),
    )
    expect(await send(makeDeps(redirect.fetch))).toEqual({
      status: 'failed',
      reason: 'redirectStatus',
      code: 302,
    })
    for (const status of [400, 500]) {
      const mock = mockFetch(() => new Response('oops', { status }))
      expect(await send(makeDeps(mock.fetch)), String(status)).toEqual({
        status: 'failed',
        reason: 'http',
        code: status,
      })
    }
    for (const body of [
      { code: 40002, message: 'other' },
      { code: 40001, message: 'bad' },
      { code: 500, message: 'boom' },
    ]) {
      const mock = mockFetch(() => jsonResponse(body))
      const expected =
        body.code === 40001
          ? { status: 'badKey' }
          : { status: 'failed', reason: 'api', code: body.code }
      expect(await send(makeDeps(mock.fetch)), JSON.stringify(body)).toEqual(
        expected,
      )
    }
    const notJson = mockFetch(() => new Response('not json'))
    expect(await send(makeDeps(notJson.fetch))).toEqual({
      status: 'failed',
      reason: 'invalidJson',
      code: null,
    })
    const tooLarge = mockFetch(
      () => new Response(`{"code":0,"pad":"${'a'.repeat(256 * 1024)}"}`),
    )
    expect(await send(makeDeps(tooLarge.fetch))).toEqual({
      status: 'failed',
      reason: 'tooLarge',
      code: null,
    })
    const badShapes: unknown[] = [
      [],
      { message: 'no code' },
      { code: '0' },
      { code: 0, message: 123 },
      { code: null },
    ]
    for (const body of badShapes) {
      const mock = mockFetch(() => jsonResponse(body))
      expect(
        await send(makeDeps(mock.fetch)),
        JSON.stringify(body),
      ).toEqual({ status: 'failed', reason: 'invalidResponse', code: null })
    }
  })

  it('SendKey 不合格、标题正文类型不对不发请求，失败结果不含完整 SendKey', async () => {
    const mock = mockFetch(() => jsonResponse({ code: 0 }))
    const deps = makeDeps(mock.fetch)
    for (const badKey of ['', 'sctpFAKEKEYFORTEST0000', 'NOTSCT0000000000000000']) {
      const result = await send(deps, { sendKey: badKey })
      expect(result).toEqual({ status: 'badKey' })
      expect(JSON.stringify(result)).not.toContain(badKey || '><')
    }
    expect(await send(deps, { sendKey: FAKE_SENDKEY, title: 123 })).toEqual({
      status: 'failed',
      reason: 'invalidInput',
      code: null,
    })
    expect(await send(deps, { sendKey: FAKE_SENDKEY, desp: null })).toEqual({
      status: 'failed',
      reason: 'invalidInput',
      code: null,
    })
    expect(mock.calls).toHaveLength(0)
  })
})
