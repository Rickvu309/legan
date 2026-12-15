import { useMemo, useState } from 'react'
import { Button, IconButton, Icon, Avatar, Tabs, StatusIcon, Kbd, Menu, Dialog, openDialog, toast, usePopover, Panel, Crumbs } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore, update, patch, insert, uid } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { OrgEmpty, Stack, useMe, firstName, useAutoFocus } from './common.jsx'
import { openInvite } from './Members.jsx'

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
          <button ref={p.ref} className="ojoined" aria-label={`Membership in ${team.name}`} onClick={p.toggle}><Icon name="orgJoined" size={10} />Joined</button>
          {p.open && <Menu anchor={p.anchor} onClose={p.close} items={[{ id: 'leave', label: 'Leave team', icon: 'arrowLeft', danger: true, onSelect: () => setMembership(team, me, false) }]} />}
        </>
      ) : (
        <button className="ojoined join" onClick={() => setMembership(team, me, true)}>Join</button>
      )}
    </span>
  )
}

/* ---------------- Teams list ---------------- */

const GRID = '244px 360px 120px 110px 170px 1fr'

export function Teams() {
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const people = useStore(s => s.people)
  const me = useMe()
  const [q, setQ] = useState('')
  const [member, setMember] = useState('any')
  const [order, setOrder] = useState('name')
  const filter = usePopover(), display = usePopover(), head = usePopover()

  const counts = useMemo(() => Object.fromEntries(teams.map(t => [t.id, projects.filter(p => p.team === t.id).length])), [teams, projects])
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return teams
      .filter(x => (member === 'any' || (member === 'joined') === !!x.joined) && (!t || x.name.toLowerCase().includes(t) || x.key.toLowerCase().includes(t) || (x.description || '').toLowerCase().includes(t)))
      .sort((a, b) => order === 'members' ? b.members.length - a.members.length : order === 'projects' ? counts[b.id] - counts[a.id] : 0)
  }, [teams, q, member, order, counts])

  const tools = (
    <>
      <label className="otbl-tools-search">
        <Icon name="search" size={12} />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find teams…" aria-label="Find teams" />
      </label>
      <IconButton ref={filter.ref} icon="filter" label="Filter" kind="secondary" pressed={filter.open || member !== 'any'} onClick={filter.toggle} />
      <IconButton ref={display.ref} icon="display" label="Display" kind="secondary" pressed={display.open} onClick={display.toggle} />
      {filter.open && <Menu anchor={filter.anchor} onClose={filter.close} align="end" items={[
        { header: 'Membership' },
        { id: 'any', label: 'Any', checked: member === 'any', onSelect: () => setMember('any') },
        { id: 'joined', label: 'Joined', checked: member === 'joined', onSelect: () => setMember('joined') },
        { id: 'not', label: 'Not joined', checked: member === 'not', onSelect: () => setMember('not') },
      ]} />}
      {display.open && <Menu anchor={display.anchor} onClose={display.close} align="end" items={[
        { header: 'Order by' },
        { id: 'name', label: 'Created', checked: order === 'name', onSelect: () => setOrder('name') },
        { id: 'members', label: 'Members', checked: order === 'members', onSelect: () => setOrder('members') },
        { id: 'projects', label: 'Projects', checked: order === 'projects', onSelect: () => setOrder('projects') },
      ]} />}
    </>
  )

  return (
    <Panel
      title={<>Teams
        <IconButton ref={head.ref} icon="more" label="Team options" size="sm" pressed={head.open} onClick={head.toggle} />
        {head.open && <Menu anchor={head.anchor} onClose={head.close} items={[
          { id: 'new', label: 'New team', icon: 'plus', onSelect: openNewTeam },
          { id: 'members', label: 'Members', icon: 'members', onSelect: () => navigate('/members') },
        ]} />}
      </>}
      actions={<Button kind="ghost" icon="plus" onClick={openNewTeam}>New team</Button>}
      toolbar={tools}>
      <div role="table" aria-label="Teams">
        <div className="otbl-head" role="row" style={{ gridTemplateColumns: GRID, padding: '0 20px', height: 33, borderBottom: 0, alignItems: 'start', paddingTop: 14 }}>
          <span>Name</span><span>Description</span><span>Membership</span><span>Members</span><span>Lead</span><span>Projects</span>
        </div>
        {shown.map(t => {
          const lead = people.find(p => p.id === t.lead)
          return (
            <div key={t.id} className="otbl-row" role="row" tabIndex={0} style={{ gridTemplateColumns: GRID, padding: '0 20px', height: 48 }} onClick={() => navigate('/team/' + t.id)} onKeyDown={e => { if (e.key === 'Enter') navigate('/team/' + t.id) }}>
              <span className="cell" style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                <span style={{ width: 14, display: 'inline-flex', justifyContent: 'center', marginLeft: 1 }}><Icon name={t.icon} style={{ color: 'var(--muted)' }} /></span>
                <span className="name" style={{ fontWeight: 500 }}>{t.name}</span><span style={{ color: 'var(--caption)', marginLeft: 6 }}>{t.key}</span>
              </span>
              <span className="cell muted">{t.description}</span>
              <span><MembershipPill team={t} me={me} /></span>
              <span><Stack ids={t.members.slice(0, 4)} /></span>
              <span className="cell" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{lead && <><Avatar person={lead} size={18} />{lead.name}</>}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Icon name="project" style={{ color: 'var(--muted)' }} />{counts[t.id]}</span>
            </div>
          )
        })}
        {shown.length === 0 && <div style={{ padding: '32px 20px', fontSize: 13, color: 'var(--muted)' }}>No teams match.</div>}
      </div>
    </Panel>
  )
}

/* ---------------- New team ---------------- */

function NewTeam({ close }) {
  const focus = useAutoFocus()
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
  const leadMenu = usePopover()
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
    insert('teams', { id, name: name.trim(), key, icon: 'teamClient', description: desc.trim(), lead: leadId, members, joined: true, pinned: true, access })
    update(s => ({
      people: s.people.map(p => members.includes(p.id) ? { ...p, teams: [...new Set([...p.teams, id])] } : p),
      teamActivity: { ...s.teamActivity, [id]: [] },
    }))
    close()
    toast(`Created ${name.trim()}`, { action: 'Open', onAction: () => navigate('/team/' + id) })
  }
  return (
    <Dialog onClose={close} width={516} top={165} label="New team">
      <form className="odialog" onSubmit={ev => { ev.preventDefault(); create() }} style={{ padding: '24px 24px 0' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 24 }}>
          <h2 style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-.005em' }}>New team</h2>
          <button type="button" className="icon-btn sm" aria-label="Close" onClick={close}><Icon name="close" /></button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '300px 152px', columnGap: 16, marginTop: 20 }}>
          <div>
            <label className="olabel" htmlFor="team-name">Team name</label>
            <input id="team-name" ref={focus} className={'ofield' + (errors.name ? ' err' : '')} value={name} onChange={e => onName(e.target.value)} />
          </div>
          <div>
            <label className="olabel" htmlFor="team-key">Identifier</label>
            <input id="team-key" className={'ofield' + (errors.key ? ' err' : '')} value={key} onChange={e => { setKeyTouched(true); setKey(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5)); setErrors(x => ({ ...x, key: null })) }} />
          </div>
          {(errors.name || errors.key) && <><div className="operr" style={{ marginTop: 0 }}>{errors.name}</div><div className="operr" style={{ marginTop: 0 }}>{errors.key}</div></>}
        </div>
        <label className="olabel" htmlFor="team-desc" style={{ marginTop: 22 }}>Description</label>
        <input id="team-desc" className="ofield" value={desc} onChange={e => setDesc(e.target.value)} />

        <div className="olabel" style={{ marginTop: 22 }}>Who can join</div>
        <div style={{ margin: '0 -8px' }}>
          {[['open', 'members', `Anyone in ${workspace.name}`], ['invite', 'shield', 'Invite only']].map(([k, icon, label]) => (
            <button type="button" key={k} onClick={() => setAccess(k)} aria-pressed={access === k}
              style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%', height: 35, padding: '0 16px 0 9px', borderRadius: 8, fontSize: 13, fontWeight: 500, color: 'var(--body)', background: access === k ? 'var(--selected)' : 'transparent' }}>
              <Icon name={icon} style={{ color: 'var(--muted)', width: 14 }} />{label}
              {access === k && <Icon name="checkSel" style={{ marginLeft: 'auto', color: 'var(--heading)' }} />}
            </button>
          ))}
        </div>

        <div className="olabel" style={{ marginTop: 16 }}>Team lead</div>
        <button type="button" ref={leadMenu.ref} className="oselect" style={{ width: 240, borderRadius: 8 }} onClick={leadMenu.toggle}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><Avatar person={lead} size={18} />{lead?.name}</span><Icon name="selectCaret" />
        </button>
        {leadMenu.open && <Menu anchor={leadMenu.anchor} onClose={leadMenu.close} width={240} items={people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: p.id === leadId, onSelect: () => setLeadId(p.id) }))} />}
        <p style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)', marginTop: 22, paddingBottom: 20 }}>
          {leadId === me.id ? 'You join when you create the team.' : `You and ${firstName(lead)} join when you create the team.`}
        </p>
      </form>
      <div style={{ borderTop: '.5px solid var(--rule)', padding: '16px 24px 18px', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind="primary" onClick={create}>Create team</Button>
      </div>
    </Dialog>
  )
}
export const openNewTeam = () => openDialog(c => <NewTeam close={c} />)

/* ---------------- Team home ---------------- */

function teamDocs(documents, projects, team) {
  return documents.filter(d => d.team === team.id || projects.find(p => p.id === d.project)?.team === team.id)
}

export function TeamHome({ params, query }) {
  const team = useStore(s => s.teams.find(t => t.id === params.id))
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)
  const projects = useStore(s => s.projects)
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
  const upcoming = issues.filter(i => i.team === team.id && !['done', 'canceled'].includes(i.status) && !i.parent).sort((a, b) => (a.dueSort || 99) - (b.dueSort || 99)).slice(0, 3)
  const docs = teamDocs(documents, projects, team)
  const pinned = docs.filter(d => d.pinned)
  const tprojects = projects.filter(p => p.team === team.id)
  const tautos = automations.filter(a => a.team === team.id)
  const nothing = feed.length === 0 && upcoming.length === 0 && pinned.length === 0 && tprojects.length === 0
  const setTab = t => navigate(`/team/${team.id}${t === 'overview' ? '' : '?tab=' + t}`, { replace: true })
  const togglePin = () => { patch('teams', team.id, { pinned: !team.pinned }); toast(team.pinned ? 'Removed from sidebar' : 'Pinned to sidebar') }
  const copy = () => { try { navigator.clipboard?.writeText(location.origin + '/#/team/' + team.id) } catch { /* clipboard unavailable */ } toast('Link copied') }

  return (
    <Panel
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
        <div className="spacer" />
        <span style={{ display: 'flex', gap: 2, marginRight: -5 }}><Button ref={add.ref} icon="plus" onClick={add.toggle}>Add</Button>
        <Button onClick={() => actions.askLegan?.(`What is happening in ${team.name}?`, { team: team.id })}>Ask Legan</Button></span>
        {add.open && <Menu anchor={add.anchor} onClose={add.close} align="end" items={[
          { id: 'issue', label: 'New issue', icon: 'issues', shortcut: 'C', onSelect: () => actions.newIssue?.({ team: team.id }) },
          { id: 'doc', label: 'New document', icon: 'documents', onSelect: () => navigate('/document/new') },
          { id: 'project', label: 'New project', icon: 'projects', onSelect: () => navigate('/projects') },
        ]} />}
      </>}>
      <div className="oteam">
        <div className="hero">
          <div style={{ height: 24 }}><Icon name={team.icon} size={24} style={{ color: 'var(--body)' }} /></div>
          <h1 style={{ fontSize: 24, fontWeight: 600, lineHeight: '29px', marginTop: 18, letterSpacing: '-.01em' }}>{team.name}</h1>
          <p style={{ fontSize: 14, fontWeight: 400, lineHeight: '17px', color: 'var(--muted)', marginTop: 9 }}>{team.description ? (/[.!?]$/.test(team.description) ? team.description : team.description + ` for ${wsName}.`) : 'No description yet.'}</p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 21, fontSize: 13, fontWeight: 500, color: 'var(--muted)' }}>
            <Stack ids={team.members.slice(0, 4)} />
            <button ref={members.ref} onClick={members.toggle} style={{ fontWeight: 500, color: 'var(--muted)' }}>{team.members.length} {team.members.length === 1 ? 'member' : 'members'}</button>
            {members.open && <Menu anchor={members.anchor} onClose={members.close} width={240} items={[
              ...team.members.map(id => { const p = people.find(x => x.id === id); return p && { id, label: p.name, iconNode: <Avatar person={p} size={16} />, trail: id === team.lead ? 'Lead' : undefined, onSelect: () => navigate('/person/' + id) } }).filter(Boolean),
              { separator: true },
              { id: 'invite', label: 'Invite people', icon: 'plus', onSelect: openInvite },
            ]} />}
            {lead && <><span>·</span><span>Lead {lead.name}</span></>}
            <span>·</span><span>{team.key}</span>
          </div>
        </div>

        {tab === 'overview' && (nothing ? (
          <div style={{ height: 300, margin: '20px -24px 0 -57px' }}>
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
                      <div className="ss">{[a.sub, a.sub2, a.ref].filter(Boolean).join('  ·  ')}</div>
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
                  <span style={{ flex: 1, minWidth: 0 }}><div className="tt">{i.title}</div><div className="ss">{i.id}  ·  {i.due}</div></span>
                  {i.assignee && <Avatar id={i.assignee} size={18} />}
                </a>
              ))}
              <div style={{ borderTop: '.5px solid var(--rule)', margin: '18px 0 32px' }} />
              <div className="osec-h" style={{ marginBottom: 14 }}>Pinned</div>
              {pinned.length === 0 && <div className="ohint">Nothing pinned.</div>}
              {pinned.map(d => (
                <a key={d.id} className="ocoming" href={'#/document/' + d.id} style={{ paddingBottom: 4 }}>
                  <Icon name="docRow" style={{ color: 'var(--muted)', marginTop: 1 }} />
                  <span><div className="tt">{d.title}</div><div className="ss">{d.revision ? `Revision ${d.revision}  ·  ${d.updated}` : `Updated ${d.updated}`}</div></span>
                </a>
              ))}
              {tprojects.length > 0 && <>
                <div className="osec-h" style={{ margin: '24px 0 12px' }}>Projects</div>
                {tprojects.map(p => (
                  <a key={p.id} className="ocoming" href={'#/project/' + p.id} style={{ paddingBottom: 4 }}>
                    <Icon name="project" style={{ color: 'var(--muted)', marginTop: 1 }} />
                    <span style={{ flex: 1 }}><div className="tt">{p.name}</div><div className="ss">{p.health}  ·  {p.progress}%{p.target ? `  ·  Target ${p.target}` : ''}</div></span>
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
