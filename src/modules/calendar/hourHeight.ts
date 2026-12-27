/**
 * 日视图、周视图共用的钟点高度档位，只记在这台设备上。
 * 只收设计窗口给的 HOUR_HEIGHTS；坏值、没存过都回到默认那一档。
 */
import {
  DEFAULT_HOUR_HEIGHT,
  HOUR_HEIGHTS,
} from '../../design/assets/dayTimeline'

export const HOUR_HEIGHT_KEY = 'xiaorizi.dayHour'

/** 解析存着的钟点高度：只认五档里的数，其他都回默认。 */
export function parseHourHeight(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value)
  return (HOUR_HEIGHTS as readonly number[]).includes(number)
    ? number
    : DEFAULT_HOUR_HEIGHT
}

export function loadHourHeight(): number {
  try {
    return parseHourHeight(localStorage.getItem(HOUR_HEIGHT_KEY))
  } catch {
    return DEFAULT_HOUR_HEIGHT
  }
}

export function saveHourHeight(hour: number): void {
  try {
    localStorage.setItem(HOUR_HEIGHT_KEY, String(parseHourHeight(hour)))
  } catch {
    // 存不了就只影响这台设备下次打开的档位，不报错
  }
}
