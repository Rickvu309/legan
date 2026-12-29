import type { ReactNode } from 'react'
import { Button, Crumbs, EmptyState, Panel } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import { closedTeam } from './closedTeam.ts'
import { useMe } from './common.tsx'
import { setMembership } from './Teams.tsx'

export function TeamDoor({ id, children }: { id: string | undefined; children: ReactNode }) {
  const team = useStore(s => closedTeam(s.teams, id))
  const me = useMe()
  if (!team) return children
  return (
    <Panel title={<Crumbs items={[{ label: 'Teams', to: '/teams' }, { label: team.name }]} />}>
      <EmptyState title={team.name} text="Only its members can open its issues and projects.">
        <Button kind="primary" disabled={team.joined} onClick={() => setMembership(team, me, true)}>Join team</Button>
      </EmptyState>
    </Panel>
  )
}
