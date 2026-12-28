import { describe, expect, it } from 'vitest'
import {
  CLAWBOT_NEAR_DAY_AFTER_MS,
  CLAWBOT_NEAR_DAY_UNTIL_MS,
  isLocalNight,
  shouldSendNearDayNudge,
} from './clawbotNudge.ts'
import { zonedDateTimeToInstant } from './timezone.ts'

function at(tz: string, date: string, time: string): number {
  return zonedDateTimeToInstant(date, time, tz)
}

describe('快满一天提醒时刻', () => {
  const tz = 'Asia/Shanghai'
  const cases = [
    ['02:30', '22:30', '2026-12-15', '2026-12-15'],
    ['03:10', '22:50', '2026-12-15', '2026-12-15'],
    ['12:00', '08:00', '2026-12-15', '2026-12-16'],
    ['23:30', '19:30', '2026-12-15', '2026-12-16'],
  ] as const
  for (const [spokeTime, remindTime, spokeDate, remindDate] of cases) {
    it(`当地 ${spokeTime} 说话，${remindTime} 提醒`, () => {
      const spoke = at(tz, spokeDate, spokeTime)
      const earlier = at(tz, remindDate, remindTime) - 60_000
      const due = at(tz, remindDate, remindTime)
      expect(
        shouldSendNearDayNudge({
          lastSpokeAt: spoke,
          now: earlier,
          timeZone: tz,
        }),
      ).toBe(false)
      expect(
        shouldSendNearDayNudge({
          lastSpokeAt: spoke,
          now: due,
          timeZone: tz,
        }),
      ).toBe(true)
      // 满 24 小时以后不发
      expect(
        shouldSendNearDayNudge({
          lastSpokeAt: spoke,
          now: due + 5 * 60 * 60_000,
          timeZone: tz,
        }),
      ).toBe(false)
    })
  }

  it('夜里 23:00 到 8:00 不发；22:50-23:00 提前发', () => {
    const spoke = at(tz, '2026-12-15', '03:10')
    expect(
      shouldSendNearDayNudge({
        lastSpokeAt: spoke,
        now: at(tz, '2026-12-15', '22:49'),
        timeZone: tz,
      }),
    ).toBe(false)
    expect(
      shouldSendNearDayNudge({
        lastSpokeAt: spoke,
        now: at(tz, '2026-12-15', '22:50'),
        timeZone: tz,
      }),
    ).toBe(true)
    expect(
      shouldSendNearDayNudge({
        lastSpokeAt: spoke,
        now: at(tz, '2026-12-15', '22:59'),
        timeZone: tz,
      }),
    ).toBe(true)
    expect(
      shouldSendNearDayNudge({
        lastSpokeAt: spoke,
        now: at(tz, '2026-12-15', '23:00'),
        timeZone: tz,
      }),
    ).toBe(false)
    expect(
      shouldSendNearDayNudge({
        lastSpokeAt: spoke,
        now: at(tz, '2026-12-16', '08:00'),
        timeZone: tz,
      }),
    ).toBe(false)
    expect(isLocalNight(at(tz, '2026-12-15', '23:00'), tz)).toBe(true)
    expect(isLocalNight(at(tz, '2026-12-16', '07:59'), tz)).toBe(true)
    expect(isLocalNight(at(tz, '2026-12-16', '08:00'), tz)).toBe(false)
  })

  it('夜里才变成要提醒：早上 8 点还不到 24 小时就 8 点发，否则不发', () => {
    const almost = at(tz, '2026-12-15', '11:00')
    // 20 小时后是 07:00（夜里），夜里没发成，08:00 时还差 21 小时
    expect(
      shouldSendNearDayNudge({
        lastSpokeAt: almost,
        now: at(tz, '2026-12-16', '08:00'),
        timeZone: tz,
      }),
    ).toBe(true)
    const exactly24 = at(tz, '2026-12-15', '08:00')
    expect(
      shouldSendNearDayNudge({
        lastSpokeAt: exactly24,
        now: at(tz, '2026-12-16', '08:00'),
        timeZone: tz,
      }),
    ).toBe(false)
  })

  it('洛杉矶夏令时换表、半小时时区都按当地时间算', () => {
    const la = 'America/Los_Angeles'
    // 2026-03-07 12:00 PST 说话，20 小时后换表，当地是 2026-03-08 09:00 PDT
    const spoke = at(la, '2026-03-07', '12:00')
    expect(
      shouldSendNearDayNudge({
        lastSpokeAt: spoke,
        now: at(la, '2026-03-08', '08:59'),
        timeZone: la,
      }),
    ).toBe(false)
    expect(
      shouldSendNearDayNudge({
        lastSpokeAt: spoke,
        now: at(la, '2026-03-08', '09:00'),
        timeZone: la,
      }),
    ).toBe(true)

    // 23:10 落在夜里，提前到当地 22:50；换表日 02:30 说话也一样
    const kolkata = 'Asia/Kolkata'
    const spokeKol = at(kolkata, '2026-12-15', '03:10')
    expect(
      shouldSendNearDayNudge({
        lastSpokeAt: spokeKol,
        now: at(kolkata, '2026-12-15', '22:50'),
        timeZone: kolkata,
      }),
    ).toBe(true)
    const nightDue = at(kolkata, '2026-12-15', '03:10')
    expect(nightDue + CLAWBOT_NEAR_DAY_AFTER_MS).toBeLessThan(
      nightDue + CLAWBOT_NEAR_DAY_UNTIL_MS,
    )
  })
})
