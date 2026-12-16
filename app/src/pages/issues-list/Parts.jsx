import { useTime } from '../../lib/presentation.js'
import { useState } from 'react'
import { pageLink } from '../pageLink.js'
import { copyWithToast, Row, Menu, FormDialog, Field, Input, toast, Avatar, IssueRow, Chip, Inline, Text, Toggle, Button } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { insert, uid, useStore } from '../../lib/store.js'
import { filterLabel, valueLabel, FILTER_FIELDS } from './model.js'
import { useStatusMenu, usePriorityMenu, useAssigneeMenu, useDueMenu, useLabelsMenu, useProjectMenu } from '../issue/menus.jsx'

export const noAnchor = (x, y) => ({ left: x, right: x, top: y, bottom: y, width: 0, height: 0 })

/* ---------- activity feed ---------- */

export function ActivityFeed({ entries }) {
  const time = useTime()
  return (
    <div className="il-activity">
      {entries.map(e => (
        <Row key={e.key} href={'#/issue/' + e.issue.id} className="il-act-row"
          leading={<Avatar id={e.who} size={18} />}
          title={<>
            <span className="il-act-text"><b>{e.name}</b> {e.kind === 'comment' ? 'commented' : e.text}</span>
            {e.kind === 'comment' && <span className="il-act-quote">{e.text}</span>}
            <span className="il-act-issue"><span className="id">{e.issue.id}</span>{e.issue.title}</span>
          </>}
          trailing={<span className="date">{time(e.time)}</span>} />
      ))}
    </div>
  )
}

/* ---------- hidden by display options ---------- */

// Linear's line under the last row: "N issues hidden by display options  Show options". Under an empty state it sits in a box.
export function HiddenByDisplay({ count, onShow, boxed, className = '' }) {
  if (!count) return null
  return (
    <div className={'il-hidden-note' + (boxed ? ' boxed' : '') + (className ? ' ' + className : '')}>
      <span className="il-hidden-text"><b>{count} {count === 1 ? 'issue' : 'issues'}</b> hidden by display options</span>
      <Button kind="ghost" size="sm" onClick={onShow}>Show options</Button>
    </div>
  )
}

/* ---------- row menu (2.25) ---------- */

export function RowMenu({ anchor, ids, onClose, openProp, favorite, onFavorite, onCopyIssue, onDelete, align, side }) {
  const one = ids.length === 1
  const link = id => pageLink('/issue/' + id)
  // Linear: each property opens its picker as a flyout, 230 wide, with the picker's own field and number keys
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

/* ---------- row ---------- */

export function IssueListRow({ issue, depth, props, selected, focused, selecting, last, faded, parentTitle, menuOpen, onClick, onCheck, onProp, onContext, onHover, rowRef }) {
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const issues = useStore(s => s.issues)
  const kids = issues.filter(i => i.parent === issue.id)
  const kidsDone = kids.filter(i => i.status === 'done').length
  const myLabels = (issue.labels || []).map(id => labels.find(l => l.id === id)).filter(Boolean)
  const project = projects.find(p => p.id === issue.project)
  return (
    <IssueRow role="listitem" ref={rowRef} className={'il-row' + (menuOpen ? ' il-menu-open' : '')} id={issue.id} title={issue.title} parentTitle={parentTitle} showId={props.id}
      depth={depth} last={last} faded={faded} selected={!faded && selected} selecting={selecting} focused={!faded && focused}
      status={props.status ? issue.status : undefined} priority={props.priority ? issue.priority || 'none' : undefined}
      progress={kids.length ? { done: kidsDone, total: kids.length } : undefined}
      labels={props.labels ? myLabels : []} draft={props.labels && issue.draft}
      project={props.project ? project?.name : undefined} reviewers={props.reviewer ? issue.reviewers?.map(r => r.person) : undefined}
      assignee={props.owner ? issue.assignee ?? null : undefined} due={props.due ? issue.due ?? null : undefined}
      onOpen={e => onClick(e, issue)} onSelect={(_, e) => onCheck(e, issue)}
      onContextMenu={e => onContext(e, issue)} onMouseEnter={() => onHover(issue.id)}
      onProperty={(key, anchor) => onProp(key, anchor, issue)} />
  )
}

/* ---------- save view (2.32) ---------- */

export function SaveViewDialog({ close, scopeLabel, teamId, teamName, filters, count, state, prefs, tab, onSaved }) {
  const first = filters[0]
  const initial = first ? (first.field === 'text' ? first.values[0] : valueLabel(first.field, first.values[0], state)) : 'New view'
  const [name, setName] = useState(initial)
  const [shared, setShared] = useState(false)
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
      owner: 'mv', shared: shared ? (teamName || 'Workspace') : 'Only me', updated: 'Jan 13', favorite: false, count,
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
      <Inline justify="between">
        <div>
          <Text as="div" tone="heading">Share with {teamName || 'workspace'}</Text>
          <Text size="xs" tone="muted">Each teammate sees their own issues.</Text>
        </div>
        <Toggle checked={shared} onChange={setShared} label="Share view" />
      </Inline>
    </FormDialog>
  )
}
