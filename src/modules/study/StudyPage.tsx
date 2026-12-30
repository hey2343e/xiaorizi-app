// 学习页（docs/02 第 9.10 节）：打卡列表、补打昨天/补打以前的、四个「即将推出」小格子。
import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { formatDateLabel } from '../../../shared/logic/dateTime.ts'
import { PAGES } from '../../app/nav'
import { AlertBar } from '../../components/ui/AlertBar'
import { EmptyState } from '../../components/ui/EmptyState'
import { Icon } from '../../components/ui/Icon'
import type { IconName } from '../../components/ui/Icon'
import { PageHeader } from '../../components/ui/PageHeader'
import { Skeleton } from '../../components/ui/Skeleton'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { useHabits } from '../habits/useHabits'
import { DayHabits } from '../habits/DayHabits'
import { HabitSheet } from '../habits/HabitSheet'
import { HabitsToast } from '../habits/HabitsToast'
import { Makeup } from '../habits/Makeup'
import { Yesterday } from '../habits/Yesterday'
import { useHabitToggle } from '../habits/useHabitToggle'
import { usePrefs } from '../prefs/prefs-context'
import type { PageId } from '../../app/nav'

const SOON: readonly [string, IconName, PageId][] = [
  ['生活记录', 'pencil', 'studyLife'],
  ['番茄钟', 'tomato', 'studyPomodoro'],
  ['复习', 'refresh', 'studyReview'],
  ['备忘', 'note', 'studyMemo'],
]

export function StudyPage() {
  const online = useBrowserOnline()
  const navigate = useNavigate()
  const location = useLocation()
  const { effects } = usePrefs()
  const { status, habits, cards, toast, today, timeZone, store } = useHabits()
  const [newHabitOpen, setNewHabitOpen] = useState(false)
  const toggle = useHabitToggle(store)
  const active = habits.filter((habit) => habit.status === 'active')
  const doneToday = active.filter((habit) => habit.dates.includes(today)).length
  const openHabits = (): void => {
    navigate(PAGES.habits.path, { state: { from: location.pathname } })
  }

  return (
    <>
      <PageHeader
        title="学习"
        titleTabIndex={-1}
        subtitle={<span className="hd-num">{formatDateLabel(today, today)}</span>}
      />

      {status === 'error' ? (
        <AlertBar
          tone="warning"
          dismissLabel="重试"
          onDismiss={() => store.retry()}
        >
          习惯没加载出来
        </AlertBar>
      ) : status === 'loading' ? (
        <Skeleton delay={0} rows={4} label="正在加载习惯" />
      ) : active.length > 0 ? (
        <>
          <section
            className="flex min-w-0 flex-col gap-2"
            aria-label="打卡"
          >
            <div className="hd-listhead">
              <h2 className="hd-text-headline">
                打卡{' '}
                <span className="hd-text-sub hd-num">
                  {doneToday === active.length
                    ? '今天的都打完了'
                    : `${doneToday}/${active.length}`}
                </span>
              </h2>
              <button
                type="button"
                className="hd-row__more"
                aria-label="管理习惯"
                onClick={openHabits}
              >
                <span className="hd-text-sub">管理</span>
                <Icon name="chevron-right" />
              </button>
            </div>
            <DayHabits
              habits={active}
              today={today}
              mode={effects.doneHabits}
              strike={effects.strike}
              online={online}
              longest
              onToggle={toggle}
            />
          </section>
          {effects.makeup.on ? (
            <Makeup
              habits={active}
              cards={cards}
              makeup={effects.makeup}
              today={today}
              timeZone={timeZone}
              strike={effects.strike}
              online={online}
              onToggle={toggle}
              onClaim={() => store.claimCard()}
            />
          ) : (
            <Yesterday
              habits={active}
              today={today}
              timeZone={timeZone}
              strike={effects.strike}
              online={online}
              onToggle={toggle}
            />
          )}
        </>
      ) : habits.length > 0 ? (
        <EmptyState
          description="习惯都暂停了"
          actionLabel="去看看"
          onAction={openHabits}
        />
      ) : (
        <EmptyState
          description="想每天坚持点什么？"
          actionLabel={online ? '添加第一个习惯' : undefined}
          onAction={online ? () => setNewHabitOpen(true) : undefined}
        />
      )}

      <section
        className="flex min-w-0 flex-col gap-2"
        aria-label="即将推出"
      >
        <h2 className="hd-text-headline">即将推出</h2>
        <div className="hd-tiles">
          {SOON.map(([title, icon, pageId]) => (
            <Link
              key={pageId}
              to={PAGES[pageId].path}
              state={{ from: location.pathname }}
              className="hd-card hd-tile hd-press"
            >
              <Icon name={icon} />
              <span className="hd-text-strong">{title}</span>
            </Link>
          ))}
        </div>
      </section>

      <HabitsToast
        toast={toast}
        onAction={() => store.toastAction()}
        onDismiss={(key) => store.dismissToast(key)}
      />

      {newHabitOpen ? (
        <HabitSheet
          key="new-habit"
          habit={null}
          habits={habits}
          online={online}
          onClose={() => setNewHabitOpen(false)}
          onDeleted={() => undefined}
        />
      ) : null}
    </>
  )
}
