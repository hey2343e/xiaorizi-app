import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Notify } from '../../../shared/schemas/index.ts'
import { BackButton } from '../../app/BackButton'
import { ErrorState } from '../../components/ui/ErrorState'
import { List, ListRow } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { Skeleton } from '../../components/ui/Skeleton'
import { Switch } from '../../components/ui/Switch'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { usePrefs } from '../prefs/prefs-context'
import { prefsStore } from '../prefs/prefsStore'
import { NotifyConfirmSheet } from './NotifyConfirmSheet'
import { NotifyEditSheet } from './NotifyEditSheet'
import type { EditableValue } from './NotifyEditSheet'
import { EDIT_DEFS } from './notifyConfig'
import type { EditableKey } from './notifyConfig'

type SwitchKey = 'backup' | 'holiday' | 'system'
type RowKey = EditableKey | SwitchKey

const GROUPS: readonly { title: string; rows: readonly RowKey[] }[] = [
  { title: '每天', rows: ['summary', 'habit'] },
  { title: '日程', rows: ['deadline', 'itemReminder', 'course'] },
  { title: '其他', rows: ['period', 'wish', 'backup', 'holiday', 'system'] },
]

const SWITCH_ROWS: Record<
  SwitchKey,
  { title: string; subtitle: string; icon: 'export' | 'refresh' | 'alert' }
> = {
  backup: { title: '备份数据', subtitle: '每月 1 日', icon: 'export' },
  holiday: {
    title: '更新放假安排',
    subtitle: '提醒你把明年的放假加进日历',
    icon: 'refresh',
  },
  system: {
    title: '系统警告',
    subtitle: '备份失败、推送失败、密码被重置',
    icon: 'alert',
  },
}

function rowEndText(key: EditableKey, notify: Notify): string {
  switch (key) {
    case 'summary':
      return notify.summary.enabled ? notify.summary.time : '关'
    case 'habit':
      return notify.habit.enabled ? notify.habit.time : '关'
    case 'deadline':
      return notify.deadline.enabled
        ? `提前 ${notify.deadline.daysBefore} 天 ${notify.deadline.time}`
        : '关'
    case 'itemReminder':
      return notify.itemReminder.enabled ? '开' : '关'
    case 'course':
      return notify.course.enabled ? '开' : '关'
    case 'period':
      return notify.period.enabled
        ? `提前 ${notify.period.daysBefore} 天`
        : '关'
    case 'wish':
      return notify.wish.enabled ? '开' : '关'
  }
}

function rowIcon(key: EditableKey): ReactNode {
  switch (key) {
    case 'summary':
      return 'sun'
    case 'habit':
      return 'checkbox-on'
    case 'deadline':
      return 'clock'
    case 'itemReminder':
      return 'calendar'
    case 'course':
      return 'study'
    case 'period':
      return (
        <span
          className="hd-flower hd-flower--pink hd-flower--row"
          aria-hidden="true"
        />
      )
    case 'wish':
      return 'star'
  }
}

function rowSubtitle(key: EditableKey): string | undefined {
  if (key === 'itemReminder') return '提前多久，添加时再选'
  // 1e-04 真的发课前提醒后，这里改成「提前多久，加课时再选」。
  if (key === 'course') return '课表做好以后才会发'
  return undefined
}

/** 消息提醒设置页（docs/02 第 8.3 节）。每个人看到的都一样，不分管理员。 */
export function NotifySettingsPage() {
  const online = useBrowserOnline()
  const {
    notify,
    customTimes,
    loadRemote,
    setLoadedPrefs,
    updateNotify,
    updateCustomTimes,
  } = usePrefs()
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [reload, setReload] = useState(0)
  const [editing, setEditing] = useState<EditableKey | null>(null)
  const [ask, setAsk] = useState<'all' | 'alert' | null>(null)
  const [customTimesError, setCustomTimesError] = useState(false)
  const editingRef = useRef<EditableKey | null>(null)
  const sheetSeqRef = useRef(0)
  const sheetTokenRef = useRef<number | null>(null)

  const dialogOpen = editing !== null || ask !== null

  useEffect(() => {
    prefsStore.setToastBlocked(dialogOpen)
  }, [dialogOpen])

  useEffect(
    () => () => {
      prefsStore.setToastBlocked(false)
    },
    [],
  )

  useEffect(
    () => () => {
      editingRef.current = null
      sheetTokenRef.current = null
    },
    [],
  )

  useEffect(() => {
    let cancelled = false
    setStatus('loading')
    loadRemote()
      .then((response) => {
        if (cancelled) return
        setLoadedPrefs(response)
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

  const saveEdit = (kind: EditableKey, value: EditableValue): void => {
    switch (kind) {
      case 'summary':
        updateNotify('summary', value as Notify['summary'])
        break
      case 'habit':
        updateNotify('habit', value as Notify['habit'])
        break
      case 'deadline':
        updateNotify('deadline', value as Notify['deadline'])
        break
      case 'itemReminder':
        updateNotify('itemReminder', value as Notify['itemReminder'])
        break
      case 'course':
        updateNotify('course', value as Notify['course'])
        break
      case 'period':
        updateNotify('period', value as Notify['period'])
        break
      case 'wish':
        updateNotify('wish', value as Notify['wish'])
        break
    }
    editingRef.current = null
    sheetTokenRef.current = null
    setCustomTimesError(false)
    setEditing(null)
  }

  const openEdit = (key: EditableKey): void => {
    sheetSeqRef.current += 1
    sheetTokenRef.current = sheetSeqRef.current
    editingRef.current = key
    setCustomTimesError(false)
    setEditing(key)
  }

  const closeEdit = (): void => {
    editingRef.current = null
    sheetTokenRef.current = null
    setCustomTimesError(false)
    setEditing(null)
  }

  const changeCustomTimes = (times: string[]): void => {
    setCustomTimesError(false)
    const token = sheetTokenRef.current
    updateCustomTimes(times, {
      inlineFailure: () => token !== null && sheetTokenRef.current === token,
      onInlineFailure: () => {
        if (token !== null && sheetTokenRef.current === token) {
          setCustomTimesError(true)
        }
      },
    })
  }

  const renderRow = (key: RowKey, data: Notify) => {
    if (key === 'backup' || key === 'holiday' || key === 'system') {
      const def = SWITCH_ROWS[key]
      return (
        <ListRow
          key={key}
          setting
          icon={def.icon}
          title={def.title}
          subtitle={def.subtitle}
          control={
            <Switch
              aria-label={def.title}
              disabled={!online}
              checked={data[key].enabled}
              onCheckedChange={(checked) => {
                if (key === 'system' && !checked) {
                  setAsk('alert')
                  return
                }
                updateNotify(key, { enabled: checked === true })
              }}
            />
          }
        />
      )
    }
    const def = EDIT_DEFS[key]
    return (
      <ListRow
        key={key}
        setting
        icon={rowIcon(key)}
        title={def.title}
        subtitle={rowSubtitle(key)}
        end={
          <span className="hd-text-sub hd-num">{rowEndText(key, data)}</span>
        }
        arrow={online}
        onClick={online ? () => openEdit(key) : undefined}
      />
    )
  }

  return (
    <>
      <PageHeader
        title="消息提醒"
        titleTabIndex={-1}
        actions={[<BackButton key="back" parent="reminders" />]}
      />
      {status === 'loading' ? (
        <Skeleton rows={5} />
      ) : status === 'error' ? (
        <ErrorState
          message="加载失败，请稍后重试"
          onRetry={() => setReload((value) => value + 1)}
        />
      ) : notify ? (
        <>
          <List>
            <ListRow
              setting
              icon="bell"
              title="全部提醒"
              subtitle={notify.master ? undefined : '关着，一条都不会发'}
              control={
                <Switch
                  aria-label="全部提醒"
                  disabled={!online}
                  checked={notify.master}
                  onCheckedChange={(checked) => {
                    if (!checked) {
                      setAsk('all')
                      return
                    }
                    updateNotify('master', true)
                  }}
                />
              }
            />
          </List>
          {notify.master
            ? GROUPS.map((group) => (
                <List key={group.title} title={group.title}>
                  {group.rows.map((rowKey) => renderRow(rowKey, notify))}
                </List>
              ))
            : null}
        </>
      ) : null}

      {editing && notify ? (
        <NotifyEditSheet
          kind={editing}
          notify={notify}
          online={online}
          customTimes={customTimes ?? []}
          customTimesError={customTimesError}
          onCustomTimesChange={changeCustomTimes}
          onClose={closeEdit}
          onSave={saveEdit}
        />
      ) : null}

      {ask ? (
        <NotifyConfirmSheet
          all={ask === 'all'}
          onClose={() => setAsk(null)}
          onConfirm={() => {
            if (ask === 'all') {
              updateNotify('master', false)
            } else {
              updateNotify('system', { enabled: false })
            }
            setAsk(null)
          }}
        />
      ) : null}
    </>
  )
}
