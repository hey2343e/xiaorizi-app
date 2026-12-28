import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getAssistantConfig,
  getAssistantSendKey,
  getAssistantSendUrl,
} from '../../platform/secrets.ts'
import { ASSISTANT_FALLBACK_HINTS, sendAssistant } from './assistant.ts'

const ASSISTANT_URL = 'https://assistant.example/send'
const ASSISTANT_KEY = 'FAKE-ASSISTANT-KEY-FOR-TEST'

afterEach(() => {
  vi.useRealTimers()
})

function recordingFetch(response: () => Promise<Response> | Response) {
  const calls: Array<{
    url: string
    method: string | undefined
    headers: Record<string, string>
    body: unknown
  }> = []
  const fetch = async (
    input: string,
    init?: RequestInit,
  ): Promise<Response> => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    let body: unknown
    try {
      body = JSON.parse(String(init?.body ?? 'null'))
    } catch {
      body = String(init?.body ?? '')
    }
    calls.push({
      url: String(input),
      method: init?.method,
      headers,
      body,
    })
    return response()
  }
  return { calls, fetch }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('微信助理密钥读取', () => {
  it('缺一个、不是 https、带用户名密码、太短都当成没配', () => {
    expect(getAssistantSendUrl({})).toBeNull()
    expect(getAssistantSendKey({})).toBeNull()
    expect(getAssistantConfig({})).toBeNull()
    expect(
      getAssistantConfig({ ASSISTANT_SEND_URL: ASSISTANT_URL }),
    ).toBeNull()
    expect(
      getAssistantConfig({ ASSISTANT_SEND_KEY: ASSISTANT_KEY }),
    ).toBeNull()
    expect(
      getAssistantSendUrl({ ASSISTANT_SEND_URL: 'http://assistant.example/send' }),
    ).toBeNull()
    expect(
      getAssistantSendUrl({ ASSISTANT_SEND_URL: 'ftp://assistant.example/send' }),
    ).toBeNull()
    expect(
      getAssistantSendUrl({
        ASSISTANT_SEND_URL: 'https://user:pass@assistant.example/send',
      }),
    ).toBeNull()
    expect(
      getAssistantSendUrl({
        ASSISTANT_SEND_URL: 'https://assistant.example/send?x=1',
      }),
    ).toBe(ASSISTANT_URL + '?x=1')
    expect(getAssistantSendKey({ ASSISTANT_SEND_KEY: 'short' })).toBeNull()
    expect(
      getAssistantSendKey({ ASSISTANT_SEND_KEY: '123456789012345' }),
    ).toBeNull()
    expect(
      getAssistantSendKey({ ASSISTANT_SEND_KEY: '1234567890123456' }),
    ).toBe('1234567890123456')
    expect(
      getAssistantConfig({
        ASSISTANT_SEND_URL: ASSISTANT_URL,
        ASSISTANT_SEND_KEY: ASSISTANT_KEY,
      }),
    ).toEqual({ url: ASSISTANT_URL, key: ASSISTANT_KEY })
  })
})

describe('微信助理代发适配器', () => {
  it('改用 Server酱 的提示：停在原处，出错原句，404 不是助理 JSON 才算没连上', () => {
    expect(ASSISTANT_FALLBACK_HINTS.paused).toBe(
      '微信助理发不出去了，去跟它说一句话就能恢复。',
    )
    expect(ASSISTANT_FALLBACK_HINTS.failed).toBe(
      '微信助理出错了，去它的设置页看「最近一次出错」。',
    )
    expect(ASSISTANT_FALLBACK_HINTS.unreachable).toBe(
      '没连上微信助理，看一下 xiaorizi-cron 的绑定。',
    )
  })

  it('发出去了：POST 完整网址，Bearer 密钥，JSON { text, keep: false }', async () => {
    const fake = recordingFetch(() => json(200, { ok: true }))
    const result = await sendAssistant(
      { url: ASSISTANT_URL, key: ASSISTANT_KEY, text: '【小日子】测试' },
      { fetch: fake.fetch },
    )
    expect(result).toEqual({ status: 'sent' })
    expect(fake.calls).toHaveLength(1)
    expect(fake.calls[0]).toMatchObject({
      url: ASSISTANT_URL,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ASSISTANT_KEY}`,
        'Content-Type': 'application/json',
      },
      body: { text: '【小日子】测试', keep: false },
    })
  })

  it('last_user_message_at 为 null 算停了；没有这一项或不是 null 都算发出去', async () => {
    const cases: Array<{
      name: string
      status: number
      body: Record<string, unknown>
      expected: 'sent' | 'paused'
    }> = [
      {
        name: '2xx ok 且 last_user_message_at 为 null',
        status: 200,
        body: { ok: true, sent: 1, left: 9, last_user_message_at: null },
        expected: 'paused',
      },
      {
        name: '202 ok 且 last_user_message_at 为 null',
        status: 202,
        body: { ok: true, last_user_message_at: null },
        expected: 'paused',
      },
      {
        name: '没有 last_user_message_at',
        status: 200,
        body: { ok: true },
        expected: 'sent',
      },
      {
        name: 'last_user_message_at 是数字',
        status: 200,
        body: { ok: true, last_user_message_at: 1765780800000 },
        expected: 'sent',
      },
      {
        name: 'last_user_message_at 是别的值',
        status: 200,
        body: { ok: true, last_user_message_at: '2026-12-15T00:00:00.000Z' },
        expected: 'sent',
      },
    ]
    for (const item of cases) {
      const fake = recordingFetch(() => json(item.status, item.body))
      const result = await sendAssistant(
        { url: ASSISTANT_URL, key: ASSISTANT_KEY, text: 'x' },
        { fetch: fake.fetch },
      )
      expect(result, item.name).toEqual({ status: item.expected })
    }
  })

  it('last_user_message_at 为 null 但状态码 500 仍照旧算出错', async () => {
    const fake = recordingFetch(() =>
      json(500, { ok: true, last_user_message_at: null }),
    )
    const result = await sendAssistant(
      { url: ASSISTANT_URL, key: ASSISTANT_KEY, text: 'x' },
      { fetch: fake.fetch },
    )
    expect(result).toEqual({ status: 'failed', reason: 'http', code: 500 })
  })

  it('queued=true 不管状态码、或 ret=-2 都算停了', async () => {
    for (const [status, body] of [
      [202, { queued: true }],
      [200, { ok: false, queued: true }],
      [500, { queued: true }],
      [400, { queued: true }],
      [200, { ret: -2 }],
      [404, { ret: -2 }],
    ] as const) {
      const fake = recordingFetch(() => json(status, body))
      const result = await sendAssistant(
        { url: ASSISTANT_URL, key: ASSISTANT_KEY, text: 'x' },
        { fetch: fake.fetch },
      )
      expect(result, `${status} ${JSON.stringify(body)}`).toEqual({
        status: 'paused',
      })
    }
  })

  it('同时带 ok=true 和 queued=true 时也算停了', async () => {
    for (const status of [200, 202] as const) {
      const fake = recordingFetch(() => json(status, { ok: true, queued: true }))
      const result = await sendAssistant(
        { url: ASSISTANT_URL, key: ASSISTANT_KEY, text: 'x' },
        { fetch: fake.fetch },
      )
      expect(result, String(status)).toEqual({ status: 'paused' })
    }
  })

  it('超时、断线算分不清', async () => {
    vi.useFakeTimers()
    const hanging = recordingFetch(
      () =>
        new Promise<Response>(() => {
          // 不理会取消信号
        }),
    )
    const timeoutPromise = sendAssistant(
      { url: ASSISTANT_URL, key: ASSISTANT_KEY, text: 'x' },
      { fetch: hanging.fetch },
    )
    await vi.advanceTimersByTimeAsync(15_000)
    expect(await timeoutPromise).toEqual({
      status: 'unconfirmed',
      reason: 'timeout',
    })

    const broken = recordingFetch(() => {
      throw new Error('FAKERAWNETWORK')
    })
    const network = await sendAssistant(
      { url: ASSISTANT_URL, key: ASSISTANT_KEY, text: 'x' },
      { fetch: broken.fetch },
    )
    expect(network).toEqual({ status: 'unconfirmed', reason: 'network' })
  })

  it('401、404、5xx、跳转、超大内容、坏 JSON、看不懂的内容都算出错', async () => {
    const cases: Array<{
      name: string
      response: () => Response
      reason: string
    }> = [
      {
        name: '401',
        response: () => json(401, { error: 'bad key' }),
        reason: 'http',
      },
      { name: '404', response: () => json(404, {}), reason: 'http' },
      { name: '500', response: () => json(500, {}), reason: 'http' },
      {
        name: '跳转',
        response: () =>
          new Response('', {
            status: 302,
            headers: { location: 'https://other.example/x' },
          }),
        reason: 'redirectStatus',
      },
      {
        name: '超大内容',
        response: () =>
          new Response('x'.repeat(64 * 1024 + 1), { status: 200 }),
        reason: 'tooLarge',
      },
      {
        name: '坏 JSON',
        response: () => new Response('not-json', { status: 200 }),
        reason: 'invalidJson',
      },
      {
        name: '不是对象',
        response: () => json(200, ['ok']),
        reason: 'invalidResponse',
      },
      {
        name: '2xx 但 ok 不是 true',
        response: () => json(200, { ok: 'true' }),
        reason: 'invalidResponse',
      },
    ]
    for (const item of cases) {
      const fake = recordingFetch(item.response)
      const result = await sendAssistant(
        { url: ASSISTANT_URL, key: ASSISTANT_KEY, text: 'x' },
        { fetch: fake.fetch },
      )
      expect(result.status, item.name).toBe('failed')
      if (result.status === 'failed') {
        expect(result.reason, item.name).toBe(item.reason)
        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain('assistant.example')
        expect(serialized).not.toContain(ASSISTANT_KEY)
      }
    }
  })

  it('404 的 HTML 或非对象 JSON 算没连上；404 的助理 JSON 仍算出错', async () => {
    const html = recordingFetch(
      () =>
        new Response('<html><body>1042</body></html>', {
          status: 404,
          headers: { 'content-type': 'text/html' },
        }),
    )
    const htmlResult = await sendAssistant(
      { url: ASSISTANT_URL, key: ASSISTANT_KEY, text: 'x' },
      { fetch: html.fetch },
    )
    expect(htmlResult).toEqual({
      status: 'failed',
      reason: 'unreachable',
      code: 404,
    })
    expect(JSON.stringify(htmlResult)).not.toContain('assistant.example')

    const arrayJson = recordingFetch(() => json(404, ['not', 'assistant']))
    expect(
      await sendAssistant(
        { url: ASSISTANT_URL, key: ASSISTANT_KEY, text: 'x' },
        { fetch: arrayJson.fetch },
      ),
    ).toEqual({ status: 'failed', reason: 'unreachable', code: 404 })

    const assistantJson = recordingFetch(() => json(404, { ok: false }))
    expect(
      await sendAssistant(
        { url: ASSISTANT_URL, key: ASSISTANT_KEY, text: 'x' },
        { fetch: assistantJson.fetch },
      ),
    ).toEqual({ status: 'failed', reason: 'http', code: 404 })

    const unauthorized = recordingFetch(() => json(401, { error: 'bad key' }))
    expect(
      await sendAssistant(
        { url: ASSISTANT_URL, key: ASSISTANT_KEY, text: 'x' },
        { fetch: unauthorized.fetch },
      ),
    ).toEqual({ status: 'failed', reason: 'http', code: 401 })
  })
})
