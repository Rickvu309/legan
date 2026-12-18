import { useMemo, useState } from 'react'
import { useStore, update, patch, insert, uid } from '../../lib/store.js'
import { available } from '../../lib/available.js'
import { teamVisibility, privateTeam, canInvite } from '../../lib/teamState.js'
import { navigate, hrefTo } from '../../lib/router.js'
import { copyWithToast, Input, Button, Icon, Avatar, Badge, EmptyState, LeganLogo, PrefixInput, Select, Toggle, SettingsSection, SettingsCard, SettingsRow, Dialog, openDialog, toast } from '../../design-system'
import { Page, SettingsTable, Go, Val, confirmDialog, logAudit, download, csvCell, me } from './kit.jsx'
import { openInvite } from '../org/Members.jsx'
import { inTriage } from '../../lib/triage.js'
import { stamped, whenText } from '../../lib/when.js'
import { useFeedingChannels } from './remoteChannelPages.jsx'

const TEAM_ICON = { mkt: 'teamMarketing', cl: 'teamClient', fin: 'finance', ops: 'teamOps' }
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`

const opts = list => list.map(v => ({ value: v, label: v }))

function Search({ value, onChange, placeholder }) {
  return (
    <div className="s-searchfield">
      <PrefixInput icon="search16" value={value} onChange={onChange} placeholder={placeholder} aria-label={placeholder} clearable spellCheck={false} />
    </div>
  )
}

export function Members() {
  const people = useStore(s => s.people)
  const teams = useStore(s => s.teams)
  const agent = useStore(s => s.agent)
  const orgPeople = useStore(s => s.orgPeople)
  const joinedOf = p => p.joined ?? (p.id === 'legan' ? agent.joined : orgPeople?.[p.id]?.joined) ?? (available('demoCalendar') ? 'Jan 2027' : '')
  const agentTeams = useStore(s => s.settings.agent.teams)
  const plan = useStore(s => s.settings.billing.plan)
  const [q, setQ] = useState('')
  const [role, setRole] = useState('All')
  const seats = plan === 'Free' ? 3 : plan === 'Business' ? 25 : 5
  const allowInvites = useStore(canInvite)
  const admins = people.filter(p => p.role === 'Admin').length

  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    return people.filter(p => {
      if (role === 'Admins' && p.role !== 'Admin') return false
      if (role === 'Members' && p.role !== 'Member') return false
      if (role === 'Agents') return false
      return !t || p.name.toLowerCase().includes(t) || p.email.toLowerCase().includes(t) || (p.username || '').includes(t)
    })
  }, [people, q, role])
  const showAgent = (role === 'All' || role === 'Agents') && (!q.trim() || 'legan'.includes(q.trim().toLowerCase()))

  const teamCount = id => teams.filter(t => t.members.includes(id) && !t.archived).length

  const changeRole = (p, next) => {
    if (p.role === next) return
    if (p.role === 'Admin' && admins <= 1) { toast('A workspace needs at least one admin'); return }
    patch('people', p.id, { role: next })
    logAudit(me().id, `Changed ${p.name} to ${next}`)
    toast(`${p.name} is now ${next === 'Admin' ? 'an admin' : 'a member'}`)
  }
  const removeMember = p => p.role === 'Admin' && admins <= 1 ? toast('A workspace needs at least one admin') : confirmDialog({
    title: `Remove ${p.name}?`, confirm: 'Remove', danger: true,
    body: `${p.name} loses access to the workspace and its teams. Their issues stay in place.`,
    onConfirm: () => {
      update(s => ({ people: s.people.filter(x => x.id !== p.id), teams: s.teams.map(t => ({ ...t, members: t.members.filter(m => m !== p.id), lead: t.lead === p.id ? s.session.me : t.lead })) }))
      logAudit(me().id, `Removed ${p.name} from the workspace`)
      toast(`${p.name} was removed`)
    },
  })
  const exportCsv = () => {
    const rows = [['Name', 'Email', 'Role', 'Teams', 'Joined'], ...list.map(p => [p.name, p.email, p.role, teamCount(p.id), joinedOf(p)])]
    download('members.csv', rows.map(r => r.map(csvCell).join(',')).join('\n'))
    toast('Exported members.csv')
  }
  const manage = available('members')
  const personMenu = p => p.id === 'legan'
    ? [available('agentAccess')
      ? { id: 'setup', label: 'Open agent setup', icon: 'agent', onSelect: () => navigate('/settings/agents/legan') }
      : { id: 'profile', label: 'Open profile', icon: 'agent', onSelect: () => navigate('/agent') }]
    : [
        { id: 'access', label: 'View access', icon: 'user', onSelect: () => navigate('/settings/members/' + p.id) },
        manage && { id: 'role', label: 'Change role', icon: 'edit', submenu: ['Admin', 'Member'].map(r => ({ id: r, label: r, checked: p.role === r, onSelect: () => changeRole(p, r) })) },
        { id: 'copy', label: 'Copy email', icon: 'copy', onSelect: () => copyWithToast(p.email, 'Email copied') },
        manage && { separator: true },
        manage && { id: 'remove', label: 'Remove from workspace', icon: 'trash', danger: true, disabled: p.id === me().id, onSelect: () => removeMember(p) },
      ].filter(Boolean)

  const memberPath = p => p.id === 'legan' ? (available('agentAccess') ? '/settings/agents/legan' : '/agent') : '/settings/members/' + p.id
  const agentRow = {
    id: 'legan', name: agent.name, username: agent.handle, role: 'Agent', lastSeen: 'Today',
    teamCount: available('agentAccess') ? agentTeams.filter(id => teams.some(t => t.id === id && !t.archived)).length : teams.filter(t => !t.archived).length,
  }
  return (
    <Page wide title="Members">
      <div className="s-tools">
        <Search value={q} onChange={setQ} placeholder="Search by name or email" />
        <Select variant="field" value={role} options={opts(['All', 'Admins', 'Members', 'Agents'])} onChange={setRole} ariaLabel="Filter by role" width={160} />
        <div className="grow" />
        <Button onClick={exportCsv}>Export CSV</Button>
        {allowInvites && <Button kind="primary" onClick={() => openInvite()}>Invite</Button>}
      </div>

      {!list.length && !showAgent ? (
        <EmptyState title={q.trim() ? `No members match “${q.trim()}”` : 'No members match this filter'}>
          <Button onClick={() => { setQ(''); setRole('All') }}>Clear filters</Button>
        </EmptyState>
      ) : <SettingsTable label="Members" className="s-members" rowActions={personMenu}
        onRowClick={p => navigate(memberPath(p))}
        groups={[
          { id: 'active', label: 'Active', rows: list },
          { id: 'agents', label: 'Agents', rows: showAgent ? [agentRow] : [] },
        ]}
        columns={[
          { key: 'name', label: 'Name', width: 400, render: p => (
            <a className="s-cell-title" href={hrefTo(memberPath(p))}>
              {p.id === 'legan' ? <LeganLogo size={24} /> : <Avatar person={p} size={24} />}
              <span>{p.name}<small>{p.username ?? p.email.split('@')[0]}</small></span>
            </a>
          ) },
          { key: 'email', label: 'Email', width: 225 },
          { key: 'role', label: 'Role', width: 112, render: p => p.role === 'Admin' ? <Badge tone="accent" className="s-role">Admin</Badge> : p.role },
          { key: 'teams', label: 'Teams', width: 85, render: p => plural(p.teamCount ?? teamCount(p.id), 'team') },
          { key: 'joined', label: 'Joined', width: 90, render: p => joinedOf(p) },
          available('presence') && { key: 'lastSeen', label: 'Last seen', render: p => p.online ? <span><span className="s-online" />Online</span> : p.lastSeen },
        ].filter(Boolean)} />}
      {available('billing') && <div className="s-note">{people.length} of {seats} seats used</div>}
    </Page>
  )
}

export function MemberAccess({ id }) {
  const person = useStore(s => s.people.find(p => p.id === id))
  const teams = useStore(s => s.teams)
  const people = useStore(s => s.people)
  const [role, setRole] = useState(person?.role)
  const [on, setOn] = useState(() => new Set(person ? teams.filter(t => t.members.includes(person.id)).map(t => t.id) : []))
  if (!person) return <div style={{ height: '100%' }}><EmptyState title="Member not found" text="This person is no longer in the workspace."><Button kind="primary" onClick={() => navigate('/settings/members')}>Back to members</Button></EmptyState></div>
  const admins = people.filter(p => p.role === 'Admin').length

  const save = () => {
    if (person.role === 'Admin' && role !== 'Admin' && admins <= 1) { toast('A workspace needs at least one admin'); return }
    update(s => ({
      people: s.people.map(p => p.id === person.id ? { ...p, role, teams: [...on] } : p),
      teams: s.teams.map(t => {
        const next = on.has(t.id) ? (t.members.includes(person.id) ? t.members : [...t.members, person.id]) : t.members.filter(m => m !== person.id)
        const mine = person.id === s.session.me ? { joined: on.has(t.id) } : null
        return next === t.members && !mine ? t : { ...t, members: next, ...mine }
      }),
    }))
    if (role !== person.role) logAudit(me().id, `Changed ${person.name} to ${role}`)
    toast('Access updated')
    navigate('/settings/members')
  }
  const flip = tid => setOn(s => { const n = new Set(s); n.has(tid) ? n.delete(tid) : n.add(tid); return n })

  return (
    <Page title="Member access" crumbs={{ to: '/settings/members', icon: 'members', label: 'Members', current: person.name }}>
      <div className="s-user">
        <Avatar person={person} size={32} />
        <div><div className="n">{person.name}</div><div className="e">{person.email}</div></div>
      </div>
      <SettingsSection>
        <SettingsCard>
          <SettingsRow label="Workspace role" description={role === 'Admin' ? 'Can manage members, billing and security.' : 'Can work in joined teams and review assigned drafts.'} control={available('members')
            ? <Select variant="field" align="end" value={role} options={opts(['Admin', 'Member'])} onChange={setRole} ariaLabel="Workspace role" width={160} />
            : <Val>{role}</Val>
          } />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Teams">
        <SettingsCard>
          {teams.filter(t => !t.archived).map(t => {
            const priv = privateTeam(t)
            const count = t.members.length + (on.has(t.id) && !t.members.includes(person.id) ? 1 : 0) - (!on.has(t.id) && t.members.includes(person.id) ? 1 : 0)
            return (
              <SettingsRow key={t.id} label={t.name}
                description={t.lead === person.id ? 'Team lead' : priv ? 'Private, invitation required' : `Workspace, ${plural(count, 'member')}`}
                control={<Toggle checked={on.has(t.id)} disabled={t.lead === person.id} onChange={() => flip(t.id)} label={`Member of ${t.name}`} />} />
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

const metaOf = (t, issues) => ({
  visibility: teamVisibility(t),
  issues: issues.filter(i => i.team === t.id).length,
  created: whenText(t.created ?? (available('demoCalendar') ? 'Today' : ''), { day: true }),
})

function TeamDialog({ close, team }) {
  const teams = useStore(s => s.teams)
  const [name, setName] = useState(team?.name ?? '')
  const [key, setKey] = useState(team?.key ?? '')
  const [touchedKey, setTouchedKey] = useState(!!team)
  const [vis, setVis] = useState('Workspace')
  const [err, setErr] = useState('')
  const autoKey = n => n.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase()
  const submit = () => {
    const nm = name.trim()
    if (!nm) return setErr('Enter a team name')
    if (teams.some(t => t.id !== team?.id && t.name.toLowerCase() === nm.toLowerCase())) return setErr('A team with this name exists')
    if (team) {
      patch('teams', team.id, { name: nm })
      toast('Team renamed'); close(); return
    }
    const k = (key || autoKey(nm)).toUpperCase()
    if (!/^[A-Z0-9]{2,5}$/.test(k)) return setErr('Use 2 to 5 letters or numbers for the key')
    if (teams.some(t => t.key === k)) return setErr(`The key ${k} is already used`)
    const m = me()
    const id = uid('team')
    insert('teams', { id, name: nm, key: k, icon: 'teamClient', description: '', lead: m.id, members: [m.id], joined: true, pinned: true, access: vis === 'Private' ? 'invite' : 'open', created: stamped('Today') })
    update(s => ({ people: s.people.map(p => p.id === m.id ? { ...p, teams: [...(p.teams || []), id] } : p) }))
    logAudit(m.id, `Created the team ${nm}`)
    toast(`${nm} created`); close()
  }
  return (
    <Dialog onClose={close} width={460} title={team ? 'Rename team' : 'Create team'} className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={submit}>{team ? 'Save' : 'Create team'}</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Team name</div>
        <Input autoFocus invalid={!!(err && !name.trim())} value={name} placeholder="Team name" aria-label="Team name"
          onChange={e => { setName(e.target.value); setErr(''); if (!touchedKey) setKey(autoKey(e.target.value)) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }} />
        {!team && <>
          <div className="fl">Key</div>
          <Input value={key} placeholder="Key" aria-label="Team key" maxLength={5}
            onChange={e => { setKey(e.target.value.toUpperCase()); setTouchedKey(true); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }} />
          {available('members') && <>
            <div className="fl">Visibility</div>
            <Select variant="field" value={vis} options={['Workspace', 'Private']} onChange={setVis} ariaLabel="Visibility" style={{ width: 160 }} width={160} />
          </>}
        </>}
        {err && <div className="s-err" style={{ padding: '8px 0 0' }}>{err}</div>}
      </div>
    </Dialog>
  )
}

export function Teams() {
  const teams = useStore(s => s.teams)
  const issues = useStore(s => s.issues)
  const [q, setQ] = useState('')
  const [view, setView] = useState('Active')
  const [dir, setDir] = useState(1)

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase()
    return teams
      .filter(x => !t || x.name.toLowerCase().includes(t) || x.key.toLowerCase().includes(t))
      .sort((a, b) => dir * a.name.localeCompare(b.name))
  }, [teams, q, dir])
  const active = rows.filter(t => !t.archived), archived = rows.filter(t => t.archived)
  const groups = view === 'Active' ? [['Active', active]] : view === 'Archived' ? [['Archived', archived]] : [['Active', active], ['Archived', archived]]

  const setVis = (t, v) => {
    patch('teams', t.id, { access: v === 'Private' ? 'invite' : 'open' })
    toast(`${t.name} is now ${v.toLowerCase()}`)
  }
  const menu = t => {
    const m = metaOf(t, issues)
    return [
      { id: 'open', label: 'Open team', icon: 'arrowRight', onSelect: () => navigate('/team/' + t.id) },
      { id: 'rename', label: 'Rename', icon: 'edit', onSelect: () => openDialog(close => <TeamDialog close={close} team={t} />) },
      available('members') && { id: 'vis', label: m.visibility === 'Private' ? 'Make visible to workspace' : 'Make private', icon: 'sSecurity', onSelect: () => setVis(t, m.visibility === 'Private' ? 'Workspace' : 'Private') },
      { separator: true },
      t.archived
        ? { id: 'restore', label: 'Restore team', icon: 'arrowLeft', onSelect: () => { patch('teams', t.id, { archived: false, pinned: t.pinnedBeforeArchive ?? t.joined }); toast(`${t.name} restored`) } }
        : { id: 'archive', label: 'Archive team', icon: 'trash', danger: true, onSelect: () => confirmDialog({ title: `Archive ${t.name}?`, confirm: 'Archive', danger: true, body: 'The team leaves the sidebar and the team list. You can restore it from the Archived view.', onConfirm: () => { patch('teams', t.id, { archived: true, pinnedBeforeArchive: t.pinned, pinned: false }); logAudit(me().id, `Archived the team ${t.name}`); toast(`${t.name} archived`) } }) },
    ].filter(Boolean)
  }
  const exportCsv = () => {
    const out = [['Name', 'Key', 'Visibility', 'Members', 'Issues', 'Created'], ...rows.map(t => { const m = metaOf(t, issues); return [t.name, t.key, m.visibility, t.members.length, m.issues, m.created] })]
    download('teams.csv', out.map(r => r.map(csvCell).join(',')).join('\n'))
    toast('Exported teams.csv')
  }

  return (
    <Page wide title="Teams">
      <div className="s-tools">
        <Search value={q} onChange={setQ} placeholder="Filter by name…" />
        <Select variant="field" value={view} options={opts(['Active', 'Archived', 'All'])} onChange={setView} ariaLabel="Show teams" width={160} />
        <div className="grow" />
        <Button onClick={exportCsv}>Export CSV</Button>
        <Button kind="primary" onClick={() => openDialog(close => <TeamDialog close={close} />)}>Create team</Button>
      </div>
      {groups.every(([, list]) => !list.length) ? (
        q.trim() ? (
          <EmptyState title={`No teams match “${q.trim()}”`}><Button onClick={() => setQ('')}>Clear filter</Button></EmptyState>
        ) : view === 'Archived' ? (
          <EmptyState title="No archived teams" text="An archived team leaves the sidebar and the team list. Restore it from here at any time.">
            <Button onClick={() => setView('Active')}>Show active teams</Button>
          </EmptyState>
        ) : (
          <EmptyState title={archived.length ? 'No active teams' : 'No teams yet'}
            text={archived.length ? 'Restore an archived team or create a new one for a group that works together.' : 'A team holds its own issues, projects and documents. Create one for each group that works together.'}>
            <Button kind="primary" onClick={() => openDialog(close => <TeamDialog close={close} />)}>Create team</Button>
            {archived.length > 0 && <Button onClick={() => setView('Archived')}>Show archived teams</Button>}
          </EmptyState>
        )
      ) : <SettingsTable label="Teams" rowActions={menu} onRowClick={t => navigate('/settings/teams/' + t.id)}
        sort={{ key: 'name', dir: dir === 1 ? 'asc' : 'desc' }} onSort={sort => setDir(sort.dir === 'asc' ? 1 : -1)}
        groups={groups.map(([label, rows]) => ({ id: label, label, rows }))}
        columns={[
          { key: 'name', label: 'Name', width: 344, sortable: true, render: t => (
            <a className="s-cell-title" href={hrefTo('/settings/teams/' + t.id)}>
              <Icon name={TEAM_ICON[t.id] || 'teamClient'} /><span>{t.name}</span>
              <span className="s-team-key">{t.key}</span>
            </a>
          ) },
          { key: 'description', label: 'Description', width: 286, render: t => <span className="s-cell-desc">{t.description}</span> },
          available('members') && { key: 'visibility', label: 'Visibility', width: 120, render: t => metaOf(t, issues).visibility },
          { key: 'members', label: 'Members', width: 92, render: t => t.members.length },
          { key: 'issues', label: 'Issues', width: 82, render: t => metaOf(t, issues).issues },
          { key: 'created', label: 'Created', render: t => metaOf(t, issues).created },
        ].filter(Boolean)} />}
      <div className="s-note">{available('members') && 'Private teams are visible only to their members. '}Agents read a team’s items only when linked to the work.</div>
    </Page>
  )
}

export const openCreateTeam = () => openDialog(close => <TeamDialog close={close} />)

export function TeamSettings({ id }) {
  const team = useStore(s => s.teams.find(t => t.id === id))
  const issues = useStore(s => s.issues)
  const projects = useStore(s => s.projects)
  const feeding = useFeedingChannels(id)
  const crumbs = { to: '/settings/teams', label: 'Teams' }
  if (!team) return <Page crumbs={crumbs}><EmptyState title="Team not found" text="It may have been deleted." /></Page>
  const vis = teamVisibility(team)
  const intake = kind => !feeding ? null : feeding.includes(kind) ? 'Lands here' : 'Off'
  const setVis = v => { patch('teams', team.id, { access: v === 'Private' ? 'invite' : 'open' }); toast(`${team.name} is now ${v.toLowerCase()}`) }
  return (
    <Page crumbs={crumbs} icon={<span style={{ display: 'contents', color: team.color }}><Icon name={team.icon} size={24} /></span>}
      title={team.name} sub={vis === 'Private' ? 'Only its members can see this team' : available('members') ? 'Accessible to all workspace members' : undefined}>
      <SettingsSection className="s-section">
        <SettingsCard flush>
          <SettingsRow icon="sGeneral" label="General" description="Name and identifier" onClick={() => openDialog(close => <TeamDialog close={close} team={team} />)}><Val>{team.key}</Val><Go /></SettingsRow>
          <SettingsRow icon="people" label="Members" description="Who is on this team" href={hrefTo('/team/' + team.id)}><Val>{plural(team.members.length, 'member')}</Val><Go /></SettingsRow>
          {available('members') && <SettingsRow icon="sSecurity" label="Visibility" description="Private teams are hidden from everyone else"
            control={<Select variant="field" align="end" value={vis} options={['Workspace', 'Private']} onChange={setVis} ariaLabel="Visibility" />} />}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection className="s-section" title="Issues">
        <SettingsCard flush>
          <SettingsRow icon="triage" label="Triage" description="Accept or decline new requests" href={hrefTo('/team/' + team.id + '/triage')}><Val>{plural(inTriage(issues, team.id).length, 'request')}</Val><Go /></SettingsRow>
          <SettingsRow icon="mail" label="Email intake" description="Requests sent to the forwarding address" href={hrefTo('/settings/connections/email')}><Val>{intake('email')}</Val><Go /></SettingsRow>
          <SettingsRow icon="telegram" label="Telegram intake" description="Requests from the linked Telegram account" href={hrefTo('/settings/connections/telegram')}><Val>{intake('telegram')}</Val><Go /></SettingsRow>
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
