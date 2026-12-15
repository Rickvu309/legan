import { useMemo, useState } from 'react'
import { DataTable, copyWithToast, Button, IconButton, Icon, Avatar, Collection, IssueRow, Row, GroupHead, Kbd, EmptyState, Menu, Field, Input, FormDialog, Select, Tabs, Inline, Chip, Text, openDialog, toast, usePopover, useHotkey, Panel, Crumbs } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore, update, insert, uid } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { OrgEmpty, Who, useMe } from './common.jsx'

const DAY = { Jan: 0, Feb: 31, Mar: 59, Apr: 90, May: 120, Jun: 151, Jul: 181, Aug: 212, Sep: 243, Oct: 273, Nov: 304, Dec: 334 }
function dayOf(s) {
  const m = /^([A-Z][a-z]{2}) (\d+)/.exec(s || '')
  if (!m) return 9999
  const base = DAY[m[1]] ?? 0
  return (m[1] === 'Dec' ? base - 365 : base) + Number(m[2])
}

const viewsPath = kind => kind === 'projects' ? '/views?tab=projects' : '/views'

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

const viewActions = view => [
  { id: 'open', label: 'Open', icon: 'arrowRight', onSelect: () => open(view) },
  { id: 'fav', label: view.favorite ? 'Remove from favorites' : 'Add to favorites', icon: 'star', onSelect: () => toggleFav(view) },
  { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => {
    const url = new URL(location.href)
    url.hash = '/view/' + view.id
    copyWithToast(url.href, 'Link copied')
  } },
  { separator: true },
  { id: 'del', label: 'Delete view', icon: 'trash', danger: true, onSelect: () => removeView(view) },
]

const viewColumns = [
  { key: 'name', label: 'Name', width: 346, render: view => (
    <Inline as="span" gap={2.5}>
      <Icon name="orgLayers" style={{ color: 'var(--muted)' }} />{view.name}
      {view.favorite && <Icon name="star" style={{ color: 'var(--favorite)' }} />}
    </Inline>
  ) },
  { key: 'filters', label: 'Filters', render: view => (
    <Inline as="span" className="oview-filters" gap={1.5}>{view.filters.map(filter => <Chip key={filter}>{filter}</Chip>)}</Inline>
  ) },
  { key: 'owner', label: 'Owner', width: 152, render: view => <Who id={view.owner} inset={2} /> },
  { key: 'shared', label: 'Shared with', width: 138 },
  { key: 'updated', label: 'Updated', width: 96 },
]

function NewView({ close, kind }) {
  const me = useMe()
  const teams = useStore(s => s.teams)
  const [name, setName] = useState('')
  const [type, setType] = useState(kind)
  const [filters, setFilters] = useState([])
  const [shared, setShared] = useState('Only me')
  const options = ['Only me', ...teams.filter(t => t.joined).map(t => t.name), 'Workspace']
  const create = () => {
    if (!name.trim()) return
    const id = uid('view')
    insert('savedViews', { id, kind: type, name: name.trim(), filters: type === 'issues' ? filters : [], owner: me.id, shared, updated: 'Jan 13', favorite: false }, true)
    close()
    if (type !== kind) navigate(viewsPath(type))
    toast(`View “${name.trim()}” saved`, { action: 'Open', onAction: () => navigate('/view/' + id) })
  }
  return (
    <FormDialog title="New view" onClose={close} width={500} top={150} submitLabel="Save view" disabled={!name.trim()} onSubmit={create}>
      <Field label="Name" required>
        <Input id="view-name" autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="For example, Due this week" />
      </Field>
      <div>
        <Text size="xs" tone="heading" className="olabel">Show</Text>
        <Tabs label="Show" tabs={[{ id: 'issues', label: 'Issues' }, { id: 'projects', label: 'Projects' }]} value={type} onChange={setType} />
      </div>
      {type === 'issues' && (
        <div>
          <Text size="xs" tone="heading" className="olabel">Filters</Text>
          <Inline gap={1.5} wrap>
            {FILTER_CHOICES.map(f => (
              <Chip as="button" key={f} aria-pressed={filters.includes(f)}
                onClick={() => setFilters(fs => fs.includes(f) ? fs.filter(x => x !== f) : [...fs, f])}>{f}</Chip>
            ))}
          </Inline>
        </div>
      )}
      <Field label="Shared with">
        <Select variant="field" style={{ width: 200 }} options={options} value={shared} onChange={setShared} />
      </Field>
    </FormDialog>
  )
}
export const newView = kind => openDialog(c => <NewView close={c} kind={kind || 'issues'} />)

export function Views({ query }) {
  const views = useViews()
  const me = useMe()
  const kind = query.tab === 'projects' ? 'projects' : 'issues'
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

  const tabs = [{ id: 'issues', label: 'Issues' }, { id: 'projects', label: 'Projects' }]
  const tools = (
    <>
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
    <Collection title="Views" tabs={tabs} value={kind} onChange={tab => navigate(viewsPath(tab))} create={{ label: 'New view', onClick: () => newView(kind) }} tools={tools}>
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
        <DataTable stackOnNarrow label="Saved views" className="org-table org-views" minWidth={940} columns={viewColumns}
          rows={shown} rowKey={view => view.src + view.id} onRowClick={open} rowActions={viewActions} />
      )}
    </Collection>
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
    <Row key={i.id} href={'#/project/' + i.id} title={i.name} leading={<Icon name="projects" />}
      trailing={<>{i.lead && <Avatar id={i.lead} size={18} />}<span className="date">{i.target}</span></>} />
  ) : (
    <IssueRow key={i.id} id={i.id} href={'#/issue/' + i.id} title={i.title}
      status={i.status} assignee={i.assignee} due={i.due} />
  )
  return (
    <Panel className="oview-detail"
      title={<Crumbs items={[{ label: 'Views', to: viewsPath(view.kind) }, { label: view.name }]} />}
      actions={<>
        <IconButton icon="star" label={view.favorite ? 'Remove from favorites' : 'Add to favorites'} pressed={view.favorite} className="oicon-btn-star" onClick={() => toggleFav(view)} />
        <IconButton ref={menu.ref} icon="more" label="More" pressed={menu.open} onClick={menu.toggle} />
        {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" items={[
          { id: 'del', label: 'Delete view', icon: 'trash', danger: true, onSelect: () => { removeView(view); navigate(viewsPath(view.kind)) } },
        ]} />}
      </>}
      toolbar={<>{view.filters.map(f => <Chip key={f}>{f}</Chip>)}<span style={{ marginLeft: 'auto', color: 'var(--muted)', fontSize: 12, lineHeight: '28px' }}>Shared with {view.shared}</span></>}>
      {rows.length === 0 ? (
        <OrgEmpty plain icon="orgLayers" title="Nothing matches" text={view.kind === 'projects' ? 'There are no projects yet.' : 'No issues match these filters right now.'} />
      ) : groups.map(g => (
        <div key={g.id}>
          {grouped && (
            <GroupHead label={g.id === 'none' ? 'No owner' : <Who id={g.id} />} count={g.items.length} />
          )}
          {g.items.map(row)}
        </div>
      ))}
    </Panel>
  )
}
