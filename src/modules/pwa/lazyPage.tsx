import { useEffect, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { ErrorState } from '../../components/ui/ErrorState'
import { isModuleLoadError } from './lazyError.ts'

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; Component: ComponentType }
  | { status: 'error' }
  | { status: 'failed'; error: unknown }

/**
 * 带兜底的懒加载页面。不用 React.lazy：它会把失败的 Promise 记住，
 * 这里失败后清掉 pending，点「重试」时会真的重新 import 一次。
 */
export function createLazyPage(
  load: () => Promise<{ default: ComponentType }>,
): (props: { fallback: ReactNode }) => ReactNode {
  let loaded: ComponentType | null = null
  let pending: Promise<ComponentType> | null = null

  const loadPage = (): Promise<ComponentType> => {
    if (loaded) return Promise.resolve(loaded)
    if (!pending) {
      pending = load().then(
        (module) => {
          loaded = module.default
          pending = null
          return module.default
        },
        (error: unknown) => {
          pending = null
          throw error
        },
      )
    }
    return pending
  }

  return function LazyPage({ fallback }: { fallback: ReactNode }): ReactNode {
    const [state, setState] = useState<LoadState>(() =>
      loaded ? { status: 'ready', Component: loaded } : { status: 'loading' },
    )
    const [retryKey, setRetryKey] = useState(0)

    useEffect(() => {
      let alive = true
      setState((current) =>
        current.status === 'ready' ? current : { status: 'loading' },
      )
      void loadPage().then(
        (Component) => {
          if (!alive) return
          setState({ status: 'ready', Component })
        },
        (error: unknown) => {
          if (!alive) return
          if (isModuleLoadError(error)) {
            setState({ status: 'error' })
          } else {
            setState({ status: 'failed', error })
          }
        },
      )
      return () => {
        alive = false
      }
    }, [retryKey])

    if (state.status === 'loading') return <>{fallback}</>
    if (state.status === 'error') {
      return (
        <ErrorState
          message="加载失败，请稍后重试"
          retryLabel="重试"
          onRetry={() => setRetryKey((key) => key + 1)}
        />
      )
    }
    if (state.status === 'failed') throw state.error
    const Component = state.Component
    return <Component />
  }
}
