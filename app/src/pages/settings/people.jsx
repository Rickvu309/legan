import { useMemo, useState } from 'react'
import { useStore, update, patch, insert, uid } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { Button, Icon, Avatar, EmptyState, LeganLogo, Dialog, openDialog, toast } from '../../design-system'
import { Page, Section, Card, Row, Select, SToggle, RowMenu, confirmDialog, logAudit, download, csvCell, me, AutoInput } from './kit.jsx'

const JOINED = { mv: 'Oct 2026', ln: 'Oct 2026', hp: 'Nov 2026', tn: 'Dec 2026', legan: 'Oct 2026' }
const TEAM_ICON = { mkt: 'teamMarketing', cl: 'teamClient', fin: 'finance', ops: 'teamOps' }
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`

function Search({ value, onChange, placeholder, icon = 'search16' }) {
  return (
    <label className="s-searchbox">
      <Icon name={icon} />
      <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} spellCheck={false} />
    </label>
  )
}

/* ---------- Members ---------- */

export function Members() {
  const people = useStore(s => s.people)
  const teams = useStore(s => s.teams)
  const agent = useStore(s => s.agent)
  const agentTeams = useStore(s => s.settings.agent.teams)
  const plan = useStore(s => s.settings.billing.plan)
  const [q, setQ] = useState('')
  const [role, setRole] = useState('All')
  const seats = plan === 'Free' ? 3 : plan === 'Business' ? 25 : 5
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
    logAudit('mv', `Changed ${p.name} to ${next}`)
    toast(`${p.name} is now ${next === 'Admin' ? 'an admin' : 'a member'}`)
  }
  const removeMember = p => confirmDialog({
    title: `Remove ${p.name}?`, confirm: 'Remove', danger: true,
    body: `${p.name} loses access to the workspace and its teams. Their issues stay in place.`,
    onConfirm: () => {
      update(s => ({ people: s.people.filter(x => x.id !== p.id), teams: s.teams.map(t => ({ ...t, members: t.members.filter(m => m !== p.id), lead: t.lead === p.id ? s.session.me : t.lead })) }))
      logAudit('mv', `Removed ${p.name} from the workspace`)
      toast(`${p.name} was removed`)
    },
  })
  const exportCsv = () => {
    const rows = [['Name', 'Email', 'Role', 'Teams', 'Joined'], ...list.map(p => [p.name, p.email, p.role, teamCount(p.id), p.joined ?? JOINED[p.id] ?? 'Jan 2027'])]
    download('members.csv', rows.map(r => r.map(csvCell).join(',')).join('\n'))
    toast('Exported members.csv')
  }
  const personMenu = p => [
    { id: 'access', label: 'View access', icon: 'user', onSelect: () => navigate('/settings/members/' + p.id) },
    { id: 'role', label: 'Change role', icon: 'edit', submenu: ['Admin', 'Member'].map(r => ({ id: r, label: r, checked: p.role === r, onSelect: () => changeRole(p, r) })) },
    { id: 'copy', label: 'Copy email', icon: 'copy', onSelect: () => { navigator.clipboard?.writeText(p.email); toast('Email copied') } },
    { separator: true },
    { id: 'remove', label: 'Remove from workspace', icon: 'trash', danger: true, disabled: p.id === me().id, onSelect: () => removeMember(p) },
  ]

  return (
    <Page wide title="Members">
      <div className="s-tools">
        <Search value={q} onChange={setQ} placeholder="Search by name or email" />
        <Select className="sm" value={role} options={['All', 'Admins', 'Members', 'Agents']} onChange={setRole} label="Filter by role" width={92} />
        <div className="grow" />
        <Button onClick={exportCsv}>Export CSV</Button>
        <Button kind="primary" onClick={() => navigate('/members?invite=1')} style={{ width: 60 }}>Invite</Button>
      </div>

      <div className="s-table s-members">
        <div className="s-th"><div>Name</div><div>Email</div><div>Role</div><div>Teams</div><div>Joined</div><div>Last seen</div></div>
        {list.length > 0 && <div className="s-gh"><span className="lbl">Active</span><span className="count">{list.length}</span></div>}
        {list.map(p => (
          <div key={p.id} className="s-tr gap" role="link" tabIndex={0} onClick={() => navigate('/settings/members/' + p.id)} onKeyDown={e => { if (e.key === 'Enter') navigate('/settings/members/' + p.id) }}>
            <div className="name" style={{ paddingLeft: 4, gap: 10 }}>
              <Avatar person={p} size={24} />
              <div style={{ minWidth: 0 }}>
                <div style={{ color: 'var(--body)', lineHeight: '16px' }}>{p.name}</div>
                <div className="sub">{p.username ?? p.email.split('@')[0]}</div>
              </div>
            </div>
            <div>{p.email}</div>
            <div>{p.role === 'Admin' ? <span className="s-chip">Admin</span> : p.role}</div>
            <div>{plural(teamCount(p.id), 'team')}</div>
            <div>{p.joined ?? JOINED[p.id] ?? 'Jan 2027'}</div>
            <div>{p.online ? <><span className="s-online" />Online</> : p.lastSeen}</div>
            <RowMenu label={`Actions for ${p.name}`} items={personMenu(p)} />
          </div>
        ))}
        {showAgent && <>
          <div className="s-gh"><span className="lbl">Agents</span><span className="count">1</span></div>
          <div className="s-tr gap" role="link" tabIndex={0} onClick={() => navigate('/settings/agents/legan')} onKeyDown={e => { if (e.key === 'Enter') navigate('/settings/agents/legan') }}>
            <div className="name" style={{ paddingLeft: 4, gap: 10 }}>
              <span style={{ width: 24, display: 'inline-flex' }}><LeganLogo size={24} /></span>
              <div>
                <div style={{ color: 'var(--body)', lineHeight: '16px' }}>{agent.name}</div>
                <div className="sub">{agent.handle}</div>
              </div>
            </div>
            <div />
            <div>Agent</div>
            <div>{plural(agentTeams.filter(id => teams.some(t => t.id === id && !t.archived)).length, 'team')}</div>
            <div>{JOINED.legan}</div>
            <div>Today</div>
            <RowMenu label="Actions for Legan" items={[{ id: 'setup', label: 'Open agent setup', icon: 'agent', onSelect: () => navigate('/settings/agents/legan') }]} />
          </div>
        </>}
        {list.length === 0 && !showAgent && <div className="s-empty">No members match “{q}”</div>}
        <div className="s-note" style={{ paddingTop: 28 }}>{people.length} of {seats} seats used</div>
      </div>
    </Page>
  )
}

/* ---------- Member access ---------- */

export function MemberAccess({ id }) {
  const person = useStore(s => s.people.find(p => p.id === id))
  const teams = useStore(s => s.teams)
  const teamMeta = useStore(s => s.teamMeta)
  const people = useStore(s => s.people)
  const [role, setRole] = useState(person?.role)
  const [on, setOn] = useState(() => new Set(person ? teams.filter(t => t.members.includes(person.id)).map(t => t.id) : []))
  if (!person) return <div style={{ height: '100%' }}><EmptyState title="Member not found" text="This person is no longer in the workspace."><Button kind="primary" onClick={() => navigate('/settings/members')}>Back to members</Button></EmptyState></div>
  const admins = people.filter(p => p.role === 'Admin').length

  const save = () => {
    if (person.role === 'Admin' && role !== 'Admin' && admins <= 1) { toast('A workspace needs at least one admin'); return }
    update(s => ({
      people: s.people.map(p => p.id === person.id ? { ...p, role, teams: [...on] } : p),
      teams: s.teams.map(t => on.has(t.id) ? (t.members.includes(person.id) ? t : { ...t, members: [...t.members, person.id] }) : { ...t, members: t.members.filter(m => m !== person.id) }),
    }))
    if (role !== person.role) logAudit('mv', `Changed ${person.name} to ${role}`)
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
      <Card>
        <Row label="Workspace role" help={role === 'Admin' ? 'Can manage members, billing and security.' : 'Can work in joined teams and review assigned drafts.'}>
          <Select value={role} options={['Admin', 'Member']} onChange={setRole} label="Workspace role" />
        </Row>
      </Card>
      <Section title="Teams" style={{ marginTop: 24.5 }} gap={8.5}>
        <Card>
          {teams.filter(t => !t.archived).map(t => {
            const priv = (teamMeta[t.id]?.visibility ?? 'Workspace') === 'Private'
            const count = t.members.length + (on.has(t.id) && !t.members.includes(person.id) ? 1 : 0) - (!on.has(t.id) && t.members.includes(person.id) ? 1 : 0)
            return (
              <Row key={t.id} label={t.name}
                help={priv ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Icon name="sSecurity" />Private <span style={{ margin: '0 3px' }}>·</span> Invitation required</span>
                  : <>Workspace <span style={{ margin: '0 5px' }}>·</span> {plural(count, 'member')}</>}>
                <SToggle checked={on.has(t.id)} onChange={() => flip(t.id)} label={`Member of ${t.name}`} />
              </Row>
            )
          })}
        </Card>
      </Section>
      <div className="s-actions" style={{ marginTop: 24 }}>
        <Button onClick={() => navigate('/settings/members')}>Cancel</Button>
        <Button kind="primary" onClick={save}>Save changes</Button>
      </div>
    </Page>
  )
}

/* ---------- Teams ---------- */

const metaOf = (t, teamMeta, issues) => ({
  visibility: teamMeta[t.id]?.visibility ?? 'Workspace',
  issues: teamMeta[t.id]?.issues ?? issues.filter(i => i.team === t.id).length,
  created: teamMeta[t.id]?.created ?? 'Jan 15',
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
    if (team) {
      patch('teams', team.id, { name: nm })
      toast('Team renamed'); close(); return
    }
    const k = (key || autoKey(nm)).toUpperCase()
    if (!/^[A-Z]{2,5}$/.test(k)) return setErr('Use 2 to 5 letters for the key')
    if (teams.some(t => t.key === k)) return setErr(`The key ${k} is already used`)
    const m = me()
    const id = uid('team')
    insert('teams', { id, name: nm, key: k, icon: 'teamClient', description: '', lead: m.id, members: [m.id], joined: true, pinned: false })
    update(s => ({ teamMeta: { ...s.teamMeta, [id]: { visibility: vis, issues: 0, created: 'Jan 15' } }, people: s.people.map(p => p.id === m.id ? { ...p, teams: [...(p.teams || []), id] } : p) }))
    logAudit(m.id, `Created the team ${nm}`)
    toast(`${nm} created`); close()
  }
  return (
    <Dialog onClose={close} width={460} title={team ? 'Rename team' : 'Create team'} className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={submit}>{team ? 'Save' : 'Create team'}</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Team name</div>
        <AutoInput className={'s-input' + (err && !name.trim() ? ' error' : '')} value={name} placeholder="Team name" aria-label="Team name"
          onChange={e => { setName(e.target.value); setErr(''); if (!touchedKey) setKey(autoKey(e.target.value)) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }} />
        {!team && <>
          <div className="fl">Key</div>
          <input className="s-input" value={key} placeholder="Key" aria-label="Team key" maxLength={5}
            onChange={e => { setKey(e.target.value.toUpperCase()); setTouchedKey(true); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }} />
          <div className="fl">Visibility</div>
          <Select value={vis} options={['Workspace', 'Private']} onChange={setVis} label="Visibility" width={160} />
        </>}
        {err && <div className="s-err" style={{ padding: '8px 0 0' }}>{err}</div>}
      </div>
    </Dialog>
  )
}

export function Teams() {
  const teams = useStore(s => s.teams)
  const people = useStore(s => s.people)
  const teamMeta = useStore(s => s.teamMeta)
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

  const setVis = (t, v) => { update(s => ({ teamMeta: { ...s.teamMeta, [t.id]: { ...(s.teamMeta[t.id] ?? metaOf(t, s.teamMeta, s.issues)), visibility: v } } })); toast(`${t.name} is now ${v.toLowerCase()}`) }
  const menu = t => {
    const m = metaOf(t, teamMeta, issues)
    return [
      { id: 'open', label: 'Open team', icon: 'arrowRight', onSelect: () => navigate('/team/' + t.id) },
      { id: 'rename', label: 'Rename', icon: 'edit', onSelect: () => openDialog(close => <TeamDialog close={close} team={t} />) },
      { id: 'vis', label: m.visibility === 'Private' ? 'Make visible to workspace' : 'Make private', icon: 'sSecurity', onSelect: () => setVis(t, m.visibility === 'Private' ? 'Workspace' : 'Private') },
      { separator: true },
      t.archived
        ? { id: 'restore', label: 'Restore team', icon: 'arrowLeft', onSelect: () => { patch('teams', t.id, { archived: false }); toast(`${t.name} restored`) } }
        : { id: 'archive', label: 'Archive team', icon: 'trash', danger: true, onSelect: () => confirmDialog({ title: `Archive ${t.name}?`, confirm: 'Archive', danger: true, body: 'The team leaves the sidebar and the team list. You can restore it from the Archived view.', onConfirm: () => { patch('teams', t.id, { archived: true, pinned: false }); logAudit('mv', `Archived the team ${t.name}`); toast(`${t.name} archived`) } }) },
    ]
  }
  const exportCsv = () => {
    const out = [['Name', 'Key', 'Visibility', 'Members', 'Issues', 'Created'], ...rows.map(t => { const m = metaOf(t, teamMeta, issues); return [t.name, t.key, m.visibility, t.members.length, m.issues, m.created] })]
    download('teams.csv', out.map(r => r.map(csvCell).join(',')).join('\n'))
    toast('Exported teams.csv')
  }

  return (
    <Page wide title="Teams">
      <div className="s-tools">
        <Search value={q} onChange={setQ} placeholder="Filter by name" />
        <Select className="sm" value={view} options={['Active', 'Archived', 'All']} onChange={setView} label="Show teams" width={92} />
        <div className="grow" />
        <Button onClick={exportCsv}>Export CSV</Button>
        <Button kind="primary" onClick={() => openDialog(close => <TeamDialog close={close} />)}>Create team</Button>
      </div>
      <div className="s-table s-teams">
        <div className="s-th">
          <div className="sortable" role="button" tabIndex={0} onClick={() => setDir(d => -d)} onKeyDown={e => { if (e.key === 'Enter') setDir(d => -d) }}>Name {dir === 1 ? '↓' : '↑'}</div>
          <div>Visibility</div><div>People</div><div>Members</div><div>Issues</div><div>Created</div>
        </div>
        {groups.map(([label, list]) => list.length > 0 || groups.length === 1 ? (
          <div key={label}>
            <div className="s-gh"><span className="lbl">{label}</span><span className="count">{list.length}</span></div>
            {list.map(t => {
              const m = metaOf(t, teamMeta, issues)
              return (
                <div key={t.id} className="s-tr" role="link" tabIndex={0} onClick={() => navigate('/team/' + t.id)} onKeyDown={e => { if (e.key === 'Enter') navigate('/team/' + t.id) }}>
                  <div className="name" style={{ paddingLeft: 7, gap: 9 }}>
                    <span style={{ width: 14, display: 'inline-flex', justifyContent: 'center', color: 'var(--muted)' }}><Icon name={TEAM_ICON[t.id] || 'teamClient'} /></span>
                    <span><span className="strong">{t.name}</span><span style={{ color: 'var(--caption)', marginLeft: 8 }}>{t.key}</span></span>
                  </div>
                  <div>{m.visibility}</div>
                  <div style={{ display: 'flex' }}>{people.filter(x => t.members.includes(x.id)).slice(0, 4).map(x => <span key={x.id} className="s-av"><Avatar person={x} size={18} /></span>)}</div>
                  <div>{t.members.length}</div>
                  <div>{m.issues}</div>
                  <div>{m.created}</div>
                  <RowMenu label={`Actions for ${t.name}`} items={menu(t)} />
                </div>
              )
            })}
          </div>
        ) : null)}
        {rows.length === 0 && <div className="s-empty">No teams match “{q}”</div>}
        <div className="s-note">Private teams are visible only to their members. Agents read a team’s items only when linked to the work.</div>
      </div>
    </Page>
  )
}
