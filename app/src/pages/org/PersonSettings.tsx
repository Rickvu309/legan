import type { Person, Team } from '../../../../shared/index.ts'
import { Avatar, Button, copyWithToast, EmptyState, IconButton, Menu, Panel, Select, SettingsCard, SettingsPage, SettingsRow, SettingsSection, Icon, Toggle, useHotkey, usePopover } from '../../design-system/index.ts'
import { available } from '../../lib/available.ts'
import { pageLink } from '../../lib/pageLink.ts'
import { hrefTo, navigate } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { personRole, teamRights, teamVisibility } from '../../lib/teamState.ts'
import { useWait } from '../../shell/wait/useWait.tsx'
import { FactoryCell, memberItems, revisionOf, roleItems, showsFactory } from './MemberActions.tsx'
import { memberAction, memberContact, roleWords } from './membership.ts'
import { personFacts } from './personFacts.ts'
import { PlaceCrumbs } from './PlaceCrumbs.tsx'

type SwitchTeam = (person: Person, team: Team, on: boolean) => void

function RoleChoice({ person, role }: { person: Person; role: string }) {
  const editable = useStore(s => s.workspaceInvites !== undefined && role !== 'Owner' && memberAction(s.workspace.role, s.session.me, person.id) === 'manage')
  if (!editable) return role
  const items = roleItems(person)
  return (
    <Select variant="field" align="end" width={200} ariaLabel={`Role of ${person.name}`} value={role} options={items.map(item => item.id)}
      note={person.role === 'Admin' ? 'Changing to Member withdraws their invitations.' : 'Admins can invite and remove people.'}
      onChange={next => void items.find(item => item.id === next)?.onSelect()} />
  )
}

function Teams({ person, onTeam }: { person: Person; onTeam: SwitchTeam }) {
  const teams = useStore(s => s.teams)
  const me = useStore(s => s.session.me)
  const role = useStore(s => s.workspace.role)
  const shown = teams.filter(team => !team.archived && team.members && teamRights(team, me, role).visible && (team.members.includes(person.id) || teamRights(team, me, role).membership(person.id)))
  return (
    <SettingsSection title="Teams">
      <SettingsCard flush>
        {shown.map(team => {
          const on = !!team.members?.includes(person.id)
          const rights = teamRights(team, me, role)
          return (
            <SettingsRow key={team.id} icon={<Icon name={team.icon} />} label={<a className="mem-team" href={hrefTo('/settings/teams/' + team.id)}>{team.name}</a>}
              description={person.id === me && on && rights.leaveReason ? rights.leaveReason : team.lead === person.id ? 'Team lead' : teamVisibility(team) === 'Private' ? 'Private team' : 'Open to everyone in the workspace'}
              control={rights.membership(person.id) ? <Toggle size="lg" checked={on} label={`Member of ${team.name}`} onChange={next => onTeam(person, team, next)} /> : on ? 'Member' : undefined} />
          )
        })}
        {!shown.length && <SettingsRow label="Not in any team" />}
      </SettingsCard>
    </SettingsSection>
  )
}

export function PersonSettings({ id, onTeam }: { id: string; onTeam: SwitchTeam }) {
  const person = useStore(s => s.people.find(one => one.id === id))
  const people = useStore(s => s.people)
  const meta = useStore(s => s.orgPeople)
  const workspace = useStore(s => s.workspace.name)
  const shared = useStore(s => s.workspaceInvites !== undefined && available('roles', s))
  const factory = useStore(showsFactory)
  const menu = usePopover<HTMLButtonElement>()
  useHotkey('escape', () => navigate('/members'))
  const wait = useWait(id, !!person)
  if (!person) return wait ?? (
    <Panel className="account-page" title={<PlaceCrumbs below="Not found" />}>
      <EmptyState title="Person not found" text="They may have left the workspace."><Button kind="primary" to="/members">Back to members</Button></EmptyState>
    </Panel>
  )
  const role = personRole(person, shared)
  const { email } = memberContact(person)
  const { joined } = personFacts(person, meta?.[person.id], people)
  const more = [
    { id: 'link', label: 'Copy link', icon: 'copy', onSelect: () => copyWithToast(pageLink(), 'Link copied') },
    ...shared ? memberItems(person) : [],
  ]
  return (
    <Panel className="account-page" title={<PlaceCrumbs below={person.name} />} actions={<>
      <IconButton ref={menu.ref} icon="more" label="More" pressed={menu.open} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" items={more} />}
    </>}>
      <SettingsPage icon={<Avatar person={person} size={48} />} title={person.name} description={joined ? `Joined ${workspace} ${joined.includes(',') ? 'on' : 'in'} ${joined}.` : `Belongs to ${workspace}.`}>
        <SettingsCard flush>
          {email && <SettingsRow label="Email"><span className="mem-value">{email}</span><IconButton icon="copy" className="mem-copy" label="Copy email" onClick={() => copyWithToast(email, 'Email copied')} /></SettingsRow>}
          <SettingsRow label="Role" description={roleWords(role)}><RoleChoice key={revisionOf(person)} person={person} role={role} /></SettingsRow>
          {factory && <SettingsRow label="Factory" description={role === 'Member' ? 'Plans and builds in the projects they can open.' : 'The Owner and Admins always have Factory.'}><FactoryCell key={revisionOf(person)} person={person} size="lg" /></SettingsRow>}
        </SettingsCard>
        <Teams person={person} onTeam={onTeam} />
      </SettingsPage>
    </Panel>
  )
}
