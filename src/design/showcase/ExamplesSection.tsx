import { useState } from 'react'
import { Checkbox } from '../../components/ui/Checkbox'
import { List, ListRow } from '../../components/ui/List'
import { RadioOptions } from '../../components/ui/RadioOptions'
import type { StrikeKind } from '../assets/strike'
import { MonthViewExample } from './MonthViewExample'

const TODAY_EVENTS = [
  {
    time: '08:30',
    type: 'event' as const,
    title: '组会',
    subtitle: '会议室 A · 带上周报',
    tag: '今天',
  },
  {
    time: '10:00',
    type: 'class' as const,
    title: '高等数学',
    subtitle: '教学楼 B203',
    tag: '课程',
  },
  {
    time: '14:00',
    type: 'deadline' as const,
    title: '提交实验报告',
    subtitle: '截止到今天',
    tag: '今天截止',
  },
  {
    time: '19:30',
    type: 'checkin' as const,
    title: '背单词 20 个',
    subtitle: '每日打卡',
    tag: '打卡',
  },
]

const HABITS = [
  '写周报',
  '喝八杯水',
  '散步 30 分钟',
  '把上周借的三本书还给图书馆，顺便问一下能不能续借另外两本',
]

export interface ExamplesSectionProps {
  flowerMode?: boolean
  strikeKind?: StrikeKind
  onStrikeKindChange?: (kind: StrikeKind) => void
}

export function ExamplesSection({
  flowerMode = false,
  strikeKind = 'pen',
  onStrikeKindChange,
}: ExamplesSectionProps) {
  const [checked, setChecked] = useState<Record<string, boolean>>({
    写周报: true,
  })

  return (
    <section
      data-section="examples"
      aria-labelledby="examples-heading"
      className="flex flex-col gap-6"
    >
      <h2 id="examples-heading" className="hd-text-title">
        示例
      </h2>

      <section className="flex flex-col gap-4">
        <h3 className="hd-text-strong">今天页的一组安排</h3>
        <List title="今天">
          {TODAY_EVENTS.map((item) => (
            <ListRow
              key={item.title}
              time={item.time}
              dot
              type={item.type}
              title={item.title}
              subtitle={item.subtitle}
              tag={item.tag}
            />
          ))}
        </List>
      </section>

      <section className="flex flex-col gap-4">
        <h3 className="hd-text-strong">打卡列表</h3>
        <div
          className="flex flex-col gap-2"
          data-control-group=""
          data-strike-control=""
        >
          <span className="hd-text-small text-ink-2">打卡横线</span>
          <RadioOptions
            label="打卡横线"
            options={[
              { value: 'pen', label: '细笔' },
              { value: 'marker', label: '马克笔' },
            ]}
            value={strikeKind}
            onValueChange={(next) => {
              if (next === 'marker' || next === 'pen') {
                onStrikeKindChange?.(next)
              }
            }}
          />
        </div>
        <List title="今日打卡">
          {HABITS.map((habit) => {
            const done = Boolean(checked[habit])
            return (
              <ListRow
                key={habit}
                type="checkin"
                dot
                title={habit}
                subtitle={done ? '已完成' : '未完成'}
                done={done}
                strikeKind={strikeKind}
                control={
                  <Checkbox
                    aria-label={habit}
                    checked={done}
                    onCheckedChange={(value) =>
                      setChecked((prev) => ({ ...prev, [habit]: value === true }))
                    }
                  />
                }
              />
            )
          })}
        </List>
      </section>

      <section className="flex flex-col gap-4">
        <h3 className="hd-text-strong">月视图</h3>
        <MonthViewExample flowerMode={flowerMode} />
      </section>
    </section>
  )
}
