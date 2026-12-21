import { Fragment, useMemo, useRef, useState } from 'react'
import {
  Button, Collapse, Collection, ContextMenu, EmptyChord, EmptyState, GroupHead,
  IssueRow, PrefixInput, SelectionBar, StatusIcon, STATUSES, copyWithToast, toast, useHotkey,
} from '../../design-system/index.ts'
import { hrefTo, navigate } from '../../lib/router.ts'
import type { AppState } from '../../lib/store.ts'
import { patch, useStore } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { setTab, tabOf } from './data.ts'
import feature from './feature.json' with { type: 'json' }

type Issue = AppState['issues'][number]

export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: __FEATURE__Page },
]

function __FEATURE__Page() {
  const issues = useStore(state => state.issues)
  const tab = useStore(tabOf)
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<{ [id: string]: boolean }>({})
  const [selected, setSelected] = useState(() => new Set<string>())
  const [focusId, setFocusId] = useState<string | null>(null)
  const rowRefs = useRef<{ [id: string]: HTMLElement }>({})

  const buckets = useMemo(() => {
    const open: Issue[] = []
    const closed: Issue[] = []
    for (const issue of issues) {
      const done = issue.status === 'done' || issue.status === 'canceled'
      ;(done ? closed : open).push(issue)
    }
    return { open, closed }
  }, [issues])

  const term = query.trim().toLowerCase()
  const filtered = useMemo(() => (
    term ? buckets[tab].filter(issue => (issue.title + ' ' + issue.id).toLowerCase().includes(term)) : buckets[tab]
  ), [buckets, tab, term])

  const sections = useMemo(() => STATUSES
    .map(status => ({ ...status, items: filtered.filter(issue => issue.status === status.id) }))
    .filter(section => section.items.length > 0), [filtered])

  const flatIds = useMemo(() => sections
    .filter(section => !collapsed[section.id])
    .flatMap(section => section.items.map(issue => issue.id)), [sections, collapsed])

  const selectedIds = flatIds.filter(id => selected.has(id))
  const tabs = [
    { id: 'open', label: 'Open', count: buckets.open.length },
    { id: 'closed', label: 'Closed', count: buckets.closed.length },
  ]

  const changeTab = (value: string) => {
    setTab(value === 'closed' ? 'closed' : 'open')
    setSelected(new Set())
    setFocusId(null)
  }

  const create = (status?: string) => {
    changeTab('open')
    actions.newIssue?.(status ? { status } : undefined)
  }

  const toggleGroup = (id: string) => setCollapsed(prev => ({ ...prev, [id]: !prev[id] }))

  const toggleSelect = (id: string) => setSelected(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const moveFocus = (dir: number) => {
    if (!flatIds.length) return
    const index = focusId ? flatIds.indexOf(focusId) : -1
    const next = flatIds[Math.min(flatIds.length - 1, Math.max(0, index < 0 ? (dir > 0 ? 0 : flatIds.length - 1) : index + dir))]!
    setFocusId(next)
    rowRefs.current[next]?.scrollIntoView({ block: 'nearest' })
  }

  const setStatus = (ids: string[], status: string, label: string) => {
    for (const id of ids) patch('issues', id, { status })
    setSelected(new Set())
    toast(ids.length === 1 ? `${ids[0]} marked ${label}` : `${ids.length} issues marked ${label}`)
  }

  useHotkey('j|arrowdown', () => moveFocus(1))
  useHotkey('k|arrowup', () => moveFocus(-1))
  useHotkey('enter', () => { if (focusId) navigate('/issue/' + focusId) }, { enabled: !!focusId })
  useHotkey('x', () => { if (focusId) toggleSelect(focusId) }, { enabled: !!focusId })
  useHotkey('c', () => create())
  useHotkey('escape', () => { if (selected.size) setSelected(new Set()); else setFocusId(null) })

  const rowMenu = (issue: Issue) => [
    { id: 'open', label: 'Open issue', icon: 'arrowRight', onSelect: () => navigate('/issue/' + issue.id) },
    { id: 'copy', label: 'Copy ID', icon: 'copy', onSelect: () => copyWithToast(issue.id, 'ID copied') },
    { separator: true },
    issue.status === 'done'
      ? { id: 'reopen', label: 'Mark as Todo', icon: 'statusTodo', onSelect: () => setStatus([issue.id], 'todo', 'Todo') }
      : { id: 'done', label: 'Mark as Done', icon: 'checkCircle', onSelect: () => setStatus([issue.id], 'done', 'Done') },
  ]

  const bulkAction = tab === 'closed'
    ? { id: 'todo', label: 'Reopen', icon: 'statusTodo', onClick: () => setStatus(selectedIds, 'todo', 'Todo') }
    : { id: 'done', label: 'Mark done', icon: 'checkCircle', onClick: () => setStatus(selectedIds, 'done', 'Done') }

  return (
    <Collection title={feature.label}
      label="Issue status" tabs={tabs} value={tab} onChange={changeTab}
      create={{ label: 'New issue', onClick: () => create() }}
      search={buckets[tab].length > 0 && (
        <PrefixInput bare icon="search" clearable aria-label="Filter issues"
          placeholder="Filter issues…" value={query} onChange={setQuery} />
      )}
      footer={(
        <SelectionBar count={selectedIds.length} onClear={() => setSelected(new Set())} actions={[bulkAction]} />
      )}>
      {buckets[tab].length === 0 ? (
        <EmptyState illustration="issues" variant="feature" title={'No ' + tab + ' issues'}
          text="Track tasks, client deliverables and follow-ups in one place.">
          <Button kind="primary" onClick={() => create()}>Create new issue<EmptyChord keys={['C']} /></Button>
        </EmptyState>
      ) : filtered.length === 0 ? (
        <EmptyState variant="compact" illustration="filter" title="No matching issues"
          text="Try a different search term or clear the filter.">
          <Button onClick={() => setQuery('')}>Clear filter</Button>
        </EmptyState>
      ) : (
        <div style={IssueRow.keyColumn(flatIds)}>
          {sections.map(section => (
            <Fragment key={section.id}>
              <GroupHead label={section.label} count={section.items.length}
                glyph={<StatusIcon status={section.id} />}
                open={!collapsed[section.id]}
                onToggle={() => toggleGroup(section.id)}
                onAdd={tab === 'open' ? () => create(section.id) : undefined}
                addLabel="Add issue…" />
              <Collapse open={!collapsed[section.id]}>
                {section.items.map(issue => (
                  <ContextMenu key={issue.id} items={() => rowMenu(issue)}>
                    <IssueRow ref={el => { if (el) rowRefs.current[issue.id] = el; else delete rowRefs.current[issue.id] }}
                      id={issue.id} title={issue.title} status={issue.status}
                      priority={issue.priority} assignee={issue.assignee ?? null}
                      href={hrefTo('/issue/' + issue.id)}
                      focused={focusId === issue.id}
                      selected={selected.has(issue.id)}
                      selecting={selectedIds.length > 0}
                      onSelect={() => toggleSelect(issue.id)} />
                  </ContextMenu>
                ))}
              </Collapse>
            </Fragment>
          ))}
        </div>
      )}
    </Collection>
  )
}
