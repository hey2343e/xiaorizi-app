// 分类管理页（docs/02 第 9.5 节）。从「我的」的功能格子进入，没有底部导航。
import { useEffect, useRef, useState } from 'react'
import type { CategoryDto } from '../../../shared/schemas/index.ts'
import { BackButton } from '../../app/BackButton'
import { AlertBar } from '../../components/ui/AlertBar'
import { IconButton } from '../../components/ui/IconButton'
import { List, ListRow } from '../../components/ui/List'
import { PageHeader } from '../../components/ui/PageHeader'
import { Skeleton } from '../../components/ui/Skeleton'
import { api, RequestAbortedError } from '../../lib/api'
import { useBrowserOnline } from '../../lib/useBrowserOnline'
import { CategorySheet } from './CategorySheet'
import { CATEGORY_COLOR_LABELS } from './categoryForm'

type LoadStatus = 'loading' | 'ready' | 'error'

export function CategoriesPage() {
  const online = useBrowserOnline()
  const [status, setStatus] = useState<LoadStatus>('loading')
  const [categories, setCategories] = useState<CategoryDto[]>([])
  const [reload, setReload] = useState(0)
  const [editing, setEditing] = useState<{ category: CategoryDto | null } | null>(
    null,
  )
  const loadSeqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      loadSeqRef.current += 1
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const seq = ++loadSeqRef.current
    setStatus('loading')
    api
      .listCategories()
      .then(({ categories: list }) => {
        if (cancelled || seq !== loadSeqRef.current) return
        setCategories(list)
        setStatus('ready')
      })
      .catch((error: unknown) => {
        if (cancelled || seq !== loadSeqRef.current) return
        if (error instanceof RequestAbortedError) return
        setStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [reload])

  const refreshQuietly = (): void => {
    const seq = ++loadSeqRef.current
    api
      .listCategories()
      .then(({ categories: list }) => {
        if (!mountedRef.current || seq !== loadSeqRef.current) return
        setCategories(list)
      })
      .catch(() => {
        // 悄悄取数量失败不打扰页面，保留刚才改好的列表。
      })
  }

  const handleSaved = (saved: CategoryDto): void => {
    if (!mountedRef.current) return
    setCategories((previous) => {
      if (previous.some((item) => item.id === saved.id)) {
        return previous.map((item) =>
          item.id === saved.id ? saved : item,
        )
      }
      const nonDefault = previous.filter((item) => !item.isDefault)
      const defaults = previous.filter((item) => item.isDefault)
      return [...nonDefault, saved, ...defaults]
    })
    setEditing(null)
    refreshQuietly()
  }

  const handleDeleted = (id: string): void => {
    if (!mountedRef.current) return
    setCategories((previous) => {
      const target = previous.find((item) => item.id === id)
      if (!target) return previous
      return previous
        .filter((item) => item.id !== id)
        .map((item) =>
          item.isDefault
            ? { ...item, eventCount: item.eventCount + target.eventCount }
            : item,
        )
    })
    setEditing(null)
    refreshQuietly()
  }

  const canOpen = online && status === 'ready'

  return (
    <>
      <PageHeader
        title="分类"
        subtitle="给安排分类，月历上按颜色区分"
        titleTabIndex={-1}
        actions={[
          <IconButton
            key="add"
            icon="plus"
            variant="ink"
            aria-label="新分类"
            disabled={!canOpen}
            onClick={() => setEditing({ category: null })}
          />,
          <BackButton key="back" parent="me" />,
        ]}
      />

      {status === 'loading' ? (
        <Skeleton rows={8} />
      ) : status === 'error' ? (
        <AlertBar
          tone="warning"
          dismissLabel="重试"
          onDismiss={() => setReload((value) => value + 1)}
        >
          分类没加载出来
        </AlertBar>
      ) : (
        <List>
          {categories.map((item) => (
            <ListRow
              key={item.id}
              setting
              icon={
                <span
                  className="hd-swatch"
                  data-cat={item.color}
                  aria-hidden="true"
                />
              }
              title={item.name}
              end={
                <span className="hd-text-sub hd-num">
                  {item.eventCount ? `${item.eventCount} 个安排` : ''}
                </span>
              }
              arrow={online}
              aria-label={`${item.name}，${CATEGORY_COLOR_LABELS[item.color]}色，${item.eventCount} 个安排`}
              onClick={
                canOpen
                  ? () => setEditing({ category: item })
                  : undefined
              }
            />
          ))}
        </List>
      )}

      {editing ? (
        <CategorySheet
          key={editing.category?.id ?? 'new'}
          categories={categories}
          category={editing.category}
          online={online}
          onClose={() => setEditing(null)}
          onSaved={handleSaved}
          onDeleted={handleDeleted}
          onStale={refreshQuietly}
        />
      ) : null}
    </>
  )
}
