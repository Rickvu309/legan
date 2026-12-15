import { useEffect, useRef, useState } from 'react'
import { Menu, Dialog, toast, useExit, Avatar, Button, Checkbox, Icon, Chip, StatusIcon, PriorityIcon, Toggle, LeganLogo } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { insert, uid, useStore } from '../../lib/store.js'
import { filterLabel, valueLabel, FILTER_FIELDS } from './model.js'

export const noAnchor = (x, y) => ({ left: x, right: x, top: y, bottom: y, width: 0, height: 0 })

/* ---------- empty illustration ---------- */


/* ---------- activity feed ---------- */

export function ActivityFeed({ entries }) {
  return (
    <div className="il-activity">
      {entries.map(e => (
        <a key={e.key} href={'#/issue/' + e.issue.id} className="row il-act-row">
          <Avatar id={e.who} size={18} />
          <span className="il-act-text"><b>{e.name}</b> {e.kind === 'comment' ? 'commented' : e.text}</span>
          {e.kind === 'comment' && <span className="il-act-quote">{e.text}</span>}
          <span className="il-act-issue"><span className="id">{e.issue.id}</span>{e.issue.title}</span>
          <span className="date">{e.time}</span>
        </a>
      ))}
    </div>
  )
}

/* ---------- row menu (2.25) ---------- */

export function RowMenu({ anchor, ids, onClose, openProp, favorite, onFavorite, align }) {
  const one = ids.length === 1
  const copy = (text, msg) => { navigator.clipboard?.writeText(text); toast(msg) }
  const link = id => location.origin + location.pathname + '#/issue/' + id
  const items = [
    { id: 'status', label: 'Status', icon: 'issue', shortcut: 'S', onSelect: () => openProp('status') },
    { id: 'priority', label: 'Priority', icon: 'ilPriority', shortcut: 'P', onSelect: () => openProp('priority') },
    { id: 'assignee', label: 'Assignee', icon: 'person', shortcut: 'A', onSelect: () => openProp('assignee') },
    { id: 'labels', label: 'Labels', icon: 'ilLabels', shortcut: 'L', onSelect: () => openProp('labels') },
    { id: 'project', label: 'Project', icon: 'project', shortcut: '⇧\u00a0P', onSelect: () => openProp('project') },
    { id: 'due', label: 'Due date', icon: 'calendar', shortcut: 'D', onSelect: () => openProp('due') },
    { separator: true },
    { id: 'copy', label: 'Copy', icon: 'docRow', submenu: [
      { id: 'copy-id', label: one ? 'Copy ID' : 'Copy IDs', onSelect: () => copy(ids.join(', '), one ? 'ID copied' : 'IDs copied') },
      { id: 'copy-link', label: one ? 'Copy link' : 'Copy links', onSelect: () => copy(ids.map(link).join('\n'), one ? 'Link copied' : 'Links copied') },
    ] },
    { id: 'open', label: 'Open', icon: 'detailsTop', submenu: [
      { id: 'open-issue', label: 'Open issue', disabled: !one, onSelect: () => navigate('/issue/' + ids[0]) },
      { id: 'open-tab', label: 'Open in new tab', disabled: !one, onSelect: () => window.open(link(ids[0]), '_blank') },
    ] },
    { separator: true },
    { id: 'fav', label: favorite ? 'Unfavorite' : 'Favorite', icon: 'star', shortcut: '⌥\u00a0F', onSelect: onFavorite },
  ]
  return <Menu anchor={anchor} onClose={onClose} items={items} width={184} align={align} className="il-rowmenu" />
}

/* ---------- bulk bar (2.24) ---------- */

export function BulkBar({ n, onOpen, onClear }) {
  const B = (k, label) => <button key={k} className="il-bulk-btn" onClick={e => onOpen(k, e.currentTarget)}>{label}</button>
  const exitRef = useExit([[null, [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(8px)' }]]], 160)
  return (
    <div ref={exitRef} className="il-bulk" role="toolbar" aria-label="Selected issues">
      <span className="il-bulk-n">{n} selected</span>
      {B('status', 'Status')}{B('assignee', 'Assign')}{B('priority', 'Priority')}{B('labels', 'Labels')}{B('due', 'Due date')}{B('project', 'Project')}
      <button className="il-bulk-clear" onClick={onClear}>Clear</button>
    </div>
  )
}

/* ---------- row ---------- */

export function Row({ issue, depth, props, selected, focused, selecting, last, onClick, onCheck, onProp, onContext, onHover, rowRef }) {
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const prefix = e => { e.stopPropagation() }
  const prop = (kind) => e => { prefix(e); onProp(kind, e.currentTarget, issue) }
  const myLabels = (issue.labels || []).map(id => labels.find(l => l.id === id)).filter(Boolean)
  const project = projects.find(p => p.id === issue.project)
  return (
    <div ref={rowRef} className={'row il-row' + (selected ? ' selected' : '') + (focused ? ' focused' : '') + (selecting ? ' selecting' : '') + (depth ? ' row-child' + (last ? ' last' : '') : '')}
      data-id={issue.id} style={depth ? { paddingLeft: 36 + depth * 24, '--tree': 44 + (depth - 1) * 24 + 'px' } : undefined}
      onClick={e => onClick(e, issue)} onContextMenu={e => onContext(e, issue)} onMouseEnter={() => onHover(issue.id)}>
      <span className="il-check" style={depth ? { left: 10 } : undefined}><Checkbox checked={selected} label={'Select ' + issue.id} onChange={() => {}} /><span className="il-check-hit" onClick={e => { e.stopPropagation(); onCheck(e, issue) }} /></span>
      {props.priority && <button className="list-cell list-priority halo sq" aria-label="Priority" onClick={prop('priority')}><PriorityIcon priority={issue.priority || 'none'} /></button>}
      {props.id && <span className="id il-id">{issue.id}</span>}
      {props.status && <button className="list-cell list-status halo" aria-label="Status" onClick={prop('status')}><StatusIcon status={issue.status} /></button>}
      <span className="title">{issue.title}</span>
      <span className="il-right">
        {props.labels && issue.draft && <Chip icon="draftDoc" className="il-chip ic">Draft</Chip>}
        {props.labels && myLabels.length > 0 && <button className="il-chips" onClick={prop('labels')}>{myLabels.map(l => <Chip key={l.id} dot={l.color} className="il-chip">{l.name}</Chip>)}</button>}
        {props.project && project && <button className="il-chips" onClick={prop('project')}><Chip icon="project" className="il-chip ic">{project.name}</Chip></button>}
        {props.reviewer && issue.reviewers?.length > 0 && (
          <span className="il-reviewers" title={'Reviewers: ' + issue.reviewers.map(r => r.person).join(', ')}>
            {issue.reviewers.map((r, k) => <span key={r.person + k} style={{ marginLeft: k ? -5 : 0, display: 'inline-flex', boxShadow: '0 0 0 1.5px var(--panel)', borderRadius: '50%' }}><Avatar id={r.person} size={16} /></span>)}
          </span>
        )}
        {props.owner && (
          <button className="list-cell il-own" aria-label="Assignee" onClick={prop('assignee')}>
            {issue.assignee ? <Avatar id={issue.assignee} size={18} /> : <span className="il-noown"><Icon name="user" /></span>}
          </button>
        )}
        {props.due && <button className="list-cell il-due" aria-label="Due date" onClick={prop('due')}><span className="date">{issue.due || ''}</span></button>}
      </span>
    </div>
  )
}

/* ---------- save view (2.32) ---------- */

export function SaveViewDialog({ close, scopeLabel, teamId, teamName, filters, count, state, prefs, tab, onSaved }) {
  const first = filters[0]
  const initial = first ? (first.field === 'text' ? first.values[0] : valueLabel(first.field, first.values[0], state)) : 'New view'
  const [name, setName] = useState(initial)
  const [shared, setShared] = useState(false)
  const nameRef = useRef(null)
  useEffect(() => { const t = setTimeout(() => nameRef.current?.focus(), 0); return () => clearTimeout(t) }, [])
  const save = () => {
    const nm = name.trim() || initial
    const id = uid('view')
    const strings = filters.map(f => {
      const field = f.field === 'text' ? 'Text' : FILTER_FIELDS.find(x => x.id === f.field)?.label
      return `${field} is ${f.values.map(v => valueLabel(f.field, v, state)).join(' or ')}`
    })
    insert('savedViews', {
      id, name: nm, kind: 'issues', team: teamId || null, filters: strings, spec: filters, tab,
      layout: prefs.view, grouping: prefs.grouping, ordering: prefs.ordering,
      owner: 'mv', shared: shared ? (teamName || 'Workspace') : 'Only me', updated: 'Jan 13', favorite: false, count,
    }, true)
    close()
    toast('View saved', { action: 'Open', onAction: () => navigate('/view/' + id) })
    onSaved?.(id)
  }
  return (
    <Dialog onClose={close} width={520} top={278} label="Save view" className="il-dialog">
      <div className="il-dlg-head"><div className="il-dlg-title">Save view</div><button className="icon-btn sm" aria-label="Close" onClick={close}><Icon name="close" /></button></div>
      <div className="il-dlg-body">
        <label className="il-dlg-label" htmlFor="il-view-name">Name</label>
        <input id="il-view-name" ref={nameRef} className="il-dlg-input" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} onFocus={e => e.target.select()} />
        <div className="il-dlg-label" style={{ marginTop: 24 }}>Filter</div>
        <div className="il-dlg-filters">
          {filters.map(f => <Chip key={f.field} className="il-chip">{filterLabel(f, state)}</Chip>)}
          <span className="il-dlg-count">{count} {count === 1 ? 'issue' : 'issues'}</span>
        </div>
        <div className="il-dlg-share">
          <div><div className="il-dlg-label" style={{ margin: 0 }}>Share with {teamName || 'workspace'}</div><div className="il-dlg-help">Each teammate sees their own issues.</div></div>
          <Toggle checked={shared} onChange={setShared} label="Share view" />
        </div>
      </div>
      <div className="il-dlg-foot">
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind="primary" onClick={save}>Save view</Button>
      </div>
    </Dialog>
  )
}
