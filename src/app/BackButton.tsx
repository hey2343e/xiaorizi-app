import { useLocation, useNavigate } from 'react-router'
import { IconButton } from '../components/ui/IconButton'
import { PAGES, samePath } from './nav'
import type { PageId } from './nav'

/**
 * 页面右上角的返回按钮（docs/02 第 8.2 节、任务 4.4）：
 * - 从上一级点进来的（链接带了 state.from）：等于手机返回键，历史后退一步；
 * - 直接打开网址进来的：用 replace 去上一级，避免历史里多一条；
 * - 读屏文字是「返回」加上一级的名字。
 */
export function BackButton({ parent }: { parent: PageId }) {
  const location = useLocation()
  const navigate = useNavigate()
  const parentPage = PAGES[parent]
  const rawState: unknown = location.state
  const rawFrom =
    typeof rawState === 'object' && rawState !== null
      ? (rawState as { from?: unknown }).from
      : undefined
  const cameFromParent =
    typeof rawFrom === 'string' && samePath(rawFrom, parentPage.path)

  return (
    <IconButton
      icon="back"
      variant="sketch"
      aria-label={`返回${parentPage.title}`}
      onClick={() => {
        if (cameFromParent) navigate(-1)
        else navigate(parentPage.path, { replace: true })
      }}
    />
  )
}
