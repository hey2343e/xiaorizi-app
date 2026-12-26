import { describe, expect, it } from 'vitest'
import {
  CLAWBOT_WINDOW,
  getClawbotWindow,
  type ClawbotWindowInput,
} from './clawbotWindow.ts'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const NOW = Date.UTC(2026, 11, 15, 12, 0, 0)
const BOUND_AT = NOW - 48 * HOUR
const SPOKE_AT = NOW - 1 * HOUR

function input(overrides: Partial<ClawbotWindowInput> = {}): ClawbotWindowInput {
  return {
    boundAt: BOUND_AT,
    lastSpokeAt: SPOKE_AT,
    sentSinceSpoke: 0,
    lastSendResult: 'sent',
    now: NOW,
    ...overrides,
  }
}

describe('ClawBot 还能不能发：限制数字集中在一起', () => {
  it('10 条、剩 2 条提示、20 小时、24 小时', () => {
    expect(CLAWBOT_WINDOW).toEqual({
      maxSendsPerHello: 10,
      nearLimitRemaining: 2,
      nearLimitMs: 20 * HOUR,
      pauseAfterMs: 24 * HOUR,
    })
  })
})

describe('getClawbotWindow', () => {
  it('绑好以后没说过话：needHello', () => {
    expect(getClawbotWindow(input({ lastSpokeAt: null }))).toEqual({
      status: 'needHello',
    })
    // 绑定前说的话不算
    expect(
      getClawbotWindow(input({ lastSpokeAt: BOUND_AT - 1 })),
    ).toEqual({ status: 'needHello' })
  })

  it('上次发送要重新绑定：needRebind', () => {
    expect(
      getClawbotWindow(input({ lastSendResult: 'needRebind' })),
    ).toEqual({ status: 'needRebind' })
    expect(
      getClawbotWindow(
        input({
          lastSpokeAt: null,
          lastSendResult: 'needRebind',
          now: BOUND_AT - HOUR,
        }),
      ),
    ).toEqual({ status: 'needRebind' })
  })

  it('还能发：带剩下的条数，发 0 到 7 条是 ok', () => {
    expect(getClawbotWindow(input({ sentSinceSpoke: 0 }))).toEqual({
      status: 'ok',
      remaining: 10,
    })
    expect(getClawbotWindow(input({ sentSinceSpoke: 1 }))).toEqual({
      status: 'ok',
      remaining: 9,
    })
    expect(getClawbotWindow(input({ sentSinceSpoke: 7 }))).toEqual({
      status: 'ok',
      remaining: 3,
    })
  })

  it('剩 2 条以内：nearLimit，带剩几条', () => {
    expect(getClawbotWindow(input({ sentSinceSpoke: 8 }))).toEqual({
      status: 'nearLimit',
      remaining: 2,
      reason: 'limit',
    })
    expect(getClawbotWindow(input({ sentSinceSpoke: 9 }))).toEqual({
      status: 'nearLimit',
      remaining: 1,
      reason: 'limit',
    })
  })

  it('离最后一次说话超过 20 小时：nearLimit；正好 20 小时还不算', () => {
    expect(
      getClawbotWindow(
        input({ lastSpokeAt: NOW - 20 * HOUR, sentSinceSpoke: 0 }),
      ),
    ).toEqual({ status: 'ok', remaining: 10 })
    expect(
      getClawbotWindow(
        input({ lastSpokeAt: NOW - 20 * HOUR - 1, sentSinceSpoke: 0 }),
      ),
    ).toEqual({ status: 'nearLimit', remaining: 10, reason: 'time' })
    expect(
      getClawbotWindow(
        input({ lastSpokeAt: NOW - 21 * HOUR, sentSinceSpoke: 8 }),
      ),
    ).toEqual({ status: 'nearLimit', remaining: 2, reason: 'both' })
  })

  it('10 条用完：paused（条数用完）', () => {
    expect(getClawbotWindow(input({ sentSinceSpoke: 10 }))).toEqual({
      status: 'paused',
      reason: 'limit',
    })
    // 超过 10 也不算出负数
    expect(getClawbotWindow(input({ sentSinceSpoke: 99 }))).toEqual({
      status: 'paused',
      reason: 'limit',
    })
  })

  it('离最后一次说话满 24 小时：paused（太久没说话）；23 小时 59 分还在', () => {
    expect(
      getClawbotWindow(
        input({ lastSpokeAt: NOW - 24 * HOUR + 1, sentSinceSpoke: 0 }),
      ),
    ).toEqual({ status: 'nearLimit', remaining: 10, reason: 'time' })
    expect(
      getClawbotWindow(
        input({ lastSpokeAt: NOW - 24 * HOUR, sentSinceSpoke: 0 }),
      ),
    ).toEqual({ status: 'paused', reason: 'inactive' })
    expect(
      getClawbotWindow(
        input({ lastSpokeAt: NOW - 48 * HOUR, sentSinceSpoke: 0 }),
      ),
    ).toEqual({ status: 'paused', reason: 'inactive' })
  })

  it('上次返回 paused 以后还没说话：paused；再说过话就恢复', () => {
    expect(
      getClawbotWindow(
        input({
          lastSendResult: 'paused',
          lastSendAt: NOW - 30 * MINUTE,
          lastSpokeAt: NOW - 2 * HOUR,
          sentSinceSpoke: 3,
        }),
      ),
    ).toEqual({ status: 'paused', reason: 'previousPaused' })
    // 没有上次发送时间时，宁可先暂停
    expect(
      getClawbotWindow(
        input({
          lastSendResult: 'paused',
          lastSpokeAt: NOW - 2 * HOUR,
          sentSinceSpoke: 0,
        }),
      ),
    ).toEqual({ status: 'paused', reason: 'previousPaused' })
    // 说过话的时间晚于上次 paused 的时间：恢复，还能发
    expect(
      getClawbotWindow(
        input({
          lastSendResult: 'paused',
          lastSendAt: NOW - 2 * HOUR,
          lastSpokeAt: NOW - 1 * HOUR,
          sentSinceSpoke: 0,
        }),
      ),
    ).toEqual({ status: 'ok', remaining: 10 })
  })

  it('时间倒着走、最后说话时间在将来：不出现负数，也不一直能发', () => {
    expect(
      getClawbotWindow(
        input({ lastSpokeAt: NOW + MINUTE, sentSinceSpoke: 0 }),
      ),
    ).toEqual({ status: 'paused', reason: 'clock' })
    expect(
      getClawbotWindow(
        input({ now: BOUND_AT - MINUTE, sentSinceSpoke: 0 }),
      ),
    ).toEqual({ status: 'paused', reason: 'clock' })
    expect(
      getClawbotWindow(
        input({ now: NOW - 10 * HOUR, lastSpokeAt: NOW, sentSinceSpoke: 0 }),
      ),
    ).toEqual({ status: 'paused', reason: 'clock' })
    // 发送条数为负也不算出超过 10 条剩余
    expect(getClawbotWindow(input({ sentSinceSpoke: -5 }))).toEqual({
      status: 'ok',
      remaining: 10,
    })
  })
})
