import { describe, expect, it } from 'vitest'
import {
  OVERLAP_MESSAGE,
  periodLogPatchSchema,
  type PeriodCycleDto,
  type PeriodLogDto,
} from '../../../shared/schemas/index.ts'
import { NetworkError } from '../../lib/api'
import { createPeriodStore } from './periodStore'
import { MemoryPeriodApi } from './periodTestApi'

const TODAY = '2026-12-16'

function log(partial: Partial<PeriodLogDto> & { date: string }): PeriodLogDto {
  return {
    date: partial.date,
    flow: partial.flow ?? null,
    mood: partial.mood ?? null,
    symptoms: partial.symptoms ?? [],
    discharge: partial.discharge ?? null,
    intimacy: partial.intimacy ?? null,
    protection: partial.protection ?? [],
    note: partial.note ?? null,
  }
}

async function flush(): Promise<void> {
  for (let index = 0; index < 30; index += 1) await Promise.resolve()
}

async function createLoaded(options: {
  cycles?: PeriodCycleDto[]
  symptoms?: Parameters<MemoryPeriodApi['seedSymptoms']>[0]
  logs?: PeriodLogDto[]
} = {}) {
  const api = new MemoryPeriodApi()
  if (options.cycles) api.seed(options.cycles)
  if (options.symptoms) api.seedSymptoms(options.symptoms)
  if (options.logs) api.seedLogs(options.logs)
  let seq = 0
  const store = createPeriodStore({
    api,
    initialToday: TODAY,
    newId: () => `id-${++seq}`,
  })
  store.setAuth('alice')
  store.ensureLoaded()
  await store.whenIdle()
  return { api, store }
}

describe('取数：周期、自定义症状、每日记录按月取，翻过的留着', () => {
  it('没登录、没点进页面时不请求；取当前月和列表', async () => {
    const api = new MemoryPeriodApi()
    const store = createPeriodStore({ api, initialToday: TODAY })
    store.ensureLoaded()
    await flush()
    expect(api.calls).toHaveLength(0)

    store.setAuth('alice')
    expect(api.calls).toHaveLength(0)
    api.seed([{ startDate: '2026-12-01', endDate: '2026-12-05' }])
    api.seedLogs([log({ date: '2026-12-08', flow: 'light' })])
    store.ensureLoaded()
    await store.whenIdle()
    expect(api.calls.map((call) => call.method)).toEqual([
      'list',
      'listLogs',
    ])
    expect(api.calls[1]?.args).toEqual(['2026-12-01', '2026-12-31'])
    const snapshot = store.getSnapshot()
    expect(snapshot.status).toBe('ready')
    expect(snapshot.cycles).toHaveLength(1)
    expect(snapshot.logs['2026-12-08']?.flow).toBe('light')
    expect(snapshot.loadedMonths).toEqual(['2026-12'])

    api.seedLogs([
      log({ date: '2026-12-08', flow: 'light' }),
      log({ date: '2026-11-20', mood: 'calm' }),
    ])
    store.ensureMonth('2026-11')
    await store.whenIdle()
    expect(api.calls.filter((call) => call.method === 'listLogs')).toHaveLength(
      2,
    )
    expect(store.getSnapshot().logs['2026-12-08']?.flow).toBe('light')
    expect(store.getSnapshot().logs['2026-11-20']?.mood).toBe('calm')
    expect(store.getSnapshot().loadedMonths).toEqual(['2026-11', '2026-12'])

    // 已经取过的月份不重复取
    const before = api.calls.length
    await store.ensureMonth('2026-11')
    expect(api.calls.length).toBe(before)
  })

  it('加载失败能重试；重试成功后清掉错误状态', async () => {
    const api = new MemoryPeriodApi()
    const store = createPeriodStore({ api, initialToday: TODAY })
    store.setAuth('alice')
    api.failNext(new NetworkError())
    store.ensureLoaded()
    await store.whenIdle()
    expect(store.getSnapshot().status).toBe('error')
    store.retry()
    await store.whenIdle()
    expect(store.getSnapshot().status).toBe('ready')
  })
})

describe('每日记录：先显示后保存，只送改了的，连着改按最新的', () => {
  it('改一样马上显示，请求里只带改了的这一样', async () => {
    const { api, store } = await createLoaded({
      logs: [log({ date: '2026-12-16', flow: 'light' })],
    })
    api.manual = true
    store.updateLog('2026-12-16', { flow: 'medium' })
    expect(store.getSnapshot().logs['2026-12-16']?.flow).toBe('medium')
    await flush()
    expect(api.pending).toHaveLength(1)
    const body = api.calls.at(-1)?.args[1] as Record<string, unknown>
    expect(body).toEqual({ flow: 'medium', today: TODAY })
    api.resolveNext()
    await store.whenIdle()
    expect(store.getSnapshot().logs['2026-12-16']?.flow).toBe('medium')
    // 服务端收到的这份请求能通过后台的严格校验
    expect(periodLogPatchSchema.safeParse(body).success).toBe(true)
  })

  it('同一天连着改几样都留住，最后以最新的为准', async () => {
    const { api, store } = await createLoaded()
    api.manual = true
    store.updateLog('2026-12-16', { flow: 'light' })
    store.updateLog('2026-12-16', { mood: 'happy' })
    store.updateLog('2026-12-16', { flow: 'heavy' })
    expect(store.getSnapshot().logs['2026-12-16']).toMatchObject({
      flow: 'heavy',
      mood: 'happy',
    })
    await flush()
    expect(api.pending).toHaveLength(1)
    const firstBody = api.calls.at(-1)?.args[1] as Record<string, unknown>
    expect(firstBody).toEqual({
      flow: 'heavy',
      mood: 'happy',
      today: TODAY,
    })
    api.resolveNext()
    await store.whenIdle()
    expect(store.getSnapshot().logs['2026-12-16']).toMatchObject({
      flow: 'heavy',
      mood: 'happy',
    })
  })

  it('一样还在存时又改：晚到的旧回答不盖掉刚点的，再送最新一次', async () => {
    const { api, store } = await createLoaded()
    api.manual = true
    store.updateLog('2026-12-16', { flow: 'light' })
    await flush()
    expect(api.pending).toHaveLength(1)
    store.updateLog('2026-12-16', { flow: 'heavy' })
    expect(store.getSnapshot().logs['2026-12-16']?.flow).toBe('heavy')
    // 先回来的旧回答写的是 light
    api.resolveNext()
    await flush()
    expect(store.getSnapshot().logs['2026-12-16']?.flow).toBe('heavy')
    expect(api.pending).toHaveLength(1)
    const secondBody = api.calls.at(-1)?.args[1] as Record<string, unknown>
    expect(secondBody).toEqual({ flow: 'heavy', today: TODAY })
    api.resolveNext()
    await store.whenIdle()
    expect(store.getSnapshot().logs['2026-12-16']?.flow).toBe('heavy')
  })

  it('没存上就变回原来的，写「没存上，已经改回来了」', async () => {
    const { api, store } = await createLoaded({
      logs: [log({ date: '2026-12-16', flow: 'light' })],
    })
    api.manual = true
    store.updateLog('2026-12-16', { flow: 'medium' })
    expect(store.getSnapshot().logs['2026-12-16']?.flow).toBe('medium')
    await flush()
    api.rejectNext(new NetworkError())
    await store.whenIdle()
    expect(store.getSnapshot().logs['2026-12-16']?.flow).toBe('light')
    expect(store.getSnapshot().toast).toMatchObject({
      kind: 'notice',
      message: '没存上，已经改回来了',
    })
  })

  it('晚到的旧列表回答不盖掉已经改好的记录', async () => {
    const { api, store } = await createLoaded()
    api.manual = true
    void store.refreshMonth('2026-12')
    await flush()
    store.updateLog('2026-12-16', { flow: 'medium' })
    await flush()
    // 先回改日志的回答，再回之前发出的旧列表回答
    expect(api.pending.map((item) => item.method)).toEqual([
      'listLogs',
      'updateLog',
    ])
    api.resolveAt(1)
    await flush()
    api.resolveAt(0)
    await store.whenIdle()
    expect(store.getSnapshot().logs['2026-12-16']?.flow).toBe('medium')
  })
})

describe('自定义症状：加了并选上是一起的两步，症状没存上那天的勾一起退回', () => {
  it('症状没存上：症状和那天的勾一起退回，不送那天的记录', async () => {
    const { api, store } = await createLoaded()
    api.manual = true
    const created = store.addSymptom('腰疼', '2026-12-16')
    expect(created?.name).toBe('腰疼')
    const key = `custom:${created!.id}`
    expect(
      store.getSnapshot().symptoms.some(
        (item) => item.id === created!.id && !item.deleted,
      ),
    ).toBe(true)
    expect(store.getSnapshot().logs['2026-12-16']?.symptoms).toEqual([key])
    await flush()
    expect(api.calls.map((call) => call.method)).toEqual(['list', 'listLogs', 'createSymptom'])
    api.rejectNext(new NetworkError())
    await store.whenIdle()
    expect(store.getSnapshot().symptoms.some((item) => item.id === created!.id)).toBe(false)
    expect(store.getSnapshot().logs['2026-12-16']?.symptoms ?? []).toEqual([])
    expect(api.calls.some((call) => call.method === 'updateLog')).toBe(false)
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
  })

  it('症状没回来时又勾了别的症状：只退失败的那个，剩下的勾照样送出去', async () => {
    const { api, store } = await createLoaded()
    api.manual = true
    const created = store.addSymptom('腰疼', '2026-12-16')!
    const key = `custom:${created.id}`
    // 自定义症状还在等服务器回应时，又勾了内置的「痛经」
    store.updateLog('2026-12-16', { symptoms: [key, 'cramps'] })
    expect(store.getSnapshot().logs['2026-12-16']?.symptoms).toEqual([
      key,
      'cramps',
    ])
    await flush()
    expect(api.pending.map((item) => item.method)).toEqual(['createSymptom'])
    // 自定义症状没存上：只退它，痛经留在页面上
    api.rejectNext(new NetworkError())
    await flush()
    expect(
      store.getSnapshot().symptoms.some((item) => item.id === created.id),
    ).toBe(false)
    expect(store.getSnapshot().logs['2026-12-16']?.symptoms).toEqual([
      'cramps',
    ])
    // 剩下的痛经接着送，服务器最后收到的就是扣掉失败那个以后的勾
    expect(api.pending.map((item) => item.method)).toEqual(['updateLog'])
    const call = api.calls.at(-1)!
    expect(call.method).toBe('updateLog')
    expect(call.args[0]).toBe('2026-12-16')
    expect(call.args[1]).toEqual({ symptoms: ['cramps'], today: TODAY })
    expect(api.logs.get('2026-12-16')?.symptoms).toEqual(['cramps'])
    api.resolveNext()
    await store.whenIdle()
    expect(store.getSnapshot().logs['2026-12-16']?.symptoms).toEqual([
      'cramps',
    ])
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
  })

  it('症状存好了再勾上那天；记录没存上只退回勾，症状还在', async () => {
    const { api, store } = await createLoaded()
    api.manual = true
    const created = store.addSymptom('腰疼', '2026-12-16')!
    const key = `custom:${created.id}`
    await flush()
    expect(api.pending.map((item) => item.method)).toEqual([
      'createSymptom',
    ])
    api.resolveNext()
    await flush()
    expect(api.pending.map((item) => item.method)).toEqual(['updateLog'])
    const logBody = api.calls.at(-1)?.args[1] as Record<string, unknown>
    expect(logBody).toEqual({ symptoms: [key], today: TODAY })
    api.rejectNext(new NetworkError())
    await store.whenIdle()
    expect(
      store.getSnapshot().symptoms.some(
        (item) => item.id === created.id && !item.deleted,
      ),
    ).toBe(true)
    expect(store.getSnapshot().logs['2026-12-16']?.symptoms ?? []).toEqual([])
  })

  it('同名症状直接选上已有的；删掉能撤销', async () => {
    const { api, store } = await createLoaded({
      symptoms: [{ id: 's1', name: '腰疼', deleted: false }],
    })
    api.manual = true
    const existing = store.addSymptom(' 腰疼 ', '2026-12-16')
    expect(existing?.id).toBe('s1')
    await flush()
    expect(api.calls.at(-1)?.method).toBe('updateLog')
    api.resolveNext()
    await store.whenIdle()

    store.removeSymptom('s1')
    expect(store.getSnapshot().symptoms.find((item) => item.id === 's1')?.deleted).toBe(true)
    await flush()
    api.resolveNext()
    await store.whenIdle()
    expect(store.getSnapshot().toast).toMatchObject({
      kind: 'undo',
      message: '删掉了',
    })
    store.toastAction()
    expect(store.getSnapshot().symptoms.find((item) => item.id === 's1')?.deleted).toBe(false)
    await flush()
    expect(api.calls.at(-1)?.method).toBe('restoreSymptom')
    api.resolveNext()
    await store.whenIdle()
    expect(api.activeSymptoms()[0]?.deleted).toBe(false)
  })

  it('删掉后撤销：原来那天的勾一起回来；删掉又加同名的只有一个', async () => {
    const { api, store } = await createLoaded({
      symptoms: [{ id: 's1', name: '腰疼', deleted: false }],
    })
    api.manual = true
    store.addSymptom('腰疼', '2026-12-16')
    await flush()
    expect(api.pending.map((item) => item.method)).toEqual(['updateLog'])
    api.resolveNext()
    await store.whenIdle()
    expect(store.getSnapshot().logs['2026-12-16']?.symptoms).toEqual([
      'custom:s1',
    ])

    // 删除：组件同时把那天勾掉；提示「删掉了」。
    store.removeSymptom('s1')
    store.updateLog('2026-12-16', { symptoms: [] })
    expect(store.getSnapshot().logs['2026-12-16']?.symptoms).toEqual([])
    expect(store.getSnapshot().toast).toMatchObject({
      kind: 'undo',
      message: '删掉了',
    })
    await flush()
    const deleteIndex = api.pending.findIndex(
      (item) => item.method === 'deleteSymptom',
    )
    expect(deleteIndex).toBeGreaterThanOrEqual(0)
    api.resolveAt(deleteIndex)
    const removeLogIndex = api.pending.findIndex(
      (item) => item.method === 'updateLog',
    )
    expect(removeLogIndex).toBeGreaterThanOrEqual(0)
    api.resolveAt(removeLogIndex)
    await store.whenIdle()

    // 撤销：症状回来，原来那天的勾也回来（服务端也收到加回去的请求）。
    store.toastAction()
    await flush()
    const restoreIndex = api.pending.findIndex(
      (item) => item.method === 'restoreSymptom',
    )
    expect(restoreIndex).toBeGreaterThanOrEqual(0)
    api.resolveAt(restoreIndex)
    await flush()
    expect(store.getSnapshot().logs['2026-12-16']?.symptoms).toEqual([
      'custom:s1',
    ])
    const logIndex = api.pending.findIndex(
      (item) => item.method === 'updateLog',
    )
    expect(logIndex).toBeGreaterThanOrEqual(0)
    expect(
      api.calls.filter((call) => call.method === 'updateLog').at(-1)?.args[1],
    ).toMatchObject({
      symptoms: ['custom:s1'],
    })
    api.resolveAt(logIndex)
    await store.whenIdle()
    expect(store.getSnapshot().logs['2026-12-16']?.symptoms).toEqual([
      'custom:s1',
    ])

    // 删掉以后又加同名的：恢复原来那条，记录里不会出现两个。
    store.removeSymptom('s1')
    store.updateLog('2026-12-16', { symptoms: [] })
    await flush()
    const deleteIndex2 = api.pending.findIndex(
      (item) => item.method === 'deleteSymptom',
    )
    api.resolveAt(deleteIndex2)
    const removeLogIndex2 = api.pending.findIndex(
      (item) => item.method === 'updateLog',
    )
    api.resolveAt(removeLogIndex2)
    await store.whenIdle()
    const readded = store.addSymptom('腰疼', '2026-12-16')
    expect(readded?.id).toBe('s1')
    await flush()
    const restoreIndex2 = api.pending.findIndex(
      (item) => item.method === 'restoreSymptom',
    )
    expect(restoreIndex2).toBeGreaterThanOrEqual(0)
    expect(api.pending.some((item) => item.method === 'createSymptom')).toBe(
      false,
    )
    api.resolveAt(restoreIndex2)
    await flush()
    const logIndex2 = api.pending.findIndex(
      (item) => item.method === 'updateLog',
    )
    api.resolveAt(logIndex2)
    await store.whenIdle()
    expect(
      store
        .getSnapshot()
        .symptoms.filter((item) => item.id === 's1' && !item.deleted),
    ).toHaveLength(1)
    expect(api.activeSymptoms().filter((item) => item.name === '腰疼')).toHaveLength(1)
    expect(store.getSnapshot().logs['2026-12-16']?.symptoms).toEqual([
      'custom:s1',
    ])
  })
})

describe('周期：加、改、删、走了都能撤销；撤销回 409 写服务器那句话', () => {
  it('加一次先显示，5 秒内撤销会再删掉', async () => {
    const { api, store } = await createLoaded()
    api.manual = true
    const pending = store.createCycle({
      startDate: '2026-12-16',
      endDate: null,
    })
    expect(store.getSnapshot().cycles).toHaveLength(1)
    expect(store.getSnapshot().toast).toMatchObject({
      kind: 'undo',
      message: '记下来了',
      actionLabel: '撤销',
    })
    await flush()
    expect(api.calls.at(-1)?.method).toBe('createCycle')
    api.resolveNext()
    await pending
    await store.whenIdle()
    expect(store.getSnapshot().cycles).toHaveLength(1)
    const id = store.getSnapshot().cycles[0]!.id

    store.toastAction()
    expect(store.getSnapshot().cycles).toHaveLength(0)
    await flush()
    expect(api.pending[0]?.method).toBe('deleteCycle')
    api.resolveNext()
    await store.whenIdle()
    expect(api.activeCycles()).toHaveLength(0)
    expect(store.getSnapshot().cycles).toHaveLength(0)
    expect(id).toBeTruthy()
  })

  it('删除后撤销：恢复回来；撤销被服务器 409 拒绝时写服务器那句话', async () => {
    const { api, store } = await createLoaded({
      cycles: [{ id: 'c1', startDate: '2026-12-01', endDate: '2026-12-05' }],
    })
    api.manual = true
    void store.deleteCycle('c1')
    expect(store.getSnapshot().cycles).toHaveLength(0)
    expect(store.getSnapshot().toast).toMatchObject({
      kind: 'undo',
      message: '已删除',
    })
    await flush()
    api.resolveNext()
    await store.whenIdle()
    expect(api.activeCycles()).toHaveLength(0)

    // 另一台手机在这期间记了重叠的一次
    api.cycles.unshift({
      dto: { id: 'other', startDate: '2026-12-01', endDate: '2026-12-02' },
      deleted: false,
    })
    store.toastAction()
    expect(store.getSnapshot().cycles).toHaveLength(1)
    await flush()
    api.resolveNext()
    await store.whenIdle()
    expect(store.getSnapshot().toast).toMatchObject({
      kind: 'notice',
      message: OVERLAP_MESSAGE,
    })
    expect(api.activeCycles().some((cycle) => cycle.id === 'c1')).toBe(false)
    expect(store.getSnapshot().cycles.some((cycle) => cycle.id === 'c1')).toBe(false)
  })

  it('走了之后撤销：最后一天改回没记；改回时 409 也写服务器那句话', async () => {
    const { api, store } = await createLoaded({
      cycles: [{ id: 'c1', startDate: '2026-12-14', endDate: null }],
    })
    api.manual = true
    void store.endCycle('c1', '2026-12-15')
    expect(store.getSnapshot().cycles[0]?.endDate).toBe('2026-12-15')
    expect(store.getSnapshot().toast?.message).toBe('记下来了')
    await flush()
    api.resolveNext()
    await store.whenIdle()
    store.toastAction()
    expect(store.getSnapshot().cycles[0]?.endDate).toBeNull()
    await flush()
    api.resolveNext()
    await store.whenIdle()
    expect(store.getSnapshot().cycles[0]?.endDate).toBeNull()
    expect(api.activeCycles()[0]?.endDate).toBeNull()

    // 改标题之类普通修改不走撤销；存不上就退回原样
    void store.updateCycle('c1', { startDate: '2026-12-13' })
    expect(store.getSnapshot().cycles[0]?.startDate).toBe('2026-12-13')
    await flush()
    api.rejectNext(new NetworkError())
    await store.whenIdle()
    expect(store.getSnapshot().cycles[0]?.startDate).toBe('2026-12-14')
    expect(store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
  })
})

describe('登录、换人、断网、刷新', () => {
  it('换账号后看不到上一个人的；在路上的旧回答丢掉', async () => {
    const { api, store } = await createLoaded({
      cycles: [{ id: 'c1', startDate: '2026-12-01', endDate: '2026-12-05' }],
      logs: [log({ date: '2026-12-16', flow: 'medium' })],
    })
    api.manual = true
    // 甲的刷新还在路上
    void store.refresh()
    await flush()
    expect(api.pending.length).toBeGreaterThan(0)
    const alicePending = [...api.pending]
    // 换成乙
    store.setAuth('bob')
    expect(store.getSnapshot().owner).toBe('bob')
    expect(store.getSnapshot().cycles).toEqual([])
    expect(store.getSnapshot().logs).toEqual({})
    api.pending = []
    api.manual = false
    api.cycles = []
    api.symptoms = []
    api.logs.clear()
    store.ensureLoaded()
    await store.whenIdle()
    expect(store.getSnapshot().cycles).toEqual([])
    // 甲那批旧回答现在才回来
    for (const item of alicePending) {
      if (item.error) item.reject(item.error)
      else item.resolve(item.value)
    }
    await flush()
    expect(store.getSnapshot().owner).toBe('bob')
    expect(store.getSnapshot().cycles).toEqual([])
    expect(store.getSnapshot().logs).toEqual({})
  })

  it('断网时能看已经取到的，不能改；恢复联网后刷新', async () => {
    const { api, store } = await createLoaded({
      cycles: [{ id: 'c1', startDate: '2026-12-01', endDate: '2026-12-05' }],
      logs: [log({ date: '2026-12-16', flow: 'medium' })],
    })
    expect(store.getSnapshot().logs['2026-12-16']?.flow).toBe('medium')
    store.setOnline(false)
    expect(store.getSnapshot().online).toBe(false)
    const before = api.calls.length
    expect(await store.updateLog('2026-12-16', { flow: 'heavy' })).toBe(false)
    expect(store.addSymptom('腰疼')).toBeNull()
    expect(await store.createCycle({ startDate: '2026-12-16' })).toBe(false)
    expect(await store.deleteCycle('c1')).toBe(false)
    expect(await store.endCycle('c1', '2026-12-16')).toBe(false)
    expect(api.calls.length).toBe(before)
    expect(store.getSnapshot().logs['2026-12-16']?.flow).toBe('medium')
    expect(store.getSnapshot().cycles).toHaveLength(1)

    store.setOnline(true)
    await store.whenIdle()
    expect(
      api.calls.slice(before).some((call) => call.method === 'list'),
    ).toBe(true)
    expect(await store.updateLog('2026-12-16', { flow: 'heavy' })).toBe(true)
    await store.whenIdle()
    expect(store.getSnapshot().logs['2026-12-16']?.flow).toBe('heavy')
  })

  it('过了零点换今天会刷新一次', async () => {
    const { api, store } = await createLoaded()
    const before = api.calls.length
    store.setToday('2026-12-17')
    await store.whenIdle()
    expect(store.getSnapshot().today).toBe('2026-12-17')
    expect(api.calls.slice(before).map((call) => call.method)).toEqual([
      'list',
      'listLogs',
    ])
  })
})

describe('备注草稿：按日期留在内存里，没存上联网后存回原来那天', () => {
  it('断网没存上的草稿按日期留着，联网后自己存回；别的日期不受影响', async () => {
    const { api, store } = await createLoaded()
    store.setNoteDraft('2026-12-16', '断网写的')
    store.setNoteDraft('2026-12-15', '另一天的')
    store.setOnline(false)
    expect(
      await store.updateLog('2026-12-16', { note: '断网写的' }),
    ).toBe(false)
    expect(
      await store.updateLog('2026-12-15', { note: '另一天的' }),
    ).toBe(false)
    expect(store.getSnapshot().noteDrafts).toMatchObject({
      '2026-12-16': '断网写的',
      '2026-12-15': '另一天的',
    })
    expect(store.getSnapshot().noteFailed).toEqual([
      '2026-12-15',
      '2026-12-16',
    ])
    await store.whenIdle()

    store.setOnline(true)
    await store.whenIdle()
    expect(api.logs.get('2026-12-16')?.note).toBe('断网写的')
    expect(api.logs.get('2026-12-15')?.note).toBe('另一天的')
    expect(store.getSnapshot().noteDrafts).toEqual({})
    expect(store.getSnapshot().noteFailed).toEqual([])
  })

  it('塞进服务器的备注没存上时草稿留着；换账号清掉草稿和失败标记', async () => {
    const { api, store } = await createLoaded()
    api.manual = true
    store.setNoteDraft('2026-12-16', '没存上')
    const pending = store.updateLog('2026-12-16', { note: '没存上' })
    await flush()
    api.rejectNext(new NetworkError())
    expect(await pending).toBe(false)
    await store.whenIdle()
    expect(store.getSnapshot().logs['2026-12-16']?.note ?? null).toBeNull()
    expect(store.getSnapshot().noteDrafts['2026-12-16']).toBe('没存上')
    expect(store.getSnapshot().noteFailed).toEqual(['2026-12-16'])

    store.setAuth('bob')
    expect(store.getSnapshot().noteDrafts).toEqual({})
    expect(store.getSnapshot().noteFailed).toEqual([])
  })

  it('自动重存前先取服务器：服务器就是草稿，清掉草稿和没存上，不再存', async () => {
    const { api, store } = await createLoaded({
      logs: [log({ date: '2026-12-16', note: '原来' })],
    })
    api.manual = true
    store.setNoteDraft('2026-12-16', '已经存上但回应丢了')
    const pending = store.updateLog('2026-12-16', {
      note: '已经存上但回应丢了',
    })
    await flush()
    expect(api.pending.map((item) => item.method)).toEqual(['updateLog'])
    // 假服务器在收到请求时已经写好，回应丢了。
    api.rejectNext(new NetworkError())
    expect(await pending).toBe(false)
    await store.whenIdle()
    expect(api.logs.get('2026-12-16')?.note).toBe('已经存上但回应丢了')
    expect(store.getSnapshot().noteDrafts['2026-12-16']).toBe(
      '已经存上但回应丢了',
    )
    expect(store.getSnapshot().noteFailed).toEqual(['2026-12-16'])

    api.manual = false
    const before = api.calls.filter((call) => call.method === 'updateLog').length
    store.retryNote('2026-12-16')
    await store.whenIdle()
    expect(store.getSnapshot().noteDrafts).toEqual({})
    expect(store.getSnapshot().noteFailed).toEqual([])
    expect(store.getSnapshot().logs['2026-12-16']?.note).toBe(
      '已经存上但回应丢了',
    )
    expect(
      api.calls.filter((call) => call.method === 'updateLog'),
    ).toHaveLength(before)
  })

  it('自动重存前先取服务器：还是打草稿之前那份，照常存', async () => {
    const { api, store } = await createLoaded({
      logs: [log({ date: '2026-12-16', note: '原来' })],
    })
    store.setNoteDraft('2026-12-16', '新写的')
    store.setOnline(false)
    expect(
      await store.updateLog('2026-12-16', { note: '新写的' }),
    ).toBe(false)
    expect(store.getSnapshot().noteFailed).toEqual(['2026-12-16'])

    store.setOnline(true)
    await store.whenIdle()
    expect(api.logs.get('2026-12-16')?.note).toBe('新写的')
    expect(store.getSnapshot().noteDrafts).toEqual({})
    expect(store.getSnapshot().noteFailed).toEqual([])
    expect(
      api.calls.some(
        (call) =>
          call.method === 'listLogs' &&
          call.args[0] === '2026-12-16' &&
          call.args[1] === '2026-12-16',
      ),
    ).toBe(true)
  })

  it('自动重存前先取服务器：别的设备改过，不自动存，留着草稿和没存上；自己改字才存', async () => {
    const { api, store } = await createLoaded({
      logs: [log({ date: '2026-12-16', note: '原来' })],
    })
    store.setNoteDraft('2026-12-16', '我断网写的')
    store.setOnline(false)
    await store.updateLog('2026-12-16', { note: '我断网写的' })
    expect(store.getSnapshot().noteFailed).toEqual(['2026-12-16'])

    // 另一台设备把同一天改成新的。
    api.logs.set(
      '2026-12-16',
      log({ date: '2026-12-16', note: '别人写的' }),
    )
    store.setOnline(true)
    await store.whenIdle()
    expect(api.logs.get('2026-12-16')?.note).toBe('别人写的')
    expect(store.getSnapshot().noteDrafts['2026-12-16']).toBe('我断网写的')
    expect(store.getSnapshot().noteFailed).toEqual(['2026-12-16'])
    expect(
      api.calls.filter((call) => call.method === 'updateLog'),
    ).toHaveLength(0)

    // 用户自己再动手改字：按他最后写的存。
    store.setNoteDraft('2026-12-16', '我最后写的')
    expect(
      await store.updateLog('2026-12-16', { note: '我最后写的' }),
    ).toBe(true)
    await store.whenIdle()
    expect(api.logs.get('2026-12-16')?.note).toBe('我最后写的')
    expect(store.getSnapshot().noteDrafts).toEqual({})
    expect(store.getSnapshot().noteFailed).toEqual([])
  })

  it('自动重存前先取服务器：取失败什么都不变，等下一次机会再存', async () => {
    const { api, store } = await createLoaded({
      logs: [log({ date: '2026-12-16', note: '原来' })],
    })
    store.setNoteDraft('2026-12-16', '断网写的')
    store.setOnline(false)
    await store.updateLog('2026-12-16', { note: '断网写的' })
    expect(store.getSnapshot().noteFailed).toEqual(['2026-12-16'])

    api.failNext(new NetworkError())
    store.setOnline(true)
    await store.whenIdle()
    expect(store.getSnapshot().noteDrafts['2026-12-16']).toBe('断网写的')
    expect(store.getSnapshot().noteFailed).toEqual(['2026-12-16'])
    expect(api.logs.get('2026-12-16')?.note).toBe('原来')
    expect(
      api.calls.filter((call) => call.method === 'updateLog'),
    ).toHaveLength(0)
    const exactChecks = api.calls.filter(
      (call) =>
        call.method === 'listLogs' &&
        call.args[0] === '2026-12-16' &&
        call.args[1] === '2026-12-16',
    )
    expect(exactChecks).toHaveLength(1)
    await flush()
    expect(
      api.calls.filter(
        (call) =>
          call.method === 'listLogs' &&
          call.args[0] === '2026-12-16' &&
          call.args[1] === '2026-12-16',
      ),
    ).toHaveLength(1)

    // 下一次机会再取一次，这次取到了就照常存。
    await store.refresh()
    await store.whenIdle()
    expect(api.logs.get('2026-12-16')?.note).toBe('断网写的')
    expect(store.getSnapshot().noteDrafts).toEqual({})
    expect(store.getSnapshot().noteFailed).toEqual([])
  })

  it('取和存之间用户又打字，存的是最新的字；同一天两处只取一次、只存一次', async () => {
    const { api, store } = await createLoaded({
      logs: [log({ date: '2026-12-16', note: '原来' })],
    })
    store.setNoteDraft('2026-12-16', '第一版')
    api.failNext(new NetworkError())
    expect(await store.updateLog('2026-12-16', { note: '第一版' })).toBe(false)
    expect(store.getSnapshot().noteFailed).toEqual(['2026-12-16'])
    const failedCalls = api.calls.filter(
      (call) => call.method === 'updateLog',
    ).length

    api.manual = true
    store.retryNote('2026-12-16')
    store.retryNote('2026-12-16')
    await flush()
    expect(api.pending.map((item) => item.method)).toEqual(['listLogs'])

    // 取还没回来时用户又打了一个字。
    store.setNoteDraft('2026-12-16', '第二版')
    api.resolveNext()
    await flush()
    expect(api.pending.map((item) => item.method)).toEqual(['updateLog'])
    expect(api.calls.at(-1)?.args[1]).toEqual({
      note: '第二版',
      today: TODAY,
    })
    api.resolveNext()
    await store.whenIdle()
    expect(api.logs.get('2026-12-16')?.note).toBe('第二版')
    expect(store.getSnapshot().noteDrafts).toEqual({})
    expect(
      api.calls.filter(
        (call) =>
          call.method === 'listLogs' &&
          call.args[0] === '2026-12-16' &&
          call.args[1] === '2026-12-16',
      ),
    ).toHaveLength(1)
    expect(
      api.calls.filter((call) => call.method === 'updateLog'),
    ).toHaveLength(failedCalls + 1)
  })

  it('刷新数据不重发没失败过、还在等 0.6 秒的正常草稿', async () => {
    const { api, store } = await createLoaded()
    store.setNoteDraft('2026-12-16', '正在等计时')
    await store.refresh()
    await store.whenIdle()
    expect(store.getSnapshot().noteDrafts['2026-12-16']).toBe('正在等计时')
    expect(store.getSnapshot().noteFailed).toEqual([])
    expect(
      api.calls.filter((call) => call.method === 'updateLog'),
    ).toHaveLength(0)
    expect(api.logs.get('2026-12-16')?.note).toBeUndefined()
  })

  it('全局同步：没草稿时联网、回前台一个请求也不发', async () => {
    const { api, store } = await createLoaded()
    store.setNoteDraft('2026-12-16', '还在等计时')
    const before = api.calls.length
    store.syncOnline(false)
    store.syncOnline(true)
    store.retryFailedNotes()
    await store.whenIdle()
    expect(api.calls.length).toBe(before)
    expect(store.getSnapshot().noteDrafts['2026-12-16']).toBe('还在等计时')
  })

  it('全局同步：没存上的草稿联网时先看服务器再存；回前台只重存失败的', async () => {
    const { api, store } = await createLoaded({
      logs: [log({ date: '2026-12-16', note: '原来' })],
    })
    store.setNoteDraft('2026-12-16', '断网写的')
    store.syncOnline(false)
    await store.updateLog('2026-12-16', { note: '断网写的' })
    expect(store.getSnapshot().noteFailed).toEqual(['2026-12-16'])
    expect(api.logs.get('2026-12-16')?.note).toBe('原来')

    // 断网时回前台不发请求。
    const beforeOffline = api.calls.length
    store.retryFailedNotes()
    await flush()
    expect(api.calls.length).toBe(beforeOffline)

    // 联网：先取服务器那份，还是打草稿前那份才存。
    store.syncOnline(true)
    await store.whenIdle()
    expect(
      api.calls.some(
        (call) =>
          call.method === 'listLogs' &&
          call.args[0] === '2026-12-16' &&
          call.args[1] === '2026-12-16',
      ),
    ).toBe(true)
    expect(api.logs.get('2026-12-16')?.note).toBe('断网写的')
    expect(store.getSnapshot().noteDrafts).toEqual({})
    expect(store.getSnapshot().noteFailed).toEqual([])

    // 服务器出错没存上后，再回前台（不重新联网）也会自己重存。
    store.setNoteDraft('2026-12-16', '前台再存')
    api.failNext(new NetworkError())
    expect(
      await store.updateLog('2026-12-16', { note: '前台再存' }),
    ).toBe(false)
    expect(store.getSnapshot().noteFailed).toEqual(['2026-12-16'])
    store.retryFailedNotes()
    await store.whenIdle()
    expect(api.logs.get('2026-12-16')?.note).toBe('前台再存')
    expect(store.getSnapshot().noteFailed).toEqual([])
  })
})
