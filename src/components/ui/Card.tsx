import type { HTMLAttributes } from 'react'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  list?: boolean
}

export function Card({ list = false, className, ...rest }: CardProps) {
  const classes = ['hd-card', list ? 'hd-card--list' : '', className]
    .filter(Boolean)
    .join(' ')
  return <div className={classes} {...rest} />
}

