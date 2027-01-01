import { useEffect, useMemo, type ComponentProps } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Crumbs, EmptyState } from '../../../design-system/index.ts'
import { useRoute } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { ModulePanel } from '../frame/ModulePanel.tsx'
import { computersPath, inRouter, settingsPath } from '../frame/paths.ts'
import { whenThere } from '../../../lib/whenThere.ts'
import { useBuildAccess } from '../target/mayBuild.ts'
import { Ready } from './Ready.tsx'
import { pointAt } from '../../../lib/pointAt.ts'
import { readySays } from './readySays.ts'

type ComputersAt = ComponentProps<NonNullable<typeof actions.Computers>>['at']

const SAYS: ComputersAt['says'] = { ready: readySays }

export function Computers({ project, computer }: { project: Project; computer: string | null }) {
  const { query } = useRoute()
  const show = query['at']
  const name = useStore(s => s.computers?.find(one => one.id === computer)?.name)
  const access = useBuildAccess()
  const { mayBuild } = access
  const at = useMemo((): ComputersAt => ({
    mayBuild, list: computersPath(project.id), one: id => computersPath(project.id, id), show, add: 'primary',
    router: id => inRouter(computersPath(project.id, id ?? ''), id),
    defaults: { title: 'Defaults', description: 'Used for new work unless you choose another setup.' }, says: SAYS, ready: id => <Ready project={project.id} computer={id} access={access} />,
    sub: { list: 'These computers are yours. You can use them in every project.', one: 'This computer is yours. You can use it in every project.' },
  }), [project.id, show, mayBuild, access])
  useEffect(() => {
    if (show) whenThere('.fac-computers h1', () => pointAt(show))
  }, [show, computer])
  const { Computers: Parts } = actions
  return (
    <ModulePanel project={project} module="settings" title={<Crumbs items={[
      { label: 'Settings', to: settingsPath(project.id) },
      { label: 'Computers', ...(computer && { to: at.list }) },
      ...(computer ? [{ label: name ?? 'Not found' }] : []),
    ]} />}>
      <div className="fac-computers">
        {Parts ? <Parts at={at} id={computer} /> : <EmptyState title="Computers can’t open right now" text="Load the page again." />}
      </div>
    </ModulePanel>
  )
}
