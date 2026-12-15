import { useMemo, useState } from 'react'
import { pageLink } from '../pageLink.js'
import { copyWithToast, DataTable, Button, IconButton, Icon, Avatar, Tabs, StatusIcon, Kbd, PrefixInput, Select, Menu, Field, Input, FormDialog, Text, openDialog, toast, usePopover, Panel, Crumbs } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore, update, patch, insert, uid } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { AgentButton } from '../../shell/AgentButton.jsx'
import { OrgEmpty, Stack, useMe, firstName, downloadCsv } from './common.jsx'
import { availableTeam, teamVisibility as visibility, canInvite } from './teamState.js'
import { openInvite } from './Members.jsx'
import { useProjects } from '../workspace/common.jsx'
import { documentRole, documentTeam } from '../workspace/documents/documentState.js'

const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'team'
const autoKey = name => (name.trim().split(/\s+/)[0] || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase()

function setMembership(team, me, join) {
  if (!join && team.lead === me.id) { toast(`Choose another lead before leaving ${team.name}`); return }
  update(s => ({
    teams: s.teams.map(t => t.id === team.id ? { ...t, joined: join, members: join ? [...new Set([...t.members, me.id])] : t.members.filter(m => m !== me.id) } : t),
    people: s.people.map(p => p.id === me.id ? { ...p, teams: join ? [...new Set([...p.teams, team.id])] : p.teams.filter(x => x !== team.id) } : p),
    teamActivity: { ...s.teamActivity, [team.id]: [{ id: uid('ta'), who: me.id, text: join ? 'joined the team' : 'left the team', sub: team.name, time: 'Now' }, ...(s.teamActivity?.[team.id] || [])] },
  }))
  toast(join ? `Joined ${team.name}` : `Left ${team.name}`)
}

function MembershipPill({ team, me }) {
  const p = usePopover()
  return (
    <span onClick={e => e.stopPropagation()}>
      {team.joined ? (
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

/* ---------------- Teams list ---------------- */

const MEMBERSHIP = [
  { value: 'any', label: 'Active' },
  { value: 'joined', label: 'Joined' },
  { value: 'not', label: 'Not joined' },
]

export function Teams() {
  const teams = useStore(s => s.teams)
  const issues = useStore(s => s.issues)
  const me = useMe()
  const [q, setQ] = useState('')
  const [member, setMember] = useState('any')
  const [sort, setSort] = useState({ key: 'name', dir: 'asc' })
  const [closed, setClosed] = useState(false)
  const head = usePopover()

  const counts = useMemo(() => Object.fromEntries(teams.map(t => [t.id, issues.filter(i => i.team === t.id).length])), [teams, issues])
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    const val = x => ({ name: x.name, description: x.description || '', visibility: visibility(x), members: x.members.length, issues: counts[x.id], created: x.created || '' })[sort.key]
    return teams.filter(availableTeam)
      .filter(x => (member === 'any' || (member === 'joined') === !!x.joined) && (!t || x.name.toLowerCase().includes(t) || x.key.toLowerCase().includes(t)))
      .sort((a, b) => { const x = val(a), y = val(b); return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y))) * (sort.dir === 'asc' ? 1 : -1) })
  }, [teams, q, member, sort, counts])
  const columns = [
    { key: 'name', label: 'Name', width: 312, render: team => (
      <span className="who">
        <Icon name={team.icon} style={{ color: 'var(--muted)' }} />
        <span className="name">{team.name}</span><span className="key">{team.key}</span>
        <MembershipPill team={team} me={me} />
      </span>
    ) },
    { key: 'description', label: 'Description', render: team => <span className="muted">{team.description}</span> },
    { key: 'visibility', label: 'Visibility', width: 110, render: visibility },
    { key: 'members', label: 'Members', width: 92, render: team => team.members.length },
    { key: 'issues', label: 'Issues', width: 82, render: team => counts[team.id] || '-' },
    { key: 'created', label: 'Created', width: 84, render: team => team.created || '-' },
  ].map(column => ({ ...column, sortable: true }))
  const exportCsv = () => {
    downloadCsv('teams.csv', ['Name', 'Identifier', 'Description', 'Visibility', 'Members', 'Issues', 'Created'],
      shown.map(t => [t.name, t.key, t.description, visibility(t), t.members.length, counts[t.id], t.created || '']))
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
          <Select value={member} onChange={setMember} options={MEMBERSHIP} ariaLabel="Show" size="md" />
          <div className="spacer" />
          <Button size="md" onClick={exportCsv}>Export CSV</Button>
          <Button size="md" kind="primary" onClick={openNewTeam}>Create team</Button>
        </div>
        <DataTable stackOnNarrow label="Teams" className="org-table" minWidth={842} columns={columns} sort={sort} onSort={setSort}
          groups={[{ id: member, label: MEMBERSHIP.find(m => m.value === member).label, rows: shown,
            open: !closed, onToggle: () => setClosed(c => !c) }]}
          onRowClick={team => navigate('/team/' + team.id)} empty="No teams match." />
      </div>
    </Panel>
  )
}

/* ---------------- New team ---------------- */

function NewTeam({ close }) {
  const teams = useStore(s => s.teams)
  const people = useStore(s => s.people)
  const workspace = useStore(s => s.workspace)
  const me = useMe()
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  const [keyTouched, setKeyTouched] = useState(false)
  const [desc, setDesc] = useState('')
  const [access, setAccess] = useState('open')
  const [leadId, setLeadId] = useState(me.id)
  const [errors, setErrors] = useState({})
  const lead = people.find(p => p.id === leadId)

  const onName = v => { setName(v); if (!keyTouched) setKey(autoKey(v)); setErrors(e => ({ ...e, name: null, key: null })) }
  const create = () => {
    const e = {}
    if (!name.trim()) e.name = 'Name your team'
    else if (teams.some(t => t.name.toLowerCase() === name.trim().toLowerCase())) e.name = 'A team with this name exists'
    if (!/^[A-Z0-9]{2,5}$/.test(key)) e.key = '2 to 5 letters or numbers'
    else if (teams.some(t => t.key === key)) e.key = `${key} is taken`
    setErrors(e)
    if (Object.keys(e).length) return
    let id = slug(name), n = 2
    while (teams.some(t => t.id === id)) id = slug(name) + '-' + n++
    const members = [...new Set([me.id, leadId])]
    insert('teams', { id, name: name.trim(), key, icon: 'teamClient', description: desc.trim(), lead: leadId, members, joined: true, pinned: true, access, created: 'Today' })
    update(s => ({
      people: s.people.map(p => members.includes(p.id) ? { ...p, teams: [...new Set([...p.teams, id])] } : p),
      teamActivity: { ...s.teamActivity, [id]: [] },
    }))
    close()
    toast(`Created ${name.trim()}`, { action: 'Open', onAction: () => navigate('/team/' + id) })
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
      <div role="group" aria-label="Who can join">
        <Text size="xs" tone="heading">Who can join</Text>
        {[['open', 'members', `Anyone in ${workspace.name}`], ['invite', 'shield', 'Invite only']].map(([k, icon, label]) => (
          <button type="button" key={k} onClick={() => setAccess(k)} aria-pressed={access === k} className="org-access">
            <Icon name={icon} />{label}
            {access === k && <Icon name="checkSel" style={{ marginLeft: 'auto' }} />}
          </button>
        ))}
      </div>
      <Field label="Team lead" description={leadId === me.id ? 'You join when you create the team.' : `You and ${firstName(lead)} join when you create the team.`}>
        <Select variant="field" style={{ width: 240 }} width={240} value={leadId} onChange={setLeadId}
          options={people.map(p => ({ value: p.id, label: p.name, iconNode: <Avatar person={p} size={18} /> }))} />
      </Field>
    </FormDialog>
  )
}
export const openNewTeam = () => openDialog(c => <NewTeam close={c} />)

/* ---------------- Team home ---------------- */

export function TeamHome({ params, query }) {
  const team = useStore(s => s.teams.find(t => t.id === params.id && availableTeam(t)))
  const allowInvites = useStore(canInvite)
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)
  const projects = useProjects()
  const people = useStore(s => s.people)
  const automations = useStore(s => s.automations)
  const activity = useStore(s => s.teamActivity)
  const me = useMe()
  const wsName = useStore(s => s.workspace.name)
  const tab = ['documents', 'automations'].includes(query.tab) ? query.tab : 'overview'
  const members = usePopover(), add = usePopover(), menu = usePopover()
  const open = tab !== 'overview'

  if (!team) {
    return (
      <Panel title={<Crumbs items={[{ label: 'Teams', to: '/teams' }, { label: 'Not found' }]} />}>
        <OrgEmpty plain icon="teams" title="Team not found" text="It may have been deleted.">
          <Button kind="primary" onClick={() => navigate('/teams')}>Back to Teams</Button>
        </OrgEmpty>
      </Panel>
    )
  }
  const lead = people.find(p => p.id === team.lead)
  const feed = activity?.[team.id] || []
  const upcoming = issues.filter(i => i.team === team.id && i.due && !['done', 'canceled'].includes(i.status) && !i.parent).sort((a, b) => (a.dueSort || 99) - (b.dueSort || 99)).slice(0, 3)
  const docs = documents.filter(d => documentRole(d, me.id) && documentTeam(d, projects) === team.id)
  const pinned = docs.filter(d => d.pinned)
  const tprojects = projects.filter(p => p.team === team.id)
  const tautos = automations.filter(a => a.team === team.id)
  const nothing = !feed.length && !issues.some(i => i.team === team.id) && !docs.length && !tprojects.length && !tautos.length
  const setTab = t => navigate(`/team/${team.id}${t === 'overview' ? '' : '?tab=' + t}`, { replace: true })
  const togglePin = () => { patch('teams', team.id, { pinned: !team.pinned }); toast(team.pinned ? 'Removed from sidebar' : 'Pinned to sidebar') }
  const copy = () => copyWithToast(pageLink(), 'Link copied')

  return (
    <Panel className="oteam-panel"
      title={<>
        <Icon name={team.icon} style={{ color: 'var(--body)', marginRight: 3.5 }} />{team.name}
        <IconButton icon="star" label={team.pinned ? 'Unpin from sidebar' : 'Pin to sidebar'} size="sm" onClick={togglePin} />
        <IconButton ref={menu.ref} icon="more" label="Team options" size="sm" pressed={menu.open} onClick={menu.toggle} />
        {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} items={[
          { id: 'issues', label: 'Open issues', icon: 'issues', onSelect: () => navigate(`/team/${team.id}/issues`) },
          { id: 'pin', label: team.pinned ? 'Unpin from sidebar' : 'Pin to sidebar', icon: 'star', onSelect: togglePin },
          { id: 'join', label: team.joined ? 'Leave team' : 'Join team', icon: team.joined ? 'arrowLeft' : 'plus', onSelect: () => setMembership(team, me, !team.joined) },
          { id: 'link', label: 'Copy link', icon: 'link', onSelect: copy },
        ]} />}
      </>}
      actions={<IconButton icon="detailsTop" label="Copy link" onClick={copy} />}
      toolbar={<>
        <Tabs tabs={[{ id: 'overview', label: 'Overview' }, { id: 'documents', label: 'Documents' }, { id: 'automations', label: 'Automations' }]} value={tab} onChange={setTab} />
        <span className="panel-tool-group"><Button ref={add.ref} icon="plus" onClick={add.toggle}>Add</Button>
        <AgentButton onOpen={() => actions.askLegan?.(`What is happening in ${team.name}?`, { team: team.id })} /></span>
        {add.open && <Menu anchor={add.anchor} onClose={add.close} align="end" items={[
          { id: 'issue', label: 'New issue', icon: 'issues', shortcut: 'C', onSelect: () => actions.newIssue?.({ team: team.id }) },
          { id: 'doc', label: 'New document', icon: 'documents', onSelect: () => navigate('/document/new?team=' + team.id) },
          { id: 'project', label: 'New project', icon: 'projects', onSelect: () => actions.newProject({ team: team.id }) },
          { id: 'automation', label: 'New automation', icon: 'automations', onSelect: () => navigate('/automation/new?team=' + team.id) },
        ]} />}
      </>}>
      <div className="oteam">
        <div className="hero">
          <div style={{ height: 24 }}><Icon name={team.icon} size={24} style={{ color: 'var(--body)' }} /></div>
          <h1 style={{ fontSize: 24, fontWeight: 600, lineHeight: '29px', marginTop: 18, letterSpacing: '-.01em' }}>{team.name}</h1>
          <p style={{ fontSize: 14, fontWeight: 400, lineHeight: '17px', color: 'var(--muted)', marginTop: 9 }}>{team.description ? (/[.!?]$/.test(team.description) ? team.description : team.description + ` for ${wsName}.`) : 'No description yet.'}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 21, fontSize: 13, fontWeight: 500, color: 'var(--muted)' }}>
            <Stack ids={team.members.slice(0, 4)} />
            <button ref={members.ref} onClick={members.toggle} style={{ fontWeight: 500, color: 'var(--muted)' }}>{team.members.length} {team.members.length === 1 ? 'member' : 'members'}</button>
            {members.open && <Menu anchor={members.anchor} onClose={members.close} width={240} items={[
              ...team.members.map(id => { const p = people.find(x => x.id === id); return p && { id, label: p.name, iconNode: <Avatar person={p} size={16} />, trail: id === team.lead ? 'Lead' : undefined, onSelect: () => navigate('/person/' + id) } }).filter(Boolean),
              ...(allowInvites ? [{ separator: true },
                { id: 'invite', label: 'Invite people', icon: 'plus', onSelect: () => openInvite(team.id) }] : []),
            ]} />}
            {lead && <span>Lead {lead.name}</span>}
            <span>{team.key}</span>
          </div>
        </div>

        {tab === 'overview' && (nothing ? (
          <div className="oteam-empty">
            <OrgEmpty plain icon="issues" title={`No issues in ${team.name}`} text="Issues for this team show up here.">
              <Button kind="primary" kbd="C" onClick={() => actions.newIssue?.({ team: team.id })}>Create new issue</Button>
              <Button onClick={() => actions.askLegan?.(`Draft the first issue for ${team.name}`, { team: team.id })}>Ask Legan</Button>
            </OrgEmpty>
          </div>
        ) : (
          <div className="grid">
            <section>
              <div className="osec-h">Activity<span>This week</span></div>
              {feed.length === 0 && <div className="ohint">No activity yet.</div>}
              {feed.map(a => {
                const who = people.find(p => p.id === a.who)
                const name = (who?.name || 'Legan') + ' '
                return (
                  <a key={a.id} className="oact" href={'#' + (a.to || '/team/' + team.id)}>
                    <Avatar id={a.who} size={24} />
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <div className="tt">{name}{a.text}</div>
                      <div className="ss">{[a.sub, a.sub2, a.ref].filter(Boolean).join(', ')}</div>
                    </span>
                    <span className="tm">{a.time}</span>
                  </a>
                )
              })}
            </section>
            <section>
              <div className="osec-h">Coming up</div>
              {upcoming.length === 0 && <div className="ohint">Nothing is due.</div>}
              {upcoming.map(i => (
                <a key={i.id} className="ocoming" href={'#/issue/' + i.id}>
                  <StatusIcon status={i.status} />
                  <span style={{ flex: 1, minWidth: 0 }}><div className="tt">{i.title}</div><div className="ss">{i.id}, due {i.due}</div></span>
                  {i.assignee && <Avatar id={i.assignee} size={18} />}
                </a>
              ))}
              <div style={{ borderTop: '.5px solid var(--rule)', margin: '18px 0 32px' }} />
              <div className="osec-h" style={{ marginBottom: 14 }}>Pinned</div>
              {pinned.length === 0 && <div className="ohint">Nothing pinned.</div>}
              {pinned.map(d => (
                <a key={d.id} className="ocoming" href={'#/document/' + d.id} style={{ paddingBottom: 4 }}>
                  <Icon name="docRow" style={{ color: 'var(--muted)', marginTop: 1 }} />
                  <span><div className="tt">{d.title}</div><div className="ss">{d.revision ? `Revision ${d.revision}, ${d.updated}` : `Updated ${d.updated}`}</div></span>
                </a>
              ))}
              {tprojects.length > 0 && <>
                <div className="osec-h" style={{ margin: '24px 0 12px' }}>Projects</div>
                {tprojects.map(p => (
                  <a key={p.id} className="ocoming" href={'#/project/' + p.id} style={{ paddingBottom: 4 }}>
                    <Icon name="project" style={{ color: 'var(--muted)', marginTop: 1 }} />
                    <span style={{ flex: 1 }}><div className="tt">{p.name}</div><div className="ss">{p.health}, {p.progress}%{p.target ? `, target ${p.target}` : ''}</div></span>
                  </a>
                ))}
              </>}
            </section>
          </div>
        ))}

        {tab === 'documents' && (
          <div style={{ marginTop: 40, maxWidth: 760 }}>
            <div className="osec-h">Documents<span>{docs.length}</span></div>
            {docs.length === 0 && <div className="ohint">No documents yet.</div>}
            {docs.map(d => (
              <a key={d.id} className="oact" href={'#/document/' + d.id} style={{ alignItems: 'center' }}>
                <Icon name="docRow" style={{ color: 'var(--muted)' }} /><span className="tt">{d.title}</span>
                <span className="tm">{d.updated}</span>
              </a>
            ))}
          </div>
        )}
        {tab === 'automations' && (
          <div style={{ marginTop: 40, maxWidth: 760 }}>
            <div className="osec-h">Automations<span>{tautos.length}</span></div>
            {tautos.length === 0 && <div className="ohint">No automations yet.</div>}
            {tautos.map(a => (
              <a key={a.id} className="oact" href={'#/automation/' + a.id} style={{ alignItems: 'center' }}>
                <Icon name="orgAuto" style={{ color: 'var(--muted)' }} />
                <span><div className="tt">{a.name}{a.paused && <span className="opaused">Paused</span>}</div><div className="ss">{a.trigger}</div></span>
                <span className="tm">{a.lastRun}</span>
              </a>
            ))}
          </div>
        )}
      </div>
    </Panel>
  )
}
