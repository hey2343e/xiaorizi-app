import { useEffect, useRef, useState } from 'react'
import { api, ApiError, NetworkError } from '../../lib/api'
import type {
  AdminInvite,
  AdminPeopleResult,
  AdminPeopleUser,
  CreatedInvite,
} from '../../lib/api'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { BackButton } from '../../app/BackButton'
import { AlertBar } from '../../components/ui/AlertBar'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/Button'
import { ErrorState } from '../../components/ui/ErrorState'
import { Icon } from '../../components/ui/Icon'
import { List, ListRow } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { Skeleton } from '../../components/ui/Skeleton'
import { useAuth } from '../account/auth-context'
import {
  formatLocalDateTime,
  inviteCreatedText,
  inviteExpiryText,
  inviteListSubtitle,
  inviteShareText,
  userRegisteredText,
} from './adminFormat'
import { CopyMessage } from './CopyMessage'
import { ResetPasswordSheet } from './ResetPasswordSheet'

type LoadStatus = 'loading' | 'ready' | 'error'

function InviteAction({
  label,
  ariaLabel,
  onClick,
}: {
  label: string
  ariaLabel: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="hd-row__more"
      aria-label={ariaLabel}
      onClick={onClick}
    >
      <span className="hd-text-sub">{label}</span>
      <Icon name="chevron-right" />
    </button>
  )
}

/** 管理 › 邀请码和用户（docs/02 第 8.7 节，仅管理员，按需下载）。 */
export function AdminUsersPage() {
  const online = useBrowserOnline()
  const { state: authState } = useAuth()
  const selfName =
    authState.status === 'authenticated' ? authState.user.username : ''
  const origin = typeof window === 'undefined' ? '' : window.location.origin

  const [status, setStatus] = useState<LoadStatus>('loading')
  const [data, setData] = useState<AdminPeopleResult | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [pageAlert, setPageAlert] = useState<string | null>(null)

  const [created, setCreated] = useState<CreatedInvite | null>(null)
  const [generating, setGenerating] = useState(false)
  const generatingRef = useRef(false)
  const [copiedOnce, setCopiedOnce] = useState(false)

  const [showPast, setShowPast] = useState(false)
  const [killId, setKillId] = useState<string | null>(null)
  const [killBusy, setKillBusy] = useState(false)
  const killBusyRef = useRef(false)
  const [killError, setKillError] = useState<string | null>(null)

  const [resetUser, setResetUser] = useState<AdminPeopleUser | null>(null)

  useEffect(() => {
    let cancelled = false
    setStatus('loading')
    api
      .adminPeople()
      .then((result) => {
        if (cancelled) return
        setData(result)
        setStatus('ready')
      })
      .catch(() => {
        if (cancelled) return
        setStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [reloadNonce])

  const generate = async (): Promise<void> => {
    if (generatingRef.current || !online) return
    generatingRef.current = true
    setGenerating(true)
    setPageAlert(null)
    try {
      const invite = await api.adminCreateInvite()
      setCreated(invite)
      setCopiedOnce(false)
      setData((previous) =>
        previous
          ? {
              ...previous,
              invites: [
                {
                  id: invite.id,
                  createdAt: invite.createdAt,
                  expiresAt: invite.expiresAt,
                  status: 'open',
                  usedByUsername: null,
                },
                ...previous.invites,
              ],
            }
          : previous,
      )
    } catch (caught) {
      if (caught instanceof ApiError) {
        setPageAlert(caught.message)
      } else if (caught instanceof NetworkError) {
        setPageAlert('连不上服务器，请稍后再试')
      } else {
        setPageAlert('生成失败，请稍后再试')
      }
    } finally {
      generatingRef.current = false
      setGenerating(false)
    }
  }

  const openRevoke = (inviteId: string): void => {
    if (!online) return
    setKillError(null)
    setPageAlert(null)
    setKillId(inviteId)
  }

  const closeRevoke = (): void => {
    if (killBusyRef.current) return
    setKillId(null)
    setKillError(null)
  }

  const revoke = async (): Promise<void> => {
    if (!killId || killBusyRef.current || !online) return
    const targetId = killId
    killBusyRef.current = true
    setKillBusy(true)
    setKillError(null)
    try {
      await api.adminRevokeInvite(targetId)
      setKillId(null)
      setData((previous) =>
        previous
          ? {
              ...previous,
              invites: previous.invites.filter(
                (invite) => invite.id !== targetId,
              ),
            }
          : previous,
      )
      if (created?.id === targetId) {
        setCreated(null)
        setCopiedOnce(false)
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'INVITE_USED') {
        setKillId(null)
        setPageAlert('这个码刚被用掉了')
        if (created?.id === targetId) {
          setCreated(null)
          setCopiedOnce(false)
        }
        setReloadNonce((value) => value + 1)
      } else if (caught instanceof ApiError && caught.code === 'NOT_FOUND') {
        setKillId(null)
        setPageAlert(caught.message)
        setReloadNonce((value) => value + 1)
      } else if (caught instanceof NetworkError) {
        setKillError('连不上服务器，请稍后再试')
      } else if (caught instanceof ApiError) {
        setKillError(caught.message)
      } else {
        setKillError('作废失败，请稍后再试')
      }
    } finally {
      killBusyRef.current = false
      setKillBusy(false)
    }
  }

  const now = new Date()
  const invites = data?.invites ?? []
  const liveInvites = invites.filter((invite) => invite.status === 'open')
  const pastInvites = invites.filter((invite) => invite.status !== 'open')
  const users = data?.users ?? []
  const normalizedSelf = selfName.toLowerCase()
  const selfUser = users.find(
    (user) => user.username.toLowerCase() === normalizedSelf,
  )
  const friends = users.filter(
    (user) => user.username.toLowerCase() !== normalizedSelf,
  )
  const killInvite: AdminInvite | undefined = killId
    ? invites.find((invite) => invite.id === killId)
    : undefined

  return (
    <>
      <PageHeader
        title="邀请码和用户"
        titleTabIndex={-1}
        actions={[<BackButton key="back" parent="admin" />]}
      />

      {pageAlert ? <AlertBar tone="warning">{pageAlert}</AlertBar> : null}

      {status === 'loading' ? (
        <Skeleton rows={3} label="正在加载" />
      ) : status === 'error' ? (
        <ErrorState
          message="没加载出来"
          onRetry={() => setReloadNonce((value) => value + 1)}
        />
      ) : (
        <>
          <section className="flex min-w-0 flex-col gap-3">
            <h2 className="hd-text-headline">邀请码</h2>
            {created ? (
              <div className="hd-card flex min-w-0 flex-col gap-4">
                <p className="hd-onecode">{created.code}</p>
                <p className="hd-text-sub m-0 text-center text-balance">
                  {inviteExpiryText(created.expiresAt, now)}
                </p>
                <CopyMessage
                  key={created.id}
                  text={inviteShareText(
                    created.code,
                    created.expiresAt,
                    origin,
                    now,
                  )}
                  label="复制给朋友"
                  onCopied={() => setCopiedOnce(true)}
                />
                <AlertBar tone="warning">
                  离开这一页就看不到这个码了
                </AlertBar>
                {copiedOnce ? (
                  <Button
                    variant="text"
                    disabled={!online}
                    loading={generating}
                    loadingLabel="正在生成"
                    onClick={() => {
                      void generate()
                    }}
                  >
                    再生成一个
                  </Button>
                ) : null}
              </div>
            ) : (
              <>
                <Button
                  block
                  disabled={!online}
                  loading={generating}
                  loadingLabel="正在生成"
                  onClick={() => {
                    void generate()
                  }}
                >
                  生成邀请码
                </Button>
                {liveInvites.length === 0 ? (
                  <p className="hd-text-sub m-0">
                    发给朋友就能注册，用一次，7 天内有效
                  </p>
                ) : null}
              </>
            )}

            {invites.length > 0 ? (
              <div className="hd-card hd-card--list">
                {liveInvites.map((invite) => (
                  <ListRow
                    key={invite.id}
                    title="还没人用"
                    subtitle={inviteListSubtitle(
                      invite.createdAt,
                      invite.expiresAt,
                      now,
                    )}
                    control={
                      online ? (
                        <InviteAction
                          label="作废"
                          ariaLabel={`作废 ${formatLocalDateTime(
                            invite.createdAt,
                            now,
                          )} 生成的邀请码`}
                          onClick={() => openRevoke(invite.id)}
                        />
                      ) : undefined
                    }
                  />
                ))}
                {pastInvites.length > 0 ? (
                  <button
                    type="button"
                    className="hd-row"
                    aria-expanded={showPast}
                    onClick={() => setShowPast((value) => !value)}
                  >
                    <span className="hd-row__main">
                      <span className="hd-row__title">用过和过期的</span>
                    </span>
                    <span className="hd-row__end">
                      <span className="hd-text-sub hd-num">
                        {pastInvites.length} 个
                      </span>
                      <Icon name={showPast ? 'chevron-up' : 'chevron-down'} />
                    </span>
                  </button>
                ) : null}
                {showPast
                  ? pastInvites.map((invite) => (
                      <ListRow
                        key={invite.id}
                        title={
                          invite.usedByUsername
                            ? `${invite.usedByUsername} 用了`
                            : '过期了，没人用'
                        }
                        subtitle={inviteCreatedText(invite.createdAt, now)}
                      />
                    ))
                  : null}
              </div>
            ) : null}
          </section>

          <List title="用户">
            <ListRow
              icon="avatar-default"
              title={selfUser?.username ?? selfName}
              subtitle="你自己"
              tag="管理员"
            />
            {friends.map((friend) => (
              <ListRow
                key={friend.id}
                icon="avatar-default"
                title={friend.username}
                subtitle={userRegisteredText(friend.createdAt, now)}
                control={
                  online ? (
                    <InviteAction
                      label="重置密码"
                      ariaLabel={`给 ${friend.username} 重置密码`}
                      onClick={() => {
                        setPageAlert(null)
                        setResetUser(friend)
                      }}
                    />
                  ) : undefined
                }
              />
            ))}
          </List>
          {friends.length === 0 ? (
            <p className="hd-text-sub m-0 -mt-2">还没有朋友注册</p>
          ) : null}
        </>
      )}

      {killId ? (
        <BottomSheet
          open
          onOpenChange={(open) => {
            if (!open) closeRevoke()
          }}
          title="作废这个邀请码？"
          footer={
            <>
              <Button
                variant="secondary"
                block
                disabled={killBusy}
                onClick={closeRevoke}
              >
                取消
              </Button>
              <Button
                variant="danger"
                block
                loading={killBusy}
                loadingLabel="正在作废"
                disabled={!online}
                onClick={() => {
                  void revoke()
                }}
              >
                作废
              </Button>
            </>
          }
        >
          <div className="grid gap-3">
            <p className="hd-text-body m-0">
              {killInvite
                ? `${formatLocalDateTime(killInvite.createdAt, now)} 生成的`
                : '这个邀请码'}
              。作废以后，拿着它的人就不能注册了。
            </p>
            {killError ? (
              <AlertBar tone="warning">{killError}</AlertBar>
            ) : null}
          </div>
        </BottomSheet>
      ) : null}

      {resetUser ? (
        <ResetPasswordSheet
          key={resetUser.id}
          user={resetUser}
          online={online}
          onClose={() => setResetUser(null)}
        />
      ) : null}
    </>
  )
}
