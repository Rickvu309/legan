import { forwardRef } from 'react'
import { Avatar, AvatarStack, usePerson } from '../../components/data-display/Avatar/Avatar.jsx'
import { Chip } from '../../components/data-display/Chip/Chip.jsx'
import { PriorityIcon, priorityLabel } from '../../components/data-display/Priority/Priority.jsx'
import { ProgressRing } from '../../components/data-display/ProgressRing/ProgressRing.jsx'
import { StatusIcon, statusLabel } from '../../components/data-display/Status/Status.jsx'
import { Inline } from '../../components/primitives/Stack/Stack.jsx'
import { Icon } from '../../icons/Icon.jsx'
import { Row } from '../Row/Row.jsx'
import { Text } from '../../components/primitives/Text/Text.jsx'
import './IssueRow.css'

// Omit a property to hide it. Null represents an empty value, such as an unassigned issue.
// parentTitle: a sub-issue listed without its parent reads "Title › Parent", and the parent gives way first.
// note: a trailing caption such as Linear's Activity "Changed status on Jan 13".
export const IssueRow = forwardRef(function IssueRow({
  id, title, parentTitle, showId = true, priority, status, progress, draft, labels = [], project,
  reviewers, assignee, due, note, onProperty, className = '', ...row
}, ref) {
  const person = usePerson(assignee)
  const owner = typeof assignee === 'object' ? assignee : person
  function property(key, label, value, classes, content) {
    if (!onProperty) return <span className={classes} title={value || label}>{content}</span>
    return (
      <button type="button" className={classes} data-property={key} aria-description={['status', 'priority', 'assignee'].includes(key) ? value : undefined}
        onClick={e => onProperty(key, e.currentTarget)}>
        <span className="sr-only">{label} </span>{content}
      </button>
    )
  }
  // One box for the leading cells, so a sub-issue's indent is a margin inside the row and every depth
  // answers the row's container queries at the same list width.
  const leading = <span className="issue-lead">
    {priority !== undefined && property('priority', 'Priority', priorityLabel(priority), 'list-cell list-priority halo sq',
      <PriorityIcon priority={priority} />)}
    {showId && <Text variant="id" tone="muted" className="id issue-key">{id}</Text>}
    {status !== undefined && property('status', 'Status', statusLabel(status), 'list-cell list-status halo',
      <StatusIcon status={status} />)}
  </span>
  const trailing = (
    <Inline as="span" gap={1} className="issue-meta">
      {progress && <ProgressRing {...progress} pill />}
      {draft && <Chip icon="draftDoc">Draft</Chip>}
      {labels.length > 0 && property('labels', 'Labels', labels.map(l => l.name).join(', '), 'issue-tags',
        labels.map(l => <Chip key={l.id ?? l.name} dot={l.color}>{l.name}</Chip>))}
      {project && property('project', 'Project', project, 'issue-tags', <Chip icon="project">{project}</Chip>)}
      {reviewers?.length > 0 && <AvatarStack ids={reviewers} size={16} />}
      {assignee !== undefined && property('assignee', 'Assignee', owner?.name ?? assignee ?? 'Unassigned', 'list-cell issue-owner',
        assignee ? <Avatar person={owner} id={assignee} size={18} />
          : <span className="issue-unassigned"><Icon name="user" size={11} /></span>)}
      {due !== undefined && property('due', 'Due date', due || 'No due date', 'list-cell issue-due',
        <span className="date">{due}</span>)}
      {note && <span className="issue-note">{note}</span>}
    </Inline>
  )
  const heading = parentTitle ? <>
    <span className="issue-title">{title}</span>
    <span className="issue-parent"><Icon name="chevronRight" size={12} /><span>{parentTitle}</span></span>
  </> : title
  return <Row ref={ref} data-id={id} className={'issue-row ' + className} title={heading} selectLabel={'Select ' + id}
    leading={leading} trailing={trailing} {...row} />
})

// Linear sizes the ID column to the widest ID in the list, plus 3px. Pass this to the list's style: it names the
// longest ID of each team, and every row lays out a hidden copy of them in the real ID type (tabular digits,
// tracking), so the column is exact and follows font loading. Digits are tabular, so within a team the longest is widest.
IssueRow.keyColumn = function keyColumn(ids) {
  const longest = new Map()
  for (const id of ids) {
    const key = String(id).replace(/["\\]/g, '')
    const team = key.split('-')[0]
    if ((longest.get(team)?.length ?? -1) < key.length) longest.set(team, key)
  }
  if (!longest.size) return undefined
  return { '--issue-key-width': '0px', '--issue-key-sizer': `"${[...longest.values()].join('\\A ')}"` }
}
