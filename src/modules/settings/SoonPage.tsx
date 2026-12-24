import { PAGES } from '../../app/nav'
import type { PageId } from '../../app/nav'
import { BackButton } from '../../app/BackButton'
import { PageHeader } from '../../components/ui/PageHeader'

/** 「即将推出」共用页面：黄花 +「即将推出」+「××还在做，做好就能用」。 */
export function SoonPage({
  pageId,
  backParent,
}: {
  pageId: PageId
  backParent?: PageId
}) {
  const page = PAGES[pageId]
  return (
    <>
      <PageHeader
        title={page.title}
        titleTabIndex={-1}
        actions={
          backParent
            ? [<BackButton key="back" parent={backParent} />]
            : []
        }
      />
      <div className="hd-empty flex-1 justify-center pb-[88px]">
        <span className="hd-flower hd-empty__art" aria-hidden="true" />
        <div>
          <h2 className="hd-text-title">即将推出</h2>
          <p className="hd-text-body">{page.title}还在做，做好就能用</p>
        </div>
      </div>
    </>
  )
}
