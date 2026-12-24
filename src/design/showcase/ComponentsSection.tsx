import { useState } from 'react'
import type { ReactNode } from 'react'
import { BottomNav } from '../../components/ui/BottomNav'
import type { BottomSheetTheme } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Checkbox } from '../../components/ui/Checkbox'
import { DateField } from '../../components/ui/DateField'
import { Icon } from '../../components/ui/Icon'
import { IconButton } from '../../components/ui/IconButton'
import { Input } from '../../components/ui/Input'
import { List, ListRow } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { Switch } from '../../components/ui/Switch'
import { SwipeRow } from '../../components/ui/SwipeRow'
import { TimeField } from '../../components/ui/TimeField'
import { ToggleOptions } from '../../components/ui/ToggleOptions'
import { todayShanghai } from '../../../shared/logic/dateTime'
import type { CustomDate } from '../../../shared/logic/dateTime'
import type { PagerKind } from '../assets/monthPager'

function ControlGroup({ children }: { children: ReactNode }) {
  return (
    <div
      data-control-group=""
      className="flex min-w-0 max-w-full items-center gap-2"
    >
      {children}
    </div>
  )
}

function FieldGroup({ children }: { children: ReactNode }) {
  return (
    <div data-control-group="" className="flex min-w-0 flex-col-reverse gap-2">
      {children}
    </div>
  )
}

export interface ComponentsSectionProps {
  flowerMode?: boolean
  pickerTheme?: BottomSheetTheme
  customTimes: readonly string[]
  onCustomTimesChange: (times: string[]) => void
  customDates: readonly CustomDate[]
  onCustomDatesChange: (dates: CustomDate[]) => void
  pagerKind: PagerKind
  onPagerKindChange: (kind: PagerKind) => void
}

export function ComponentsSection({
  flowerMode = false,
  pickerTheme,
  customTimes,
  onCustomTimesChange,
  customDates,
  onCustomDatesChange,
  pagerKind,
  onPagerKindChange,
}: ComponentsSectionProps) {
  const [name, setName] = useState('')
  const [nameError, setNameError] = useState<string | undefined>(undefined)
  const [dateValue, setDateValue] = useState(() => todayShanghai(Date.now()))
  const [timeValue, setTimeValue] = useState('08:25')
  const [emptyTime, setEmptyTime] = useState('')
  const [disabledDate] = useState(() => todayShanghai(Date.now()))
  const [errorDate, setErrorDate] = useState('')
  const [errorDateError, setErrorDateError] = useState<string | undefined>(
    '请选择日期',
  )
  const [rowClicks, setRowClicks] = useState(0)
  const [editCount, setEditCount] = useState(0)
  const [deleteCount, setDeleteCount] = useState(0)
  const [navActive, setNavActive] = useState('today')
  const [nav5Active, setNav5Active] = useState('today')

  const handleSave = (): Promise<void> =>
    new Promise((resolve) => {
      window.setTimeout(resolve, 2000)
    })

  return (
    <section
      data-section="components"
      aria-labelledby="components-heading"
      className="flex flex-col gap-6"
    >
      <h2 id="components-heading" className="hd-text-title">
        组件及状态
      </h2>

      <div className="flex flex-col gap-6">
        <section className="flex flex-col gap-4">
          <h3 className="hd-text-strong">图标</h3>
          <ControlGroup>
            <Icon name="sun" />
            <span className="hd-text-small text-ink-2">默认（aria-hidden）</span>
          </ControlGroup>
        </section>

        <section className="flex flex-col gap-4">
          <h3 className="hd-text-strong">按钮</h3>
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <ControlGroup>
                <Button variant="primary">主要按钮</Button>
                <span className="hd-text-small text-ink-2">主要 · 默认</span>
              </ControlGroup>
              <ControlGroup>
                <Button variant="secondary">次要按钮</Button>
                <span className="hd-text-small text-ink-2">次要 · 默认</span>
              </ControlGroup>
              <ControlGroup>
                <Button variant="text">文字按钮</Button>
                <span className="hd-text-small text-ink-2">文字 · 默认</span>
              </ControlGroup>
              <ControlGroup>
                <Button variant="danger">删除</Button>
                <span className="hd-text-small text-ink-2">危险 · 默认（alert 图标）</span>
              </ControlGroup>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <ControlGroup>
                <Button variant="primary" disabled>
                  禁用主要
                </Button>
                <span className="hd-text-small text-ink-2">主要 · 禁用</span>
              </ControlGroup>
              <ControlGroup>
                <Button variant="secondary" disabled>
                  禁用次要
                </Button>
                <span className="hd-text-small text-ink-2">次要 · 禁用</span>
              </ControlGroup>
              <ControlGroup>
                <Button variant="text" disabled>
                  禁用文字
                </Button>
                <span className="hd-text-small text-ink-2">文字 · 禁用</span>
              </ControlGroup>
              <ControlGroup>
                <Button variant="danger" disabled>
                  禁用危险
                </Button>
                <span className="hd-text-small text-ink-2">危险 · 禁用</span>
              </ControlGroup>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <ControlGroup>
                <Button variant="primary" onClick={handleSave}>
                  保存
                </Button>
                <span className="hd-text-small text-ink-2">
                  加载 · 点击演示，约 2 秒后恢复
                </span>
              </ControlGroup>
            </div>
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <h3 className="hd-text-strong">图标按钮</h3>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <ControlGroup>
              <IconButton
                icon="plus"
                aria-label="添加"
              />
              <span className="hd-text-small text-ink-2">普通</span>
            </ControlGroup>
            <ControlGroup>
              <IconButton icon="plus" variant="ink" aria-label="新建" />
              <span className="hd-text-small text-ink-2">墨色圆形</span>
            </ControlGroup>
            <ControlGroup>
              <IconButton icon="back" variant="sketch" aria-label="返回" />
              <span className="hd-text-small text-ink-2">手绘框</span>
            </ControlGroup>
            <ControlGroup>
              <IconButton
                icon="plus"
                variant="sketch"
                aria-label="禁用图标按钮"
                disabled
              />
              <span className="hd-text-small text-ink-2">禁用</span>
            </ControlGroup>
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <h3 className="hd-text-strong">输入框</h3>
          <div className="flex flex-col gap-4">
            <FieldGroup>
              <Input
                label="默认输入框"
                placeholder="请输入内容"
                note="说明文字"
              />
              <span className="hd-text-small text-ink-2">默认（带说明）</span>
            </FieldGroup>
            <FieldGroup>
              <Input
                label="出错输入框"
                defaultValue="写错的内容"
                error="请填写正确的名称"
              />
              <span className="hd-text-small text-ink-2">出错</span>
            </FieldGroup>
            <FieldGroup>
              <Input
                label="禁用输入框"
                defaultValue="不可修改"
                disabled
                note="禁用时的说明"
              />
              <span className="hd-text-small text-ink-2">禁用</span>
            </FieldGroup>
            <FieldGroup>
              <DateField
                label="日期输入框"
                value={dateValue}
                onValueChange={setDateValue}
                customDates={customDates}
                onCustomDatesChange={onCustomDatesChange}
                pagerKind={pagerKind}
                theme={pickerTheme}
              />
              <span className="hd-text-small text-ink-2">日期 · 已选</span>
            </FieldGroup>
            <div
              className="flex flex-col gap-2"
              data-control-group=""
              data-pager-control=""
            >
              <span className="hd-text-small text-ink-2">换月效果</span>
              <RadioOptions
                label="换月效果"
                options={[
                  { value: 'turn', label: '翻页' },
                  { value: 'slide', label: '平移' },
                ]}
                value={pagerKind}
                onValueChange={(next) => {
                  if (next === 'turn' || next === 'slide') {
                    onPagerKindChange(next)
                  }
                }}
              />
            </div>
            <FieldGroup>
              <TimeField
                label="时间输入框"
                value={timeValue}
                onValueChange={setTimeValue}
                customTimes={customTimes}
                onCustomTimesChange={onCustomTimesChange}
                theme={pickerTheme}
              />
              <span className="hd-text-small text-ink-2">时间 · 已选</span>
            </FieldGroup>
            <FieldGroup>
              <TimeField
                label="空的时间输入框"
                value={emptyTime}
                onValueChange={setEmptyTime}
                customTimes={customTimes}
                onCustomTimesChange={onCustomTimesChange}
                theme={pickerTheme}
              />
              <span className="hd-text-small text-ink-2">
                时间 · 未选，显示占位文字
              </span>
            </FieldGroup>
            <FieldGroup>
              <DateField
                label="禁用的日期输入框"
                value={disabledDate}
                onValueChange={() => undefined}
                customDates={customDates}
                onCustomDatesChange={onCustomDatesChange}
                pagerKind={pagerKind}
                disabled
                note="禁用时不会打开面板"
                theme={pickerTheme}
              />
              <span className="hd-text-small text-ink-2">日期 · 禁用</span>
            </FieldGroup>
            <FieldGroup>
              <DateField
                label="出错的日期输入框"
                value={errorDate}
                onValueChange={(next) => {
                  setErrorDate(next)
                  setErrorDateError(undefined)
                }}
                customDates={customDates}
                onCustomDatesChange={onCustomDatesChange}
                pagerKind={pagerKind}
                error={errorDateError}
                theme={pickerTheme}
              />
              <span className="hd-text-small text-ink-2">日期 · 出错</span>
            </FieldGroup>
            <FieldGroup>
              <Input
                label="昵称"
                value={name}
                placeholder="输入昵称"
                note="离开空着会报错，填写后错误马上消失"
                error={nameError}
                onChange={(event) => {
                  const next = event.target.value
                  setName(next)
                  if (next.trim()) setNameError(undefined)
                }}
                onBlur={() => {
                  if (!name.trim()) setNameError('请填写昵称')
                }}
              />
              <span className="hd-text-small text-ink-2">
                离开时报错、改对后马上消失
              </span>
            </FieldGroup>
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <h3 className="hd-text-strong">卡片</h3>
          <div className="flex flex-col gap-4">
            <FieldGroup>
              <Card>
                <span className="hd-text-body">卡片内容</span>
              </Card>
              <span className="hd-text-small text-ink-2">默认</span>
            </FieldGroup>
            <FieldGroup>
              <Card list>
                <div className="hd-row">
                  <div className="hd-row__main">
                    <div className="hd-row__title">第一行</div>
                    <div className="hd-row__sub">副文字</div>
                  </div>
                  <span className="hd-tag">标签</span>
                </div>
                <div className="hd-row">
                  <div className="hd-row__main">
                    <div className="hd-row__title">第二行</div>
                    <div className="hd-row__sub">副文字</div>
                  </div>
                  <span className="hd-tag">标签</span>
                </div>
              </Card>
              <span className="hd-text-small text-ink-2">列表样式</span>
            </FieldGroup>
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <h3 className="hd-text-strong">开关</h3>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <ControlGroup>
              <Switch
                aria-label="通知提醒（关）"
              />
              <span className="hd-text-small text-ink-2">关</span>
            </ControlGroup>
            <ControlGroup>
              <Switch aria-label="通知提醒（开）" defaultChecked />
              <span className="hd-text-small text-ink-2">开</span>
            </ControlGroup>
            <ControlGroup>
              <Switch aria-label="通知提醒（禁用关）" disabled />
              <span className="hd-text-small text-ink-2">禁用 · 关</span>
            </ControlGroup>
            <ControlGroup>
              <Switch
                aria-label="通知提醒（禁用开）"
                defaultChecked
                disabled
              />
              <span className="hd-text-small text-ink-2">禁用 · 开</span>
            </ControlGroup>
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <h3 className="hd-text-strong">复选框</h3>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <ControlGroup>
              <Checkbox
                aria-label="复选框（未选中）"
              />
              <span className="hd-text-small text-ink-2">未选中</span>
            </ControlGroup>
            <ControlGroup>
              <Checkbox aria-label="复选框（已选中）" defaultChecked />
              <span className="hd-text-small text-ink-2">已选中</span>
            </ControlGroup>
            <ControlGroup>
              <Checkbox aria-label="复选框（禁用未选中）" disabled />
              <span className="hd-text-small text-ink-2">禁用 · 未选中</span>
            </ControlGroup>
            <ControlGroup>
              <Checkbox
                aria-label="复选框（禁用已选中）"
                defaultChecked
                disabled
              />
              <span className="hd-text-small text-ink-2">禁用 · 已选中</span>
            </ControlGroup>
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <h3 className="hd-text-strong">单选组与分段切换</h3>
          <div className="flex flex-col gap-4">
            <FieldGroup>
              <RadioOptions
                label="日历视图"
                options={[
                  { value: 'month', label: '月' },
                  { value: 'week', label: '周' },
                  { value: 'day', label: '日' },
                  { value: 'list', label: '列表' },
                ]}
                defaultValue="month"
              />
              <span className="hd-text-small text-ink-2">
                已选（点击看墨滴滑动，也用作分段切换）
              </span>
            </FieldGroup>
            <FieldGroup>
              <RadioOptions
                label="未选单选组"
                options={[
                  { value: 'a', label: '甲组一' },
                  { value: 'b', label: '甲组二' },
                ]}
              />
              <span className="hd-text-small text-ink-2">未选中</span>
            </FieldGroup>
            <FieldGroup>
              <RadioOptions
                label="禁用单选组"
                options={[
                  { value: 'a', label: '禁用未选', disabled: true },
                  { value: 'b', label: '禁用已选', disabled: true },
                ]}
                defaultValue="b"
              />
              <span className="hd-text-small text-ink-2">禁用</span>
            </FieldGroup>
            <FieldGroup>
              <RadioOptions
                label="出错单选组"
                options={[
                  { value: 'a', label: '乙组一' },
                  { value: 'b', label: '乙组二' },
                ]}
                error="请选择一项"
              />
              <span className="hd-text-small text-ink-2">整组出错</span>
            </FieldGroup>
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <h3 className="hd-text-strong">多选组</h3>
          <div className="flex flex-col gap-4">
            <FieldGroup>
              <ToggleOptions
                label="今日症状"
                options={[
                  { value: 'headache', label: '头痛' },
                  { value: 'tired', label: '乏力' },
                  { value: 'bloating', label: '腹胀' },
                ]}
              />
              <span className="hd-text-small text-ink-2">默认（点击看弹一下）</span>
            </FieldGroup>
            <FieldGroup>
              <ToggleOptions
                label="禁用多选组"
                options={[
                  { value: 'a', label: '禁用未选', disabled: true },
                  { value: 'b', label: '禁用已选', disabled: true },
                ]}
                defaultValue={['b']}
              />
              <span className="hd-text-small text-ink-2">禁用</span>
            </FieldGroup>
            <FieldGroup>
              <ToggleOptions
                label="出错多选组"
                options={[
                  { value: 'a', label: '症状一' },
                  { value: 'b', label: '症状二' },
                ]}
                error="至少选择一项"
              />
              <span className="hd-text-small text-ink-2">整组出错</span>
            </FieldGroup>
          </div>
        </section>

        <section className="flex flex-col gap-4" data-showcase="list">
          <h3 className="hd-text-strong">列表</h3>
          <div className="flex flex-col gap-6">
            <List title="今天的事项">
              <ListRow
                icon="clock"
                time="08:30"
                type="event"
                dot
                title="组会"
                subtitle="会议室 A · 带上周报"
                tag="日程"
                arrow
                onClick={() => setRowClicks((count) => count + 1)}
              />
              <ListRow
                icon="calendar"
                title="链接行"
                subtitle="用真正的 a 元素实现"
                href="#list-link"
              />
              <ListRow
                icon="bell"
                title="这是一条特别特别长的列表标题用来测试超长文字不会撑破卡片和页面abcdefghijklmnopqrstuvwxyz"
                subtitle="副文字也一样很长很长很长很长很长很长很长很长很长很长"
              />
              <ListRow
                icon="star"
                type="checkin"
                dot
                title="已完成的事项"
                subtitle="带删除线和次要文字颜色"
                tag="已完成"
                done
              />
            </List>
            <List title="设置">
              <ListRow
                title="行内开关"
                subtitle="点开关不会触发整行"
                control={
                  <Switch
                    aria-label="列表行开关"
                    defaultChecked
                  />
                }
              />
              <ListRow
                setting
                title="设置页高度行"
                subtitle="最小高度 60"
                arrow
                onClick={() => setRowClicks((count) => count + 1)}
              />
            </List>
            <span hidden className="data-row-click-count" data-row-clicks={rowClicks} />
          </div>
        </section>

        <section className="flex flex-col gap-4" data-showcase="swipe-row">
          <h3 className="hd-text-strong">左滑操作</h3>
          <div className="flex flex-col gap-4">
            <List title="待办事项">
              <SwipeRow
                title="第一条：左滑或键盘聚焦操作按钮"
                onEdit={() => setEditCount((count) => count + 1)}
                onDelete={() => setDeleteCount((count) => count + 1)}
              >
                <ListRow
                  icon="clock"
                  title="第一条：左滑或键盘聚焦操作按钮"
                  subtitle="松手后归位；同时只展开一行"
                />
              </SwipeRow>
              <hr className="hd-divider" />
              <SwipeRow
                title="第二条：点别处或滚动会收起"
                onEdit={() => setEditCount((count) => count + 1)}
                onDelete={() => setDeleteCount((count) => count + 1)}
              >
                <ListRow
                  icon="star"
                  title="第二条：点别处或滚动会收起"
                  subtitle="从屏幕最左缘开始留给系统返回"
                />
              </SwipeRow>
            </List>
            <span hidden data-edit-count={editCount} />
            <span hidden data-delete-count={deleteCount} />
          </div>
        </section>

        <section className="flex flex-col gap-4" data-showcase="page-header">
          <h3 className="hd-text-strong">页头</h3>
          <div className="flex flex-col gap-2">
            <div
              className="hd-sketch relative h-96 w-full max-w-[360px] overflow-hidden"
              style={{ transform: 'translateZ(0)' }}
              data-phone-frame="page-header"
            >
              <div
                className="hd-paper h-full overflow-y-auto pb-8"
                data-scroll-root="page-header"
              >
                <div className="px-5 pt-4">
                  <PageHeader
                    title="今天"
                    subtitle="2026年12月22日 周二"
                    actions={[
                      <IconButton
                        key="bell"
                        icon="bell"
                        aria-label="提醒"
                      />,
                      <IconButton
                        key="palette"
                        icon="palette"
                        aria-label="外观"
                      />,
                      <IconButton
                        key="add"
                        icon="plus"
                        variant="ink"
                        aria-label="记一笔"
                      />,
                    ]}
                  />
                </div>
                <div className="flex flex-col gap-4 px-5 py-4">
                  {Array.from({ length: 12 }, (_, index) => (
                    <p key={index} className="hd-text-body">
                      向上滚动后页头换成居中小标题（第 {index + 1} 段占位内容）。
                    </p>
                  ))}
                </div>
              </div>
            </div>
            <ControlGroup>
              <span className="hd-text-small text-ink-2">
                小手机框内滚动 · 向下滚看小标题，滚回顶部还原
              </span>
            </ControlGroup>
          </div>
        </section>

        <section className="flex flex-col gap-4" data-showcase="bottom-nav">
          <h3 className="hd-text-strong">底部导航</h3>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <div
                className="hd-sketch relative h-64 w-full max-w-[360px] overflow-hidden"
                style={{ transform: 'translateZ(0)' }}
                data-phone-frame="bottom-nav-4"
              >
                <div className="hd-paper h-full overflow-y-auto px-5 py-4 pb-28">
                  <p className="hd-text-body">
                    4 项导航示例：今天 / 日历 / 学习 / 我的。点一下只切换示例的选中状态，不离开页面。
                  </p>
                </div>
                <BottomNav
                  items={[
                    { key: 'today', to: '/design?nav=today', label: '今天', icon: 'nav-today' },
                    { key: 'calendar', to: '/design?nav=calendar', label: '日历', icon: 'calendar' },
                    { key: 'study', to: '/design?nav=study', label: '学习', icon: 'study' },
                    { key: 'me', to: '/design?nav=me', label: '我的', icon: 'me' },
                  ]}
                  active={navActive}
                  onNavigate={(item, event) => {
                    event.preventDefault()
                    setNavActive(item.key ?? item.to)
                  }}
                  label="底部导航 4 项"
                  flowerMode={flowerMode}
                />
              </div>
              <ControlGroup>
                <span className="hd-text-small text-ink-2">
                  4 项 · 当前选中：{navActive === 'today' ? '今天' : navActive === 'calendar' ? '日历' : navActive === 'study' ? '学习' : '我的'}
                </span>
              </ControlGroup>
            </div>
            <div className="flex flex-col gap-2">
              <div
                className="hd-sketch relative h-64 w-full max-w-[360px] overflow-hidden"
                style={{ transform: 'translateZ(0)' }}
                data-phone-frame="bottom-nav-5"
              >
                <div className="hd-paper h-full overflow-y-auto px-5 py-4 pb-28">
                  <p className="hd-text-body">
                    5 项导航示例：3–5 项自动等宽，「我的」固定最右。
                  </p>
                </div>
                <BottomNav
                  items={[
                    { key: 'today', to: '/design?nav5=today', label: '今天', icon: 'nav-today' },
                    { key: 'calendar', to: '/design?nav5=calendar', label: '日历', icon: 'calendar' },
                    { key: 'study', to: '/design?nav5=study', label: '学习', icon: 'study' },
                    { key: 'friends', to: '/design?nav5=friends', label: '朋友', icon: 'friends' },
                    { key: 'me', to: '/design?nav5=me', label: '我的', icon: 'me' },
                  ]}
                  active={nav5Active}
                  onNavigate={(item, event) => {
                    event.preventDefault()
                    setNav5Active(item.key ?? item.to)
                  }}
                  label="底部导航 5 项"
                  flowerMode={flowerMode}
                />
              </div>
              <ControlGroup>
                <span className="hd-text-small text-ink-2">5 项示例</span>
              </ControlGroup>
            </div>
          </div>
        </section>

      </div>
    </section>
  )
}
