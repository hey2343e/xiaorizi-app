import { Link, useLocation } from 'react-router'
import type { MouseEvent } from 'react'
import { normalizePath } from '../../app/nav'
import { Icon } from './Icon'
import type { IconName } from './Icon'

export interface BottomNavItem {
  key?: string
  to: string
  label: string
  icon: IconName
}

export interface BottomNavProps {
  items: readonly BottomNavItem[]
  active?: string
  onNavigate?: (item: BottomNavItem, event: MouseEvent<HTMLAnchorElement>) => void
  label?: string
  className?: string
  flowerMode?: boolean
}

export function BottomNav({
  items,
  active,
  onNavigate,
  label = '主导航',
  className,
  flowerMode = false,
}: BottomNavProps) {
  const location = useLocation()
  const classes = ['hd-nav', className].filter(Boolean).join(' ')
  const currentPath = normalizePath(location.pathname)

  return (
    <nav
      className={classes}
      aria-label={label}
      data-mode={flowerMode ? 'flower' : undefined}
    >
      {items.map((item) => {
        const key = item.key ?? item.to
        const toPath = normalizePath(item.to)
        const current =
          active !== undefined
            ? active === key || active === item.to
            : currentPath === toPath ||
              (toPath !== '/' && currentPath.startsWith(`${toPath}/`))
        return (
          <Link
            key={key}
            to={item.to}
            className="hd-nav__item"
            aria-current={current ? 'page' : undefined}
            onClick={(event) => onNavigate?.(item, event)}
          >
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </Link>
        )
      })}
    </nav>
  )
}
