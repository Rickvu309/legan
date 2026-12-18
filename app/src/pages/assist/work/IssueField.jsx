import { Button, Icon, IconButton, IssueRow, Menu, StatusIcon, Tooltip, usePopover } from '../../../design-system'
import { agentIssue } from '../access.js'

const CLOSED = ['done', 'canceled']
const RECENT = 5

export const issueTitle = issue => `${issue.id} ${issue.title}`

function recentIds(state) {
  const ids = []
  for (const item of [...state.agentSessions, ...state.runs]) {
    if (item.issue && !ids.includes(item.issue)) ids.push(item.issue)
    if (ids.length === RECENT) break
  }
  return ids
}

function sections(state, value) {
  const open = state.issues.filter(i => !CLOSED.includes(i.status) && agentIssue(state, i))
  const recent = recentIds(state).map(id => open.find(i => i.id === id)).filter(Boolean)
  const mine = open.filter(i => i.assignee === state.session.me && !recent.includes(i))
  const rest = open.filter(i => !recent.includes(i) && !mine.includes(i))
  const keys = IssueRow.keyColumn(open.map(i => i.id))
  const projectOf = i => state.projects.find(p => p.id === i.project)?.name
  const row = i => ({
    id: i.id, searchText: `${issueTitle(i)} ${projectOf(i) ?? ''}`.toLowerCase(), radio: true, checked: i.id === value,
    iconNode: <StatusIcon status={i.status} />,
    label: <><span className="as-issue-key" style={keys}>{i.id}</span> <span className="as-issue-name">{i.title}</span></>,
    trail: projectOf(i) && <span className="as-issue-project">{projectOf(i)}</span>,
  })
  const group = (header, list) => list.length ? [{ header }, ...list.map(row)] : []
  return [
    ...group('Recent', recent),
    ...group('Assigned to you', mine),
    ...group(recent.length || mine.length ? 'Other issues' : 'Issues', rest),
  ]
}

export function IssueField({ state, issue, onChange }) {
  const menu = usePopover()
  const items = sections(state, issue?.id).map(item => item.header ? item : { ...item, onSelect: () => onChange(item.id) })
  if (!issue && !items.length) return null
  const clear = () => {
    onChange(null)
    requestAnimationFrame(() => menu.ref.current?.focus())
  }
  const project = issue && state.projects.find(p => p.id === issue.project)
  const pick = (
    <Button ref={menu.ref} kind="ghost" size="sm" className="as-issue-pick" aria-haspopup="menu" aria-expanded={menu.open}
      aria-label={issue ? `Issue: ${issueTitle(issue)}` : 'Issue'} onClick={menu.toggle}
      onKeyDown={e => {
        if (!issue || (e.key !== 'Backspace' && e.key !== 'Delete')) return
        e.preventDefault()
        if (!e.repeat) clear()
      }}>
      {issue ? <StatusIcon status={issue.status} /> : <Icon name="issues" />}
      {issue
        ? <span className="as-issue-text"><span className="as-issue-key">{issue.id}</span> <span className="as-issue-name">{issue.title}</span></span>
        : <span className="as-issue-text">Issue</span>}
      {!issue && <Icon name="chevronDown" className="as-model-caret" />}
    </Button>
  )
  return (
    <span className={'as-issue' + (issue ? ' is-set' : '')}>
      {issue ? <Tooltip label={<>{issue.title}{project && <span className="as-issue-tip-project">{project.name}</span>}</>} align="start">{pick}</Tooltip> : pick}
      {issue && <IconButton icon="close" size="sm" className="as-issue-clear" label={`Remove ${issue.id}`} onClick={clear} />}
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} search placeholder="Search issues…" label="Issue" width={380} className="as-issue-menu"
          items={[...(issue ? [{ id: 'none', label: 'No issue', icon: 'close', onSelect: clear }, { separator: true }] : []), ...items]}
          emptyItem={q => ({ id: 'no-match', label: `No issues match “${q}”`, disabled: true })} />
      )}
    </span>
  )
}
