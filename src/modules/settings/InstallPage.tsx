import { useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { PAGES, samePath } from '../../app/nav'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { IconButton } from '../../components/ui/IconButton'
import { List, ListRow } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { RadioOptions } from '../../components/ui/RadioOptions'
import type { RadioOption } from '../../components/ui/RadioOptions'
import { getInstallState, promptInstall } from '../../lib/install'
import { APP_ICON_URL } from '../install/appIcon'
import { useInstallState } from '../install/useInstallState'

type PhoneOs = 'android' | 'iphone'

const OS_OPTIONS: readonly RadioOption[] = [
  { value: 'android', label: '安卓' },
  { value: 'iphone', label: 'iPhone' },
]

/* 示意图里的小图形，照浏览器自己的样子简画，不是应用里的图标。 */
const S = ({ d }: { d: string }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
)

const Menu = () => <S d="M4 7h16M4 12h16M4 17h16" />
const Dots = () => <S d="M5 12h.01M12 12h.01M19 12h.01" />
const ShareI = () => (
  <S d="M12 15V4M8 7.500l4-4 4 4M7 11H5v9h14v-9h-2" />
)
const BackI = () => <S d="M15 5l-7 7 7 7" />
const PlusI = () => <S d="M4 4h16v16H4zM12 8.500v7M8.500 12h7" />
const Tab = () => <S d="M5 5h14v14H5z" />
const PhoneI = () => (
  <S d="M7 3h10v18H7zM12 8v7M9 12.500l3 3 3-3" />
)

const Hit = ({ children }: { children: ReactNode }) => (
  <span className="hd-step__hit">{children}</span>
)

const Gray = ({ w }: { w: number }) => (
  <div className="hd-step__line">
    <i data-kind="icon" />
    <i style={{ width: w }} />
  </div>
)

function Step({
  n,
  title,
  sub,
  children,
}: {
  n: number
  title: string
  sub?: string
  children: ReactNode
}) {
  return (
    <li className="hd-step">
      <span className="hd-step__n hd-text-strong hd-num">{n}</span>
      <p className="hd-text-strong">{title}</p>
      {sub ? <p className="hd-text-sub">{sub}</p> : null}
      <div className="hd-step__pic" aria-hidden="true">
        {children}
      </div>
    </li>
  )
}

function AndroidSteps() {
  return (
    <ol className="hd-steps">
      <Step n={1} title="点 Edge 右下角的菜单">
        <div className="hd-step__line hd-step__line--bar">
          <BackI />
          <i data-kind="url" />
          <Tab />
          <span style={{ width: 22 }} />
          <Hit>
            <Menu />
          </Hit>
        </div>
      </Step>
      <Step
        n={2}
        title="点「添加到手机」"
        sub="也可能写「添加到主屏幕」。没看到就往左滑，找下一页"
      >
        <Gray w={72} />
        <div className="hd-step__line">
          <Hit>
            <PhoneI />
            <b className="hd-marker">添加到手机</b>
          </Hit>
        </div>
        <Gray w={96} />
      </Step>
      <Step n={3} title="点「安装」或「添加」">
        <div className="hd-step__line hd-step__line--bar">
          <i style={{ width: 90 }} />
          <Hit>
            <b className="hd-marker">安装</b>
          </Hit>
        </div>
      </Step>
    </ol>
  )
}

function IosSteps() {
  return (
    <ol className="hd-steps">
      <Step
        n={1}
        title="点 Safari 右下角的「···」"
        sub="没有「···」，就直接做第 2 步"
      >
        <div className="hd-step__line hd-step__line--bar">
          <BackI />
          <i data-kind="url" />
          <Hit>
            <Dots />
          </Hit>
        </div>
      </Step>
      <Step n={2} title="点「共享」" sub="就是这个方框加箭头的按钮">
        <div className="hd-step__line">
          <Hit>
            <ShareI />
            <b className="hd-marker">共享</b>
          </Hit>
        </div>
        <Gray w={84} />
      </Step>
      <Step
        n={3}
        title="往下滑，点「添加到主屏幕」"
        sub="没看到就滑到最底下，点「编辑操作」把它加上"
      >
        <Gray w={72} />
        <div className="hd-step__line">
          <Hit>
            <PlusI />
            <b className="hd-marker">添加到主屏幕</b>
          </Hit>
        </div>
      </Step>
      <Step
        n={4}
        title="点「添加」"
        sub="看到「作为网页 App 打开」的开关，先把它打开"
      >
        <div className="hd-step__line hd-step__line--bar">
          <i style={{ width: 60 }} />
          <Hit>
            <b className="hd-marker">添加</b>
          </Hit>
        </div>
        <div className="hd-step__line">
          作为网页 App 打开
          <i data-kind="on" />
        </div>
      </Step>
    </ol>
  )
}

/** 装完桌面上没有图标，多半是小米没给浏览器这个权限。 */
function MissingList() {
  return (
    <List title="桌面上没有？">
      <ListRow
        setting
        title="小米、红米要先开一个权限"
        subtitle="手机的「设置」› 应用设置 › 应用管理 › Edge › 权限管理 › 打开「桌面快捷方式」，再添加一次"
      />
      <ListRow
        setting
        title="往后翻几页找找"
        subtitle="图标可能放到了最后一屏"
      />
    </List>
  )
}

function stateFrom(state: unknown): string | null {
  if (typeof state !== 'object' || state === null) return null
  const value = (state as { from?: unknown }).from
  return typeof value === 'string' ? value : null
}

/** 设置 › 外观 › 添加到桌面，也从今天页卡片的「去添加」进来（docs/02 第 8.6 节）。 */
export function InstallPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const install = useInstallState()
  const [os, setOs] = useState<PhoneOs>(() =>
    getInstallState().environment === 'iphone' ? 'iphone' : 'android',
  )
  const [way, setWay] = useState<'prompt' | 'self'>('prompt')
  const [asking, setAsking] = useState(false)
  const [accepted, setAccepted] = useState(false)

  const fromPath = stateFrom(location.state)
  const cameFromToday = fromPath ? samePath(fromPath, PAGES.today.path) : false
  const cameFromAppearance = fromPath
    ? samePath(fromPath, PAGES.appearance.path)
    : false
  const backLabel = cameFromToday ? '返回今天' : '返回外观'
  const handleBack = (): void => {
    if (cameFromToday || cameFromAppearance) {
      navigate(-1)
    } else {
      navigate(PAGES.appearance.path, { replace: true })
    }
  }

  const actualAndroid = install.environment === 'android'
  const ok = actualAndroid && (accepted || install.installed)
  const canPrompt =
    actualAndroid &&
    !install.standalone &&
    way === 'prompt' &&
    !ok &&
    (install.canPrompt || asking)

  const handlePrompt = async (): Promise<void> => {
    if (asking) return
    setAsking(true)
    const outcome = await promptInstall()
    setAsking(false)
    if (outcome === 'accepted') setAccepted(true)
  }

  return (
    <>
      <PageHeader
        title="添加到桌面"
        titleTabIndex={-1}
        actions={[
          <IconButton
            key="back"
            icon="back"
            variant="sketch"
            aria-label={backLabel}
            onClick={handleBack}
          />,
        ]}
      />
      <div className="flex min-w-0 items-center gap-4">
        <img className="hd-app-icon" src={APP_ICON_URL} alt="" />
        <p className="hd-text-body min-w-0">
          像 App 一样从桌面打开，没有网址栏，也更快
        </p>
      </div>
      <RadioOptions
        label="哪种手机"
        value={os}
        options={OS_OPTIONS}
        onValueChange={(value) => {
          if (value === 'android' || value === 'iphone') setOs(value)
        }}
      />
      {os === 'iphone' ? (
        <>
          <IosSteps />
          <AlertBar tone="info">
            第一次从桌面打开，可能要再登录一次。账号和记录都还在
          </AlertBar>
        </>
      ) : ok ? (
        <>
          <AlertBar tone="success">加好了，去桌面找「小日子」</AlertBar>
          <MissingList />
        </>
      ) : canPrompt ? (
        <>
          <Button
            variant="primary"
            block
            disabled={asking}
            onClick={handlePrompt}
          >
            添加到桌面
          </Button>
          <Button variant="text" block onClick={() => setWay('self')}>
            没反应？看看怎么自己加
          </Button>
        </>
      ) : (
        <>
          <AndroidSteps />
          <MissingList />
        </>
      )}
    </>
  )
}
