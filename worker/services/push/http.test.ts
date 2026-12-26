import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestRaw, type FetchLike } from './http.ts'

const OPTIONS = {
  url: 'https://fake.test/push',
  method: 'POST' as const,
  headers: { 'Content-Type': 'application/json' },
  body: '{"a":1}',
  timeoutMs: 500,
}

afterEach(() => {
  vi.useRealTimers()
})

describe('requestRaw 硬超时', () => {
  it('对方不理会取消信号、永不回应，到点也返回 timeout', async () => {
    const fetchFn: FetchLike = () => new Promise<Response>(() => {})
    vi.useFakeTimers()
    const promise = requestRaw(fetchFn, OPTIONS)
    await vi.advanceTimersByTimeAsync(500)
    await expect(promise).resolves.toEqual({
      kind: 'failure',
      reason: 'timeout',
    })
  })

  it('回应到了但正文一直不给完，到点也返回 timeout', async () => {
    const neverEnding = new ReadableStream<Uint8Array>({
      start() {
        // 不 enqueue、不 close：读一直挂着
      },
    })
    const fetchFn: FetchLike = async () =>
      new Response(neverEnding, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    vi.useFakeTimers()
    const promise = requestRaw(fetchFn, OPTIONS)
    await vi.advanceTimersByTimeAsync(500)
    await expect(promise).resolves.toEqual({
      kind: 'failure',
      reason: 'timeout',
    })
  })

  it('到点以后才来的回应不算数', async () => {
    let resolvedLate = false
    const fetchFn: FetchLike = () =>
      new Promise<Response>((resolve) => {
        setTimeout(() => {
          resolvedLate = true
          resolve(
            new Response('{"ok":true}', {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          )
        }, 1000)
      })
    vi.useFakeTimers()
    const promise = requestRaw(fetchFn, OPTIONS)
    await vi.advanceTimersByTimeAsync(500)
    await expect(promise).resolves.toEqual({
      kind: 'failure',
      reason: 'timeout',
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(resolvedLate).toBe(true)
  })

  it('没超时的正常回应照常用', async () => {
    const fetchFn: FetchLike = async () =>
      new Response('{"ok":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    await expect(requestRaw(fetchFn, OPTIONS)).resolves.toEqual({
      kind: 'response',
      status: 200,
      text: '{"ok":true}',
    })
  })
})
