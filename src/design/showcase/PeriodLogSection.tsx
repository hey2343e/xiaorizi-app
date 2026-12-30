// /design 里的「今日记录」：能真的操作，状态只存在页面里；另有两种把手、断网和加减数字。

import { useState } from 'react'
import type { PeriodCycleDto } from '../../../shared/schemas/index.ts'
import { Button } from '../../components/ui/Button'
import { UndoToast } from '../../components/ui/UndoToast'
import { CameSheet } from '../../modules/period/CameSheet'
import { CycleSheet } from '../../modules/period/CycleSheet'
import { DayLogForm } from '../../modules/period/DayLogForm'
import { FlowLever } from '../../modules/period/FlowLever'
import { GoneSheet } from '../../modules/period/GoneSheet'
import { Stepper } from '../../modules/period/Stepper'
import { usePeriod } from '../../modules/period/usePeriod'
import { nextCustomSymptomId } from '../../modules/period/logLogic'
import {
  FLOW_HANDLE_OPTIONS,
  INTIMACY_NONE,
  createAllLogItems,
  createEmptyDayLog,
  customSymptomKey,
  isFlowRecorded,
  type CustomSymptom,
  type DayLog,
  type FlowValue,
} from '../../modules/period/logTypes'

function LivePeriodLog() {
  const { status, logs, symptoms, store, online, toast } = usePeriod()
  const [date, setDate] = useState('2026-12-16')
  const log = logs[date] ?? createEmptyDayLog()
  const items = createAllLogItems()
  const handle = FLOW_HANDLE_OPTIONS[0].value
  return (
    <section
      data-showcase="period-log-live"
      aria-label="连服务器的今日记录"
      className="flex min-w-0 flex-col gap-3"
    >
      <div role="heading" aria-level={3} className="hd-text-headline">
        连服务器的今日记录
      </div>
      <div className="flex flex-wrap gap-2">
        {['2026-12-16', '2026-12-15'].map((day) => (
          <button
            key={day}
            type="button"
            className="hd-chip"
            data-live-day={day}
            aria-pressed={date === day}
            onClick={() => setDate(day)}
          >
            {day === '2026-12-16' ? '12月16日' : '12月15日'}
          </button>
        ))}
      </div>
      <div className="hd-card min-w-0">
        {status === 'ready' ? (
          <DayLogForm
            date={date}
            log={log}
            items={items}
            handle={handle}
            customSymptoms={symptoms}
            disabled={!online}
            onChange={(patch) => store.updateLog(date, patch)}
            onAddSymptom={(name) =>
              store.addSymptom(name, date) ?? { id: `offline-${name}`, name }
            }
            onRemoveSymptom={(id) => store.removeSymptom(id)}
          />
        ) : (
          <p className="hd-text-body">
            {status === 'error' ? '记录没加载出来' : '加载中'}
          </p>
        )}
      </div>
      <UndoToast
        open={toast !== null}
        toastKey={toast?.key ?? 'period-live'}
        message={toast?.message ?? ''}
        actionLabel={toast?.actionLabel ?? '知道了'}
        duration={5000}
        onUndo={() => store.toastAction()}
        onConfirm={(key) =>
          store.dismissToast(typeof key === 'number' ? key : undefined)
        }
        onDismiss={(key) =>
          store.dismissToast(typeof key === 'number' ? key : undefined)
        }
        className="hd-toast--low"
      />
    </section>
  )
}

export function PeriodLogSection() {
  const [items] = useState(createAllLogItems)
  const [log, setLog] = useState<DayLog>(() => ({
    ...createEmptyDayLog(),
    symptoms: [customSymptomKey('c2')],
  }))
  const [customSymptoms, setCustomSymptoms] = useState<CustomSymptom[]>([
    { id: 'c1', name: '腰疼' },
    { id: 'c2', name: '老毛病', deleted: true },
  ])
  const [offlineLog] = useState<DayLog>(() => ({
    ...createEmptyDayLog(),
    flow: 'light',
    mood: 'calm',
    symptoms: ['cramps', customSymptomKey('c1')],
    discharge: 'milky',
    intimacy: INTIMACY_NONE,
    note: '断网时只能看，不能改。',
  }))
  const [budValue, setBudValue] = useState<FlowValue>(null)
  const [cloudValue, setCloudValue] = useState<FlowValue>(null)
  const [cycle, setCycle] = useState(28)
  const [days, setDays] = useState(5)
  const [cameNote, setCameNote] = useState('')
  const [demoSheet, setDemoSheet] = useState<
    'came' | 'gone' | 'add' | 'edit' | null
  >(null)
  const [demoResult, setDemoResult] = useState('')
  const [cameCycles, setCameCycles] = useState<PeriodCycleDto[]>([
    { id: 'demo-came-1', startDate: '2026-11-20', endDate: '2026-11-24' },
    { id: 'demo-came-2', startDate: '2026-12-08', endDate: '2026-12-10' },
  ])
  const [goneCycle, setGoneCycle] = useState<PeriodCycleDto>({
    id: 'demo-gone-1',
    startDate: '2026-12-14',
    endDate: null,
  })
  const [editCycles, setEditCycles] = useState<PeriodCycleDto[]>([
    { id: 'demo-edit-1', startDate: '2026-11-20', endDate: '2026-11-24' },
    { id: 'demo-edit-2', startDate: '2026-12-08', endDate: '2026-12-10' },
  ])
  const DEMO_TODAY = '2026-12-16'
  const [editIndex, setEditIndex] = useState<number | null>(null)

  const addSymptom = (name: string): CustomSymptom => {
    const trimmed = name.trim()
    const existing = customSymptoms.find((item) => item.name === trimmed)
    if (existing) {
      if (existing.deleted) {
        const restored: CustomSymptom = { ...existing, deleted: false }
        setCustomSymptoms((previous) =>
          previous.map((item) => (item.id === existing.id ? restored : item)),
        )
        return restored
      }
      return existing
    }
    const item: CustomSymptom = {
      id: nextCustomSymptomId(customSymptoms),
      name: trimmed,
    }
    setCustomSymptoms((previous) => [...previous, item])
    return item
  }

  const removeSymptom = (id: string): void => {
    // 删掉只是标记 deleted，名字留着，以前记过的日子还能显示。
    setCustomSymptoms((previous) =>
      previous.map((item) =>
        item.id === id ? { ...item, deleted: true } : item,
      ),
    )
  }

  const handle = FLOW_HANDLE_OPTIONS[0].value

  const handleLabel = (index: number): string => FLOW_HANDLE_OPTIONS[index].label
  const live =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('live') === '1'

  return (
    <section
      data-showcase="period-log"
      aria-labelledby="period-log-heading"
      className="flex min-w-0 flex-col gap-6"
    >
      <div
        id="period-log-heading"
        role="heading"
        aria-level={2}
        className="hd-text-title"
      >
        今日记录
      </div>

      <section className="flex min-w-0 flex-col gap-3">
        <p className="hd-text-sub">
          这一张能真的操作；状态只存在页面里，刷新就恢复成示例。
        </p>
        <div className="hd-card min-w-0">
          <DayLogForm
            date="2026-12-16"
            log={log}
            items={items}
            handle={handle}
            customSymptoms={customSymptoms}
            askCame={isFlowRecorded(log.flow)}
            onChange={(patch) =>
              setLog((previous) => ({ ...previous, ...patch }))
            }
            onCame={() => setCameNote('这里只演示按钮，弹窗在下一份做。')}
            onAddSymptom={addSymptom}
            onRemoveSymptom={removeSymptom}
          />
          {cameNote ? (
            <p className="hd-text-sub pt-2" role="status">
              {cameNote}
            </p>
          ) : null}
        </div>
      </section>

      <section className="flex min-w-0 flex-col gap-3">
        <div role="heading" aria-level={3} className="hd-text-headline">
          两种把手
        </div>
        <div className="hd-card flex min-w-0 flex-col gap-4">
          <div className="min-w-0">
            <p className="hd-text-sub">{handleLabel(0)}</p>
            <FlowLever
              value={budValue}
              onChange={setBudValue}
              handle={FLOW_HANDLE_OPTIONS[0].value}
              label={`${handleLabel(0)}把手`}
            />
          </div>
          <div className="min-w-0">
            <p className="hd-text-sub">{handleLabel(1)}</p>
            <FlowLever
              value={cloudValue}
              onChange={setCloudValue}
              handle={FLOW_HANDLE_OPTIONS[1].value}
              label={`${handleLabel(1)}把手`}
            />
          </div>
        </div>
      </section>

      <section className="flex min-w-0 flex-col gap-3">
        <div role="heading" aria-level={3} className="hd-text-headline">
          断网时
        </div>
        <div className="hd-card min-w-0">
          <DayLogForm
            date="2026-12-15"
            log={offlineLog}
            items={items}
            handle={FLOW_HANDLE_OPTIONS[1].value}
            customSymptoms={customSymptoms}
            disabled
            onChange={() => undefined}
            onCame={() => undefined}
            onAddSymptom={addSymptom}
            onRemoveSymptom={removeSymptom}
          />
        </div>
      </section>
      {live ? <LivePeriodLog /> : null}

      <section className="flex min-w-0 flex-col gap-3">
        <div role="heading" aria-level={3} className="hd-text-headline">
          三个弹窗
        </div>
        <div className="hd-card flex min-w-0 flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              setDemoResult('')
              setDemoSheet('came')
            }}
          >
            打开月经来了
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setDemoResult('')
              setDemoSheet('gone')
            }}
          >
            打开月经走了
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setDemoResult('')
              setEditIndex(null)
              setDemoSheet('add')
            }}
          >
            打开补记一次
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setDemoResult('')
              setEditIndex(1)
              setDemoSheet('edit')
            }}
          >
            打开改一次
          </Button>
        </div>
        {demoResult ? (
          <p className="hd-text-sub hd-num" role="status">
            {demoResult}
          </p>
        ) : null}
      </section>

      <section className="flex min-w-0 flex-col gap-3">
        <div role="heading" aria-level={3} className="hd-text-headline">
          加减数字
        </div>
        <div className="hd-card flex min-w-0 flex-col gap-4">
          <div className="hd-steprow min-w-0">
            <span className="hd-text-body">一般多久来一次</span>
            <Stepper
              label="一般多久来一次"
              value={cycle}
              min={15}
              max={60}
              onChange={setCycle}
            />
          </div>
          <div className="hd-steprow min-w-0">
            <span className="hd-text-body">一次来几天</span>
            <Stepper
              label="一次来几天"
              value={days}
              min={1}
              max={10}
              onChange={setDays}
            />
          </div>
        </div>
      </section>
      {demoSheet === 'came' ? (
        <CameSheet
          open
          onOpenChange={(open) => {
            if (!open) setDemoSheet(null)
          }}
          today={DEMO_TODAY}
          cycles={cameCycles}
          onCreate={(startDate) => {
            setCameCycles((previous) => [
              ...previous,
              {
                id: `demo-came-new-${previous.length + 1}`,
                startDate,
                endDate: null,
              },
            ])
            setDemoResult(`记下来了 ${startDate}`)
          }}
          onResume={(cycle) => {
            setCameCycles((previous) =>
              previous.map((item) =>
                item.id === cycle.id ? { ...item, endDate: null } : item,
              ),
            )
            setDemoResult(`接着上次记了 ${cycle.startDate}`)
          }}
        />
      ) : null}
      {demoSheet === 'gone' ? (
        <GoneSheet
          open
          onOpenChange={(open) => {
            if (!open) setDemoSheet(null)
          }}
          today={DEMO_TODAY}
          cycle={goneCycle}
          onSave={(endDate) => {
            setGoneCycle((previous) => ({ ...previous, endDate }))
            setDemoResult(`走了 ${endDate}`)
          }}
        />
      ) : null}
      {demoSheet === 'add' || demoSheet === 'edit' ? (
        <CycleSheet
          open
          onOpenChange={(open) => {
            if (!open) setDemoSheet(null)
          }}
          today={DEMO_TODAY}
          cycles={editCycles}
          editingIndex={demoSheet === 'edit' ? editIndex : null}
          onSave={(input) => {
            if (demoSheet === 'edit' && editIndex !== null) {
              setEditCycles((previous) =>
                previous.map((item, index) =>
                  index === editIndex
                    ? { ...item, ...input }
                    : item,
                ),
              )
              setDemoResult(`改好了 ${input.startDate}`)
            } else {
              setEditCycles((previous) => [
                ...previous,
                {
                  id: `demo-edit-new-${previous.length + 1}`,
                  ...input,
                },
              ])
              setDemoResult(`记下来了 ${input.startDate}`)
            }
          }}
          onDelete={() => {
            if (editIndex !== null) {
              setEditCycles((previous) =>
                previous.filter((_, index) => index !== editIndex),
              )
              setDemoResult('已删除')
            }
          }}
        />
      ) : null}
    </section>
  )
}
