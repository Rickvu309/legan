import type { ReactNode } from 'react'
import { Button, Crumbs, EmptyState, Panel } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import { teamRights } from '../../lib/teamState.ts'
import { closedTeam } from './closedTeam.ts'
import { useMe } from './common.tsx'
import { setMembership } from './Teams.tsx'

export function TeamDoor({ id, children }: { id: string | undefined; children: ReactNode }) {
  const team = useStore(s => closedTeam(s.teams, id))
  const me = useMe()
  const role = useStore(s => s.workspace.role)
  if (!team) return children
  const rights = teamRights(team, me.id, role)
  if (!rights.visible) return <Panel title="Teams"><EmptyState title="Team not found" /></Panel>
  return (
    <Panel title={<Crumbs items={[{ label: 'Teams', to: '/teams' }, { label: team.name }]} />}>
      <EmptyState title={team.name} text={rights.joinNotice ?? undefined}>
        {team.joined ? <span>Joining…</span> : rights.membership(me.id) && <Button kind="primary" onClick={() => setMembership(team, me, true)}>Join team</Button>}
      </EmptyState>
    </Panel>
  )
}
