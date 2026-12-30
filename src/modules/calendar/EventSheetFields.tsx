import { useId } from 'react'
import type { CustomDate } from '../../../shared/logic/dateTime.ts'
import type { RecurrenceOption } from '../../../shared/logic/recurrence.ts'
import { decodeAllDayReminder } from '../../../shared/schemas/event.ts'
import { recurrenceText } from '../../../shared/logic/recurrenceText.ts'
import type { PagerKind } from '../../design/assets/monthPager.ts'
import { Button } from '../../components/ui/Button.tsx'
import { DateField } from '../../components/ui/DateField.tsx'
import { Icon } from '../../components/ui/Icon.tsx'
import { Input } from '../../components/ui/Input.tsx'
import { List, ListRow } from '../../components/ui/List.tsx'
import { RadioOptions } from '../../components/ui/RadioOptions.tsx'
import { Switch } from '../../components/ui/Switch.tsx'
import { TimeField } from '../../components/ui/TimeField.tsx'
import type { CategoryDto } from './calendarApi.ts'
import {
  changeFormDate,
  setFormAllDay,
  setFormKind,
  shiftEndForStart,
  type EventFormState,
} from './eventForm.ts'
import { resolveRepeatDates } from './eventRepeat.ts'
import { dailyReminderSchedule } from '../../../shared/logic/dailyReminder.ts'
import type { Notify } from '../../../shared/schemas/index.ts'
import {
  dailyOffSubtitle,
  dailyOnSubtitle,
} from './deadlineDaily.ts'

const TIMED_REMIND_LABELS: Record<number, string> = {
  0: '准时',
  5: '5 分钟前',
  15: '15 分钟前',
  30: '30 分钟前',
  60: '1 小时前',
  1440: '1 天前',
}

function reminderLabel(allDay: boolean, minutes: number | null): string {
  if (minutes === null) return '不提醒'
  if (allDay) {
    try {
      const decoded = decodeAllDayReminder(minutes)
      return `${decoded.day === 'previous' ? '前一天' : '当天'} ${decoded.time}`
    } catch {
      return '不提醒'
    }
  }
  return TIMED_REMIND_LABELS[minutes] ?? '不提醒'
}

function Swatch({ color }: { color: string }) {
  return <span className="hd-swatch" data-cat={color} aria-hidden="true" />
}

export interface EventSheetFieldsProps {
  form: EventFormState
  initialRepeat: RecurrenceOption
  initialDate: string
  repeatTouched: boolean
  today: string
  tried: boolean
  categories: readonly CategoryDto[]
  more: boolean
  onMore: () => void
  online: boolean
  deleted: boolean
  saving: boolean
  isEdit: boolean
  customDates: readonly CustomDate[]
  customTimes: readonly string[]
  monthTurn: PagerKind
  notify: Notify | null
  now: number
  timeZone: string
  onCustomDatesChange: (dates: CustomDate[]) => void
  onCustomTimesChange: (times: string[]) => void
  onToggleDaily: (on: boolean) => void
  onFormChange: (updater: (previous: EventFormState) => EventFormState) => void
  onOpenSub: (sub: 'repeat' | 'remind' | 'cat' | 'daily') => void
  onDelete: () => void
}

export function EventSheetFields({
  form,
  initialRepeat,
  initialDate,
  repeatTouched,
  today,
  tried,
  categories,
  more,
  onMore,
  online,
  deleted,
  saving,
  isEdit,
  customDates,
  customTimes,
  monthTurn,
  notify,
  now,
  timeZone,
  onCustomDatesChange,
  onCustomTimesChange,
  onToggleDaily,
  onFormChange,
  onOpenSub,
  onDelete,
}: EventSheetFieldsProps) {
  const noteId = useId()
  const dead = form.kind === 'deadline'
  const timed = !dead && !form.allDay
  const sameTime = timed && form.eventStart === form.eventEnd
  const nextDay = timed && form.eventEnd < form.eventStart
  const activeCategory =
    categories.find((category) => category.id === form.categoryId) ??
    categories.find((category) => category.isDefault) ??
    categories[0]
  const repeatDate = resolveRepeatDates({
    initialDate,
    originalDate: form.originalDate,
    formDate: form.date,
  }).referenceDate
  const dailySchedule = dead
    ? dailyReminderSchedule({
        deadlineDate: form.date,
        deadlineTime: form.deadlineTime,
        value: form.deadlineRemindMinutes,
        now,
        timeZone,
      })
    : null
  const dailyOn =
    dead &&
    form.deadlineRemindMinutes !== null &&
    dailySchedule !== null &&
    dailySchedule.decoded !== null

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <RadioOptions
        label="类型"
        value={form.kind}
        onValueChange={(value) =>
          onFormChange((previous) =>
            setFormKind(previous, value === 'deadline' ? 'deadline' : 'event'),
          )
        }
        options={[
          { value: 'event', label: '日程' },
          { value: 'deadline', label: '截止' },
        ]}
      />
      <Input
        label="标题"
        placeholder={dead ? '比如 交论文' : '比如 和朋友吃饭'}
        maxLength={100}
        enterKeyHint="done"
        value={form.title}
        onChange={(event) =>
          onFormChange((previous) => ({
            ...previous,
            title: event.target.value,
          }))
        }
        error={tried && !form.title.trim() ? '写个标题吧' : undefined}
      />
      <DateField
        label={dead ? '哪天截止' : '日期'}
        value={form.date}
        onValueChange={(value) =>
          onFormChange((previous) =>
            changeFormDate(previous, value, {
              repeatTouched,
              initialRepeat,
              initialDate,
            }),
          )
        }
        customDates={customDates}
        onCustomDatesChange={onCustomDatesChange}
        pagerKind={monthTurn}
      />
      {dead ? (
        <>
          <TimeField
            label="几点截止"
            value={form.deadlineTime}
            onValueChange={(value) =>
              onFormChange((previous) => ({
                ...previous,
                deadlineTime: value,
              }))
            }
            customTimes={customTimes}
            onCustomTimesChange={onCustomTimesChange}
          />
          <List>
            <ListRow
              setting
              icon="bell"
              title="每天提醒，直到截止"
              subtitle={
                dailyOn ? undefined : dailyOffSubtitle(notify)
              }
              control={
                <Switch
                  aria-label="每天提醒，直到截止"
                  checked={dailyOn}
                  onCheckedChange={onToggleDaily}
                />
              }
            />
            {dailyOn && dailySchedule ? (
              <>
                <hr className="hd-divider" />
                <ListRow
                  setting
                  icon="clock"
                  title={
                    <span className="hd-num">
                      每天 {dailySchedule.decoded?.time ?? '20:00'}
                    </span>
                  }
                  subtitle={
                    <span className="hd-num">
                      {dailyOnSubtitle({
                        form,
                        notify,
                        schedule: dailySchedule,
                      })}
                    </span>
                  }
                  arrow
                  onClick={() => onOpenSub('daily')}
                />
              </>
            ) : null}
          </List>
        </>
      ) : (
        <>
          <ListRow
            className="-my-2"
            title="全天"
            control={
              <Switch
                aria-label="全天"
                checked={form.allDay}
                onCheckedChange={(checked) =>
                  onFormChange((previous) => setFormAllDay(previous, checked))
                }
              />
            }
          />
          {timed ? (
            <div className="flex min-w-0 flex-col gap-2">
              <div className="grid grid-cols-2 gap-3">
                <TimeField
                  label="开始"
                  value={form.eventStart}
                  onValueChange={(value) =>
                    onFormChange((previous) => ({
                      ...previous,
                      eventStart: value,
                      eventEnd: shiftEndForStart(
                        previous.eventStart,
                        previous.eventEnd,
                        value,
                      ),
                    }))
                  }
                  customTimes={customTimes}
                  onCustomTimesChange={onCustomTimesChange}
                />
                <TimeField
                  label="结束"
                  value={form.eventEnd}
                  onValueChange={(value) =>
                    onFormChange((previous) => ({
                      ...previous,
                      eventEnd: value,
                    }))
                  }
                  customTimes={customTimes}
                  onCustomTimesChange={onCustomTimesChange}
                />
              </div>
              {sameTime ? (
                <div className="hd-field__error" role="alert">
                  <Icon name="alert" />
                  开始和结束是同一个时间，改一下
                </div>
              ) : nextDay ? (
                <p className="hd-text-sub hd-num" role="status">
                  第二天 {form.eventEnd} 结束
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      )}
      {more ? (
        <div className="flex min-w-0 flex-col gap-4">
          <List>
            <ListRow
              setting
              icon="refresh"
              title={dead ? '重复截止' : '重复'}
              subtitle={
                form.repeat.type === 'custom'
                  ? recurrenceText(repeatDate, form.repeat, {
                      long: true,
                      today,
                    })
                  : undefined
              }
              end={
                form.repeat.type === 'custom' ? undefined : (
                  <span className="hd-text-sub hd-num text-right">
                    {recurrenceText(repeatDate, form.repeat)}
                  </span>
                )
              }
              arrow
              onClick={() => onOpenSub('repeat')}
            />
            {dead ? null : (
              <ListRow
                setting
                icon="bell"
                title="提醒"
                end={
                  <span className="hd-text-sub hd-num text-right">
                    {reminderLabel(form.allDay, form.remindMinutes)}
                  </span>
                }
                arrow
                onClick={() => onOpenSub('remind')}
              />
            )}
            <ListRow
              setting
              icon="tag"
              title="分类"
              end={
                <span className="hd-text-sub hd-num text-right">
                  <Swatch color={activeCategory?.color ?? 'gray'} />
                  {activeCategory?.name ?? '其他'}
                </span>
              }
              arrow
              onClick={() => onOpenSub('cat')}
            />
          </List>
          <div className="hd-field">
            <label className="hd-field__label" htmlFor={noteId}>
              备注
            </label>
            <textarea
              id={noteId}
              className="hd-input"
              maxLength={500}
              value={form.note}
              onChange={(event) =>
                onFormChange((previous) => ({
                  ...previous,
                  note: event.target.value,
                }))
              }
            />
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="hd-row w-full text-left"
          aria-expanded={false}
          onClick={onMore}
        >
          <span className="hd-row__main">
            <span className="hd-row__title block">更多选项</span>
            <span className="hd-row__sub block">
              {dead ? '重复截止、分类、备注' : '重复、提醒、分类、备注'}
            </span>
          </span>
          <span className="hd-row__end">
            <Icon name="chevron-down" />
          </span>
        </button>
      )}
      {isEdit ? (
        <Button
          variant="danger"
          block
          disabled={!online || deleted || saving}
          onClick={onDelete}
        >
          删除
        </Button>
      ) : null}
    </div>
  )
}
