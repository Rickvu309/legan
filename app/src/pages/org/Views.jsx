import { useMemo, useState } from 'react'
import { Button, IconButton, Icon, Avatar, Tabs, StatusIcon, Kbd, EmptyState, Menu, Dialog, openDialog, toast, usePopover, useHotkey, Panel, Crumbs } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore, update, insert, uid } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { OrgEmpty, Who, useMe, useAutoFocus } from './common.jsx'

const DAY = { Jan: 0, Feb: 31, Mar: 59, Apr: 90, May: 120, Jun: 151, Jul: 181, Aug: 212, Sep: 243, Oct: 273, Nov: 304, Dec: 334 }
function dayOf(s) {
  const m = /^([A-Z][a-z]{2}) (\d+)/.exec(s || '')
  if (!m) return 9999
  const base = DAY[m[1]] ?? 0
  return (m[1] === 'Dec' ? base - 365 : base) + Number(m[2])
}

function normalize(v, src) {
  const raw = Array.isArray(v.filters) ? v.filters : v.filters ? Object.values(v.filters) : []
  return {
    id: v.id, src, raw: v,
    kind: v.kind || v.type || 'issues',
    name: v.name || v.title || 'Untitled view',
    filters: raw.map(f => typeof f === 'string' ? f : f?.label || [f?.field, f?.op || 'is', f?.value].filter(Boolean).join(' ')),
    owner: v.owner || 'mv',
    shared: v.shared || 'Only me',
    updated: v.updated || 'Jan 13',
    favorite: !!v.favorite,
  }
}

export function useViews() {
  const saved = useStore(s => s.savedViews)
  const seeded = useStore(s => s.orgViews)
  return useMemo(() => [...(saved || []).map(v => normalize(v, 'savedViews')), ...(seeded || []).map(v => normalize(v, 'orgViews'))], [saved, seeded])
}

const FILTER_CHOICES = ['Assignee is me', 'No assignee', 'Not done', 'Due before Jan 19', 'Due in January', 'Project is Q1 launch', 'Team is Marketing', 'Team is Finance', 'Team is Client work', 'Grouped by owner']

function matcher(label, { me, teams, projects }) {
  let m
  if (label === 'Assignee is me') return i => i.assignee === me
  if (label === 'No assignee') return i => !i.assignee
  if (label === 'Not done') return i => !['done', 'canceled'].includes(i.status)
  if (label === 'Due in January') return i => !!i.dueSort
  if ((m = /^Due before Jan (\d+)$/.exec(label))) return i => i.dueSort && i.dueSort < Number(m[1])
  if (label === 'Review state is Waiting on me') return i => i.status === 'in-review'
  if ((m = /^Team is (.+)$/.exec(label))) { const t = teams.find(x => x.name === m[1]); return i => !t || i.team === t.id }
  if ((m = /^Project is (.+)$/.exec(label))) { const p = projects.find(x => x.name === m[1]); return i => !p || i.project === p.id }
  return null
}

const toggleFav = v => {
  if (v.src === 'savedViews') update(s => ({ savedViews: s.savedViews.map(x => x.id === v.id ? { ...x, favorite: !x.favorite } : x) }))
  else update(s => ({ orgViews: s.orgViews.map(x => x.id === v.id ? { ...x, favorite: !x.favorite } : x) }))
  toast(v.favorite ? 'Removed from favorites' : 'Added to favorites')
}
const removeView = v => {
  const key = v.src
  const before = v.raw
  update(s => ({ [key]: s[key].filter(x => x.id !== v.id) }))
  toast(`Deleted “${v.name}”`, { action: 'Undo', onAction: () => update(s => ({ [key]: [before, ...s[key]] })) })
}
const open = v => navigate(v.raw.href || v.raw.route || '/view/' + v.id)

function ViewMenu({ view, anchor, onClose }) {
  return (
    <Menu anchor={anchor} onClose={onClose} align="end" items={[
      { id: 'open', label: 'Open', icon: 'arrowRight', onSelect: () => open(view) },
      { id: 'fav', label: view.favorite ? 'Remove from favorites' : 'Add to favorites', icon: 'star', onSelect: () => toggleFav(view) },
      { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => { try { navigator.clipboard?.writeText(location.origin + '/#/view/' + view.id) } catch { /* clipboard unavailable */ } toast('Link copied') } },
      { separator: true },
      { id: 'del', label: 'Delete view', icon: 'trash', danger: true, onSelect: () => removeView(view) },
    ]} />
  )
}

function RowMenuButton({ view }) {
  const p = usePopover()
  return (
    <>
      <button ref={p.ref} className="icon-btn sm" aria-label={`More for ${view.name}`} onClick={e => { e.stopPropagation(); p.toggle() }}><Icon name="more" /></button>
      {p.open && <ViewMenu view={view} anchor={p.anchor} onClose={p.close} />}
    </>
  )
}

function NewView({ close, kind }) {
  const focus = useAutoFocus()
  const teams = useStore(s => s.teams)
  const [name, setName] = useState('')
  const [type, setType] = useState(kind)
  const [filters, setFilters] = useState([])
  const [shared, setShared] = useState('Only me')
  const share = usePopover()
  const options = ['Only me', ...teams.filter(t => t.joined).map(t => t.name), 'Workspace']
  const create = () => {
    if (!name.trim()) return
    const id = uid('view')
    insert('savedViews', { id, kind: type, name: name.trim(), filters, owner: 'mv', shared, updated: 'Jan 13', favorite: false }, true)
    close()
    toast(`View “${name.trim()}” saved`, { action: 'Open', onAction: () => navigate('/view/' + id) })
  }
  return (
    <Dialog onClose={close} width={500} top={150} title="New view"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={!name.trim()} onClick={create}>Save view</Button></>}>
      <form className="dialog-body" style={{ paddingTop: 12 }} onSubmit={e => { e.preventDefault(); create() }}>
        <label className="olabel" htmlFor="view-name">Name</label>
        <input id="view-name" ref={focus} className="ofield" value={name} onChange={e => setName(e.target.value)} placeholder="For example, Due this week" />
        <div className="olabel" style={{ marginTop: 20 }}>Show</div>
        <Tabs tabs={[{ id: 'issues', label: 'Issues' }, { id: 'projects', label: 'Projects' }]} value={type} onChange={setType} />
        {type === 'issues' && <>
          <div className="olabel" style={{ marginTop: 20 }}>Filters</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {FILTER_CHOICES.map(f => {
              const on = filters.includes(f)
              return <button type="button" key={f} className="chip" aria-pressed={on} style={on ? { background: 'var(--selected)', color: 'var(--heading)', boxShadow: 'inset 0 0 0 .5px var(--accent)' } : undefined}
                onClick={() => setFilters(fs => fs.includes(f) ? fs.filter(x => x !== f) : [...fs, f])}>{f}</button>
            })}
          </div>
        </>}
        <div className="olabel" style={{ marginTop: 20 }}>Shared with</div>
        <button type="button" ref={share.ref} className="oselect" style={{ width: 200 }} onClick={share.toggle}>{shared}<Icon name="selectCaret" /></button>
        {share.open && <Menu anchor={share.anchor} onClose={share.close} items={options.map(o => ({ id: o, label: o, checked: o === shared, onSelect: () => setShared(o) }))} />}
      </form>
    </Dialog>
  )
}
export const newView = kind => openDialog(c => <NewView close={c} kind={kind || 'issues'} />)

export function Views({ query }) {
  const views = useViews()
  const me = useMe()
  const [kind, setKind] = useState('issues')
  const [mine, setMine] = useState(false)
  const [order, setOrder] = useState('updated')
  const filter = usePopover()
  const display = usePopover()
  useHotkey('alt+v', () => newView(kind))

  const shown = useMemo(() => {
    let list = views.filter(v => v.kind === kind)
    if (mine) list = list.filter(v => v.owner === me.id)
    const cmp = order === 'name' ? (a, b) => a.name.localeCompare(b.name) : (a, b) => dayOf(b.updated) - dayOf(a.updated)
    return [...list].sort((a, b) => (Number(b.favorite) - Number(a.favorite)) || cmp(a, b))
  }, [views, kind, mine, order, me])

  const tabs = <Tabs tabs={[{ id: 'issues', label: 'Issues' }, { id: 'projects', label: 'Projects' }]} value={kind} onChange={setKind} />
  const tools = (
    <>
      {tabs}
      <div className="spacer" />
      <IconButton ref={filter.ref} icon="filter" label="Filter" kind="secondary" pressed={filter.open || mine} onClick={filter.toggle} />
      <IconButton ref={display.ref} icon="display" label="Display" kind="secondary" pressed={display.open} onClick={display.toggle} />
      {filter.open && <Menu anchor={filter.anchor} onClose={filter.close} align="end" items={[
        { header: 'Owner' },
        { id: 'any', label: 'Anyone', checked: !mine, onSelect: () => setMine(false) },
        { id: 'me', label: 'Me', checked: mine, onSelect: () => setMine(true) },
      ]} />}
      {display.open && <Menu anchor={display.anchor} onClose={display.close} align="end" items={[
        { header: 'Order by' },
        { id: 'updated', label: 'Updated', checked: order === 'updated', onSelect: () => setOrder('updated') },
        { id: 'name', label: 'Name', checked: order === 'name', onSelect: () => setOrder('name') },
      ]} />}
    </>
  )

  return (
    <Panel title="Views" actions={<Button kind="ghost" icon="plus" onClick={() => newView(kind)}>New view</Button>} toolbar={tools}>
      {shown.length === 0 && mine && views.some(v => v.kind === kind) ? (
        <OrgEmpty icon="orgLayers" title="No views of yours" text="Switch the owner filter to see every view.">
          <Button kind="primary" onClick={() => setMine(false)}>Show all views</Button>
        </OrgEmpty>
      ) : shown.length === 0 ? (
        <EmptyState illustration="views" variant="feature" title="Views"
          text={kind === 'projects'
            ? 'Create custom views using filters to show only the projects you want to see. You can save, share, and favorite these views for easy access and faster team collaboration.'
            : 'Create custom views using filters to show only the issues you want to see. You can save, share, and favorite these views for easy access and faster team collaboration.'}
          secondaryText={<>You can also save any existing view by clicking the <Icon name="orgLayers" style={{ verticalAlign: -2 }} /> icon or by pressing <Kbd>Alt</Kbd> <Kbd>V</Kbd>.</>}>
          <Button kind="primary" onClick={() => newView(kind)}>Create new view</Button>
          <Button onClick={() => actions.askLegan?.('How do saved views work?')}>Documentation</Button>
        </EmptyState>
      ) : (
        <div role="table" aria-label="Saved views">
          <div className="otbl-head" role="row" style={{ gridTemplateColumns: '310px 380px 152px 138px 1fr', margin: '0 8px', padding: '0 0 0 36px', height: 28, borderBottom: 0 }}>
            <span>Name</span><span>Filters</span><span>Owner</span><span>Shared with</span><span>Updated</span>
          </div>
          {shown.map(v => (
            <div key={v.src + v.id} role="row" tabIndex={0} className="otbl-row" style={{ gridTemplateColumns: '310px 380px 152px 138px 1fr', margin: '0 8px', padding: '0 0 0 36px', height: 44, borderRadius: 8 }}
              onClick={() => open(v)} onKeyDown={e => { if (e.key === 'Enter') open(v) }}>
              <span className="cell name" style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                <Icon name="orgLayers" style={{ color: 'var(--muted)' }} />{v.name}
                {v.favorite && <Icon name="star" style={{ color: '#D9A400', marginLeft: 2 }} />}
              </span>
              <span className="cell" style={{ display: 'flex', gap: 6 }}>{v.filters.map(f => <span key={f} className="chip" style={{ fontWeight: 500 }}>{f}</span>)}</span>
              <span className="cell"><Who id={v.owner} inset={2} /></span>
              <span className="cell">{v.shared}</span>
              <span className="cell">{v.updated}</span>
              <span className="orow-actions" onClick={e => e.stopPropagation()}>
                <button className="icon-btn sm" aria-label={v.favorite ? `Unfavorite ${v.name}` : `Favorite ${v.name}`} onClick={e => { e.stopPropagation(); toggleFav(v) }}><Icon name="star" /></button>
                <RowMenuButton view={v} />
              </span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  )
}

export function ViewPage({ params }) {
  const views = useViews()
  const issues = useStore(s => s.issues)
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const me = useMe()
  const view = views.find(v => v.id === params.id)
  const menu = usePopover()

  const rows = useMemo(() => {
    if (!view) return []
    if (view.kind === 'projects') return projects
    const ctx = { me: me.id, teams, projects }
    const tests = view.filters.map(f => matcher(f, ctx)).filter(Boolean)
    return issues.filter(i => tests.every(t => t(i)))
  }, [view, issues, teams, projects, me])

  if (!view) {
    return (
      <Panel title={<Crumbs items={[{ label: 'Views', to: '/views' }, { label: 'Not found' }]} />}>
        <OrgEmpty plain icon="orgLayers" title="View not found" text="It may have been deleted.">
          <Button kind="primary" onClick={() => navigate('/views')}>Back to Views</Button>
        </OrgEmpty>
      </Panel>
    )
  }
  const grouped = view.filters.includes('Grouped by owner')
  const groups = grouped
    ? [...new Set(rows.map(r => r.assignee || 'none'))].map(id => ({ id, label: id, items: rows.filter(r => (r.assignee || 'none') === id) }))
    : [{ id: 'all', items: rows }]
  const row = i => view.kind === 'projects' ? (
    <a key={i.id} href={'#/project/' + i.id} className="row" style={{ paddingLeft: 36 }}>
      <Icon name="projects" />
      <span className="title">{i.name}</span>
      {i.lead && <Avatar id={i.lead} size={18} />}
      <span className="date">{i.target}</span>
    </a>
  ) : (
    <a key={i.id} href={'#/issue/' + i.id} className="row" style={{ paddingLeft: 36 }}>
      <span className="id">{i.id}</span>
      <StatusIcon status={i.status} />
      <span className="title">{i.title}</span>
      {i.assignee && <Avatar id={i.assignee} size={18} />}
      <span className="date">{i.due}</span>
    </a>
  )
  return (
    <Panel
      title={<Crumbs items={[{ label: 'Views', to: '/views' }, { label: view.name }]} />}
      actions={<>
        <IconButton icon="star" label={view.favorite ? 'Remove from favorites' : 'Add to favorites'} pressed={view.favorite} className="oicon-btn-star" onClick={() => toggleFav(view)} />
        <IconButton ref={menu.ref} icon="more" label="More" pressed={menu.open} onClick={menu.toggle} />
        {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" items={[
          { id: 'del', label: 'Delete view', icon: 'trash', danger: true, onSelect: () => { removeView(view); navigate('/views') } },
        ]} />}
      </>}
      toolbar={<>{view.filters.map(f => <span key={f} className="chip" style={{ height: 28 }}>{f}</span>)}<span style={{ marginLeft: 'auto', color: 'var(--muted)', fontSize: 12, lineHeight: '28px' }}>Shared with {view.shared}</span></>}>
      {rows.length === 0 ? (
        <OrgEmpty plain icon="orgLayers" title="Nothing matches" text={view.kind === 'projects' ? 'There are no projects yet.' : 'No issues match these filters right now.'} />
      ) : groups.map(g => (
        <div key={g.id}>
          {grouped && (
            <div className="group-head" style={{ marginTop: 4 }}>
              {g.id === 'none' ? <span>No owner</span> : <Who id={g.id} />}
              <span className="count">{g.items.length}</span>
            </div>
          )}
          {g.items.map(row)}
        </div>
      ))}
    </Panel>
  )
}
