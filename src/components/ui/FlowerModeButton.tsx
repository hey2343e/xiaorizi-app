export interface FlowerModeButtonProps {
  active: boolean
  onToggle: () => void
  className?: string
}

export function FlowerModeButton({
  active,
  onToggle,
  className,
}: FlowerModeButtonProps) {
  return (
    <button
      type="button"
      className={['hd-flower-btn', className].filter(Boolean).join(' ')}
      aria-pressed={active}
      aria-label={active ? '回到普通日历' : '切换到花期'}
      onClick={onToggle}
    >
      <span
        className={['hd-flower', active ? 'hd-flower--pink' : '']
          .filter(Boolean)
          .join(' ')}
        aria-hidden="true"
      />
    </button>
  )
}
