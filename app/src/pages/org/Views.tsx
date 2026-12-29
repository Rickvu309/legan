import { useMemo, useState } from 'react'
import type { ComponentProps } from 'react'
import type { Issue, OrgView, Project, SavedView, ViewsView } from '../../../../shared/index.ts'
import { pageLink } from '../../lib/pageLink.ts'
import { DataTable, CellText, copyWithToast, Button, IconButton, Icon, Avatar, Collection, IssueRow, Row, GroupHead, Collapse, EmptyState, Kbd, Menu, Popover, DisplayPopover, Chip, toast, usePopover, useHotkey, Panel, Crumbs } from '../../design-system/index.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { useStore, update } from '../../lib/store.ts'
import { keptView } from '../workspace/kit/listView.ts'
import { IssuesPage, MY_TABS } from '../issues-list/IssuesPage.tsx'
import { openViewDialog } from '../issues-list/ViewDialog.tsx'
import { useReviewIndex, filterLabel, listedView } from '../issues-list/model.ts'
import { matchingRows } from './viewRules.ts'
import { Who, useMe } from './common.tsx'
import { AgentButton } from '../../shell/AgentButton.tsx'
import { useWait } from '../../shell/wait/useWait.tsx'
import { dueFields } from '../../lib/issueFields.ts'
import { whenSort, whenText } from '../../lib/when.ts'
import { available } from '../../lib/available.ts'

type ViewSource = 'savedViews' | 'orgViews'

type ViewExtras = { rules?: string[]; description?: string; href?: string; route?: string; filters?: string[] }

type StoredView<V> = V & ViewExtras

type Listed<S extends ViewSource, V> = StoredView<V> & { src: S; raw: StoredView<V>; favorite: boolean; filters: string[] }

type ListedView = Listed<'savedViews', SavedView> | Listed<'orgViews', OrgView>

type ViewRowItem = Issue | Project

const viewsPath = (kind: string) => kind === 'projects' ? '/views?tab=projects' : '/views'

export function useViews() {
  const saved = useStore(s => s.savedViews)
  const seeded = useStore(s => s.orgViews)
  const people = useStore(s => s.people)
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const me = useStore(s => s.session.me)
  return useMemo(() => {
    const normalize = <S extends ViewSource, V extends SavedView | OrgView>(view: StoredView<V>, src: S): Listed<S, V> => ({
      ...view, src, raw: view, favorite: !!view.favorite,
      filters: view.kind === 'projects'
        ? view.filters || []
        : listedView(view, me)!.spec.map(filter => filterLabel(filter, { people, projects, labels, teams })),
    })
    return [...saved.map(v => normalize(v, 'savedViews')), ...seeded.map(v => normalize(v, 'orgViews'))]
  }, [saved, seeded, projects, labels, teams, people, me])
}

const toggleFav = (v: ListedView) => {
  if (v.src === 'savedViews') update(s => ({ savedViews: s.savedViews.map(x => x.id === v.id ? { ...x, favorite: !x.favorite } : x) }))
  else update(s => ({ orgViews: s.orgViews.map(x => x.id === v.id ? { ...x, favorite: !x.favorite } : x) }))
  toast(v.favorite ? 'Removed from favorites' : 'Added to favorites')
}
const removeView = (v: ListedView) => {
  let undo: () => void
  if (v.src === 'savedViews') {
    const before = v.raw
    update(s => ({ savedViews: s.savedViews.filter(x => x.id !== v.id) }))
    undo = () => update(s => ({ savedViews: [before, ...s.savedViews] }))
  } else {
    const before = v.raw
    update(s => ({ orgViews: s.orgViews.filter(x => x.id !== v.id) }))
    undo = () => update(s => ({ orgViews: [before, ...s.orgViews] }))
  }
  toast(`Deleted “${v.name}”`, { action: 'Undo', onAction: undo })
}
const open = (v: ListedView) => navigate(v.raw.href || v.raw.route || '/view/' + v.id)

const viewActions = (view: ListedView) => [
  { id: 'open', label: 'Open', icon: 'arrowRight', onSelect: () => open(view) },
  { id: 'fav', label: view.favorite ? 'Remove from favorites' : 'Add to favorites', icon: 'star', onSelect: () => toggleFav(view) },
  { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => {
    copyWithToast(pageLink('/view/' + view.id), 'Link copied')
  } },
  { separator: true },
  { id: 'del', label: 'Delete view', icon: 'trash', danger: true, onSelect: () => removeView(view) },
]

const viewColumns: ComponentProps<typeof DataTable<ListedView>>['columns'] = [
  { key: 'name', label: 'Name', render: (view: ListedView) => (
    <span className="oview-name">
      <Icon name="orgLayers" size={16} />
      <span className="oview-text">
        <span className="oview-title"><b><CellText>{view.name}</CellText></b>{view.favorite && <><Icon name="star" className="oview-star" /><span className="sr-only">Favorite</span></>}</span>
        <span className="oview-about">{view.description || view.filters.join(', ')}</span>
      </span>
    </span>
  ) },
  { key: 'updated', label: 'Updated', width: 120, render: (view: ListedView) => <span className="muted">{whenText(view.updated, { day: true })}</span> },
  { key: 'owner', label: 'Owner', width: 200, render: (view: ListedView) => <Who id={view.owner} gap={8} /> },
]
const ALT = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌥' : 'Alt'

const ORDERINGS = [{ value: 'name', label: 'Name' }, { value: 'updated', label: 'Updated' }]
const COLUMNS = [{ id: 'updated', label: 'Updated' }, { id: 'owner', label: 'Owner' }]
const VIEWS_VIEW: ViewsView = { ordering: 'updated', dir: 'desc', props: { updated: false, owner: true }, mine: false }

export const newView = (kind?: string) => openViewDialog({ kind: kind || 'issues', choose: true })

export function Views({ query }: { query: { tab?: string | undefined } }) {
  const views = useViews()
  const me = useMe()
  const kind = query.tab === 'projects' ? 'projects' : 'issues'
  const saved = useStore(s => s.viewsView)
  const view = useMemo(() => keptView(saved, VIEWS_VIEW, COLUMNS, { ordering: ORDERINGS.map(o => o.value), dir: ['asc', 'desc'] }), [saved])
  const { ordering, dir, props, mine } = view
  const setView = (changes: Partial<ViewsView>) => update({ viewsView: { ...view, ...changes } })
  const display = usePopover<HTMLButtonElement>()
  useHotkey('alt+v', () => newView(kind))

  const shown = useMemo(() => {
    let list = views.filter(v => v.kind === kind)
    if (mine) list = list.filter(v => v.owner === me.id)
    const by = ordering === 'name' ? (a: ListedView, b: ListedView) => a.name.localeCompare(b.name) : (a: ListedView, b: ListedView) => whenSort(a.updated) - whenSort(b.updated)
    return [...list].sort((a, b) => (Number(b.favorite) - Number(a.favorite)) || (dir === 'desc' ? by(b, a) : by(a, b)))
  }, [views, kind, mine, ordering, dir, me])

  const tabs = [{ id: 'issues', label: 'Issues' }, { id: 'projects', label: 'Projects' }]
  const tools = (
    <>
      <IconButton ref={display.ref} icon="display" label="Display options" kind="secondary" pressed={display.open || !!mine} aria-haspopup="dialog" aria-expanded={display.open} onClick={display.toggle} />
      <AgentButton context={{ kind: 'view' }} />
      {display.open && <Popover anchor={display.anchor} onClose={display.close} align="end" width={300} label="Display options">
        <DisplayPopover inline={false} view={null}
          ordering={ordering} orderingOptions={ORDERINGS}
          onOrderingChange={o => setView({ ordering: o, dir: o === 'name' ? 'asc' : 'desc' })}
          orderingDirection={dir} onOrderingDirectionChange={d => setView({ dir: d })}
          toggles={[{ id: 'mine', label: 'Only views I created', checked: !!mine }]} onToggleOption={(_, v) => setView({ mine: !!v })}
          properties={COLUMNS.map(c => ({ ...c, visible: !!props[c.id] }))}
          onToggleProperty={(id, v) => setView({ props: { ...props, [id]: v } })}
          onReset={saved && (() => update({ viewsView: undefined }))} />
      </Popover>}
    </>
  )

  return (
    <Collection title="Views" tabs={tabs} value={kind} onChange={tab => navigate(viewsPath(tab))} create={{ label: 'New view', onClick: () => newView(kind) }} tools={tools}>
      {shown.length === 0 && mine && views.some(v => v.kind === kind) ? (
        <EmptyState title={kind === 'projects' ? 'No project views of yours' : 'No issue views of yours'} text="Views you create show up here."
          action={<Button onClick={() => setView({ mine: false })}>Show all views</Button>} />
      ) : shown.length === 0 ? (
        <EmptyState illustration="views" variant="feature" title={kind === 'projects' ? 'No project views yet' : 'No issue views yet'}
          text={kind === 'projects' ? 'Saved project filters show up here.' : 'Saved issue filters show up here.'}
          action={<Button kind="primary" onClick={() => newView(kind)}>Create new view<span className="empty-chord"><Kbd kind="on-accent">{ALT}</Kbd><Kbd kind="on-accent">V</Kbd></span></Button>} />
      ) : (
        <DataTable stackOnNarrow label="Saved views" minWidth={690} className="org-table org-views" columns={viewColumns.filter(c => c.key === 'name' || props[c.key])}
          rows={shown} rowKey={view => view.src + view.id} onRowClick={open} rowActions={viewActions} />
      )}
    </Collection>
  )
}

export function ViewPage({ params, query }: { params: { id: string }; query: Record<string, string> }) {
  const views = useViews()
  const issues = useStore(s => s.issues)
  const projects = useStore(s => s.projects)
  const me = useMe()
  const view = views.find(v => v.id === params.id)
  const index = useReviewIndex()
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const menu = usePopover<HTMLButtonElement>()

  const rows = useMemo(() => {
    if (!view?.rules) return []
    const list: readonly ViewRowItem[] = view.kind === 'projects' ? projects : issues
    return matchingRows(list, view.rules, me.id, issue => index.get(issue.id)?.states.has('waiting'))
  }, [view, issues, projects, me, index])
  const listView = useMemo(() => listedView(view, me.id), [view, me.id])

  const wait = useWait(params.id, !!view)
  if (!view) {
    return wait ?? (
      <Panel title={<Crumbs items={[{ label: 'Views', to: '/views' }, { label: 'Not found' }]} />}>
        <EmptyState title="View not found" text="It may have been deleted."
          action={<Button kind="primary" onClick={() => navigate('/views')}>Back to Views</Button>} />
      </Panel>
    )
  }
  const actions = <>
    {available('members') && view.shared && <span className="il-shared">Shared with {view.shared}</span>}
    <IconButton icon="star" label={view.favorite ? 'Remove from favorites' : 'Add to favorites'} pressed={view.favorite} className="oicon-btn-star" onClick={() => toggleFav(view)} />
    <IconButton ref={menu.ref} icon="more" label="View options" pressed={menu.open} onClick={menu.toggle} />
    {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" items={[
      { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink(), 'Link copied') },
      { id: 'del', label: 'Delete view', icon: 'trash', danger: true, onSelect: () => { removeView(view); navigate(viewsPath(view.kind)) } },
    ]} />}
  </>
  if (listView) return <IssuesPage key={view.id} mode={listView.team ? 'team' : MY_TABS.some(t => t.id === listView.tab) ? 'my' : 'workspace'} params={{ id: listView.team }}
    query={query} savedView={listView} viewActions={actions} />

  const grouped = view.rules!.includes('group:owner')
  const isProject = (_row: ViewRowItem): _row is Project => view.kind === 'projects'
  const owner = (row: ViewRowItem) => (isProject(row) ? row.lead : row.assignee) || 'none'
  const groups = grouped
    ? [...new Set(rows.map(owner))].map(id => ({ id, items: rows.filter(r => owner(r) === id) }))
    : [{ id: 'all', items: rows }]
  const row = (i: ViewRowItem) => isProject(i) ? (
    <Row key={i.id} href={hrefTo('/project/' + i.id)} title={i.name} leading={<Icon name="projects" />}
      trailing={<>{i.lead && <Avatar id={i.lead} size={18} />}<span className="date">{i.target}</span></>} />
  ) : (
    <IssueRow key={i.id} id={i.id} href={hrefTo('/issue/' + i.id)} title={i.title}
      status={i.status} priority={i.priority} assignee={i.assignee} due={dueFields(i).due} />
  )
  return (
    <Panel className="oview-detail"
      title={<Crumbs items={[{ label: 'Views', to: viewsPath(view.kind) }, { label: view.name }]} />}
      actions={actions}
      toolbar={<>{view.filters.map(f => <Chip key={f}>{f}</Chip>)}</>}>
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
