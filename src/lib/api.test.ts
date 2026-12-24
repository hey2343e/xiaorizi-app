import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  api,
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

  it('带不中断选项的请求离开登录也不中断，能拿到结果', async () => {
    let resolveResponse!: (value: Response) => void
    let capturedSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((_path: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined
        return new Promise<Response>((resolve) => {
          resolveResponse = resolve
        })
      }),
    )
    beginAuthSession()

    const pending = apiFetch<{ recoveryCodes: string[] }>(
      '/api/auth/recovery-codes',
      { method: 'POST' },
      { abortOnSignOut: false },
    )
    expect(capturedSignal?.aborted).toBe(false)
    endAuthSession()
    expect(capturedSignal?.aborted).toBe(false)

    resolveResponse(
      new Response(JSON.stringify({ recoveryCodes: ['AAAA-BBBB'] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    await expect(pending).resolves.toEqual({
      recoveryCodes: ['AAAA-BBBB'],
    })
  })

  it('同时有不中断和照旧中断的请求时，离开登录只中断后一种', async () => {
    const signals = new Map<string, AbortSignal>()
    const resolvers = new Map<string, (value: Response) => void>()
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string, init?: RequestInit) => {
        const signal = init?.signal
        if (signal) signals.set(path, signal)
        return new Promise<Response>((resolve, reject) => {
          resolvers.set(path, resolve)
          signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          )
        })
      }),
    )
    beginAuthSession()

    const keep = apiFetch<{ ok: boolean }>(
      '/api/auth/recovery-codes',
      { method: 'POST' },
      { abortOnSignOut: false },
    )
    const stop = apiFetch<{ ok: boolean }>('/api/prefs')
    endAuthSession()

    expect(signals.get('/api/auth/recovery-codes')?.aborted).toBe(false)
    expect(signals.get('/api/prefs')?.aborted).toBe(true)

    resolvers.get('/api/auth/recovery-codes')?.(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    await expect(keep).resolves.toEqual({ ok: true })
    await expect(stop).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('不中断的请求照样听调用的人自己的 signal', async () => {
    let capturedSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined
        return abortableResponse(path, init)
      }),
    )
    beginAuthSession()

    const external = new AbortController()
    const pending = apiFetch<{ ok: boolean }>(
      '/api/auth/recovery-codes',
      { signal: external.signal },
      { abortOnSignOut: false },
    )
    endAuthSession()
    expect(capturedSignal?.aborted).toBe(false)

    external.abort()
    expect(capturedSignal?.aborted).toBe(true)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('不中断的请求离开登录后才收到 401，不会把新登录的人也踢出去', async () => {
    let resolveResponse!: (value: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveResponse = resolve
          }),
      ),
    )
    const handler = vi.fn()
    setUnauthorizedHandler(handler)
    beginAuthSession()

    const pending = apiFetch<{ recoveryCodes: string[] }>(
      '/api/auth/recovery-codes',
      { method: 'POST' },
      { abortOnSignOut: false },
    )
    endAuthSession()
    beginAuthSession()
    resolveResponse(
      new Response(
        '{"error":{"code":"UNAUTHORIZED","message":"请先登录"}}',
        {
          status: 401,
          headers: { 'content-type': 'application/json' },
        },
      ),
    )
    const error = await pending.catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(ApiError)
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('换人登录时中断重新生成恢复码的请求', () => {
  it('换另一个人登录成功时中断还没回来的重新生成请求', async () => {
    let capturedSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined
        return abortableResponse(path, init)
      }),
    )
    beginAuthSession('alice')

    const pending = apiFetch<{ recoveryCodes: string[] }>(
      '/api/auth/recovery-codes',
      { method: 'POST' },
      { abortOnSignOut: false },
    )
    expect(capturedSignal?.aborted).toBe(false)
    beginAuthSession('bob')
    expect(capturedSignal?.aborted).toBe(true)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('同一个人重新登录不中断，用户名按服务器规则去空格转小写比较', async () => {
    let capturedSignal: AbortSignal | undefined
    let resolveResponse!: (value: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn((_path: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined
        return new Promise<Response>((resolve, reject) => {
          resolveResponse = resolve
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          )
        })
      }),
    )
    beginAuthSession(' Alice ')

    const pending = apiFetch<{ recoveryCodes: string[] }>(
      '/api/auth/recovery-codes',
      { method: 'POST' },
      { abortOnSignOut: false },
    )
    expect(capturedSignal?.aborted).toBe(false)
    endAuthSession()
    expect(capturedSignal?.aborted).toBe(false)
    beginAuthSession('aLiCe')
    expect(capturedSignal?.aborted).toBe(false)

    resolveResponse(
      new Response(JSON.stringify({ recoveryCodes: ['AAAA-BBBB'] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    await expect(pending).resolves.toEqual({
      recoveryCodes: ['AAAA-BBBB'],
    })
  })

  it('退出后在登录页还没有人登录时继续等，回应到了照常返回', async () => {
    let capturedSignal: AbortSignal | undefined
    let resolveResponse!: (value: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn((_path: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined
        return new Promise<Response>((resolve, reject) => {
          resolveResponse = resolve
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          )
        })
      }),
    )
    beginAuthSession('alice')

    const pending = apiFetch<{ recoveryCodes: string[] }>(
      '/api/auth/recovery-codes',
      { method: 'POST' },
      { abortOnSignOut: false },
    )
    endAuthSession()
    expect(capturedSignal?.aborted).toBe(false)

    resolveResponse(
      new Response(JSON.stringify({ recoveryCodes: ['CCCC-DDDD'] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    await expect(pending).resolves.toEqual({
      recoveryCodes: ['CCCC-DDDD'],
    })
  })
})

describe('可选超时', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('传了 timeoutMs：到时间中断请求并抛出 NetworkError，不是取消错误', async () => {
    vi.useFakeTimers()
    let capturedSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined
        return abortableResponse(path, init)
      }),
    )
    const outcome = apiFetch<{ ok: boolean }>(
      '/api/categories',
      undefined,
      { timeoutMs: 1000 },
    ).then(
      () => null,
      (error: unknown) => error,
    )
    expect(capturedSignal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(999)
    expect(capturedSignal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(capturedSignal?.aborted).toBe(true)
    const error = await outcome
    expect(error).toBeInstanceOf(NetworkError)
  })

  it('不传 timeoutMs 就没有超时，久等也不中断', async () => {
    vi.useFakeTimers()
    let capturedSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined
        return abortableResponse(path, init)
      }),
    )
    let settled = false
    void apiFetch<{ ok: boolean }>('/api/prefs').then(
      () => {
        settled = true
      },
      () => {
        settled = true
      },
    )
    await vi.advanceTimersByTimeAsync(120000)
    expect(capturedSignal?.aborted).toBe(false)
    expect(settled).toBe(false)
  })

  it('分类的四个接口都按 20 秒超时', async () => {
    vi.useFakeTimers()
    const calls: Array<() => Promise<unknown>> = [
      () => api.listCategories(),
      () => api.createCategory({ name: '兼职', color: 'sky' }),
      () => api.updateCategory('cat-1', { name: '副业' }),
      () => api.deleteCategory('cat-1'),
    ]
    for (const call of calls) {
      let capturedSignal: AbortSignal | undefined
      vi.stubGlobal(
        'fetch',
        vi.fn((path: string, init?: RequestInit) => {
          capturedSignal = init?.signal ?? undefined
          return abortableResponse(path, init)
        }),
      )
      const outcome = call().then(
        () => null,
        (error: unknown) => error,
      )
      expect(capturedSignal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(19999)
      expect(capturedSignal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(capturedSignal?.aborted).toBe(true)
      expect(await outcome).toBeInstanceOf(NetworkError)
      vi.unstubAllGlobals()
    }
  })

  it('重新生成恢复码不带超时，不会被定时器中断', async () => {
    vi.useFakeTimers()
    let capturedSignal: AbortSignal | undefined
    let resolveResponse!: (value: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn((_path: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined
        return new Promise<Response>((resolve, reject) => {
          resolveResponse = resolve
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          )
        })
      }),
    )
    const pending = api.regenerateRecoveryCodes({
      currentPassword: 'current-password-123',
    })
    await vi.advanceTimersByTimeAsync(120000)
    expect(capturedSignal?.aborted).toBe(false)
    resolveResponse(
      new Response(JSON.stringify({ recoveryCodes: ['AAAA-BBBB'] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    await expect(pending).resolves.toEqual({
      recoveryCodes: ['AAAA-BBBB'],
    })
  })
})
