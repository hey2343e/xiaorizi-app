import { useRef } from 'react'
import type { CSSProperties } from 'react'
import { getCalendarCellNote, getIsoWeek } from '../../../shared/logic/lunar'
import type {
  HolidayInk,
  HolidayPen,
} from '../../../shared/schemas/effects'
import { BackButton } from '../../app/BackButton'
import { List } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { highlight } from '../../design/assets/highlighter'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { usePrefs } from '../prefs/prefs-context'

const PEN_OPTIONS = [
  { value: 'wide', label: '宽笔' },
  { value: 'thin', label: '细笔' },
] as const

const INK_OPTIONS = [
  { value: 'green', label: '绿' },
  { value: 'blue', label: '蓝' },
  { value: 'yellow', label: '黄' },
  { value: 'orange', label: '橙' },
  { value: 'purple', label: '紫' },
] as const

const PEN_LABELS: Record<HolidayPen, string> = {
  wide: '宽笔',
  thin: '细笔',
}

const INK_LABELS: Record<HolidayInk, string> = {
  green: '绿',
  blue: '蓝',
  yellow: '黄',
  orange: '橙',
  purple: '紫',
}

function parsePen(value: string): HolidayPen | null {
  return value === 'wide' || value === 'thin' ? value : null
}

function parseInk(value: string): HolidayInk | null {
  return value === 'green' ||
    value === 'blue' ||
    value === 'yellow' ||
    value === 'orange' ||
    value === 'purple'
    ? value
    : null
}

/** 小样固定用 2026 年国庆（10月1日到11日，正好跨两周）。 */
const WEEKS: readonly (readonly (number | null)[])[] = [
  [null, null, null, 1, 2, 3, 4],
  [5, 6, 7, 8, 9, 10, 11],
]

const SEGMENTS = [
  { from: 3, days: 4, seed: 20261001, fromPrevious: false, toNext: true, wait: 0 },
  { from: 0, days: 3, seed: 20261005, fromPrevious: true, toNext: false, wait: 4 },
] as const

function iso(day: number): string {
  return `2026-10-${String(day).padStart(2, '0')}`
}

function HolidaySample({ pen, ink }: { pen: HolidayPen; ink: HolidayInk }) {
  const initial = useRef(`${pen}${ink}`)
  const moved = useRef(false)
  if (initial.current !== `${pen}${ink}`) moved.current = true
  const label = `示例：10月1日到7日放假，${PEN_LABELS[pen]}，${INK_LABELS[ink]}色`
  return (
    <div className="hd-hl-sample" role="img" aria-label={label}>
      <div className="hd-weekhead hd-text-small" aria-hidden="true">
        {[...'一二三四五六日'].map((weekday) => (
          <span key={weekday}>{weekday}</span>
        ))}
      </div>
      {WEEKS.map((days, rowIndex) => {
        const segment = SEGMENTS[rowIndex] ?? SEGMENTS[0]
        const paths = highlight(
          {
            days: segment.days,
            seed: segment.seed,
            fromPrevious: segment.fromPrevious,
            toNext: segment.toNext,
          },
          pen,
        )
        const firstDay = days.find((day): day is number => day !== null) ?? 1
        const weekNumber = getIsoWeek(iso(firstDay)).week
        return (
          <div key={rowIndex} className="hd-hl-sample__row">
            <span className="hd-weekno" aria-hidden="true">
              {weekNumber}
            </span>
            <div className="hd-week">
              <svg
                key={`${pen}-${ink}`}
                className="hd-hl"
                data-ink={ink}
                data-draw={moved.current ? '' : undefined}
                viewBox={paths.viewBox}
                preserveAspectRatio="none"
                aria-hidden="true"
                style={
                  {
                    '--hd-from': segment.from,
                    '--hd-days': segment.days,
                    '--hd-wait': segment.wait,
                  } as CSSProperties
                }
              >
                <path className="hd-hl__ink" d={paths.ink} />
                <path className="hd-hl__again" d={paths.again} />
              </svg>
              {days.map((day, column) => {
                if (day === null) return <span key={column} />
                const note = getCalendarCellNote(iso(day))
                return (
                  <span
                    key={column}
                    className="hd-cell"
                    data-holiday={day < 8 ? pen : undefined}
                  >
                    <span className="hd-cell__top">
                      <span className="hd-cell__num">{day}</span>
                      <span
                        className="hd-cell__lunar"
                        data-special={note.kind !== 'lunar' ? '' : undefined}
                      >
                        {note.text}
                      </span>
                    </span>
                  </span>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** 日历和课表 › 放假标记（docs/02 第 9.1 节、原型 docs/原型/放假标记/）。 */
export function HolidayMarkPage() {
  const online = useBrowserOnline()
  const { effects, updateEffects } = usePrefs()
  const { holidayPen, holidayInk } = effects

  return (
    <>
      <PageHeader
        title="放假标记"
        titleTabIndex={-1}
        actions={[<BackButton key="back" parent="schedule" />]}
      />
      <List>
        <div className="hd-row hd-row--pick">
          <span className="hd-text-strong">画法</span>
          <RadioOptions
            label="画法"
            value={holidayPen}
            options={PEN_OPTIONS}
            disabled={!online}
            onValueChange={(value) => {
              const next = parsePen(value)
              if (next && next !== holidayPen) {
                updateEffects({ holidayPen: next })
              }
            }}
          />
        </div>
        <div className="hd-row hd-row--pick">
          <span className="hd-text-strong">颜色</span>
          <RadioOptions
            label="颜色"
            value={holidayInk}
            options={INK_OPTIONS}
            disabled={!online}
            onValueChange={(value) => {
              const next = parseInk(value)
              if (next && next !== holidayInk) {
                updateEffects({ holidayInk: next })
              }
            }}
          />
        </div>
      </List>
      <HolidaySample pen={holidayPen} ink={holidayInk} />
    </>
  )
}
