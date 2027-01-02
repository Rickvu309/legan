import { useMemo, useState } from 'react'
import type { ComponentProps } from 'react'
import type { Person, Team, TeamAccess } from '../../../../shared/index.ts'
import { CutText, findsIn, DataTable, Button, EmptyState, IconButton, Icon, Avatar, PrefixInput, Select, Menu, Field, Input, FormDialog, Text, Tooltip, confirmDialog, openDialog, toast, usePopover, Panel } from '../../design-system/index.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { getState, useStore, update, insert, patch } from '../../lib/store.ts'
import { besideOthers } from '../../lib/rights/rights.ts'
import { remote } from '../../lib/remote/index.ts'
import { savedBy, whenSaved } from '../../lib/saved/saved.ts'
import { useMe, firstName, downloadCsv } from './common.tsx'
import { availableTeam, teamRights, teamVisibility as visibility } from '../../lib/teamState.ts'
import { stamped, whenSort, whenText } from '../../lib/when.ts'
import { available, mayShow, officeOpen } from '../../lib/available.ts'
import { teamId } from './ids.ts'
import { actions } from '../../shell/actions.ts'
import { teamPath } from './teamPath.ts'
import { joinTeam, startTeam } from './teamChanges.ts'
import { teamKey } from './teamKey.ts'
import { TeamList } from './TeamList.tsx'
import { changeVisibility, staysOpen } from './teamVisibility.ts'

type TeamColumn = ComponentProps<typeof DataTable<Team>>['columns'][number]

type TeamSort = NonNullable<ComponentProps<typeof DataTable<Team>>['sort']>

type TeamErrors = { name?: string | null; key?: string | null }

type AccessChoice = [TeamAccess, string, string]


export function setMembership(team: Team, me: Pick<Person, 'id'>, join: boolean) {
  const state = getState()
  const current = state.teams.find(t => t.id === team.id)
  if (!current || !!current.joined === join || !teamRights(current, me.id, state.workspace.role).membership(me.id)) return
  const change = () => update(s => joinTeam(s, team.id, me.id, join))
  if (!current.members) {
    const client = remote()
    const off = client?.onRefused((m, _reason, info) => {
      if (m.collection === 'teams' && m.id === team.id && m.data?.['joined'] === true) info.told = true
    })
    void savedBy(client, change).then(saved => {
      const answer = getState().teams.find(t => t.id === team.id)
      if (saved && answer?.joined && answer.members) toast('Joined team')
      else toast('Couldn’t join. Try again.', { tone: 'error' })
    }).finally(() => off?.())
    return
  }
  const say = () => toast(join ? `Joined ${team.name}` : `Left ${team.name}`)
  if (besideOthers()) whenSaved(change, say)
  else change()
  if (!join && !availableTeam({ ...team, joined: false }) && getRoute().path.startsWith('/team/') && getRoute().path.split('/')[2] === team.id) navigate('/teams')
  if (!besideOthers()) say()
}

const joinOrLeave = (team: Team, join: boolean) => setMembership(team, { id: getState().session.me }, join)

function MembershipPill({ team, me }: { team: Team; me: Pick<Person, 'id'> }) {
  const p = usePopover<HTMLButtonElement>()
  const role = useStore(s => s.workspace.role)
  const rights = teamRights(team, me.id, role)
  if (!team.members || (!team.joined && !rights.membership(me.id))) return null
  return (
    <span onClick={e => e.stopPropagation()}>
      {team.joined && !rights.membership(me.id) ? (
        <span className="ojoined" title={rights.leaveReason ?? undefined}><Icon name="orgJoined" size={10} />Joined</span>
      ) : team.joined ? (
        <>
          <button ref={p.ref} className="ojoined" aria-haspopup="menu" aria-expanded={p.open} aria-label={`Joined, membership in ${team.name}`} onClick={p.toggle}><Icon name="orgJoined" size={10} />Joined</button>
          {p.open && <Menu anchor={p.anchor} onClose={p.close} items={[{ id: 'leave', label: 'Leave team', icon: 'arrowLeft', danger: true, onSelect: () => setMembership(team, me, false) }]} />}
        </>
      ) : (
        <button className="ojoined join" onClick={() => setMembership(team, me, true)}>Join</button>
      )}
    </span>
  )
}

const MEMBERSHIP = [
  { value: 'any', label: 'Active' },
  { value: 'joined', label: 'Joined' },
  { value: 'not', label: 'Not joined' },
  { value: 'archived', label: 'Archived' },
]

function teamMenu(team: Team, me: string, role: Parameters<typeof teamRights>[2], privacy: boolean) {
  const rights = teamRights(team, me, role)
  const open = [
    ...team.archived || !mayShow(getState(), '/team/' + team.id) ? [] : [{ id: 'open', label: 'Open team', icon: 'arrowRight', onSelect: () => navigate('/team/' + team.id) }],
    { id: 'settings', label: 'Team settings', icon: 'gear', onSelect: () => navigate('/settings/teams/' + team.id) },
  ]
  if (!rights.manage) return open
  const priv = visibility(team) === 'Private'
  return [
    ...open,
    { id: 'edit', label: 'Edit', icon: 'edit', onSelect: () => openEditTeam(team) },
    ...privacy && !team.archived ? [{ id: 'vis', label: priv ? 'Make visible to workspace' : 'Make private', icon: 'shield', onSelect: () => changeVisibility(team, priv ? 'Workspace' : 'Private') }] : [],
    { separator: true },
    team.archived
      ? { id: 'restore', label: 'Restore team', icon: 'arrowLeft', onSelect: () => { patch('teams', team.id, { archived: false, pinned: team.pinnedBeforeArchive ?? team.joined }); toast(`${team.name} restored`) } }
      : { id: 'archive', label: 'Archive team', icon: 'trash', danger: true, onSelect: () => confirmDialog({ title: `Archive ${team.name}?`, confirm: 'Archive', tone: 'danger', body: 'The team leaves the sidebar and the team list. You can restore it from the Archived view.', onConfirm: () => { patch('teams', team.id, { archived: true, pinnedBeforeArchive: team.pinned, pinned: false }); toast(`${team.name} archived`) } }) },
  ]
}

export function Teams() {
  return useStore(officeOpen) ? <OfficeTeams /> : <TeamList menuOf={teamMenu} onJoin={joinOrLeave} onNew={openNewTeam} />
}

function OfficeTeams() {
  const teams = useStore(s => s.teams)
  const issues = useStore(s => s.issues)
  const role = useStore(s => s.workspace.role)
  const privacy = useStore(s => available('privateTeams', s))
  const me = useMe()
  const [q, setQ] = useState('')
  const [member, setMember] = useState('any')
  const [sort, setSort] = useState<TeamSort>({ key: 'name', dir: 'asc' })
  const [closed, setClosed] = useState(false)
  const head = usePopover<HTMLButtonElement>()

  const counts = useMemo(() => Object.fromEntries(teams.map(t => [t.id, issues.filter(i => i.team === t.id).length])), [teams, issues])
  const shown = useMemo(() => {
    const t = q.trim()
    const finds = findsIn(t)
    const val = (x: Team) => {
      const fields: Record<string, string | number | undefined> = { name: x.name, description: x.description || '', visibility: visibility(x), members: x.members?.length ?? -1, issues: counts[x.id], created: whenSort(x.created) }
      return fields[sort.key]
    }
    const archived = member === 'archived'
    return teams.filter(x => archived ? !!x.archived && !!x.members && teamRights(x, me.id, role).visible : role ? !x.archived && teamRights(x, me.id, role).visible : availableTeam(x))
      .filter(x => (archived || member === 'any' || (member === 'joined') === !!(x.members && x.joined)) && (!t || finds(x.name) || finds(x.key)))
      .sort((a, b) => { const x = val(a), y = val(b); return (typeof x === 'number' ? x - Number(y) : String(x).localeCompare(String(y))) * (sort.dir === 'asc' ? 1 : -1) })
  }, [teams, q, member, sort, counts, me.id, role])
  const columns = ([
    { key: 'name', label: 'Name', width: 312, render: team => (
      <span className="who">
        <Icon name={team.icon} color="var(--muted)" />
        <CutText className="name ocut">{team.name}</CutText><span className="key">{team.key}</span>
        <MembershipPill team={team} me={me} />
      </span>
    ) },
    { key: 'description', label: 'Description', render: team => <CutText className="muted ocut">{teamRights(team, me.id, role).joinNotice ?? team.description}</CutText> },
    { key: 'visibility', label: 'Visibility', width: 110, render: team => visibility(team) === 'Private'
      ? <Tooltip label="Only its members can open its issues and projects"><span className="org-fact" tabIndex={0}>Private</span></Tooltip>
      : visibility(team) },
    { key: 'members', label: 'Members', width: 92, render: team => team.members?.length ?? '-' },
    { key: 'issues', label: 'Issues', width: 82, render: team => team.members && counts[team.id] || '-' },
    { key: 'created', label: 'Created', width: 108, render: team => whenText(team.created, { day: true }) || '-' },
  ] satisfies TeamColumn[]).map((column): TeamColumn => ({ ...column, sortable: true }))
  const exportCsv = () => {
    downloadCsv('teams.csv', ['Name', 'Identifier', 'Description', 'Visibility', 'Members', 'Issues', 'Created'],
      shown.map(t => [t.name, t.key, t.description, visibility(t), t.members?.length, t.members && counts[t.id], whenText(t.created, { day: true })]))
    toast('Exported teams.csv')
  }

  return (
    <Panel
      title={<>Teams
        <IconButton ref={head.ref} icon="more" label="Team options" size="sm" pressed={head.open} onClick={head.toggle} />
        {head.open && <Menu anchor={head.anchor} onClose={head.close} items={[
          { id: 'new', label: 'Create team', icon: 'plus', onSelect: openNewTeam },
          { id: 'members', label: 'Members', icon: 'members', onSelect: () => navigate('/members') },
        ]} />}
      </>}>
      <div className="omembers">
        <div className="otools">
          <div className="otools-search"><PrefixInput icon="search" value={q} onChange={setQ} placeholder="Filter by name…" aria-label="Filter by name" clearable /></div>
          <Select value={member} onChange={setMember} options={MEMBERSHIP} ariaLabel="Show teams" size="md" />
          <div className="spacer" />
          <Button size="md" onClick={exportCsv}>Export CSV</Button>
          <Button size="md" kind="primary" onClick={openNewTeam}>Create team</Button>
        </div>
        {shown.length ? (
          <DataTable stackOnNarrow compactSort showActions label="Teams" className="org-table" minWidth={842} columns={columns} sort={sort} onSort={setSort}
            groups={[{ id: member, label: MEMBERSHIP.find(m => m.value === member)!.label, rows: shown,
              open: !closed, onToggle: () => setClosed(c => !c) }]}
            rowActions={team => teamMenu(team, me.id, role, privacy)}
            onRowClick={team => navigate(team.archived ? '/settings/teams/' + team.id : teamPath(getState(), team.id))} />
        ) : q.trim() ? (
          <EmptyState title={`No teams match “${q.trim()}”`}><Button onClick={() => setQ('')}>Clear filter</Button></EmptyState>
        ) : member === 'archived' ? (
          <EmptyState title="No archived teams">
            <Button onClick={() => setMember('any')}>Show all teams</Button>
          </EmptyState>
        ) : member === 'not' ? (
          <EmptyState title="You’re in every team">
            <Button onClick={() => setMember('any')}>Show all teams</Button>
          </EmptyState>
        ) : member === 'joined' ? (
          <EmptyState title="You haven’t joined a team">
            <Button onClick={() => setMember('any')}>Show all teams</Button>
          </EmptyState>
        ) : (
          <EmptyState title="No teams yet" text="Create a team to organize issues and projects." />
        )}
      </div>
    </Panel>
  )
}

function NewTeam({ close }: { close: () => void }) {
  const teams = useStore(s => s.teams)
  const people = useStore(s => s.people)
  const me = useMe()
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  const [keyTouched, setKeyTouched] = useState(false)
  const [desc, setDesc] = useState('')
  const privacy = useStore(s => available('privateTeams', s))
  const sharing = useStore(s => available('sharing', s))
  const [access, setAccess] = useState<TeamAccess>('open')
  const [leadId, setLeadId] = useState(me.id)
  const [errors, setErrors] = useState<TeamErrors>({})
  const lead = people.find(p => p.id === leadId)

  const onName = (v: string) => { setName(v); if (!keyTouched) setKey(teamKey(v)); setErrors(e => ({ ...e, name: null, key: null })) }
  const create = () => {
    const e: TeamErrors = {}
    if (!name.trim()) e.name = 'Name your team'
    else if (teams.some(t => t.name.toLowerCase() === name.trim().toLowerCase())) e.name = 'A team with this name exists'
    if (!/^[A-Z0-9]{2,5}$/.test(key)) e.key = '2 to 5 letters or numbers'
    else if (teams.some(t => t.key === key)) e.key = `${key} is taken`
    setErrors(e)
    if (Object.keys(e).length) return
    const id = teamId(name, teams)
    const members = [...new Set([me.id, leadId])]
    insert('teams', { id, name: name.trim(), key, icon: 'teamClient', color: TEAM_COLORS[teams.length % TEAM_COLORS.length], description: desc.trim(), lead: leadId, members, joined: true, pinned: true, access, created: stamped('Today') })
    update(s => startTeam(s, id, members))
    close()
    toast(`Created ${name.trim()}`, { action: 'Open', onAction: () => navigate(teamPath(getState(), id)) })
  }
  return (
    <FormDialog title="New team" onClose={close} width={516} top={165} submitLabel="Create team" onSubmit={create}>
      <div className="org-team-fields">
        <Field label="Team name" error={errors.name} required>
          <Input id="team-name" autoFocus value={name} onChange={e => onName(e.target.value)} />
        </Field>
        <Field label="Identifier" error={errors.key} required>
          <Input id="team-key" value={key} maxLength={5} onChange={e => {
            setKeyTouched(true)
            setKey(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
            setErrors(x => ({ ...x, key: null }))
          }} />
        </Field>
      </div>
      <Field label="Description">
        <Input id="team-desc" value={desc} onChange={e => setDesc(e.target.value)} />
      </Field>
      {privacy && <div role="group" aria-label="Visibility">
        <Text size="xs" tone="heading">Visibility</Text>
        {([['open', 'members', 'Workspace'], ['invite', 'shield', 'Private']] satisfies AccessChoice[]).map(([k, icon, label]) => (
          <button type="button" key={k} onClick={() => setAccess(k)} aria-pressed={access === k} className="org-access">
            <Icon name={icon} />{label}
            {access === k && <Icon name="checkSel" style={{ marginLeft: 'auto' }} />}
          </button>
        ))}
        {access === 'invite' && <Text size="xs" tone="muted">{staysOpen}</Text>}
      </div>}
      {sharing && <Field label="Team lead" description={leadId === me.id ? 'You join when you create the team.' : `You and ${firstName(lead)} join when you create the team.`}>
        <Select variant="field" style={{ width: 240 }} width={240} value={leadId} onChange={setLeadId}
          options={people.map(p => ({ value: p.id, label: p.name, iconNode: <Avatar person={p} size={18} /> }))} />
      </Field>}
    </FormDialog>
  )
}
function EditTeam({ close, team }: { close: () => void; team: Team }) {
  const teams = useStore(s => s.teams)
  const [name, setName] = useState(team.name)
  const [key, setKey] = useState(team.key)
  const [errors, setErrors] = useState<TeamErrors>({})
  const save = () => {
    const e: TeamErrors = {}
    const nm = name.trim()
    if (!nm) e.name = 'Name your team'
    else if (teams.some(t => t.id !== team.id && t.name.toLowerCase() === nm.toLowerCase())) e.name = 'A team with this name exists'
    if (!/^[A-Z0-9]{2,5}$/.test(key)) e.key = '2 to 5 letters or numbers'
    else if (teams.some(t => t.id !== team.id && t.key === key)) e.key = `${key} is taken`
    setErrors(e)
    if (Object.keys(e).length) return
    const s = getState()
    const current = s.teams.find(t => t.id === team.id)
    if (!current || !teamRights(current, s.session.me, s.workspace.role).manage) return close()
    patch('teams', team.id, { name: nm, key })
    toast('Team updated')
    close()
  }
  return (
    <FormDialog title="Edit team" onClose={close} width={516} top={165} submitLabel="Save" onSubmit={save}>
      <div className="org-team-fields">
        <Field label="Team name" error={errors.name} required>
          <Input id="team-name" autoFocus value={name} onChange={e => { setName(e.target.value); setErrors(x => ({ ...x, name: null })) }} />
        </Field>
        <Field label="Identifier" error={errors.key} required>
          <Input id="team-key" value={key} maxLength={5} onChange={e => { setKey(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')); setErrors(x => ({ ...x, key: null })) }} />
        </Field>
      </div>
    </FormDialog>
  )
}

export const openEditTeam = (team: Team) => openDialog(c => <EditTeam close={c} team={team} />)
actions.editTeam = openEditTeam
actions.teamVisibility = changeVisibility

const TEAM_COLORS = ['#26B5CE', '#F2994A', '#4CB782', '#8B7FE0', '#EB5757', '#E88BD6']

export const openNewTeam = () => openDialog(c => <NewTeam close={c} />)
