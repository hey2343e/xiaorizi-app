// 一次定时运行里所有对外请求共用的额度（免费版上限 50，留出余量用 45）。
// 提醒先用，剩下的交给收消息；额度用完就不再真的发请求。
import type { FetchLike } from '../services/push/http.ts'

export const CRON_MAX_EXTERNAL_REQUESTS = 45

export class RequestBudget {
  private used = 0
  readonly max: number

  constructor(max: number = CRON_MAX_EXTERNAL_REQUESTS) {
    this.max = max
  }

  get remaining(): number {
    return Math.max(0, this.max - this.used)
  }

  take(): boolean {
    if (this.used >= this.max) return false
    this.used += 1
    return true
  }

  /** 把真实 fetch 包一层；额度用完时返回一个失败响应，不发到外面。 */
  wrap(fetchImpl: FetchLike): FetchLike {
    return async (input, init) => {
      if (!this.take()) {
        return new Response('', { status: 503 })
      }
      return fetchImpl(input, init)
    }
  }
}
