import { Button } from '../../components/ui/Button'

export interface SheetSectionProps {
  onOpenSheet: () => void
}

export function SheetSection({ onOpenSheet }: SheetSectionProps) {
  return (
    <section
      data-section="sheet"
      aria-labelledby="sheet-heading"
      className="flex flex-col gap-6"
    >
      <h2 id="sheet-heading" className="hd-text-title">
        底部弹窗
      </h2>
      <div className="flex flex-col gap-3">
        <p className="hd-text-body">
          打开一个底部弹窗：里面有输入框、较长的内容和底部按钮，用来测试键盘遮挡、内部滚动、下滑关闭和焦点返回。
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            className="whitespace-nowrap"
            data-open-sheet=""
            onClick={onOpenSheet}
          >
            查看弹窗效果
          </Button>
          <span className="hd-text-small text-ink-2">
            弹窗 · 打开（含输入框、内部滚动与键盘遮挡示例）
          </span>
        </div>
      </div>
    </section>
  )
}
