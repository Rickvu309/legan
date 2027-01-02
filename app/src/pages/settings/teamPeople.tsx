import type { Team } from '../../../../shared/index.ts'
import { Avatar, Button, SettingsCard, SettingsRow, SettingsSection, Text } from '../../design-system/index.ts'
import { useStore, getState, patch } from '../../lib/store.ts'
import { teamRights } from '../../lib/teamState.ts'
import { MenuRow } from './kit.tsx'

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
          <SettingsRow key={p.id} label={<Text tone="heading">{p.name}</Text>} icon={<Avatar person={p} size={32} />}
            description={p.id === me && rights.leaveReason ? <Text tone="muted" size="xs">{rights.leaveReason}</Text> : p.id === team.lead ? 'Team lead' : undefined}
            control={rights.membership(p.id) && <Button size="sm" aria-label={p.id === me ? 'Leave team' : 'Remove ' + p.name}
              onClick={() => change(p.id, 'remove')}>{p.id === me ? 'Leave team' : 'Remove'}</Button>} />
        ))}
        {rights.manage && others.length > 0 && <MenuRow label="Add member" icon="plus" search width={240} placeholder="Find a person"
          items={others.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, onSelect: () => change(p.id, 'add') }))} />}
      </SettingsCard>
    </SettingsSection>
  )
}
