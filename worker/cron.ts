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
import { runBackupJob, type BackupKv } from './jobs/backup.ts'
import { RequestBudget } from './jobs/requestBudget.ts'
import type { FetchLike } from './services/push/http.ts'
import { DEFAULT_TIME_ZONE, zonedLocalDateTime } from '../shared/logic/timezone.ts'

export interface ScheduledHooks {
  /** 测试用：回传整个 scheduled（提醒 + 收消息 + 备份）的同步 CPU 耗时。 */
  onCpu?: (ms: number) => void
}

interface CpuMeter {
  pause: () => void
  resume: () => void
  add: (ms: number) => void
  elapsed: () => number
}

function createCpuMeter(): CpuMeter {
  let total = 0
  let mark = performance.now()
  let running = true
  const pause = (): void => {
    if (!running) return
    total += performance.now() - mark
    running = false
  }
  const resume = (): void => {
    if (running) return
    mark = performance.now()
    running = true
  }
  return {
    pause,
    resume,
    add: (ms) => {
      if (Number.isFinite(ms) && ms > 0) total += ms
    },
    elapsed: () => {
      pause()
      return total
    },
  }
}

function backupKvFromBinding(binding: KVNamespace): BackupKv {
  return {
    get: (key) => binding.get(key),
    put: (key, value, metadata) =>
      binding.put(
        key,
        value,
        metadata === undefined ? undefined : { metadata },
      ),
    delete: (key) => binding.delete(key),
    listKeys: async (prefix) => {
      const names: string[] = []
      let cursor: string | undefined
      while (true) {
        const page = await binding.list(
          cursor === undefined ? { prefix } : { prefix, cursor },
        )
        for (const key of page.keys) names.push(key.name)
        if (page.list_complete) break
        cursor = page.cursor
      }
      return names
    },
  }
}

export async function scheduled(
  controller: ScheduledController,
  env: Env,
  ctx?: ExecutionContext,
  hooks?: ScheduledHooks,
): Promise<void> {
  void ctx
  const scheduledTime = controller.scheduledTime
  const cpuMeter = hooks?.onCpu ? createCpuMeter() : null
  try {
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
    let sentSomething = false
    try {
      let reminderCpu = 0
      const runReminders = () =>
        runReminderJob({
          key,
          assistant,
          assistantFetch,
          getDb: () => createDb(env),
          fetch: fetchImpl,
          now: currentTime,
          budget,
          ...(cpuMeter
            ? {
                onCpu: (ms: number) => {
                  reminderCpu = ms
                },
              }
            : {}),
        })
      const reminderStats = cpuMeter
        ? await (async () => {
            cpuMeter.pause()
            try {
              return await runReminders()
            } finally {
              cpuMeter.resume()
              cpuMeter.add(reminderCpu)
            }
          })()
        : await runReminders()
      if (
        reminderStats.due > 0 ||
        reminderStats.sent > 0 ||
        reminderStats.failed > 0
      ) {
        sentSomething = true
      }
    } catch {
      console.log('cron remind error')
    }
    // 收消息本身不算「发过东西」；自动回一句或发提醒时记下来，这一分钟让给下一次。
    let pollSent = false
    const pollFetch: FetchLike = async (input, init) => {
      if (!input.includes('/ilink/bot/getupdates')) {
        pollSent = true
      }
      if (!cpuMeter) return fetchImpl(input, init)
      cpuMeter.pause()
      try {
        return await fetchImpl(input, init)
      } finally {
        cpuMeter.resume()
      }
    }
    await runPollClawbot({
      key,
      assistant: assistant !== null,
      getDb: () => createDb(env),
      fetch: pollFetch,
      now: currentTime,
      budget,
    })
    if (sentSomething || pollSent) {
      // 03:00 到 04:00 之间先把这一分钟让给提醒和收消息；
      // 04:00 还没做成的就不再让，照做备份。
      const local = zonedLocalDateTime(currentTime(), DEFAULT_TIME_ZONE)
      const minutes = local.hour * 60 + local.minute
      if (minutes < 4 * 60) return
    }
    // 备份出错不影响提醒和收消息；没绑 KV 时 runBackupJob 只写一行日志。
    try {
      let backupCpu = 0
      const runBackup = () =>
        runBackupJob({
          kv: env.BACKUP ? backupKvFromBinding(env.BACKUP) : null,
          getDb: () => createDb(env),
          now: currentTime,
          key,
          fetch: budget.wrap(fetchImpl),
          assistant,
          assistantFetch:
            assistantFetch !== undefined
              ? budget.wrap(assistantFetch)
              : undefined,
          budget,
          ...(cpuMeter
            ? {
                onCpu: (ms: number) => {
                  backupCpu = ms
                },
              }
            : {}),
        })
      if (cpuMeter) {
        cpuMeter.pause()
        try {
          await runBackup()
        } finally {
          cpuMeter.resume()
          cpuMeter.add(backupCpu)
        }
      } else {
        await runBackup()
      }
    } catch {
      console.log('backup error')
    }
  } finally {
    if (cpuMeter && hooks?.onCpu) hooks.onCpu(cpuMeter.elapsed())
  }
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
