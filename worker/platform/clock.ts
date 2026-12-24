export type Clock = () => number

let currentClock: Clock = () => Date.now()

/** 替换当前时间来源（测试用），传回毫秒时间戳。 */
export function setClock(clock: Clock): void {
  currentClock = clock
}

export function resetClock(): void {
  currentClock = () => Date.now()
}

export function nowMs(): number {
  return currentClock()
}

export function now(): Date {
  return new Date(nowMs())
}

/** 当前 UTC 时刻的 ISO 8601 字符串。 */
export function nowIso(): string {
  return now().toISOString()
}
