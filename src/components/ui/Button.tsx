import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  ButtonHTMLAttributes,
  CSSProperties,
  MouseEvent,
  Ref,
} from 'react'
import { Icon } from './Icon'

export type ButtonVariant = 'primary' | 'secondary' | 'text' | 'danger'

function measureWidth(element: HTMLButtonElement | null): number | undefined {
  const width = element?.offsetWidth ?? 0
  return width > 0 ? width : undefined
}

export interface ButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'ref'> {
  variant?: ButtonVariant
  loading?: boolean
  loadingLabel?: string
  block?: boolean
  ref?: Ref<HTMLButtonElement>
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void | Promise<void>
}

export function Button({
  ref,
  variant = 'primary',
  loading = false,
  loadingLabel = '保存中',
  block = false,
  disabled = false,
  type = 'button',
  className,
  style,
  children,
  onClick,
  ...rest
}: ButtonProps) {
  const refEl = useRef<HTMLButtonElement>(null)
  const mountedRef = useRef(true)
  const busyRef = useRef(false)
  const [internalLoading, setInternalLoading] = useState(false)
  const [showBusy, setShowBusy] = useState(false)
  const [minWidth, setMinWidth] = useState<number | undefined>(undefined)
  const busy = Boolean(loading || internalLoading)

  const setRefs = useCallback(
    (node: HTMLButtonElement | null) => {
      refEl.current = node
      if (typeof ref === 'function') {
        ref(node)
      } else if (ref) {
        ref.current = node
      }
    },
    [ref],
  )

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    busyRef.current = busy
  }, [busy])

  useEffect(() => {
    if (!busy) {
      setShowBusy(false)
      return
    }
    const timer = window.setTimeout(() => {
      setShowBusy(true)
    }, 300)
    return () => {
      window.clearTimeout(timer)
    }
  }, [busy])

  useLayoutEffect(() => {
    if (!busy) {
      setMinWidth(undefined)
      return
    }
    if (minWidth === undefined) {
      const width = measureWidth(refEl.current)
      if (width !== undefined) setMinWidth(width)
    }
  }, [busy, minWidth])

  const variantClass =
    variant === 'primary'
      ? 'hd-btn--primary'
      : variant === 'secondary'
        ? 'hd-btn--secondary'
        : variant === 'danger'
          ? 'hd-btn--danger'
          : 'hd-btn--text'
  const classes = ['hd-btn', variantClass, block ? 'hd-btn--block' : '', className]
    .filter(Boolean)
    .join(' ')

  const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
    if (disabled) return
    if (busy || busyRef.current) {
      event.preventDefault()
      return
    }
    if (!onClick) return
    const result = onClick(event)
    if (result && typeof result.then === 'function') {
      busyRef.current = true
      const width = measureWidth(event.currentTarget)
      if (width !== undefined) setMinWidth(width)
      setInternalLoading(true)
      const finish = (): void => {
        if (!mountedRef.current) return
        busyRef.current = false
        setInternalLoading(false)
      }
      void Promise.resolve(result).then(finish, (error: unknown) => {
        finish()
        throw error
      })
    }
  }

  const mergedStyle: CSSProperties | undefined =
    minWidth === undefined ? style : { ...style, minWidth }

  return (
    <button
      ref={setRefs}
      type={type}
      className={classes}
      disabled={disabled}
      aria-disabled={showBusy ? true : undefined}
      data-loading={showBusy ? '' : undefined}
      style={mergedStyle}
      onClick={handleClick}
      {...rest}
    >
      {variant === 'danger' ? <Icon name="alert" /> : null}
      <span className="hd-btn__label">{children}</span>
      <span className="hd-btn__busy">
        {loadingLabel}
        <span className="hd-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      </span>
    </button>
  )
}
