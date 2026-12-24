import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'

export interface NotifyConfirmSheetProps {
  all: boolean
  onClose: () => void
  onConfirm: () => void
}

/** 关「系统警告」或「全部提醒」前的二次确认；下滑、点遮罩都等于「先留着」。 */
export function NotifyConfirmSheet({
  all,
  onClose,
  onConfirm,
}: NotifyConfirmSheetProps) {
  return (
    <BottomSheet
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={all ? '关掉全部提醒？' : '关掉系统警告？'}
      footer={
        <>
          <Button variant="danger" block onClick={onConfirm}>
            关掉
          </Button>
          <Button variant="primary" block onClick={onClose}>
            先留着
          </Button>
        </>
      }
    >
      <p className="hd-text-body" style={{ margin: 0 }}>
        {all ? '系统警告也会一起关掉。' : ''}
        备份失败、推送失败、密码被重置时，微信里不会再告诉你。
      </p>
      <p className="hd-text-body mt-2" style={{ marginBottom: 0 }}>
        「今天」页顶上的警告还是会出现。
      </p>
    </BottomSheet>
  )
}
