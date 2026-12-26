import { useRef } from 'react'
import { BackButton } from '../../app/BackButton'
import { Button } from '../../components/ui/Button'
import { List, ListRow } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { Switch } from '../../components/ui/Switch'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { useShanghaiToday } from '../../lib/useShanghaiToday'
import type { FestivalPile } from '../../../shared/schemas/effects'
import { usePrefs } from '../prefs/prefs-context'
import { useFestival } from './FestivalProvider'
import { FESTIVAL_LABELS, festivalDisplayName } from './meta'
import { useFocusRestore } from './useFocusRestore'

const PILE_OPTIONS = [
  { value: 'off', label: '不堆' },
  { value: 'slow', label: '慢' },
  { value: 'normal', label: '正常' },
  { value: 'fast', label: '快' },
] as const

function parsePile(value: string): FestivalPile | null {
  return value === 'off' ||
    value === 'slow' ||
    value === 'normal' ||
    value === 'fast'
    ? value
    : null
}

/** 外观 › 节日装扮（docs/02 第 8.4 节、原型 Deco）。这一页自己也打扮着。 */
export function FestivalSettingsPage() {
  const online = useBrowserOnline()
  const today = useShanghaiToday()
  const { effects, updateEffects } = usePrefs()
  const { displayId } = useFestival()
  const pageRef = useRef<HTMLDivElement>(null)
  const armFocus = useFocusRestore(pageRef, (root) => {
    return (
      root.querySelector<HTMLElement>('[role="switch"]:not([disabled])') ??
      root.querySelector<HTMLElement>('[data-page-title]')
    )
  })

  const todayId =
    effects.festivalForever !== 'none'
      ? effects.festivalForever
      : (displayId ?? 'christmas')
  const subtitle = !effects.festival
    ? '过节也不打扮'
    : `现在看到的是「${
        effects.festivalForever !== 'none'
          ? FESTIVAL_LABELS[effects.festivalForever]
          : festivalDisplayName(todayId, today)
      }」`

  const switchRow = (
    key: 'festival' | 'festivalSway' | 'festivalDrift' | 'festivalFireworks',
    title: string,
    subtitleText: string,
  ) => (
    <ListRow
      setting
      title={title}
      subtitle={subtitleText}
      control={
        <Switch
          aria-label={title}
          disabled={!online}
          checked={effects[key]}
          onCheckedChange={(value) =>
            updateEffects({ [key]: value === true })
          }
        />
      }
    />
  )

  return (
    <div ref={pageRef} className="contents">
      <PageHeader
        title="节日装扮"
        subtitle={subtitle}
        titleTabIndex={-1}
        actions={[<BackButton key="back" parent="appearance" />]}
      />
      <List>
        {switchRow(
          'festival',
          '节日装扮',
          '过节那几天打扮一下，过了自己恢复',
        )}
      </List>

      {effects.festival && effects.festivalForever !== 'none' ? (
        <List>
          <ListRow
            setting
            title={`我要过${FESTIVAL_LABELS[effects.festivalForever]}一辈子！`}
            subtitle="天天都是这个节日"
            control={
              <Button
                variant="text"
                disabled={!online}
                onClick={() => {
                  armFocus('page')
                  updateEffects({ festivalForever: 'none' })
                }}
              >
                恢复正常
              </Button>
            }
          />
        </List>
      ) : null}

      {effects.festival && effects.festivalSolo ? (
        <List>
          <ListRow
            setting
            title="单身狗保护计划"
            subtitle="情人节和七夕都和平常一样"
            control={
              <Button
                variant="text"
                disabled={!online}
                onClick={() => {
                  armFocus('page')
                  updateEffects({ festivalSolo: false })
                }}
              >
                退出
              </Button>
            }
          />
        </List>
      ) : null}

      {effects.festival ? (
        <>
          <List title="会动的效果">
            {switchRow(
              'festivalSway',
              '挂饰晃动',
              '顶上那一串轻轻晃，彩灯一闪一闪',
            )}
            {switchRow('festivalDrift', '飘动', '雪花、彩纸、孔明灯')}
            {switchRow('festivalFireworks', '烟花', '跨年、春节、国庆')}
            <div className="hd-row hd-row--pick">
              <span className="hd-text-strong">堆积</span>
              <RadioOptions
                label="堆积"
                value={effects.festivalPile}
                options={PILE_OPTIONS}
                disabled={!online}
                onValueChange={(value) => {
                  const pile = parsePile(value)
                  if (pile) updateEffects({ festivalPile: pile })
                }}
              />
            </div>
          </List>
          <p className="hd-text-sub">
            手机开了「减少动态效果」时，这些都会停住。
          </p>
        </>
      ) : null}
    </div>
  )
}
