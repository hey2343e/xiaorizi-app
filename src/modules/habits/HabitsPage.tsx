// 习惯管理页（docs/02 第 9.10 节）：从学习页进入，没有底部导航。
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { HABIT_MAX_COUNT } from '../../../shared/schemas/habit.ts'
import type { HabitDto } from '../../../shared/schemas/habit.ts'
import { BackButton } from '../../app/BackButton'
import { AlertBar } from '../../components/ui/AlertBar'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { Icon } from '../../components/ui/Icon'
import { IconButton } from '../../components/ui/IconButton'
import { List, ListRow } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { Skeleton } from '../../components/ui/Skeleton'
import { UndoToast } from '../../components/ui/UndoToast'
import { attachRowSort } from '../../design/assets/rowSort'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { HabitSheet } from './HabitSheet'
import { habitStreak } from './habitForm'
import { useHabits } from './useHabits'
import { usePrefs } from '../prefs/prefs-context'

export function HabitsPage() {
  const online = useBrowserOnline()
  const { effects } = usePrefs()
  const { status, habits, cards, toast, today, store } = useHabits()
  const [editing, setEditing] = useState<{ habit: HabitDto | null } | null>(
    null,
  )
  const [said, setSaid] = useState('')
  const cardRef = useRef<HTMLDivElement>(null)
  const activeIdsRef = useRef<string[]>([])
  const namesRef = useRef(new Map<string, string>())
  const storeRef = useRef(store)

  storeRef.current = store
  const active = habits.filter((habit) => habit.status === 'active')
  const paused = habits.filter((habit) => habit.status === 'paused')
  activeIdsRef.current = active.map((habit) => habit.id)
  namesRef.current = new Map(habits.map((habit) => [habit.id, habit.name]))
  const full = habits.length >= HABIT_MAX_COUNT
  const hasActive = status === 'ready' && active.length > 0

  useLayoutEffect(() => {
    const card = cardRef.current
    if (!card) return
    return attachRowSort(card, {
      onSort: (from, to) => {
        const ids = [...activeIdsRef.current]
        const [moved] = ids.splice(from, 1)
        if (!moved) return
        ids.splice(to, 0, moved)
        const name = namesRef.current.get(moved) ?? ''
        flushSync(() => {
          storeRef.current.moveActive(from, to)
          setSaid(`${name}，挪到第 ${to + 1} 个`)
        })
      },
    })
  }, [hasActive])

  // 切回前台、恢复联网时悄悄对一次服务器；排序和拖动中也不会把本地顺序盖掉。
  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void store.refresh()
    }
    const onOnline = (): void => {
      void store.refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [store])

  const sub = (habit: HabitDto): string => {
    const streak = habitStreak(habit, today)
    if (habit.status === 'paused' || streak.current === 0) {
      return streak.longest > 0 ? `最长 ${streak.longest} 天` : '还没开始'
    }
    return `连续 ${streak.current} 天 · 最长 ${streak.longest} 天`
  }

  const makeupText = effects.makeup.on
    ? `${cards?.left ?? 0} 张`
    : '没开'

  const handleDismiss = (key: string | number): void => {
    if (typeof key === 'number') store.dismissToast(key)
  }

  return (
    <>
      <PageHeader
        title="习惯"
        titleTabIndex={-1}
        subtitle={
          status === 'ready' ? (
            <span className="hd-num">
              {full
                ? `${HABIT_MAX_COUNT} 个，满了`
                : `${habits.length} 个，最多 ${HABIT_MAX_COUNT} 个`}
            </span>
          ) : undefined
        }
        actions={[
          <IconButton
            key="add"
            icon="plus"
            variant="ink"
            aria-label="新习惯"
            disabled={!online || status !== 'ready' || full}
            onClick={() => setEditing({ habit: null })}
          />,
          <BackButton key="back" parent="study" />,
        ]}
      />

      {status === 'loading' ? (
        <Skeleton delay={0} rows={4} label="正在加载习惯" />
      ) : status === 'error' ? (
        <AlertBar
          tone="warning"
          dismissLabel="重试"
          onDismiss={() => store.retry()}
        >
          习惯没加载出来
        </AlertBar>
      ) : (
        <>
          {full ? (
            <p className="hd-text-sub" style={{ margin: 0 }}>
              暂停的也算在 {HABIT_MAX_COUNT} 个里，删掉一个才能再加。
            </p>
          ) : null}

          {active.length > 0 ? (
            <div className="flex min-w-0 flex-col gap-2">
              <div className="hd-card hd-card--list" ref={cardRef}>
                {active.map((habit) => (
                  <ListRow
                    key={habit.id}
                    setting
                    title={habit.name}
                    subtitle={sub(habit)}
                    aria-label={`${habit.name}，点开修改`}
                    onClick={
                      online
                        ? () => setEditing({ habit })
                        : undefined
                    }
                    control={
                      active.length > 1 ? (
                        <button
                          type="button"
                          className="hd-handle"
                          disabled={!online}
                          aria-label={`挪动 ${habit.name}，按上下键`}
                        >
                          <Icon name="grip" />
                        </button>
                      ) : undefined
                    }
                  />
                ))}
              </div>
              <p className="hd-text-sub" style={{ margin: 0 }}>
                {active.length > 1
                  ? '点名字能改，按住三条线能挪位置'
                  : '点名字能改'}
              </p>
            </div>
          ) : null}

          {paused.length > 0 ? (
            <List title="暂停的">
              {paused.map((habit) => (
                <ListRow
                  key={habit.id}
                  setting
                  title={habit.name}
                  subtitle={sub(habit)}
                  aria-label={`${habit.name}，点开修改`}
                  onClick={
                    online ? () => setEditing({ habit }) : undefined
                  }
                  control={
                    <Button
                      variant="text"
                      className="-mr-3"
                      disabled={!online}
                      aria-label={`继续 ${habit.name}`}
                      onClick={() => {
                        void store.resumeHabit(habit.id)
                      }}
                    >
                      继续
                    </Button>
                  }
                />
              ))}
            </List>
          ) : null}

          {habits.length > 0 ? (
            <Card list>
              <ListRow
                setting
                icon="ticket"
                title="补打卡"
                end={<span className="hd-text-sub hd-num">{makeupText}</span>}
              />
            </Card>
          ) : null}

          {habits.length === 0 ? (
            <EmptyState
              description="想每天坚持点什么？"
              actionLabel={online ? '添加第一个习惯' : undefined}
              onAction={
                online ? () => setEditing({ habit: null }) : undefined
              }
            />
          ) : null}
        </>
      )}

      <span className="sr-only" aria-live="polite">
        {said}
      </span>

      {editing ? (
        <HabitSheet
          key={editing.habit?.id ?? 'new'}
          habit={editing.habit}
          habits={habits}
          online={online}
          onClose={() => setEditing(null)}
          onDeleted={(habit) => {
            store.deleteHabit(habit)
            setEditing(null)
          }}
        />
      ) : null}

      {toast ? (
        <UndoToast
          className="hd-toast--low"
          open
          toastKey={toast.key}
          message={toast.message}
          actionLabel={toast.actionLabel}
          onUndo={() => store.toastAction()}
          onDismiss={handleDismiss}
          onConfirm={handleDismiss}
        />
      ) : null}
    </>
  )
}
