import { useEffect, useMemo, type ComponentProps } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Crumbs, EmptyState } from '../../../design-system/index.ts'
import { useRoute } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { ModulePanel } from '../frame/ModulePanel.tsx'
import { computersPath, settingsPath } from '../frame/paths.ts'
import { whenThere } from '../frame/whenThere.ts'
import { useMayBuild } from '../target/mayBuild.ts'
import { Ready } from './Ready.tsx'
import { pointAt } from './pointAt.ts'

type ComputersAt = ComponentProps<NonNullable<typeof actions.Computers>>['at']

const MAY: ComputersAt['may'] = [
  { label: 'Change files during a build', description: 'Only in the build’s own copy of a repository you added', allowed: true },
  { label: 'Run commands during a build', description: 'Only inside that copy, in a sandbox', allowed: true },
  { label: 'Use the internet during a build', description: 'Only checks you allowed on that computer', allowed: false },
  { label: 'Read other files during a build', description: 'Only the tools a build needs', allowed: false },
  { label: 'Change your own folder of the repository', description: 'A build works in its own copy and its own branch', allowed: false },
  { label: 'Change files, run commands or search the web in a Factory chat', description: 'A chat reads the project’s records and suggests changes. You decide.', allowed: false },
]

const SAYS: ComputersAt['says'] = {
  ready: (agent, builds) => agent === 'claude' ? builds ? 'Ready for chats and work orders.' : 'Ready for chats.' : builds ? 'Ready for work orders.' : '',
  windowsLine: 'Runs chats. Can’t build work orders on Windows yet.',
  windowsRow: 'This computer can still run chats. Use a Mac or a Linux computer for work orders.',
}

export function Computers({ project, computer }: { project: Project; computer: string | null }) {
  const { query } = useRoute()
  const show = query['at']
  const name = useStore(s => s.computers?.find(one => one.id === computer)?.name)
  const mayBuild = useMayBuild()
  const at = useMemo((): ComputersAt => ({
    mayBuild, list: computersPath(project.id), one: id => computersPath(project.id, id), show, may: MAY, add: 'primary',
    defaults: { title: 'Defaults', description: 'Used for new work unless you choose another setup.' }, says: SAYS, ready: id => <Ready project={project.id} computer={id} />,
    sub: { list: 'These computers are yours. You can use them in every project.', one: 'This computer is yours. You can use it in every project.' },
  }), [project.id, show, mayBuild])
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
