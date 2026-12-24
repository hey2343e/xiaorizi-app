import type { CSSProperties, ReactNode } from 'react'
import type { Marker, Paper } from '../../../shared/logic/theme'
import { Icon } from '../../components/ui/Icon'
import type { IconName } from '../../components/ui/Icon'
import { TokenValue } from './TokenValue'

interface SwatchProps {
  token: string
  paper: Paper
  marker?: Marker
}

function Swatch({ token, paper, marker }: SwatchProps) {
  const style = { backgroundColor: `var(${token})` } as CSSProperties
  return (
    <span
      aria-hidden="true"
      data-paper={paper}
      data-marker={marker}
      className="hd-sketch block h-8 w-12 shrink-0"
      style={style}
    />
  )
}

interface TokenRowProps {
  token: string
  name: string
  paper: Paper
  marker?: Marker
  leading: ReactNode
  nameClassName?: string
  nameStyle?: CSSProperties
}

function TokenRow({
  token,
  name,
  paper,
  marker,
  leading,
  nameClassName = 'hd-text-body',
  nameStyle,
}: TokenRowProps) {
  return (
    <div data-palette-row="" className="flex min-w-0 items-center gap-2">
      {leading}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={`${nameClassName} min-w-0 break-words`}
          style={nameStyle}
        >
          {name}
        </span>
        <span className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap">
          <span className="hd-text-small">{token}</span>
          <TokenValue token={token} paper={paper} marker={marker} />
        </span>
      </div>
    </div>
  )
}

const PAPER_INK = [
  { token: '--paper', name: '页面底色' },
  { token: '--paper-dot', name: '纸张点阵' },
  { token: '--card', name: '卡片、输入框、列表组' },
  { token: '--photo', name: '拍立得相纸' },
  { token: '--ink', name: '正文、主要按钮、图标、线条' },
  { token: '--ink-2', name: '次要文字、未选中图标、农历' },
  { token: '--placeholder', name: '输入框占位文字' },
  { token: '--on-ink', name: '墨色实心按钮上的文字' },
] as const

const MARKERS: readonly { key: Marker; name: string }[] = [
  { key: 'yellow', name: '黄（默认）' },
  { key: 'pink', name: '粉' },
  { key: 'blue', name: '蓝' },
  { key: 'green', name: '绿' },
]

const SEMANTIC: readonly {
  token: string
  name: string
  icon: IconName
}[] = [
  { token: '--success', name: '成功', icon: 'check-small' },
  { token: '--warning', name: '警告', icon: 'alert' },
  { token: '--danger', name: '危险', icon: 'alert' },
  { token: '--info', name: '信息', icon: 'info' },
]

const TYPES = [
  { key: 'event', name: '日程' },
  { key: 'deadline', name: '截止' },
  { key: 'class', name: '课表' },
  { key: 'checkin', name: '打卡' },
] as const

const CATEGORIES = [
  { key: 'blue', name: '蓝' },
  { key: 'sky', name: '天蓝' },
  { key: 'teal', name: '青' },
  { key: 'green', name: '绿' },
  { key: 'lime', name: '黄绿' },
  { key: 'amber', name: '琥珀' },
  { key: 'orange', name: '橙' },
  { key: 'red', name: '红' },
  { key: 'pink', name: '粉' },
  { key: 'purple', name: '紫' },
  { key: 'indigo', name: '靛' },
  { key: 'gray', name: '灰' },
] as const

const FLOWER_COLORS = [
  { token: '--flower-paper', name: '花期页面底色' },
  { token: '--flower-card', name: '花期卡片' },
  { token: '--period-band', name: '已记录经期' },
  { token: '--period-predict', name: '预计经期' },
  { token: '--period-text', name: '花期文字' },
  { token: '--fertile', name: '易孕期' },
  { token: '--flower-marker', name: '花期马克笔' },
] as const

const HL_COLORS = [
  { token: '--hl-green', name: '绿（默认）' },
  { token: '--hl-blue', name: '蓝' },
  { token: '--hl-yellow', name: '黄' },
  { token: '--hl-orange', name: '橙' },
  { token: '--hl-purple', name: '紫' },
] as const

export interface PaletteSectionProps {
  paper: Paper
}

export function PaletteSection({ paper }: PaletteSectionProps) {
  return (
    <section
      data-section="palette"
      aria-labelledby="palette-heading"
      className="flex flex-col gap-6"
    >
      <h2 id="palette-heading" className="hd-text-title">
        色板
      </h2>
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h3 className="hd-text-strong">纸与墨</h3>
          <div className="grid grid-cols-1 gap-2">
            {PAPER_INK.map((item) => (
              <TokenRow
                key={item.token}
                token={item.token}
                name={item.name}
                paper={paper}
                leading={<Swatch token={item.token} paper={paper} />}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="hd-text-strong">马克笔</h3>
          <div className="grid grid-cols-1 gap-2">
            {MARKERS.map((item) => (
              <div
                key={item.key}
                data-palette-row=""
                className="flex min-w-0 items-center gap-2"
              >
                <Swatch token="--marker" paper={paper} marker={item.key} />
                <span className="hd-text-body min-w-0 flex-1 break-words">
                  {item.name}
                </span>
                <TokenValue token="--marker" paper={paper} marker={item.key} />
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="hd-text-strong">语义色</h3>
          <div className="grid grid-cols-1 gap-2">
            {SEMANTIC.map((item) => (
              <TokenRow
                key={item.token}
                token={item.token}
                name={item.name}
                paper={paper}
                nameClassName="hd-text-strong"
                nameStyle={{ color: `var(${item.token})` }}
                leading={
                  <Icon
                    name={item.icon}
                    className="size-5 shrink-0"
                    style={{ color: `var(${item.token})` }}
                  />
                }
              />
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="hd-text-strong">类型色</h3>
          <div className="grid grid-cols-1 gap-2">
            {TYPES.map((item) => (
              <div
                key={item.key}
                data-type={item.key}
                data-palette-row=""
                className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"
              >
                <i className="hd-dot" aria-hidden="true" />
                <span className="hd-tag">{item.name}</span>
                <span className="hd-text-small hd-num inline-flex items-baseline gap-1 whitespace-nowrap">
                  圆点 <TokenValue token={`--type-${item.key}`} paper={paper} />
                </span>
                <span className="hd-text-small hd-num inline-flex items-baseline gap-1 whitespace-nowrap">
                  文字{' '}
                  <TokenValue
                    token={`--type-${item.key}-text`}
                    paper={paper}
                  />
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="hd-text-strong">12 分类色</h3>
          <div className="grid grid-cols-4 gap-x-2 gap-y-4">
            {CATEGORIES.map((item) => (
              <div key={item.key} className="flex min-w-0 flex-col gap-1">
                <span
                  className="hd-bar block w-full min-w-0"
                  data-cat={item.key}
                >
                  色条
                </span>
                <span className="hd-text-small">{item.name}</span>
                <span className="hd-text-small hd-num whitespace-nowrap">
                  <TokenValue token={`--cat-${item.key}-bg`} paper={paper} />
                </span>
                <span className="hd-text-small hd-num whitespace-nowrap">
                  <TokenValue token={`--cat-${item.key}-text`} paper={paper} />
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="hd-text-strong">花期色</h3>
          <div className="grid grid-cols-1 gap-2">
            {FLOWER_COLORS.map((item) => (
              <TokenRow
                key={item.token}
                token={item.token}
                name={item.name}
                paper={paper}
                leading={<Swatch token={item.token} paper={paper} />}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="hd-text-strong">放假荧光笔</h3>
          <div className="grid grid-cols-1 gap-2">
            {HL_COLORS.map((item) => (
              <TokenRow
                key={item.token}
                token={item.token}
                name={item.name}
                paper={paper}
                leading={<Swatch token={item.token} paper={paper} />}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
