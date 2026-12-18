import { Button, Icon, IconButton, IssueRow, Menu, StatusIcon, Tooltip, usePopover } from '../../../design-system'
import { agentIssue } from '../access.js'
import { cutRow } from '../Sources.jsx'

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

const MINE = 20
const OTHERS = 30
const MATCHES = 50

const isOpen = state => i => !CLOSED.includes(i.status) && agentIssue(state, i)

function sections(state, value, query) {
  const open = state.issues.filter(isOpen(state))
  const keys = IssueRow.keyColumn(open.map(i => i.id))
  const projectOf = i => state.projects.find(p => p.id === i.project)?.name
  const row = i => ({
    id: i.id, searchText: `${issueTitle(i)} ${projectOf(i) ?? ''}`.toLowerCase(), radio: true, checked: i.id === value,
    iconNode: <StatusIcon status={i.status} />,
    label: <><span className="as-issue-key" style={keys}>{i.id}</span> <span className="as-issue-name">{i.title}</span></>,
    trail: projectOf(i) && <span className="as-issue-project">{projectOf(i)}</span>,
  })
  if (query) {
    const words = query.toLowerCase()
    const found = open.map(row).filter(r => r.searchText.includes(words))
    return [...found.slice(0, MATCHES), ...cutRow('more', MATCHES, found.length)]
  }
  const chosen = open.find(i => i.id === value)
  const others = open.filter(i => i !== chosen)
  const recent = recentIds(state).map(id => others.find(i => i.id === id)).filter(Boolean)
  const mine = others.filter(i => i.assignee === state.session.me && !recent.includes(i)).slice(0, MINE)
  const rest = others.filter(i => !recent.includes(i) && !mine.includes(i))
  const group = (header, list) => list.length ? [{ header }, ...list.map(row)] : []
  return [
    ...group('Selected', chosen ? [chosen] : []),
    ...group('Recent', recent),
    ...group('Assigned to you', mine),
    ...group(recent.length || mine.length || chosen ? 'Other issues' : 'Issues', rest.slice(0, OTHERS)),
    ...(rest.length > OTHERS ? [{ id: 'more', label: 'Type to search all issues', disabled: true }] : []),
  ]
}

export function IssueField({ state, issue, onChange }) {
  const menu = usePopover()
  const items = query => sections(state, issue?.id, query).map(item => item.header || item.disabled ? item : { ...item, onSelect: () => onChange(item.id) })
  if (!issue && !state.issues.some(isOpen(state))) return null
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
          items={query => [...(issue && !query ? [{ id: 'none', label: 'No issue', icon: 'close', onSelect: clear }, { separator: true }] : []), ...items(query)]}
          emptyItem={q => ({ id: 'no-match', label: `No issues match “${q}”`, disabled: true })} />
      )}
    </span>
  )
}
