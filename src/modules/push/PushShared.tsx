// 微信推送几种页面共用的小块：编号、等待提示、10 条提示、费用、两步、没收到、复制链接。
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { Icon } from '../../components/ui/Icon'
import { List, ListRow } from '../../components/ui/List'
import { TEN_NORMAL, TEN_NORMAL_ALONE, TEN_SPARE } from './pushLogic'
import type { PushRowView } from './pushLogic'

export function NumberBadge({ n }: { n: number }) {
  return (
    <span className="hd-text-strong hd-num text-center leading-7">{n}</span>
  )
}

export function Waiting({ children }: { children: ReactNode }) {
  return (
    <p className="hd-text-sub flex items-center justify-center gap-2" role="status">
      {children}
      <span className="hd-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    </p>
  )
}

export function TenAlert({
  spare,
  alone,
}: {
  spare?: boolean
  alone?: boolean
}) {
  return (
    <AlertBar tone="info">
      {spare ? TEN_SPARE : alone ? TEN_NORMAL_ALONE : TEN_NORMAL}
    </AlertBar>
  )
}

export function CostSection() {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <List title="费用">
        <ListRow
          setting
          title="免费"
          subtitle="每天 5 条，一直能用"
          end={<span className="hd-text-strong hd-num">0 元</span>}
        />
        <ListRow
          setting
          title="付费"
          subtitle="每天 1000 条"
          end={
            <span className="hd-text-strong hd-num text-right">
              8 元一个月
              <br />
              39 元一年
            </span>
          }
        />
      </List>
      <p className="hd-text-sub">
        新用户头 7 天，免费也有每天 1000 条。付费到期不会自动扣钱，付了不能退。钱是付给 Server酱
        的，价钱以它的官网为准。
      </p>
    </section>
  )
}

export function SpeakSteps({
  hello = false,
  spare = false,
  me = false,
}: {
  hello?: boolean
  spare?: boolean
  me?: boolean
}) {
  return (
    <List>
      <ListRow
        setting
        icon={<NumberBadge n={1} />}
        title={me ? '打开微信里跟微信助理的聊天' : '打开微信里的「微信ClawBot」'}
      />
      <ListRow
        setting
        icon={<NumberBadge n={2} />}
        title={hello ? '跟它说一句「你好」' : '随便说一句'}
        subtitle={
          me
            ? '说完点「发一条测试」，看好了没有'
            : hello
              ? '它收到了，才能给你发提醒'
              : spare
                ? '就会换回来，不用重新绑'
                : '就能继续收到提醒，不用重新绑'
        }
      />
    </List>
  )
}

export function MissList() {
  return (
    <List title="微信里没收到？">
      <ListRow
        setting
        title="去「服务号」里找"
        subtitle="它收在微信聊天列表的「服务号」里"
      />
      <ListRow
        setting
        title="看看有没有关注「方糖Connect」"
        subtitle="取消关注或者屏蔽了，就收不到"
      />
      <ListRow
        setting
        title="关掉它的「消息免打扰」"
        subtitle="一开始是开着的。点右上角的小人，再点「…」，在「设置」里关。顺手把它置顶更好"
      />
    </List>
  )
}

export function CopyLink({
  url,
  online,
}: {
  url: string
  online: boolean
}) {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current)
    },
    [],
  )

  const copy = async (): Promise<void> => {
    setFailed(false)
    try {
      if (
        typeof navigator.clipboard?.writeText !== 'function'
      ) {
        throw new Error('clipboard unavailable')
      }
      await navigator.clipboard.writeText(url)
      setCopied(true)
      if (timerRef.current !== null) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setCopied(false), 2500)
    } catch {
      setCopied(false)
      setFailed(true)
    }
  }

  return (
    <>
      <Button variant="primary" block disabled={!online} onClick={copy}>
        <span className="inline-flex items-center gap-2">
          <Icon name={copied ? 'check-small' : 'copy'} className="hd-btn__icon" />
          {copied ? '复制好了，去微信吧' : '复制链接'}
        </span>
      </Button>
      {failed ? (
        <p className="hd-text-sub break-all select-text" data-copy-fallback>
          {url}
        </p>
      ) : null}
    </>
  )
}

export function PushRowItem({
  row,
  online,
  onOpen,
}: {
  row: PushRowView
  online: boolean
  onOpen: (target: PushRowView['target']) => void
}) {
  return (
    <ListRow
      setting
      icon={row.icon}
      title={row.title}
      subtitle={
        row.subtitleNumeric ? (
          <span className="hd-num">{row.subtitle}</span>
        ) : (
          row.subtitle
        )
      }
      end={
        row.end === null ? undefined : (
          <span className="hd-text-sub">{row.end}</span>
        )
      }
      arrow={online}
      onClick={online ? () => onOpen(row.target) : undefined}
    />
  )
}
