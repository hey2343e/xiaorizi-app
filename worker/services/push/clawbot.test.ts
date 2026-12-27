import { describe, expect, it, vi } from 'vitest'
import type { FetchLike } from './http.ts'
import {
  CLAWBOT_PROTOCOL,
  checkQr,
  getUpdates,
  normalizeWeixinBaseUrl,
  normalizeWeixinRedirectHost,
  parseClawbotJson,
  preprocessLargeIds,
  requestQr,
  sendText,
  type ClawbotDeps,
} from './clawbot.ts'

const FAKE_TOKEN = 'FAKECLAWBOTTOKENFORTEST0000'
const FAKE_USER = 'fake-user-id-for-test'
const FAKE_CONTEXT = 'FAKECONTEXTTOKENFORTEST0000'
const FAKE_CLIENT = 'fake-client-id-for-test'
const FRIEND_SECRET = 'FAKEFRIENDMESSAGEONLYFORTEST'
const RAW_SECRET = 'FAKERAWWEIXINRESPONSEONLYFORTEST'
const BASE = 'https://ilinkai.weixin.qq.com'
const NOW = 1_767_225_600_000

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeDeps(
  fetchImpl: FetchLike,
  randomValue = 305_419_896,
): ClawbotDeps {
  return {
    fetch: fetchImpl,
    now: () => NOW,
    random: () => randomValue,
  }
}

function mockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): {
  fetch: FetchLike
  calls: Array<{ url: string; init?: RequestInit }>
  spy: ReturnType<typeof vi.fn>
} {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const spy = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    return handler(url, init)
  })
  return { fetch: spy as unknown as FetchLike, calls, spy }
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

function headersOf(init?: RequestInit): Record<string, string> {
  return (init?.headers ?? {}) as Record<string, string>
}

function bodyOf(init?: RequestInit): unknown {
  return JSON.parse(String(init?.body))
}

const BASE_INFO = {
  channel_version: '2.4.10',
  bot_agent: 'XiaoRiZi/1.0',
}

describe('微信新地址校验', () => {
  const good: Array<[string, string]> = [
    ['https://ilinkai.weixin.qq.com', 'https://ilinkai.weixin.qq.com'],
    ['https://ilinkai.weixin.qq.com/', 'https://ilinkai.weixin.qq.com'],
    [
      'https://ilinkai.weixin.qq.com/a/b?x=1#hash',
      'https://ilinkai.weixin.qq.com',
    ],
    ['https://redirect.weixin.qq.com', 'https://redirect.weixin.qq.com'],
    ['https://a.b.weixin.qq.com/path', 'https://a.b.weixin.qq.com'],
    ['https://ILINKAI.WEIXIN.QQ.COM/path', 'https://ilinkai.weixin.qq.com'],
  ]
  const bad = [
    'http://ilinkai.weixin.qq.com',
    'https://evil-weixin.qq.com.example',
    'https://xweixin.qq.com',
    'https://weixin.qq.com',
    'https://evil.weixin.qq.com.evil.example',
    'https://ilinkai.weixin.qq.com:8443',
    'https://ilinkai.weixin.qq.com:443',
    'https://user:pass@ilinkai.weixin.qq.com',
    'https://ilinkai.weixin.qq.com@evil.example',
    'https://ilinkai.weixin.qq.com.',
    'https://evil.example',
    'ftp://ilinkai.weixin.qq.com',
    'ilinkai.weixin.qq.com',
    '//ilinkai.weixin.qq.com',
    'javascript:alert(1)',
    'not a url',
    '',
    123,
    null,
    undefined,
  ]

  it('合格地址返回 origin，共 6 个', () => {
    for (const [input, expected] of good) {
      expect(normalizeWeixinBaseUrl(input), input).toBe(expected)
    }
  })

  it('不合格地址都拒绝，共 20 个', () => {
    for (const input of bad) {
      expect(normalizeWeixinBaseUrl(input), String(input)).toBeNull()
    }
  })
})

describe('微信换地址 redirect_host 校验', () => {
  const good: Array<[string, string]> = [
    ['abc.weixin.qq.com', 'https://abc.weixin.qq.com'],
    ['ABC.WEIXIN.QQ.COM', 'https://abc.weixin.qq.com'],
    ['a.b.weixin.qq.com', 'https://a.b.weixin.qq.com'],
    ['https://abc.weixin.qq.com', 'https://abc.weixin.qq.com'],
    ['https://new.weixin.qq.com/path', 'https://new.weixin.qq.com'],
  ]
  const bad = [
    'abc.weixin.qq.com/path',
    'abc.weixin.qq.com:8443',
    'abc.weixin.qq.com:443',
    'user@abc.weixin.qq.com',
    'abc.weixin.qq.com ',
    ' abc.weixin.qq.com',
    'abc.weixin.qq.com\n',
    'abc.weixin.qq.com\r\n',
    'abc.weixin.qq.com#hash',
    'abc.weixin.qq.com?x=1',
    'http://abc.weixin.qq.com',
    '//abc.weixin.qq.com',
    'evil.example',
    'weixin.qq.com',
    'evil-weixin.qq.com.example',
    '',
    123,
    null,
    undefined,
  ]

  it('光秃秃的主机名补上 https://，已经带 https:// 的也收', () => {
    for (const [input, expected] of good) {
      expect(normalizeWeixinRedirectHost(input), input).toBe(expected)
    }
  })

  it('带路径、端口、@、空格、换行、#、? 的主机名都拒绝', () => {
    for (const input of bad) {
      expect(normalizeWeixinRedirectHost(input), String(input)).toBeNull()
    }
  })
})

describe('大整数编号解析', () => {
  it('message_id、msg_id、svr_id 超出安全范围时先变成文字，普通文字不改', () => {
    const raw =
      '{"message_id":9223372036854775807,"msg_id":-9223372036854775808,' +
      '"svr_id":123,"text":"message_id: 9223372036854775807"}'
    const parsed = parseClawbotJson(raw)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value).toMatchObject({
      message_id: '9223372036854775807',
      msg_id: '-9223372036854775808',
      svr_id: 123,
      text: 'message_id: 9223372036854775807',
    })
  })

  it('安全范围内的编号保持数字，不误伤别的字段', () => {
    const raw =
      '{"message_id":123,"msg_id":9007199254740991,"svr_id":-9007199254740991,' +
      '"id":9223372036854775807,"nested":{"svr_id":9223372036854775807}}'
    const parsed = parseClawbotJson(raw)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value).toMatchObject({
      message_id: 123,
      msg_id: 9007199254740991,
      svr_id: -9007199254740991,
      nested: { svr_id: '9223372036854775807' },
    })
    expect(typeof (parsed.value as Record<string, unknown>).id).toBe('number')
  })

  it('不是 JSON 返回失败，不带原文', () => {
    expect(parseClawbotJson(`not json ${RAW_SECRET}`)).toEqual({ ok: false })
    expect(preprocessLargeIds('{}')).toBe('{}')
  })
})

describe('requestQr 取二维码', () => {
  it('POST 地址、请求头、请求体都对，且只发一个请求', async () => {
    const mock = mockFetch(() =>
      jsonResponse({
        qrcode: 'fake-qrcode-token',
        url: 'https://weixin.qq.com/qr/fake',
      }),
    )
    const result = await requestQr(makeDeps(mock.fetch))
    expect(result).toEqual({
      status: 'ok',
      qrcode: 'fake-qrcode-token',
      url: 'https://weixin.qq.com/qr/fake',
    })
    expect(mock.calls).toHaveLength(1)
    const call = mock.calls[0]
    expect(call.url).toBe(`${BASE}/ilink/bot/get_bot_qrcode?bot_type=3`)
    expect(call.init?.method).toBe('POST')
    expect(call.init?.redirect).toBe('manual')
    expect(call.init?.signal).toBeInstanceOf(AbortSignal)
    expect(headersOf(call.init)).toEqual({
      'Content-Type': 'application/json',
      AuthorizationType: 'ilink_bot_token',
      'X-WECHAT-UIN': 'MzA1NDE5ODk2',
      'iLink-App-Id': 'bot',
      'iLink-App-ClientVersion': '132106',
    })
    expect(bodyOf(call.init)).toEqual({
      local_token_list: [],
      base_info: BASE_INFO,
    })
    expect(CLAWBOT_PROTOCOL.baseUrl).toBe(BASE)
  })

  it('兼容 qrcode_img_content 字段', async () => {
    const mock = mockFetch(() =>
      jsonResponse({
        qrcode: 'fake-qrcode-token',
        qrcode_img_content: 'https://weixin.qq.com/qr/fake2',
      }),
    )
    expect(await requestQr(makeDeps(mock.fetch))).toEqual({
      status: 'ok',
      qrcode: 'fake-qrcode-token',
      url: 'https://weixin.qq.com/qr/fake2',
    })
  })

  it('url 不是 https、字段类型不对、缺字段都失败', async () => {
    const cases: Array<[unknown, string]> = [
      [{ qrcode: 'q', url: 'http://weixin.qq.com/qr' }, 'invalidUrl'],
      [{ qrcode: 'q', url: 'not a url' }, 'invalidUrl'],
      [{ qrcode: 123, url: 'https://weixin.qq.com/qr' }, 'invalidResponse'],
      [{ qrcode: 'q', url: 123 }, 'invalidResponse'],
      [{ qrcode: 'q' }, 'invalidResponse'],
      [{ url: 'https://weixin.qq.com/qr' }, 'invalidResponse'],
      [{ qrcode: 'q', url: 'https://weixin.qq.com/qr', ret: '0' }, 'invalidResponse'],
      [{ qrcode: 'q', url: 'https://weixin.qq.com/qr', ret: -1 }, 'api'],
    ]
    for (const [body, reason] of cases) {
      const mock = mockFetch(() => jsonResponse(body))
      const result = await requestQr(makeDeps(mock.fetch))
      expect(result, JSON.stringify(body)).toMatchObject({
        status: 'failed',
        reason,
      })
    }
  })

  it('3xx、5xx、超时、断线、非 JSON、超过 256KB 都失败', async () => {
    const redirect = mockFetch(
      () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } }),
    )
    expect(await requestQr(makeDeps(redirect.fetch))).toEqual({
      status: 'failed',
      reason: 'redirectStatus',
    })
    const server = mockFetch(() => new Response('oops', { status: 500 }))
    expect(await requestQr(makeDeps(server.fetch))).toEqual({
      status: 'failed',
      reason: 'http',
    })
    const network = makeDeps(async () => {
      throw new Error(`network ${RAW_SECRET}`)
    })
    expect(await requestQr(network)).toEqual({
      status: 'failed',
      reason: 'network',
    })
    expect(
      await timeoutResult(
        () => requestQr(makeDeps(hangingFetch())),
        10_000,
      ),
    ).toEqual({ status: 'failed', reason: 'timeout' })
    const notJson = mockFetch(() => new Response(`not json ${RAW_SECRET}`))
    expect(await requestQr(makeDeps(notJson.fetch))).toEqual({
      status: 'failed',
      reason: 'invalidJson',
    })
    const tooLarge = mockFetch(
      () =>
        new Response(
          JSON.stringify({
            qrcode: 'q',
            url: 'https://weixin.qq.com/qr',
            pad: 'a'.repeat(256 * 1024),
          }),
        ),
    )
    expect(await requestQr(makeDeps(tooLarge.fetch))).toEqual({
      status: 'failed',
      reason: 'tooLarge',
    })
  })
})

describe('checkQr 查扫码状态', () => {
  it('GET 地址、不带令牌、有数字才加 verify_code，超时 12 秒且只发一个请求', async () => {
    const mock = mockFetch(() => jsonResponse({ status: 'wait' }))
    expect(
      await checkQr({ qrcode: 'fake-qr-token' }, makeDeps(mock.fetch)),
    ).toEqual({ status: 'waiting', reason: 'wait' })
    expect(mock.calls).toHaveLength(1)
    expect(mock.calls[0].url).toBe(
      `${BASE}/ilink/bot/get_qrcode_status?qrcode=fake-qr-token`,
    )
    expect(mock.calls[0].init?.method).toBe('GET')
    expect(mock.calls[0].init?.redirect).toBe('manual')
    const headers = headersOf(mock.calls[0].init)
    expect(headers.Authorization).toBeUndefined()
    expect(headers.AuthorizationType).toBe('ilink_bot_token')
    expect(headers['X-WECHAT-UIN']).toBe('MzA1NDE5ODk2')
    expect(mock.calls[0].init?.body).toBeUndefined()

    const withCode = mockFetch(() => jsonResponse({ status: 'wait' }))
    await checkQr(
      { qrcode: 'q/1', base: 'https://sub.weixin.qq.com/path', verifyCode: '01234567' },
      makeDeps(withCode.fetch),
    )
    expect(withCode.calls[0].url).toBe(
      'https://sub.weixin.qq.com/ilink/bot/get_qrcode_status?qrcode=q%2F1&verify_code=01234567',
    )
  })

  it('数字只收 1 到 8 位，不合格不发请求', async () => {
    for (const verifyCode of ['', undefined, '1', '12345678']) {
      const mock = mockFetch(() => jsonResponse({ status: 'wait' }))
      const result = await checkQr(
        { qrcode: 'q', verifyCode },
        makeDeps(mock.fetch),
      )
      expect(result).toEqual({ status: 'waiting', reason: 'wait' })
      if (verifyCode) {
        expect(mock.calls[0].url).toContain(`&verify_code=${verifyCode}`)
      } else {
        expect(mock.calls[0].url).not.toContain('verify_code')
      }
    }
    for (const verifyCode of ['123456789', '12a', ' 123', '12 3', '-1', '１２３']) {
      const mock = mockFetch(() => jsonResponse({ status: 'wait' }))
      expect(
        await checkQr({ qrcode: 'q', verifyCode }, makeDeps(mock.fetch)),
        verifyCode,
      ).toEqual({ status: 'failed', reason: 'invalidVerifyCode' })
      expect(mock.calls).toHaveLength(0)
    }
  })

  it('qrcode 为空或 base 不合格时不发请求', async () => {
    const mock = mockFetch(() => jsonResponse({ status: 'wait' }))
    expect(
      await checkQr({ qrcode: '' }, makeDeps(mock.fetch)),
    ).toEqual({ status: 'failed', reason: 'invalidInput' })
    expect(
      await checkQr(
        { qrcode: 'q', base: 'https://evil-weixin.qq.com.example' },
        makeDeps(mock.fetch),
      ),
    ).toEqual({ status: 'failed', reason: 'invalidBase' })
    expect(mock.calls).toHaveLength(0)
  })

  it('微信状态逐个翻译', async () => {
    const cases: Array<[unknown, unknown]> = [
      [{ status: 'wait' }, { status: 'waiting', reason: 'wait' }],
      [{ status: 'scaned' }, { status: 'scanned' }],
      [
        { status: 'need_verifycode' },
        { status: 'needCode', reason: 'needCode' },
      ],
      [
        { status: 'verify_code_blocked' },
        { status: 'expired', reason: 'verifyBlocked' },
      ],
      [{ status: 'expired' }, { status: 'expired', reason: 'expired' }],
      [
        {
          status: 'scaned_but_redirect',
          redirect_host: 'https://new.weixin.qq.com/path',
        },
        { status: 'redirect', base: 'https://new.weixin.qq.com' },
      ],
      [
        {
          status: 'scaned_but_redirect',
          redirect_host: 'new.weixin.qq.com',
        },
        { status: 'redirect', base: 'https://new.weixin.qq.com' },
      ],
      [
        {
          status: 'scaned_but_redirect',
          redirect_host: 'https://new.weixin.qq.com',
        },
        { status: 'redirect', base: 'https://new.weixin.qq.com' },
      ],
      [{ status: 'binded_redirect' }, { status: 'alreadyBound' }],
      [
        {
          status: 'confirmed',
          bot_token: FAKE_TOKEN,
          ilink_user_id: FAKE_USER,
          ilink_bot_id: 'fake-bot-id',
          baseurl: 'https://new.weixin.qq.com/path',
        },
        {
          status: 'confirmed',
          token: FAKE_TOKEN,
          userId: FAKE_USER,
          botId: 'fake-bot-id',
          base: 'https://new.weixin.qq.com',
        },
      ],
      [
        {
          status: 'confirmed',
          bot_token: FAKE_TOKEN,
          ilink_user_id: FAKE_USER,
        },
        {
          status: 'confirmed',
          token: FAKE_TOKEN,
          userId: FAKE_USER,
          botId: '',
          base: BASE,
        },
      ],
      [
        { status: 'some_new_state' },
        { status: 'waiting', reason: 'unknown' },
      ],
    ]
    for (const [body, expected] of cases) {
      const mock = mockFetch(() => jsonResponse(body))
      expect(
        await checkQr({ qrcode: 'q' }, makeDeps(mock.fetch)),
        JSON.stringify(body),
      ).toEqual(expected)
    }
  })

  it('带了数字再返回 need_verifycode 时写明数字不对', async () => {
    const mock = mockFetch(() => jsonResponse({ status: 'need_verifycode' }))
    expect(
      await checkQr(
        { qrcode: 'q', verifyCode: '123456' },
        makeDeps(mock.fetch),
      ),
    ).toEqual({
      status: 'needCode',
      reason: 'wrongCode',
      message: '数字不对',
    })
  })

  it('confirmed 缺令牌或用户、baseurl 不合格都失败', async () => {
    const cases: Array<[unknown, string]> = [
      [
        { status: 'confirmed', ilink_user_id: FAKE_USER },
        'missingCredentials',
      ],
      [{ status: 'confirmed', bot_token: FAKE_TOKEN }, 'missingCredentials'],
      [
        {
          status: 'confirmed',
          bot_token: FAKE_TOKEN,
          ilink_user_id: FAKE_USER,
          ilink_bot_id: 123,
        },
        'invalidResponse',
      ],
      [
        {
          status: 'confirmed',
          bot_token: FAKE_TOKEN,
          ilink_user_id: FAKE_USER,
          baseurl: 'http://new.weixin.qq.com',
        },
        'invalidBase',
      ],
      [
        {
          status: 'confirmed',
          bot_token: FAKE_TOKEN,
          ilink_user_id: FAKE_USER,
          baseurl: 'new.weixin.qq.com',
        },
        'invalidBase',
      ],
      [
        {
          status: 'scaned_but_redirect',
          redirect_host: 'https://evil-weixin.qq.com.example',
        },
        'invalidRedirect',
      ],
      [
        {
          status: 'scaned_but_redirect',
          redirect_host: 'new.weixin.qq.com/path',
        },
        'invalidRedirect',
      ],
      [
        {
          status: 'scaned_but_redirect',
          redirect_host: 'new.weixin.qq.com:8443',
        },
        'invalidRedirect',
      ],
      [
        {
          status: 'scaned_but_redirect',
          redirect_host: 'user@new.weixin.qq.com',
        },
        'invalidRedirect',
      ],
      [
        {
          status: 'scaned_but_redirect',
          redirect_host: 'new.weixin.qq.com ',
        },
        'invalidRedirect',
      ],
      [
        {
          status: 'scaned_but_redirect',
          redirect_host: 'new.weixin.qq.com\n',
        },
        'invalidRedirect',
      ],
      [
        {
          status: 'scaned_but_redirect',
          redirect_host: 'new.weixin.qq.com#x',
        },
        'invalidRedirect',
      ],
      [
        {
          status: 'scaned_but_redirect',
          redirect_host: 'new.weixin.qq.com?x=1',
        },
        'invalidRedirect',
      ],
      [
        {
          status: 'scaned_but_redirect',
          redirect_host: 'http://new.weixin.qq.com',
        },
        'invalidRedirect',
      ],
      [{ status: 'scaned_but_redirect' }, 'invalidRedirect'],
      [{ status: 123 }, 'invalidResponse'],
      [{}, 'invalidResponse'],
    ]
    for (const [body, reason] of cases) {
      const mock = mockFetch(() => jsonResponse(body))
      expect(
        await checkQr({ qrcode: 'q' }, makeDeps(mock.fetch)),
        JSON.stringify(body),
      ).toEqual({ status: 'failed', reason })
    }
  })

  it('等待、超时、断线、5xx 都算 waiting；3xx/4xx/坏 JSON/过大算失败', async () => {
    const network = makeDeps(async () => {
      throw new Error(`network ${RAW_SECRET}`)
    })
    expect(await checkQr({ qrcode: 'q' }, network)).toEqual({
      status: 'waiting',
      reason: 'network',
    })
    expect(
      await timeoutResult(
        () => checkQr({ qrcode: 'q' }, makeDeps(hangingFetch())),
        12_000,
      ),
    ).toEqual({ status: 'waiting', reason: 'timeout' })
    for (const status of [500, 502, 599]) {
      const mock = mockFetch(() => new Response('oops', { status }))
      expect(
        await checkQr({ qrcode: 'q' }, makeDeps(mock.fetch)),
        String(status),
      ).toEqual({ status: 'waiting', reason: 'server' })
    }
    const redirect = mockFetch(
      () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } }),
    )
    expect(await checkQr({ qrcode: 'q' }, makeDeps(redirect.fetch))).toEqual({
      status: 'failed',
      reason: 'redirectStatus',
    })
    const badRequest = mockFetch(() => new Response('bad', { status: 400 }))
    expect(await checkQr({ qrcode: 'q' }, makeDeps(badRequest.fetch))).toEqual({
      status: 'failed',
      reason: 'http',
    })
    const notJson = mockFetch(() => new Response(`not json ${RAW_SECRET}`))
    expect(await checkQr({ qrcode: 'q' }, makeDeps(notJson.fetch))).toEqual({
      status: 'failed',
      reason: 'invalidJson',
    })
    const tooLarge = mockFetch(
      () => new Response(`{"status":"wait","pad":"${'a'.repeat(256 * 1024)}"}`),
    )
    expect(await checkQr({ qrcode: 'q' }, makeDeps(tooLarge.fetch))).toEqual({
      status: 'failed',
      reason: 'tooLarge',
    })
  })
})

describe('getUpdates 拉消息', () => {
  function updatesFetch(body: unknown): ReturnType<typeof mockFetch> {
    return mockFetch(() => jsonResponse(body))
  }

  it('POST 地址、Authorization、请求体、只发一个请求', async () => {
    const mock = updatesFetch({ get_updates_buf: 'cursor-2' })
    const result = await getUpdates(
      {
        token: FAKE_TOKEN,
        base: 'https://sub.weixin.qq.com/path',
        cursor: 'cursor-1',
        timeoutMs: 500,
        userId: FAKE_USER,
      },
      makeDeps(mock.fetch),
    )
    expect(result).toEqual({
      status: 'ok',
      cursor: 'cursor-2',
      spoke: false,
      lastSpokeAt: null,
      contextToken: null,
      userId: null,
    })
    expect(mock.calls).toHaveLength(1)
    expect(mock.calls[0].url).toBe(
      'https://sub.weixin.qq.com/ilink/bot/getupdates',
    )
    expect(mock.calls[0].init?.method).toBe('POST')
    expect(mock.calls[0].init?.redirect).toBe('manual')
    expect(headersOf(mock.calls[0].init).Authorization).toBe(
      `Bearer ${FAKE_TOKEN}`,
    )
    expect(bodyOf(mock.calls[0].init)).toEqual({
      get_updates_buf: 'cursor-1',
      base_info: BASE_INFO,
    })
  })

  it('只留绑定用户说话的时间、最新 context_token、是谁说的；朋友说的话一个字不留', async () => {
    const raw = JSON.stringify({
      ret: 0,
      msgs: [
        {
          message_id: 100,
          from_user_id: 'other-fake-user',
          create_time_ms: 19_000,
          context_token: 'other-context',
          item_list: [{ type: 1, text_item: { text: FRIEND_SECRET } }],
        },
        {
          message_id: 101,
          from_user_id: FAKE_USER,
          create_time_ms: 10_000,
          context_token: 'old-context',
          item_list: [{ type: 1, text_item: { text: FRIEND_SECRET } }],
        },
        {
          message_id: 102,
          from_user_id: FAKE_USER,
          create_time_ms: 20_000,
          context_token: FAKE_CONTEXT,
          item_list: [{ type: 1, text_item: { text: FRIEND_SECRET } }],
        },
        {
          message_id: 103,
          from_user_id: FAKE_USER,
          create_time_ms: 15_000,
          context_token: 'middle-context',
          item_list: [],
        },
      ],
      get_updates_buf: 'next-cursor',
    }).replace('"message_id":102', '"message_id":9223372036854775807')
    const mock = mockFetch(() => new Response(raw))
    const result = await getUpdates(
      {
        token: FAKE_TOKEN,
        cursor: 'old-cursor',
        timeoutMs: 500,
        userId: FAKE_USER,
      },
      makeDeps(mock.fetch),
    )
    expect(result).toEqual({
      status: 'ok',
      cursor: 'next-cursor',
      spoke: true,
      lastSpokeAt: 20_000,
      contextToken: FAKE_CONTEXT,
      userId: FAKE_USER,
    })
    expect(JSON.stringify(result)).not.toContain(FRIEND_SECRET)
  })

  it('每一格都可能没有：缺进度保留旧进度，缺消息算没说话，消息缺字段也接受', async () => {
    const empty = updatesFetch({})
    expect(
      await getUpdates(
        { token: FAKE_TOKEN, cursor: 'keep-cursor', timeoutMs: 500, userId: FAKE_USER },
        makeDeps(empty.fetch),
      ),
    ).toEqual({
      status: 'ok',
      cursor: 'keep-cursor',
      spoke: false,
      lastSpokeAt: null,
      contextToken: null,
      userId: null,
    })
    const bareMessage = updatesFetch({
      msgs: [{ from_user_id: FAKE_USER }],
      get_updates_buf: '',
    })
    expect(
      await getUpdates(
        { token: FAKE_TOKEN, cursor: 'old', timeoutMs: 500, userId: FAKE_USER },
        makeDeps(bareMessage.fetch),
      ),
    ).toEqual({
      status: 'ok',
      cursor: '',
      spoke: true,
      lastSpokeAt: null,
      contextToken: null,
      userId: FAKE_USER,
    })
  })

  it('errcode 或 ret 是 -14 都要重新绑定', async () => {
    for (const body of [{ ret: -14 }, { errcode: -14 }, { ret: -14, errcode: 0 }]) {
      const mock = updatesFetch(body)
      expect(
        await getUpdates(
          { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
          makeDeps(mock.fetch),
        ),
        JSON.stringify(body),
      ).toEqual({ status: 'needRebind' })
    }
  })

  it('其他非零错误号带错误号失败，字段类型不对失败', async () => {
    const apiFail = updatesFetch({ ret: -1, errmsg: RAW_SECRET })
    expect(
      await getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        makeDeps(apiFail.fetch),
      ),
    ).toEqual({ status: 'failed', reason: 'api', code: -1 })
    const badShapes: unknown[] = [
      [],
      { ret: '0' },
      { errcode: '0' },
      { errmsg: 123 },
      { get_updates_buf: 123 },
      { msgs: 'not-array' },
    ]
    for (const body of badShapes) {
      const mock = updatesFetch(body)
      expect(
        await getUpdates(
          { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
          makeDeps(mock.fetch),
        ),
        JSON.stringify(body),
      ).toEqual({ status: 'failed', reason: 'invalidResponse' })
    }
  })

  it('坏消息和坏字段跳过：整条 null、内容列表不对、时间/会话标识不对都不拖垮整批，进度照常前进', async () => {
    const mock = updatesFetch({
      ret: 0,
      msgs: [
        null,
        123,
        'bad',
        { from_user_id: 'other-fake-user', create_time_ms: 'bad', context_token: 123, item_list: 'not-array' },
        { from_user_id: FAKE_USER, create_time_ms: '100', context_token: 123, item_list: 'text', message_id: { x: 1 } },
        {
          from_user_id: FAKE_USER,
          create_time_ms: 20_000,
          context_token: FAKE_CONTEXT,
          item_list: [{ type: 1, text_item: { text: FRIEND_SECRET } }],
        },
        null,
      ],
      get_updates_buf: 'next-cursor',
    })
    const result = await getUpdates(
      { token: FAKE_TOKEN, cursor: 'old-cursor', timeoutMs: 500, userId: FAKE_USER },
      makeDeps(mock.fetch),
    )
    expect(result).toEqual({
      status: 'ok',
      cursor: 'next-cursor',
      spoke: true,
      lastSpokeAt: 20_000,
      contextToken: FAKE_CONTEXT,
      userId: FAKE_USER,
    })
    expect(JSON.stringify(result)).not.toContain(FRIEND_SECRET)
  })

  it('同一批里没有时间的会话标识不能盖掉有时间的', async () => {
    const timedNew = updatesFetch({
      msgs: [
        {
          from_user_id: FAKE_USER,
          create_time_ms: 10_000,
          context_token: 'old-context',
        },
        {
          from_user_id: FAKE_USER,
          create_time_ms: 20_000,
          context_token: FAKE_CONTEXT,
        },
        {
          from_user_id: FAKE_USER,
          context_token: 'no-time-context',
        },
      ],
      get_updates_buf: 'next',
    })
    expect(
      await getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        makeDeps(timedNew.fetch),
      ),
    ).toEqual({
      status: 'ok',
      cursor: 'next',
      spoke: true,
      lastSpokeAt: 20_000,
      contextToken: FAKE_CONTEXT,
      userId: FAKE_USER,
    })

    const untimedOnly = updatesFetch({
      msgs: [
        { from_user_id: FAKE_USER, context_token: 'no-time-1' },
        { from_user_id: FAKE_USER, context_token: 'no-time-2' },
      ],
      get_updates_buf: 'next',
    })
    expect(
      await getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        makeDeps(untimedOnly.fetch),
      ),
    ).toMatchObject({ status: 'ok', spoke: true, contextToken: 'no-time-2' })
  })

  it('刷新用的话去重键：编号优先，没有编号用原样时间，都没有为 null，多句取最后一句', async () => {
    const withId = updatesFetch({
      msgs: [
        {
          message_id: 101,
          from_user_id: FAKE_USER,
          create_time_ms: 10_000,
          item_list: [{ type: 1, text_item: { text: '/' } }],
        },
        {
          from_user_id: FAKE_USER,
          create_time_ms: 20_000,
          item_list: [{ type: 1, text_item: { text: '/' } }],
        },
      ],
      get_updates_buf: 'next',
    })
    const idResult = await getUpdates(
      {
        token: FAKE_TOKEN,
        cursor: 'c',
        timeoutMs: 500,
        userId: FAKE_USER,
        refreshWord: '/',
      },
      makeDeps(withId.fetch),
    )
    expect(idResult).toMatchObject({
      status: 'ok',
      refreshMatched: true,
      // 最后一句是 20_000，没有编号用原样时间。
      refreshKey: new Date(20_000).toISOString(),
    })
    expect(JSON.stringify(idResult)).not.toContain('/')

    const idPriority = updatesFetch({
      msgs: [
        {
          message_id: 'm-1',
          from_user_id: FAKE_USER,
          create_time_ms: 20_000,
          item_list: [{ type: 1, text_item: { text: ' / ' } }],
        },
      ],
      get_updates_buf: 'next',
    })
    expect(
      await getUpdates(
        {
          token: FAKE_TOKEN,
          cursor: 'c',
          timeoutMs: 500,
          userId: FAKE_USER,
          refreshWord: '/',
        },
        makeDeps(idPriority.fetch),
      ),
    ).toMatchObject({ status: 'ok', refreshMatched: true, refreshKey: 'm-1' })

    const bare = updatesFetch({
      msgs: [
        {
          from_user_id: FAKE_USER,
          item_list: [{ type: 1, text_item: { text: '/' } }],
        },
      ],
      get_updates_buf: 'next',
    })
    expect(
      await getUpdates(
        {
          token: FAKE_TOKEN,
          cursor: 'c',
          timeoutMs: 500,
          userId: FAKE_USER,
          refreshWord: '/',
        },
        makeDeps(bare.fetch),
      ),
    ).toMatchObject({ status: 'ok', refreshMatched: true, refreshKey: null })
  })

  it('超时、断线、3xx、4xx、非 JSON、过大、参数不对都失败', async () => {
    expect(
      await timeoutResult(
        () =>
          getUpdates(
            { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
            makeDeps(hangingFetch()),
          ),
        500,
      ),
    ).toEqual({ status: 'failed', reason: 'timeout' })
    const network = makeDeps(async () => {
      throw new Error(`network ${RAW_SECRET}`)
    })
    expect(
      await getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        network,
      ),
    ).toEqual({ status: 'failed', reason: 'network' })
    const redirect = mockFetch(
      () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } }),
    )
    expect(
      await getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        makeDeps(redirect.fetch),
      ),
    ).toEqual({ status: 'failed', reason: 'redirectStatus' })
    const badRequest = mockFetch(() => new Response('bad', { status: 400 }))
    expect(
      await getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        makeDeps(badRequest.fetch),
      ),
    ).toEqual({ status: 'failed', reason: 'http' })
    const server = mockFetch(() => new Response('bad', { status: 500 }))
    expect(
      await getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        makeDeps(server.fetch),
      ),
    ).toEqual({ status: 'failed', reason: 'http' })
    const notJson = mockFetch(() => new Response(`not json ${RAW_SECRET}`))
    expect(
      await getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        makeDeps(notJson.fetch),
      ),
    ).toEqual({ status: 'failed', reason: 'invalidJson' })
    const tooLarge = mockFetch(
      () => new Response(`{"pad":"${'a'.repeat(256 * 1024)}"}`),
    )
    expect(
      await getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        makeDeps(tooLarge.fetch),
      ),
    ).toEqual({ status: 'failed', reason: 'tooLarge' })

    const noFetch = mockFetch(() => jsonResponse({}))
    expect(
      await getUpdates(
        { token: '', cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        makeDeps(noFetch.fetch),
      ),
    ).toEqual({ status: 'failed', reason: 'invalidInput' })
    expect(
      await getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: '' },
        makeDeps(noFetch.fetch),
      ),
    ).toEqual({ status: 'failed', reason: 'invalidInput' })
    expect(
      await getUpdates(
        {
          token: FAKE_TOKEN,
          base: 'http://ilinkai.weixin.qq.com',
          cursor: 'c',
          timeoutMs: 500,
          userId: FAKE_USER,
        },
        makeDeps(noFetch.fetch),
      ),
    ).toEqual({ status: 'failed', reason: 'invalidBase' })
    expect(noFetch.calls).toHaveLength(0)
  })
})

describe('sendText 发文字', () => {
  function sendFetch(body: unknown | string): ReturnType<typeof mockFetch> {
    return mockFetch(() =>
      typeof body === 'string' ? new Response(body) : jsonResponse(body),
    )
  }

  function sendArgs(overrides: Record<string, unknown> = {}) {
    return {
      token: FAKE_TOKEN,
      userId: FAKE_USER,
      contextToken: FAKE_CONTEXT,
      text: '【小日子】测试消息',
      clientId: FAKE_CLIENT,
      ...overrides,
    }
  }

  it('POST 地址、Authorization、请求体、只发一个请求', async () => {
    const mock = sendFetch({ ret: 0, message_id: 'fake-message-id-1' })
    const result = await sendText(sendArgs(), makeDeps(mock.fetch))
    expect(result).toEqual({ status: 'sent', messageId: 'fake-message-id-1' })
    expect(mock.calls).toHaveLength(1)
    expect(mock.calls[0].url).toBe(`${BASE}/ilink/bot/sendmessage`)
    expect(mock.calls[0].init?.method).toBe('POST')
    expect(mock.calls[0].init?.redirect).toBe('manual')
    expect(headersOf(mock.calls[0].init).Authorization).toBe(
      `Bearer ${FAKE_TOKEN}`,
    )
    expect(bodyOf(mock.calls[0].init)).toEqual({
      msg: {
        from_user_id: '',
        to_user_id: FAKE_USER,
        client_id: FAKE_CLIENT,
        message_type: 2,
        message_state: 2,
        item_list: [{ type: 1, text_item: { text: '【小日子】测试消息' } }],
        context_token: FAKE_CONTEXT,
      },
      base_info: BASE_INFO,
    })
  })

  it('ret 0 或没有且有 message_id 才算 sent；大整数编号不丢精度', async () => {
    expect(
      await sendText(
        sendArgs(),
        makeDeps(sendFetch({ message_id: 'fake-id' }).fetch),
      ),
    ).toEqual({ status: 'sent', messageId: 'fake-id' })
    expect(
      await sendText(
        sendArgs(),
        makeDeps(sendFetch({ ret: 0, message_id: 12345 }).fetch),
      ),
    ).toEqual({ status: 'sent', messageId: '12345' })
    expect(
      await sendText(
        sendArgs(),
        makeDeps(
          sendFetch('{"ret":0,"message_id":9223372036854775807}').fetch,
        ),
      ),
    ).toEqual({ status: 'sent', messageId: '9223372036854775807' })
  })

  it('ret 0 但没有 message_id、0、负数、只有空格都算 unconfirmed，不自动重发', async () => {
    for (const body of [
      { ret: 0 },
      {},
      { ret: 0, message_id: '' },
      { message_id: null },
      { ret: 0, message_id: 0 },
      { ret: 0, message_id: -1 },
      { ret: 0, message_id: '0' },
      { ret: 0, message_id: '-7' },
      { ret: 0, message_id: '   ' },
    ]) {
      const mock = sendFetch(body)
      const result = await sendText(sendArgs(), makeDeps(mock.fetch))
      expect(result, JSON.stringify(body)).toEqual({
        status: 'unconfirmed',
        reason: 'missingMessageId',
      })
      expect(mock.calls).toHaveLength(1)
    }
  })

  it('-2 算 paused，-14 算 needRebind，其他错误号带错误号失败', async () => {
    expect(
      await sendText(sendArgs(), makeDeps(sendFetch({ ret: -2 }).fetch)),
    ).toEqual({ status: 'paused' })
    expect(
      await sendText(sendArgs(), makeDeps(sendFetch({ ret: -14 }).fetch)),
    ).toEqual({ status: 'needRebind' })
    expect(
      await sendText(
        sendArgs(),
        makeDeps(sendFetch({ ret: -1, errmsg: RAW_SECRET }).fetch),
      ),
    ).toEqual({ status: 'failed', reason: 'api', code: -1 })
    expect(
      await sendText(sendArgs(), makeDeps(sendFetch({ ret: 4001 }).fetch)),
    ).toEqual({ status: 'failed', reason: 'api', code: 4001 })
    expect(
      await sendText(sendArgs(), makeDeps(sendFetch({ errcode: -14 }).fetch)),
    ).toEqual({ status: 'needRebind' })
  })

  it('超时、断线算 unconfirmed；3xx、4xx、5xx、坏 JSON、过大、字段类型不对算 failed', async () => {
    expect(
      await timeoutResult(
        () => sendText(sendArgs(), makeDeps(hangingFetch())),
        15_000,
      ),
    ).toEqual({ status: 'unconfirmed', reason: 'timeout' })
    const network = makeDeps(async () => {
      throw new Error(`network ${RAW_SECRET}`)
    })
    expect(await sendText(sendArgs(), network)).toEqual({
      status: 'unconfirmed',
      reason: 'network',
    })
    const redirect = mockFetch(
      () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } }),
    )
    expect(await sendText(sendArgs(), makeDeps(redirect.fetch))).toEqual({
      status: 'failed',
      reason: 'redirectStatus',
      code: 302,
    })
    for (const status of [400, 500]) {
      const mock = mockFetch(() => new Response('bad', { status }))
      expect(await sendText(sendArgs(), makeDeps(mock.fetch)), String(status)).toEqual({
        status: 'failed',
        reason: 'http',
        code: status,
      })
    }
    const notJson = sendFetch(`not json ${RAW_SECRET}`)
    expect(await sendText(sendArgs(), makeDeps(notJson.fetch))).toEqual({
      status: 'failed',
      reason: 'invalidJson',
      code: null,
    })
    const tooLarge = sendFetch(`{"ret":0,"pad":"${'a'.repeat(256 * 1024)}"}`)
    expect(await sendText(sendArgs(), makeDeps(tooLarge.fetch))).toEqual({
      status: 'failed',
      reason: 'tooLarge',
      code: null,
    })
    const wrongTypes: unknown[] = [
      [],
      { ret: '0' },
      { errcode: '0' },
      { errmsg: 123 },
      { ret: 0, message_id: { x: 1 } },
    ]
    for (const body of wrongTypes) {
      const mock = sendFetch(body)
      expect(
        await sendText(sendArgs(), makeDeps(mock.fetch)),
        JSON.stringify(body),
      ).toEqual({ status: 'failed', reason: 'invalidResponse', code: null })
    }
  })

  it('参数或 base 不合格时不发请求', async () => {
    const mock = sendFetch({ ret: 0, message_id: 'x' })
    const deps = makeDeps(mock.fetch)
    for (const overrides of [
      { token: '' },
      { userId: '' },
      { contextToken: '' },
      { text: '' },
      { clientId: '' },
    ]) {
      expect(await sendText(sendArgs(overrides), deps)).toEqual({
        status: 'failed',
        reason: 'invalidInput',
        code: null,
      })
    }
    expect(
      await sendText(
        sendArgs({ base: 'https://xweixin.qq.com' }),
        deps,
      ),
    ).toEqual({ status: 'failed', reason: 'invalidBase', code: null })
    expect(mock.calls).toHaveLength(0)
  })
})
