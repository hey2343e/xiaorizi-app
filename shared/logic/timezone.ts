// 按时区换算当地日期、钟点和「当地某天某点」对应的时刻。
// 全项目只写这一份：定时任务的夜里判断、快满一天提醒、以后的本地提醒都用它。
// 夏令时规则：没有的钟点往后挪一小时；有两遍的钟点取第一遍。

export const DEFAULT_TIME_ZONE = 'Asia/Shanghai'

const MS_PER_SECOND = 1000
const MS_PER_MINUTE = 60 * MS_PER_SECOND
const MS_PER_HOUR = 60 * MS_PER_MINUTE

interface FormatterParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

export interface LocalDateTime {
  /** 当地日期 YYYY-MM-DD */
  date: string
  /** 当地钟点 HH:mm */
  time: string
  hour: number
  minute: number
}

const formatterCache = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone)
  if (cached) return cached
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  // 时区数量有限，缓存别无限长。
  if (formatterCache.size > 200) formatterCache.clear()
  formatterCache.set(timeZone, formatter)
  return formatter
}

/** 严格判断是不是 Intl 认识的 IANA 时区名字。 */
export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value.length === 0 || value.length > 100 || value.trim() !== value) {
    return false
  }
  // 只收 IANA 名字，不收 +08:00 这类偏移写法。
  if (/^[+-]/.test(value)) return false
  try {
    formatterFor(value)
    return true
  } catch {
    return false
  }
}

function formatterParts(instantMs: number, timeZone: string): FormatterParts {
  const parts = formatterFor(timeZone).formatToParts(new Date(instantMs))
  const values: Record<string, string> = {}
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = part.value
  }
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second ?? '0'),
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function dateString(parts: { year: number; month: number; day: number }): string {
  return `${String(parts.year).padStart(4, '0')}-${pad2(parts.month)}-${pad2(parts.day)}`
}

function timeString(parts: { hour: number; minute: number }): string {
  return `${pad2(parts.hour)}:${pad2(parts.minute)}`
}

/** 某一刻在该时区的当地日期、钟点。 */
export function zonedLocalDateTime(
  instantMs: number,
  timeZone: string,
): LocalDateTime {
  const parts = formatterParts(instantMs, timeZone)
  return {
    date: dateString(parts),
    time: timeString(parts),
    hour: parts.hour,
    minute: parts.minute,
  }
}

/** 当地哪一天（YYYY-MM-DD）。 */
export function zonedLocalDate(instantMs: number, timeZone: string): string {
  return zonedLocalDateTime(instantMs, timeZone).date
}

/** 当地几点几分（HH:mm）。 */
export function zonedLocalTime(instantMs: number, timeZone: string): string {
  return zonedLocalDateTime(instantMs, timeZone).time
}

/** 当地当天过了多少分钟（0..1439）。 */
export function zonedMinutesOfDay(instantMs: number, timeZone: string): number {
  const parts = formatterParts(instantMs, timeZone)
  return parts.hour * 60 + parts.minute
}

function offsetMsAt(instantMs: number, timeZone: string): number {
  const truncated = Math.floor(instantMs / MS_PER_SECOND) * MS_PER_SECOND
  const parts = formatterParts(truncated, timeZone)
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  )
  return asUtc - truncated
}

function parseLocalDate(raw: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null
  }
  return { year, month, day }
}

function parseLocalTime(raw: string): { hour: number; minute: number } | null {
  const match = /^(\d{2}):(\d{2})$/.exec(raw)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return null
  return { hour, minute }
}

function matchesParts(
  instantMs: number,
  timeZone: string,
  target: FormatterParts,
): boolean {
  const parts = formatterParts(instantMs, timeZone)
  return (
    parts.year === target.year &&
    parts.month === target.month &&
    parts.day === target.day &&
    parts.hour === target.hour &&
    parts.minute === target.minute
  )
}

function resolveWallClock(
  target: FormatterParts,
  timeZone: string,
  depth: number,
): number {
  const wallUtc = Date.UTC(
    target.year,
    target.month - 1,
    target.day,
    target.hour,
    target.minute,
    0,
    0,
  )
  const offsets = new Set<number>()
  for (const deltaHours of [-48, -24, 0, 24, 48]) {
    offsets.add(offsetMsAt(wallUtc + deltaHours * MS_PER_HOUR, timeZone))
  }
  const candidates: number[] = []
  for (const offset of offsets) {
    const instant = wallUtc - offset
    if (matchesParts(instant, timeZone, target)) candidates.push(instant)
  }
  if (candidates.length > 0) {
    // 夏令时倒回去时同一个钟点有两次：取第一遍（更早的那一刻）。
    candidates.sort((a, b) => a - b)
    return candidates[0]
  }
  // 夏令时往前走时跳过的钟点：往后挪一小时（按墙上时间算）。
  if (depth >= 4) return wallUtc
  const shifted = new Date(wallUtc + MS_PER_HOUR)
  return resolveWallClock(
    {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: shifted.getUTCHours(),
      minute: shifted.getUTCMinutes(),
      second: 0,
    },
    timeZone,
    depth + 1,
  )
}

/** 当地某天某点（YYYY-MM-DD + HH:mm）对应的 UTC 时刻（毫秒）。 */
export function zonedDateTimeToInstant(
  date: string,
  time: string,
  timeZone: string,
): number {
  const parsedDate = parseLocalDate(date)
  const parsedTime = parseLocalTime(time)
  if (!parsedDate || !parsedTime) return Number.NaN
  return resolveWallClock(
    {
      year: parsedDate.year,
      month: parsedDate.month,
      day: parsedDate.day,
      hour: parsedTime.hour,
      minute: parsedTime.minute,
      second: 0,
    },
    timeZone,
    0,
  )
}

/** 把当地日历日期往前或往后挪几天（只按日历算，不碰时区）。 */
export function shiftLocalDate(date: string, days: number): string {
  const parsed = parseLocalDate(date)
  if (!parsed) return date
  const shifted = new Date(
    Date.UTC(parsed.year, parsed.month - 1, parsed.day + days),
  )
  return dateString({
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  })
}

/** 当前设备（手机）的时区；拿不到或不是合法时区返回 null。 */
export function deviceTimeZone(): string | null {
  try {
    const value = Intl.DateTimeFormat().resolvedOptions().timeZone
    return isValidTimeZone(value) ? value : null
  } catch {
    return null
  }
}
