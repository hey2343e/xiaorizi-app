import { Fragment } from 'react'
import { Link, useLocation } from 'react-router'
import { DEFAULT_NAV } from '../../../shared/schemas/nav'
import { computeNavigation, PAGES, SETTINGS_CATEGORIES } from '../../app/nav'
import { Icon } from '../../components/ui/Icon'
import { ListRow } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { useAuth } from '../account/auth-context'
import { usePrefs } from '../prefs/prefs-context'
import { Egg } from '../festival/Egg'
import { StickyNote } from './StickyNote'

/** 我的页（docs/02 第 8.2 节、docs/03 第 3.9 节）。 */
export function MePage() {
  const { state } = useAuth()
  const location = useLocation()
  const { effects } = usePrefs()
  const flat = effects.noteFlat

  if (state.status !== 'authenticated') return null
  const user = state.user
  const displayName = user.nickname || user.username
  const features = computeNavigation(DEFAULT_NAV).features
  const categories = SETTINGS_CATEGORIES.filter(
    (category) => !category.adminOnly || user.role === 'admin',
  )
  const from = { from: location.pathname }

  return (
    <>
      <PageHeader title="我的" titleTabIndex={-1} />
      <div className="flex min-w-0 items-center gap-4">
        <Icon name="avatar-default" className="size-15 flex-none" />
        <div className="min-w-0">
          <p className="hd-text-title wrap-anywhere">{displayName}</p>
          {user.role === 'admin' ? (
            <p className="hd-text-sub">管理员</p>
          ) : null}
        </div>
      </div>

      <section className="flex flex-col gap-2">
        <h3 className="hd-text-headline">功能</h3>
        <div className="hd-tiles">
          {features.map((item) => (
            <Link
              key={item.id}
              to={item.path}
              state={from}
              className="hd-card hd-tile hd-press"
            >
              <Icon name={item.icon} />
              <span>
                <span className="hd-text-strong block">{item.label}</span>
                {item.soon ? (
                  <span className="hd-text-sub block">即将推出</span>
                ) : null}
              </span>
            </Link>
          ))}
        </div>
      </section>

      <StickyNote flat={flat} behind={<Egg />}>
        {categories.map((category) => (
          <Fragment key={category.id}>
            <ListRow
              setting
              icon={category.icon}
              title={category.title}
              arrow
              href={PAGES[category.id].path}
              state={from}
            />
            {category.id === 'schedule' ? (
              <ListRow
                setting
                icon={PAGES.flower.icon}
                title={PAGES.flower.title}
                arrow
                href={PAGES.flower.path}
                state={from}
              />
            ) : null}
          </Fragment>
        ))}
      </StickyNote>
    </>
  )
}
