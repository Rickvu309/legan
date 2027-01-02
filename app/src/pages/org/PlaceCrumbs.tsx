import { Crumbs } from '../../design-system/index.ts'
import { useRoute } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'

export function PlaceCrumbs({ below }: { below?: string }) {
  const { path } = useRoute()
  const workspace = useStore(s => s.workspace)
  const place = actions.crumbsAt?.(path, { workspace, officeClosed: true }) ?? []
  return <Crumbs items={[...place, ...below ? [{ label: below }] : []]} />
}
