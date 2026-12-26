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
      clockToleranceMs: 5 * MINUTE,
    })
  })
})

describe('getClawbotWindow', () => {
  it('绑好以后没说过话：needHello', () => {
    expect(getClawbotWindow(input({ lastSpokeAt: null }))).toEqual({
      status: 'needHello',
    })
    // 绑定前超过 5 分钟说的话不算
    expect(
      getClawbotWindow(
        input({ lastSpokeAt: BOUND_AT - 5 * MINUTE - 1 }),
      ),
    ).toEqual({ status: 'needHello' })
  })

  it('钟差在 5 分钟以内当成同一刻：绑定时慢几秒不算没说话，快几秒不算将来', () => {
    const boundRecently = NOW - 1 * MINUTE
    // 绑定后马上说话，微信的钟慢几秒
    expect(
      getClawbotWindow(
        input({
          boundAt: boundRecently,
          lastSpokeAt: boundRecently - 5 * 1000,
          sentSinceSpoke: 0,
        }),
      ),
    ).toEqual({ status: 'ok', remaining: 10 })
    // 比绑定早正好 5 分钟也当作绑定那一刻
    expect(
      getClawbotWindow(
        input({
          boundAt: boundRecently,
          lastSpokeAt: boundRecently - 5 * MINUTE,
          sentSinceSpoke: 0,
        }),
      ),
    ).toEqual({ status: 'ok', remaining: 10 })
    // 刚说完话，微信的钟快几秒
    expect(
      getClawbotWindow(
        input({ lastSpokeAt: NOW + 5 * 1000, sentSinceSpoke: 0 }),
      ),
    ).toEqual({ status: 'ok', remaining: 10 })
    // 将来正好 5 分钟以内也当作现在
    expect(
      getClawbotWindow(
        input({ lastSpokeAt: NOW + 5 * MINUTE, sentSinceSpoke: 0 }),
      ),
    ).toEqual({ status: 'ok', remaining: 10 })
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
    // 说话时间和上次发送相同不算再说过话
    expect(
      getClawbotWindow(
        input({
          lastSendResult: 'paused',
          lastSendAt: NOW - 30 * MINUTE,
          lastSpokeAt: NOW - 30 * MINUTE,
          sentSinceSpoke: 0,
        }),
      ),
    ).toEqual({ status: 'paused', reason: 'previousPaused' })
    // 这里不加钟差容差：只要晚于上次发送时间就算说过
    for (const delta of [1, 4 * MINUTE, 5 * MINUTE, 5 * MINUTE + 1]) {
      expect(
        getClawbotWindow(
          input({
            lastSendResult: 'paused',
            lastSendAt: NOW - 30 * MINUTE,
            lastSpokeAt: NOW - 30 * MINUTE + delta,
            sentSinceSpoke: 0,
          }),
        ),
        String(delta),
      ).toEqual({ status: 'ok', remaining: 10 })
    }
  })

  it('时间倒着走、最后说话时间在将来：不出现负数，也不一直能发', () => {
    expect(
      getClawbotWindow(
        input({
          lastSpokeAt: NOW + 5 * MINUTE + 1,
          sentSinceSpoke: 0,
        }),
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
