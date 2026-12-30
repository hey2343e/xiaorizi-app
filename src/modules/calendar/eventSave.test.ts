import { describe, expect, it } from 'vitest'
import type { EventInput } from '../../../shared/schemas/index.ts'
import type {
  EventDto,
  EventMutationResult,
  EventOverrideDto,
  GetEventResult,
  UpdateEventRequest,
} from './calendarApi.ts'
import { ApiError } from '../../lib/api.ts'
import { blankEventForm, type EventFormState } from './eventForm.ts'
import { runEventSave, type EventSaveApi, type EventSaveHost } from './eventSaveFlow.ts'
import { makeReplayAttempt, type ReplayAttempt } from './saveReplay.ts'
import type { SavedMutationParams } from './calendarStoreTypes.ts'


const WEEKLY_RULE = {
  type: 'rrule' as const,
  rrule: 'FREQ=WEEKLY;BYDAY=TU;WKST=MO',
}

function weeklyEvent(
  date: string,
  extras: Partial<EventDto> = {},
): EventDto {
  return {
    id: 'e1',
    kind: 'event',
    title: '周会',
    note: '',
    categoryId: null,
    date,
    allDay: false,
    startTime: '18:00',
    endTime: '19:00',
    tz: 'Asia/Shanghai',
    remindMinutes: null,
    completedAt: null,
    saveId: 'base',
    repeat: { type: 'weekly' },
    rule: WEEKLY_RULE,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...extras,
  }
}

function weeklyInput(date: string): EventInput {
  return {
    kind: 'event',
    title: '周会',
    note: '',
    date,
    allDay: false,
    startTime: '18:00',
    endTime: '19:00',
    categoryId: null,
    remindMinutes: null,
    repeat: { type: 'weekly' },
  }
}

function formOf(
  event: EventDto,
  occurrenceDate: string,
  displayDate: string,
): EventFormState {
  const form = blankEventForm({
    date: displayDate,
    today: '2026-12-24',
    now: new Date('2026-12-24T09:00:00+08:00'),
    timeZone: 'Asia/Shanghai',
    categoryId: null,
  })
  return {
    ...form,
    kind: event.kind,
    title: event.title,
    note: event.note,
    date: displayDate,
    originalDate: occurrenceDate,
    allDay: event.allDay,
    eventStart: event.startTime ?? '09:00',
    eventEnd: event.endTime ?? '10:00',
    categoryId: event.categoryId,
    remindMinutes: event.remindMinutes,
    repeat: structuredClone(event.repeat),
  }
}

interface StubOptions {
  fetched?: EventDto
  fetchedOverrides?: EventOverrideDto[]
  fetchedDeleted?: boolean
  fetchedError?: unknown
  updateResult?: EventMutationResult
  updateError?: unknown
}

function createStub(options: StubOptions = {}) {
  const events = new Map<string, EventDto>()
  const overrides = new Map<string, EventOverrideDto[]>()
  const fetched: GetEventResult[] = []
  const updates: Array<{ id: string; body: UpdateEventRequest }> = []
  const writes: Array<{
    event: EventDto
    overrides: readonly EventOverrideDto[]
  }> = []
  const mutations: SavedMutationParams[] = []
  const host: EventSaveHost = {
    refresh: async () => true,
    getEvent: (id) => events.get(id),
    getOverrides: (id) => overrides.get(id) ?? [],
    putEvent: (event) => {
      events.set(event.id, event)
    },
    applyMutation: (params) => {
      mutations.push(params)
      events.set(params.result.event.id, params.result.event)
      if (params.result.newEvent) {
        events.set(params.result.newEvent.id, params.result.newEvent)
      }
    },
    applyFetchedEvent: (event, list) => {
      writes.push({ event, overrides: list })
      events.set(event.id, event)
      overrides.set(event.id, [...list])
    },
  }
  const api: EventSaveApi = {
    createEvent: async () => {
      throw new Error('没有准备新建')
    },
    updateEvent: async (id, body) => {
      updates.push({ id, body })
      if (options.updateError !== undefined) throw options.updateError
      if (options.updateResult) return options.updateResult
      throw new Error('没有准备更新结果')
    },
    getEvent: async (eventId) => {
      if (options.fetchedError !== undefined) throw options.fetchedError
      if (!options.fetched || options.fetched.id !== eventId) {
        throw new ApiError(404, 'NOT_FOUND', '找不到')
      }
      fetched.push({
        event: options.fetched,
        overrides: options.fetchedOverrides ?? [],
        deleted: options.fetchedDeleted ?? false,
      })
      return {
        event: options.fetched,
        overrides: options.fetchedOverrides ?? [],
        deleted: options.fetchedDeleted ?? false,
      }
    },
  }
  return {
    host,
    api,
    events,
    overrides,
    fetched,
    updates,
    writes,
    mutations,
  }
}

function attemptFor(event: EventDto, input: EventInput): ReplayAttempt {
  return makeReplayAttempt({
    kind: 'update',
    saveId: 'S1',
    eventId: event.id,
    occurrenceDate: '2026-12-15',
    scope: 'all',
    selectedScope: 'all',
    baseSaveId: 'base',
    input,
    formRepeat: input.repeat as EventInput['repeat'],
    beforeEvent: event,
    beforeOverrides: [],
  })
}

function weeklyForm(event: EventDto): EventFormState {
  return formOf(event, '2026-12-15', '2026-12-15')
}

describe('保存编号规则：不比较内容，只看服务器上的 saveId', () => {
  it('服务器编号还是 baseSaveId（日期没变）：不算已存好，照现在的表单正常发', async () => {
    const before = weeklyEvent('2026-12-01')
    const input = { ...weeklyInput('2026-12-22'), title: '改过的标题' }
    const form = { ...weeklyForm(before), date: '2026-12-22', title: '改过的标题' }
    const savedEvent = weeklyEvent('2026-12-08', {
      title: '改过的标题',
      saveId: 'S2',
    })
    const stub = createStub({
      fetched: before,
      updateResult: { event: savedEvent },
    })
    stub.host.putEvent(before)
    const result = await runEventSave({
      host: stub.host,
      api: stub.api,
      mode: 'edit',
      form,
      initial: weeklyForm(before),
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      baseSaveId: 'base',
      splitId: 'new-seg',
      attempts: [attemptFor(before, input)],
    })
    expect(result.kind).toBe('saved')
    expect(stub.updates).toHaveLength(1)
    expect(stub.updates[0]?.body.baseSaveId).toBe('base')
    expect(stub.updates[0]?.body.input.date).toBe('2026-12-22')
    expect(stub.updates[0]?.body.saveId).not.toBe('S1')
  })

  it('服务器编号是自己发过的 S1：算已经存好，不重发，把服务器日程写进本地', async () => {
    const before = weeklyEvent('2026-12-01')
    const input = weeklyInput('2026-12-22')
    const form = { ...weeklyForm(before), date: '2026-12-22' }
    const serverEvent = weeklyEvent('2026-12-08', { saveId: 'S1' })
    const serverOverride: EventOverrideDto = {
      id: 'o1',
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: { title: '单次改' },
      completedAt: null,
    }
    const stub = createStub({
      fetched: serverEvent,
      fetchedOverrides: [serverOverride],
    })
    stub.host.putEvent(before)
    const result = await runEventSave({
      host: stub.host,
      api: stub.api,
      mode: 'edit',
      form,
      initial: weeklyForm(before),
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      baseSaveId: 'base',
      splitId: 'new-seg',
      attempts: [attemptFor(before, input)],
    })
    expect(result.kind).toBe('saved')
    expect(stub.updates).toHaveLength(0)
    expect(stub.events.get('e1')?.saveId).toBe('S1')
    expect(stub.overrides.get('e1')).toEqual([serverOverride])
  })

  it('单次挪过日子的那条只改标题：编号对上就算存好，不看内容', async () => {
    const before = weeklyEvent('2026-12-01')
    const input = { ...weeklyInput('2026-12-23'), title: '新标题' }
    const form = {
      ...weeklyForm(before),
      date: '2026-12-23',
      title: '新标题',
    }
    const override: EventOverrideDto = {
      id: 'o1',
      eventId: 'e1',
      occurrenceDate: '2026-12-22',
      action: 'modify',
      patch: { date: '2026-12-23', title: '新标题' },
      completedAt: null,
    }
    const serverEvent = weeklyEvent('2026-12-01', {
      saveId: 'S1',
      title: '新标题',
    })
    const stub = createStub({
      fetched: serverEvent,
      fetchedOverrides: [override],
    })
    stub.host.putEvent(before)
    const result = await runEventSave({
      host: stub.host,
      api: stub.api,
      mode: 'edit',
      form,
      initial: weeklyForm(before),
      eventId: 'e1',
      occurrenceDate: '2026-12-22',
      scope: 'all',
      baseSaveId: 'base',
      splitId: 'new-seg',
      attempts: [
        makeReplayAttempt({
          kind: 'update',
          saveId: 'S1',
          eventId: 'e1',
          occurrenceDate: '2026-12-22',
          scope: 'all',
          selectedScope: 'all',
          baseSaveId: 'base',
          input,
          formRepeat: input.repeat as EventInput['repeat'],
          beforeEvent: before,
          beforeOverrides: [override],
        }),
      ],
    })
    expect(result.kind).toBe('saved')
    expect(stub.updates).toHaveLength(0)
    expect(stub.events.get('e1')?.saveId).toBe('S1')
  })

  it('别处勾了完成不算改过：编号没变，算已经存好，完成记录留着', async () => {
    const before = weeklyEvent('2026-12-01')
    const input = weeklyInput('2026-12-15')
    const form = { ...weeklyForm(before), title: '改标题' }
    const completedEvent = weeklyEvent('2026-12-01', {
      saveId: 'S1',
      title: '改标题',
      completedAt: '2026-12-02T00:00:00.000Z',
    })
    const completedOverride: EventOverrideDto = {
      id: 'o1',
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      action: 'modify',
      patch: {},
      completedAt: '2026-12-02T00:00:00.000Z',
    }
    const stub = createStub({
      fetched: completedEvent,
      fetchedOverrides: [completedOverride],
    })
    stub.host.putEvent(before)
    const attempt = attemptFor(before, {
      ...input,
      title: '改标题',
    })
    const result = await runEventSave({
      host: stub.host,
      api: stub.api,
      mode: 'edit',
      form,
      initial: weeklyForm(before),
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      baseSaveId: 'base',
      splitId: 'new-seg',
      attempts: [attempt],
    })
    expect(result.kind).toBe('saved')
    expect(stub.updates).toHaveLength(0)
    expect(stub.events.get('e1')?.completedAt).toBe(
      '2026-12-02T00:00:00.000Z',
    )
    expect(stub.overrides.get('e1')?.[0]?.completedAt).toBe(
      '2026-12-02T00:00:00.000Z',
    )
  })

  it('没存上但服务器只多了完成记录：编号还是 baseSaveId，照现在的表单正常发', async () => {
    const before = weeklyEvent('2026-12-01')
    const input = { ...weeklyInput('2026-12-15'), title: '改标题' }
    const form = { ...weeklyForm(before), title: '改标题' }
    const completedEvent = weeklyEvent('2026-12-01', {
      saveId: 'base',
      title: '周会',
      completedAt: '2026-12-02T00:00:00.000Z',
    })
    const savedEvent = weeklyEvent('2026-12-01', {
      saveId: 'S2',
      title: '改标题',
      completedAt: '2026-12-02T00:00:00.000Z',
    })
    const stub = createStub({
      fetched: completedEvent,
      updateResult: { event: savedEvent },
    })
    stub.host.putEvent(before)
    const result = await runEventSave({
      host: stub.host,
      api: stub.api,
      mode: 'edit',
      form,
      initial: weeklyForm(before),
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      baseSaveId: 'base',
      splitId: 'new-seg',
      attempts: [attemptFor(before, input)],
    })
    expect(result.kind).toBe('saved')
    expect(stub.updates).toHaveLength(1)
    expect(stub.updates[0]?.body.baseSaveId).toBe('base')
    expect(stub.updates[0]?.body.input.title).toBe('改标题')
  })

  it('接着往下存先看范围再看表单：范围变了就算表单一样也锁住', async () => {
    const before = weeklyEvent('2026-12-01')
    const input = weeklyInput('2026-12-15')
    const form = weeklyForm(before)
    const serverEvent = weeklyEvent('2026-12-01', { saveId: 'S1' })
    const stub = createStub({ fetched: serverEvent })
    stub.host.putEvent(before)
    const savedAttempt = makeReplayAttempt({
      kind: 'update',
      saveId: 'S1',
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      scope: 'one',
      selectedScope: 'one',
      baseSaveId: 'base',
      input,
      formRepeat: input.repeat as EventInput['repeat'],
      beforeEvent: before,
      beforeOverrides: [],
    })
    const result = await runEventSave({
      host: stub.host,
      api: stub.api,
      mode: 'edit',
      form,
      initial: weeklyForm(before),
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      baseSaveId: 'base',
      splitId: 'new-seg',
      attempts: [savedAttempt],
    })
    expect(result).toEqual({ kind: 'conflict', locked: true })
    expect(stub.updates).toHaveLength(0)
  })

  it('服务器把删掉的分类读成其他：编号对上就算存好，不重发', async () => {
    const before = weeklyEvent('2026-12-01', { categoryId: 'deleted' })
    const input = {
      ...weeklyInput('2026-12-15'),
      title: '改标题',
      categoryId: null,
    }
    const form = {
      ...weeklyForm(before),
      title: '改标题',
      categoryId: null,
    }
    const serverEvent = weeklyEvent('2026-12-01', {
      saveId: 'S1',
      title: '改标题',
      categoryId: 'other',
    })
    const stub = createStub({ fetched: serverEvent })
    stub.host.putEvent(before)
    const result = await runEventSave({
      host: stub.host,
      api: stub.api,
      mode: 'edit',
      form,
      initial: weeklyForm(before),
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      baseSaveId: 'base',
      splitId: 'new-seg',
      attempts: [attemptFor(before, input)],
    })
    expect(result.kind).toBe('saved')
    expect(stub.updates).toHaveLength(0)
    expect(stub.events.get('e1')?.categoryId).toBe('other')
  })

  it('存好的那一次后面还有没结果的发送：表单一样也再发一次，带新的保存编号', async () => {
    const before = weeklyEvent('2026-12-01')
    const input = weeklyInput('2026-12-15')
    const form = weeklyForm(before)
    const serverEvent = weeklyEvent('2026-12-01', {
      saveId: 'S1',
      title: '周会',
    })
    const savedEvent = weeklyEvent('2026-12-01', {
      saveId: 'S3',
      title: '周会',
    })
    const stub = createStub({
      fetched: serverEvent,
      updateResult: { event: savedEvent },
    })
    stub.host.putEvent({ ...before, saveId: 'S1' })
    const first = attemptFor(before, input)
    const second = makeReplayAttempt({
      kind: 'update',
      saveId: 'S2',
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      selectedScope: 'all',
      baseSaveId: 'S1',
      input: { ...input, title: '卡在路上的那版' },
      formRepeat: input.repeat as EventInput['repeat'],
      beforeEvent: { ...before, saveId: 'S1' },
      beforeOverrides: [],
    })
    const result = await runEventSave({
      host: stub.host,
      api: stub.api,
      mode: 'edit',
      form,
      initial: weeklyForm(before),
      eventId: 'e1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      baseSaveId: 'base',
      splitId: 'new-seg',
      attempts: [{ ...first, saveId: 'S1', input }, second],
    })
    expect(result.kind).toBe('saved')
    expect(stub.updates).toHaveLength(1)
    expect(stub.updates[0]?.body.baseSaveId).toBe('S1')
    expect(stub.updates[0]?.body.saveId).not.toBe('S1')
    expect(stub.updates[0]?.body.saveId).not.toBe('S2')
    expect(stub.updates[0]?.body.input.title).toBe('周会')
  })

  it('新建也一样：存好的那一次后面还有没结果的发送，表单一样也再发一次', async () => {
    const before = weeklyEvent('2026-12-01')
    const input = weeklyInput('2026-12-15')
    const form = { ...weeklyForm(before), date: '2026-12-15' }
    const createdEvent = weeklyEvent('2026-12-15', {
      id: 'create-1',
      saveId: 'S1',
    })
    const savedEvent = weeklyEvent('2026-12-15', {
      id: 'create-1',
      saveId: 'S3',
    })
    const stub = createStub({
      fetched: createdEvent,
      updateResult: { event: savedEvent },
    })
    const first = makeReplayAttempt({
      kind: 'create',
      saveId: 'S1',
      eventId: 'create-1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      selectedScope: 'all',
      baseSaveId: '',
      input,
      formRepeat: input.repeat as EventInput['repeat'],
      beforeOverrides: [],
    })
    const second = makeReplayAttempt({
      kind: 'create',
      saveId: 'S2',
      eventId: 'create-1',
      occurrenceDate: '2026-12-15',
      scope: 'all',
      selectedScope: 'all',
      baseSaveId: '',
      input: { ...input, title: '卡在路上的那版' },
      formRepeat: input.repeat as EventInput['repeat'],
      beforeOverrides: [],
    })
    const result = await runEventSave({
      host: stub.host,
      api: stub.api,
      mode: 'add',
      form,
      initial: form,
      createId: 'create-1',
      attempts: [first, second],
    })
    expect(result.kind).toBe('saved')
    expect(stub.updates).toHaveLength(1)
    expect(stub.updates[0]?.id).toBe('create-1')
    expect(stub.updates[0]?.body.baseSaveId).toBe('S1')
    expect(stub.updates[0]?.body.saveId).not.toBe('S1')
    expect(stub.updates[0]?.body.saveId).not.toBe('S2')
  })

  it('点开第一次选这次和以后：存好了但回应丢了，再改标题接着存到原来那条、按全部', async () => {
    const before = weeklyEvent('2026-12-01')
    const input = weeklyInput('2026-12-01')
    const form = {
      ...weeklyForm(before),
      date: '2026-12-01',
      title: '第二版',
    }
    const serverEvent = weeklyEvent('2026-12-01', {
      saveId: 'S1',
      title: '第一版',
    })
    const savedEvent = weeklyEvent('2026-12-01', {
      saveId: 'S2',
      title: '第二版',
    })
    const stub = createStub({
      fetched: serverEvent,
      updateResult: { event: savedEvent },
    })
    stub.host.putEvent({ ...before, saveId: 'S1' })
    const savedAttempt = makeReplayAttempt({
      kind: 'update',
      saveId: 'S1',
      eventId: 'e1',
      occurrenceDate: '2026-12-01',
      scope: 'after',
      selectedScope: 'after',
      baseSaveId: 'base',
      input: { ...input, title: '第一版' },
      formRepeat: input.repeat as EventInput['repeat'],
      beforeEvent: before,
      beforeOverrides: [],
      newId: 'new-seg',
    })
    const result = await runEventSave({
      host: stub.host,
      api: stub.api,
      mode: 'edit',
      form,
      initial: weeklyForm(before),
      eventId: 'e1',
      occurrenceDate: '2026-12-01',
      scope: 'after',
      baseSaveId: 'base',
      splitId: 'new-seg',
      attempts: [savedAttempt],
    })
    expect(result.kind).toBe('saved')
    expect(stub.updates).toHaveLength(1)
    expect(stub.updates[0]?.id).toBe('e1')
    expect(stub.updates[0]?.body.scope).toBe('all')
    expect(stub.updates[0]?.body.baseSaveId).toBe('S1')
    expect(stub.updates[0]?.body.input.title).toBe('第二版')
  })
})


describe('重复截止的每天提醒在三种范围里都留得住', () => {
  const DAILY = 3 * 1440 + 20 * 60

  for (const scope of ['one', 'after', 'all'] as const) {
    it(`只改${scope === 'one' ? '这一次' : scope === 'after' ? '这次和以后' : '全部'}时还带着每天提醒`, async () => {
      const before = weeklyEvent('2026-12-01', {
        kind: 'deadline',
        allDay: false,
        startTime: '23:59',
        endTime: null,
        remindMinutes: DAILY,
        repeat: { type: 'weekly' },
      })
      const initial: EventFormState = {
        ...weeklyForm(before),
        kind: 'deadline',
        allDay: false,
        deadlineTime: '23:59',
        eventStart: '23:59',
        eventEnd: '00:00',
        remindMinutes: null,
        deadlineRemindMinutes: DAILY,
      }
      const form = { ...initial, title: '改标题' }
      const saved = {
        ...before,
        title: '改标题',
        saveId: 'S2',
      }
      const stub = createStub({
        fetched: before,
        updateResult: {
          event: saved,
          ...(scope === 'after'
            ? { newEvent: { ...saved, id: 'new-seg', date: '2026-12-15' } }
            : {}),
        },
      })
      stub.host.putEvent(before)
      const input = {
        kind: 'deadline' as const,
        title: '改标题',
        note: '',
        date: '2026-12-15',
        allDay: false,
        startTime: '23:59',
        endTime: null,
        categoryId: null,
        remindMinutes: DAILY,
        repeat: { type: 'weekly' as const },
      }
      const attempt = makeReplayAttempt({
        kind: 'update',
        saveId: 'S1',
        eventId: 'e1',
        occurrenceDate: '2026-12-15',
        scope,
        selectedScope: scope,
        baseSaveId: 'base',
        input,
        formRepeat: input.repeat as EventInput['repeat'],
        beforeEvent: before,
        beforeOverrides: [],
        ...(scope === 'after' ? { newId: 'new-seg' } : {}),
      })
      const result = await runEventSave({
        host: stub.host,
        api: stub.api,
        mode: 'edit',
        form,
        initial,
        eventId: 'e1',
        occurrenceDate: '2026-12-15',
        scope,
        baseSaveId: 'base',
        splitId: 'new-seg',
        attempts: [attempt],
      })
      expect(result.kind).toBe('saved')
      // 输入里的每天提醒一直带着，发出去的范围也对
      expect(attempt.input.remindMinutes).toBe(DAILY)
      expect(stub.updates[0]?.body.scope).toBe(scope)
      expect(stub.updates[0]?.body.input.remindMinutes).toBe(DAILY)
    })
  }
})
