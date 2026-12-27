// 定时 Worker 入口：每分钟收一次 ClawBot 消息；普通网页请求一律 404。
// 不引入网站的 Hono app，不读请求参数，不碰数据库和密钥。
import { nowMs } from './platform/clock.ts'
import { createDb } from './platform/db.ts'
import {
  getAssistantConfig,
  getEncryptionKey,
} from './platform/secrets.ts'
import { runPollClawbot } from './jobs/pollClawbot.ts'

export async function scheduled(
  controller: ScheduledController,
  env: Env,
  ctx?: ExecutionContext,
): Promise<void> {
  void ctx
  const scheduledTime = controller.scheduledTime
  await runPollClawbot({
    key: getEncryptionKey(env),
    assistant: getAssistantConfig(env) !== null,
    getDb: () => createDb(env),
    fetch: (input, init) => globalThis.fetch(input, init),
    now: () =>
      typeof scheduledTime === 'number' && Number.isFinite(scheduledTime)
        ? scheduledTime
        : nowMs(),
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
