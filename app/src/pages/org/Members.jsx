import { useEffect, useMemo, useState } from 'react'
import { Button, IconButton, Icon, Avatar, LeganLogo, Tabs, Checkbox, StatusIcon, statusLabel, Menu, Dialog, openDialog, toast, usePopover, Panel, Crumbs } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore, update, patch, insert, remove, uid } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { OrgEmpty, firstName, useMe, useAutoFocus } from './common.jsx'

const ROLES = ['Admin', 'Member', 'Guest']
const emailRe = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/

const nameFromEmail = email => {
  const part = email.split('@')[0].split(/[._-]+/).filter(Boolean)
  const cap = w => w.charAt(0).toUpperCase() + w.slice(1)
  return { first: cap(part[0] || email), initials: ((part[0]?.[0] || '') + (part[1]?.[0] || part[0]?.[1] || '')).toUpperCase() }
}
const joinAnd = list => list.length <= 1 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]
const inviteAvatar = email => ({ id: email, name: email, initials: nameFromEmail(email).initials, color: '#6B6B6E' })

function keysOf(person, teams) {
  return person.teams.map(id => teams.find(t => t.id === id)?.key).filter(Boolean).join(', ')
}

/* ---------------- Members table ---------------- */

const COLS = [['name', 'Name'], ['title', 'Title'], ['teams', 'Teams'], ['role', 'Role'], ['time', 'Local time'], ['seen', 'Last seen']]
const GRID = '334px 200px 180px 100px 140px 1fr'
const SEEN = { Online: 0, 'Today': 0, '2 hours ago': 1, Yesterday: 2 }

export function Members({ query = {} }) {
  useEffect(() => {
    if (query.invite) { navigate('/members', { replace: true }); openInvite() }
  }, [query.invite])
  const people = useStore(s => s.people)
  const agent = useStore(s => s.agent)
  const teams = useStore(s => s.teams)
  const invites = useStore(s => s.invites)
  const me = useMe()
  const [q, setQ] = useState('')
  const [sort, setSort] = useState({ by: 'name', dir: 1 })
  const [role, setRole] = useState('all')
  const filter = usePopover()
  const display = usePopover()

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase()
    const val = p => ({ name: p.name, title: p.title || '', teams: keysOf(p, teams), role: p.role, time: p.localTime || '', seen: SEEN[p.lastSeen] ?? 5 })[sort.by]
    const list = people
      .filter(p => (role === 'all' || p.role === role) && (!t || p.name.toLowerCase().includes(t) || p.email.toLowerCase().includes(t) || (p.title || '').toLowerCase().includes(t)))
      .sort((a, b) => { const x = val(a), y = val(b); return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.dir })
    return list
  }, [people, teams, q, sort, role])
  const pending = useMemo(() => invites.filter(i => (role === 'all' || i.role === role) && (!q.trim() || i.email.toLowerCase().includes(q.trim().toLowerCase()))), [invites, q, role])
  const showAgent = role === 'all' || role === 'Agent'
  const agentMatches = showAgent && (!q.trim() || 'legan agent'.includes(q.trim().toLowerCase()))

  const head = key => setSort(s => s.by === key ? { by: key, dir: -s.dir } : { by: key, dir: 1 })

  const tools = (
    <>
      <label className="otbl-tools-search">
        <Icon name="search" size={12} />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find people…" aria-label="Find people" />
      </label>
      <IconButton ref={filter.ref} icon="filter" label="Filter" kind="secondary" pressed={filter.open || role !== 'all'} onClick={filter.toggle} />
      <IconButton ref={display.ref} icon="display" label="Display" kind="secondary" pressed={display.open} onClick={display.toggle} />
      {filter.open && <Menu anchor={filter.anchor} onClose={filter.close} align="end" items={[
        { header: 'Role' },
        ...['all', 'Admin', 'Member', 'Guest', 'Agent'].map(r => ({ id: r, label: r === 'all' ? 'Any role' : r, checked: role === r, onSelect: () => setRole(r) })),
      ]} />}
      {display.open && <Menu anchor={display.anchor} onClose={display.close} align="end" items={[
        { header: 'Order by' },
        ...COLS.map(([k, l]) => ({ id: k, label: l, checked: sort.by === k, onSelect: () => setSort({ by: k, dir: 1 }) })),
      ]} />}
    </>
  )

  const roleMenu = (p, anchor, onClose) => (
    <Menu anchor={anchor} onClose={onClose} items={ROLES.map(r => ({
      id: r, label: r, checked: p.role === r,
      onSelect: () => {
        if (p.role === r) return
        if (p.role === 'Admin' && people.filter(x => x.role === 'Admin').length === 1) { toast('Keep at least one admin'); return }
        patch('people', p.id, { role: r })
        toast(`${p.name} is now ${r === 'Admin' ? 'an' : 'a'} ${r.toLowerCase()}`)
      },
    }))} />
  )

  return (
    <Panel title="Members" actions={<Button kind="ghost" icon="plus" onClick={() => openInvite()}>Invite people</Button>} toolbar={tools}>
      <div role="table" aria-label="Members">
        <div className="otbl-head" role="row" style={{ gridTemplateColumns: GRID, padding: '13px 20px 0', alignItems: 'start', height: 30 }}>
          {COLS.map(([k, l]) => <button key={k} onClick={() => head(k)} aria-label={`Sort by ${l}`}>{l}{sort.by === k && !(k === 'name' && sort.dir === 1) && <Icon name={sort.dir === 1 ? 'caretDown' : 'caretDown'} style={{ transform: sort.dir === 1 ? 'none' : 'rotate(180deg)', color: 'var(--status)' }} />}</button>)}
        </div>
        {agentMatches && (
          <div className="otbl-row" role="row" tabIndex={0} style={{ gridTemplateColumns: GRID, padding: '0 20px', height: 50 }} onClick={() => navigate('/agent')} onKeyDown={e => { if (e.key === 'Enter') navigate('/agent') }}>
            <span className="cell" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <LeganLogo size={24} />
              <span><div style={{ fontWeight: 500 }}>{agent.name}</div><div className="muted" style={{ fontSize: 12, marginTop: 1 }}>{agent.handle}</div></span>
            </span>
            <span className="cell">Agent <span style={{ margin: '0 9px' }}>·</span> drafts only</span>
            <span className="cell" style={{ display: 'flex', alignItems: 'center', gap: 9 }}><Icon name="teams" />{keysOf(agent, teams)}</span>
            <span className="cell muted">Agent</span>
            <span className="cell muted">—</span>
            <span className="cell muted">Today</span>
          </div>
        )}
        {rows.map(p => (
          <MemberRow key={p.id} p={p} teams={teams} onOpen={() => navigate('/person/' + p.id)} roleMenu={roleMenu} editable={me.role === 'Admin'} />
        ))}
        {pending.map(i => (
          <div key={i.id} className="otbl-row" role="row" tabIndex={0} style={{ gridTemplateColumns: GRID, padding: '0 20px', height: 50 }} onClick={() => navigate('/invitation/' + i.id)} onKeyDown={e => { if (e.key === 'Enter') navigate('/invitation/' + i.id) }}>
            <span className="cell" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Avatar person={inviteAvatar(i.email)} size={24} />
              <span><div style={{ fontWeight: 500 }}>{nameFromEmail(i.email).first}</div><div className="muted" style={{ fontSize: 12, marginTop: 1 }}>{i.email}</div></span>
            </span>
            <span className="cell muted">—</span>
            <span className="cell" style={{ display: 'flex', alignItems: 'center', gap: 9 }}><Icon name="teams" />{i.teams.map(id => teams.find(t => t.id === id)?.key).filter(Boolean).join(', ') || '—'}</span>
            <span className="cell muted">{i.role}</span>
            <span className="cell muted">—</span>
            <span className="cell"><span className="opill">Pending</span></span>
          </div>
        ))}
        {rows.length === 0 && pending.length === 0 && !agentMatches && <div style={{ padding: '32px 20px', fontSize: 13, color: 'var(--muted)' }}>No people match.</div>}
        <a href="#/settings/members" style={{ display: 'inline-block', margin: '23px 20px 0', fontSize: 12, fontWeight: 500, color: 'var(--muted)' }}>Open member settings</a>
      </div>
    </Panel>
  )
}

function MemberRow({ p, teams, onOpen, roleMenu, editable }) {
  const pop = usePopover()
  return (
    <div className="otbl-row" role="row" tabIndex={0} style={{ gridTemplateColumns: GRID, padding: '0 20px', height: 50 }} onClick={onOpen} onKeyDown={e => { if (e.key === 'Enter') onOpen() }}>
      <span className="cell" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Avatar person={p} size={24} />
        <span><div style={{ fontWeight: 500 }}>{p.name}</div><div className="muted" style={{ fontSize: 12, marginTop: 1 }}>{p.email}</div></span>
      </span>
      <span className="cell">{p.title}</span>
      <span className="cell" style={{ display: 'flex', alignItems: 'center', gap: 9 }}><Icon name="teams" />{keysOf(p, teams)}</span>
      <span className="cell" onClick={e => e.stopPropagation()}>
        <button ref={pop.ref} aria-label={`Change role for ${p.name}`} disabled={!editable} onClick={pop.toggle}
          className={p.role === 'Admin' ? 'opill' : ''} style={p.role === 'Admin' ? { cursor: editable ? 'pointer' : 'default' } : { color: 'var(--muted)', fontSize: 13, cursor: editable ? 'pointer' : 'default' }}>
          {p.role}
        </button>
        {pop.open && roleMenu(p, pop.anchor, pop.close)}
      </span>
      <span className="cell muted">{p.localTime}</span>
      <span className="cell muted" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {p.online ? <><Icon name="orgDot" style={{ color: 'var(--body)', marginLeft: 0 }} />Online</> : p.lastSeen}
      </span>
    </div>
  )
}

/* ---------------- Person ---------------- */

export function Person({ params }) {
  const p = useStore(s => s.people.find(x => x.id === params.id))
  const people = useStore(s => s.people)
  const teams = useStore(s => s.teams)
  const issues = useStore(s => s.issues)
  const activity = useStore(s => s.activity)
  const automations = useStore(s => s.automations)
  const meta = useStore(s => s.orgPeople)
  const [tab, setTab] = useState('assigned')
  const menu = usePopover()
  const roleMenu = usePopover()
  const me = useMe()

  useEffect(() => { if (params.id === 'legan') navigate('/agent', { replace: true }) }, [params.id])
  if (params.id === 'legan') return null
  if (!p) {
    return (
      <Panel title={<Crumbs items={[{ label: 'Members', to: '/members' }, { label: 'Not found' }]} />}>
        <OrgEmpty plain icon="members" title="Person not found" text="They may have left the workspace.">
          <Button kind="primary" onClick={() => navigate('/members')}>Back to Members</Button>
        </OrgEmpty>
      </Panel>
    )
  }
  const info = meta?.[p.id] || {}
  const manager = people.find(x => x.id === info.reportsTo)
  const mine = teams.filter(t => t.members.includes(p.id))
  const list = tab === 'created' ? issues.filter(i => i.creator === p.id) : issues.filter(i => i.assignee === p.id)
  const groups = ['in-progress', 'in-review', 'todo', 'backlog', 'done', 'canceled'].map(s => ({ id: s, items: list.filter(i => i.status === s && !i.parent) })).filter(g => g.items.length)
  const feed = Object.entries(activity).flatMap(([issueId, a]) => a.filter(x => x.who === p.id).map(x => ({ ...x, issueId })))
  const reviews = automations.filter(a => a.reviewer === p.id)
  const copy = () => { try { navigator.clipboard?.writeText(p.email) } catch { /* clipboard unavailable */ } toast('Email copied') }

  return (
    <Panel
      title={<Crumbs items={[{ label: 'Members', to: '/members' }, { label: p.name }]} />}
      actions={<>
        <IconButton icon="detailsTop" label="Copy link" onClick={() => { try { navigator.clipboard?.writeText(location.href) } catch { /* clipboard unavailable */ } toast('Link copied') }} />
        <IconButton ref={menu.ref} icon="more" label="More" pressed={menu.open} onClick={menu.toggle} />
        {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" items={[
          { id: 'assign', label: 'Assign an issue', icon: 'user', onSelect: () => actions.newIssue?.({ assignee: p.id }) },
          { id: 'mail', label: 'Copy email', icon: 'mail', onSelect: copy },
          { id: 'ask', label: 'Ask Legan about ' + firstName(p), icon: 'agent', onSelect: () => actions.askLegan?.(`What is ${p.name} working on?`) },
        ]} />}
      </>}>
      <div className="operson">
        <div style={{ overflow: 'auto', padding: '52px 60px 60px 70px' }}>
          <Avatar person={p} size={32} />
          <h1 style={{ fontSize: 24, fontWeight: 600, lineHeight: '29px', marginTop: 18, letterSpacing: '-.01em' }}>{p.name}</h1>
          <div style={{ fontSize: 14, fontWeight: 400, lineHeight: '17px', color: 'var(--muted)', marginTop: 7 }}>{p.title}<span style={{ margin: '0 12px' }}>·</span>{p.email}</div>
          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)', marginTop: 15, display: 'flex', alignItems: 'center', height: 16 }}>
            <Icon name="orgDot" style={{ color: p.online ? 'var(--body)' : 'var(--status)', marginRight: 8 }} />{p.online ? 'Online' : `Last seen ${p.lastSeen.toLowerCase()}`}
            <span style={{ margin: '0 12px' }}>·</span>{p.localTime} in Ho Chi Minh City
          </div>
          <div style={{ display: 'flex', gap: 20, marginTop: 24 }}>
            <Button style={{ width: 114 }} onClick={() => actions.newIssue?.({ assignee: p.id })}>Assign an issue</Button>
            <Button kind="ghost" onClick={copy}>Copy email</Button>
          </div>
          <div style={{ marginTop: 36 }}>
            <Tabs tabs={[{ id: 'assigned', label: 'Assigned' }, { id: 'created', label: 'Created' }, { id: 'activity', label: 'Activity' }]} value={tab} onChange={setTab} />
          </div>

          <div style={{ marginTop: 16, marginLeft: -6 }}>
            {tab !== 'activity' && groups.length === 0 && <div style={{ fontSize: 13, color: 'var(--muted)', padding: '24px 6px' }}>{tab === 'created' ? `${firstName(p)} has not created any issues.` : `Nothing is assigned to ${firstName(p)}.`}</div>}
            {tab !== 'activity' && groups.map((g, gi) => (
              <div key={g.id} style={{ marginTop: gi ? 12 : 0 }}>
                <div className="opgh">
                  <Icon name="caretDown" style={{ color: 'var(--status)', width: 5.4, marginRight: 19 }} />
                  <StatusIcon status={g.id} /><span style={{ marginLeft: 9, fontWeight: 500 }}>{statusLabel(g.id)}</span><span className="count" style={{ marginLeft: 8, color: 'var(--caption)' }}>{g.items.length}</span>
                  <button className="icon-btn sm" style={{ marginLeft: 'auto', marginRight: -4 }} aria-label={`New ${statusLabel(g.id)} issue`} onClick={() => actions.newIssue?.({ status: g.id, assignee: p.id })}><Icon name="plus" /></button>
                </div>
                {g.items.map(i => (
                  <a key={i.id} href={'#/issue/' + i.id} className="oprow">
                    <Icon name="more" size={14} style={{ color: 'var(--status)' }} />
                    <span className="id">{i.id}</span>
                    <span style={{ marginLeft: 10, display: 'inline-flex' }}><StatusIcon status={i.status} /></span>
                    <span className="title">{i.title}</span>
                    <span className="lab">{i.labels?.[0] && <span className="chip"><LabelText id={i.labels[0]} /></span>}</span>
                    {i.assignee && <Avatar id={i.assignee} size={18} />}
                    <span className="dt">{i.due}</span>
                  </a>
                ))}
              </div>
            ))}
            {tab === 'activity' && (feed.length === 0
              ? <div style={{ fontSize: 13, color: 'var(--muted)', padding: '24px 6px' }}>No recent activity.</div>
              : feed.map(f => (
                <a key={f.id} href={'#/issue/' + f.issueId} className="oprow" style={{ paddingLeft: 12 }}>
                  <Avatar id={f.who} size={18} /><span className="title" style={{ width: 'auto', flex: 1 }}>{f.text}</span><span className="id" style={{ width: 'auto' }}>{f.issueId}</span><span className="dt">{f.time}</span>
                </a>)))}
          </div>

          {reviews.length > 0 && (
            <div style={{ marginTop: 40 }}>
              <h2 style={{ fontSize: 15, fontWeight: 600, lineHeight: '19px' }}>Reviews for {firstName(p)}</h2>
              {reviews.map(a => (
                <a key={a.id} href={'#/automation/' + a.id} style={{ display: 'flex', gap: 11, marginTop: 17 }}>
                  <Icon name="orgAuto" style={{ marginTop: 3, color: 'var(--muted)' }} />
                  <span>
                    <span style={{ display: 'block', fontSize: 13, fontWeight: 500 }}>{a.name}{a.paused && <span className="opaused">Paused</span>}</span>
                    <span style={{ display: 'block', fontSize: 13, fontWeight: 400, color: 'var(--muted)', marginTop: 5 }}>Legan drafts it {a.frequency === 'Weekly' ? 'every Monday' : a.trigger.toLowerCase()}. {firstName(p)} approves before anyone receives it.</span>
                  </span>
                </a>
              ))}
            </div>
          )}
        </div>
        <aside>
          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)', height: 20, marginBottom: 8 }}>Details</div>
          <div className="ofact"><span className="k">Role</span>
            <span>
              <button ref={roleMenu.ref} disabled={me.role !== 'Admin'} onClick={roleMenu.toggle} style={{ fontWeight: 500, cursor: me.role === 'Admin' ? 'pointer' : 'default' }}>{p.role}</button>
              {roleMenu.open && <Menu anchor={roleMenu.anchor} onClose={roleMenu.close} items={ROLES.map(r => ({ id: r, label: r, checked: p.role === r, onSelect: () => {
                if (p.role === 'Admin' && people.filter(x => x.role === 'Admin').length === 1 && r !== 'Admin') { toast('Keep at least one admin'); return }
                patch('people', p.id, { role: r }); toast(`${p.name} is now ${r === 'Admin' ? 'an' : 'a'} ${r.toLowerCase()}`)
              } }))} />}
            </span>
          </div>
          <div className="ofact"><span className="k">Joined</span><span>{info.joined || 'Oct 2026'}</span></div>
          <div className="ofact"><span className="k">Reports to</span><span>{manager ? <a href={'#/person/' + manager.id}>{manager.name}</a> : '—'}</span></div>
          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)', marginTop: 27, marginBottom: 9 }}>Teams</div>
          {mine.length === 0 && <div style={{ fontSize: 13, color: 'var(--muted)' }}>Not in any team.</div>}
          {mine.map(t => (
            <a key={t.id} href={'#/team/' + t.id} style={{ display: 'grid', gridTemplateColumns: '26px 214px 1fr', alignItems: 'center', height: 34, fontSize: 13, fontWeight: 500 }}>
              <span style={{ width: 14, display: 'inline-flex', justifyContent: 'center', marginLeft: 3 }}><Icon name={t.icon} style={{ color: 'var(--muted)' }} /></span>
              <span>{t.name}</span><span style={{ fontSize: 12, color: 'var(--muted)' }}>{t.lead === p.id ? 'Lead' : 'Member'}</span>
            </a>
          ))}
        </aside>
      </div>
    </Panel>
  )
}

function LabelText({ id }) {
  const name = useStore(s => s.labels.find(l => l.id === id)?.name)
  return name || id
}

/* ---------------- Invite ---------------- */

function Invite({ close }) {
  const focus = useAutoFocus()
  const teams = useStore(s => s.teams)
  const people = useStore(s => s.people)
  const invites = useStore(s => s.invites)
  const workspace = useStore(s => s.workspace)
  const [chips, setChips] = useState([])
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [role, setRole] = useState('Member')
  const [teamIds, setTeamIds] = useState(() => teams.filter(t => t.access !== 'invite' && t.pinned).map(t => t.id).slice(0, 2))

  const addChips = raw => {
    const parts = raw.split(/[\s,;]+/).filter(Boolean)
    const next = [...chips]
    for (const e of parts) {
      const email = e.toLowerCase()
      if (!emailRe.test(email)) { setError(`“${e}” is not a valid email`); return { ok: false, chips: next, rest: parts.slice(parts.indexOf(e)).join(' ') } }
      if (people.some(p => p.email.toLowerCase() === email)) { setError(`${email} is already a member`); return { ok: false, chips: next, rest: parts.slice(parts.indexOf(e)).join(' ') } }
      if (invites.some(i => i.email === email)) { setError(`${email} already has an invitation`); return { ok: false, chips: next, rest: parts.slice(parts.indexOf(e)).join(' ') } }
      if (!next.includes(email)) next.push(email)
    }
    setError('')
    return { ok: true, chips: next, rest: '' }
  }
  const commit = () => {
    if (!text.trim()) return chips
    const r = addChips(text)
    setChips(r.chips); setText(r.rest)
    return r.ok ? r.chips : null
  }
  const send = () => {
    const all = commit()
    if (!all || all.length === 0) { if (!error && all?.length === 0) setError('Add an email to invite'); return }
    const created = all.map(email => ({ id: uid('inv'), email, role, teams: teamIds, sentAt: 'Jan 13' }))
    created.forEach(i => insert('invites', i))
    close()
    if (created.length === 1) navigate('/invitation/' + created[0].id)
    else toast(`${created.length} invitations sent`)
  }
  const onKey = e => {
    if (e.key === 'Enter') { e.preventDefault(); if (text.trim()) commit(); else send() }
    else if (e.key === ',' || e.key === ' ' || e.key === ';') { if (text.trim()) { e.preventDefault(); commit() } }
    else if (e.key === 'Backspace' && !text && chips.length) setChips(chips.slice(0, -1))
  }
  const target = chips.length === 1 ? nameFromEmail(chips[0]).first : chips.length > 1 ? 'They' : text.includes('@') ? nameFromEmail(text.trim()).first : 'they'
  const who = chips.length > 1 ? 'the new members' : target
  const ROLE_TEXT = {
    Member: 'Works in the teams you choose below.',
    Guest: 'Sees only issues and documents shared with them.',
  }
  return (
    <Dialog onClose={close} width={556} top={141} label="Invite people">
      <div className="odialog" style={{ padding: '24px 24px 0' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 24 }}>
          <h2 style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-.005em' }}>Invite people</h2>
          <button className="icon-btn sm" aria-label="Close" onClick={close}><Icon name="close" /></button>
        </div>
        <label className="olabel" htmlFor="invite-email" style={{ marginTop: 20 }}>Email</label>
        <div className={'oemail'} style={error ? { boxShadow: 'inset 0 0 0 2px var(--error)' } : undefined}>
          {chips.map(c => (
            <span key={c} className="chip" style={{ height: 22 }}>{c}<button aria-label={`Remove ${c}`} onClick={() => setChips(chips.filter(x => x !== c))}><Icon name="close" size={10} /></button></span>
          ))}
          <input id="invite-email" ref={focus} value={text} onChange={e => { setText(e.target.value); setError('') }} onKeyDown={onKey} onBlur={() => { if (text.trim()) commit() }}
            placeholder={chips.length ? '' : 'name@company.com'} aria-label="Email addresses" style={{ paddingLeft: chips.length ? 6 : 6 }} />
        </div>
        {error && <div className="operr">{error}</div>}

        <div className="olabel" style={{ marginTop: 22 }}>Role</div>
        {['Member', 'Guest', 'Admin'].map(r => {
          const off = r === 'Admin'
          return (
            <button key={r} type="button" className={'orole' + (role === r ? ' sel' : '') + (off ? ' off' : '')} aria-pressed={role === r} disabled={off} onClick={() => setRole(r)}>
              <b>{r}</b><span>{off ? 'Grant admin later in Settings › Members.' : ROLE_TEXT[r]}</span>
              {role === r && <Icon name="checkSel" />}
            </button>
          )
        })}

        <div className="olabel" style={{ marginTop: 24, marginBottom: 14 }}>Teams</div>
        <div className="oteamgrid">
          {teams.map(t => {
            const on = teamIds.includes(t.id)
            const flip = () => setTeamIds(xs => xs.includes(t.id) ? xs.filter(x => x !== t.id) : [...xs, t.id])
            return (
              <div key={t.id} role="button" tabIndex={0} className="oteamopt" onClick={flip} onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip() } }}>
                <Checkbox checked={on} onChange={flip} label={t.name} />
                <span style={{ width: 14, display: 'inline-flex', justifyContent: 'center', marginLeft: 0 }}><Icon name={t.icon} /></span>
                <span style={{ marginLeft: -2, color: t.access === 'invite' && !on ? 'var(--body)' : undefined }}>{t.name}</span>
                {t.access === 'invite' && <span className="tag"><Icon name="shield" />Invite only</span>}
              </div>
            )
          })}
        </div>
        <div style={{ borderTop: '.5px solid var(--rule)', marginTop: 24, paddingTop: 15, display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, fontWeight: 400, color: 'var(--muted)', height: 56 }}>
          <LeganLogo size={18} />Legan drafts for {who} only in {teamIds.length ? 'these teams' : 'teams you add'}. {chips.length > 1 ? 'They approve' : `${target === 'they' ? 'They approve' : target + ' approves'}`} every email.
        </div>
      </div>
      <div style={{ borderTop: '.5px solid var(--rule)', padding: '16px 24px 18px', display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 0 }}>
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind="primary" onClick={send}>{chips.length > 1 ? `Send ${chips.length} invitations` : 'Send invitation'}</Button>
      </div>
    </Dialog>
  )
}
export const openInvite = () => openDialog(c => <Invite close={c} />)

/* ---------------- Invitation sent ---------------- */

function InviteMenu({ inv }) {
  const menu = usePopover()
  return (
    <>
      <IconButton ref={menu.ref} icon="more" label="More" pressed={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" items={[
        { id: 'revoke', label: 'Revoke invitation', icon: 'trash', danger: true, onSelect: () => { remove('invites', inv.id); toast('Invitation revoked'); navigate('/members') } },
      ]} />}
    </>
  )
}

export function Invitation({ params }) {
  const inv = useStore(s => s.invites.find(i => i.id === params.id))
  const teams = useStore(s => s.teams)
  const workspace = useStore(s => s.workspace)
  const crumbs = <Crumbs items={[{ label: 'Members', to: '/members' }, { label: 'Invitations' }]} />
  if (!inv) {
    return (
      <Panel title={crumbs}>
        <OrgEmpty plain icon="members" title="Invitation not found" text="It was revoked or accepted.">
          <Button kind="primary" onClick={() => navigate('/members')}>View members</Button>
        </OrgEmpty>
      </Panel>
    )
  }
  const { first } = nameFromEmail(inv.email)
  const names = inv.teams.map(id => teams.find(t => t.id === id)?.name).filter(Boolean)
  return (
    <Panel title={crumbs} actions={<InviteMenu inv={inv} />}>
      <div className="ocol">
        <h1>Invitation sent</h1>
        <div className="sub">{first} can join {workspace.name} from the link in their email.</div>
        <div className="ocard" style={{ marginTop: 32 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, height: 56, padding: '0 22px', borderBottom: '.5px solid var(--rule)' }}>
            <Avatar person={inviteAvatar(inv.email)} size={24} />
            <span style={{ fontSize: 14, fontWeight: 500 }}>{inv.email}</span>
            <span className="opill" style={{ marginLeft: 'auto', height: 22, padding: '0 8px', background: '#fff', boxShadow: 'inset 0 0 0 .5px var(--field)', color: 'var(--muted)' }}>Pending</span>
          </div>
          <div style={{ padding: '0.5px 22px 0', display: 'grid', gridTemplateColumns: '148px 1fr', fontSize: 13, fontWeight: 500 }}>
            <span style={{ color: 'var(--muted)', fontSize: 13, lineHeight: '44px' }}>Role</span><span style={{ lineHeight: '44px' }}>{inv.role}</span>
            <span style={{ color: 'var(--muted)', fontSize: 13, lineHeight: '44px' }}>Teams</span><span style={{ lineHeight: '44px' }}>{names.length ? joinAnd(names) : 'No teams yet'}</span>
          </div>
        </div>
        <p style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)', marginTop: 15 }}>Access starts when {first} accepts. No private drafts are shared.</p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 24 }}>
          <Button onClick={() => { remove('invites', inv.id); toast('Invitation revoked'); navigate('/members') }}>Revoke invitation</Button>
          <Button kind="primary" onClick={() => navigate('/members')}>View members</Button>
        </div>
      </div>
    </Panel>
  )
}
