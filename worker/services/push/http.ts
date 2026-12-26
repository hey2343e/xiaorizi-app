// 推送适配器共用的最小 HTTP 工具：只读 256KB、不跟随跳转、每个请求都有超时。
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

async function readLimitedText(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; reason: 'tooLarge' | 'invalidJson' }> {
  if (!response.body) return { ok: true, text: '' }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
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
  },
): Promise<RawResponseResult> {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, options.timeoutMs)
  try {
    const init: RequestInit = {
      method: options.method,
      headers: options.headers,
      redirect: 'manual',
      signal: controller.signal,
    }
    if (options.body !== undefined) init.body = options.body
    const response = await fetchFn(options.url, init)
    const isOk = response.status >= 200 && response.status < 300
    const read4xx =
      options.read4xxBody === true &&
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 429
    if (!isOk && !read4xx) {
      // 不需要错误响应正文，顺手释放连接
      try {
        await response.body?.cancel()
      } catch {
        // 忽略
      }
      return { kind: 'response', status: response.status, text: '' }
    }
    const read = await readLimitedText(response, MAX_RESPONSE_BYTES)
    if (!read.ok) {
      if (read4xx) {
        // 4xx 的正文只是用来分原因，读不出来时不改变 HTTP 错误本身。
        return { kind: 'response', status: response.status, text: '' }
      }
      return { kind: 'failure', reason: read.reason }
    }
    return { kind: 'response', status: response.status, text: read.text }
  } catch {
    return { kind: 'failure', reason: timedOut ? 'timeout' : 'network' }
  } finally {
    clearTimeout(timer)
  }
}
