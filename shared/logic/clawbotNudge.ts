// 快满一天提醒的时刻判断（纯函数）：离最后一次说话满 20 小时、不到 24 小时，
// 当地 23:00 到 8:00 不发；算出来的 20 小时落在夜里时，提前到当地 22:50-23:00 发；
// 夜里才变成要提醒的，早上 8 点还不到 24 小时就 8 点发，否则不发。
import {
  shiftLocalDate,
  zonedDateTimeToInstant,
  zonedLocalDateTime,
  zonedMinutesOfDay,
} from './timezone.ts'

const MS_PER_MINUTE = 60_000
const MS_PER_HOUR = 60 * MS_PER_MINUTE

export const CLAWBOT_NEAR_DAY_AFTER_MS = 20 * MS_PER_HOUR
export const CLAWBOT_NEAR_DAY_UNTIL_MS = 24 * MS_PER_HOUR

const NIGHT_START_MINUTES = 23 * 60
const NIGHT_END_MINUTES = 8 * 60

function isNightMinutes(minutes: number): boolean {
  return minutes >= NIGHT_START_MINUTES || minutes < NIGHT_END_MINUTES
}

export interface NearDayNudgeInput {
  /** 最后一次说话（毫秒时间戳） */
  lastSpokeAt: number
  /** 现在（毫秒时间戳） */
  now: number
  /** 手机所在地时区 */
  timeZone: string
}

/** 这一刻该不该发「快满一天」那句（不看开关、渠道状态和条数，那些由调用方判断）。 */
export function shouldSendNearDayNudge(input: NearDayNudgeInput): boolean {
  const { lastSpokeAt, now, timeZone } = input
  if (!Number.isFinite(lastSpokeAt) || !Number.isFinite(now)) return false
  if (now < lastSpokeAt) return false
  const dueAt = lastSpokeAt + CLAWBOT_NEAR_DAY_AFTER_MS
  const expireAt = lastSpokeAt + CLAWBOT_NEAR_DAY_UNTIL_MS
  if (now >= expireAt) return false

  if (now >= dueAt) {
    // 满 20 小时以后：当地 23:00 到 8:00 不发；8:00 起还不到 24 小时就发。
    return !isNightMinutes(zonedMinutesOfDay(now, timeZone))
  }

  // 还没到 20 小时：只有 20 小时正好落在夜里，才提前到当地 22:50-23:00。
  const due = zonedLocalDateTime(dueAt, timeZone)
  const dueMinutes = due.hour * 60 + due.minute
  if (!isNightMinutes(dueMinutes)) return false
  const nightDate =
    dueMinutes >= NIGHT_START_MINUTES
      ? due.date
      : shiftLocalDate(due.date, -1)
  const advanceStart = zonedDateTimeToInstant(nightDate, '22:50', timeZone)
  const advanceEnd = zonedDateTimeToInstant(nightDate, '23:00', timeZone)
  if (!Number.isFinite(advanceStart) || !Number.isFinite(advanceEnd)) {
    return false
  }
  return now >= advanceStart && now < advanceEnd
}

/** 当地 23:00 到 8:00 之间（夜里）。 */
export function isLocalNight(instantMs: number, timeZone: string): boolean {
  return isNightMinutes(zonedMinutesOfDay(instantMs, timeZone))
}
