import { v7 as uuidv7 } from 'uuid'
import { nowMs } from './clock.ts'

let lastMs = -1
let sequence = 0

function randomSequence(): number {
  const bytes = new Uint8Array(4)
  crypto.getRandomValues(bytes)
  return (
    (((bytes[0] & 0x7f) << 24) |
      (bytes[1] << 16) |
      (bytes[2] << 8) |
      bytes[3]) >>>
    0
  )
}

/** 生成按时间有序的 UUIDv7；时间来自 clock，同一毫秒内递增保证顺序。 */
export function newUuidV7(): string {
  const msecs = nowMs()
  if (msecs > lastMs) {
    lastMs = msecs
    sequence = randomSequence()
  } else {
    sequence = (sequence + 1) >>> 0
  }
  return uuidv7({ msecs: lastMs, seq: sequence })
}

/** 测试之间重置内部序列。 */
export function resetUuidV7State(): void {
  lastMs = -1
  sequence = 0
}
