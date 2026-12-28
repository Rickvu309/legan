import { forwardRef, type CSSProperties, type ForwardedRef, type ReactNode } from 'react'
import { Avatar, AvatarStack, usePerson, type AvatarPerson } from '../../components/data-display/Avatar/Avatar.tsx'
import { Chip } from '../../components/data-display/Chip/Chip.tsx'
import { PriorityIcon, priorityLabel, type PriorityId } from '../../components/data-display/Priority/Priority.tsx'
import { ProgressRing } from '../../components/data-display/ProgressRing/ProgressRing.tsx'
import { StatusIcon, statusLabel, type StatusId } from '../../components/data-display/Status/Status.tsx'
import { useCutTip, wordsOf } from '../../hooks/useCut.ts'
import { Inline } from '../../components/primitives/Stack/Stack.tsx'
import { Icon } from '../../icons/Icon.tsx'
import { Row, type RowProps } from '../Row/Row.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import './IssueRow.css'

export type IssueRowProperty = 'priority' | 'status' | 'labels' | 'project' | 'assignee' | 'due'

export interface IssueRowLabel {
  id?: string
  name: string
  color?: string
}

export interface IssueRowPerson extends AvatarPerson {
  name: string
}

export interface IssueRowProgress {
  done: number
  total: number
}

export interface IssueRowProps extends Omit<RowProps, 'title' | 'leading' | 'trailing' | 'selectLabel'> {
  id: string
  title: ReactNode
  parentTitle?: ReactNode
  showId?: boolean
  priority?: PriorityId | (string & {})
  status?: StatusId | (string & {})
  progress?: IssueRowProgress | null
  draft?: boolean
  labels?: IssueRowLabel[]
  project?: string
  reviewers?: string[]
  assignee?: string | IssueRowPerson | null
  due?: string | null
  note?: ReactNode
  onProperty?: (key: IssueRowProperty, anchor: HTMLButtonElement) => void
}

export type IssueKeyColumn = CSSProperties & { '--issue-key-width': string, '--issue-key-sizer': string }

export interface IssueKeyProps {
  id: string
  column?: IssueKeyColumn
}

export const IssueRow = Object.assign(forwardRef(function IssueRow({
  id, title, parentTitle, showId = true, priority, status, progress, draft, labels = [], project,
  reviewers, assignee, due, note, onProperty, className = '', ...row
}: IssueRowProps, ref: ForwardedRef<HTMLDivElement>) {
  const assigneeId = typeof assignee === 'string' ? assignee : undefined
  const person = usePerson(assigneeId)
  const owner = typeof assignee === 'object' ? assignee : person
  function property(key: IssueRowProperty, label: string, value: string | undefined, classes: string, content: ReactNode) {
    if (!onProperty) return <span className={classes} title={value || label}>{content}</span>
    return (
      <button type="button" className={classes} data-property={key} aria-description={['status', 'priority', 'assignee'].includes(key) ? value : undefined}
        onClick={e => onProperty(key, e.currentTarget)}>
        <span className="sr-only">{label} </span>{content}
      </button>
    )
  }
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
      {(reviewers?.length ?? 0) > 0 && <AvatarStack ids={reviewers} size={16} />}
      {assignee !== undefined && property('assignee', 'Assignee', owner?.name ?? assigneeId ?? 'Unassigned', 'list-cell issue-owner',
        assignee ? <Avatar person={owner ?? undefined} id={assigneeId} size={18} />
          : <span className="issue-unassigned"><Icon name="user" size={11} /></span>)}
      {due !== undefined && property('due', 'Due date', due || 'No due date', 'list-cell issue-due',
        <span className="date">{due}</span>)}
      {note && <span className="issue-note">{note}</span>}
    </Inline>
  )
  const [titleRef, titleTip] = useCutTip<HTMLSpanElement>(title)
  const [parentRef, parentTip] = useCutTip<HTMLSpanElement>(parentTitle)
  const heading = parentTitle ? <>
    <span ref={titleRef} className="issue-title">{title}</span>
    <span className="issue-parent"><Icon name="chevronRight" size={12} /><span ref={parentRef}>{parentTitle}</span></span>
  </> : title
  const headingTip = () => titleTip() || parentTip() ? [wordsOf(title, titleRef.current), wordsOf(parentTitle, parentRef.current)].filter(Boolean).join(' › ') : ''
  return <Row ref={ref} data-id={id} className={'issue-row ' + className} title={heading} titleTooltip={parentTitle ? headingTip : undefined} selectLabel={'Select ' + id}
    leading={leading} trailing={trailing} {...row} />
}), { keyColumn, Key })

function keyColumn(ids: Iterable<string | number>): IssueKeyColumn | undefined {
  const longest = new Map<string, string>()
  for (const id of ids) {
    const key = String(id)
    const dash = key.indexOf('-')
    const team = dash < 0 ? key : key.slice(0, dash)
    if ((longest.get(team)?.length ?? -1) < key.length) longest.set(team, key)
  }
  if (!longest.size) return undefined
  const keys = [...longest.values()].map(key => key.replace(/["\\]/g, ''))
  return { '--issue-key-width': '0px', '--issue-key-sizer': `"${keys.join('\\A ')}"` }
}

function Key({ id, column }: IssueKeyProps) {
  return <span className="issue-key-col" style={column}>{id}</span>
}
