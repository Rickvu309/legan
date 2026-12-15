import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon, StatusIcon, Avatar, Dialog, toast } from '../../design-system'
import { actions } from '../../shell/actions.js'
import { getRoute, navigate } from '../../lib/router.js'
import { patch, useStore } from '../../lib/store.js'
import { STATUSES } from '../../design-system'
import { contextIssue } from './AgentPanel.jsx'
import { group, norm, searchAll } from './match.js'

const DUE = [
  { label: 'Today', due: 'Jan 13', sort: 13 },
  { label: 'Tomorrow', due: 'Jan 14', sort: 14 },
  { label: 'Friday', due: 'Jan 15', sort: 15 },
  { label: 'Next week', due: 'Jan 20', sort: 20 },
]
const GO = [
  ['Inbox', 'railInbox', '/inbox', 'G I'],
  ['Work', 'railWorkbench', '/workbench', 'G W'],
  ['Reviews', 'railReviews', '/reviews', 'G R'],
  ['Search', 'railSearch', '/search', '/'],
  ['My issues', 'issues', '/issues', 'G H'],
  ['Documents', 'documents', '/documents'],
  ['Projects', 'projects', '/projects'],
  ['Initiatives', 'initiatives', '/initiatives'],
  ['Views', 'views', '/views'],
  ['Automations', 'automations', '/automations'],
  ['Members', 'user', '/members'],
  ['Teams', 'teamClient', '/teams'],
  ['Settings', 'railSettings', '/settings', 'G S'],
  ['Legan agent profile', 'agent', '/agent'],
]
const TYPE_ICON = { reviews: 'file', documents: 'docRow', projects: 'project', initiatives: 'initiatives' }

export function CommandMenu({ onClose }) {
  const state = useStore(s => s)
  const [q, setQ] = useState('')
  const [step, setStep] = useState('root')
  const [active, setActive] = useState(0)
  const [issueId] = useState(() => contextIssue(null, true))
  const list = useRef(null)
  const issue = state.issues.find(i => i.id === issueId) || null

  const done = fn => () => { onClose(); setTimeout(fn, 0) }
  const sections = useMemo(() => {
    const t = norm(q).trim()
    const match = items => t ? items.filter(i => norm(i.label).includes(t)) : items
    if (issue && step === 'status') {
      return [{ label: `${issue.id} · Change status`, items: match(STATUSES.map(s => ({ id: s.id, label: s.label, node: <StatusIcon status={s.id} />, checked: issue.status === s.id, run: () => { patch('issues', issue.id, { status: s.id }); toast(`${issue.id} set to ${s.label}`); onClose() } }))) }]
    }
    if (issue && step === 'owner') {
      const people = [...state.people.map(p => ({ id: p.id, label: p.name, node: <Avatar person={p} size={16} />, checked: issue.assignee === p.id, run: () => { patch('issues', issue.id, { assignee: p.id }); toast(`${issue.id} assigned to ${p.name}`); onClose() } })),
        { id: 'none', label: 'Unassigned', icon: 'user', checked: !issue.assignee, run: () => { patch('issues', issue.id, { assignee: null }); toast(`${issue.id} unassigned`); onClose() } }]
      return [{ label: `${issue.id} · Assign owner`, items: match(people) }]
    }
    if (issue && step === 'due') {
      const opts = [...DUE.map(d => ({ id: d.label, label: d.label, trail: d.due, icon: 'calendar', checked: issue.due === d.due, run: () => { patch('issues', issue.id, { due: d.due, dueSort: d.sort, dueFull: d.due + ', 9:00 AM ICT' }); toast(`${issue.id} due ${d.due}`); onClose() } })),
        { id: 'none', label: 'No due date', icon: 'close', checked: !issue.due, run: () => { patch('issues', issue.id, { due: null, dueSort: null, dueFull: null }); toast(`Due date removed from ${issue.id}`); onClose() } }]
      return [{ label: `${issue.id} · Set due date`, items: match(opts) }]
    }

    const out = []
    if (issue) {
      out.push({ label: `${issue.id} · ${issue.title}`, items: match([
        { id: 'status', label: 'Change status…', node: <StatusIcon status={issue.status} />, shortcut: 'S', keep: true, run: () => { setStep('status'); setQ('') } },
        { id: 'owner', label: 'Assign owner…', icon: 'person', shortcut: 'A', keep: true, run: () => { setStep('owner'); setQ('') } },
        { id: 'due', label: 'Set due date…', icon: 'calendar', shortcut: 'D', keep: true, run: () => { setStep('due'); setQ('') } },
        ...(getRoute().path === '/issue/' + issue.id ? [] : [{ id: 'open', label: 'Open issue', icon: 'issues', run: done(() => navigate('/issue/' + issue.id)) }]),
        ...(issue.drafts?.length ? [{ id: 'review', label: 'Review draft', icon: 'mail', run: done(() => navigate('/review/' + issue.id)) }] : []),
      ]) })
    }
    out.push({ label: 'Legan', items: match([
      { id: 'draft', label: issue ? 'Ask Legan to draft' : 'Ask Legan…', icon: 'sparkle', shortcut: issue ? 'J' : undefined, run: done(() => actions.askLegan?.(undefined, issue ? { issue: issue.id } : undefined)) },
      ...(!issue || t ? [{ id: 'task', label: 'Start a task in Work', icon: 'asAction', run: done(() => navigate('/workbench')) }] : []),
    ]) })
    if (!issue || t) {
      out.push({ label: 'Create', items: match([{ id: 'new', label: 'New issue', icon: 'compose', shortcut: 'C', run: done(() => actions.newIssue?.()) }]) })
      out.push({ label: 'Go to', items: match([
        ...GO.map(([label, icon, to, keys]) => ({ id: to, label, icon, shortcut: keys, run: done(() => navigate(to)) })),
        ...state.teams.filter(x => x.joined).map(x => ({ id: 'team-' + x.id, label: x.name + ' issues', icon: x.icon, run: done(() => navigate(`/team/${x.id}/issues`)) })),
      ]) })
    }
    if (t) {
      const hits = searchAll(state, q).filter(h => h.type !== 'reviews')
      for (const g of group(hits)) {
        out.push({ label: g.label, items: g.items.slice(0, 4).map(h => ({ id: h.type + h.id, label: (h.code ? h.code + '  ' : '') + h.title, node: h.type === 'issues' ? <StatusIcon status={h.status} /> : <Icon name={TYPE_ICON[h.type]} />, trail: h.meta[0], run: done(() => navigate(h.to)) })) })
      }
      out.push({ label: 'Search', items: [{ id: 'search', label: `Search for “${q.trim()}”`, icon: 'search', run: done(() => navigate('/search?q=' + encodeURIComponent(q.trim()))) }] })
    }
    return out.filter(s => s.items.length)
  }, [q, step, issue, state.people, state.teams, state.issues, state.projects, state.documents, state.initiatives]) // eslint-disable-line

  const flat = sections.flatMap(s => s.items)
  useEffect(() => { setActive(0) }, [q, step])
  useEffect(() => { list.current?.querySelector('.cmd-row.active')?.scrollIntoView({ block: 'nearest' }) }, [active])

  const choose = it => it?.run?.()
  const onKey = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => (a + 1) % Math.max(1, flat.length)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => (a - 1 + flat.length) % Math.max(1, flat.length)) }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); choose(flat[active]) }
    else if (e.key === 'Backspace' && !q && step !== 'root') { e.preventDefault(); setStep('root') }
  }
  const placeholder = step === 'status' ? 'Change status to…' : step === 'owner' ? 'Assign to…' : step === 'due' ? 'Set due date…' : 'Type a command or search…'

  let n = -1
  return (
    <Dialog onClose={onClose} width={720} top={118} className="cmd" label="Command menu">
      <input className="cmd-input" autoFocus value={q} placeholder={placeholder} aria-label="Command" onChange={e => setQ(e.target.value)} onKeyDown={onKey} />
      <div className="cmd-list" ref={list}>
        {sections.map(s => (
          <section key={s.label}>
            <div className="cmd-label">{s.label}</div>
            {s.items.map(it => {
              const i = ++n
              return (
                <div key={it.id} className={'cmd-row' + (i === active ? ' active' : '')} role="option" aria-selected={i === active} onMouseMove={() => active !== i && setActive(i)} onMouseDown={e => e.preventDefault()} onClick={() => choose(it)}>
                  {it.node ?? <Icon name={it.icon} />}
                  <span className="cmd-text">{it.label}</span>
                  <span className="cmd-trail">
                    {it.trail && <em>{it.trail}</em>}
                    {it.shortcut && it.shortcut.split(' ').map((k, j) => <kbd key={j}>{k}</kbd>)}
                    {it.checked && <Icon name="check" />}
                  </span>
                </div>
              )
            })}
          </section>
        ))}
        {flat.length === 0 && <div className="cmd-none">No results</div>}
      </div>
    </Dialog>
  )
}
