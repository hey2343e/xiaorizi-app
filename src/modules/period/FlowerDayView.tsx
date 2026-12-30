// 花期里点开的那一天的卡片：里面是和下面同一份数据的今日记录。
import { useLayoutEffect, useRef, useState } from 'react'
import { DayLogForm } from './DayLogForm'
import { monthDayLabel, weekdayLabel } from './periodText'
import { safeCellNote } from '../calendar/calendarText'
import type {
  CustomSymptom,
  DayLog,
  FlowHandle,
  LogItems,
} from './logTypes'
import type { NoteChangeResult } from './noteController'

export interface FlowerDayViewProps {
  date: string
  open: boolean
  today: string
  log: DayLog
  items: LogItems
  handle: FlowHandle
  customSymptoms: readonly CustomSymptom[]
  disabled: boolean
  askCame: boolean
  onChange: (patch: Partial<DayLog>) => NoteChangeResult
  onCame: () => void
  onAddSymptom: (name: string) => CustomSymptom
  onRemoveSymptom: (id: string) => void
  noteDraft?: string
  noteFailed?: boolean
  onNoteDraftChange?: (raw: string) => void
  onNoteRetry?: () => void
}

export function FlowerDayView({
  date,
  open,
  today,
  log,
  items,
  handle,
  customSymptoms,
  disabled,
  askCame,
  onChange,
  onCame,
  onAddSymptom,
  onRemoveSymptom,
  noteDraft,
  noteFailed,
  onNoteDraftChange,
  onNoteRetry,
}: FlowerDayViewProps) {
  const sectionRef = useRef<HTMLElement>(null)
  const [listMounted, setListMounted] = useState(open)
  const future = date > today
  const note = safeCellNote(date).text

  useLayoutEffect(() => {
    if (open) {
      setListMounted(true)
      return
    }
    const root = sectionRef.current?.closest('.hd-days')
    if (!root || !root.hasAttribute('data-shown')) {
      setListMounted(false)
      return
    }
    const check = (): void => {
      if (!root.hasAttribute('data-shown')) setListMounted(false)
    }
    const observer = new MutationObserver(check)
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-shown'],
    })
    return () => observer.disconnect()
  }, [open])

  return (
    <section
      ref={sectionRef}
      className="hd-card hd-dayview"
      data-date={date}
      aria-label={`${monthDayLabel(date, today)}的记录`}
    >
      <div className="hd-dayview__head">
        <div>
          <b className="hd-text-headline hd-num">
            {monthDayLabel(date, today)} {weekdayLabel(date)}
          </b>
          {note ? <span className="hd-text-sub hd-num">{note}</span> : null}
        </div>
      </div>
      <div className="hd-dayview__list" key={date}>
        {!listMounted ? null : future ? (
          <p className="hd-text-body py-8 text-center">
            还没到这一天，到了再记。
          </p>
        ) : (
          <DayLogForm
            key={date}
            log={log}
            items={items}
            handle={handle}
            customSymptoms={customSymptoms}
            disabled={disabled}
            askCame={askCame}
            onChange={onChange}
            onCame={onCame}
            onAddSymptom={onAddSymptom}
            onRemoveSymptom={onRemoveSymptom}
            date={date}
            label="点开的这天"
            noteDraft={noteDraft}
            noteFailed={noteFailed}
            onNoteDraftChange={onNoteDraftChange}
            onNoteRetry={onNoteRetry}
          />
        )}
      </div>
    </section>
  )
}
