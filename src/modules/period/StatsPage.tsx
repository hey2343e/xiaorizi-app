// 周期统计页（docs/02 第 10.3 节）：两个大数字、每一次、补记、改、删除撤销。
import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { useNavigate } from 'react-router'
import {
  DEFAULT_CYCLE_LENGTH,
  MAX_COUNTED_CYCLE_DAYS,
  MAX_UNENDED_MARK_DAYS,
  periodStats,
} from '../../../shared/logic/period.ts'
import { daysBetween, inclusiveDays, monthDayLabel } from './periodText'
import { highlight } from '../../design/assets/highlighter'
import { Button } from '../../components/ui/Button'
import { ErrorState } from '../../components/ui/ErrorState'
import { Icon } from '../../components/ui/Icon'
import { IconButton } from '../../components/ui/IconButton'
import { PageHeader } from '../../components/ui/PageHeader'
import { Skeleton } from '../../components/ui/Skeleton'
import { UndoToast } from '../../components/ui/UndoToast'
import { usePrefs } from '../prefs/prefs-context'
import { CycleSheet } from './CycleSheet'
import { usePeriod } from './usePeriod'

type SheetState =
  | { kind: 'cycle'; index: number | null }
  | null

export function StatsPage() {
  const navigate = useNavigate()
  const {
    status,
    cycles,
    today,
    online,
    toast,
    store,
  } = usePeriod()
  const { periodItems, loadRemote, setLoadedPrefs } = usePrefs()
  const [prefsReady, setPrefsReady] = useState(false)
  const [sheet, setSheet] = useState<SheetState>(null)

  useEffect(() => {
    let cancelled = false
    loadRemote()
      .then((response) => {
        if (cancelled) return
        setLoadedPrefs(response)
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setPrefsReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [loadRemote, setLoadedPrefs])

  const goBack = (): void => {
    const state = window.history.state as { idx?: number } | null
    if (typeof state?.idx === 'number' && state.idx > 0) {
      navigate(-1)
    } else {
      navigate('/calendar', { replace: true })
    }
  }

  const sorted = [...cycles].sort((left, right) =>
    left.startDate < right.startDate
      ? -1
      : left.startDate > right.startDate
        ? 1
        : left.id.localeCompare(right.id),
  )
  const stats = periodStats(cycles, today)
  const rows = sorted
    .map((cycle, ascIndex) => ({ cycle, ascIndex }))
    .reverse()
  const top = Math.max(
    35,
    ...stats.cycleLengths.filter(
      (length) => length <= MAX_COUNTED_CYCLE_DAYS,
    ),
  )

  const header = (
    <PageHeader
      title="统计"
      subtitle={
        <span className="hd-num">
          {cycles.length ? `记了 ${cycles.length} 次` : '还没有记录'}
        </span>
      }
      titleTabIndex={-1}
      actions={[
        <IconButton
          key="add"
          icon="plus"
          variant="ink"
          aria-label="补记一次"
          disabled={!online}
          onClick={() => {
            if (!online) return
            setSheet({ kind: 'cycle', index: null })
          }}
        />,
        <IconButton
          key="back"
          icon="back"
          variant="sketch"
          aria-label="返回日历"
          onClick={goBack}
        />,
      ]}
    />
  )

  if (status === 'error') {
    return (
      <>
        {header}
        <ErrorState
          message="记录没加载出来"
          onRetry={() => store.retry()}
        />
      </>
    )
  }

  if (status === 'loading' || !prefsReady) {
    return (
      <>
        {header}
        <Skeleton rows={4} label="正在加载" />
      </>
    )
  }

  const editingIndex = sheet?.kind === 'cycle' ? sheet.index : null
  const editingCycle =
    editingIndex !== null ? (cycles[editingIndex] ?? null) : null

  return (
    <>
      {header}
      {cycles.length > 0 ? (
        <>
          <section className="hd-card hd-nums" aria-label="平均">
            <p>
              <b className="hd-num">
                {stats.averageCycle ??
                  periodItems.usualCycleDays ??
                  '—'}
                <small>天</small>
              </b>
              <span className="hd-text-sub">
                {stats.averageCycle !== null ||
                !periodItems.usualCycleDays
                  ? '平均隔多久来一次'
                  : '多久来一次（你填的）'}
              </span>
            </p>
            <p>
              <b className="hd-num">
                {stats.averagePeriod ?? '—'}
                <small>天</small>
              </b>
              <span className="hd-text-sub">平均每次多久</span>
            </p>
            <p className="hd-text-sub hd-num hd-nums__say">
              {stats.recentCycleCount
                ? `按最近 ${stats.recentCycleCount} 段算${
                    stats.recentCycleCount > 1
                      ? `，最短 ${stats.shortest} 天，最长 ${stats.longest} 天`
                      : ''
                  }`
                : '下次来了记一下，就按实际的算'}
            </p>
          </section>
          {stats.irregular ? (
            <p className="hd-text-sub hd-warnline">
              <Icon name="alert" />
              周期不规律，预测可能不准确
            </p>
          ) : null}
          <section className="flex min-w-0 flex-col gap-2">
            <h3 className="hd-text-headline">每一次</h3>
            <div className="hd-card hd-card--list">
              {rows.map(({ cycle, ascIndex }) => {
                const gap = stats.cycleLengths[ascIndex]
                const far =
                  gap !== undefined && gap > MAX_COUNTED_CYCLE_DAYS
                const days = cycle.endDate
                  ? inclusiveDays(cycle.startDate, cycle.endDate)
                  : null
                const now = gap === undefined
                const len = Math.max(
                  1,
                  Math.min(
                    top,
                    gap ?? Math.max(1, daysBetween(today, cycle.startDate) + 1),
                  ),
                )
                const barDays = Math.max(
                  1,
                  days ??
                    (now
                      ? Math.min(MAX_UNENDED_MARK_DAYS, len)
                      : 1),
                )
                const path = highlight(
                  {
                    days: 1,
                    seed: Number(cycle.startDate.replaceAll('-', '')),
                  },
                  'thin',
                )
                const endText = cycle.endDate
                  ? monthDayLabel(cycle.endDate, today).replace(/^\d+年/, '')
                  : null
                const sub = now
                  ? `到今天第 ${daysBetween(today, cycle.startDate) + 1} 天`
                  : `过了 ${gap} 天来下一次${
                      far ? '，隔得太久，不算进平均' : ''
                    }`
                return (
                  <button
                    key={cycle.id}
                    type="button"
                    className="hd-row hd-cycle"
                    disabled={!online}
                    onClick={() => {
                      if (!online) return
                      const index = cycles.findIndex(
                        (item) => item.id === cycle.id,
                      )
                      if (index >= 0) {
                        setSheet({ kind: 'cycle', index })
                      }
                    }}
                    aria-label={`${monthDayLabel(cycle.startDate, today)}，${
                      days ? `${days} 天` : '没记哪天走的'
                    }，点开修改`}
                    data-cycle-id={cycle.id}
                  >
                    <span className="hd-row__main">
                      <span className="hd-cycle__top">
                        <span className="hd-row__title hd-num">
                          {monthDayLabel(cycle.startDate, today)}
                          {endText ? ` – ${endText}` : ''}
                        </span>
                        <span className="hd-text-sub hd-num">
                          {days
                            ? `${days} 天`
                            : ascIndex === sorted.length - 1 &&
                                daysBetween(today, cycle.startDate) <
                                  DEFAULT_CYCLE_LENGTH
                              ? '还没走'
                              : '没记哪天走的'}
                        </span>
                      </span>
                      <span
                        className="hd-cycle__bar"
                        data-far={far || undefined}
                        data-now={now || undefined}
                        style={
                          {
                            '--l': len / top,
                            '--d': barDays / len,
                          } as CSSProperties
                        }
                        aria-hidden="true"
                      >
                        <i />
                        <svg
                          viewBox={path.viewBox}
                          preserveAspectRatio="none"
                        >
                          <path className="hd-hl__ink" d={path.ink} />
                        </svg>
                      </span>
                      <span className="hd-row__sub hd-num">{sub}</span>
                    </span>
                    <span className="hd-row__end">
                      <Icon name="chevron-right" />
                    </span>
                  </button>
                )
              })}
            </div>
          </section>
        </>
      ) : (
        <div className="hd-empty flex-1 justify-center">
          <span className="hd-flower hd-empty__art" aria-hidden="true" />
          <p className="hd-text-body">记下来的每一次都会列在这里</p>
          <Button
            variant="secondary"
            disabled={!online}
            onClick={() => {
              if (!online) return
              setSheet({ kind: 'cycle', index: null })
            }}
          >
            补记以前的
          </Button>
        </div>
      )}

      {sheet !== null ? (
        <CycleSheet
          open
          onOpenChange={(open) => {
            if (!open) setSheet(null)
          }}
          today={today}
          cycles={cycles}
          editingIndex={sheet.index}
          preferences={{
            cycleDays: periodItems.usualCycleDays,
            periodDays: periodItems.usualPeriodDays,
          }}
          disabled={!online}
          onSave={(input) => {
            if (sheet.index !== null) {
              const target = editingCycle
              if (target) {
                void store.updateCycle(target.id, {
                  startDate: input.startDate,
                  endDate: input.endDate,
                })
              }
            } else {
              void store.createCycle(input)
            }
            setSheet(null)
          }}
          onDelete={() => {
            if (editingCycle) void store.deleteCycle(editingCycle.id)
            setSheet(null)
          }}
        />
      ) : null}

      <UndoToast
        open={toast !== null}
        toastKey={toast?.key ?? 'period'}
        message={toast?.message ?? ''}
        actionLabel={toast?.actionLabel ?? '知道了'}
        duration={5000}
        onUndo={() => store.toastAction()}
        onConfirm={(key) =>
          store.dismissToast(typeof key === 'number' ? key : undefined)
        }
        onDismiss={(key) =>
          store.dismissToast(typeof key === 'number' ? key : undefined)
        }
        className="hd-toast--low"
      />
    </>
  )
}
