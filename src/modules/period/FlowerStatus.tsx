// 花期状态卡（docs/02 第 10.2 节）：只把 statusView 算好的字和按钮画出来。
import { Button } from '../../components/ui/Button'
import { Icon } from '../../components/ui/Icon'
import type { StatusCardView } from './statusView'

export interface FlowerStatusProps {
  view: StatusCardView
  disabled: boolean
  onCame: () => void
  onGone: () => void
  onStill: () => void
  onFill: () => void
}

export function FlowerStatus({
  view,
  disabled,
  onCame,
  onGone,
  onStill,
  onFill,
}: FlowerStatusProps) {
  const primaryClick =
    view.primary === 'gone'
      ? onGone
      : view.primary === 'came'
        ? onCame
        : undefined
  return (
    <section className="hd-card hd-status" aria-label="现在">
      <div className="hd-status__row">
        <div className="min-w-0">
          <p className="hd-status__big hd-num">{view.title}</p>
          {view.subtitle ? (
            <p className="hd-text-sub hd-num">{view.subtitle}</p>
          ) : null}
        </div>
        {view.primary && view.primaryLabel ? (
          <Button variant="primary" disabled={disabled} onClick={primaryClick}>
            {view.primaryLabel}
          </Button>
        ) : null}
      </div>
      {view.warning ? (
        <p className="hd-text-sub hd-warnline">
          <Icon name={view.warning.icon} />
          {view.warning.text}
        </p>
      ) : null}
      {view.more.length > 0 ? (
        <div className="hd-status__more">
          {view.more.map((item) => (
            <Button
              key={item.action}
              variant={item.action === 'still' ? 'secondary' : 'text'}
              disabled={disabled}
              onClick={
                item.action === 'still'
                  ? onStill
                  : item.action === 'fill'
                    ? onFill
                    : onCame
              }
            >
              {item.label}
            </Button>
          ))}
        </div>
      ) : null}
    </section>
  )
}
