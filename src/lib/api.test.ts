import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  apiFetch,
  beginAuthSession,
  endAuthSession,
  NetworkError,
  setUnauthorizedHandler,
} from './api.ts'

function abortableResponse(
  _path: string,
  init?: RequestInit,
): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    const signal = init?.signal
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    signal?.addEventListener(
      'abort',
      () => reject(new DOMException('Aborted', 'AbortError')),
      { once: true },
    )
    // 不主动 resolve，模拟请求还没回来。
    void resolve
  })
}

afterEach(() => {
  setUnauthorizedHandler(null)
  endAuthSession()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('离开登录时中断请求', () => {
  it('endAuthSession 中断还没回来的请求并抛出取消错误，beginAuthSession 不中断', async () => {
    let capturedSignal: AbortSignal | undefined
    const fetchMock = vi.fn((path: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined
      return abortableResponse(path, init)
    })
    vi.stubGlobal('fetch', fetchMock)
    beginAuthSession()

    const pending = apiFetch<{ ok: boolean }>('/api/prefs')
    expect(capturedSignal?.aborted).toBe(false)
    beginAuthSession()
    expect(capturedSignal?.aborted).toBe(false)
    endAuthSession()
    expect(capturedSignal?.aborted).toBe(true)

    const error = await pending.catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(NetworkError)
    expect((error as Error).name).toBe('AbortError')
    expect((error as Error).message).not.toContain('网络已断开')
  })

  it('调用的人自己传了 signal 时，外部取消和离开登录都能中断', async () => {
    const signals: AbortSignal[] = []
    const fetchMock = vi.fn((path: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal)
      return abortableResponse(path, init)
    })
    vi.stubGlobal('fetch', fetchMock)
    beginAuthSession()

    const external = new AbortController()
    const first = apiFetch<{ ok: boolean }>('/api/prefs', {
      signal: external.signal,
    })
    expect(signals[0]?.aborted).toBe(false)
    external.abort()
    expect(signals[0]?.aborted).toBe(true)
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })

    const secondExternal = new AbortController()
    const second = apiFetch<{ ok: boolean }>('/api/prefs', {
      signal: secondExternal.signal,
    })
    expect(signals[1]?.aborted).toBe(false)
    expect(secondExternal.signal.aborted).toBe(false)
    endAuthSession()
    expect(signals[1]?.aborted).toBe(true)
    await expect(second).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('请求结束后从记录里去掉，再离开登录不会累积中断', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const abortSpy = vi.spyOn(AbortController.prototype, 'abort')
    beginAuthSession()

    await expect(apiFetch<{ ok: boolean }>('/api/prefs')).resolves.toEqual({
      ok: true,
    })
    abortSpy.mockClear()
    endAuthSession()
    expect(abortSpy).not.toHaveBeenCalled()
  })

  it('还有请求在路上时只中断一次，第二次离开登录不再重复中断', async () => {
    const fetchMock = vi.fn((path: string, init?: RequestInit) =>
      abortableResponse(path, init),
    )
    vi.stubGlobal('fetch', fetchMock)
    const abortSpy = vi.spyOn(AbortController.prototype, 'abort')
    beginAuthSession()

    const pending = apiFetch<{ ok: boolean }>('/api/prefs')
    endAuthSession()
    expect(abortSpy).toHaveBeenCalledTimes(1)
    endAuthSession()
    expect(abortSpy).toHaveBeenCalledTimes(1)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('同一次登录收到 401 仍然抛 ApiError，不会被取消错误顶掉', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(
          '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
          {
            status: 401,
            headers: { 'content-type': 'application/json' },
          },
        )
      }),
    )
    const handler = vi.fn(() => {
      endAuthSession()
    })
    setUnauthorizedHandler(handler)
    beginAuthSession()

    const error = await apiFetch<{ ok: boolean }>('/api/prefs').catch(
      (reason: unknown) => reason,
    )
    expect(handler).toHaveBeenCalledTimes(1)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(401)
  })
})
