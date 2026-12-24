import { FlowerModeButton } from '../../components/ui/FlowerModeButton'

export interface FlowerSectionProps {
  flowerMode: boolean
  onFlowerModeChange: (active: boolean) => void
}

export function FlowerSection({
  flowerMode,
  onFlowerModeChange,
}: FlowerSectionProps) {
  return (
    <section
      data-section="flower"
      aria-labelledby="flower-heading"
      className="flex flex-col gap-6"
    >
      <h2 id="flower-heading" className="hd-text-title">
        花期切换
      </h2>
      <div className="flex items-center gap-3">
        <FlowerModeButton
          active={flowerMode}
          onToggle={() => onFlowerModeChange(!flowerMode)}
        />
        <span className="hd-text-small text-ink-2">
          当前：{flowerMode ? '花期' : '普通'}
        </span>
      </div>
    </section>
  )
}
