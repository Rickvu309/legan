import { memo, useMemo, type ComponentProps, type MouseEvent, type ReactNode, type Ref } from 'react'
import type { AgentSession, Issue, Label } from '../../../../shared/index.ts'
import { pageLink } from '../../lib/pageLink.ts'
import { copyWithToast, Menu, IssueRow, Button, WorkSessionMark } from '../../design-system/index.ts'
import { sessionState, SESSION_MARK, STATE_LABEL } from '../../lib/agent/agentSession.ts'
import { dueFields } from '../../lib/issueFields.ts'
import { navigate } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { copyIssue, deleteIssues, useStatusMenu, usePriorityMenu, useAssigneeMenu, useDueMenu, useLabelsMenu, useProjectMenu } from '../issue/menus.tsx'

type MenuProps = ComponentProps<typeof Menu>
type MenuItem = Extract<NonNullable<MenuProps['items']>, unknown[]>[number]
type RowProps = ComponentProps<typeof IssueRow>
type RowProperty = Parameters<NonNullable<RowProps['onProperty']>>[0]
type Flyout = Partial<MenuProps> & { items: NonNullable<MenuProps['items']> }
type ShownProps = { id?: boolean; status?: boolean; priority?: boolean; labels?: boolean; project?: boolean; reviewer?: boolean; owner?: boolean; due?: boolean }

type RowMenuProps = {
  anchor: MenuProps['anchor']
  ids: string[]
  onClose: () => void
  openProp: (kind: string) => void
  favorite: boolean
  onFavorite: () => void
  onDeleted: () => void
  align?: MenuProps['align']
  side?: MenuProps['side']
}

type IssueListRowProps = {
  issue: Issue
  depth: number
  props: ShownProps
  setSize?: number | undefined
  posInSet?: number | undefined
  selected: boolean
  focused: boolean
  selecting: boolean
  last: boolean
  parentTitle?: string | undefined
  note?: ReactNode
  menuOpen?: boolean | undefined
  onClick: (e: MouseEvent<HTMLElement>, issue: Issue) => void
  onCheck: (e: MouseEvent<HTMLButtonElement>, issue: Issue) => void
  onProp: (kind: RowProperty, anchor: HTMLButtonElement, issue: Issue) => void
  onContext: (e: MouseEvent<HTMLDivElement>, issue: Issue) => void
  onHover: (id: string) => void
  rowRef: Ref<HTMLDivElement>
  labelById?: ReadonlyMap<unknown, Label> | undefined
  project?: { name: string } | undefined
  kids?: string | undefined
}

export const noAnchor = (x: number, y: number) => ({ left: x, right: x, top: y, bottom: y, width: 0, height: 0 })

export function HiddenByDisplay({ count, onShow }: { count: number; onShow: () => void }) {
  if (!count) return null
  return (
    <div className="il-hidden-note">
      <span className="il-hidden-text"><b>{count} {count === 1 ? 'issue' : 'issues'}</b> hidden by display options</span>
      <Button kind="ghost" size="sm" onClick={onShow}>Show options</Button>
    </div>
  )
}

const issueLink = (id: string) => pageLink('/issue/' + id)
export const copyIssueIds = (ids: string[]) => copyWithToast(ids.join(', '), ids.length === 1 ? 'ID copied' : 'IDs copied')
export const copyIssueLinks = (ids: string[]) => copyWithToast(ids.map(issueLink).join('\n'), ids.length === 1 ? 'Link copied' : 'Links copied')

export function RowMenu({ anchor, ids, onClose, openProp, favorite, onFavorite, onDeleted, align, side }: RowMenuProps) {
  const one = ids.length === 1
  const flyout = (id: string, label: string, icon: string, shortcut: string, { items, ...menu }: Flyout, width = 230): MenuItem => ({ id, label, icon, shortcut, submenu: items, submenuWidth: width, submenuProps: menu })
  const items: MenuItem[] = [
    flyout('status', 'Status', 'issue', 'S', useStatusMenu({ ids })),
    flyout('priority', 'Priority', 'ilPriority', 'P', usePriorityMenu({ ids })),
    flyout('assignee', 'Assignee', 'person', 'A', useAssigneeMenu({ ids })),
    flyout('due', 'Due date', 'calendar', '⇧\u00a0D', useDueMenu({ ids, onCustom: () => openProp('due') }), 240),
    flyout('labels', 'Labels', 'ilLabels', 'L', useLabelsMenu({ ids })),
    flyout('project', 'Project', 'project', '⇧\u00a0P', useProjectMenu({ ids })),
    { separator: true },
    { id: 'copy', label: 'Copy', icon: 'docRow', submenu: [
      { id: 'copy-id', label: one ? 'Copy ID' : 'Copy IDs', shortcut: '⌘\u00a0.', onSelect: () => copyIssueIds(ids) },
      { id: 'copy-link', label: one ? 'Copy link' : 'Copy links', shortcut: '⌘\u00a0⇧\u00a0,', onSelect: () => copyIssueLinks(ids) },
    ] },
    { id: 'duplicate', label: 'Make a copy…', icon: 'copy', disabled: !one, onSelect: () => copyIssue(ids[0]!) },
    { id: 'open', label: 'Open', icon: 'detailsTop', submenu: [
      { id: 'open-issue', label: 'Open issue', disabled: !one, onSelect: () => navigate('/issue/' + ids[0]) },
      { id: 'open-tab', label: 'Open in new tab', disabled: !one, onSelect: () => window.open(issueLink(ids[0]!), '_blank') },
    ] },
    { separator: true },
    { id: 'fav', label: favorite ? 'Unfavorite' : 'Favorite', icon: 'star', shortcut: '⌥\u00a0F', onSelect: onFavorite },
    { separator: true },
    { id: 'delete', label: 'Delete', icon: 'trash', shortcut: '⌘\u00a0⌫', onSelect: () => deleteIssues(ids, { gone: onDeleted }) },
  ]
  return <Menu anchor={anchor} onClose={onClose} items={items} width={188} align={align} side={side} className="il-rowmenu" />
}

const childIndexes = new WeakMap<readonly Issue[], Map<string, Issue[]>>()
export function childrenIndex(issues: readonly Issue[]): Map<string, Issue[]> {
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

const byIdIndexes = new WeakMap<readonly { id: string }[], Map<unknown, unknown>>()
export function byIdIndex<T extends { id: string }>(list: readonly T[]): Map<unknown, T> {
  let index = byIdIndexes.get(list) as Map<unknown, T> | undefined
  if (index) return index
  index = new Map<unknown, T>()
  for (const x of list) if (!index.has(x.id)) index.set(x.id, x)
  byIdIndexes.set(list, index)
  return index
}

const askedAt = (session: AgentSession) => session.activities.findLast(a => a.type === 'prompt')?.at
const settled = (session: AgentSession) => !!session.doneAt && !(askedAt(session)! > session.doneAt)
const waitsForInput = (session: AgentSession) => !!session.issue && !session.archivedAt && !settled(session) && sessionState(session) === 'awaitingInput'
const NO_SESSIONS: AgentSession[] = []
const askingIndexes = new WeakMap<readonly AgentSession[], Set<string | null>>()
function askingIssues(sessions: readonly AgentSession[]): Set<string | null> {
  let ids = askingIndexes.get(sessions)
  if (!ids) askingIndexes.set(sessions, ids = new Set(sessions.filter(waitsForInput).map(s => s.issue)))
  return ids
}
export const useNeedsInput = (id: string) => useStore(s => askingIssues(s.agentSessions ?? NO_SESSIONS).has(id))
export const NeedsInput = () => <span className="il-needs-input"><WorkSessionMark status={SESSION_MARK.awaitingInput as ComponentProps<typeof WorkSessionMark>['status']} />{STATE_LABEL.awaitingInput}</span>

const NO_KIDS: never[] = []
const kidStats = (issues: readonly Issue[], id: string) => {
  const kids = childrenIndex(issues).get(id) || NO_KIDS
  return kids.length ? kids.filter(i => i.status === 'done').length + '/' + kids.length : ''
}

export const IssueListRow = memo(function IssueListRow({ issue, depth, props, setSize, posInSet, selected, focused, selecting, last, parentTitle, note, menuOpen, onClick, onCheck, onProp, onContext, onHover, rowRef, labelById, project, kids }: IssueListRowProps) {
  const indexed = labelById !== undefined
  const ownLabels = useStore(s => indexed ? null : s.labels)
  const ownProject = useStore(s => indexed ? null : byIdIndex(s.projects).get(issue.project))
  const ownKids = useStore(s => indexed ? '' : kidStats(s.issues, issue.id))
  const due = useStore(() => dueFields(issue).due)
  const labels = indexed ? labelById : byIdIndex(ownLabels!)
  const shownProject = indexed ? project : ownProject
  const stats = indexed ? kids : ownKids
  const progress = useMemo(() => {
    if (!stats) return undefined
    const [done, total] = stats.split('/').map(Number) as [number, number]
    return { done, total }
  }, [stats])
  const myLabels = useMemo(() => (issue.labels || []).map(id => labels.get(id)).filter((l): l is Label => !!l), [issue.labels, labels])
  const asking = useNeedsInput(issue.id)
  return (
    <IssueRow role="listitem" aria-setsize={setSize} aria-posinset={posInSet} ref={rowRef} className={'il-row' + (menuOpen ? ' il-menu-open' : '')} id={issue.id} title={issue.title} parentTitle={parentTitle} showId={props.id}
      depth={depth} last={last} selected={selected} selecting={selecting} focused={focused}
      status={props.status ? issue.status : undefined} priority={props.priority ? issue.priority || 'none' : undefined}
      progress={progress}
      labels={props.labels ? myLabels : NO_KIDS} draft={props.labels && issue.draft}
      project={props.project ? shownProject?.name : undefined} reviewers={props.reviewer ? issue.reviewers?.map(r => r.person) : undefined}
      assignee={props.owner ? issue.assignee ?? null : undefined} due={props.due && !note ? due : undefined} note={asking ? <NeedsInput /> : note}
      onOpen={e => onClick(e, issue)} onSelect={(_, e) => onCheck(e, issue)}
      onContextMenu={e => onContext(e, issue)} onMouseEnter={() => onHover(issue.id)}
      onProperty={(key, anchor) => onProp(key, anchor, issue)} />
  )
})
