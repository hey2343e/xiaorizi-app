import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import type { Base } from '../../../shared/logic/theme'
import { isMarker } from '../../../shared/logic/theme'
import type { PagerKind } from '../../design/assets/monthPager'
import type { StrikeKind } from '../../design/assets/strike'
import { getSettingsCategory, PAGES } from '../../app/nav'
import type { CategoryId, PageId } from '../../app/nav'
import { BackButton } from '../../app/BackButton'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { Checkbox } from '../../components/ui/Checkbox'
import { Icon } from '../../components/ui/Icon'
import { List, ListRow } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { RadioOptions } from '../../components/ui/RadioOptions'
import type { RadioOption } from '../../components/ui/RadioOptions'
import { Switch } from '../../components/ui/Switch'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { api } from '../../lib/api'
import { usePrefs } from '../prefs/prefs-context'
import { useInstallState } from '../install/useInstallState'
import { MonthSample } from './MonthSample'
import { ListSample } from './ListSample'
import type {
  DayTurn,
  DoneHabitMode,
  DoneTodayMode,
  ListStyle,
} from '../../../shared/schemas/effects'

export type AppearancePart = 'colors' | 'donePlace' | 'calendarLook'

const BASE_OPTIONS: readonly RadioOption[] = [
  { value: 'light', label: '浅色纸' },
  { value: 'dark', label: '夜间手账' },
  { value: 'system', label: '跟随系统' },
]

const MARKER_OPTIONS: readonly RadioOption[] = [
  { value: 'yellow', label: '黄' },
  { value: 'pink', label: '粉' },
  { value: 'blue', label: '蓝' },
  { value: 'green', label: '绿' },
]

const STRIKE_OPTIONS: readonly RadioOption[] = [
  { value: 'pen', label: '细笔' },
  { value: 'marker', label: '马克笔' },
]

const TURN_OPTIONS: readonly RadioOption[] = [
  { value: 'turn', label: '翻页' },
  { value: 'slide', label: '平移' },
]

const DAY_TURN_OPTIONS: readonly RadioOption[] = [
  { value: 'button', label: '按钮' },
  { value: 'turn', label: '翻页' },
  { value: 'slide', label: '平移' },
]

const LIST_STYLE_OPTIONS: readonly RadioOption[] = [
  { value: 'card', label: '卡片' },
  { value: 'side', label: '日期在左' },
]

const DONE_HABITS_OPTIONS: readonly RadioOption[] = [
  { value: 'fold', label: '收成一行' },
  { value: 'sink', label: '排到下面' },
]

const DONE_TODAY_OPTIONS: readonly RadioOption[] = [
  { value: 'fold', label: '收成一行' },
  { value: 'sink', label: '排到下面' },
  { value: 'stay', label: '留在原处' },
]

const TUCK_SAY: Record<DoneHabitMode, string> = {
  fold: '全收成一行，点开能看',
  sink: '划掉，排到没打的下面',
}

const PLAN_SAY: Record<DoneTodayMode, string> = {
  fold: '全收成一行，点开能看',
  sink: '划掉，排到没做的下面',
  stay: '不排序，一直按时间排',
}

const PART_TITLES: Record<AppearancePart, string> = {
  colors: '颜色',
  donePlace: '做完以后',
  calendarLook: '日历样子',
}

const APPEARANCE_SUBS: Partial<Record<PageId, string>> = {
  colors: '底色、马克笔',
  donePlace: '横线、收起来、排到下面',
  calendarLook: '翻页、换天、列表',
}

const SAMPLE_HABITS = [
  '背单词',
  '晨跑',
  '把上周借的三本书还给图书馆，顺便问能不能续借',
] as const

function parseBase(value: string): Base | null {
  return value === 'light' || value === 'dark' || value === 'system'
    ? value
    : null
}

function parseStrike(value: string): StrikeKind | null {
  return value === 'pen' || value === 'marker' ? value : null
}

function parseTurn(value: string): PagerKind | null {
  return value === 'turn' || value === 'slide' ? value : null
}

function parseDayTurn(value: string): DayTurn | null {
  return value === 'button' || value === 'turn' || value === 'slide'
    ? value
    : null
}

function parseListStyle(value: string): ListStyle | null {
  return value === 'card' || value === 'side' ? value : null
}

function parseDoneHabits(value: string): DoneHabitMode | null {
  return value === 'fold' || value === 'sink' ? value : null
}

function parseDoneToday(value: string): DoneTodayMode | null {
  return value === 'fold' || value === 'sink' || value === 'stay'
    ? value
    : null
}

function HabitSample({
  title,
  kind,
  start = false,
}: {
  title: string
  kind: StrikeKind
  start?: boolean
}) {
  const [done, setDone] = useState(start)
  return (
    <ListRow
      dot
      type="checkin"
      title={title}
      done={done}
      strikeKind={kind}
      control={
        <Checkbox
          aria-label={title}
          checked={done}
          onCheckedChange={(value) => setDone(value === true)}
        />
      }
    />
  )
}

/** 设置大类页（外观、提醒、日历和课表、账号和数据、管理）和外观的三个第三级页。 */
export function SettingsCategoryPage({
  category,
  part,
}: {
  category: CategoryId
  part?: AppearancePart
}) {
  const location = useLocation()
  const def = getSettingsCategory(category)
  const online = useBrowserOnline()
  const { theme, effects, setTheme, updateEffects } = usePrefs()
  const standalone = useInstallState().standalone
  const [preview, setPreview] = useState<
    'strike' | 'turn' | 'list' | null
  >(null)
  const [pushTag, setPushTag] = useState<string | null>(null)
  const from = { from: location.pathname }

  useEffect(() => {
    if (category !== 'reminders') return
    let cancelled = false
    Promise.all([
      api.getPush({ handleUnauthorized: false }),
      import('../push/pushLogic'),
    ])
      .then(([status, pushLogic]) => {
        if (cancelled) return
        setPushTag(
          status.ready ? pushLogic.reminderTag(status) : null,
        )
      })
      .catch(() => {
        // 没取到就空着，不挡住别的行，也不写「还没绑定」。
      })
    return () => {
      cancelled = true
    }
  }, [category])

  useEffect(() => {
    setPreview(null)
  }, [part])

  const updateTheme = (patch: { base?: Base; marker?: typeof theme.marker }): void => {
    setTheme({
      v: 1,
      base: patch.base ?? theme.base,
      marker: patch.marker ?? theme.marker,
    })
  }

  const previewButton = (
    kind: 'strike' | 'turn' | 'list',
    name: string,
  ) => (
    <button
      type="button"
      className="hd-row__more"
      aria-label={`预览${name}`}
      onClick={() => setPreview(kind)}
    >
      <span className="hd-text-sub">预览</span>
      <Icon name="chevron-right" />
    </button>
  )

  const strikeRadio = (
    <RadioOptions
      label="横线"
      value={effects.strike}
      options={STRIKE_OPTIONS}
      disabled={!online}
      onValueChange={(value) => {
        const strike = parseStrike(value)
        if (strike) updateEffects({ strike })
      }}
    />
  )

  const turnRadio = (
    <RadioOptions
      label="翻页效果"
      value={effects.monthTurn}
      options={TURN_OPTIONS}
      disabled={!online}
      onValueChange={(value) => {
        const monthTurn = parseTurn(value)
        if (monthTurn) updateEffects({ monthTurn })
      }}
    />
  )

  const dayTurnHint =
    effects.dayTurn === 'button'
      ? '点右下角的箭头，左右滑只动画布'
      : '左右滑，画布到头了再滑一次就换天'

  const listStyleRadio = (
    <RadioOptions
      label="列表样子"
      value={effects.listStyle}
      options={LIST_STYLE_OPTIONS}
      disabled={!online}
      onValueChange={(value) => {
        const listStyle = parseListStyle(value)
        if (listStyle) updateEffects({ listStyle })
      }}
    />
  )

  const title = part ? PART_TITLES[part] : def.title

  return (
    <>
      <PageHeader
        title={title}
        titleTabIndex={-1}
        actions={[
          <BackButton key="back" parent={part ? 'appearance' : 'me'} />,
        ]}
      />
      <List>
        {part === 'colors' ? (
          <>
            <div className="hd-row hd-row--pick">
              <span className="hd-text-strong">底色</span>
              <RadioOptions
                label="底色"
                value={theme.base}
                options={BASE_OPTIONS}
                disabled={!online}
                onValueChange={(value) => {
                  const base = parseBase(value)
                  if (base) updateTheme({ base })
                }}
              />
            </div>
            <div className="hd-row hd-row--pick">
              <span className="hd-text-strong">马克笔</span>
              <RadioOptions
                label="马克笔"
                value={theme.marker}
                options={MARKER_OPTIONS}
                disabled={!online}
                onValueChange={(value) => {
                  if (isMarker(value)) updateTheme({ marker: value })
                }}
              />
            </div>
          </>
        ) : null}
        {part === 'donePlace' ? (
          <>
            <div className="hd-row hd-row--pick">
              <span className="hd-text-strong">横线</span>
              <div className="hd-row__pick">
                {strikeRadio}
                {previewButton('strike', '打卡横线')}
              </div>
            </div>
            <div className="hd-row hd-row--pick">
              <span className="hd-text-strong">打完的卡</span>
              <RadioOptions
                label="打完的卡"
                value={effects.doneHabits}
                options={DONE_HABITS_OPTIONS}
                disabled={!online}
                onValueChange={(value) => {
                  const doneHabits = parseDoneHabits(value)
                  if (doneHabits) updateEffects({ doneHabits })
                }}
              />
              <p className="hd-text-sub">{TUCK_SAY[effects.doneHabits]}</p>
            </div>
            <div className="hd-row hd-row--pick">
              <span className="hd-text-strong">今天页做完的日程</span>
              <RadioOptions
                label="今天页做完的日程"
                value={effects.doneToday}
                options={DONE_TODAY_OPTIONS}
                disabled={!online}
                onValueChange={(value) => {
                  const doneToday = parseDoneToday(value)
                  if (doneToday) updateEffects({ doneToday })
                }}
              />
              <p className="hd-text-sub">{PLAN_SAY[effects.doneToday]}</p>
            </div>
          </>
        ) : null}
        {part === 'calendarLook' ? (
          <>
            <div className="hd-row hd-row--pick">
              <span className="hd-text-strong">翻页效果</span>
              <div className="hd-row__pick">
                {turnRadio}
                {previewButton('turn', '翻页效果')}
              </div>
            </div>
            <div className="hd-row hd-row--pick">
              <span className="hd-text-strong">日视图换天</span>
              <RadioOptions
                label="日视图换天"
                value={effects.dayTurn}
                options={DAY_TURN_OPTIONS}
                disabled={!online}
                onValueChange={(value) => {
                  const dayTurn = parseDayTurn(value)
                  if (dayTurn) updateEffects({ dayTurn })
                }}
              />
              <p className="hd-text-sub">{dayTurnHint}</p>
            </div>
            <div className="hd-row hd-row--pick">
              <span className="hd-text-strong">列表样子</span>
              <div className="hd-row__pick">
                {listStyleRadio}
                {previewButton('list', '列表样子')}
              </div>
            </div>
          </>
        ) : null}

        {part === undefined
          ? def.items.map((pageId) => {
              const page = PAGES[pageId]
              const offlineBlocked = pageId === 'push' && !online
              return (
                <ListRow
                  key={pageId}
                  setting
                  icon={page.icon}
                  title={page.title}
                  subtitle={APPEARANCE_SUBS[pageId]}
                  end={
                    pageId === 'push' ? (
                      pushTag ? (
                        <span className="hd-text-sub">{pushTag}</span>
                      ) : undefined
                    ) : page.soon ? (
                      <span className="hd-text-sub">即将推出</span>
                    ) : undefined
                  }
                  arrow={!offlineBlocked}
                  href={offlineBlocked ? undefined : page.path}
                  state={offlineBlocked ? undefined : from}
                />
              )
            })
          : null}

        {part === undefined && category === 'appearance' ? (
          <ListRow
            setting
            icon="note"
            title="粘住便利贴的角"
            control={
              <Switch
                aria-label="粘住便利贴的角"
                disabled={!online}
                checked={effects.noteFlat}
                onCheckedChange={(value) =>
                  updateEffects({ noteFlat: value === true })
                }
              />
            }
          />
        ) : null}

        {part === undefined &&
        category === 'appearance' &&
        !standalone ? (
          <ListRow
            setting
            icon="to-desktop"
            title="添加到桌面"
            arrow
            href={PAGES.install.path}
            state={from}
          />
        ) : null}
      </List>

      <BottomSheet
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open) setPreview(null)
        }}
        title={
          preview === 'turn'
            ? '翻页效果'
            : preview === 'list'
              ? '列表样子'
              : '打卡横线'
        }
        footer={
          <Button variant="primary" block onClick={() => setPreview(null)}>
            好了
          </Button>
        }
      >
        <div className="flex min-w-0 flex-col gap-4">
          {preview === 'turn' ? (
            <>
              {turnRadio}
              <p className="hd-text-sub">点箭头，或左右滑</p>
              <MonthSample kind={effects.monthTurn} />
            </>
          ) : null}
          {preview === 'strike' ? (
            <>
              {strikeRadio}
              <List title="点一下试试">
                {SAMPLE_HABITS.map((title, index) => (
                  <HabitSample
                    key={title}
                    title={title}
                    kind={effects.strike}
                    start={index === 0}
                  />
                ))}
              </List>
            </>
          ) : null}
          {preview === 'list' ? (
            <>
              {listStyleRadio}
              <ListSample
                style={effects.listStyle}
                strike={effects.strike}
                holidayPen={effects.holidayPen}
                holidayInk={effects.holidayInk}
              />
            </>
          ) : null}
        </div>
      </BottomSheet>
    </>
  )
}
