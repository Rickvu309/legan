import { useCallback, useMemo, useRef, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react'
import type { Doc, DocumentFilter, HomeDocumentView, ParagraphBlock, Person, Team } from '../../../../../shared/index.ts'
import { Avatar, Badge, Button, ContextMenu, DataTable, DisplayPopover, DocumentCard, EmptyChord, EmptyState, FilterBar, FilterMenu, Icon, IconButton, Popover, Text, useHotkey, usePopover, findsIn } from '../../../design-system/index.ts'
import { navigate, hrefTo } from '../../../lib/router.ts'
import { useDisplayPeople } from '../../../lib/presentation.ts'
import { update, useStore, type AppState } from '../../../lib/store.ts'
import { useTimePassed } from '../../../lib/timePassed/useTimePassed.ts'
import { sortBy } from '../kit/lists.ts'
import { documentOptions, filterDocuments, toggleDocumentFilter } from './documentFilters.ts'
import { ago, createStamp, createdGroup, createdOn, createdSort, dateGroup, dates, editStamp, lastEdit, recentlyEdited, updatedDay } from './documentDates.ts'
import { documentRole, teamsForDocuments } from './documentState.ts'
import { LEGAN, ownerIdOf } from './documentPeople.ts'
import { useDocumentActions } from './DocumentActions.tsx'
import './HomeDocuments.css'
import { documentMark } from '../../../lib/documentMark.ts'

type FilterDefinition = Extract<NonNullable<ComponentProps<typeof FilterMenu>['availableFilters']>[number], { id: string }>

type FilterAdd = NonNullable<ComponentProps<typeof FilterBar>['onAdd']>

type FilterOption = NonNullable<FilterDefinition['options']>[number] & { value: string }

type DocumentField<D> = Omit<FilterDefinition, 'options'> & { options: FilterOption[]; read: (doc: D) => unknown }

type SetView = (changes: HomeDocumentView) => void

type ListView = Required<Pick<HomeDocumentView, 'sort' | 'group' | 'hidden' | 'closed' | 'filters'>>

type Me = AppState['session']['me']

type Row = Doc & { name: string }

export const ownerOf = <P extends { id: string }>(doc: Pick<Doc, 'owner' | 'createdBy'>, people: readonly P[]) => ownerIdOf(doc) === LEGAN.id ? LEGAN : people.find(p => p.id === doc.owner)

const created = createdOn

type NoDocumentsProps = { team?: Team | undefined; create: () => void }

export function NoDocuments({ team, create }: NoDocumentsProps) {
  return (
    <EmptyState illustration="documents" variant="feature" title="No documents yet"
      text={team ? `Notes and guides shared with ${team.name}` : 'Notes, guides and policies for the whole workspace'}
      action={<Button kind="primary" onClick={create}>Create document<EmptyChord keys={['N', 'D']} /></Button>} />
  )
}

type PinnedCardProps = { doc: Doc; me: Me } & Omit<ComponentProps<typeof DocumentCard>, 'title'>

export function PinnedCard({ doc, me, ...rest }: PinnedCardProps) {
  const readable = documentRole(doc, me)
  const preview = readable && doc.body?.find((block): block is ParagraphBlock => block.type === 'p' && !!block.text)?.text
  return (
    <DocumentCard {...rest} className="pinned-card" href={hrefTo('/document/' + doc.id)} title={doc.title} icon={documentMark(doc)}
      subtitle={readable ? 'Updated ' + updatedDay(doc) : undefined}
      badge={readable ? null : { icon: 'shield', label: 'Restricted' }}
      preview={preview || undefined} lines={3} />
  )
}

type RecentDocumentsProps = { documents: Doc[]; team?: Team | undefined }

export function RecentDocuments({ documents, team }: RecentDocumentsProps) {
  const people = useDisplayPeople()
  const table = useRef<HTMLTableElement>(null)
  const rows = recentlyEdited(documents).slice(0, 5)
  const { itemsFor, reminder } = useDocumentActions(() => {
    const row = table.current?.querySelector<HTMLElement>('tbody tr:focus-within') || table.current?.querySelector<HTMLElement>('tbody tr:hover')
    const id = row?.querySelector<HTMLElement>('[data-doc]')?.dataset['doc']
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

const defaults: ListView = { sort: { key: 'updated', dir: 'desc' }, group: 'date', hidden: [], closed: [], filters: [] }
export const flip = (list: readonly string[], value: string) => list.includes(value) ? list.filter(item => item !== value) : [...list, value]

export function useDocumentView(scope: string): [ListView, SetView]
export function useDocumentView<V extends HomeDocumentView>(scope: string, initial: V): [V, SetView]
export function useDocumentView(scope: string, initial: HomeDocumentView = defaults): [HomeDocumentView, SetView] {
  const view = useStore(s => s.homeDocumentViews[scope])
  const set: SetView = changes => update(s => ({
    homeDocumentViews: {
      ...s.homeDocumentViews,
      [scope]: { ...initial, ...s.homeDocumentViews[scope], ...changes },
    },
  }))
  return [view ? { ...initial, ...view } : initial, set]
}

export function filterProps<D>(fields: readonly DocumentField<D>[], filters: readonly DocumentFilter[], set: SetView) {
  const availableFilters = fields.map(field => {
    const values = filters.find(f => f.id === field.id)?.values || []
    return { ...field, options: field.options.map(o => ({ ...o, checked: values.includes(o.value) })) }
  })
  return {
    availableFilters,
    onAdd: ((_, field, option) => set({ filters: toggleDocumentFilter(filters, field.id, String(option!.value)) })) satisfies FilterAdd,
    onText: (text: string) => set({ filters: [...filters.filter(f => f.id !== 'title'), { id: 'title', values: [text] }] }),
  }
}

type DocumentFiltersProps<D> = Pick<ComponentProps<typeof FilterBar>, 'availableFilters' | 'onAdd' | 'onText'> & {
  fields: readonly DocumentField<D>[]
  filters: DocumentFilter[]
  set: SetView
  className?: string
}

export function DocumentFilters<D>({ fields, filters, set, className = 'home-doc-filters', ...shared }: DocumentFiltersProps<D>) {
  const pills = filters.map(({ id, values, exclude }) => {
    if (id === 'title') return { id, field: 'Title', operator: 'contains', editable: true, value: values[0], autoFocus: !values[0] }
    const field = fields.find(f => f.id === id)!
    const names = values.map(v => field.options.find(o => o.value === v)?.label || 'Unavailable')
    return { id, field: field.label, fieldIcon: field.icon, operator: exclude ? 'is not' : 'is', value: names.length > 2 ? names.length + ' values' : names.join(', ') }
  })
  const edit = (id: string, changes: Partial<DocumentFilter>) => set({ filters: filters.map(f => f.id === id ? { ...f, ...changes } : f) })
  return (
    <FilterBar className={className} {...shared} filters={pills}
      onEdit={(id, text) => edit(id, { values: [text] })}
      onToggleOperator={(id, op) => edit(id, { exclude: op === 'is not' })}
      onRemove={id => set({ filters: filters.filter(f => f.id !== id) })}
      onClear={() => set({ filters: [] })} />
  )
}

function useToday(): number {
  const midnight = new Date(Date.now())
  midnight.setHours(24, 0, 0, 0)
  useTimePassed([midnight.toISOString()])
  return new Date(Date.now()).setHours(0, 0, 0, 0)
}

const dateLabel: Record<string, string> = { Today: 'today', 'This month': 'this month', Earlier: 'before this month' }

export function useDocumentFields(documents: readonly Doc[]) {
  const people = useDisplayPeople()
  const agent = useStore(s => s.agent)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const initiatives = useStore(s => s.initiatives)
  const today = useToday()
  return useMemo(() => {
    const person = (p: Person) => ({ value: p.id, label: p.name, iconNode: <span aria-hidden="true"><Avatar person={p} size={16} /></span> })
    const teamOf = teamsForDocuments(documents, projects)
    const initiativeByProject = new Map<string, string>()
    for (const init of initiatives) {
      for (const pid of init.projects ?? []) if (!initiativeByProject.has(pid)) initiativeByProject.set(pid, init.id)
    }
    const initiativeOf = (doc: Doc) => (doc.project ? initiativeByProject.get(doc.project) : undefined) || 'none'
    const fields: DocumentField<Doc>[] = [
      { id: 'team', label: 'Team', icon: 'teams', search: true, read: doc => teamOf(doc) || 'none',
        options: [...teams.map(t => ({ value: t.id, label: t.name, icon: t.icon })), { value: 'none', label: 'No team', icon: 'teams' }] },
      { id: 'creator', label: 'Creator', icon: 'pencil', search: true, read: doc => doc.creator || doc.revisions?.at(-1)?.who || doc.owner,
        options: [...people.map(person), ...(agent ? [{ value: agent.id, label: agent.name, icon: 'agent' }] : [])] },
      { id: 'owner', label: 'Owner', icon: 'user', search: true, read: doc => doc.owner || 'none',
        options: [...people.map(person), { value: 'none', label: 'No owner', icon: 'user' }] },
      { id: 'visibility', label: 'Visibility', icon: 'shield',
        read: doc => doc.visibility === 'Only you' || (doc.draft && !teamOf(doc) && !doc.access?.length) ? 'private' : 'shared',
        options: [{ value: 'shared', label: 'Shared', icon: 'teams' }, { value: 'private', label: 'Private', icon: 'shield' }] },
      { id: 'project', label: 'Project', icon: 'project', search: true, read: doc => doc.project || 'none',
        options: [...projects.map(p => ({ value: p.id, label: p.name, icon: 'project' })), { value: 'none', label: 'No project', icon: 'project' }] },
      { id: 'initiative', label: 'Initiative', icon: 'initiatives', search: true, read: initiativeOf,
        options: [...initiatives.map(i => ({ value: i.id, label: i.name, icon: 'initiatives' })), { value: 'none', label: 'No initiative', icon: 'initiatives' }] },
      { id: 'date', label: 'Dates', icon: 'calendar', read: doc => ['created:' + createdGroup(doc, today), 'updated:' + dateGroup(doc, today)],
        options: ['created', 'updated'].flatMap(kind => dates.map(day => ({
          value: kind + ':' + day, label: (kind === 'created' ? 'Created ' : 'Updated ') + dateLabel[day], icon: 'calendar',
        }))) },
    ]
    return fields.map(field => ({
      ...field, options: documentOptions(documents, field),
    }))
  }, [documents, people, agent, projects, teams, initiatives, today])
}

type DocumentTableProps = Omit<ComponentProps<typeof DataTable<Row>>, 'rows'> & { team?: Team | undefined; rows: Row[] }

function DocumentTable({ team, rows, ...props }: DocumentTableProps) {
  const list = useRef<HTMLDivElement>(null)
  const { itemsFor, reminder } = useDocumentActions(() => {
    const anchor = list.current!.querySelector<HTMLElement>('tr:focus-within') || list.current!.querySelector<HTMLElement>('tbody tr:hover')
    const id = anchor?.querySelector<HTMLElement>('[data-doc]')?.dataset['doc']
    return { doc: rows.find(doc => doc.id === id), anchor }
  }, team)
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
    const visible: (HTMLElement | null)[] = [...list.current!.querySelectorAll<HTMLElement>('tbody tr[tabindex]')]
    const index = visible.indexOf((event.target as Element).closest('tr'))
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

type HomeDocumentsParts = { tools?: ReactNode; filters?: ReactNode; list?: ReactNode }

type Column = { key: string; label: string; width?: number; sortable: boolean; render: (doc: Row) => ReactNode }

export function useHomeDocuments(documents: Doc[], team: Team | undefined, active: boolean): HomeDocumentsParts {
  const people = useDisplayPeople()
  const projects = useStore(s => s.projects)
  const today = useToday()
  const [{ sort, group, hidden, closed, filters }, set] = useDocumentView(team ? 'team:' + team.id : 'workspace')
  const filter = usePopover<HTMLButtonElement>()
  const display = usePopover<HTMLButtonElement>()
  useHotkey('f', filter.show, { enabled: active && !!documents.length })

  const peopleById = useMemo(() => new Map(people.map(p => [p.id, p])), [people])
  const projectsById = useMemo(() => new Map(projects.map(p => [p.id, p])), [projects])
  const owner = useCallback((doc: Doc) => (ownerIdOf(doc) === LEGAN.id ? LEGAN : doc.owner ? peopleById.get(doc.owner) : undefined), [peopleById])
  const project = useCallback((doc: Doc) => (doc.project ? projectsById.get(doc.project) : undefined), [projectsById])

  const fields = useMemo<DocumentField<Doc>[]>(() => {
    if (!active || !documents.length) return []
    const ownerIds = new Set<string>()
    let hasNoOwner = false
    const projectIds = new Set<string>()
    let hasNoProject = false
    for (const d of documents) {
      const o = owner(d)
      if (o) ownerIds.add(o.id)
      else hasNoOwner = true
      if (team) {
        const p = project(d)
        if (p) projectIds.add(p.id)
        else hasNoProject = true
      }
    }
    return [
      {
        id: 'owner', label: 'Owner', icon: 'user', read: d => owner(d)?.id || 'none',
        options: [
          ...[...people, LEGAN].filter(p => ownerIds.has(p.id)).map(p => ({
            value: p.id, label: p.name, iconNode: <span aria-hidden="true"><Avatar person={p} size={16} /></span>,
          })),
          ...(hasNoOwner ? [{ value: 'none', label: 'No owner' }] : []),
        ],
      },
      ...(team ? [{
        id: 'project', label: 'Project', icon: 'project', read: (d: Doc) => project(d)?.id || 'none',
        options: [
          ...projects.filter(p => projectIds.has(p.id)).map(p => ({ value: p.id, label: p.name, icon: 'project' })),
          ...(hasNoProject ? [{ value: 'none', label: 'No project' }] : []),
        ],
      }] : []),
      {
        id: 'date', label: 'Last edited', icon: 'calendar', read: d => dateGroup(d, today),
        options: dates.map(label => ({ value: label, label })),
      },
    ]
  }, [active, documents, people, projects, team, owner, project, today])

  const rows = useMemo<Row[]>(() => {
    if (!active || !documents.length) return []
    return sortBy(filterDocuments(documents, filters, fields, findsIn), sort, {
      name: d => d.title, updated: lastEdit, created: createdSort,
      owner: d => owner(d)?.name || '', project: d => project(d)?.name || '',
    }).map(doc => ({ ...doc, name: doc.title }))
  }, [active, documents, filters, fields, sort, owner, project])

  const buckets = useMemo(() => {
    if (!active || !documents.length) return null
    const by = fields.find(f => f.id === group)
    if (!by) return null
    const map = new Map<string, Row[]>()
    for (const row of rows) {
      const val = String(by.read(row))
      const list = map.get(val)
      if (list) list.push(row)
      else map.set(val, [row])
    }
    return { options: by.options, map }
  }, [active, documents.length, fields, group, rows])

  if (!active || !documents.length) return {}

  const columns: Column[] = [
    {
      key: 'name', label: 'Name', sortable: true,
      render: doc => <a className="home-doc-name" data-doc={doc.id} href={hrefTo('/document/' + doc.id)}>
        <Icon name={documentMark(doc)} /><span title={doc.title}>{doc.title}</span>{doc.sample && <Badge size="sm">Sample</Badge>}
      </a>,
    },
    ...(team ? [{
      key: 'project', label: 'Project', width: 128, sortable: true,
      render: (d: Row) => project(d) ? <a href={hrefTo('/project/' + d.project)}>{project(d)!.name}</a> : null,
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
  const groups = buckets?.options.map(({ value, label }) => ({
    id: value, label, open: !closed.includes(value), rows: buckets.map.get(value) ?? [],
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
