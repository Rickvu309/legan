import { useMemo, useState, type ComponentProps } from 'react'
import { Avatar, CommandMenu as Palette, Icon, LeganLogo, STATUSES, StatusIcon, Text, keepFound, toast } from '../../design-system/index.ts'
import { actions } from '../../shell/actions.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { openNewChat } from './work/newChat.ts'
import { getState, useStore } from '../../lib/store.ts'
import { hiddenPath, mayShow, officeOpen } from '../../lib/available.ts'
import { dueChoices } from '../../lib/issueFields.ts'
import { dueISO, setStatus, setAssignee, setDue } from '../issue/lib.ts'
import { documentRole } from '../workspace/documents/documentState.ts'
import { contextIssue } from './AgentPanel.tsx'
import { ProjectSearch } from './ProjectSearch.tsx'
import { findRecords, withKey, type Finding } from './records.ts'

type CommandItem = NonNullable<ComponentProps<typeof Palette>['items']>[number]

const GO: [string, string, string, string?][] = [
  ['Go to Inbox', 'railInbox', '/inbox', 'G then I'],
  ['Go to Work', 'railWork', '/work', 'G then W'],
  ['Go to Reviews', 'railReviews', '/reviews', 'G then R'],
  ['Go to Home', 'home', '/workspace', 'G then H'],
  ['Go to My issues', 'issues', '/issues', 'G then M'],
  ['Go to Search', 'railSearch', '/search'],
  ['Go to Documents', 'documents', '/documents'],
  ['Go to Projects', 'projects', '/projects'],
  ['Go to Initiatives', 'initiatives', '/initiatives'],
  ['Go to Views', 'views', '/views'],
  ['Go to Automations', 'automations', '/automations'],
  ['Go to Members', 'user', '/members'],
  ['Go to Teams', 'teamClient', '/teams'],
  ['Go to Settings', 'railSettings', '/settings', 'G then S'],
  ['Go to Legan agent profile', 'agent', '/agent'],
]
const RECORDS_SHOWN = 8
const ASKS_ABOUT_ISSUE = /^\/(issue|inbox|work)\//
const mark = (on: boolean) => (on ? '  ✓' : '')
const defer = (list: CommandItem[]): CommandItem[] => list.map(it => ({ ...it, onSelect: it.onSelect && (() => setTimeout(it.onSelect!, 0)), children: it.children && defer(it.children) }))

export function CommandMenu({ onClose }: { onClose: () => void }) {
  const [found] = useState(() => actions.finding?.(getState(), getRoute().path) ?? null)
  return found?.inside ? <ProjectSearch found={found} onClose={onClose} /> : <WorkspaceMenu found={found} onClose={onClose} />
}

function WorkspaceMenu({ found, onClose }: { found: Finding | null; onClose: () => void }) {
  const issues = useStore(s => s.issues)
  const people = useStore(s => s.people)
  const projects = useStore(s => s.projects)
  const documents = useStore(s => s.documents)
  const session = useStore(s => s.session)
  const office = useStore(officeOpen)
  const teams = useStore(s => s.teams)
  const features = useStore((s): Partial<Record<string, { enabled?: boolean; [key: string]: unknown }>> | undefined => s.settings.features)
  const [query, setQuery] = useState('')
  const [issueId] = useState(() => contextIssue(null, true))
  const issue = issues.find(i => i.id === issueId) || null
  const review = useStore(s => issue && s.reviews?.find(r => r.issue === issue.id)) || null

  const commands = useMemo(() => {
    const go = ([label, icon, to, keys]: (typeof GO)[number]): CommandItem => ({ id: to, group: 'Navigation', label, icon, shortcut: keys, onSelect: () => navigate(to) })
    if (!office) return defer(GO.filter(([, , to]) => mayShow(getState(), to)).map(go))
    const out: CommandItem[] = []
    if (issue) {
      const g = `${issue.id} ${issue.title}`
      const set = (apply: (ids: string[], value: string | null) => void, value: string | null, msg: string) => () => { apply([issue.id], value); toast(msg) }
      out.push(
        { id: 'status', group: g, label: 'Change status…', iconNode: <StatusIcon status={issue.status} />, shortcut: 'S', placeholder: 'Change status to…',
          children: STATUSES.map(s => ({ id: s.id, label: s.label + mark(issue.status === s.id), iconNode: <StatusIcon status={s.id} />, onSelect: set(setStatus, s.id, `${issue.id} set to ${s.label}`) })) },
        { id: 'owner', group: g, label: 'Assign to…', icon: 'person', shortcut: 'A', placeholder: 'Assign to…',
          children: [
            ...people.map(p => ({ id: p.id, label: p.name + mark(issue.assignee === p.id), iconNode: <Avatar person={p} size={16} />, onSelect: set(setAssignee, p.id, `${issue.id} assigned to ${p.name}`) })),
            { id: 'none', label: 'Unassigned' + mark(!issue.assignee), icon: 'user', onSelect: set(setAssignee, null, `${issue.id} unassigned`) },
          ] },
        { id: 'due', group: g, label: 'Set due date…', icon: 'calendar', shortcut: '⇧ D', placeholder: 'Set due date…',
          children: [
            ...dueChoices().map(d => ({ id: d.label, label: `${d.label} (${d.due})` + mark(dueISO(issue) === d.iso), icon: 'calendar', onSelect: set(setDue, d.iso, `${issue.id} due ${d.due}`) })),
            { id: 'none', label: 'No due date' + mark(!issue.due), icon: 'close', onSelect: set(setDue, null, `Due date removed from ${issue.id}`) },
          ] },
        ...(getRoute().path === '/issue/' + issue.id ? [] : [{ id: 'open-ctx', group: g, label: 'Open issue', icon: 'issues', onSelect: () => navigate('/issue/' + issue.id) }]),
        ...(review && !hiddenPath('/review/' + review.id) ? [{ id: 'review', group: g, label: 'Review draft', icon: 'mail', onSelect: () => navigate('/review/' + review.id) }] : []),
      )
    }
    out.push(
      { id: 'new-issue', group: 'Issues', label: 'Create new issue…', icon: 'plus', shortcut: 'C', onSelect: () => actions.newIssue?.() },
      { id: 'open-issue', group: 'Issues', label: 'Open issue…', icon: 'issues', placeholder: 'Search issues…', empty: 'No issues yet',
        children: issues.map(i => ({ id: i.id, label: `${i.id}  ${i.title}`, keywords: [i.description ?? ''], iconNode: <StatusIcon status={i.status} />, onSelect: () => navigate('/issue/' + i.id) })) },
      { id: 'new-project', group: 'Projects', label: 'Create new project…', icon: 'project', shortcut: 'N then P', onSelect: () => actions.newProject?.() },
      { id: 'open-project', group: 'Projects', label: 'Open project…', icon: 'projects', placeholder: 'Search projects…', empty: 'No projects yet',
        children: projects.map(p => ({ id: p.id, label: p.name, icon: 'project', onSelect: () => navigate('/project/' + p.id) })) },
      { id: 'new-doc', group: 'Documents', label: 'Create new document…', icon: 'file', shortcut: 'N then D', onSelect: () => actions.newDocument?.() },
      { id: 'open-doc', group: 'Documents', label: 'Open document…', icon: 'docRow', placeholder: 'Search documents…', empty: 'No documents yet',
        children: documents.filter(d => documentRole(d, session)).map(d => ({ id: d.id, label: d.title, icon: 'docRow', onSelect: () => navigate('/document/' + d.id) })) },
      { id: 'ask', group: 'Legan', label: issue ? `Ask Legan about ${issue.id}` : 'Ask Legan…', iconNode: <LeganLogo size={14} />, shortcut: issue && ASKS_ABOUT_ISSUE.test(getRoute().path) ? 'Mod J' : undefined, onSelect: () => actions.askLegan?.(undefined, issue ? { issue: issue.id } : undefined) },
      { id: 'new-chat', group: 'Legan', label: 'New chat in Work', icon: 'compose', onSelect: openNewChat },
      ...GO.filter(([, , to]) => features?.[to.slice(1)]?.enabled !== false && !hiddenPath(to)).map(go),
      ...teams.filter(t => t.joined && !t.archived).map(t => ({ id: 'team-' + t.id, group: 'Navigation', label: `Go to ${t.name} issues`, icon: t.icon, onSelect: () => navigate(`/team/${t.id}/issues`) })),
      { id: 'search', group: 'Search', label: 'Search everything…', iconNode: <Icon name="search" />, shortcut: '/', onSelect: () => navigate('/search') },
    )
    for (const team of teams.filter(t => t.joined && !t.archived)) {
      out.push({ id: 'home-' + team.id, group: 'Navigation', label: 'Go to ' + team.name + ' home', icon: team.icon, onSelect: () => navigate('/team/' + team.id) })
    }
    return defer(out)
  }, [issue, review, issues, people, projects, documents, teams, session, features, office])

  const items = useMemo(() => {
    const hits = findRecords(found, query)
    const named = withKey(commands.find(it => it.id === 'open-issue')?.children ?? [], query).filter(it => getRoute().path !== '/issue/' + it.id)
    const workspace = named.length ? [...named.map(it => ({ ...it, group: 'Issues', keywords: [query.trim()] })), ...commands] : commands
    if (!found) return workspace
    const taken = new Set(found.commands.map(it => it.shortcut).filter(Boolean))
    const others = workspace.map(it => it.shortcut && taken.has(it.shortcut) ? { ...it, shortcut: undefined } : it)
    const records: CommandItem[] = keepFound(hits.slice(0, RECORDS_SHOWN).map(({ record }): CommandItem => ({
      id: record.to, group: record.place, label: record.title, keywords: [record.key, record.kind], icon: record.icon, onSelect: () => navigate(record.to),
      content: <span className="cmdm-label">{record.title} <Text tone="muted">{[record.key, record.kind, record.words()].filter(Boolean).join(', ')}</Text></span>,
    })), query.trim())
    if (office && hits.length > RECORDS_SHOWN) records.push({
      id: 'factory-more', group: 'Search', label: `Search Factory for “${query.trim()}”`, icon: 'search', onSelect: () => navigate(`/search?${new URLSearchParams({ q: query.trim(), type: 'factory' })}`),
    })
    const matches = defer(records)
    const factory = defer(found.commands)
    return hits[0]?.whole ? [...matches, ...factory, ...others] : [...others, ...factory, ...matches]
  }, [commands, found, query, office])

  return <Palette open onClose={onClose} items={items} onQueryChange={setQuery} context={issue ? issue.id : undefined} placeholder="Type a command or search…" emptyText="No results"
    fallback={!office || hiddenPath('/search') ? undefined : q => ({ label: 'No results', hint: `Go to Search for “${q}”`, icon: 'search', onSelect: () => setTimeout(() => navigate('/search?q=' + encodeURIComponent(q)), 0) })} />
}
