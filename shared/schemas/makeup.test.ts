import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MAKEUP,
  MAKEUP_TASK_OPEN,
  effectiveMakeupEvery,
  makeupClaimSchema,
  makeupSchema,
  parseMakeup,
} from './makeup.ts'

describe('补打卡设置校验', () => {
  it('默认是没开、空那件事、30 分钟、每 7 天送、能补 7 天', () => {
    expect(DEFAULT_MAKEUP).toEqual({
      on: false,
      task: '',
      minutes: 30,
      every: 7,
      reach: 7,
    })
    expect(parseMakeup(undefined)).toEqual(DEFAULT_MAKEUP)
    expect(parseMakeup(null)).toEqual(DEFAULT_MAKEUP)
    expect(makeupSchema.parse(DEFAULT_MAKEUP)).toEqual(DEFAULT_MAKEUP)
  })

  it('那件事去首尾空格、最多 10 个字（一个表情算一个字）、不能换行', () => {
    expect(
      makeupSchema.parse({ ...DEFAULT_MAKEUP, task: '  跑步  ' }).task,
    ).toBe('跑步')
    expect(
      makeupSchema.parse({ ...DEFAULT_MAKEUP, task: '😀'.repeat(10) }).task,
    ).toBe('😀'.repeat(10))
    expect(
      makeupSchema.safeParse({ ...DEFAULT_MAKEUP, task: '😀'.repeat(11) })
        .success,
    ).toBe(false)
    expect(
      makeupSchema.safeParse({ ...DEFAULT_MAKEUP, task: '第一行\n第二行' })
        .success,
    ).toBe(false)
    expect(
      makeupSchema.safeParse({ ...DEFAULT_MAKEUP, task: '第一行\r第二行' })
        .success,
    ).toBe(false)
  })

  it('分钟、几天送、能补多久只能选规定的值', () => {
    for (const minutes of [10, 20, 30, 45, 60]) {
      expect(
        makeupSchema.parse({ ...DEFAULT_MAKEUP, minutes }).minutes,
      ).toBe(minutes)
    }
    for (const minutes of [0, 15, 25, 90, 30.5]) {
      expect(
        makeupSchema.safeParse({ ...DEFAULT_MAKEUP, minutes }).success,
        String(minutes),
      ).toBe(false)
    }
    for (const every of [0, 7, 14, 21, 30]) {
      expect(makeupSchema.parse({ ...DEFAULT_MAKEUP, every }).every).toBe(
        every,
      )
    }
    for (const every of [1, 5, 31, 7.5]) {
      expect(
        makeupSchema.safeParse({ ...DEFAULT_MAKEUP, every }).success,
        String(every),
      ).toBe(false)
    }
    for (const reach of [7, 30]) {
      expect(makeupSchema.parse({ ...DEFAULT_MAKEUP, reach }).reach).toBe(
        reach,
      )
    }
    for (const reach of [1, 14, 31]) {
      expect(
        makeupSchema.safeParse({ ...DEFAULT_MAKEUP, reach }).success,
        String(reach),
      ).toBe(false)
    }
  })

  it('开着时那件事空而且 every 是 0 拒绝，提示两样都没有', () => {
    const result = makeupSchema.safeParse({
      on: true,
      task: '   ',
      minutes: 30,
      every: 0,
      reach: 7,
    })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe(
        '两样都没有，就领不到补打卡了',
      )
    }
    expect(
      makeupSchema.safeParse({
        on: true,
        task: '跑步',
        minutes: 30,
        every: 0,
        reach: 7,
      }).success,
    ).toBe(true)
    expect(
      makeupSchema.safeParse({
        on: true,
        task: '',
        minutes: 30,
        every: 7,
        reach: 7,
      }).success,
    ).toBe(true)
    expect(
      makeupSchema.safeParse({
        on: false,
        task: '',
        minutes: 30,
        every: 0,
        reach: 7,
      }).success,
    ).toBe(true)
  })

  it('读取容错：坏掉的字段逐项退回默认，好的字段保留', () => {
    expect(
      parseMakeup({
        on: 'yes',
        task: '字'.repeat(11),
        minutes: 15,
        every: 5,
        reach: 10,
      }),
    ).toEqual(DEFAULT_MAKEUP)
    expect(
      parseMakeup({
        on: true,
        task: '  跑步 😀  ',
        minutes: 45,
        every: 0,
        reach: 30,
      }),
    ).toEqual({
      on: true,
      task: '跑步 😀',
      minutes: 45,
      every: 7,
      reach: 30,
    })
    expect(parseMakeup('{bad')).toEqual(DEFAULT_MAKEUP)
    expect(parseMakeup({ on: true, task: '第一行\n第二行' }).task).toBe('')
  })

  it('关着自己挣时以前存的「不送」按 7 天算，那件事和多久原样留着；打开时保留 0', () => {
    expect(MAKEUP_TASK_OPEN).toBe(false)
    const stored = {
      on: true,
      task: '跑步',
      minutes: 45,
      every: 0,
      reach: 30,
    }
    expect(parseMakeup(stored)).toEqual({
      on: true,
      task: '跑步',
      minutes: 45,
      every: 7,
      reach: 30,
    })
    expect(parseMakeup(stored, true)).toEqual(stored)
    expect(effectiveMakeupEvery(0)).toBe(7)
    expect(effectiveMakeupEvery(0, true)).toBe(0)
    expect(effectiveMakeupEvery(14)).toBe(14)
  })

  it('领卡请求只要 today，多余字段拒绝', () => {
    expect(
      makeupClaimSchema.safeParse({ today: '2026-12-15' }).success,
    ).toBe(true)
    expect(
      makeupClaimSchema.safeParse({ today: '2026-12-15', userId: 'x' })
        .success,
    ).toBe(false)
    expect(makeupClaimSchema.safeParse({}).success).toBe(false)
  })
})
