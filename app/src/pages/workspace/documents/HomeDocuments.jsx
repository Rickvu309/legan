import { useRef } from 'react'
import { Avatar, Button, DataTable, DisplayPopover, EmptyChord, EmptyState, FilterBar, FilterMenu, Icon, IconButton, Popover, Text, useHotkey, usePopover } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { useDisplayPeople } from '../../../lib/presentation.js'
import { update, useStore } from '../../../lib/store.js'
import { sortBy, dv } from '../common.jsx'
import { filterDocuments, toggleDocumentFilter } from './documentFilters.js'
import { dateGroup, dates, lastEdit, recentlyEdited } from './documentDates.js'
import { useDocumentActions } from './DocumentActions.jsx'

const created = doc => (doc.created || doc.revisions?.at(-1)?.date || doc.updated).split(',')[0]

function DocumentArt() {
  return (
    <div className="home-paper" aria-hidden="true">
      {['Security policy', 'Client handbook', 'Meeting notes'].map((title, i) => (
        <span key={title}>
          <Icon name={['shield', 'building', 'docRow'][i]} size={12} />
          {title}
          <i /><i />
        </span>
      ))}
    </div>
  )
}

// The Documents tab with nothing in it: the same page empty state as every other list.
export function NoDocuments({ team, create }) {
  return (
    <EmptyState illustration="documents" variant="feature" title="No documents yet"
      text={team ? `Notes, guides and briefs shared with ${team.name} appear here.` : 'Notes, guides and policies for everyone in the workspace appear here.'}>
      <Button kind="primary" onClick={create}>Create new document<EmptyChord keys={['N', 'D']} /></Button>
    </EmptyState>
  )
}

// The overview and the full list share a title, destination and edit date.
// Opening a document changes personal recents, never the team's edit order.
export function RecentDocuments({ documents }) {
  const people = useDisplayPeople()
  return (
    <ul className="home-recent">
      {recentlyEdited(documents).slice(0, 5).map(doc => {
        const owner = people.find(p => p.id === doc.owner)
        return (
          <li key={doc.id}>
            <a href={'#/document/' + doc.id}>
              <Icon name="docRow" />
              <span>{doc.title}</span>
              {owner && <span className="home-author"><Avatar person={owner} size={16} /><span>{owner.name}</span></span>}
              <span className="home-date">{doc.updated}</span>
            </a>
          </li>
        )
      })}
    </ul>
  )
}

const defaults = { sort: { key: 'updated', dir: 'desc' }, group: 'date', hidden: [], closed: [], filters: [] }
const flip = (list, value) => list.includes(value) ? list.filter(item => item !== value) : [...list, value]

function useView(team) {
  const scope = team ? 'team:' + team.id : 'workspace'
  const view = useStore(s => s.homeDocumentViews[scope] || defaults)
  const set = changes => update(s => ({
    homeDocumentViews: {
      ...s.homeDocumentViews,
      [scope]: { ...(s.homeDocumentViews[scope] || defaults), ...changes },
    },
  }))
  return [view, set]
}

function filterProps(fields, filters, set) {
  const availableFilters = fields.map(field => {
    const values = filters.find(f => f.id === field.id)?.values || []
    return { ...field, options: field.options.map(o => ({ ...o, checked: values.includes(o.value) })) }
  })
  return {
    availableFilters,
    onAdd: (_, field, option) => set({ filters: toggleDocumentFilter(filters, field.id, option.value) }),
    onText: text => set({ filters: [...filters.filter(f => f.id !== 'title'), { id: 'title', values: [text] }] }),
  }
}

function DocumentFilters({ fields, filters, set, ...shared }) {
  const pills = filters.map(({ id, values, exclude }) => {
    if (id === 'title') return { id, field: 'Title', operator: 'contains', editable: true, value: values[0] }
    const field = fields.find(f => f.id === id)
    const names = values.map(v => field.options.find(o => o.value === v)?.label || 'Unavailable')
    return { id, field: field.label, fieldIcon: field.icon, operator: exclude ? 'is not' : 'is', value: names.join(', ') }
  })
  const edit = (id, changes) => set({ filters: filters.map(f => f.id === id ? { ...f, ...changes } : f) })
  return (
    <FilterBar className="home-doc-filters" {...shared} filters={pills}
      onEdit={(id, text) => edit(id, { values: [text] })}
      onToggleOperator={(id, op) => edit(id, { exclude: op === 'is not' })}
      onRemove={id => set({ filters: filters.filter(f => f.id !== id) })}
      onClear={() => set({ filters: [] })} />
  )
}

function DocumentTable({ team, rows, ...props }) {
  const list = useRef(null)
  const { itemsFor, reminder } = useDocumentActions(() => {
    const anchor = list.current.querySelector('tr:focus-within') || list.current.querySelector('tbody tr:hover')
    const id = anchor?.querySelector('[data-doc]')?.dataset.doc
    return { doc: rows.find(doc => doc.id === id), anchor }
  }, team)
  const move = event => {
    if (event.defaultPrevented || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
    const visible = [...list.current.querySelectorAll('tbody tr[tabindex]')]
    const index = visible.indexOf(event.target.closest('tr'))
    if (index < 0) return
    event.preventDefault()
    visible[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
  }
  return (
    <div ref={list} onKeyDown={move}>
      <DataTable {...props} label={team ? team.name + ' documents' : 'Workspace documents'}
        className="home-doc-table" minWidth={780} stackOnNarrow rows={rows} rowActions={itemsFor}
        onRowClick={doc => navigate('/document/' + doc.id)} />
      {reminder}
    </div>
  )
}

export function useHomeDocuments(documents, team, active) {
  const people = useDisplayPeople()
  const projects = useStore(s => s.projects)
  const [{ sort, group, hidden, closed, filters }, set] = useView(team)
  const filter = usePopover()
  const display = usePopover()
  useHotkey('f', filter.show, { enabled: active && !!documents.length })
  if (!active || !documents.length) return {}

  const owner = doc => people.find(p => p.id === doc.owner)
  const project = doc => projects.find(p => p.id === doc.project)
  const fields = [
    {
      id: 'owner', label: 'Owner', icon: 'user', read: d => owner(d)?.id || 'none',
      options: [
        ...people.filter(p => documents.some(d => d.owner === p.id)).map(p => ({
          value: p.id, label: p.name, iconNode: <span aria-hidden="true"><Avatar person={p} size={16} /></span>,
        })),
        ...(documents.some(d => !owner(d)) ? [{ value: 'none', label: 'No owner' }] : []),
      ],
    },
    ...(team ? [{
      id: 'project', label: 'Project', icon: 'project', read: d => project(d)?.id || 'none',
      options: [
        ...projects.filter(p => documents.some(d => d.project === p.id)).map(p => ({ value: p.id, label: p.name, icon: 'project' })),
        ...(documents.some(d => !project(d)) ? [{ value: 'none', label: 'No project' }] : []),
      ],
    }] : []),
    {
      id: 'date', label: 'Last edited', icon: 'calendar', read: dateGroup,
      options: dates.map(label => ({ value: label, label })),
    },
  ]
  const columns = [
    {
      key: 'name', label: 'Name', sortable: true,
      render: doc => <a className="home-doc-name" data-doc={doc.id} href={'#/document/' + doc.id}>
        <Icon name="docRow" /><span title={doc.title}>{doc.title}</span>
      </a>,
    },
    ...(team ? [{
      key: 'project', label: 'Project', width: 128, sortable: true,
      render: d => project(d) ? <a href={'#/project/' + d.project}>{project(d).name}</a> : null,
    }] : []),
    { key: 'created', label: 'Created', width: 104, sortable: true, render: created },
    { key: 'updated', label: 'Last edited', width: 120, sortable: true },
    {
      key: 'owner', label: 'Owner', width: 160, sortable: true,
      render: doc => {
        const person = owner(doc)
        return person ? (
          <a className="home-author" href={'#/person/' + doc.owner}>
            <span aria-hidden="true"><Avatar person={person} size={16} /></span>
            <span>{person.name}</span>
          </a>
        ) : 'No owner'
      },
    },
  ]
  const shared = filterProps(fields, filters, set)
  const rows = sortBy(filterDocuments(documents, filters, fields), sort, {
    name: d => d.title, updated: lastEdit, created: d => dv(created(d)),
    owner: d => owner(d)?.name || '', project: d => project(d)?.name || '',
  }).map(doc => ({ ...doc, name: doc.title }))
  const by = fields.find(f => f.id === group)
  const groups = by?.options.map(({ value, label }) => ({
    id: value, label, open: !closed.includes(value), rows: rows.filter(d => by.read(d) === value),
    onToggle: () => set({ closed: flip(closed, value) }),
  }))
  const tools = <>
    <IconButton ref={filter.ref} kind="secondary" icon="filter" label="Filter" keys="F" aria-haspopup="menu"
      aria-expanded={filter.open} pressed={!!filters.length} onClick={filter.toggle} />
    {filter.open && <FilterMenu anchor={filter.anchor} onClose={filter.close} align="end" placeholder="Add filter…" searchShortcut="F" {...shared} />}
    <IconButton ref={display.ref} kind="secondary" icon="display" label="Display" aria-haspopup="dialog" aria-expanded={display.open} onClick={display.toggle} />
    {display.open && <Popover anchor={display.anchor} onClose={display.close} align="end" width={300} label="Display options">
      <DisplayPopover inline={false} view={null}
        grouping={group} onGroupingChange={id => set({ group: id, closed: [] })}
        groupingOptions={[{ id: 'none', label: 'None' }, ...fields.map(f => ({ id: f.id, label: f.id === 'date' ? 'Recency' : f.label }))]}
        ordering={sort.key} orderingOptions={columns.map(c => ({ id: c.key, label: c.label }))}
        onOrderingChange={key => set({ sort: { key, dir: ['created', 'updated'].includes(key) ? 'desc' : 'asc' } })}
        properties={columns.slice(1).map(c => ({ id: c.key, label: c.label, visible: !hidden.includes(c.key) }))}
        onToggleProperty={key => set({ hidden: flip(hidden, key) })}
        onReset={() => set({ ...defaults, filters })} />
    </Popover>}
  </>
  return {
    tools,
    filters: !!filters.length && <DocumentFilters fields={fields} filters={filters} set={set} {...shared} />,
    list: <DocumentTable team={team}
      columns={columns.filter(c => !hidden.includes(c.key))} rows={rows} groups={groups} sort={sort} onSort={sort => set({ sort })}
      empty={<><Text tone="muted">No documents match.</Text> <Button kind="ghost" onClick={() => set({ filters: [] })}>Clear filters</Button></>} />,
  }
}
