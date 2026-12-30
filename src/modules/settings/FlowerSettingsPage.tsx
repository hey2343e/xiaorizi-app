// 「花期」设置页（docs/02 第 10.4 节）：用花期、记哪些、平时、流量把手、日历上。
import { useEffect, useRef, useState } from 'react'
import {
  DEFAULT_PERIOD_ITEMS,
  FLOW_HANDLES,
  USUAL_CYCLE_MAX,
  USUAL_CYCLE_MIN,
  USUAL_PERIOD_MAX,
  USUAL_PERIOD_MIN,
  type FlowHandle,
  type PeriodItems,
} from '../../../shared/schemas/index.ts'
import { BackButton } from '../../app/BackButton'
import { AlertBar } from '../../components/ui/AlertBar'
import { ErrorState } from '../../components/ui/ErrorState'
import { List, ListRow } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { RadioOptions } from '../../components/ui/RadioOptions'
import { Skeleton } from '../../components/ui/Skeleton'
import { Switch } from '../../components/ui/Switch'
import { Stepper } from '../period/Stepper'
import { FlowLever } from '../period/FlowLever'
import {
  LOG_ITEM_KEYS,
  LOG_ITEM_LABELS,
  type FlowValue,
} from '../period/logTypes'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { usePrefs } from '../prefs/prefs-context'

const DEFAULTS = {
  usualCycleDays: 28,
  usualPeriodDays: 5,
} as const

const HANDLE_OPTIONS = [
  { value: 'bud', label: '花苞' },
  { value: 'cloud', label: '小云' },
] as const

export function FlowerSettingsPage() {
  const online = useBrowserOnline()
  const {
    periodItems,
    showPeriodDots,
    loadRemote,
    setLoadedPrefs,
    updatePeriodItems,
    updateShowPeriodDots,
  } = usePrefs()
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  )
  const [reload, setReload] = useState(0)
  const [cycle, setCycle] = useState<number>(DEFAULTS.usualCycleDays)
  const [period, setPeriod] = useState<number>(DEFAULTS.usualPeriodDays)
  const [sample, setSample] = useState<FlowValue>('medium')
  const loadedRef = useRef(false)
  const pendingCycle = useRef<number | null>(null)
  const pendingPeriod = useRef<number | null>(null)
  const cycleTimer = useRef<number | null>(null)
  const periodTimer = useRef<number | null>(null)
  const updateRef = useRef(updatePeriodItems)
  updateRef.current = updatePeriodItems

  useEffect(() => {
    let cancelled = false
    loadedRef.current = false
    setStatus('loading')
    loadRemote()
      .then((response) => {
        if (cancelled) return
        setLoadedPrefs(response)
        const items = response.period_items ?? DEFAULT_PERIOD_ITEMS
        setCycle(items.usualCycleDays ?? DEFAULTS.usualCycleDays)
        setPeriod(items.usualPeriodDays ?? DEFAULTS.usualPeriodDays)
        pendingCycle.current = null
        pendingPeriod.current = null
        loadedRef.current = true
        setStatus('ready')
      })
      .catch(() => {
        if (cancelled) return
        setStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [reload, loadRemote, setLoadedPrefs])

  const clearCycleTimer = (): void => {
    if (cycleTimer.current !== null) {
      window.clearTimeout(cycleTimer.current)
      cycleTimer.current = null
    }
  }
  const clearPeriodTimer = (): void => {
    if (periodTimer.current !== null) {
      window.clearTimeout(periodTimer.current)
      periodTimer.current = null
    }
  }

  const flushCycle = (): void => {
    clearCycleTimer()
    if (pendingCycle.current === null) return
    const value = pendingCycle.current
    pendingCycle.current = null
    updateRef.current({ usualCycleDays: value })
  }
  const flushPeriod = (): void => {
    clearPeriodTimer()
    if (pendingPeriod.current === null) return
    const value = pendingPeriod.current
    pendingPeriod.current = null
    updateRef.current({ usualPeriodDays: value })
  }

  // 离开页面时把还没存的加减数字存掉。
  useEffect(
    () => () => {
      flushCycle()
      flushPeriod()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  // 服务器确认的值变了（例如保存失败弹回来）时跟着改；正在按住等保存的先不动。
  useEffect(() => {
    if (!loadedRef.current) return
    if (pendingCycle.current === null && status === 'ready') {
      setCycle(periodItems.usualCycleDays ?? DEFAULTS.usualCycleDays)
    }
  }, [periodItems.usualCycleDays, status])
  useEffect(() => {
    if (!loadedRef.current) return
    if (pendingPeriod.current === null && status === 'ready') {
      setPeriod(periodItems.usualPeriodDays ?? DEFAULTS.usualPeriodDays)
    }
  }, [periodItems.usualPeriodDays, status])

  // 切到后台也把没存掉的存了。
  useEffect(() => {
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') {
        flushCycle()
        flushPeriod()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const changeCycle = (value: number): void => {
    setCycle(value)
    pendingCycle.current = value
    clearCycleTimer()
    cycleTimer.current = window.setTimeout(flushCycle, 350)
  }
  const changePeriod = (value: number): void => {
    setPeriod(value)
    pendingPeriod.current = value
    clearPeriodTimer()
    periodTimer.current = window.setTimeout(flushPeriod, 350)
  }

  const disabled = !online
  const title = '花期'

  if (status === 'error') {
    return (
      <>
        <PageHeader
          title={title}
          titleTabIndex={-1}
          actions={[<BackButton key="back" parent="me" />]}
        />
        <ErrorState
          message="设置没加载出来"
          onRetry={() => setReload((count) => count + 1)}
        />
      </>
    )
  }

  if (status === 'loading') {
    return (
      <>
        <PageHeader
          title={title}
          titleTabIndex={-1}
          actions={[<BackButton key="back" parent="me" />]}
        />
        <Skeleton rows={4} label="正在加载" />
      </>
    )
  }

  const itemSubtitle: Partial<Record<(typeof LOG_ITEM_KEYS)[number], string>> = {
    intimacy: '打开才会出现',
  }

  return (
    <>
      <PageHeader
        title={title}
        titleTabIndex={-1}
        actions={[<BackButton key="back" parent="me" />]}
      />
      {!online ? (
        <AlertBar tone="warning">网络已断开，暂时不能修改</AlertBar>
      ) : null}
      <List>
        <ListRow
          setting
          title="用花期"
          subtitle={
            periodItems.enabled
              ? '关掉就不显示小花，记过的都还在'
              : '打开后，日历右上角有朵小花，点它来记'
          }
          control={
            <SwitchRow
              label="用花期"
              checked={periodItems.enabled}
              disabled={disabled}
              onChange={(value) => updatePeriodItems({ enabled: value })}
            />
          }
        />
      </List>
      <div className="hd-unfold" data-open={periodItems.enabled || undefined} inert={!periodItems.enabled}>
        <div className="flex flex-col gap-5">
          <List title="记哪些">
            {LOG_ITEM_KEYS.map((key) => (
              <ListRow
                key={key}
                setting
                title={LOG_ITEM_LABELS[key]}
                subtitle={itemSubtitle[key]}
                control={
                  <SwitchRow
                    label={LOG_ITEM_LABELS[key]}
                    checked={periodItems[key]}
                    disabled={disabled}
                    onChange={(value) =>
                      updatePeriodItems({ [key]: value } as Partial<PeriodItems>)
                    }
                  />
                }
              />
            ))}
          </List>
          <List title="平时">
            <div className="hd-row hd-steprow">
              <span className="hd-row__title">多久来一次</span>
              <Stepper
                label="多久来一次"
                value={cycle}
                min={USUAL_CYCLE_MIN}
                max={USUAL_CYCLE_MAX}
                disabled={disabled}
                onChange={changeCycle}
              />
            </div>
            <div className="hd-row hd-steprow">
              <span className="hd-row__title">一次来几天</span>
              <Stepper
                label="一次来几天"
                value={period}
                min={USUAL_PERIOD_MIN}
                max={USUAL_PERIOD_MAX}
                disabled={disabled}
                onChange={changePeriod}
              />
            </div>
          </List>
          <p className="hd-text-sub -mt-2.5">
            刚开始记时按这个估，记满两次就按实际的算。
          </p>
          <List title="流量的把手">
            <div className="hd-row hd-row--pick">
              <RadioOptions
                label="流量的把手"
                value={periodItems.flowHandle}
                options={HANDLE_OPTIONS}
                disabled={disabled}
                onValueChange={(value) => {
                  const next = FLOW_HANDLES.find((handle) => handle === value)
                  if (next) updatePeriodItems({ flowHandle: next as FlowHandle })
                }}
              />
              <FlowLever
                value={sample}
                onChange={setSample}
                handle={periodItems.flowHandle}
                label="流量把手小样"
              />
            </div>
          </List>
          <List title="日历上">
            <ListRow
              setting
              title="经期那几天放小花"
              subtitle="平常的日历上，只有小花，不写字"
              control={
                <SwitchRow
                  label="经期那几天放小花"
                  checked={showPeriodDots}
                  disabled={disabled}
                  onChange={updateShowPeriodDots}
                />
              }
            />
          </List>
        </div>
      </div>
    </>
  )
}

function SwitchRow({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string
  checked: boolean
  disabled: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <Switch
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onCheckedChange={(value) => onChange(value === true)}
    />
  )
}

