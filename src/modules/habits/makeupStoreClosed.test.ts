import { describe, expect, it } from 'vitest'
import { DEFAULT_MAKEUP } from '../../../shared/schemas/makeup.ts'
import type { HabitsApi } from './habitsApi'
import { createHabitsStore } from './habitsStore'

const TODAY = '2026-12-28'

describe('关着自己挣时客户端也不领卡', () => {
  it('旧页面点领卡不发请求，也不多出卡', async () => {
    let claimCalls = 0
    const api: HabitsApi = {
      list: async () => ({
        habits: [],
        cards: { left: 1, lastClaimDate: null },
      }),
      create: async () => {
        throw new Error('不该调用')
      },
      update: async () => {
        throw new Error('不该调用')
      },
      reorder: async () => ({ ok: true }),
      remove: async () => ({ ok: true }),
      restore: async () => {
        throw new Error('不该调用')
      },
      checkin: async () => {
        throw new Error('不该调用')
      },
      claim: async () => {
        claimCalls += 1
        return { cards: { left: 2, lastClaimDate: TODAY } }
      },
    }
    const store = createHabitsStore({ api, initialToday: TODAY })
    store.setAuth('alice')
    store.setMakeup({
      ...DEFAULT_MAKEUP,
      on: true,
      task: '跑步',
      every: 7,
      reach: 7,
    })
    await store.load()
    expect(await store.claimCard()).toBe(false)
    expect(claimCalls).toBe(0)
    expect(store.getSnapshot().cards).toEqual({
      left: 1,
      lastClaimDate: null,
    })
  })
})
