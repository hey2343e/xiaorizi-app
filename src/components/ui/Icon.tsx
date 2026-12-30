import type { SVGProps } from 'react'

// 清单同时给展示页和单元测试使用，允许与组件一起导出。
// eslint-disable-next-line react-refresh/only-export-components
export const ICON_NAMES = [
  'alert',
  'avatar-default',
  'back',
  'bell',
  'calendar-flower',
  'calendar',
  'camera',
  'chart',
  'check-small',
  'checkbox-on',
  'chevron-down',
  'chevron-right',
  'chevron-up',
  'clock',
  'copy',
  'export',
  'eye',
  'eye-off',
  'flame',
  'friends',
  'grip',
  'heart',
  'image',
  'info',
  'key',
  'lock',
  'me',
  'minus',
  'nav-bar',
  'nav-today',
  'note',
  'palette',
  'pencil',
  'plus',
  'refresh',
  'send',
  'share',
  'star',
  'study',
  'sun',
  'tag',
  'ticket',
  'to-desktop',
  'tomato',
  'x-small',
  'divider',
  'hint-arrow',
  'sun-doodle',
  'today-circle',
] as const

export type IconName = (typeof ICON_NAMES)[number]

interface ParsedIcon {
  attrs: SVGProps<SVGSVGElement>
  inner: string
}

const SVG_MODULES = import.meta.glob<string>(
  [
    '../../design/assets/icons/*.svg',
    '../../design/assets/decor/*.svg',
  ],
  { query: '?raw', import: 'default', eager: true },
)

const UNSAFE_SVG =
  /<script\b|<foreignObject\b|\son[a-z]+\s*=|(?:href|xlink:href)\s*=\s*["'](?:https?:)?\/\//i

function toReactAttr(name: string): string {
  if (name === 'class') return 'className'
  if (name === 'viewBox' || name === 'preserveAspectRatio' || name === 'xmlns') {
    return name
  }
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

function parseSvg(raw: string, name: IconName): ParsedIcon {
  const source = raw.trim()
  if (
    !source.startsWith('<svg') ||
    !source.endsWith('</svg>') ||
    UNSAFE_SVG.test(source)
  ) {
    throw new Error(`图标素材格式不正确：${name}.svg`)
  }
  const openEnd = source.indexOf('>')
  const closeStart = source.lastIndexOf('</svg>')
  if (openEnd < 0 || closeStart < openEnd) {
    throw new Error(`图标素材格式不正确：${name}.svg`)
  }
  const openTag = source.slice(0, openEnd)
  const attrSource = openTag.slice('<svg'.length)
  const attrs: Record<string, string> = {}
  const attrPattern = /([\w:-]+)\s*=\s*"([^"]*)"/g
  let match: RegExpExecArray | null
  while ((match = attrPattern.exec(attrSource)) !== null) {
    attrs[toReactAttr(match[1])] = match[2]
  }
  return {
    attrs: attrs as SVGProps<SVGSVGElement>,
    inner: source.slice(openEnd + 1, closeStart),
  }
}

function collectIcons(): Record<IconName, ParsedIcon> {
  const rawByName = new Map<string, string>()
  for (const [path, raw] of Object.entries(SVG_MODULES)) {
    const file = path.slice(path.lastIndexOf('/') + 1)
    const name = file.replace(/\.svg$/, '')
    if ((ICON_NAMES as readonly string[]).includes(name)) {
      rawByName.set(name, raw)
    }
  }
  const parsed = {} as Record<IconName, ParsedIcon>
  for (const name of ICON_NAMES) {
    const raw = rawByName.get(name)
    if (raw === undefined) {
      throw new Error(`缺少图标素材：${name}.svg`)
    }
    parsed[name] = parseSvg(raw, name)
  }
  return parsed
}

const ICONS = collectIcons()

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  name: IconName
}

export function Icon({ name, ...props }: IconProps) {
  const { 'aria-hidden': ariaHidden = true, ...rest } = props
  const asset = ICONS[name]
  return (
    <svg
      {...asset.attrs}
      {...rest}
      aria-hidden={ariaHidden}
      dangerouslySetInnerHTML={{ __html: asset.inner }}
    />
  )
}
