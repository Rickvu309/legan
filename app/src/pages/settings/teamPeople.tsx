import type { Team } from '../../../../shared/index.ts'
import { Avatar, Button, SettingsCard, SettingsRow, SettingsSection, toast } from '../../design-system/index.ts'
import { useStore, getState, patch } from '../../lib/store.ts'
import { teamRights } from '../../lib/teamState.ts'
import { whenSaved } from '../../lib/saved/saved.ts'
import { MenuRow, confirmDialog } from './kit.tsx'

export const staysOpen = 'Projects without a team stay open to everyone in the workspace.'

export function changeVisibility(team: Team, value: string) {
  const change = () => {
    const s = getState()
    const current = s.teams.find(t => t.id === team.id)
    if (!current) return
    const rights = teamRights(current, s.session.me, s.workspace.role)
    const changes = value === 'Private' ? rights.privacy : { access: 'open' as const }
    if (!rights.manage || !changes) return
    whenSaved(() => patch('teams', team.id, changes), () => toast(value === 'Private' ? 'Team is now private' : 'Team is visible to everyone'))
  }
  const s = getState()
  if (value !== 'Private' || s.workspaceInvites === undefined) return change()
  const joins = teamRights(team, s.session.me, s.workspace.role).privacy?.joined
  confirmDialog({
    title: 'Make ' + team.name + ' private?', confirm: 'Make private',
    body: (joins ? 'You’ll join this team. ' : '') + 'Only its members can open its issues and projects. ' + staysOpen,
    onConfirm: change,
  })
}

export function TeamPeople({ team }: { team: Team }) {
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const role = useStore(s => s.workspace.role)
  const rights = teamRights(team, me, role)
  const members = people.filter(p => team.members?.includes(p.id))
  const others = people.filter(p => !team.members?.includes(p.id) && rights.membership(p.id))
  const change = (person: string, action: 'add' | 'remove' | 'lead') => {
    const s = getState()
    const current = s.teams.find(t => t.id === team.id)
    if (!current?.members || !s.people.some(p => p.id === person)) return
    const allowed = teamRights(current, s.session.me, s.workspace.role)
    const present = current.members.includes(person)
    if (action === 'lead') {
      if (allowed.manage && present) patch('teams', team.id, { lead: person })
      return
    }
    if (!allowed.membership(person) || present === (action === 'add')) return
    const members = present ? current.members.filter(id => id !== person) : [...current.members, person]
    patch('teams', team.id, { members, ...(person === s.session.me && { joined: !present }) })
  }
  return (
    <SettingsSection className="s-section" title="Members">
      <SettingsCard flush>
        {rights.manage && members.length > 0 && <MenuRow label="Team lead" icon="user" search width={240}
          value={members.find(p => p.id === team.lead)?.name ?? 'Choose a lead'}
          items={members.map(p => ({ id: p.id, label: p.name, checked: p.id === team.lead, radio: true, onSelect: () => change(p.id, 'lead') }))} />}
        {members.map(p => (
          <SettingsRow key={p.id} label={p.name} icon={<Avatar person={p} size={20} />}
            description={p.id === me && rights.leaveReason ? rights.leaveReason : p.id === team.lead ? 'Team lead' : undefined}
            control={rights.membership(p.id) && <Button size="sm" aria-label={p.id === me ? 'Leave team' : 'Remove ' + p.name}
              onClick={() => change(p.id, 'remove')}>{p.id === me ? 'Leave team' : 'Remove'}</Button>} />
        ))}
        {rights.manage && others.length > 0 && <MenuRow label="Add member" icon="plus" search width={240} placeholder="Find a person"
          items={others.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, onSelect: () => change(p.id, 'add') }))} />}
      </SettingsCard>
    </SettingsSection>
  )
}
