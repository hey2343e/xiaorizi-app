import { useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { Icon } from '../../components/ui/Icon'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { dashedBox, highlight } from '../assets/highlighter'
import type { HighlightStyle } from '../assets/highlighter'

type CategoryKey =
  | 'blue'
  | 'sky'
  | 'teal'
  | 'green'
  | 'lime'
  | 'amber'
  | 'orange'
  | 'red'
  | 'pink'
  | 'purple'
  | 'indigo'
  | 'gray'

type InkColor = 'green' | 'blue' | 'yellow' | 'orange' | 'purple'

interface FakeEvent {
  title: string
  cat: CategoryKey
  deadline?: boolean
}

const EVENTS: Record<number, FakeEvent[]> = {
  5: [{ title: '小组作业', cat: 'blue' }],
  6: [{ title: '数学作业', cat: 'orange', deadline: true }],
  8: [
    { title: '英语课', cat: 'green' },
    { title: '买菜', cat: 'amber' },
  ],
  10: [
    { title: '朋友聚会', cat: 'purple' },
    { title: '看电影', cat: 'pink' },
    { title: '图书馆', cat: 'teal' },
  ],
  14: [{ title: '组会', cat: 'blue' }],
  18: [{ title: '看望家人', cat: 'amber' }],
  23: [{ title: '交论文', cat: 'red', deadline: true }],
}

// 2026 年 10 月，周一开始，共 5 行；非本月日期留空
const WEEKS: { week: number; days: (number | null)[] }[] = [
  { week: 40, days: [null, null, null, 1, 2, 3, 4] },
  { week: 41, days: [5, 6, 7, 8, 9, 10, 11] },
  { week: 42, days: [12, 13, 14, 15, 16, 17, 18] },
  { week: 43, days: [19, 20, 21, 22, 23, 24, 25] },
  { week: 44, days: [26, 27, 28, 29, 30, 31, null] },
]

const LUNAR: Record<number, string> = {
  1: '国庆节',
  2: '廿二',
  3: '廿三',
  4: '廿四',
  5: '廿五',
  6: '廿六',
  7: '廿七',
  8: '寒露',
  9: '廿九',
  10: '九月',
  11: '初二',
  12: '初三',
  13: '初四',
  14: '初五',
  15: '初六',
  16: '初七',
  17: '初八',
  18: '重阳节',
  19: '初十',
  20: '十一',
  21: '十二',
  22: '十三',
  23: '霜降',
  24: '十五',
  25: '十六',
  26: '十七',
  27: '十八',
  28: '十九',
  29: '二十',
  30: '廿一',
  31: '廿二',
}

const SPECIAL_DAYS = new Set([1, 8, 18, 23])
const HOLIDAY_DAYS = new Set([1, 2, 3, 4, 5, 6, 7])
const ADJUSTED_WORKDAY = 10
const TODAY = 14
const RECORDED_DAYS = new Set([4, 5, 6, 7, 8, 9])
const PREDICTED_DAYS = new Set([25, 26, 27, 28, 29])
const RECORDED_DAY_LIST = [...RECORDED_DAYS].sort((a, b) => a - b)
// docs/07 P3：排卵日 = 下次预计开始日往前 14 天，易孕期 = 排卵日前 5 天到后 1 天
const NEXT_PERIOD_START_DAY = 25
const OVULATION_DAY = NEXT_PERIOD_START_DAY - 14
const FERTILE_DAYS = new Set(
  Array.from({ length: 7 }, (_, index) => OVULATION_DAY - 5 + index),
)
const FLOW_DOTS: Record<number, number> = {
  4: 2,
  5: 3,
  6: 2,
  7: 2,
  8: 1,
  9: 1,
}
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

const INK_OPTIONS = [
  { value: 'green', label: '绿' },
  { value: 'blue', label: '蓝' },
  { value: 'yellow', label: '黄' },
  { value: 'orange', label: '橙' },
  { value: 'purple', label: '紫' },
]

const STYLE_OPTIONS = [
  { value: 'wide', label: '宽笔' },
  { value: 'thin', label: '细笔' },
]

function weekdayOf(day: number): string {
  return WEEKDAYS[new Date(Date.UTC(2026, 9, day)).getUTCDay()] ?? ''
}

function ariaLabelFor(day: number, flowerMode: boolean): string {
  const parts = [`2026年10月${day}日 ${weekdayOf(day)}`]
  if (flowerMode) {
    if (day === TODAY) parts.push('今天')
    if (RECORDED_DAYS.has(day)) {
      parts.push(
        `已记录经期第 ${RECORDED_DAY_LIST.indexOf(day) + 1} 天`,
      )
    }
    if (PREDICTED_DAYS.has(day)) parts.push('预计经期')
    if (FERTILE_DAYS.has(day)) parts.push('易孕期（估算）')
    if (day === OVULATION_DAY) parts.push('排卵日（估算）')
    return parts.join('，')
  }
  if (HOLIDAY_DAYS.has(day)) {
    parts.push(`国庆节放假，第 ${day} 天，共 7 天`)
  }
  if (day === ADJUSTED_WORKDAY) parts.push('调休上班')
  if (day === TODAY) parts.push('今天')
  parts.push(`当天 ${EVENTS[day]?.length ?? 0} 项日程`)
  return parts.join('，')
}

function hlStyle(from: number, days: number): CSSProperties {
  return { '--hd-from': from, '--hd-days': days } as CSSProperties
}

export interface MonthViewExampleProps {
  flowerMode?: boolean
}

export function MonthViewExample({ flowerMode = false }: MonthViewExampleProps) {
  const [selected, setSelected] = useState(6)
  const [style, setStyle] = useState<HighlightStyle>('wide')
  const [ink, setInk] = useState<InkColor>('green')

  const highlightPaths = useMemo(() => {
    const first = highlight(
      { days: 4, seed: 20261001, toNext: true },
      style,
    )
    const second = highlight(
      { days: 3, seed: 20261005, fromPrevious: true },
      style,
    )
    const periodFirst = highlight(
      { days: 1, seed: 20261004, toNext: true },
      'wide',
    )
    const periodSecond = highlight(
      { days: 5, seed: 20261005, fromPrevious: true },
      'wide',
    )
    const predictedFirst = dashedBox({
      days: 1,
      seed: 20261025,
      toNext: true,
    })
    const predictedSecond = dashedBox({
      days: 4,
      seed: 20261026,
      fromPrevious: true,
    })
    return {
      first,
      second,
      periodFirst,
      periodSecond,
      predictedFirst,
      predictedSecond,
    }
  }, [style])

  return (
    <div className="flex flex-col gap-4" data-example="month">
      {!flowerMode ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="hd-text-small text-ink-2 w-12 shrink-0">画法</span>
            <RadioOptions
              label="放假笔迹画法"
              options={STYLE_OPTIONS}
              value={style}
              onValueChange={(value) => {
                if (value === 'wide' || value === 'thin') setStyle(value)
              }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="hd-text-small text-ink-2 w-12 shrink-0">颜色</span>
            <RadioOptions
              label="放假笔迹颜色"
              options={INK_OPTIONS}
              value={ink}
              onValueChange={(value) => {
                if (INK_OPTIONS.some((option) => option.value === value)) {
                  setInk(value as InkColor)
                }
              }}
            />
          </div>
        </div>
      ) : null}

      <div
        className="flex flex-col gap-1"
        role="group"
        aria-label="2026 年 10 月月视图示例（示例数据）"
      >
        <span className="hd-text-small text-ink-2">示例数据</span>
        <div className="flex items-center gap-2" aria-hidden="true">
          <span className="w-[22px] shrink-0" />
          <div className="grid flex-1 grid-cols-7">
            {['一', '二', '三', '四', '五', '六', '日'].map((name) => (
              <span key={name} className="hd-text-small text-ink-2 text-center">
                {name}
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-col">
          {WEEKS.map((week, weekIndex) => (
            <div key={week.week} className="flex items-stretch gap-[10px]">
              <span className="hd-weekno" aria-label={`第 ${week.week} 周`}>
                {week.week}
              </span>
              <div className="hd-week min-w-0 flex-1">
                {!flowerMode && weekIndex === 0 ? (
                  <svg
                    className="hd-hl"
                    data-ink={ink}
                    viewBox={highlightPaths.first.viewBox}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    style={hlStyle(3, 4)}
                  >
                    <path
                      className="hd-hl__ink"
                      d={highlightPaths.first.ink}
                    />
                    <path
                      className="hd-hl__again"
                      d={highlightPaths.first.again}
                    />
                  </svg>
                ) : null}
                {!flowerMode && weekIndex === 1 ? (
                  <svg
                    className="hd-hl"
                    data-ink={ink}
                    viewBox={highlightPaths.second.viewBox}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    style={hlStyle(0, 3)}
                  >
                    <path
                      className="hd-hl__ink"
                      d={highlightPaths.second.ink}
                    />
                    <path
                      className="hd-hl__again"
                      d={highlightPaths.second.again}
                    />
                  </svg>
                ) : null}
                {flowerMode && weekIndex === 0 ? (
                  <svg
                    className="hd-hl"
                    data-ink="period"
                    viewBox={highlightPaths.periodFirst.viewBox}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    style={hlStyle(6, 1)}
                  >
                    <path
                      className="hd-hl__ink"
                      d={highlightPaths.periodFirst.ink}
                    />
                    <path
                      className="hd-hl__again"
                      d={highlightPaths.periodFirst.again}
                    />
                  </svg>
                ) : null}
                {flowerMode && weekIndex === 1 ? (
                  <svg
                    className="hd-hl"
                    data-ink="period"
                    viewBox={highlightPaths.periodSecond.viewBox}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    style={hlStyle(0, 5)}
                  >
                    <path
                      className="hd-hl__ink"
                      d={highlightPaths.periodSecond.ink}
                    />
                    <path
                      className="hd-hl__again"
                      d={highlightPaths.periodSecond.again}
                    />
                  </svg>
                ) : null}
                {flowerMode && weekIndex === 3 ? (
                  <svg
                    className="hd-hl"
                    viewBox={highlightPaths.predictedFirst.viewBox}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    style={hlStyle(6, 1)}
                  >
                    <path
                      className="hd-hl__dash"
                      d={highlightPaths.predictedFirst.dash}
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                ) : null}
                {flowerMode && weekIndex === 4 ? (
                  <svg
                    className="hd-hl"
                    viewBox={highlightPaths.predictedSecond.viewBox}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    style={hlStyle(0, 4)}
                  >
                    <path
                      className="hd-hl__dash"
                      d={highlightPaths.predictedSecond.dash}
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                ) : null}
                {week.days.map((day, dayIndex) => {
                  if (day === null) {
                    return (
                      <div
                        key={`${week.week}-blank-${dayIndex}`}
                        className="hd-cell"
                        aria-hidden="true"
                      />
                    )
                  }
                  const isToday = day === TODAY
                  const isSelected = day === selected
                  const isHoliday = !flowerMode && HOLIDAY_DAYS.has(day)
                  const events = EVENTS[day] ?? []
                  const isRecorded = flowerMode && RECORDED_DAYS.has(day)
                  const isPredicted = flowerMode && PREDICTED_DAYS.has(day)
                  const isFertile = flowerMode && FERTILE_DAYS.has(day)
                  const flowDots = flowerMode ? (FLOW_DOTS[day] ?? 0) : 0
                  return (
                    <button
                      key={day}
                      type="button"
                      className="hd-cell"
                      aria-label={ariaLabelFor(day, flowerMode)}
                      aria-current={isToday ? 'date' : undefined}
                      data-selected={isSelected ? '' : undefined}
                      data-holiday={isHoliday ? style : undefined}
                      data-period={
                        isRecorded
                          ? 'recorded'
                          : isPredicted
                            ? 'predicted'
                            : undefined
                      }
                      data-fertile={isFertile ? '' : undefined}
                      onClick={() => setSelected(day)}
                    >
                      <span className="hd-cell__top">
                        <span className="hd-cell__num">
                          {day}
                          {isToday ? (
                            <Icon
                              name="today-circle"
                              className="hd-cell__circle"
                            />
                          ) : null}
                        </span>
                        <span
                          className="hd-cell__lunar"
                          data-special={SPECIAL_DAYS.has(day) ? '' : undefined}
                        >
                          {LUNAR[day]}
                        </span>
                        {!flowerMode && RECORDED_DAYS.has(day) ? (
                          <span
                            className="hd-flower hd-flower--pink hd-cell__flower"
                            aria-hidden="true"
                          />
                        ) : null}
                      </span>
                      {flowerMode && (flowDots > 0 || day === OVULATION_DAY) ? (
                        <span className="hd-cell__marks">
                          {flowDots > 0
                            ? Array.from({ length: flowDots }, (_, index) => (
                                <i key={index} />
                              ))
                            : null}
                          {day === OVULATION_DAY ? <i data-ovulation="" /> : null}
                        </span>
                      ) : null}
                      {!flowerMode && events.length > 0 ? (
                        <span className="hd-cell__bars">
                          {events.slice(0, 2).map((event) => (
                            <span
                              key={event.title}
                              className="hd-bar"
                              data-cat={event.cat}
                            >
                              {event.deadline ? <Icon name="alert" /> : null}
                              {event.title}
                            </span>
                          ))}
                          {events.length > 2 ? (
                            <span className="hd-cell__more">
                              +{events.length - 2}
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
        {flowerMode ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2">
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="inline-block h-3 w-6 rounded"
                style={{ backgroundColor: 'var(--period-band)' }}
              />
              <span className="hd-text-small">经期</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="inline-block h-3 w-6 rounded"
                style={{ border: '2px dashed var(--period-predict)' }}
              />
              <span className="hd-text-small">预计</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="inline-block h-1 w-6"
                style={{ borderBottom: '2px dotted var(--fertile)' }}
              />
              <span className="hd-text-small">易孕期（估算）</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="inline-block h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: 'var(--fertile)' }}
              />
              <span className="hd-text-small">排卵日（估算）</span>
            </span>
          </div>
        ) : null}
      </div>
    </div>
  )
}
