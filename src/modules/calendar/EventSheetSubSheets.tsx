import type { RecurrenceOption } from '../../../shared/logic/recurrence.ts'
import { BottomSheet } from '../../components/ui/BottomSheet.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { usePrefs } from '../prefs/prefs-context.ts'
import type { CategoryDto, DeleteScope } from './calendarApi.ts'
import { CategoryPickSheet } from './CategoryPickSheet.tsx'
import type { EventFormState, EventScopeHints } from './eventForm.ts'
import { originalMonthday } from './eventRepeat.ts'
import { RemindSheet } from './RemindSheet.tsx'
import { RepeatSheet } from './RepeatSheet.tsx'
import { ScopeSheet } from './ScopeSheet.tsx'
import type { CalendarItem } from './types.ts'

export type EventSubName =
  | 'repeat'
  | 'remind'
  | 'cat'
  | 'scope'
  | 'deleteScope'
  | 'leave'
  | ''

export interface EventSheetSubSheetsProps {
  sub: EventSubName
  form: EventFormState
  initial: EventFormState
  isEdit: boolean
  item: CalendarItem | null
  originalDate: string
  today: string
  categories: readonly CategoryDto[]
  online: boolean
  hints: EventScopeHints
  onSub: (sub: EventSubName) => void
  onForceClose: () => void
  onSaveRepeat: (choice: RecurrenceOption) => void
  onSaveRemind: (value: number | null) => void
  onCategorySaved: (category: CategoryDto) => void
  onCategoryStale: () => void
  onConfirmCategory: (categoryId: string) => void
  onConfirmScope: (scope: DeleteScope) => void
  onConfirmDeleteScope: (scope: DeleteScope) => void
}

export function EventSheetSubSheets({
  sub,
  form,
  initial,
  isEdit,
  item,
  originalDate,
  today,
  categories,
  online,
  hints,
  onSub,
  onForceClose,
  onSaveRepeat,
  onSaveRemind,
  onCategorySaved,
  onCategoryStale,
  onConfirmCategory,
  onConfirmScope,
  onConfirmDeleteScope,
}: EventSheetSubSheetsProps) {
  const prefs = usePrefs()
  const customDates = prefs.customDates ?? []
  const customTimes = prefs.customTimes ?? []

  return (
    <>
      {sub === 'repeat' ? (
        <RepeatSheet
          open
          date={form.date}
          validationDate={
            originalMonthday(form.repeat) !== undefined &&
            form.date === initial.date
              ? originalDate
              : form.date
          }
          value={form.repeat}
          originalRepeat={initial.repeat}
          initialDate={initial.date}
          today={today}
          customDates={customDates}
          onCustomDatesChange={(dates) => prefs.updateCustomDates(dates)}
          pagerKind={prefs.effects.monthTurn}
          onClose={() => onSub('')}
          onSave={onSaveRepeat}
        />
      ) : null}
      {sub === 'remind' ? (
        <RemindSheet
          open
          allDay={form.allDay}
          value={form.remindMinutes}
          customTimes={customTimes}
          onCustomTimesChange={(times) => prefs.updateCustomTimes(times)}
          onClose={() => onSub('')}
          onSave={onSaveRemind}
        />
      ) : null}
      {sub === 'cat' ? (
        <CategoryPickSheet
          open
          categories={categories}
          value={form.categoryId}
          online={online}
          onCategorySaved={onCategorySaved}
          onCategoryStale={onCategoryStale}
          onClose={() => onSub('')}
          onConfirm={onConfirmCategory}
        />
      ) : null}
      {sub === 'scope' ? (
        <ScopeSheet
          open
          mode="edit"
          date={originalDate}
          multiWeekday={hints.multiWeekday}
          dateOnly={hints.dateOnly}
          onClose={() => onSub('')}
          onConfirm={onConfirmScope}
        />
      ) : null}
      {sub === 'deleteScope' && isEdit && item ? (
        <ScopeSheet
          open
          mode="delete"
          date={item.originalDate}
          onClose={() => onSub('')}
          onConfirm={onConfirmDeleteScope}
        />
      ) : null}
      {sub === 'leave' ? (
        <BottomSheet
          open
          onOpenChange={(next) => {
            if (!next) onSub('')
          }}
          title={isEdit ? '改的不要了？' : '写的不要了？'}
          footer={
            <>
              <Button variant="danger" block onClick={onForceClose}>
                不要了
              </Button>
              <Button variant="primary" block onClick={() => onSub('')}>
                接着写
              </Button>
            </>
          }
        >
          <p className="hd-text-body" style={{ margin: 0 }}>
            还没保存，关掉就没有了。
          </p>
        </BottomSheet>
      ) : null}
    </>
  )
}
