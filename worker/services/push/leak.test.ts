import { afterEach, describe, expect, it, vi } from 'vitest'
import { decryptText, encryptText } from '../../platform/crypto.ts'
import { getEncryptionKey } from '../../platform/secrets.ts'
import { buildPushPayload, composePushText } from '../../../shared/logic/pushText.ts'
import type { FetchLike } from './http.ts'
import {
  checkQr,
  getUpdates,
  requestQr,
  sendText,
  type ClawbotDeps,
} from './clawbot.ts'
import { getClawbotWindow } from './clawbotWindow.ts'
import {
  checkSendKey,
  maskSendKey,
  sendServerchan,
  type ServerchanDeps,
} from './serverchan.ts'

// 全部是假密钥/假内容，字面上就能看出只供测试。
const FAKE_ENCRYPTION_KEY = 'FAKEKEYFORENCRYPTIONTEST0000000000000000000='
const FAKE_TOKEN = 'FAKECLAWBOTTOKENFORTEST0000'
const FAKE_CONTEXT = 'FAKECONTEXTTOKENFORTEST0000'
const FAKE_USER = 'fake-user-id-for-test'
const FAKE_CLIENT = 'fake-client-id-for-test'
const FAKE_SENDKEY = 'SCTFAKEKEYFORTEST0000'
const FAKE_SENDKEY_PREFIX = 'SCTFAKEKEYFORTEST'
const FRIEND_SECRET = 'FAKEFRIENDMESSAGEONLYFORTEST'
const RAW_SECRET = 'FAKERAWWEIXINRESPONSEONLYFORTEST'
const FRIEND_WORD = '朋友说的秘密'

const NOW = 1_767_225_600_000
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const

function clawDeps(fetchImpl: FetchLike): ClawbotDeps {
  return { fetch: fetchImpl, now: () => NOW, random: () => 305_419_896 }
}

function serverDeps(fetchImpl: FetchLike): ServerchanDeps {
  return { fetch: fetchImpl, now: () => NOW }
}

function fetchResponse(make: () => Response): FetchLike {
  return async () => make()
}

function fetchThrowing(message: string): FetchLike {
  return async () => {
    throw new Error(message)
  }
}

function fetchHanging(): FetchLike {
  return (_url, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new Error(`aborted ${RAW_SECRET}`))
      })
    })
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function text(value: string, status = 200): Response {
  return new Response(value, { status })
}

function stringify(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

describe('密钥和私密内容不能漏出去', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('每个函数的每种失败都不把令牌、会话标识、SendKey、朋友说的话、微信原文或请求地址带出去', async () => {
    const outputs: string[] = []
    const thrown: string[] = []
    const consoleSpies = CONSOLE_METHODS.map((method) =>
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        outputs.push(`console.${method}:${args.map(stringify).join(' ')}`)
      }),
    )

    async function capture(
      name: string,
      run: () => Promise<unknown> | unknown,
      advanceMs?: number,
    ): Promise<unknown> {
      if (advanceMs !== undefined) vi.useFakeTimers()
      try {
        const promise = (async () => run())()
        if (advanceMs !== undefined) {
          await vi.advanceTimersByTimeAsync(advanceMs)
        }
        const result = await promise
        outputs.push(`${name}:RESULT:${stringify(result)}`)
        if (
          typeof result === 'object' &&
          result !== null &&
          'error' in result
        ) {
          outputs.push(
            `${name}:ERROR:${stringify((result as { error: unknown }).error)}`,
          )
        }
        return result
      } catch (error) {
        const text = error instanceof Error
          ? `${error.name}:${error.message}:${error.stack ?? ''}`
          : String(error)
        thrown.push(`${name}:${text}`)
        outputs.push(`${name}:THROWN:${text}`)
        return undefined
      } finally {
        if (advanceMs !== undefined) vi.useRealTimers()
      }
    }

    // 加密/解密失败不抛错、不写日志
    await capture('crypto:getEncryptionKey', () => getEncryptionKey({ ENCRYPTION_KEY: FAKE_TOKEN }))
    const key = getEncryptionKey({ ENCRYPTION_KEY: FAKE_ENCRYPTION_KEY })
    if (!key) throw new Error('测试假密钥应当能解析')
    await capture('crypto:encryptBadKey', () =>
      encryptText(new Uint8Array(5), FAKE_SENDKEY, {
        userId: FAKE_USER,
        purpose: FAKE_CONTEXT,
      }),
    )
    await capture('crypto:decryptBadToken', () =>
      decryptText(key, `v1.${RAW_SECRET}.${FRIEND_SECRET}`, {
        userId: FAKE_USER,
        purpose: FAKE_TOKEN,
      }),
    )

    // 文字工具：拦词只返回不能发
    await capture('pushText:composeBanned', () =>
      composePushText([`${FRIEND_WORD} 月经 ${FAKE_TOKEN}`]),
    )
    await capture('pushText:payloadBanned', () =>
      buildPushPayload({
        title: `月经 ${FRIEND_SECRET}`,
        lines: [`${FRIEND_WORD} ${FAKE_CONTEXT}`],
      }),
    )

    // Server酱：格式检查、打码、发送的每种失败
    await capture('serverchan:checkSendKey', () =>
      checkSendKey(`${FAKE_SENDKEY}中文${FRIEND_SECRET}`),
    )
    await capture('serverchan:maskSendKey', () => maskSendKey(FAKE_SENDKEY))
    await capture('serverchan:invalidKey', () =>
      sendServerchan(
        { sendKey: `${FAKE_SENDKEY}中文`, title: FRIEND_WORD, desp: RAW_SECRET },
        serverDeps(fetchResponse(() => json({ code: 0 }))),
      ),
    )
    await capture(
      'serverchan:timeout',
      () =>
        sendServerchan(
          { sendKey: FAKE_SENDKEY, title: FRIEND_WORD, desp: FRIEND_SECRET },
          serverDeps(fetchHanging()),
        ),
      15_000,
    )
    await capture('serverchan:network', () =>
      sendServerchan(
        { sendKey: FAKE_SENDKEY, title: FRIEND_WORD, desp: FRIEND_SECRET },
        serverDeps(fetchThrowing(`network ${RAW_SECRET} ${FAKE_TOKEN}`)),
      ),
    )
    await capture('serverchan:redirect', () =>
      sendServerchan(
        { sendKey: FAKE_SENDKEY, title: FRIEND_WORD, desp: FRIEND_SECRET },
        serverDeps(
          fetchResponse(() =>
            new Response(null, {
              status: 302,
              headers: { location: `https://evil.test/${RAW_SECRET}` },
            }),
          ),
        ),
      ),
    )
    await capture('serverchan:http', () =>
      sendServerchan(
        { sendKey: FAKE_SENDKEY, title: FRIEND_WORD, desp: FRIEND_SECRET },
        serverDeps(fetchResponse(() => text(`raw ${RAW_SECRET}`, 500))),
      ),
    )
    await capture('serverchan:http400WithBody', () =>
      sendServerchan(
        { sendKey: FAKE_SENDKEY, title: FRIEND_WORD, desp: FRIEND_SECRET },
        serverDeps(
          fetchResponse(() =>
            json(
              {
                message: `[AUTH]错误的Key ${RAW_SECRET} ${FRIEND_SECRET}`,
                code: 40001,
                info: RAW_SECRET,
                args: [null],
                scode: 461,
              },
              400,
            ),
          ),
        ),
      ),
    )
    await capture('serverchan:429', () =>
      sendServerchan(
        { sendKey: FAKE_SENDKEY, title: FRIEND_WORD, desp: FRIEND_SECRET },
        serverDeps(
          fetchResponse(() =>
            json({ code: 0, message: `raw ${RAW_SECRET}` }, 429),
          ),
        ),
      ),
    )
    await capture('serverchan:badJson', () =>
      sendServerchan(
        { sendKey: FAKE_SENDKEY, title: FRIEND_WORD, desp: FRIEND_SECRET },
        serverDeps(fetchResponse(() => text(`not json ${RAW_SECRET}`))),
      ),
    )
    await capture('serverchan:tooLarge', () =>
      sendServerchan(
        { sendKey: FAKE_SENDKEY, title: FRIEND_WORD, desp: FRIEND_SECRET },
        serverDeps(
          fetchResponse(() =>
            text(`{"code":0,"pad":"${'x'.repeat(256 * 1024)}"}`),
          ),
        ),
      ),
    )
    await capture('serverchan:badKey', () =>
      sendServerchan(
        { sendKey: FAKE_SENDKEY, title: FRIEND_WORD, desp: FRIEND_SECRET },
        serverDeps(
          fetchResponse(() =>
            json({
              code: 40001,
              message: `[AUTH]错误的Key ${RAW_SECRET} ${FRIEND_SECRET}`,
            }),
          ),
        ),
      ),
    )
    await capture('serverchan:quota', () =>
      sendServerchan(
        { sendKey: FAKE_SENDKEY, title: FRIEND_WORD, desp: FRIEND_SECRET },
        serverDeps(
          fetchResponse(() =>
            json({ code: 40002, message: `次数超过 ${RAW_SECRET}` }),
          ),
        ),
      ),
    )
    await capture('serverchan:apiFail', () =>
      sendServerchan(
        { sendKey: FAKE_SENDKEY, title: FRIEND_WORD, desp: FRIEND_SECRET },
        serverDeps(
          fetchResponse(() =>
            json({ code: 40002, message: `raw ${RAW_SECRET}` }),
          ),
        ),
      ),
    )
    await capture('serverchan:wrongType', () =>
      sendServerchan(
        { sendKey: FAKE_SENDKEY, title: FRIEND_WORD, desp: FRIEND_SECRET },
        serverDeps(
          fetchResponse(() =>
            json({ code: `0 ${RAW_SECRET}`, message: FRIEND_SECRET }),
          ),
        ),
      ),
    )

    // ClawBot requestQr 的每种失败
    await capture('requestQr:network', () =>
      requestQr(clawDeps(fetchThrowing(`network ${RAW_SECRET}`))),
    )
    await capture(
      'requestQr:timeout',
      () => requestQr(clawDeps(fetchHanging())),
      10_000,
    )
    await capture('requestQr:redirect', () =>
      requestQr(
        clawDeps(
          fetchResponse(() =>
            new Response(null, {
              status: 302,
              headers: { location: `https://evil.test/${RAW_SECRET}` },
            }),
          ),
        ),
      ),
    )
    await capture('requestQr:http', () =>
      requestQr(clawDeps(fetchResponse(() => text(RAW_SECRET, 500)))),
    )
    await capture('requestQr:badJson', () =>
      requestQr(clawDeps(fetchResponse(() => text(`bad ${RAW_SECRET}`)))),
    )
    await capture('requestQr:tooLarge', () =>
      requestQr(
        clawDeps(
          fetchResponse(() =>
            text(`{"qrcode":"q","url":"https://weixin.qq.com/x","pad":"${'x'.repeat(256 * 1024)}"}`),
          ),
        ),
      ),
    )
    await capture('requestQr:badUrl', () =>
      requestQr(
        clawDeps(
          fetchResponse(() =>
            json({
              qrcode: FRIEND_SECRET,
              url: `http://weixin.qq.com/${FAKE_TOKEN}`,
            }),
          ),
        ),
      ),
    )
    await capture('requestQr:wrongType', () =>
      requestQr(
        clawDeps(
          fetchResponse(() =>
            json({
              qrcode: 123,
              url: `https://weixin.qq.com/${FAKE_TOKEN}`,
              errmsg: RAW_SECRET,
            }),
          ),
        ),
      ),
    )
    await capture('requestQr:apiFail', () =>
      requestQr(
        clawDeps(
          fetchResponse(() =>
            json({
              qrcode: 'q',
              url: `https://weixin.qq.com/${FAKE_TOKEN}`,
              ret: -1,
              errmsg: RAW_SECRET,
            }),
          ),
        ),
      ),
    )

    // ClawBot checkQr 的每种失败
    await capture('checkQr:invalidBase', () =>
      checkQr(
        { qrcode: FRIEND_SECRET, base: `http://evil.test/${FAKE_TOKEN}` },
        clawDeps(fetchResponse(() => json({ status: 'wait' }))),
      ),
    )
    await capture('checkQr:invalidVerifyCode', () =>
      checkQr(
        { qrcode: FRIEND_SECRET, verifyCode: `abc ${RAW_SECRET}` },
        clawDeps(fetchResponse(() => json({ status: 'wait' }))),
      ),
    )
    await capture('checkQr:network', () =>
      checkQr(
        { qrcode: 'q', base: 'https://ilinkai.weixin.qq.com' },
        clawDeps(fetchThrowing(`network ${RAW_SECRET}`)),
      ),
    )
    await capture(
      'checkQr:timeout',
      () =>
        checkQr(
          { qrcode: 'q', base: 'https://ilinkai.weixin.qq.com' },
          clawDeps(fetchHanging()),
        ),
      12_000,
    )
    await capture('checkQr:redirect', () =>
      checkQr(
        { qrcode: 'q', base: 'https://ilinkai.weixin.qq.com' },
        clawDeps(
          fetchResponse(() =>
            new Response(null, {
              status: 302,
              headers: { location: `https://evil.test/${RAW_SECRET}` },
            }),
          ),
        ),
      ),
    )
    await capture('checkQr:http', () =>
      checkQr(
        { qrcode: 'q', base: 'https://ilinkai.weixin.qq.com' },
        clawDeps(fetchResponse(() => text(RAW_SECRET, 400))),
      ),
    )
    await capture('checkQr:badJson', () =>
      checkQr(
        { qrcode: 'q', base: 'https://ilinkai.weixin.qq.com' },
        clawDeps(fetchResponse(() => text(`bad ${RAW_SECRET}`))),
      ),
    )
    await capture('checkQr:tooLarge', () =>
      checkQr(
        { qrcode: 'q', base: 'https://ilinkai.weixin.qq.com' },
        clawDeps(
          fetchResponse(() =>
            text(`{"status":"wait","pad":"${'x'.repeat(256 * 1024)}"}`),
          ),
        ),
      ),
    )
    await capture('checkQr:missingCredentials', () =>
      checkQr(
        { qrcode: 'q', base: 'https://ilinkai.weixin.qq.com' },
        clawDeps(
          fetchResponse(() =>
            json({
              status: 'confirmed',
              bot_token: FAKE_TOKEN,
              errmsg: RAW_SECRET,
            }),
          ),
        ),
      ),
    )
    await capture('checkQr:invalidRedirect', () =>
      checkQr(
        { qrcode: 'q', base: 'https://ilinkai.weixin.qq.com' },
        clawDeps(
          fetchResponse(() =>
            json({
              status: 'scaned_but_redirect',
              redirect_host: `http://evil.test/${FAKE_TOKEN}`,
              errmsg: RAW_SECRET,
            }),
          ),
        ),
      ),
    )
    await capture('checkQr:invalidBaseurl', () =>
      checkQr(
        { qrcode: 'q', base: 'https://ilinkai.weixin.qq.com' },
        clawDeps(
          fetchResponse(() =>
            json({
              status: 'confirmed',
              bot_token: FAKE_TOKEN,
              ilink_user_id: FAKE_USER,
              baseurl: `http://evil.test/${RAW_SECRET}`,
            }),
          ),
        ),
      ),
    )
    await capture('checkQr:wrongType', () =>
      checkQr(
        { qrcode: 'q', base: 'https://ilinkai.weixin.qq.com' },
        clawDeps(
          fetchResponse(() =>
            json({ status: 123, errmsg: RAW_SECRET, token: FAKE_TOKEN }),
          ),
        ),
      ),
    )

    // ClawBot getUpdates 的每种失败和 needRebind
    await capture('getUpdates:invalidInput', () =>
      getUpdates(
        { token: '', cursor: RAW_SECRET, timeoutMs: 500, userId: FAKE_USER },
        clawDeps(fetchResponse(() => json({}))),
      ),
    )
    await capture('getUpdates:invalidBase', () =>
      getUpdates(
        {
          token: FAKE_TOKEN,
          base: `http://evil.test/${FAKE_TOKEN}`,
          cursor: 'c',
          timeoutMs: 500,
          userId: FAKE_USER,
        },
        clawDeps(fetchResponse(() => json({}))),
      ),
    )
    await capture('getUpdates:network', () =>
      getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        clawDeps(fetchThrowing(`network ${RAW_SECRET} ${FRIEND_SECRET}`)),
      ),
    )
    await capture(
      'getUpdates:timeout',
      () =>
        getUpdates(
          { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
          clawDeps(fetchHanging()),
        ),
      500,
    )
    await capture('getUpdates:redirect', () =>
      getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        clawDeps(
          fetchResponse(() =>
            new Response(null, {
              status: 302,
              headers: { location: `https://evil.test/${RAW_SECRET}` },
            }),
          ),
        ),
      ),
    )
    await capture('getUpdates:http', () =>
      getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        clawDeps(fetchResponse(() => text(RAW_SECRET, 500))),
      ),
    )
    await capture('getUpdates:badJson', () =>
      getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        clawDeps(fetchResponse(() => text(`bad ${RAW_SECRET}`))),
      ),
    )
    await capture('getUpdates:tooLarge', () =>
      getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        clawDeps(
          fetchResponse(() =>
            text(`{"pad":"${'x'.repeat(256 * 1024)}"}`),
          ),
        ),
      ),
    )
    await capture('getUpdates:needRebind', () =>
      getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        clawDeps(
          fetchResponse(() =>
            json({
              ret: -14,
              errmsg: RAW_SECRET,
              msgs: [
                {
                  from_user_id: FAKE_USER,
                  context_token: FAKE_CONTEXT,
                  item_list: [
                    { type: 1, text_item: { text: `${FRIEND_SECRET}${FRIEND_WORD}` } },
                  ],
                },
              ],
            }),
          ),
        ),
      ),
    )
    await capture('getUpdates:apiFail', () =>
      getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        clawDeps(
          fetchResponse(() =>
            json({
              ret: -1,
              errmsg: `${RAW_SECRET} ${FAKE_TOKEN}`,
              msgs: [
                {
                  from_user_id: FAKE_USER,
                  context_token: FAKE_CONTEXT,
                  item_list: [
                    { type: 1, text_item: { text: FRIEND_SECRET } },
                  ],
                },
              ],
            }),
          ),
        ),
      ),
    )
    await capture('getUpdates:wrongType', () =>
      getUpdates(
        { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
        clawDeps(
          fetchResponse(() =>
            json({
              msgs: [
                {
                  from_user_id: FAKE_USER,
                  create_time_ms: `${RAW_SECRET} ${FAKE_CONTEXT}`,
                  item_list: [{ text: FRIEND_SECRET }],
                },
              ],
            }),
          ),
        ),
      ),
    )

    // ClawBot sendText 的每种失败
    await capture('sendText:invalidInput', () =>
      sendText(
        {
          token: '',
          userId: FAKE_USER,
          contextToken: FAKE_CONTEXT,
          text: FRIEND_SECRET,
          clientId: FAKE_CLIENT,
        },
        clawDeps(fetchResponse(() => json({ ret: 0, message_id: 'm' }))),
      ),
    )
    await capture('sendText:invalidBase', () =>
      sendText(
        {
          token: FAKE_TOKEN,
          base: `http://evil.test/${FAKE_TOKEN}`,
          userId: FAKE_USER,
          contextToken: FAKE_CONTEXT,
          text: FRIEND_SECRET,
          clientId: FAKE_CLIENT,
        },
        clawDeps(fetchResponse(() => json({ ret: 0, message_id: 'm' }))),
      ),
    )
    await capture(
      'sendText:timeout',
      () =>
        sendText(
          {
            token: FAKE_TOKEN,
            userId: FAKE_USER,
            contextToken: FAKE_CONTEXT,
            text: FRIEND_SECRET,
            clientId: FAKE_CLIENT,
          },
          clawDeps(fetchHanging()),
        ),
      15_000,
    )
    await capture('sendText:network', () =>
      sendText(
        {
          token: FAKE_TOKEN,
          userId: FAKE_USER,
          contextToken: FAKE_CONTEXT,
          text: FRIEND_SECRET,
          clientId: FAKE_CLIENT,
        },
        clawDeps(fetchThrowing(`network ${RAW_SECRET} ${FRIEND_SECRET}`)),
      ),
    )
    await capture('sendText:redirect', () =>
      sendText(
        {
          token: FAKE_TOKEN,
          userId: FAKE_USER,
          contextToken: FAKE_CONTEXT,
          text: FRIEND_SECRET,
          clientId: FAKE_CLIENT,
        },
        clawDeps(
          fetchResponse(() =>
            new Response(null, {
              status: 302,
              headers: { location: `https://evil.test/${RAW_SECRET}` },
            }),
          ),
        ),
      ),
    )
    await capture('sendText:http', () =>
      sendText(
        {
          token: FAKE_TOKEN,
          userId: FAKE_USER,
          contextToken: FAKE_CONTEXT,
          text: FRIEND_SECRET,
          clientId: FAKE_CLIENT,
        },
        clawDeps(fetchResponse(() => text(`raw ${RAW_SECRET}`, 500))),
      ),
    )
    await capture('sendText:badJson', () =>
      sendText(
        {
          token: FAKE_TOKEN,
          userId: FAKE_USER,
          contextToken: FAKE_CONTEXT,
          text: FRIEND_SECRET,
          clientId: FAKE_CLIENT,
        },
        clawDeps(fetchResponse(() => text(`bad ${RAW_SECRET}`))),
      ),
    )
    await capture('sendText:tooLarge', () =>
      sendText(
        {
          token: FAKE_TOKEN,
          userId: FAKE_USER,
          contextToken: FAKE_CONTEXT,
          text: FRIEND_SECRET,
          clientId: FAKE_CLIENT,
        },
        clawDeps(
          fetchResponse(() =>
            text(`{"ret":0,"pad":"${'x'.repeat(256 * 1024)}"}`),
          ),
        ),
      ),
    )
    await capture('sendText:failedApi', () =>
      sendText(
        {
          token: FAKE_TOKEN,
          userId: FAKE_USER,
          contextToken: FAKE_CONTEXT,
          text: FRIEND_SECRET,
          clientId: FAKE_CLIENT,
        },
        clawDeps(
          fetchResponse(() =>
            json({
              ret: -1,
              errmsg: `${RAW_SECRET} ${FAKE_TOKEN} ${FRIEND_SECRET}`,
            }),
          ),
        ),
      ),
    )
    await capture('sendText:needRebind', () =>
      sendText(
        {
          token: FAKE_TOKEN,
          userId: FAKE_USER,
          contextToken: FAKE_CONTEXT,
          text: FRIEND_SECRET,
          clientId: FAKE_CLIENT,
        },
        clawDeps(
          fetchResponse(() =>
            json({
              ret: -14,
              errmsg: `${RAW_SECRET} ${FAKE_TOKEN}`,
              context_token: FAKE_CONTEXT,
            }),
          ),
        ),
      ),
    )
    await capture('sendText:paused', () =>
      sendText(
        {
          token: FAKE_TOKEN,
          userId: FAKE_USER,
          contextToken: FAKE_CONTEXT,
          text: FRIEND_SECRET,
          clientId: FAKE_CLIENT,
        },
        clawDeps(
          fetchResponse(() =>
            json({ ret: -2, errmsg: `${RAW_SECRET} ${FRIEND_SECRET}` }),
          ),
        ),
      ),
    )
    await capture('sendText:unconfirmedMissingId', () =>
      sendText(
        {
          token: FAKE_TOKEN,
          userId: FAKE_USER,
          contextToken: FAKE_CONTEXT,
          text: FRIEND_SECRET,
          clientId: FAKE_CLIENT,
        },
        clawDeps(
          fetchResponse(() =>
            json({ ret: 0, errmsg: `${RAW_SECRET} ${FRIEND_SECRET}` }),
          ),
        ),
      ),
    )
    await capture('sendText:wrongType', () =>
      sendText(
        {
          token: FAKE_TOKEN,
          userId: FAKE_USER,
          contextToken: FAKE_CONTEXT,
          text: FRIEND_SECRET,
          clientId: FAKE_CLIENT,
        },
        clawDeps(
          fetchResponse(() =>
            json({
              ret: '0',
              errmsg: `${RAW_SECRET} ${FAKE_TOKEN}`,
            }),
          ),
        ),
      ),
    )

    // 窗口判断也不应把输入里的私密内容带进结果
    await capture('window:needRebind', () =>
      getClawbotWindow({
        boundAt: NOW - 60_000,
        lastSpokeAt: NOW - 30_000,
        sentSinceSpoke: 0,
        lastSendResult: 'needRebind',
        now: NOW,
      }),
    )

    // 成功的 getUpdates 也不保留朋友说的话
    const getSuccess = await getUpdates(
      { token: FAKE_TOKEN, cursor: 'c', timeoutMs: 500, userId: FAKE_USER },
      clawDeps(
        fetchResponse(() =>
          json({
            ret: 0,
            get_updates_buf: 'next',
            msgs: [
              {
                message_id: 1,
                from_user_id: FAKE_USER,
                create_time_ms: 123,
                context_token: FAKE_CONTEXT,
                item_list: [
                  { type: 1, text_item: { text: `${FRIEND_SECRET}${FRIEND_WORD}` } },
                ],
              },
            ],
          }),
        ),
      ),
    )
    expect(stringify(getSuccess)).not.toContain(FRIEND_SECRET)
    expect(stringify(getSuccess)).not.toContain(FRIEND_WORD)
    expect(stringify(getSuccess)).not.toContain(RAW_SECRET)

    // 成功发送也不返回请求里的令牌、正文或响应原文
    const sendSuccess = await sendText(
      {
        token: FAKE_TOKEN,
        userId: FAKE_USER,
        contextToken: FAKE_CONTEXT,
        text: FRIEND_SECRET,
        clientId: FAKE_CLIENT,
      },
      clawDeps(
        fetchResponse(() =>
          json({
            ret: 0,
            message_id: 'fake-message-id',
            errmsg: RAW_SECRET,
          }),
        ),
      ),
    )
    expect(stringify(sendSuccess)).toEqual('{"status":"sent","messageId":"fake-message-id"}')

    // 打码结果允许露最后 4 位，但绝不能露前面的
    const masked = await capture('serverchan:maskSendKey:allowed', () =>
      maskSendKey(FAKE_SENDKEY),
    )
    expect(masked).toBe('****0000')

    consoleSpies.forEach((spy) => spy.mockRestore())
    expect(thrown).toEqual([])

    const allOutput = outputs.join('\n')
    const forbidden = [
      FAKE_TOKEN,
      FAKE_CONTEXT,
      FAKE_SENDKEY_PREFIX,
      FAKE_SENDKEY,
      FRIEND_SECRET,
      FRIEND_WORD,
      RAW_SECRET,
      'ilinkai.weixin.qq.com',
      'sctapi.ftqq.com',
      'https://',
    ]
    for (const secret of forbidden) {
      expect(allOutput, `输出里出现了不该出现的：${secret}`).not.toContain(secret)
    }
  })
})
