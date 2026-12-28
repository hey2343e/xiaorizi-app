/**
 * 「外观 → 列表样子」弹窗里的今天、明天两天小样。
 * 只在本弹窗里能勾选，不点开、不左滑，也不发请求；不引用农历库。
 */
import { useState } from 'react'
import { addDays, parseDateParts } from '../../../shared/logic/dateTime'
import { getHoliday, isMakeupWorkday } from '../../../shared/logic/holidays'
import type {
  HolidayInk,
  HolidayPen,
  ListStyle,
} from '../../../shared/schemas/effects'
import { Card } from '../../components/ui/Card'
import { Icon } from '../../components/ui/Icon'
import { highlight } from '../../design/assets/highlighter'
import type { StrikeKind } from '../../design/assets/strike'
import { useLocalToday } from '../../lib/useLocalToday'
import type { AgendaEntry } from '../calendar/agenda'
import { weekdayLabel } from '../calendar/calendarPlainText'
import { AgendaRows } from '../calendar/ItemRow'
import type { CalendarItem } from '../calendar/types'

function makeItem(
  id: string,
  date: string,
  title: string,
  patch: Partial<CalendarItem> = {},
): CalendarItem {
  return {
    eventId: id,
    originalDate: date,
    date,
    kind: 'event',
    title,
    color: 'blue',
    allDay: false,
    startTime: '09:00',
    endTime: '10:00',
    completed: false,
    recurring: false,
    ...patch,
  }
}

function sampleNote(date: string): string {
  const holiday = getHoliday(date)
  if (holiday) {
    return `${holiday.name}放假${holiday.total === 1 ? '' : ` 第 ${holiday.day} 天`}`
  }
  return isMakeupWorkday(date) ? '调休上班' : ''
}

function dateHeading(date: string, today: string): {
  near: string
  dateText: string
  note: string
  title: string
  subtitle: string
  ariaLabel: string
} {
  const parts = parseDateParts(date)
  const todayParts = parseDateParts(today)
  const near = date === today ? '今天' : date === addDays(today, 1) ? '明天' : ''
  const dateText = parts
    ? `${todayParts && parts.year !== todayParts.year ? `${parts.year}年` : ''}${parts.month}月${parts.day}日 ${weekdayLabel(date)}`
    : date
  const note = sampleNote(date)
  return {
    near,
    dateText,
    note,
    title: near || dateText,
    subtitle: [near ? dateText : '', note].filter(Boolean).join(' · '),
    ariaLabel: [near, dateText, note].filter(Boolean).join('，'),
  }
}

/** 今天、明天两天的示例。 */
export function ListSample({
  style,
  strike,
  holidayPen = 'wide',
  holidayInk = 'green',
}: {
  style: ListStyle
  strike: StrikeKind
  holidayPen?: HolidayPen
  holidayInk?: HolidayInk
}) {
  const { today } = useLocalToday()
  const tomorrow = addDays(today, 1)
  const [done, setDone] = useState<Set<string>>(() => new Set(['sample-1']))
  const side = style === 'side'
  const days: readonly [string, Omit<CalendarItem, 'completed'>[]][] = [
    [
      today,
      [
        makeItem('sample-1', today, '取快递', {
          startTime: '11:00',
          endTime: '11:20',
        }),
        makeItem('sample-2', today, '交实验报告', {
          kind: 'deadline',
          startTime: '23:59',
          endTime: null,
        }),
      ],
    ],
    [
      tomorrow,
      [
        makeItem('sample-3', tomorrow, '和朋友吃饭', {
          startTime: '18:00',
          endTime: '20:00',
        }),
      ],
    ],
  ]
  const actions = {
    today,
    clockDate: today,
    clockTime: '00:00',
    strike,
    online: true,
    side,
    onToggle: (item: CalendarItem): void => {
      const id = item.eventId
      setDone((previous) => {
        const next = new Set(previous)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
    },
  }
  return (
    <div className="hd-agenda" data-style={style}>
      {days.map(([date, templates]) => {
        const heading = dateHeading(date, today)
        const entries: AgendaEntry[] = templates.map((template) => ({
          item: {
            ...template,
            completed: done.has(template.eventId),
          },
          date,
        }))
        const parts = parseDateParts(date)
        const hl =
          side && getHoliday(date)
            ? highlight(
                { days: 1, seed: Number(date.replaceAll('-', '')) },
                holidayPen,
              )
            : null
        return (
          <section
            key={date}
            className="hd-agenda__day"
            data-day={date}
            aria-label={heading.ariaLabel}
          >
            {side ? (
              <>
                <div
                  className="hd-agenda__date"
                  data-today={date === today || undefined}
                >
                  {hl ? (
                    <svg
                      className="hd-hl"
                      data-ink={holidayInk}
                      viewBox={hl.viewBox}
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      <path className="hd-hl__ink" d={hl.ink} />
                      <path className="hd-hl__again" d={hl.again} />
                    </svg>
                  ) : null}
                  <b className="hd-num">
                    {parts?.day ?? ''}
                    {date === today ? <Icon name="today-circle" /> : null}
                  </b>
                  <span>{weekdayLabel(date)}</span>
                </div>
                <div>
                  {heading.near || heading.note ? (
                    <p className="hd-text-sub hd-agenda__note">
                      {[heading.near, heading.note]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  ) : null}
                  <AgendaRows entries={entries} {...actions} />
                </div>
              </>
            ) : (
              <>
                <h2 className="hd-agenda__head">
                  <b className="hd-text-headline hd-num">{heading.title}</b>
                  <span className="hd-text-sub hd-num">
                    {heading.subtitle}
                  </span>
                </h2>
                <Card list>
                  <AgendaRows entries={entries} {...actions} />
                </Card>
              </>
            )}
          </section>
        )
      })}
    </div>
  )
}
