import { useRef } from 'react'
import { Avatar, Button, ContextMenu, DataTable, DisplayPopover, DocumentCard, EmptyChord, EmptyState, FilterBar, FilterMenu, Icon, IconButton, Popover, Text, useHotkey, usePopover } from '../../../design-system'
import { navigate, hrefTo } from '../../../lib/router.ts'
import { useDisplayPeople } from '../../../lib/presentation.ts'
import { update, useStore } from '../../../lib/store.ts'
import { sortBy } from '../kit/lists.ts'
import { filterDocuments, toggleDocumentFilter } from './documentFilters.js'
import { ago, createStamp, createdGroup, createdOn, createdSort, dateGroup, dates, editStamp, lastEdit, recentlyEdited, updatedDay } from './documentDates.js'
import { documentRole, documentTeam } from './documentState.js'
import { LEGAN, ownerIdOf } from './documentPeople.js'
import { useDocumentActions } from './DocumentActions.jsx'
import './HomeDocuments.css'
import { documentMark } from '../../../lib/documentMark.ts'

export const ownerOf = (doc, people) => ownerIdOf(doc) === LEGAN.id ? LEGAN : people.find(p => p.id === doc.owner)

const created = createdOn

export function NoDocuments({ team, create }) {
  return (
    <EmptyState illustration="documents" variant="feature" title="No documents yet"
      text={team ? `Notes and guides shared with ${team.name}` : 'Notes, guides and policies for the whole workspace'}
      action={<Button kind="primary" onClick={create}>Create document<EmptyChord keys={['N', 'D']} /></Button>} />
  )
}

export function PinnedCard({ doc, me, ...rest }) {
  const readable = documentRole(doc, me)
  const preview = readable && doc.body?.find(block => block.type === 'p' && block.text)?.text
  return (
    <DocumentCard {...rest} className="pinned-card" href={hrefTo('/document/' + doc.id)} title={doc.title} icon={documentMark(doc)}
      subtitle={readable ? 'Updated ' + updatedDay(doc) : undefined}
      badge={readable ? null : { icon: 'shield', label: 'Restricted' }}
      preview={preview || undefined} lines={3} />
  )
}

export function RecentDocuments({ documents, team }) {
  const people = useDisplayPeople()
  const table = useRef(null)
  const rows = recentlyEdited(documents).slice(0, 5)
  const { itemsFor, reminder } = useDocumentActions(() => {
    const row = table.current?.querySelector('tbody tr:focus-within') || table.current?.querySelector('tbody tr:hover')
    const id = row?.querySelector('[data-doc]')?.dataset.doc
    return { doc: rows.find(doc => doc.id === id), anchor: row }
  }, team)
  return <>
    <table ref={table} className="home-recent" aria-label="Recently updated documents">
      <thead>
        <tr><th scope="col">Name</th><th scope="col">Created</th><th scope="col">Last edited</th><th scope="col">Owner</th></tr>
      </thead>
      <tbody>
        {rows.map(doc => {
          const owner = ownerOf(doc, people)
          return (
            <ContextMenu key={doc.id} as="tr" items={() => itemsFor(doc)}>
              <td><a className="home-doc-name" data-doc={doc.id} href={hrefTo('/document/' + doc.id)}><Icon name={documentMark(doc)} /><span>{doc.title}</span></a></td>
              <td>{ago(created(doc), createStamp(doc))}</td>
              <td>{ago(updatedDay(doc), editStamp(doc))}</td>
              <td>{owner && <span className="home-author"><span aria-hidden="true"><Avatar person={owner} size={16} /></span><span>{owner.name}</span></span>}</td>
            </ContextMenu>
          )
        })}
      </tbody>
    </table>
    {reminder}
  </>
}

const defaults = { sort: { key: 'updated', dir: 'desc' }, group: 'date', hidden: [], closed: [], filters: [] }
export const flip = (list, value) => list.includes(value) ? list.filter(item => item !== value) : [...list, value]

export function useDocumentView(scope, initial = defaults) {
  const view = useStore(s => s.homeDocumentViews[scope])
  const set = changes => update(s => ({
    homeDocumentViews: {
      ...s.homeDocumentViews,
      [scope]: { ...initial, ...s.homeDocumentViews[scope], ...changes },
    },
  }))
  return [view ? { ...initial, ...view } : initial, set]
}

export function filterProps(fields, filters, set) {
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

export function DocumentFilters({ fields, filters, set, className = 'home-doc-filters', ...shared }) {
  const pills = filters.map(({ id, values, exclude }) => {
    if (id === 'title') return { id, field: 'Title', operator: 'contains', editable: true, value: values[0], autoFocus: !values[0] }
    const field = fields.find(f => f.id === id)
    const names = values.map(v => field.options.find(o => o.value === v)?.label || 'Unavailable')
    return { id, field: field.label, fieldIcon: field.icon, operator: exclude ? 'is not' : 'is', value: names.length > 2 ? names.length + ' values' : names.join(', ') }
  })
  const edit = (id, changes) => set({ filters: filters.map(f => f.id === id ? { ...f, ...changes } : f) })
  return (
    <FilterBar className={className} {...shared} filters={pills}
      onEdit={(id, text) => edit(id, { values: [text] })}
      onToggleOperator={(id, op) => edit(id, { exclude: op === 'is not' })}
      onRemove={id => set({ filters: filters.filter(f => f.id !== id) })}
      onClear={() => set({ filters: [] })} />
  )
}

const dateLabel = { Today: 'today', 'This month': 'this month', Earlier: 'before this month' }

export function useDocumentFields(documents) {
  const people = useDisplayPeople()
  const agent = useStore(s => s.agent)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const initiatives = useStore(s => s.initiatives)
  const person = p => ({ value: p.id, label: p.name, iconNode: <span aria-hidden="true"><Avatar person={p} size={16} /></span> })
  const initiativeOf = doc => initiatives.find(i => i.projects?.includes(doc.project))?.id || 'none'
  const fields = [
    { id: 'team', label: 'Team', icon: 'teams', search: true, read: doc => documentTeam(doc, projects) || 'none',
      options: [...teams.map(t => ({ value: t.id, label: t.name, icon: t.icon })), { value: 'none', label: 'No team', icon: 'teams' }] },
    { id: 'creator', label: 'Creator', icon: 'pencil', search: true, read: doc => doc.creator || doc.revisions?.at(-1)?.who || doc.owner,
      options: [...people.map(person), ...(agent ? [{ value: agent.id, label: agent.name, icon: 'agent' }] : [])] },
    { id: 'owner', label: 'Owner', icon: 'user', search: true, read: doc => doc.owner || 'none',
      options: [...people.map(person), { value: 'none', label: 'No owner', icon: 'user' }] },
    { id: 'visibility', label: 'Visibility', icon: 'shield',
      read: doc => doc.visibility === 'Only you' || (doc.draft && !documentTeam(doc, projects) && !doc.access?.length) ? 'private' : 'shared',
      options: [{ value: 'shared', label: 'Shared', icon: 'teams' }, { value: 'private', label: 'Private', icon: 'shield' }] },
    { id: 'project', label: 'Project', icon: 'project', search: true, read: doc => doc.project || 'none',
      options: [...projects.map(p => ({ value: p.id, label: p.name, icon: 'project' })), { value: 'none', label: 'No project', icon: 'project' }] },
    { id: 'initiative', label: 'Initiative', icon: 'initiatives', search: true, read: initiativeOf,
      options: [...initiatives.map(i => ({ value: i.id, label: i.name, icon: 'initiatives' })), { value: 'none', label: 'No initiative', icon: 'initiatives' }] },
    { id: 'date', label: 'Dates', icon: 'calendar', read: doc => ['created:' + createdGroup(doc), 'updated:' + dateGroup(doc)],
      options: ['created', 'updated'].flatMap(kind => dates.map(day => ({
        value: kind + ':' + day, label: (kind === 'created' ? 'Created ' : 'Updated ') + dateLabel[day], icon: 'calendar',
      }))) },
  ]
  return fields.map(field => ({
    ...field, options: field.options.filter(o => documents.some(doc => [field.read(doc)].flat().includes(o.value))),
  }))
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
  const [{ sort, group, hidden, closed, filters }, set] = useDocumentView(team ? 'team:' + team.id : 'workspace')
  const filter = usePopover()
  const display = usePopover()
  useHotkey('f', filter.show, { enabled: active && !!documents.length })
  if (!active || !documents.length) return {}

  const owner = doc => ownerOf(doc, people)
  const project = doc => projects.find(p => p.id === doc.project)
  const fields = [
    {
      id: 'owner', label: 'Owner', icon: 'user', read: d => owner(d)?.id || 'none',
      options: [
        ...[...people, LEGAN].filter(p => documents.some(d => owner(d)?.id === p.id)).map(p => ({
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
      render: doc => <a className="home-doc-name" data-doc={doc.id} href={hrefTo('/document/' + doc.id)}>
        <Icon name={documentMark(doc)} /><span title={doc.title}>{doc.title}</span>
      </a>,
    },
    ...(team ? [{
      key: 'project', label: 'Project', width: 128, sortable: true,
      render: d => project(d) ? <a href={hrefTo('/project/' + d.project)}>{project(d).name}</a> : null,
    }] : []),
    { key: 'created', label: 'Created', width: 104, sortable: true, render: created },
    { key: 'updated', label: 'Last edited', width: 120, sortable: true, render: doc => ago(updatedDay(doc), editStamp(doc)) },
    {
      key: 'owner', label: 'Owner', width: 160, sortable: true,
      render: doc => {
        const person = owner(doc)
        if (person?.id === LEGAN.id) return <span className="home-author"><span aria-hidden="true"><Avatar person={person} size={16} /></span><span>{person.name}</span></span>
        return person ? (
          <a className="home-author" href={hrefTo('/person/' + doc.owner)}>
            <span aria-hidden="true"><Avatar person={person} size={16} /></span>
            <span>{person.name}</span>
          </a>
        ) : 'No owner'
      },
    },
  ]
  const shared = filterProps(fields, filters, set)
  const rows = sortBy(filterDocuments(documents, filters, fields), sort, {
    name: d => d.title, updated: lastEdit, created: createdSort,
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
