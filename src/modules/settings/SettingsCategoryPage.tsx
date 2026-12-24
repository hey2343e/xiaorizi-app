import { useState } from 'react'
import { useLocation } from 'react-router'
import type { Base, StoredTheme } from '../../../shared/logic/theme'
import { isMarker } from '../../../shared/logic/theme'
import { getSettingsCategory, PAGES } from '../../app/nav'
import type { CategoryId } from '../../app/nav'
import { BackButton } from '../../app/BackButton'
import { List, ListRow } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { RadioOptions } from '../../components/ui/RadioOptions'
import type { RadioOption } from '../../components/ui/RadioOptions'
import { Switch } from '../../components/ui/Switch'
import { loadTheme, saveAndApplyTheme } from '../../design/themes'
import { loadNoteFlat, saveNoteFlat } from './stickyNotePref'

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

function parseBase(value: string): Base | null {
  return value === 'light' || value === 'dark' || value === 'system'
    ? value
    : null
}

/** 设置大类页（外观、提醒、日历和课表、账号和数据、管理）。 */
export function SettingsCategoryPage({ category }: { category: CategoryId }) {
  const location = useLocation()
  const def = getSettingsCategory(category)
  const [theme, setTheme] = useState<StoredTheme>(() => loadTheme())
  const [flat, setFlat] = useState(() => loadNoteFlat())
  const from = { from: location.pathname }

  const updateTheme = (patch: Partial<Pick<StoredTheme, 'base' | 'marker'>>): void => {
    const next: StoredTheme = {
      v: 1,
      base: patch.base ?? theme.base,
      marker: patch.marker ?? theme.marker,
    }
    setTheme(next)
    saveAndApplyTheme(next)
  }

  return (
    <>
      <PageHeader
        title={def.title}
        titleTabIndex={-1}
        actions={[<BackButton key="back" parent="me" />]}
      />
      <List>
        {category === 'appearance' ? (
          <>
            <div className="hd-row hd-row--pick">
              <span className="hd-text-strong">底色</span>
              <RadioOptions
                label="底色"
                value={theme.base}
                options={BASE_OPTIONS}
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
                onValueChange={(value) => {
                  if (isMarker(value)) updateTheme({ marker: value })
                }}
              />
            </div>
          </>
        ) : null}

        {def.items.map((pageId) => {
          const page = PAGES[pageId]
          return (
            <ListRow
              key={pageId}
              setting
              icon={page.icon}
              title={page.title}
              end={
                page.soon ? (
                  <span className="hd-text-sub">即将推出</span>
                ) : undefined
              }
              arrow
              href={page.path}
              state={from}
            />
          )
        })}

        {category === 'appearance' ? (
          <ListRow
            setting
            icon="note"
            title="粘住便利贴的角"
            control={
              <Switch
                aria-label="粘住便利贴的角"
                checked={flat}
                onCheckedChange={(value) => {
                  const next = value === true
                  setFlat(next)
                  saveNoteFlat(next)
                }}
              />
            }
          />
        ) : null}
      </List>
    </>
  )
}
