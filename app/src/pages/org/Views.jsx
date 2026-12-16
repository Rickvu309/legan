import { useMemo, useState } from 'react'
import { pageLink } from '../pageLink.js'
import { DataTable, copyWithToast, Button, IconButton, Icon, Avatar, Collection, IssueRow, Row, GroupHead, Collapse, EmptyChord, EmptyState, Menu, Field, Input, FormDialog, Select, Tabs, Inline, Chip, Text, openDialog, toast, usePopover, useHotkey, Panel, Crumbs } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore, update, insert, uid } from '../../lib/store.js'
import { IssuesPage } from '../issues-list/IssuesPage.jsx'
import { useReviewIndex, filterLabel } from '../issues-list/model.js'
import { viewChoices, matchingRows } from './viewRules.js'
import { Who, useMe } from './common.jsx'

const DAY = { Jan: 0, Feb: 31, Mar: 59, Apr: 90, May: 120, Jun: 151, Jul: 181, Aug: 212, Sep: 243, Oct: 273, Nov: 304, Dec: 334 }
function dayOf(s) {
  const m = /^([A-Z][a-z]{2}) (\d+)/.exec(s || '')
  if (!m) return 9999
  const base = DAY[m[1]] ?? 0
  return (m[1] === 'Dec' ? base - 365 : base) + Number(m[2])
}

const viewsPath = kind => kind === 'projects' ? '/views?tab=projects' : '/views'

export function useViews() {
  const saved = useStore(s => s.savedViews)
  const seeded = useStore(s => s.orgViews)
  const teams = useStore(s => s.teams)
  const people = useStore(s => s.people)
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  return useMemo(() => {
    const choices = new Map([...viewChoices('issues', teams, projects), ...viewChoices('projects', teams, projects)])
    const normalize = (view, src) => ({
      ...view, src, raw: view, favorite: !!view.favorite,
      filters: view.spec
        ? view.spec.map(filter => filterLabel(filter, { people, projects, labels }))
        : view.rules.map(rule => choices.get(rule) ?? 'Unavailable filter'),
    })
    return [...saved.map(v => normalize(v, 'savedViews')), ...seeded.map(v => normalize(v, 'orgViews'))]
  }, [saved, seeded, teams, projects, labels, people])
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
    copyWithToast(pageLink('/view/' + view.id), 'Link copied')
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
  const projects = useStore(s => s.projects)
  const [name, setName] = useState('')
  const [type, setType] = useState(kind)
  const [filters, setFilters] = useState([])
  const [shared, setShared] = useState('Only me')
  const options = ['Only me', ...teams.filter(t => t.joined).map(t => t.name), 'Workspace']
  const create = () => {
    if (!name.trim()) return
    const id = uid('view')
    insert('savedViews', { id, kind: type, name: name.trim(), rules: filters, owner: me.id, shared, updated: 'Jan 13', favorite: false }, true)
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
        <Tabs label="Show" tabs={[{ id: 'issues', label: 'Issues' }, { id: 'projects', label: 'Projects' }]} value={type} onChange={next => { setType(next); setFilters([]) }} />
      </div>
      <div>
        <Text size="xs" tone="heading" className="olabel">Filters</Text>
        <Inline gap={1.5} wrap>
          {viewChoices(type, teams, projects).map(([id, label]) => (
            <Chip as="button" key={id} aria-pressed={filters.includes(id)}
              onClick={() => setFilters(fs => fs.includes(id) ? fs.filter(x => x !== id) : [...fs, id])}>{label}</Chip>
          ))}
        </Inline>
      </div>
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
        <EmptyState title={kind === 'projects' ? 'No project views of yours' : 'No issue views of yours'}>
          <Button onClick={() => setMine(false)}>Show all views</Button>
        </EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState illustration="views" variant="feature"
          title={kind === 'projects' ? 'Save the projects you check often' : 'Save the issues you check often'}
          text={kind === 'projects'
            ? 'A view keeps a set of filters, like one team’s projects or everything due this quarter. Share it with the workspace or keep it to yourself.'
            : 'A view keeps a set of filters, like your open bugs or everything due this week. Share it with the workspace or keep it to yourself.'}>
          <Button kind="primary" onClick={() => newView(kind)}>Create new view<EmptyChord keys={['⌥V']} /></Button>
        </EmptyState>
      ) : (
        <DataTable stackOnNarrow label="Saved views" className="org-table org-views" minWidth={940} columns={viewColumns}
          rows={shown} rowKey={view => view.src + view.id} onRowClick={open} rowActions={viewActions} />
      )}
    </Collection>
  )
}

export function ViewPage({ params, query }) {
  const views = useViews()
  const issues = useStore(s => s.issues)
  const projects = useStore(s => s.projects)
  const me = useMe()
  const view = views.find(v => v.id === params.id)
  const index = useReviewIndex()
  const [closed, setClosed] = useState({})
  const menu = usePopover()

  const rows = useMemo(() => {
    if (!view?.rules) return []
    const list = view.kind === 'projects' ? projects : issues
    return matchingRows(list, view.rules, me.id, issue => index.get(issue.id)?.states.has('waiting'))
  }, [view, issues, projects, me, index])

  if (!view) {
    return (
      <Panel title={<Crumbs items={[{ label: 'Views', to: '/views' }, { label: 'Not found' }]} />}>
        <EmptyState icon="orgLayers" title="View not found" text="It may have been deleted.">
          <Button kind="primary" onClick={() => navigate('/views')}>Back to Views</Button>
        </EmptyState>
      </Panel>
    )
  }
  const actions = <>
    <IconButton icon="star" label={view.favorite ? 'Remove from favorites' : 'Add to favorites'} pressed={view.favorite} className="oicon-btn-star" onClick={() => toggleFav(view)} />
    <IconButton ref={menu.ref} icon="more" label="View options" pressed={menu.open} onClick={menu.toggle} />
    {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" items={[
      { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink(), 'Link copied') },
      { id: 'del', label: 'Delete view', icon: 'trash', danger: true, onSelect: () => { removeView(view); navigate(viewsPath(view.kind)) } },
    ]} />}
  </>
  if (view.spec) return <IssuesPage key={view.id} mode={view.team ? 'team' : 'my'} params={{ id: view.team }}
    query={query} savedView={view} viewActions={actions} />

  const grouped = view.rules.includes('group:owner')
  const owner = row => (view.kind === 'projects' ? row.lead : row.assignee) || 'none'
  const groups = grouped
    ? [...new Set(rows.map(owner))].map(id => ({ id, items: rows.filter(r => owner(r) === id) }))
    : [{ id: 'all', items: rows }]
  const row = i => view.kind === 'projects' ? (
    <Row key={i.id} href={'#/project/' + i.id} title={i.name} leading={<Icon name="projects" />}
      trailing={<>{i.lead && <Avatar id={i.lead} size={18} />}<span className="date">{i.target}</span></>} />
  ) : (
    <IssueRow key={i.id} id={i.id} href={'#/issue/' + i.id} title={i.title}
      status={i.status} priority={i.priority} assignee={i.assignee} due={i.due} />
  )
  return (
    <Panel className="oview-detail"
      title={<Crumbs items={[{ label: 'Views', to: viewsPath(view.kind) }, { label: view.name }]} />}
      actions={actions}
      toolbar={<>{view.filters.map(f => <Chip key={f}>{f}</Chip>)}<span style={{ marginLeft: 'auto', color: 'var(--muted)', fontSize: 12, lineHeight: '28px' }}>Shared with {view.shared}</span></>}>
      {rows.length === 0 ? (
        <EmptyState title={view.kind === 'projects' ? 'No projects match this view' : 'No issues match this view'}
          text={view.kind === 'projects' ? 'Projects that fit its filters show up here as they change.' : 'Issues that fit its filters show up here as they change.'} />
      ) : groups.map(g => {
        if (!grouped) return g.items.map(row)
        const key = view.id + ':' + g.id
        return (
          <div key={key}>
            <GroupHead label={g.id === 'none' ? 'No owner' : <Who id={g.id} />} count={g.items.length}
              open={!closed[key]} onToggle={() => setClosed(prev => ({ ...prev, [key]: !prev[key] }))} />
            <Collapse open={!closed[key]}>{g.items.map(row)}</Collapse>
          </div>
        )
      })}
    </Panel>
  )
}
