// 定时 Worker 入口：每分钟先发日程提醒和每日汇总，再收 ClawBot 消息；
// 普通网页请求一律 404。
// 不引入网站的 Hono app，不读请求参数，不碰数据库和密钥。
import { nowMs } from './platform/clock.ts'
import { createDb } from './platform/db.ts'
import {
  getAssistantConfig,
  getEncryptionKey,
} from './platform/secrets.ts'
import { runPollClawbot } from './jobs/pollClawbot.ts'
import { runReminderJob } from './jobs/reminders.ts'
import { RequestBudget } from './jobs/requestBudget.ts'
import type { FetchLike } from './services/push/http.ts'

export async function scheduled(
  controller: ScheduledController,
  env: Env,
  ctx?: ExecutionContext,
): Promise<void> {
  void ctx
  const scheduledTime = controller.scheduledTime
  const key = getEncryptionKey(env)
  if (!key) {
    console.log('cron not configured')
    return
  }
  const assistant = getAssistantConfig(env)
  const assistantBinding = env.ASSISTANT
  // 只有网址和密钥都配好时才用服务绑定；缺一个照旧当成没配。
  const assistantFetch: FetchLike | undefined =
    assistant !== null && assistantBinding
      ? (input, init) => assistantBinding.fetch(input, init)
      : undefined
  const budget = new RequestBudget()
  const currentTime = (): number =>
    typeof scheduledTime === 'number' && Number.isFinite(scheduledTime)
      ? scheduledTime
      : nowMs()
  const fetchImpl = (input: RequestInfo | URL, init?: RequestInit) =>
    globalThis.fetch(input, init)
  // 提醒这一段出错不影响收消息，一个人出错不影响别人。
  try {
    await runReminderJob({
      key,
      assistant,
      assistantFetch,
      getDb: () => createDb(env),
      fetch: fetchImpl,
      now: currentTime,
      budget,
    })
  } catch {
    console.log('cron remind error')
  }
  await runPollClawbot({
    key,
    assistant: assistant !== null,
    getDb: () => createDb(env),
    fetch: fetchImpl,
    now: currentTime,
    budget,
  })
}

export async function fetch(
  request?: Request,
  env?: Env,
  ctx?: ExecutionContext,
): Promise<Response> {
  void request
  void env
  void ctx
  return new Response('Not Found', { status: 404 })
}

export default { scheduled, fetch }
