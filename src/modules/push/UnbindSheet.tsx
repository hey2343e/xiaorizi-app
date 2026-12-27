// 解除绑定的确认弹窗：危险按钮在左，「先留着」在右。
import { AlertBar } from '../../components/ui/AlertBar'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'

export function UnbindSheet({
  open,
  title,
  text,
  online,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  open: boolean
  title: string
  text: string
  online: boolean
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel()
      }}
      title={title}
      footer={
        <>
          <Button
            variant="danger"
            block
            disabled={!online}
            loading={busy}
            loadingLabel="正在解除"
            onClick={() => onConfirm()}
          >
            解除
          </Button>
          <Button
            variant="primary"
            block
            disabled={busy}
            onClick={onCancel}
          >
            先留着
          </Button>
        </>
      }
    >
      {error ? <AlertBar>{error}</AlertBar> : null}
      <p className="hd-text-body">{text}</p>
    </BottomSheet>
  )
}
