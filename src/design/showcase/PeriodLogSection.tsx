// /design 里的「今日记录」：能真的操作，状态只存在页面里；另有两种把手、断网和加减数字。

import { useState } from 'react'
import { DayLogForm } from '../../modules/period/DayLogForm'
import { FlowLever } from '../../modules/period/FlowLever'
import { Stepper } from '../../modules/period/Stepper'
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

  const addSymptom = (name: string): CustomSymptom => {
    const item: CustomSymptom = {
      id: nextCustomSymptomId(customSymptoms),
      name,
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
            log={offlineLog}
            items={items}
            handle={FLOW_HANDLE_OPTIONS[1].value}
            customSymptoms={customSymptoms}
            disabled
            label="断网时"
            onChange={() => undefined}
            onCame={() => undefined}
            onAddSymptom={addSymptom}
            onRemoveSymptom={removeSymptom}
          />
        </div>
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
    </section>
  )
}
