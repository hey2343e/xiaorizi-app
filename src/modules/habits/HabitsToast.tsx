// 打卡的底部提示条：没存上弹回、删习惯后的撤销。换页时数据还在 store 里，不丢也不重复。
import { UndoToast } from '../../components/ui/UndoToast'
import type { HabitsToastState } from './habitsStore'

export interface HabitsToastProps {
  toast: HabitsToastState | null
  onAction: () => void
  onDismiss: (key?: number) => void
  /** 没有底部导航的页面离底边近一点 */
  low?: boolean
}

export function HabitsToast({
  toast,
  onAction,
  onDismiss,
  low = false,
}: HabitsToastProps) {
  if (!toast) return null
  return (
    <UndoToast
      className={low ? 'hd-toast--low' : undefined}
      open
      toastKey={toast.key}
      message={toast.message}
      actionLabel={toast.actionLabel}
      onUndo={onAction}
      onDismiss={(key) => onDismiss(typeof key === 'number' ? key : undefined)}
      onConfirm={(key) => onDismiss(typeof key === 'number' ? key : undefined)}
    />
  )
}
