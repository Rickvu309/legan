import { memo, useMemo, useState } from 'react'
import { pageLink } from '../../lib/pageLink.js'
import { copyWithToast, Menu, FormDialog, Field, Input, toast, IssueRow, Chip, Inline, Text, Toggle, Button } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { insert, uid, useStore } from '../../lib/store.js'
import { filterLabel, valueLabel, FILTER_FIELDS } from './model.js'
import { useStatusMenu, usePriorityMenu, useAssigneeMenu, useDueMenu, useLabelsMenu, useProjectMenu } from '../issue/menus.jsx'
import { stamped } from '../../lib/when.js'
import { available } from '../../lib/available.js'

export const noAnchor = (x, y) => ({ left: x, right: x, top: y, bottom: y, width: 0, height: 0 })

export function HiddenByDisplay({ count, onShow, boxed, className = '' }) {
  if (!count) return null
  return (
    <div className={'il-hidden-note' + (boxed ? ' boxed' : '') + (className ? ' ' + className : '')}>
      <span className="il-hidden-text"><b>{count} {count === 1 ? 'issue' : 'issues'}</b> hidden by display options</span>
      <Button kind="ghost" size="sm" onClick={onShow}>Show options</Button>
    </div>
  )
}

export function RowMenu({ anchor, ids, onClose, openProp, favorite, onFavorite, onCopyIssue, onDelete, align, side }) {
  const one = ids.length === 1
  const link = id => pageLink('/issue/' + id)
  const flyout = (id, label, icon, shortcut, { items, ...menu }, width = 230) => ({ id, label, icon, shortcut, submenu: items, submenuWidth: width, submenuProps: menu })
  const items = [
    flyout('status', 'Status', 'issue', 'S', useStatusMenu({ ids })),
    flyout('priority', 'Priority', 'ilPriority', 'P', usePriorityMenu({ ids })),
    flyout('assignee', 'Assignee', 'person', 'A', useAssigneeMenu({ ids })),
    flyout('due', 'Due date', 'calendar', '⇧\u00a0D', useDueMenu({ ids, onCustom: () => openProp('due') }), 240),
    flyout('labels', 'Labels', 'ilLabels', 'L', useLabelsMenu({ ids })),
    flyout('project', 'Project', 'project', '⇧\u00a0P', useProjectMenu({ ids })),
    { separator: true },
    { id: 'copy', label: 'Copy', icon: 'docRow', submenu: [
      { id: 'copy-id', label: one ? 'Copy ID' : 'Copy IDs', onSelect: () => copyWithToast(ids.join(', '), one ? 'ID copied' : 'IDs copied') },
      { id: 'copy-link', label: one ? 'Copy link' : 'Copy links', onSelect: () => copyWithToast(ids.map(link).join('\n'), one ? 'Link copied' : 'Links copied') },
    ] },
    { id: 'duplicate', label: 'Make a copy…', icon: 'copy', disabled: !one, onSelect: () => onCopyIssue?.(ids[0]) },
    { id: 'open', label: 'Open', icon: 'detailsTop', submenu: [
      { id: 'open-issue', label: 'Open issue', disabled: !one, onSelect: () => navigate('/issue/' + ids[0]) },
      { id: 'open-tab', label: 'Open in new tab', disabled: !one, onSelect: () => window.open(link(ids[0]), '_blank') },
    ] },
    { separator: true },
    { id: 'fav', label: favorite ? 'Unfavorite' : 'Favorite', icon: 'star', shortcut: '⌥\u00a0F', onSelect: onFavorite },
    { separator: true },
    { id: 'delete', label: 'Delete', icon: 'trash', shortcut: '⌘\u00a0⌫', onSelect: () => onDelete?.(ids) },
  ]
  return <Menu anchor={anchor} onClose={onClose} items={items} width={188} align={align} side={side} className="il-rowmenu" />
}

const childIndexes = new WeakMap()
export function childrenIndex(issues) {
  let index = childIndexes.get(issues)
  if (index) return index
  index = new Map()
  for (const i of issues) {
    if (i.parent == null) continue
    const kids = index.get(i.parent)
    if (kids) kids.push(i)
    else index.set(i.parent, [i])
  }
  childIndexes.set(issues, index)
  return index
}

const byIdIndexes = new WeakMap()
export function byIdIndex(list) {
  let index = byIdIndexes.get(list)
  if (index) return index
  index = new Map()
  for (const x of list) if (!index.has(x.id)) index.set(x.id, x)
  byIdIndexes.set(list, index)
  return index
}

const NO_KIDS = []
const kidStats = (issues, id) => {
  const kids = childrenIndex(issues).get(id) || NO_KIDS
  return kids.length ? kids.filter(i => i.status === 'done').length + '/' + kids.length : ''
}

export const IssueListRow = memo(function IssueListRow({ issue, depth, props, setSize, posInSet, selected, focused, selecting, last, faded, parentTitle, note, menuOpen, onClick, onCheck, onProp, onContext, onHover, rowRef, labelById, project, kids }) {
  const indexed = labelById !== undefined
  const ownLabels = useStore(s => indexed ? null : s.labels)
  const ownProject = useStore(s => indexed ? null : byIdIndex(s.projects).get(issue.project))
  const ownKids = useStore(s => indexed ? '' : kidStats(s.issues, issue.id))
  const labels = indexed ? labelById : byIdIndex(ownLabels)
  const shownProject = indexed ? project : ownProject
  const stats = indexed ? kids : ownKids
  const progress = useMemo(() => {
    if (!stats) return undefined
    const [done, total] = stats.split('/').map(Number)
    return { done, total }
  }, [stats])
  const myLabels = useMemo(() => (issue.labels || []).map(id => labels.get(id)).filter(Boolean), [issue.labels, labels])
  return (
    <IssueRow role="listitem" aria-setsize={setSize} aria-posinset={posInSet} ref={rowRef} className={'il-row' + (menuOpen ? ' il-menu-open' : '')} id={issue.id} title={issue.title} parentTitle={parentTitle} showId={props.id}
      depth={depth} last={last} faded={faded} selected={!faded && selected} selecting={selecting} focused={!faded && focused}
      status={props.status ? issue.status : undefined} priority={props.priority ? issue.priority || 'none' : undefined}
      progress={progress}
      labels={props.labels ? myLabels : NO_KIDS} draft={props.labels && issue.draft}
      project={props.project ? shownProject?.name : undefined} reviewers={props.reviewer ? issue.reviewers?.map(r => r.person) : undefined}
      assignee={props.owner ? issue.assignee ?? null : undefined} due={props.due && !note ? issue.due ?? null : undefined} note={note}
      onOpen={e => onClick(e, issue)} onSelect={(_, e) => onCheck(e, issue)}
      onContextMenu={e => onContext(e, issue)} onMouseEnter={() => onHover(issue.id)}
      onProperty={(key, anchor) => onProp(key, anchor, issue)} />
  )
})

export function SaveViewDialog({ close, scopeLabel, teamId, teamName, filters, count, state, prefs, tab, onSaved }) {
  const first = filters[0]
  const initial = first ? (first.field === 'text' ? first.values[0] : valueLabel(first.field, first.values[0], state)) : 'New view'
  const [name, setName] = useState(initial)
  const [shared, setShared] = useState(false)
  const me = useStore(s => s.session.me)
  const save = () => {
    const nm = name.trim() || initial
    const id = uid('view')
    const strings = filters.map(f => {
      const field = f.field === 'text' ? 'Text' : FILTER_FIELDS.find(x => x.id === f.field)?.label
      return `${field} ${f.not ? 'is not' : 'is'} ${f.values.map(v => valueLabel(f.field, v, state)).join(' or ')}`
    })
    insert('savedViews', {
      id, name: nm, kind: 'issues', team: teamId || null, filters: strings, spec: filters, tab,
      prefs,
      owner: me, shared: shared ? (teamName || 'Workspace') : 'Only me', updated: stamped('Jan 13'), favorite: false, count,
    }, true)
    close()
    toast('View saved', { action: 'Open', onAction: () => navigate('/view/' + id) })
    onSaved?.(id)
  }
  return (
    <FormDialog title="Save view" onClose={close} width={520} top={278} submitLabel="Save view" onSubmit={save}>
      <Field label="Name">
        <Input id="il-view-name" autoFocus value={name} onChange={e => setName(e.target.value)} onFocus={e => e.target.select()} />
      </Field>
      <div>
        <Text as="div" size="xs" tone="heading">Filter</Text>
        <Inline wrap gap={1.5} style={{ marginTop: 'var(--space-2)' }}>
          {filters.map(f => <Chip key={f.field}>{filterLabel(f, state)}</Chip>)}
          <Text size="xs" tone="muted">{count} {count === 1 ? 'issue' : 'issues'}</Text>
        </Inline>
      </div>
      {available('members') && <Inline justify="between">
        <div>
          <Text as="div" tone="heading">Share with {teamName || 'workspace'}</Text>
          <Text size="xs" tone="muted">Each teammate sees their own issues.</Text>
        </div>
        <Toggle checked={shared} onChange={setShared} label="Share view" />
      </Inline>}
    </FormDialog>
  )
}
