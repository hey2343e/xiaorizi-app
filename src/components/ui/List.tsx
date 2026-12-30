import { cloneElement, isValidElement, useId, useLayoutEffect, useRef } from 'react'
import { Link } from 'react-router'
import type { HTMLAttributes, ReactElement, ReactNode } from 'react'
import { attachStrike } from '../../design/assets/strike'
import type { StrikeKind } from '../../design/assets/strike'
import { Card } from './Card'
import { Icon } from './Icon'
import type { IconName } from './Icon'

export type ListRowType = 'event' | 'deadline' | 'class' | 'checkin'

export interface ListProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode
  children: ReactNode
}

export function List({ title, children, className, ...rest }: ListProps) {
  const headingId = useId()
  const classes = ['flex min-w-0 flex-col gap-2', className]
    .filter(Boolean)
    .join(' ')
  return (
    <section
      className={classes}
      aria-labelledby={title ? headingId : undefined}
      {...rest}
    >
      {title ? (
        <h3 id={headingId} className="hd-text-headline">
          {title}
        </h3>
      ) : null}
      <Card list>{children}</Card>
    </section>
  )
}

export interface ListRowProps {
  icon?: IconName | ReactNode
  time?: ReactNode
  dot?: boolean
  type?: ListRowType
  title: ReactNode
  subtitle?: ReactNode
  tag?: ReactNode
  end?: ReactNode
  arrow?: boolean
  control?: ReactNode
  done?: boolean
  strikeKind?: StrikeKind
  setting?: boolean
  href?: string
  state?: unknown
  onClick?: () => void
  className?: string
  'aria-label'?: string
  /** 行里已经有自己的控件（比如勾选框）时，把整行按钮从读屏里藏起来，只留那个控件。 */
  hideMainFromAT?: boolean
}

export function ListRow({
  icon,
  time,
  dot = false,
  type,
  title,
  subtitle,
  tag,
  end,
  arrow = false,
  control,
  done = false,
  strikeKind = 'pen',
  setting = false,
  href,
  state,
  onClick,
  className,
  'aria-label': ariaLabel,
  hideMainFromAT = false,
}: ListRowProps) {
  const classes = [
    'hd-row',
    setting ? 'hd-row--setting' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')
  const titleRef = useRef<HTMLSpanElement>(null)
  let iconNode: ReactNode = null
  if (icon !== undefined) {
    if (typeof icon === 'string') {
      iconNode = <Icon name={icon as IconName} className="hd-row__icon" />
    } else if (isValidElement<{ className?: string }>(icon)) {
      const existing = icon.props.className
      iconNode = cloneElement(icon as ReactElement<{ className?: string }>, {
        className: ['hd-row__icon', existing].filter(Boolean).join(' '),
      })
    } else {
      iconNode = <span className="hd-row__icon">{icon}</span>
    }
  }

  useLayoutEffect(() => {
    const titleElement = titleRef.current
    if (!titleElement) return
    return attachStrike(titleElement, strikeKind)
  }, [strikeKind])

  const content = (
    <>
      {iconNode}
      {time !== undefined ? (
        <span className="hd-row__time hd-num">{time}</span>
      ) : null}
      {dot ? (
        <i
          className="hd-dot"
          data-type={type}
          aria-hidden="true"
        />
      ) : null}
      <span className="hd-row__main">
        <span ref={titleRef} className="hd-row__title block">
          {title}
        </span>
        {subtitle !== undefined ? (
          <span className="hd-row__sub block">{subtitle}</span>
        ) : null}
      </span>
      {tag !== undefined ? <span className="hd-tag">{tag}</span> : null}
      {end !== undefined || arrow ? (
        <span className="hd-row__end">
          {end}
          {arrow ? <Icon name="chevron-right" /> : null}
        </span>
      ) : null}
    </>
  )

  const dataProps = {
    'data-type': type,
    'data-done': done ? '' : undefined,
  }
  const mainClasses = [
    'hd-row__main',
    'flex min-h-11 min-w-0 flex-1 items-center gap-3 self-stretch text-left',
  ].join(' ')
  const isInternal = href !== undefined && /^\/(?!\/)/.test(href)

  if (!control && href !== undefined) {
    if (isInternal) {
      return (
        <Link
          to={href}
          state={state}
          className={classes}
          aria-label={ariaLabel}
          data-type={dataProps['data-type']}
          data-done={dataProps['data-done']}
          onClick={onClick}
        >
          {content}
        </Link>
      )
    }
    return (
      <a
        href={href}
        className={classes}
        aria-label={ariaLabel}
        data-type={dataProps['data-type']}
        data-done={dataProps['data-done']}
        onClick={onClick}
      >
        {content}
      </a>
    )
  }

  if (!control && onClick) {
    return (
      <button
        type="button"
        className={classes}
        aria-label={ariaLabel}
        onClick={onClick}
        data-type={dataProps['data-type']}
        data-done={dataProps['data-done']}
      >
        {content}
      </button>
    )
  }

  let main: ReactNode
  if (onClick) {
    main = (
      <button
        type="button"
        className={mainClasses}
        aria-label={hideMainFromAT ? undefined : ariaLabel}
        aria-hidden={hideMainFromAT ? true : undefined}
        tabIndex={hideMainFromAT ? -1 : undefined}
        onMouseDown={
          hideMainFromAT ? (event) => event.preventDefault() : undefined
        }
        onClick={onClick}
      >
        {content}
      </button>
    )
  } else if (href !== undefined) {
    main = isInternal ? (
      <Link
        to={href}
        state={state}
        className={mainClasses}
        aria-label={ariaLabel}
      >
        {content}
      </Link>
    ) : (
      <a href={href} className={mainClasses} aria-label={ariaLabel}>
        {content}
      </a>
    )
  } else {
    main = <span className={mainClasses}>{content}</span>
  }

  return (
    <div
      className={classes}
      aria-label={control === undefined ? ariaLabel : undefined}
      data-type={dataProps['data-type']}
      data-done={dataProps['data-done']}
    >
      {main}
      {control !== undefined ? (
        <span className="hd-row__end">{control}</span>
      ) : null}
    </div>
  )
}
