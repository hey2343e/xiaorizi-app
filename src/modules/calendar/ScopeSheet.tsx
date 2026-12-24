import { useState } from 'react'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { RadioOptions } from '../../components/ui/RadioOptions'
import type { DeleteScope } from './calendarApi.ts'
import { scopeHintText, type ScopeMode } from './calendarScope.ts'

export interface ScopeSheetProps {
  open: boolean
  mode: ScopeMode
  date: string
  multiWeekday?: boolean
  dateOnly?: boolean
  onClose: () => void
  onConfirm: (scope: DeleteScope) => void
}

/** 「删哪几次？」「改哪几次？」：日历页和改日程弹窗共用，不依赖页面状态。 */
export function ScopeSheet({
  open,
  mode,
  date,
  multiWeekday,
  dateOnly,
  onClose,
  onConfirm,
}: ScopeSheetProps) {
  const [scope, setScope] = useState<DeleteScope>('one')
  const isDelete = mode === 'delete'
  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={isDelete ? '删哪几次？' : '改哪几次？'}
      footer={
        <>
          <Button variant="secondary" block onClick={onClose}>
            取消
          </Button>
          <Button
            variant={isDelete ? 'danger' : 'primary'}
            block
            onClick={() => onConfirm(scope)}
          >
            {isDelete ? '删除' : '保存'}
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <RadioOptions
          label={isDelete ? '删哪几次' : '改哪几次'}
          value={scope}
          onValueChange={(value) => setScope(value as DeleteScope)}
          options={[
            { value: 'one', label: '只这一次' },
            { value: 'after', label: '这次和以后' },
            { value: 'all', label: '全部' },
          ]}
        />
        <p className="hd-text-sub hd-num" role="status">
          {scopeHintText({ mode, scope, date, multiWeekday, dateOnly })}
        </p>
      </div>
    </BottomSheet>
  )
}
