import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  planEventSeriesChange,
  type SeriesEvent,
  type SeriesOverride,
} from '../../../shared/logic/eventSeries.ts'
import { ApiError, NetworkError } from '../../lib/api.ts'
import type {
  EventDto,
  EventMutationResult,
  EventOverrideDto,
  GetEventResult,
  UpdateEventRequest,
} from './calendarApi.ts'
import { buildMoveInput } from './calendarMove.ts'
import { createHarness, JAN, RANGE_DEC, deferred, event, findItem, flush, weekly } from './calendarStoreTestUtils.ts'

function toSeriesEvent(item: EventDto): SeriesEvent {
  return {
    kind: item.kind,
    title: item.title,
    note: item.note,
    categoryId: item.categoryId,
    date: item.date,
    allDay: item.allDay,
    startTime: item.startTime,
    endTime: item.endTime,
    remindMinutes: item.remindMinutes,
    rule: item.rule,
    completedAt: item.completedAt,
  }
}

function toSeriesOverride(item: EventOverrideDto): SeriesOverride {
  return {
    occurrenceDate: item.occurrenceDate,
    action: item.action,
    patch: item.patch,
    completedAt: item.completedAt,
  }
}

interface FakeServer {
  events: Map<string, EventDto>
  overrides: Map<string, EventOverrideDto>
  deleted: Set<string>
  updateCalls: Array<{ eventId: string; body: UpdateEventRequest }>
  completionCalls: Array<{
    eventId: string
    occurrenceDate: string
    completed: boolean
  }>
}

function createFakeServer(
  events: EventDto[],
  overrides: EventOverrideDto[] = [],
): FakeServer {
  return {
    events: new Map(events.map((item) => [item.id, structuredClone(item)])),
    overrides: new Map(
      overrides.map((item) => [
        `${item.eventId}|${item.occurrenceDate}`,
        structuredClone(item),
      ]),
    ),
    deleted: new Set(),
    updateCalls: [],
    completionCalls: [],
  }
}

function overridesOf(
  server: FakeServer,
  eventId: string,
): EventOverrideDto[] {
  return [...server.overrides.values()]
    .filter((item) => item.eventId === eventId)
    .map((item) => structuredClone(item))
}

function applyUpdate(
  server: FakeServer,
  eventId: string,
  body: UpdateEventRequest,
): EventMutationResult {
  server.updateCalls.push({ eventId, body: structuredClone(body) })
  const current = server.events.get(eventId)
  if (!current || server.deleted.has(eventId)) {
    throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
  }
  if (current.saveId !== body.baseSaveId) {
    throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了，刷新一下再改')
  }
  let plan
  try {
    plan = planEventSeriesChange({
      event: toSeriesEvent(current),
      overrides: overridesOf(server, eventId).map(toSeriesOverride),
      scope: body.scope,
      occurrenceDate: body.occurrenceDate,
      input: body.input,
    })
  } catch (error) {
    if (error instanceof RangeError) {
      throw new ApiError(409, 'INVALID_INPUT', error.message)
    }
    throw error
  }
  const updated: EventDto = {
    ...structuredClone(current),
    ...structuredClone(plan.event),
    id: eventId,
    saveId: body.saveId,
    updatedAt: `2026-12-24T09:00:0${server.updateCalls.length}.000Z`,
  }
  server.events.set(eventId, updated)
  for (const [key, override] of [...server.overrides]) {
    if (override.eventId === eventId) server.overrides.delete(key)
  }
  for (const override of plan.overrides) {
    const key = `${eventId}|${override.occurrenceDate}`
    const old = [...server.overrides.values()].find(
      (item) =>
        item.eventId === eventId &&
        item.occurrenceDate === override.occurrenceDate,
    )
    server.overrides.set(key, {
      id: old?.id ?? `${eventId}-${override.occurrenceDate}`,
      eventId,
      occurrenceDate: override.occurrenceDate,
      action: override.action,
      patch: structuredClone(override.patch),
      completedAt: override.completedAt ?? null,
    })
  }
  return { event: structuredClone(updated) }
}

function moveHarness(
  server: FakeServer,
  options: {
    gateUpdate?: () => Promise<void>
    update?: (
      eventId: string,
      body: UpdateEventRequest,
      server: FakeServer,
    ) => Promise<EventMutationResult>
    getEvent?: (
      eventId: string,
      server: FakeServer,
    ) => Promise<GetEventResult>
  } = {},
) {
  const h = createHarness({
    listEvents: async (from, to) => ({
      events: [...server.events.values()]
        .filter((item) => !server.deleted.has(item.id))
        .filter((item) => {
          if (item.rule.type === 'none') {
            return item.date >= from && item.date <= to
          }
          return item.date <= to
        })
        .map((item) => structuredClone(item)),
      overrides: [...server.overrides.values()].map((item) =>
        structuredClone(item),
      ),
    }),
    getEvent: async (eventId) => {
      if (options.getEvent) return options.getEvent(eventId, server)
      const current = server.events.get(eventId)
      if (!current) {
        throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
      }
      return {
        event: structuredClone(current),
        overrides: overridesOf(server, eventId),
        deleted: server.deleted.has(eventId),
      }
    },
    updateEvent: async (eventId, body) => {
      await options.gateUpdate?.()
      if (options.update) return options.update(eventId, body, server)
      return applyUpdate(server, eventId, body)
    },
    setCompletion: async (eventId, occurrenceDate, completed) => {
      server.completionCalls.push({ eventId, occurrenceDate, completed })
      const current = server.events.get(eventId)
      if (!current || server.deleted.has(eventId)) {
        throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
      }
      // 和真服务器一样：不重复的日程必须带着服务器上现在的日期。
      if (current.rule.type === 'none' && occurrenceDate !== current.date) {
        throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
      }
      const next = {
        ...structuredClone(current),
        completedAt: completed ? '2026-12-24T01:00:00.000Z' : null,
      }
      server.events.set(eventId, next)
      return { event: structuredClone(next) }
    },
  })
  return h
}

describe('只挪日期：用服务器最新内容合并', () => {
  it('不重复的：用最新标题、时间、分类、提醒和跨半夜，只改 date', () => {
    const result = buildMoveInput({
      event: event({
        id: 'e1',
        date: '2026-12-24',
        title: '服务器最新标题',
        note: '备注',
        categoryId: 'other',
        startTime: '22:00',
        endTime: '00:30',
        remindMinutes: 60,
      }),
      overrides: [],
      occurrenceDate: '2026-12-24',
      to: '2026-12-19',
    })
    expect(result).toEqual({
      kind: 'ok',
      visibleDate: '2026-12-24',
      input: {
        kind: 'event',
        title: '服务器最新标题',
        note: '备注',
        date: '2026-12-19',
        allDay: false,
        startTime: '22:00',
        endTime: '00:30',
        categoryId: 'other',
        remindMinutes: 60,
        repeat: { type: 'none' },
      },
    })
  })

  it('重复的：在最新内容上合并已有的单次改动，只改 date；取消的那次返回 canceled', () => {
    const base = weekly('s1', '2026-12-01')
    const result = buildMoveInput({
      event: { ...base, title: '整段标题', startTime: '18:30' },
      overrides: [
        {
          id: 'o1',
          eventId: 's1',
          occurrenceDate: '2026-12-15',
          action: 'modify',
          patch: { title: '这次改过', startTime: '20:00', date: '2026-12-16' },
          completedAt: '2026-12-15T02:00:00.000Z',
        },
      ],
      occurrenceDate: '2026-12-15',
      to: '2026-12-19',
    })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.visibleDate).toBe('2026-12-16')
    expect(result.input).toMatchObject({
      title: '这次改过',
      startTime: '20:00',
      date: '2026-12-19',
      repeat: { type: 'weekly' },
    })
    expect(
      buildMoveInput({
        event: base,
        overrides: [
          {
            id: 'o2',
            eventId: 's1',
            occurrenceDate: '2026-12-15',
            action: 'cancel',
            patch: {},
            completedAt: null,
          },
        ],
        occurrenceDate: '2026-12-15',
        to: '2026-12-19',
      }),
    ).toEqual({ kind: 'canceled' })
  })

  it('截止的每天提醒在拖动时也带着（含单次改动里的每天提醒）', () => {
    const daily = 366 * 1440 + 20 * 60
    const single = buildMoveInput({
      event: event({
        id: 'd1',
        kind: 'deadline',
        date: '2026-12-24',
        startTime: '23:59',
        endTime: null,
        remindMinutes: daily,
      }),
      overrides: [],
      occurrenceDate: '2026-12-24',
      to: '2026-12-19',
    })
    expect(single).toMatchObject({
      kind: 'ok',
      input: { kind: 'deadline', remindMinutes: daily, date: '2026-12-19' },
    })
    const recurring = buildMoveInput({
      event: {
        ...weekly('d2', '2026-12-03'),
        kind: 'deadline',
        startTime: '23:59',
        endTime: null,
        remindMinutes: null,
      },
      overrides: [
        {
          id: 'o1',
          eventId: 'd2',
          occurrenceDate: '2026-12-17',
          action: 'modify',
          patch: { remindMinutes: daily },
          completedAt: null,
        },
      ],
      occurrenceDate: '2026-12-17',
      to: '2026-12-18',
    })
    expect(recurring).toMatchObject({
      kind: 'ok',
      input: { kind: 'deadline', remindMinutes: daily, date: '2026-12-18' },
    })
  })
})

describe('只挪日期的动作', () => {
  it('先在界面上挪，再取最新只改日期存回去；见过的最旧内容不会盖掉服务器新内容', async () => {
    const server = createFakeServer([
      event({
        id: 'e1',
        date: '2026-12-24',
        title: '手机里的旧标题',
        startTime: '09:00',
        endTime: '10:00',
      }),
    ])
    const h = moveHarness(server)
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    // 服务器上已经被别的手机改过标题和时间，手机里还是旧的。
    const latest = server.events.get('e1')!
    server.events.set('e1', {
      ...latest,
      title: '服务器新标题',
      startTime: '11:00',
      endTime: '12:00',
      categoryId: 'other',
      remindMinutes: 15,
      saveId: 'server-save',
    })
    const oldItem = findItem(h.store, 'e1', '2026-12-24')!
    expect(oldItem.title).toBe('手机里的旧标题')
    expect(h.store.moveItem(oldItem, '2026-12-19')).toBe(true)
    // 界面马上挪到新日子，旧日子先看不到。
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeDefined()
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeUndefined()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已挪到 12月19日',
      actionLabel: '撤销',
      action: 'undo',
    })
    await flush()
    expect(h.calls.getEvent).toEqual(['e1'])
    expect(server.updateCalls).toHaveLength(1)
    const body = server.updateCalls[0]!.body
    expect(body.scope).toBe('all')
    expect(body.baseSaveId).toBe('server-save')
    expect(body.input).toMatchObject({
      title: '服务器新标题',
      date: '2026-12-19',
      startTime: '11:00',
      endTime: '12:00',
      categoryId: 'other',
      remindMinutes: 15,
    })
    const moved = findItem(h.store, 'e1', '2026-12-19')!
    expect(moved.title).toBe('服务器新标题')
    expect(moved.startTime).toBe('11:00')
    expect(h.store.getEvent('e1')?.date).toBe('2026-12-19')
    expect(h.store.getSnapshot().toast?.message).toBe('已挪到 12月19日')
  })

  it('截止、全天、跨半夜都只改日期，原来时间不变', async () => {
    const server = createFakeServer([
      event({
        id: 'dead',
        date: '2026-12-24',
        kind: 'deadline',
        allDay: false,
        startTime: '23:59',
        endTime: null,
      }),
      event({
        id: 'day',
        date: '2026-12-24',
        allDay: true,
        startTime: null,
        endTime: null,
        remindMinutes: 480,
      }),
      event({
        id: 'night',
        date: '2026-12-24',
        startTime: '22:00',
        endTime: '00:30',
      }),
    ])
    const h = moveHarness(server)
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    for (const id of ['dead', 'day', 'night']) {
      const item = findItem(h.store, id, '2026-12-24')!
      expect(h.store.moveItem(item, '2026-12-19')).toBe(true)
    }
    await flush()
    expect(findItem(h.store, 'dead', '2026-12-19')).toMatchObject({
      kind: 'deadline',
      startTime: '23:59',
    })
    expect(findItem(h.store, 'day', '2026-12-19')).toMatchObject({
      allDay: true,
      startTime: null,
    })
    expect(findItem(h.store, 'night', '2026-12-19')).toMatchObject({
      startTime: '22:00',
      endTime: '00:30',
    })
    expect(findItem(h.store, 'night', '2026-12-24')).toBeUndefined()
  })

  it('重复的只改这一次：patch 只多 date，已有的单次标题、时间、完成都留着；再拖同一次还是同一条', async () => {
    const base = weekly('s1', '2026-12-01')
    const override: EventOverrideDto = {
      id: 'o1',
      eventId: 's1',
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: { title: '只这次改的标题', startTime: '20:00' },
      completedAt: '2026-12-15T02:00:00.000Z',
    }
    const server = createFakeServer([base], [override])
    const h = moveHarness(server)
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const before = findItem(h.store, 's1', '2026-12-15')!
    expect(before.completed).toBe(true)
    expect(h.store.moveItem(before, '2026-12-19')).toBe(true)
    await flush()
    expect(server.updateCalls).toHaveLength(1)
    const body = server.updateCalls[0]!.body
    expect(body.scope).toBe('one')
    expect(body.occurrenceDate).toBe('2026-12-15')
    expect(body.input).toMatchObject({
      date: '2026-12-19',
      title: '只这次改的标题',
      startTime: '20:00',
    })
    const stored = server.overrides.get('s1|2026-12-15')!
    expect(stored.occurrenceDate).toBe('2026-12-15')
    expect(stored.patch).toEqual({
      title: '只这次改的标题',
      startTime: '20:00',
      date: '2026-12-19',
    })
    expect(stored.completedAt).toBe('2026-12-15T02:00:00.000Z')
    const moved = findItem(h.store, 's1', '2026-12-19')!
    expect(moved.originalDate).toBe('2026-12-15')
    expect(moved.completed).toBe(true)
    expect(moved.title).toBe('只这次改的标题')
    expect(findItem(h.store, 's1', '2026-12-15')).toBeUndefined()
    // 别的那几次照旧。
    expect(findItem(h.store, 's1', '2026-12-22')).toBeDefined()
    expect(findItem(h.store, 's1', '2026-12-08')).toBeDefined()

    // 拖到别处后再拖同一次：还是同一（事件、原始日期），不会多出来一条。
    const again = findItem(h.store, 's1', '2026-12-19')!
    expect(h.store.moveItem(again, '2026-12-21')).toBe(true)
    await flush()
    expect(server.updateCalls).toHaveLength(2)
    expect(server.updateCalls[1]!.body.occurrenceDate).toBe('2026-12-15')
    expect(server.updateCalls[1]!.body.scope).toBe('one')
    const overrides = [...server.overrides.values()].filter(
      (item) => item.eventId === 's1',
    )
    expect(overrides).toHaveLength(1)
    expect(overrides[0]!.patch).toEqual({
      title: '只这次改的标题',
      startTime: '20:00',
      date: '2026-12-21',
    })
    expect(findItem(h.store, 's1', '2026-12-21')).toBeDefined()
  })

  it('拿最新时发现日期已经在别处改过：不存，显示最新的，提示没存上', async () => {
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24', title: '旧的' }),
    ])
    const h = moveHarness(server)
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')!
    server.events.set('e1', {
      ...server.events.get('e1')!,
      date: '2026-12-25',
      title: '别处挪过的',
      saveId: 'other',
    })
    expect(h.store.moveItem(item, '2026-12-19')).toBe(true)
    await flush()
    expect(server.updateCalls).toHaveLength(0)
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeUndefined()
    expect(findItem(h.store, 'e1', '2026-12-25')?.title).toBe('别处挪过的')
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
      actionLabel: '知道了',
      action: 'none',
    })
  })

  it('只是别的字段变了：照样挪，用最新内容，不拿手机里的旧内容盖回去', async () => {
    const server = createFakeServer([
      event({
        id: 's1',
        date: '2026-12-01',
        title: '旧标题',
        repeat: { type: 'weekly' },
        rule: { type: 'rrule', rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO' },
      }),
    ])
    const h = moveHarness(server)
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 's1', '2026-12-15')!
    // 另一台手机改了这一次的标题和时间（单次改动）。
    server.overrides.set('s1|2026-12-15', {
      id: 'o1',
      eventId: 's1',
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: { title: '别处改的新标题', startTime: '20:00' },
      completedAt: null,
    })
    expect(h.store.moveItem(item, '2026-12-19')).toBe(true)
    await flush()
    expect(server.updateCalls).toHaveLength(1)
    const body = server.updateCalls[0]!.body
    expect(body.input).toMatchObject({
      title: '别处改的新标题',
      startTime: '20:00',
      date: '2026-12-19',
    })
    expect(server.overrides.get('s1|2026-12-15')?.patch).toEqual({
      title: '别处改的新标题',
      startTime: '20:00',
      date: '2026-12-19',
    })
    const moved = findItem(h.store, 's1', '2026-12-19')!
    expect(moved.title).toBe('别处改的新标题')
    expect(moved.startTime).toBe('20:00')
  })

  it('拿最新时已经被删了（或那一次被取消了）：收走并提示', async () => {
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24' }),
      weekly('s1', '2026-12-01'),
    ])
    const h = moveHarness(server)
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')!
    server.deleted.add('e1')
    expect(h.store.moveItem(item, '2026-12-19')).toBe(true)
    await flush()
    expect(server.updateCalls).toHaveLength(0)
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeUndefined()
    expect(h.store.getEvent('e1')).toBeUndefined()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '这条已经删掉了',
      actionLabel: '知道了',
    })

    const occurrence = findItem(h.store, 's1', '2026-12-15')!
    server.overrides.set('s1|2026-12-15', {
      id: 'cancel',
      eventId: 's1',
      occurrenceDate: '2026-12-15',
      action: 'cancel',
      patch: {},
      completedAt: null,
    })
    expect(h.store.moveItem(occurrence, '2026-12-19')).toBe(true)
    await flush()
    expect(findItem(h.store, 's1', '2026-12-15')).toBeUndefined()
    expect(findItem(h.store, 's1', '2026-12-19')).toBeUndefined()
    expect(h.store.getSnapshot().toast?.message).toBe('这条已经删掉了')
  })
})

describe('断线、失败、核对和撤销', () => {
  it('发出去没收到回应：用保存编号核对，服务器上有了就算成功，不重发不重复挪', async () => {
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24' }),
    ])
    let failOnce = true
    const h = moveHarness(server, {
      update: async (eventId, body, state) => {
        const result = applyUpdate(state, eventId, body)
        if (failOnce) {
          failOnce = false
          throw new NetworkError()
        }
        return result
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')!
    expect(h.store.moveItem(item, '2026-12-19')).toBe(true)
    await flush()
    expect(server.updateCalls).toHaveLength(1)
    expect(h.calls.getEvent).toEqual(['e1', 'e1'])
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeDefined()
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeUndefined()
    expect(h.store.getSnapshot().toast?.message).toBe('已挪到 12月19日')
  })

  it('回应丢了但服务器没存上：挪回原来那天并提示；500 也一样；404 收走', async () => {
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24' }),
      event({ id: 'e2', date: '2026-12-24' }),
      event({ id: 'e3', date: '2026-12-24' }),
    ])
    let mode: 'network' | '500' | '404' = 'network'
    const h = moveHarness(server, {
      update: async (eventId) => {
        if (mode === 'network') throw new NetworkError()
        if (mode === '500') {
          throw new ApiError(500, 'INTERNAL', '坏了')
        }
        server.deleted.add(eventId)
        throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const e1 = findItem(h.store, 'e1', '2026-12-24')!
    expect(h.store.moveItem(e1, '2026-12-19')).toBe(true)
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeDefined()
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeUndefined()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
      actionLabel: '知道了',
    })

    mode = '500'
    const e2 = findItem(h.store, 'e2', '2026-12-24')!
    expect(h.store.moveItem(e2, '2026-12-19')).toBe(true)
    await flush()
    expect(findItem(h.store, 'e2', '2026-12-24')).toBeDefined()
    expect(h.store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')

    mode = '404'
    const e3 = findItem(h.store, 'e3', '2026-12-24')!
    expect(h.store.moveItem(e3, '2026-12-19')).toBe(true)
    await flush()
    expect(h.store.getEvent('e3')).toBeUndefined()
    expect(findItem(h.store, 'e3', '2026-12-24')).toBeUndefined()
    expect(h.store.getSnapshot().toast?.message).toBe('这条已经删掉了')
  })

  it('409 用最新编号接着存；最新日期变了就不挪', async () => {
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24', title: '旧' }),
      event({ id: 'e2', date: '2026-12-24', title: '旧2' }),
    ])
    let e1Conflict = false
    let e2Conflict = false
    const h = moveHarness(server, {
      update: async (eventId, body, state) => {
        if (eventId === 'e1' && !e1Conflict) {
          e1Conflict = true
          state.events.set('e1', {
            ...state.events.get('e1')!,
            title: '刚改的新标题',
            saveId: 'newer',
          })
          throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
        }
        if (eventId === 'e2' && !e2Conflict) {
          e2Conflict = true
          state.events.set('e2', {
            ...state.events.get('e2')!,
            date: '2026-12-26',
            saveId: 'newer',
          })
          throw new ApiError(409, 'INVALID_INPUT', '这条安排已经变了')
        }
        return applyUpdate(state, eventId, body)
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const e1 = findItem(h.store, 'e1', '2026-12-24')!
    expect(h.store.moveItem(e1, '2026-12-19')).toBe(true)
    await flush()
    await flush()
    await flush()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(server.updateCalls.filter((item) => item.eventId === 'e1')).toHaveLength(1)
    expect(
      server.updateCalls.filter((item) => item.eventId === 'e1')[0]!.body
        .baseSaveId,
    ).toBe('newer')
    expect(
      server.updateCalls.filter((item) => item.eventId === 'e1')[0]!.body
        .input.title,
    ).toBe('刚改的新标题')
    expect(findItem(h.store, 'e1', '2026-12-19')?.title).toBe('刚改的新标题')

    const e2 = findItem(h.store, 'e2', '2026-12-24')!
    expect(h.store.moveItem(e2, '2026-12-19')).toBe(true)
    await flush()
    await flush()
    await flush()
    expect(findItem(h.store, 'e2', '2026-12-19')).toBeUndefined()
    expect(findItem(h.store, 'e2', '2026-12-26')).toBeDefined()
    expect(h.store.getSnapshot().toast?.message).toBe('没存上，已经改回来了')
  })

  it('撤销：日期、完成、单次改动都回到拖之前；撤销没存上留在新日子提示没存上', async () => {
    const base = weekly('s1', '2026-12-01')
    const server = createFakeServer(
      [base],
      [
        {
          id: 'o1',
          eventId: 's1',
          occurrenceDate: '2026-12-15',
          action: 'modify',
          patch: { title: '单次标题', startTime: '20:00' },
          completedAt: '2026-12-15T02:00:00.000Z',
        },
      ],
    )
    const h = moveHarness(server)
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 's1', '2026-12-15')!
    expect(h.store.moveItem(item, '2026-12-19')).toBe(true)
    await flush()
    expect(h.store.getSnapshot().toast?.message).toBe('已挪到 12月19日')
    h.store.undoToast()
    await flush()
    expect(server.updateCalls).toHaveLength(2)
    expect(server.updateCalls[1]!.body).toMatchObject({
      scope: 'one',
      occurrenceDate: '2026-12-15',
    })
    expect(server.updateCalls[1]!.body.input.date).toBe('2026-12-15')
    const restored = findItem(h.store, 's1', '2026-12-15')!
    expect(restored.completed).toBe(true)
    expect(restored.title).toBe('单次标题')
    expect(restored.startTime).toBe('20:00')
    expect(findItem(h.store, 's1', '2026-12-19')).toBeUndefined()
    expect(server.overrides.get('s1|2026-12-15')?.patch).toEqual({
      title: '单次标题',
      startTime: '20:00',
    })
    expect(server.overrides.get('s1|2026-12-15')?.completedAt).toBe(
      '2026-12-15T02:00:00.000Z',
    )

    // 撤销没存上：留在新日子，提示没存上。
    let failUndo = false
    const server2 = createFakeServer([event({ id: 'e1', date: '2026-12-24' })])
    const h2 = moveHarness(server2, {
      update: async (eventId, body, state) => {
        if (failUndo) {
          throw new ApiError(500, 'INTERNAL', '坏了')
        }
        return applyUpdate(state, eventId, body)
      },
    })
    h2.store.setAuth('alice')
    h2.store.setRanges(RANGE_DEC)
    await flush()
    const item2 = findItem(h2.store, 'e1', '2026-12-24')!
    h2.store.moveItem(item2, '2026-12-19')
    await flush()
    await flush()
    failUndo = true
    h2.store.undoToast()
    await flush()
    await flush()
    await flush()
    expect(findItem(h2.store, 'e1', '2026-12-19')).toBeDefined()
    expect(h2.store.getSnapshot().toast).toMatchObject({
      message: '没存上',
      actionLabel: '知道了',
    })
  })

  it('还在存的时候点撤销：等存完再撤，按顺序来', async () => {
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24' }),
    ])
    const gate = new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
    let release = (): void => undefined
    const wait = new Promise<void>((resolve) => {
      release = resolve
    })
    let first = true
    const order: string[] = []
    const h = moveHarness(server, {
      update: async (eventId, body, state) => {
        order.push(`start:${body.input.date}`)
        if (first) {
          first = false
          await wait
        }
        const result = applyUpdate(state, eventId, body)
        order.push(`end:${body.input.date}`)
        return result
      },
    })
    void gate
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')!
    h.store.moveItem(item, '2026-12-19')
    await flush()
    await flush()
    h.store.undoToast()
    await flush()
    await flush()
    expect(order).toEqual(['start:2026-12-19'])
    release()
    await flush()
    await flush()
    await flush()
    expect(order).toEqual([
      'start:2026-12-19',
      'end:2026-12-19',
      'start:2026-12-24',
      'end:2026-12-24',
    ])
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeDefined()
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeUndefined()
  })

  it('连着拖同一条按顺序来；拖完马上勾也按顺序来；不同两条互不影响', async () => {
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24' }),
      event({ id: 'e2', date: '2026-12-24' }),
    ])
    let releaseFirst = (): void => undefined
    let firstGate: Promise<void> | null = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const order: string[] = []
    const h = moveHarness(server, {
      update: async (eventId, body, state) => {
        order.push(`u:${eventId}:${body.input.date}`)
        if (eventId === 'e1' && firstGate) {
          const gate = firstGate
          firstGate = null
          await gate
        }
        return applyUpdate(state, eventId, body)
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const e1 = findItem(h.store, 'e1', '2026-12-24')!
    h.store.moveItem(e1, '2026-12-19')
    await flush()
    // 界面上已经在 19 日了，接着拖到 20 日；同时拖另一条 e2 不会被 e1 的队列卡住。
    const movedOnce = findItem(h.store, 'e1', '2026-12-19')!
    h.store.moveItem(movedOnce, '2026-12-20')
    const e2 = findItem(h.store, 'e2', '2026-12-24')!
    h.store.moveItem(e2, '2026-12-18')
    await flush()
    // 等 e1 的第一次放行。
    releaseFirst()
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-20')).toBeDefined()
    expect(findItem(h.store, 'e2', '2026-12-18')).toBeDefined()
    expect(order).toEqual([
      'u:e1:2026-12-19',
      'u:e2:2026-12-18',
      'u:e1:2026-12-20',
    ])

    // 拖完马上勾：排在拖动后面，最后在新日子勾上了。
    const e2Moved = findItem(h.store, 'e2', '2026-12-18')!
    h.store.moveItem(e2Moved, '2026-12-17')
    const optimistic = findItem(h.store, 'e2', '2026-12-17')!
    h.store.toggleItem(optimistic)
    await flush()
    const done = findItem(h.store, 'e2', '2026-12-17')!
    expect(done.completed).toBe(true)
    expect(server.completionCalls).toEqual([
      { eventId: 'e2', occurrenceDate: '2026-12-17', completed: true },
    ])
  })

  it('跨月挪过去，界面上马上出现在目标月；原始数据没被本地改掉', async () => {
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-31' }),
    ])
    let release = (): void => undefined
    const wait = new Promise<void>((resolve) => {
      release = resolve
    })
    const h = moveHarness(server, {
      update: async (eventId, body, state) => {
        await wait
        return applyUpdate(state, eventId, body)
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-31')!
    h.store.moveItem(item, '2027-01-02')
    expect(findItem(h.store, 'e1', '2026-12-31')).toBeUndefined()
    expect(h.store.getMonthItems(JAN).find((x) => x.eventId === 'e1')?.date).toBe(
      '2027-01-02',
    )
    expect(h.store.getEvent('e1')?.date).toBe('2026-12-31')
    release()
    await flush()
    expect(h.store.getEvent('e1')?.date).toBe('2027-01-02')
  })
})


describe('拖动还在存时点勾：不重复的按最新的那天发', () => {
  it('挪动失败退回原来那天：勾按退回后的那天发并存上', async () => {
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24' }),
    ])
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let firstUpdate = true
    const h = moveHarness(server, {
      update: async (eventId, body, state) => {
        if (firstUpdate) {
          firstUpdate = false
          await gate
          throw new ApiError(500, 'INTERNAL', '坏了')
        }
        return applyUpdate(state, eventId, body)
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')!
    h.store.moveItem(item, '2026-12-19')
    await flush()
    // 还没存完，在 19 日点上勾。
    const optimistic = findItem(h.store, 'e1', '2026-12-19')!
    h.store.toggleItem(optimistic)
    await flush()
    expect(server.completionCalls).toHaveLength(0)
    release()
    await flush()
    await flush()
    await flush()
    expect(server.completionCalls).toEqual([
      { eventId: 'e1', occurrenceDate: '2026-12-24', completed: true },
    ])
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(true)
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeUndefined()
  })

  it('挪动失败退回后点掉勾：也按退回后的那天发并存上', async () => {
    const server = createFakeServer([
      event({
        id: 'e1',
        date: '2026-12-24',
        completedAt: '2026-12-23T01:00:00.000Z',
      }),
    ])
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let firstUpdate = true
    const h = moveHarness(server, {
      update: async (eventId, body, state) => {
        if (firstUpdate) {
          firstUpdate = false
          await gate
          throw new ApiError(500, 'INTERNAL', '坏了')
        }
        return applyUpdate(state, eventId, body)
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')!
    expect(item.completed).toBe(true)
    h.store.moveItem(item, '2026-12-19')
    await flush()
    const optimistic = findItem(h.store, 'e1', '2026-12-19')!
    expect(optimistic.completed).toBe(true)
    h.store.toggleItem(optimistic)
    await flush()
    release()
    await flush()
    await flush()
    await flush()
    expect(server.completionCalls).toEqual([
      { eventId: 'e1', occurrenceDate: '2026-12-24', completed: false },
    ])
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(false)
  })

  it('挪动成功以后再点勾、撤销以后点勾都按当时最新的那天发', async () => {
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24' }),
    ])
    const h = moveHarness(server)
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')!
    h.store.moveItem(item, '2026-12-19')
    await flush()
    await flush()
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeDefined()
    // 撤销回到 24 日以后点勾。
    h.store.undoToast()
    await flush()
    await flush()
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeDefined()
    const back = findItem(h.store, 'e1', '2026-12-24')!
    h.store.toggleItem(back)
    await flush()
    await flush()
    expect(server.completionCalls).toEqual([
      { eventId: 'e1', occurrenceDate: '2026-12-24', completed: true },
    ])
    expect(findItem(h.store, 'e1', '2026-12-24')?.completed).toBe(true)
  })
})


describe('失败提示不顶掉别的操作的撤销', () => {
  it('底部正放着删除的撤销：先不顶掉，等它收起来再提示没存上；新的撤销照旧顶掉旧的', async () => {
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24', title: '甲' }),
      event({ id: 'e2', date: '2026-12-26', title: '乙' }),
    ])
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const h = moveHarness(server, {
      update: async (eventId, body, state) => {
        if (eventId === 'e1') {
          await gate
          throw new ApiError(500, 'INTERNAL', '坏了')
        }
        return applyUpdate(state, eventId, body)
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const first = findItem(h.store, 'e1', '2026-12-24')!
    const second = findItem(h.store, 'e2', '2026-12-26')!
    h.store.moveItem(first, '2026-12-19')
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已挪到 12月19日',
      action: 'undo',
    })
    h.store.deleteItem(second, 'all')
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已删除',
      action: 'undo',
    })
    // 甲的挪动这时没存上：不能把乙的撤销顶掉。
    release()
    await flush()
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已删除',
      action: 'undo',
    })
    // 等乙的撤销收起来，再提示甲没存上。
    h.store.dismissToast()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
      action: 'none',
    })
    // 新的撤销照旧可以顶掉旧的提示。
    h.store.moveItem(findItem(h.store, 'e2', '2026-12-26')!, '2026-12-20')
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已挪到 12月20日',
      action: 'undo',
    })
  })
})


describe('回应丢了、核对也连不上：再核对两次，最后说不知道', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('核对失败隔 1 秒、3 秒再核对，三次都连不上才挪回并提示不知道；不重发挪动', async () => {
    vi.useFakeTimers()
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24' }),
    ])
    let patched = false
    const h = moveHarness(server, {
      update: async (eventId, body, state) => {
        applyUpdate(state, eventId, body)
        patched = true
        throw new NetworkError()
      },
      getEvent: async (eventId, state) => {
        if (patched) throw new NetworkError()
        const current = state.events.get(eventId)!
        return {
          event: structuredClone(current),
          overrides: overridesOf(state, eventId),
          deleted: false,
        }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')!
    h.store.moveItem(item, '2026-12-19')
    await flush()
    await flush()
    // 回应丢了，核对也连不上：先留在新日子，不提示、不重发。
    expect(server.updateCalls).toHaveLength(1)
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeDefined()
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeUndefined()
    expect(h.store.getSnapshot().toast?.message).toBe('已挪到 12月19日')
    expect(h.calls.getEvent).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(999)
    await flush()
    expect(h.calls.getEvent).toHaveLength(2)
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeDefined()

    await vi.advanceTimersByTimeAsync(1)
    await flush()
    expect(h.calls.getEvent).toHaveLength(3)
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeDefined()

    await vi.advanceTimersByTimeAsync(2999)
    await flush()
    expect(h.calls.getEvent).toHaveLength(3)

    await vi.advanceTimersByTimeAsync(1)
    await flush()
    await flush()
    expect(h.calls.getEvent).toHaveLength(4)
    expect(server.updateCalls).toHaveLength(1)
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeDefined()
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeUndefined()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '网断了，不知道挪过去没有',
      actionLabel: '知道了',
      action: 'none',
    })
    // 恢复联网或切回前台时重取：按服务器上真实的那天显示。
    await h.store.refresh()
    await flush()
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeDefined()
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeUndefined()
  })

  it('第 1 秒或第 3 秒核对出来已经存上：算成功，不弹不知道，不重发挪动', async () => {
    vi.useFakeTimers()
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24' }),
    ])
    let patched = false
    let verifyAttempts = 0
    const h = moveHarness(server, {
      update: async (eventId, body, state) => {
        applyUpdate(state, eventId, body)
        patched = true
        throw new NetworkError()
      },
      getEvent: async (eventId, state) => {
        if (patched) {
          verifyAttempts += 1
          if (verifyAttempts < 3) throw new NetworkError()
        }
        const current = state.events.get(eventId)!
        return {
          event: structuredClone(current),
          overrides: overridesOf(state, eventId),
          deleted: false,
        }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')!
    h.store.moveItem(item, '2026-12-19')
    await flush()
    await flush()
    expect(verifyAttempts).toBe(1)
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(verifyAttempts).toBe(2)
    await vi.advanceTimersByTimeAsync(3000)
    await flush()
    await flush()
    expect(verifyAttempts).toBe(3)
    expect(server.updateCalls).toHaveLength(1)
    expect(findItem(h.store, 'e1', '2026-12-19')).toBeDefined()
    expect(findItem(h.store, 'e1', '2026-12-24')).toBeUndefined()
    expect(h.store.getSnapshot().toast?.message).toBe('已挪到 12月19日')
  })

  it('退出登录或换人登录后马上停：不再核对，也不提示', async () => {
    vi.useFakeTimers()
    const server = createFakeServer([
      event({ id: 'e1', date: '2026-12-24' }),
    ])
    let patched = false
    const h = moveHarness(server, {
      update: async (eventId, body, state) => {
        applyUpdate(state, eventId, body)
        patched = true
        throw new NetworkError()
      },
      getEvent: async (eventId, state) => {
        if (patched) throw new NetworkError()
        const current = state.events.get(eventId)!
        return {
          event: structuredClone(current),
          overrides: overridesOf(state, eventId),
          deleted: false,
        }
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    const item = findItem(h.store, 'e1', '2026-12-24')!
    h.store.moveItem(item, '2026-12-19')
    await flush()
    await flush()
    expect(h.calls.getEvent).toHaveLength(2)
    h.store.signOut()
    await vi.advanceTimersByTimeAsync(5000)
    await flush()
    expect(h.calls.getEvent).toHaveLength(2)
    expect(server.updateCalls).toHaveLength(1)
    expect(h.store.getSnapshot().toast).toBeNull()

    vi.useRealTimers()
    vi.useFakeTimers()
    const server2 = createFakeServer([
      event({ id: 'e1', date: '2026-12-24' }),
    ])
    let patched2 = false
    const h2 = moveHarness(server2, {
      update: async (eventId, body, state) => {
        applyUpdate(state, eventId, body)
        patched2 = true
        throw new NetworkError()
      },
      getEvent: async (eventId, state) => {
        if (patched2) throw new NetworkError()
        const current = state.events.get(eventId)!
        return {
          event: structuredClone(current),
          overrides: overridesOf(state, eventId),
          deleted: false,
        }
      },
    })
    h2.store.setAuth('alice')
    h2.store.setRanges(RANGE_DEC)
    await flush()
    const item2 = findItem(h2.store, 'e1', '2026-12-24')!
    h2.store.moveItem(item2, '2026-12-19')
    await flush()
    await flush()
    expect(h2.calls.getEvent).toHaveLength(2)
    h2.store.setAuth('bob')
    await vi.advanceTimersByTimeAsync(5000)
    await flush()
    expect(h2.calls.getEvent).toHaveLength(2)
    expect(server2.updateCalls).toHaveLength(1)
    expect(h2.store.getSnapshot().toast).toBeNull()
  })
})


/** 底部提示排队用的小仓库：日程在 state 里，失败和恢复可以用闸门卡住。 */
function toastHarness(
  initial: EventDto[],
  options: {
    update?: (
      eventId: string,
      body: UpdateEventRequest,
      state: Map<string, EventDto>,
    ) => Promise<EventMutationResult>
    deleteEvent?: (
      eventId: string,
      state: Map<string, EventDto>,
    ) => Promise<{ scope: 'all' }>
    restoreEvent?: (
      eventId: string,
      state: Map<string, EventDto>,
    ) => Promise<{ event: EventDto }>
    setCompletion?: (
      eventId: string,
      occurrenceDate: string,
      completed: boolean,
    ) => Promise<{ event: EventDto }>
  } = {},
) {
  const originals = new Map(
    initial.map((item) => [item.id, structuredClone(item)]),
  )
  const state = new Map(initial.map((item) => [item.id, structuredClone(item)]))
  const applyMove = (
    eventId: string,
    body: UpdateEventRequest,
  ): EventMutationResult => {
    const current = state.get(eventId)
    if (!current) throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
    const updated = {
      ...structuredClone(current),
      date: body.input.date,
      saveId: body.saveId,
    }
    state.set(eventId, updated)
    return { event: structuredClone(updated) }
  }
  const h = createHarness({
    listEvents: async () => ({
      events: [...state.values()].map((item) => structuredClone(item)),
      overrides: [],
    }),
    getEvent: async (eventId) => {
      const current = state.get(eventId)
      const base = current ?? originals.get(eventId)
      if (!base) throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
      return {
        event: structuredClone(base),
        overrides: [],
        deleted: current === undefined,
      }
    },
    updateEvent: async (eventId, body) => {
      if (options.update) return options.update(eventId, body, state)
      return applyMove(eventId, body)
    },
    deleteEvent: async (eventId) => {
      if (options.deleteEvent) return options.deleteEvent(eventId, state)
      state.delete(eventId)
      return { scope: 'all' as const }
    },
    restoreEvent: async (eventId) => {
      if (options.restoreEvent) return options.restoreEvent(eventId, state)
      const original = originals.get(eventId) ?? state.get(eventId)
      if (!original) throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
      const restored = structuredClone(original)
      state.set(eventId, restored)
      return { event: structuredClone(restored) }
    },
    setCompletion: async (eventId, _occurrenceDate, completed) => {
      if (options.setCompletion) {
        return options.setCompletion(eventId, _occurrenceDate, completed)
      }
      const current = state.get(eventId)
      if (!current) throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
      const updated = {
        ...structuredClone(current),
        completedAt: completed ? '2026-12-24T01:00:00.000Z' : null,
      }
      state.set(eventId, updated)
      return { event: structuredClone(updated) }
    },
  })
  return { h, state }
}

describe('底部提示排队，一条都不丢', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('等着的失败提示按先后出来、一样的字只留一条；新的撤销马上出来还留在队外', async () => {
    const failGate = deferred<void>()
    const deleteGate = deferred<void>()
    const initial = [
      event({ id: 'eA', date: '2026-12-24', title: '甲' }),
      event({ id: 'eB', date: '2026-12-24', title: '乙' }),
      event({ id: 'eC', date: '2026-12-24', title: '丙' }),
      event({ id: 'eD', date: '2026-12-24', title: '丁' }),
      event({ id: 'eE', date: '2026-12-24', title: '戊' }),
    ]
    const { h } = toastHarness(initial, {
      deleteEvent: async (eventId, state) => {
        if (eventId === 'eC') {
          await deleteGate.promise
          throw new ApiError(500, 'INTERNAL', '坏了')
        }
        state.delete(eventId)
        return { scope: 'all' as const }
      },
      update: async (eventId, body, state) => {
        if (eventId === 'eA') {
          await failGate.promise
          throw new ApiError(500, 'INTERNAL', '坏了')
        }
        const current = state.get(eventId)
        if (!current) throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
        const updated = {
          ...structuredClone(current),
          date: body.input.date,
          saveId: body.saveId,
        }
        state.set(eventId, updated)
        return { event: structuredClone(updated) }
      },
      setCompletion: async () => {
        throw new ApiError(500, 'INTERNAL', '坏了')
      },
    })
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    // 甲的挪动先开始（自己的撤销）；丙、乙的删除把底部换成乙的撤销。
    h.store.moveItem(
      findItem(h.store, 'eA', '2026-12-24')!,
      '2026-12-19',
    )
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已挪到 12月19日',
      action: 'undo',
    })
    h.store.deleteItem(findItem(h.store, 'eC', '2026-12-24')!, 'all')
    h.store.deleteItem(findItem(h.store, 'eB', '2026-12-24')!, 'all')
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已删除',
      action: 'undo',
    })
    // 丙没删掉、甲没存上：都排在乙的撤销后面，一条不丢。
    deleteGate.resolve()
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已删除',
      action: 'undo',
    })
    failGate.resolve()
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已删除',
      action: 'undo',
    })
    // 勾选没存上的提示走同一条路；同样的字只留一条。
    h.store.toggleItem(findItem(h.store, 'eA', '2026-12-24')!)
    await flush()
    await flush()
    h.store.toggleItem(findItem(h.store, 'eA', '2026-12-24')!)
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已删除',
      action: 'undo',
    })
    // 乙的撤销收起来：先出丙，再出甲，然后才是空的。
    h.store.dismissToast()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没删掉，已经放回来了',
      actionLabel: '知道了',
      action: 'none',
    })
    h.store.dismissToast()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
      actionLabel: '知道了',
      action: 'none',
    })
    h.store.dismissToast()
    expect(h.store.getSnapshot().toast).toBeNull()
    // 新的撤销照旧马上出来，不排在后面。
    h.store.moveItem(
      findItem(h.store, 'eD', '2026-12-24')!,
      '2026-12-19',
    )
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已挪到 12月19日',
      action: 'undo',
    })
    h.store.toggleItem(findItem(h.store, 'eA', '2026-12-24')!)
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已挪到 12月19日',
      action: 'undo',
    })
    h.store.moveItem(
      findItem(h.store, 'eE', '2026-12-24')!,
      '2026-12-18',
    )
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已挪到 12月18日',
      action: 'undo',
    })
    h.store.dismissToast()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
    })
  })

  it('退出登录、换人登录把等着的提示清空', async () => {
    const failGate = deferred<void>()
    const { h } = toastHarness(
      [
        event({ id: 'eA', date: '2026-12-24', title: '甲' }),
        event({ id: 'eB', date: '2026-12-24', title: '乙' }),
        event({ id: 'eC', date: '2026-12-24', title: '丙' }),
      ],
      {
        update: async (eventId, body, state) => {
          if (eventId === 'eA') {
            await failGate.promise
            throw new ApiError(500, 'INTERNAL', '坏了')
          }
          const current = state.get(eventId)
          if (!current) throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
          const updated = {
            ...structuredClone(current),
            date: body.input.date,
            saveId: body.saveId,
          }
          state.set(eventId, updated)
          return { event: structuredClone(updated) }
        },
      },
    )
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    h.store.moveItem(
      findItem(h.store, 'eA', '2026-12-24')!,
      '2026-12-19',
    )
    h.store.deleteItem(findItem(h.store, 'eB', '2026-12-24')!, 'all')
    await flush()
    failGate.resolve()
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已删除',
      action: 'undo',
    })
    h.store.signOut()
    expect(h.store.getSnapshot().toast).toBeNull()
    h.store.setAuth('bob')
    h.store.setRanges(RANGE_DEC)
    await flush()
    h.store.moveItem(
      findItem(h.store, 'eC', '2026-12-24')!,
      '2026-12-19',
    )
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已挪到 12月19日',
    })
    h.store.dismissToast()
    expect(h.store.getSnapshot().toast).toBeNull()
  })

  it('点了乙的删除撤销：等它真的找回来以后才轮到甲的提示', async () => {
    const failGate = deferred<void>()
    const restoreGate = deferred<void>()
    const bEvent = event({ id: 'eB', date: '2026-12-24', title: '乙' })
    const { h, state } = toastHarness(
      [event({ id: 'eA', date: '2026-12-24', title: '甲' }), bEvent],
      {
        update: async (eventId, body, current) => {
          if (eventId === 'eA') {
            await failGate.promise
            throw new ApiError(500, 'INTERNAL', '坏了')
          }
          const eventNow = current.get(eventId)
          if (!eventNow) throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
          const updated = {
            ...structuredClone(eventNow),
            date: body.input.date,
            saveId: body.saveId,
          }
          current.set(eventId, updated)
          return { event: structuredClone(updated) }
        },
        restoreEvent: async () => {
          await restoreGate.promise
          const restored = structuredClone(bEvent)
          state.set(restored.id, restored)
          return { event: structuredClone(restored) }
        },
      },
    )
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    h.store.moveItem(
      findItem(h.store, 'eA', '2026-12-24')!,
      '2026-12-19',
    )
    h.store.deleteItem(findItem(h.store, 'eB', '2026-12-24')!, 'all')
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已删除',
      action: 'undo',
    })
    failGate.resolve()
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已删除',
      action: 'undo',
    })
    // 点了撤销：撤销还没回来，甲的提示不能冒出来。
    h.store.undoToast()
    h.store.dismissToast()
    expect(h.store.getSnapshot().toast).toBeNull()
    restoreGate.resolve()
    await flush()
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
      actionLabel: '知道了',
      action: 'none',
    })
  })

  it('点了乙的删除撤销但没撤销成：先出没撤销成，收起来再出甲的', async () => {
    const failGate = deferred<void>()
    const restoreGate = deferred<void>()
    const { h } = toastHarness(
      [
        event({ id: 'eA', date: '2026-12-24', title: '甲' }),
        event({ id: 'eB', date: '2026-12-24', title: '乙' }),
      ],
      {
        update: async (eventId, body, state) => {
          if (eventId === 'eA') {
            await failGate.promise
            throw new ApiError(500, 'INTERNAL', '坏了')
          }
          const current = state.get(eventId)
          if (!current) throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
          const updated = {
            ...structuredClone(current),
            date: body.input.date,
            saveId: body.saveId,
          }
          state.set(eventId, updated)
          return { event: structuredClone(updated) }
        },
        restoreEvent: async () => {
          await restoreGate.promise
          throw new ApiError(500, 'INTERNAL', '坏了')
        },
      },
    )
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    h.store.moveItem(
      findItem(h.store, 'eA', '2026-12-24')!,
      '2026-12-19',
    )
    h.store.deleteItem(findItem(h.store, 'eB', '2026-12-24')!, 'all')
    await flush()
    failGate.resolve()
    await flush()
    await flush()
    h.store.undoToast()
    h.store.dismissToast()
    expect(h.store.getSnapshot().toast).toBeNull()
    restoreGate.resolve()
    await flush()
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没撤销成，再试一次',
      actionLabel: '撤销',
      action: 'undo',
    })
    h.store.dismissToast()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
      actionLabel: '知道了',
      action: 'none',
    })
  })

  it('点了乙的挪动撤销：也等它真的成功或失败以后再出甲的提示', async () => {
    const failGate = deferred<void>()
    const undoGate = deferred<void>()
    let undoAttempt = false
    const { h } = toastHarness(
      [
        event({ id: 'eA', date: '2026-12-24', title: '甲' }),
        event({ id: 'eB', date: '2026-12-24', title: '乙' }),
      ],
      {
        update: async (eventId, body, state) => {
          if (eventId === 'eA') {
            await failGate.promise
            throw new ApiError(500, 'INTERNAL', '坏了')
          }
          if (eventId === 'eB' && undoAttempt) {
            await undoGate.promise
            throw new ApiError(500, 'INTERNAL', '坏了')
          }
          const current = state.get(eventId)
          if (!current) throw new ApiError(404, 'NOT_FOUND', '找不到这条安排')
          const updated = {
            ...structuredClone(current),
            date: body.input.date,
            saveId: body.saveId,
          }
          state.set(eventId, updated)
          return { event: structuredClone(updated) }
        },
      },
    )
    h.store.setAuth('alice')
    h.store.setRanges(RANGE_DEC)
    await flush()
    // 甲的挪动先开始，乙随后挪成功，底部是乙的撤销。
    h.store.moveItem(
      findItem(h.store, 'eA', '2026-12-24')!,
      '2026-12-18',
    )
    h.store.moveItem(
      findItem(h.store, 'eB', '2026-12-24')!,
      '2026-12-19',
    )
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已挪到 12月19日',
      action: 'undo',
    })
    failGate.resolve()
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '已挪到 12月19日',
      action: 'undo',
    })
    undoAttempt = true
    h.store.undoToast()
    h.store.dismissToast()
    expect(h.store.getSnapshot().toast).toBeNull()
    undoGate.resolve()
    await flush()
    await flush()
    await flush()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没存上',
      actionLabel: '知道了',
      action: 'none',
    })
    h.store.dismissToast()
    expect(h.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
      actionLabel: '知道了',
      action: 'none',
    })
  })

  it('现在放着的失败提示被新撤销顶掉：不到 1 秒放回队里，满 1 秒算看过了', async () => {
    let now = 10_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const make = () =>
      toastHarness(
        [
          event({ id: 'eA', date: '2026-12-24', title: '甲' }),
          event({ id: 'eB', date: '2026-12-24', title: '乙' }),
        ],
        {
          setCompletion: async () => {
            throw new ApiError(500, 'INTERNAL', '坏了')
          },
        },
      )
    // 不到 1 秒被顶掉：放回队里，撤销收起来以后还出来。
    const first = make()
    first.h.store.setAuth('alice')
    first.h.store.setRanges(RANGE_DEC)
    await flush()
    first.h.store.toggleItem(findItem(first.h.store, 'eA', '2026-12-24')!)
    await flush()
    await flush()
    expect(first.h.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
      action: 'none',
    })
    now += 900
    first.h.store.moveItem(
      findItem(first.h.store, 'eB', '2026-12-24')!,
      '2026-12-19',
    )
    await flush()
    await flush()
    expect(first.h.store.getSnapshot().toast).toMatchObject({
      message: '已挪到 12月19日',
      action: 'undo',
    })
    first.h.store.dismissToast()
    expect(first.h.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
      action: 'none',
    })
    // 满 1 秒算看过了：不再出来。
    now = 20_000
    const second = make()
    second.h.store.setAuth('alice')
    second.h.store.setRanges(RANGE_DEC)
    await flush()
    second.h.store.toggleItem(findItem(second.h.store, 'eA', '2026-12-24')!)
    await flush()
    await flush()
    expect(second.h.store.getSnapshot().toast).toMatchObject({
      message: '没存上，已经改回来了',
      action: 'none',
    })
    now += 1000
    second.h.store.moveItem(
      findItem(second.h.store, 'eB', '2026-12-24')!,
      '2026-12-19',
    )
    await flush()
    await flush()
    expect(second.h.store.getSnapshot().toast).toMatchObject({
      message: '已挪到 12月19日',
      action: 'undo',
    })
    second.h.store.dismissToast()
    expect(second.h.store.getSnapshot().toast).toBeNull()
  })
})
