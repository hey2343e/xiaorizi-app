import { useState } from 'react'
import { OfflineBar } from '../../components/ui/OfflineBar'
import { RadioOptions } from '../../components/ui/RadioOptions'
import type { PagerKind } from '../assets/monthPager'
import type { StrikeKind } from '../assets/strike'
import { itemKey } from '../../modules/calendar/calendarMath'
import type { CalendarDateRange } from '../../modules/calendar/calendarMath'
import { MonthCalendar } from '../../modules/calendar/MonthView'
import type { CalendarItem, CategoryColor } from '../../modules/calendar/types'

type SampleMode = 'normal' | 'empty' | 'error' | 'offline'

const MODE_OPTIONS = [
  { value: 'normal', label: '平时' },
  { value: 'empty', label: '没有安排' },
  { value: 'error', label: '没加载出来' },
  { value: 'offline', label: '断网' },
] as const

function makeItem(
  eventId: string,
  date: string,
  title: string,
  color: CategoryColor,
  startTime: string | null,
  endTime: string | null = null,
  extra: Partial<CalendarItem> = {},
): CalendarItem {
  return {
    eventId,
    originalDate: date,
    date,
    kind: 'event',
    title,
    color,
    allDay: false,
    startTime,
    endTime,
    completed: false,
    recurring: false,
    ...extra,
  }
}

function makeWeek(
  prefix: string,
  dates: string[],
  title: string,
  color: CategoryColor,
  startTime: string,
  endTime: string,
): CalendarItem[] {
  return dates.map((date, index) =>
    makeItem(`${prefix}-${index}`, date, title, color, startTime, endTime, {
      recurring: true,
    }),
  )
}

// 原型里的示例安排，重复的已经展开成固定的几条；不引用 calendarItems.ts。
const SAMPLE_ITEMS: CalendarItem[] = [
  ...makeWeek('gym', ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29'], '健身', 'teal', '18:30', '19:30'),
  ...makeWeek('meeting', ['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31'], '组会', 'blue', '14:00', '15:30'),
  makeItem('laundry', '2026-12-05', '洗衣服', 'gray', '10:00', '10:30', { completed: true }),
  makeItem('dentist', '2026-12-09', '看牙', 'amber', '09:30', '10:30'),
  makeItem('movie', '2026-12-12', '看电影', 'pink', '19:30', '21:40'),
  makeItem('paper', '2026-12-18', '交论文', 'orange', '23:59', null, { kind: 'deadline' }),
  makeItem('mom', '2026-12-19', '妈妈生日', 'amber', null, null, { allDay: true, recurring: true }),
  makeItem('dinner', '2026-12-19', '聚餐', 'purple', '18:00', '20:00'),
  makeItem('parcel', '2026-12-24', '取快递', 'gray', '11:00', '11:20', { completed: true }),
  makeItem('hotpot', '2026-12-24', '平安夜吃火锅', 'purple', '18:00', '20:30'),
  makeItem('report', '2026-12-24', '交实验报告', 'orange', '23:59', null, { kind: 'deadline' }),
  makeItem('haircut', '2026-12-26', '剪头发', 'gray', '14:00', '15:00'),
  makeItem('newyear', '2026-12-31', '跨年', 'pink', '22:00', '00:30'),
  makeItem('exam', '2027-01-08', '期末考高数', 'orange', '09:00', '11:00'),
  makeItem('old-report', '2026-11-20', '实验报告', 'orange', '23:59', null, { kind: 'deadline' }),
  makeItem('climb', '2026-10-03', '爬山', 'teal', '08:00', '16:00'),
  makeItem('books', '2026-12-28', '把上周借的三本书还给图书馆，顺便问问能不能续借', 'blue', '16:00', '16:30'),
  ...makeWeek('gym-jan', ['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26'], '健身', 'teal', '18:30', '19:30'),
  ...makeWeek('meeting-jan', ['2027-01-07', '2027-01-14', '2027-01-21', '2027-01-28'], '组会', 'blue', '14:00', '15:30'),
]

export interface CalendarSectionProps {
  pagerKind: PagerKind
  strikeKind: StrikeKind
}

/** 展示页的「日历页」一节：四种情况切换，点「+」、修改、删除显示一行字。 */
export function CalendarSection({
  pagerKind,
  strikeKind,
}: CalendarSectionProps) {
  const [mode, setMode] = useState<SampleMode>('normal')
  const [items, setItems] = useState<readonly CalendarItem[]>(SAMPLE_ITEMS)
  const [message, setMessage] = useState('')
  const [ranges, setRanges] = useState<CalendarDateRange[]>([])

  const changeMode = (next: string): void => {
    if (
      next !== 'normal' &&
      next !== 'empty' &&
      next !== 'error' &&
      next !== 'offline'
    ) {
      return
    }
    setMode(next)
    setMessage('')
    setItems(next === 'normal' || next === 'offline' ? SAMPLE_ITEMS : [])
  }

  const toggleItem = (target: CalendarItem): void => {
    const key = itemKey(target)
    setItems((list) =>
      list.map((item) =>
        itemKey(item) === key
          ? { ...item, completed: !item.completed }
          : item,
      ),
    )
  }

  return (
    <section
      data-section="calendar"
      data-ranges={ranges.map((range) => `${range.from}..${range.to}`).join(',')}
      aria-labelledby="calendar-heading"
      className="flex flex-col gap-4"
    >
      <h2 id="calendar-heading" className="hd-text-title">
        日历页
      </h2>
      <div className="flex flex-col gap-2">
        <RadioOptions
          label="日历页情况"
          options={MODE_OPTIONS}
          value={mode}
          onValueChange={changeMode}
        />
        <span className="hd-text-small text-ink-2">
          示例数据，今天固定为 2026-12-24
        </span>
      </div>
      {mode === 'offline' ? <OfflineBar online={false} /> : null}
      <div className="flex min-h-[42rem] flex-col gap-[14px]">
        <MonthCalendar
          items={items}
          status={mode === 'error' ? 'error' : 'ready'}
          onRetry={() => {
            setMode('normal')
            setItems(SAMPLE_ITEMS)
            setMessage('')
          }}
          onRangesChange={setRanges}
          onToggle={toggleItem}
          onEdit={(item) => setMessage(`点了：修改 ${item.title}`)}
          onDelete={(item) => setMessage(`点了：删除 ${item.title}`)}
          onAdd={(date) => setMessage(`点了：添加 ${date}`)}
          online={mode !== 'offline'}
          today="2026-12-24"
          monthTurn={pagerKind}
          dayTurn="button"
          strike={strikeKind}
        />
      </div>
      <p className="hd-text-sub hd-num" role="status">
        {message}
      </p>
    </section>
  )
}
