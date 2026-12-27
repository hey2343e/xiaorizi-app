// 推送适配器共用的最小 HTTP 工具：只读 256KB、不跟随跳转、每个请求都有硬超时。
// 不把请求地址、响应原文或抛出的异常交给调用者，避免密钥从错误里漏出去。

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>

export interface HttpDeps {
  fetch: FetchLike
  now: () => number
}

export const MAX_RESPONSE_BYTES = 256 * 1024

export type RawResponseResult =
  | { kind: 'response'; status: number; text: string }
  | { kind: 'failure'; reason: 'timeout' | 'network' | 'tooLarge' | 'invalidJson' }

async function readLimitedTextFromReader(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; reason: 'tooLarge' | 'invalidJson' }> {
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        try {
          await reader.cancel()
        } catch {
          // 取消失败也不影响结果
        }
        return { ok: false, reason: 'tooLarge' }
      }
      chunks.push(value)
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // 已被取消时 release 可能报错，忽略
    }
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return { ok: true, text }
  } catch {
    return { ok: false, reason: 'invalidJson' }
  }
}

/**
 * 发一个请求，不跟随跳转；默认只对 2xx 读取最多 256KB 正文。
 * 传了 read4xxBody 时，4xx（429 除外）也读正文，方便从错误正文里识别
 * 明确的原因；4xx 正文读不出来（过大或编码不对）按空正文处理，由调用方
 * 归到原来的 HTTP 错误。网络错误、超时、2xx 正文过大、编码不对都返回失败；
 * 不抛异常。
 *
 * 超时是硬上限：即使对方不理会 AbortSignal，或者正文一直读不完，到点也
 * 立即返回 timeout；到点以后才来的回应一律不算数。
 */
export async function requestRaw(
  fetchFn: FetchLike,
  options: {
    url: string
    method: 'GET' | 'POST'
    headers: Record<string, string>
    body?: string
    timeoutMs: number
    /** 是否连 4xx（429 除外）的正文也读；默认不读。 */
    read4xxBody?: boolean
    /** 是否所有状态码的正文都读（例如要靠正文判断 queued）；默认不读。 */
    readAllBody?: boolean
    /** 正文最多读多少字节；默认 MAX_RESPONSE_BYTES。 */
    maxResponseBytes?: number
  },
): Promise<RawResponseResult> {
  const controller = new AbortController()
  let timedOut = false
  let readerToCancel: ReadableStreamDefaultReader<Uint8Array> | null = null
  let timerId: ReturnType<typeof setTimeout> | undefined

  const timeoutPromise = new Promise<RawResponseResult>((resolve) => {
    timerId = setTimeout(() => {
      timedOut = true
      try {
        controller.abort()
      } catch {
        // 忽略
      }
      if (readerToCancel) {
        readerToCancel.cancel().catch(() => undefined)
      }
      resolve({ kind: 'failure', reason: 'timeout' })
    }, options.timeoutMs)
  })

  const workPromise = (async (): Promise<RawResponseResult> => {
    try {
      const init: RequestInit = {
        method: options.method,
        headers: options.headers,
        redirect: 'manual',
        signal: controller.signal,
      }
      if (options.body !== undefined) init.body = options.body
      const response = await fetchFn(options.url, init)
      if (timedOut) {
        response.body?.cancel().catch(() => undefined)
        return { kind: 'failure', reason: 'timeout' }
      }
      const isOk = response.status >= 200 && response.status < 300
      const read4xx =
        options.read4xxBody === true &&
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 429
      const readAll = options.readAllBody === true
      if (!isOk && !read4xx && !readAll) {
        // 不需要错误响应正文，顺手释放连接
        try {
          await response.body?.cancel()
        } catch {
          // 忽略
        }
        if (timedOut) return { kind: 'failure', reason: 'timeout' }
        return { kind: 'response', status: response.status, text: '' }
      }
      if (!response.body) {
        if (timedOut) return { kind: 'failure', reason: 'timeout' }
        return { kind: 'response', status: response.status, text: '' }
      }
      const reader = response.body.getReader()
      readerToCancel = reader
      const read = await readLimitedTextFromReader(
        reader,
        options.maxResponseBytes ?? MAX_RESPONSE_BYTES,
      )
      readerToCancel = null
      if (timedOut) return { kind: 'failure', reason: 'timeout' }
      if (!read.ok) {
        if (read4xx && !readAll) {
          // 4xx 的正文只是用来分原因，读不出来时不改变 HTTP 错误本身。
          return { kind: 'response', status: response.status, text: '' }
        }
        return { kind: 'failure', reason: read.reason }
      }
      return { kind: 'response', status: response.status, text: read.text }
    } catch {
      if (timedOut) return { kind: 'failure', reason: 'timeout' }
      return { kind: 'failure', reason: 'network' }
    }
  })()

  try {
    const result = await Promise.race([workPromise, timeoutPromise])
    if (timedOut) return { kind: 'failure', reason: 'timeout' }
    return result
  } finally {
    if (timerId !== undefined) clearTimeout(timerId)
  }
}
