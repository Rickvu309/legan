import { useMemo, useState, type ComponentProps } from 'react'
import type { Person, PersonRole, Team } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { besideOthers } from '../../lib/rights/rights.ts'
import { useStore, update, patch, insert, remove, uid } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { personRole, privateTeam, teamRights } from '../../lib/teamState.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { copyWithToast, Input, Button, Icon, Avatar, EmptyState, Select, Toggle, SettingsSection, SettingsCard, SettingsRow, Dialog, Tooltip, openDialog, toast, type Menu } from '../../design-system/index.ts'
import { Page, FilterSearch, SettingsTable, Go, Val, confirmDialog, logAudit, download, csvCell, me } from './kit.tsx'
import { memberContact, useMemberTable } from '../org/Members.tsx'
import { actions } from '../../shell/actions.ts'
import { TeamPeople, changeVisibility, staysOpen } from './teamPeople.tsx'
import { teamNumbers } from './teamNumbers.ts'
import { inTriage } from '../../lib/triage.ts'
import { stamped, whenText } from '../../lib/when.ts'
import { accessSaved } from './formDrafts.ts'
import { mayOpen } from './entries.ts'
import { useFeedingChannels } from './remoteChannelPages.tsx'
import { CHANNELS } from './channels.ts'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]
type MemberOptions = NonNullable<Parameters<typeof useMemberTable>[0]>
type MemberRow = Parameters<NonNullable<MemberOptions['linkOf']>>[0]
type TeamColumn = ComponentProps<typeof SettingsTable<Team>>['columns'][number]

const teamVisibility = (team: { access?: string | undefined }): 'Private' | 'Workspace' => privateTeam(team) ? 'Private' : 'Workspace'
const present = <T,>(list: (T | false)[]) => list.filter((x): x is T => Boolean(x))
const toRole = (value: string): PersonRole => value as PersonRole

const TEAM_ICON: Record<string, string> = { mkt: 'teamMarketing', cl: 'teamClient', fin: 'finance', ops: 'teamOps' }
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

const opts = (list: string[]) => list.map(v => ({ value: v, label: v }))

export function Members() {
  const people = useStore(s => s.people)
  const plan = useStore(s => s.settings.billing.plan)
  const seats = plan === 'Free' ? 3 : plan === 'Business' ? 25 : 5
  const admins = people.filter(p => p.role === 'Admin').length

  const changeRole = (p: Person, next: PersonRole) => {
    if (p.role === next) return
    if (p.role === 'Admin' && admins <= 1) { toast('A workspace needs at least one admin'); return }
    patch('people', p.id, { role: next })
    logAudit(me().id, `Changed ${p.name} to ${next}`)
    toast(`${p.name} is now ${next === 'Admin' ? 'an admin' : 'a member'}`)
  }
  const removeMember = (p: Person) => p.role === 'Admin' && admins <= 1 ? toast('A workspace needs at least one admin') : confirmDialog({
    title: `Remove ${p.name}?`, confirm: 'Remove', tone: 'danger',
    body: `${p.name} loses access to the workspace and its teams. Their issues stay in place.`,
    onConfirm: () => {
      update(s => ({ people: s.people.filter(x => x.id !== p.id), teams: s.teams.map(t => t.members ? { ...t, members: t.members.filter(m => m !== p.id), lead: t.lead === p.id ? s.session.me : t.lead } : t) }))
      logAudit(me().id, `Removed ${p.name} from the workspace`)
      toast(`${p.name} was removed`)
    },
  })
  const manage = useStore(s => available('roles', s) && s.workspaceInvites === undefined)
  const agentPath = available('agentAccess') ? '/settings/agents/legan' : '/agent'
  const linkOf = (item: MemberRow) => item.pending ? '/invitation/' + item.id : item.agent ? agentPath : '/settings/members/' + item.id
  const rowActions = (item: MemberRow) => item.pending
    ? [{ id: 'revoke', label: 'Revoke invitation', icon: 'trash', danger: true, onSelect: () => { remove('invites', item.id); toast('Invitation revoked') } }]
    : item.agent
    ? [available('agentAccess')
      ? { id: 'setup', label: 'Open agent setup', icon: 'agent', onSelect: () => navigate('/settings/agents/legan') }
      : { id: 'profile', label: 'Open profile', icon: 'agent', onSelect: () => navigate('/agent') }]
    : present<MenuItem>([
        { id: 'access', label: 'View access', icon: 'user', onSelect: () => navigate('/settings/members/' + item.id) },
        manage && { id: 'role', label: 'Change role', icon: 'edit', submenu: (['Admin', 'Member'] satisfies PersonRole[]).map(r => ({ id: r, label: r, checked: item.role === r, onSelect: () => changeRole(item.person!, r) })) },
        !!item.email && { id: 'copy', label: 'Copy email', icon: 'copy', onSelect: () => copyWithToast(item.email, 'Email copied') },
        manage && { separator: true },
        manage && { id: 'remove', label: 'Remove from workspace', icon: 'trash', danger: true, disabled: item.id === me().id, onSelect: () => removeMember(item.person!) },
      ])
  const { tools, buttons, table } = useMemberTable({ linkOf, rowActions, Table: SettingsTable })
  return (
    <Page title="Members" actions={buttons}>
      <div className="s-tools">{tools}</div>
      {table}
      {available('billing') && <div className="s-note">{people.length} of {seats} seats used</div>}
    </Page>
  )
}

export function MemberAccess({ id }: { id: string }) {
  const viewer = useStore(s => s.workspace.role)
  const myId = useStore(s => s.session.me)
  const shared = useStore(s => s.workspaceInvites !== undefined && available('roles', s))
  const localRoles = useStore(s => available('roles', s) && s.workspaceInvites === undefined)
  const person = useStore(s => s.people.find(p => p.id === id))
  const teams = useStore(s => s.teams)
  const people = useStore(s => s.people)
  const [picked, setRole] = useState<PersonRole | null>(null)
  const [switched, setSwitched] = useState<ReadonlyMap<string, boolean>>(new Map())
  const crumbs = { to: '/settings/members', label: 'Members' }
  if (!person) return <Page crumbs={crumbs}><EmptyState title="Member not found" text="This person is no longer in the workspace." /></Page>
  const admins = people.filter(p => p.role === 'Admin').length
  const role = picked ?? person.role
  const isOn = (t: Team) => switched.get(t.id) ?? !!t.members?.includes(person.id)

  const save = () => {
    if (person.role === 'Admin' && role !== 'Admin' && admins <= 1) { toast('A workspace needs at least one admin'); return }
    update(s => {
      if (!shared) return accessSaved(s, person.id, s.session.me, picked, switched)
      const allowed = new Map([...switched].filter(([id]) => {
        const team = s.teams.find(t => t.id === id)
        return team?.members && teamRights(team, s.session.me, s.workspace.role).membership(person.id)
      }))
      return { teams: accessSaved(s, person.id, s.session.me, null, allowed).teams }
    })
    if (role !== person.role) logAudit(me().id, `Changed ${person.name} to ${role}`)
    toast('Access updated')
    navigate('/settings/members')
  }
  const flip = (t: Team) => setSwitched(map => new Map(map).set(t.id, !isOn(t)))

  return (
    <Page title="Member access" crumbs={crumbs}>
      <div className="s-user">
        <Avatar person={person} size={32} />
        <div><div className="n">{person.name}</div><div className="e">{memberContact(person).email}</div></div>
      </div>
      <SettingsSection>
        <SettingsCard>
          <SettingsRow label="Workspace role" description={role === 'Admin' ? 'Can manage members, billing and security.' : 'Can work in joined teams and review assigned drafts.'} control={localRoles
            ? <Select variant="field" align="end" value={role} options={opts(['Admin', 'Member'])} onChange={v => setRole(toRole(v))} ariaLabel="Workspace role" width={160} />
            : <Val>{personRole(person, shared)}</Val>
          } />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Teams">
        <SettingsCard>
          {teams.filter(t => !t.archived).map(t => {
            if (!t.members) return null
            const rights = teamRights(t, myId, viewer)
            if (!rights.visible || (shared && privateTeam(t) && !isOn(t) && !rights.manage && !switched.has(t.id))) return null
            const priv = privateTeam(t)
            const count = t.members.length + (isOn(t) && !t.members.includes(person.id) ? 1 : 0) - (!isOn(t) && t.members.includes(person.id) ? 1 : 0)
            return (
              <SettingsRow key={t.id} label={t.name}
                description={shared && person.id === myId && rights.leaveReason ? rights.leaveReason : t.lead === person.id ? 'Team lead' : priv ? 'Private, invitation required' : `Workspace, ${plural(count, 'member')}`}
                control={<Toggle checked={isOn(t)} disabled={!rights.membership(person.id)} onChange={() => flip(t)} label={`Member of ${t.name}`} />} />
            )
          })}
        </SettingsCard>
      </SettingsSection>
      <div className="s-actions" style={{ marginTop: 24 }}>
        <Button onClick={() => navigate('/settings/members')}>Cancel</Button>
        <Button kind="primary" onClick={save}>Save changes</Button>
      </div>
    </Page>
  )
}

const metaOf = (t: Team, issues: AppState['issues']) => ({
  visibility: teamVisibility(t),
  numbers: teamNumbers(t, issues),
  created: whenText(t.created ?? (available('demoCalendar') ? 'Today' : ''), { day: true }),
})

function TeamDialog({ close, team }: { close: () => void; team?: Team }) {
  const privacy = useStore(s => available('privateTeams', s))
  const viewer = useStore(s => s.workspace.role)
  const myId = useStore(s => s.session.me)
  const teams = useStore(s => s.teams)
  const [name, setName] = useState(team?.name ?? '')
  const [key, setKey] = useState(team?.key ?? '')
  const [touchedKey, setTouchedKey] = useState(!!team)
  const [vis, setVis] = useState('Workspace')
  const [err, setErr] = useState('')
  const autoKey = (n: string) => n.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase()
  const submit = () => {
    const nm = name.trim()
    if (!nm) return setErr('Enter a team name')
    if (teams.some(t => t.id !== team?.id && t.name.toLowerCase() === nm.toLowerCase())) return setErr('A team with this name exists')
    const k = (key || autoKey(nm)).toUpperCase()
    if (!/^[A-Z0-9]{2,5}$/.test(k)) return setErr('Use 2 to 5 letters or numbers for the identifier')
    if (teams.some(t => t.id !== team?.id && t.key === k)) return setErr(`The identifier ${k} is already used`)
    if (team) {
      const current = teams.find(t => t.id === team.id)
      if (!current || !teamRights(current, myId, viewer).manage) return
      patch('teams', team.id, { name: nm, key: k })
      toast('Team updated'); close(); return
    }
    const m = me()
    const id = uid('team')
    insert('teams', { id, name: nm, key: k, icon: 'teamClient', description: '', lead: m.id, members: [m.id], joined: true, pinned: true, access: vis === 'Private' ? 'invite' : 'open', created: stamped('Today') })
    if (!besideOthers()) update(s => ({ people: s.people.map(p => p.id === m.id ? { ...p, teams: [...(p.teams || []), id] } : p) }))
    logAudit(m.id, `Created the team ${nm}`)
    toast(`${nm} created`); close()
  }
  return (
    <Dialog onClose={close} width={460} title={team ? 'Edit team' : 'Create team'} className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={submit}>{team ? 'Save' : 'Create team'}</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Team name</div>
        <Input autoFocus invalid={!!(err && !name.trim())} value={name} placeholder="Team name" aria-label="Team name"
          onChange={e => { setName(e.target.value); setErr(''); if (!touchedKey) setKey(autoKey(e.target.value)) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }} />
        <div className="fl">Identifier</div>
        <Input value={key} placeholder="Identifier" aria-label="Team identifier" maxLength={5}
          onChange={e => { setKey(e.target.value.toUpperCase()); setTouchedKey(true); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }} />
        {!team && privacy && <>
          <div className="fl">Visibility</div>
          <Select variant="field" value={vis} options={['Workspace', 'Private']} onChange={setVis} ariaLabel="Visibility" style={{ width: 160 }} width={160} />
          {vis === 'Private' && <div className="s-note">{staysOpen}</div>}
        </>}
        {err && <div className="s-err" style={{ padding: '8px 0 0' }}>{err}</div>}
      </div>
    </Dialog>
  )
}

export function Teams() {
  const privacy = useStore(s => available('privateTeams', s))
  const viewer = useStore(s => s.workspace.role)
  const myId = useStore(s => s.session.me)
  const teams = useStore(s => s.teams)
  const issues = useStore(s => s.issues)
  const [q, setQ] = useState('')
  const [view, setView] = useState('Active')
  const [dir, setDir] = useState(1)

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase()
    return teams.filter(x => teamRights(x, myId, viewer).visible)
      .filter(x => !t || x.name.toLowerCase().includes(t) || x.key.toLowerCase().includes(t))
      .sort((a, b) => dir * a.name.localeCompare(b.name))
  }, [teams, q, dir, viewer, myId])
  const active = rows.filter(t => !t.archived), archived = rows.filter(t => t.archived)
  const groups: [string, Team[]][] = view === 'Active' ? [['Active', active]] : view === 'Archived' ? [['Archived', archived]] : [['Active', active], ['Archived', archived]]

  const menu = (t: Team) => {
    const rights = teamRights(t, myId, viewer)
    if (!rights.manage) return [{ id: 'settings', label: 'Team settings', icon: 'gear', onSelect: () => navigate('/settings/teams/' + t.id) }]
    const m = metaOf(t, issues)
    return present<MenuItem>([
      { id: 'open', label: 'Open team', icon: 'arrowRight', onSelect: () => navigate('/team/' + t.id) },
      { id: 'edit', label: 'Edit', icon: 'edit', onSelect: () => openDialog(close => <TeamDialog close={close} team={t} />) },
      privacy && { id: 'vis', label: m.visibility === 'Private' ? 'Make visible to workspace' : 'Make private', icon: 'sSecurity', onSelect: () => changeVisibility(t, m.visibility === 'Private' ? 'Workspace' : 'Private') },
      { separator: true },
      t.archived
        ? { id: 'restore', label: 'Restore team', icon: 'arrowLeft', onSelect: () => { patch('teams', t.id, { archived: false, pinned: t.pinnedBeforeArchive ?? t.joined }); toast(`${t.name} restored`) } }
        : { id: 'archive', label: 'Archive team', icon: 'trash', danger: true, onSelect: () => confirmDialog({ title: `Archive ${t.name}?`, confirm: 'Archive', tone: 'danger', body: 'The team leaves the sidebar and the team list. You can restore it from the Archived view.', onConfirm: () => { patch('teams', t.id, { archived: true, pinnedBeforeArchive: t.pinned, pinned: false }); logAudit(me().id, `Archived the team ${t.name}`); toast(`${t.name} archived`) } }) },
    ])
  }
  const exportCsv = () => {
    const out = [['Name', 'Key', 'Visibility', 'Members', 'Issues', 'Created'], ...rows.map(t => { const m = metaOf(t, issues); return [t.name, t.key, m.visibility, m.numbers.members, m.numbers.issues, m.created] })]
    download('teams.csv', out.map(r => r.map(csvCell).join(',')).join('\n'))
    toast('Exported teams.csv')
  }

  return (
    <Page title="Teams" sub="Agents read a team’s items only when they are linked to work." actions={<>
      <Button onClick={exportCsv}>Export CSV</Button>
      <Button kind="primary" onClick={() => openDialog(close => <TeamDialog close={close} />)}>Create team</Button>
    </>}>
      <div className="s-tools">
        <FilterSearch value={q} onChange={setQ} placeholder="Filter by name…" />
        <Select variant="field" value={view} options={opts(['Active', 'Archived', 'All'])} onChange={setView} ariaLabel="Show teams" width={160} />
      </div>
      {groups.every(([, list]) => !list.length) ? (
        q.trim() ? (
          <EmptyState title={`No teams match “${q.trim()}”`} action={<Button onClick={() => setQ('')}>Clear filter</Button>} />
        ) : view === 'Archived' ? (
          <EmptyState title="No archived teams" text="Archived teams leave the sidebar until restored."
            action={<Button onClick={() => setView('Active')}>Show active teams</Button>} />
        ) : (
          <EmptyState title={archived.length ? 'No active teams' : 'No teams yet'}
            text={archived.length ? 'Restore an archived team or create a new one.' : 'A team holds its own issues, projects and documents.'} />
        )
      ) : <SettingsTable label="Teams" rowActions={menu} onRowClick={t => navigate('/settings/teams/' + t.id)}
        sort={{ key: 'name', dir: dir === 1 ? 'asc' : 'desc' }} onSort={sort => setDir(sort.dir === 'asc' ? 1 : -1)}
        groups={groups.map(([label, rows]) => ({ id: label, label, rows }))}
        columns={present<TeamColumn>([
          { key: 'name', label: 'Name', sortable: true, render: t => (
            <a className="s-cell-title" href={hrefTo('/settings/teams/' + t.id)}>
              <Icon name={TEAM_ICON[t.id] || 'teamClient'} /><span>{t.name}</span>
              <span className="s-team-key">{t.key}</span>
            </a>
          ) },
          { key: 'description', label: 'Description', width: 180, render: t => <span className="s-cell-desc">{t.description}</span> },
          privacy && { key: 'visibility', label: 'Visibility', width: 96, render: t => privateTeam(t)
            ? <Tooltip label="Only its members can open its issues and projects"><span className="s-fact" tabIndex={0}>{metaOf(t, issues).visibility}</span></Tooltip>
            : metaOf(t, issues).visibility },
          { key: 'members', label: 'Members', width: 72, render: t => metaOf(t, issues).numbers.members ?? '-' },
          { key: 'issues', label: 'Issues', width: 60, render: t => metaOf(t, issues).numbers.issues ?? '-' },
          { key: 'created', label: 'Created', width: 84, render: t => metaOf(t, issues).created },
        ])} />}
    </Page>
  )
}

export const openCreateTeam = () => openDialog(close => <TeamDialog close={close} />)

export function TeamSettings({ id }: { id: string }) {
  const privacy = useStore(s => available('privateTeams', s))
  const viewer = useStore(s => s.workspace.role)
  const myId = useStore(s => s.session.me)
  const team = useStore(s => s.teams.find(t => t.id === id))
  const issues = useStore(s => s.issues)
  const projects = useStore(s => s.projects)
  const sharing = useStore(s => s.workspaceInvites !== undefined && available('sharing', s))
  const feeding = useFeedingChannels(id)
  const connects = useStore(s => mayOpen('email', s))
  const crumbs = { to: '/settings/teams', label: 'Teams' }
  if (!team || !teamRights(team, myId, viewer).visible) return <Page crumbs={crumbs}><EmptyState title="Team not found" text="It may have been deleted." /></Page>
  const rights = teamRights(team, myId, viewer)
  const vis = teamVisibility(team)
  if (!team.members) return (
    <Page crumbs={crumbs} icon={<span style={{ display: 'contents', color: team.color }}><Icon name={team.icon} size={24} /></span>}
      title={team.name} sub={rights.joinNotice}
      actions={rights.membership(myId) ? <Button kind="primary" onClick={() => actions.joinTeam?.(team)}>Join team</Button> : team.joined && rights.joinNotice ? 'Joining…' : undefined} />
  )
  const intake = (kind: string) => !feeding ? null : feeding.includes(kind) ? 'Lands here' : 'Off'
  return (
    <Page crumbs={crumbs} icon={<span style={{ display: 'contents', color: team.color }}><Icon name={team.icon} size={24} /></span>}
      title={team.name} sub={vis === 'Private' ? 'Only its members can open its issues and projects' : privacy ? 'Accessible to all workspace members' : undefined}>
      {(rights.manage || !sharing) && <SettingsSection className="s-section">
        <SettingsCard flush>
          {rights.manage && <SettingsRow icon="sGeneral" label="General" description="Name and identifier" onClick={() => openDialog(close => <TeamDialog close={close} team={team} />)}><Val>{team.key}</Val><Go /></SettingsRow>}
          {!sharing && <SettingsRow icon="people" label="Members" description="Who is on this team" href={hrefTo('/team/' + team.id)}><Val>{plural(team.members.length, 'member')}</Val><Go /></SettingsRow>}
          {privacy && rights.manage && <SettingsRow icon="sSecurity" label="Visibility" description="Only people on a private team can open its issues and projects"
            control={<Select variant="field" align="end" value={vis} options={['Workspace', 'Private']} onChange={value => changeVisibility(team, value)} ariaLabel="Visibility" />} />}
        </SettingsCard>
      </SettingsSection>}
      {sharing && <TeamPeople team={team} />}
      <SettingsSection className="s-section" title="Issues">
        <SettingsCard flush>
          <SettingsRow icon="triage" label="Triage" description="Accept or decline new requests" href={hrefTo('/team/' + team.id + '/triage')}><Val>{plural(inTriage(issues, team.id).length, 'request')}</Val><Go /></SettingsRow>
          {connects && Object.entries(CHANNELS).map(([kind, c]) => (
            <SettingsRow key={kind} icon={c.icon} label={`${c.label} intake`} description={c.intake} href={hrefTo(c.route)}><Val>{intake(kind)}</Val><Go /></SettingsRow>
          ))}
          <SettingsRow icon="sLabels" label="Labels" description="Shared by every team in the workspace" href={hrefTo('/settings/labels')}><Go /></SettingsRow>
          <SettingsRow icon="teamOps" label="Templates" description="Start issues and documents from a template" href={hrefTo('/settings/templates')}><Go /></SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection className="s-section" title="Projects">
        <SettingsCard flush>
          <SettingsRow icon="projects" label="Projects" description="Projects this team leads" href={hrefTo('/team/' + team.id + '/projects')}><Val>{plural(projects.filter(p => p.team === team.id).length, 'project')}</Val><Go /></SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}
