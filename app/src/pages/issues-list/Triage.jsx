// A team's Triage: requests that arrived by email or Telegram, waiting for someone to accept or decline them (Linear Asks).
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Chip, Collection, Crumbs, EmptyState, Inline, Menu, Row, SelectionBar, StatusIcon, Text, statusLabel, useHotkey } from '../../design-system'
import { getRoute, navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { useTime } from '../../lib/presentation.js'
import { actions } from '../../shell/actions.js'
import { availableTeam } from '../org/teamState.js'
import { openDecline } from '../issue/TriageActions.jsx'
import { openFromList } from '../issue/issueNav.js'
import { sendTestMessage } from '../settings/channels.js'
import { SOURCES, TRIAGE, defaultStatus, inTriage, triageTeam } from './triage.js'
import { acceptIssues } from './triageActions.js'
import { noAnchor } from './Parts.jsx'
import './issues-list.css'

const dayFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const fullFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function TriageRow({ issue, focused, selected, selecting, onOpen, onSelect, onContext, onHover, rowRef }) {
  const time = useTime()
  const src = issue.source && SOURCES[issue.source.kind]
  return (
    <Row role="listitem" ref={rowRef} data-id={issue.id} className="issue-row il-row" title={issue.title} selectLabel={'Select ' + issue.id}
      focused={focused} selected={selected} selecting={selecting} onOpen={onOpen} onSelect={onSelect}
      onContextMenu={onContext} onMouseEnter={onHover}
      leading={<>
        <Text variant="id" tone="muted" className="id issue-key">{issue.id}</Text>
        <span className="list-cell list-status" title="Triage"><StatusIcon status={TRIAGE} /></span>
      </>}
      trailing={
        <Inline as="span" gap={1} className="issue-meta">
          {src && <Chip icon={src.icon}>{src.label}</Chip>}
          {issue.source?.from && <Text tone="muted" truncate className="tri-row-from">{issue.source.from}</Text>}
          {issue.source?.at && <span className="list-cell issue-due" title={time(fullFmt.format(new Date(issue.source.at)))}><span className="date">{dayFmt.format(new Date(issue.source.at))}</span></span>}
        </Inline>
      } />
  )
}

export function Triage({ params }) {
  const teamId = params.id
  const team = useStore(s => s.teams.find(t => t.id === teamId && availableTeam(t)))
  const issues = useStore(s => s.issues)
  const channels = useStore(s => s.channels)
  const teams = useStore(s => s.teams)
  const list = useMemo(() => inTriage(issues, teamId), [issues, teamId])
  const ids = useMemo(() => list.map(i => i.id), [list])
  const [focusId, setFocusId] = useState(null)
  const [sel, setSel] = useState(() => new Set())
  const [menu, setMenu] = useState(null)
  const hover = useRef(null)
  const rows = useRef({})
  useEffect(() => {
    if (focusId && !ids.includes(focusId)) setFocusId(null)
    if ([...sel].some(id => !ids.includes(id))) setSel(new Set([...sel].filter(id => ids.includes(id))))
  }, [ids, focusId, sel])

  const targets = () => sel.size ? ids.filter(id => sel.has(id)) : (focusId ?? hover.current) ? [focusId ?? hover.current] : []
  const accept = (t = targets()) => { if (t.length) { acceptIssues(t); setSel(new Set()) } }
  const decline = (t = targets()) => { if (t.length) openDecline(t, () => setSel(new Set())) }
  const open = id => openFromList(id, { ids, to: getRoute().raw, crumbs: [{ label: team.name, icon: team.icon || 'teamClient', to: '/team/' + teamId }, { label: 'Triage' }] })
  const move = dir => {
    if (!ids.length) return
    const at = ids.indexOf(focusId ?? hover.current ?? '')
    const next = ids[Math.min(ids.length - 1, Math.max(0, at < 0 ? (dir > 0 ? 0 : ids.length - 1) : at + dir))]
    setFocusId(next)
    rows.current[next]?.scrollIntoView({ block: 'nearest' })
  }
  const toggle = id => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  useHotkey('j|arrowdown', () => move(1))
  useHotkey('k|arrowup', () => move(-1))
  useHotkey('enter', () => focusId && open(focusId), { enabled: !!focusId })
  useHotkey('x', () => { const id = focusId ?? hover.current; if (id) { toggle(id); setFocusId(id) } })
  useHotkey('1|a', () => accept())
  useHotkey('2', () => decline())
  useHotkey('escape', () => { if (sel.size) setSel(new Set()); else setFocusId(null) })

  if (!team) {
    return <Collection title="Triage"><EmptyState title="Team not found" text="This team was moved or never existed."><Button kind="primary" onClick={() => navigate('/teams')}>All teams</Button></EmptyState></Collection>
  }

  const feeding = Object.entries(channels).filter(([, ch]) => ch.status === 'connected' && triageTeam(ch, teams)?.id === teamId).map(([kind]) => kind)
  const empty = (
    <EmptyState illustration="issues" variant="feature" title="Triage"
      text={feeding.length
        ? `Requests sent by ${feeding.map(k => SOURCES[k].label).join(' and ')} land here. Accept one to add it to ${team.name}, or decline it.`
        : `Connect Email or Telegram and requests land here. Accept one to add it to ${team.name}, or decline it.`}>
      {feeding.length
        ? <Button kind="primary" onClick={() => sendTestMessage(feeding[0])}>Send a test message</Button>
        : <Button kind="primary" onClick={() => navigate('/settings/connections/email')}>Connect email</Button>}
    </EmptyState>
  )
  const rowMenu = t => [
    { id: 'accept', label: `Accept to ${statusLabel(defaultStatus(team))}`, icon: 'check', shortcut: '1', onSelect: () => accept(t) },
    { id: 'decline', label: 'Decline…', icon: 'close', shortcut: '2', onSelect: () => decline(t) },
    { separator: true },
    { id: 'open', label: 'Open issue', icon: 'issues', onSelect: () => open(t[0]), disabled: t.length > 1 },
  ]

  return (
    <Collection label="Triage" title={<Crumbs items={[{ label: team.name, to: '/team/' + teamId }, { label: 'Triage' }]} />}
      create={{ label: 'New issue', onClick: () => actions.newIssue?.({ team: teamId, status: TRIAGE }) }}
      onMouseLeave={() => { hover.current = null }}
      footer={<SelectionBar count={sel.size} onClear={() => setSel(new Set())} actions={[
        { id: 'accept', label: 'Accept', icon: 'check', shortcut: '1', onClick: () => accept() },
        { id: 'decline', label: 'Decline', icon: 'close', shortcut: '2', onClick: () => decline() },
      ]} />}>
      {list.length === 0 ? empty : (
        <div className="il-list" role="list" aria-label="Triage" style={{ '--issue-key-width': Math.max(...ids.map(id => id.length), 5) + 'ch' }}>
          {list.map(issue => (
            <TriageRow key={issue.id} issue={issue} focused={focusId === issue.id} selected={sel.has(issue.id)} selecting={sel.size > 0}
              rowRef={el => { if (el) rows.current[issue.id] = el; else delete rows.current[issue.id] }}
              onOpen={e => { if (e.metaKey || e.ctrlKey || e.shiftKey) { e.preventDefault(); toggle(issue.id) } else open(issue.id) }}
              onSelect={() => toggle(issue.id)} onHover={() => { hover.current = issue.id }}
              onContext={e => { e.preventDefault(); setMenu({ anchor: noAnchor(e.clientX, e.clientY), ids: sel.has(issue.id) ? ids.filter(id => sel.has(id)) : [issue.id] }) }} />
          ))}
        </div>
      )}
      {menu && <Menu anchor={menu.anchor} onClose={() => setMenu(null)} width={220} items={rowMenu(menu.ids)} />}
    </Collection>
  )
}
