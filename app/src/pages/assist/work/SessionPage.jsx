import { useDisplayPeople } from '../../../lib/presentation.js'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Avatar, Icon, IconButton, Menu, Panel, PriorityIcon, StatusIcon, WorkSpinner, priorityLabel, statusLabel, useHotkey, usePopover } from '../../../design-system'
import { useStore } from '../../../lib/store.js'
import { ReplyPill } from '../chat.jsx'
import { AGENT_NAME, isLive, latestRun } from '../agentSession.js'
import { followUp, markSeen, setSessionModel, stopWork } from '../sessions.js'
import { AGENTS, AGENT_IDS, modelOf } from '../../settings/computer.js'
import { SessionActivities, SessionBadge, SessionFiles, SessionPlan, SessionSources, sessionMenuItems } from '../SessionView.jsx'
import './session-page.css'

// Legan's work in one session, full-screen: on an issue, a document, or code on this computer.
function IssueWidget({ issue }) {
  const people = useDisplayPeople()
  const assignee = people.find(p => p.id === issue.assignee)
  return (
    <div className="as-widget">
      <a className="as-widget-link" href={'#/issue/' + issue.id}>
        <div className="as-widget-id">{issue.id}</div>
        <div className="as-widget-title">{issue.title}</div>
      </a>
      <div className="as-widget-foot">
        <span><StatusIcon status={issue.status} />{statusLabel(issue.status)}</span>
        <span><PriorityIcon priority={issue.priority} />{issue.priority === 'none' ? 'No priority' : priorityLabel(issue.priority)}</span>
        {assignee && <span><Avatar person={assignee} size={16} />{assignee.name}</span>}
        <a className="as-widget-act" href={'#/issue/' + issue.id}>
          <Icon name="asAction" />Open
        </a>
      </div>
    </div>
  )
}

// The same session as the issue's activity shows: what Legan did, its plan and files, and a reply that continues it.
export function SessionPage({ session }) {
  const issue = useStore(s => s.issues.find(i => i.id === session.issue))
  const root = useRef(null)
  const toggle = useRef(null)
  const end = useRef(null)
  const [compact, setCompact] = useState(false)
  const [requested, setRequested] = useState(null)
  const [text, setText] = useState('')
  const more = usePopover()
  const computer = useStore(s => s.computer) ?? {}
  // Like Linear, the details open from the header and start closed.
  const side = requested ?? false
  const run = latestRun(session)
  const live = isLive(run)
  useLayoutEffect(() => {
    const measure = () => setCompact(root.current.clientWidth < 804)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { document.title = session.title; return () => { document.title = 'Legan' } }, [session.title])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [session.activities.length])
  // The person is looking at the session, so what Legan has said is read.
  useEffect(() => { markSeen(session.id) }, [session.id, session.activities.length, live])
  const closeSide = () => {
    setRequested(false)
    requestAnimationFrame(() => toggle.current?.focus())
  }
  useHotkey('escape', closeSide, { enabled: compact && side })
  const send = () => { if (followUp(session.id, text)) setText('') }
  const agent = latestRun(session)?.agent ?? session.agent ?? computer.agent ?? AGENT_IDS[0]
  // The model picked here, else the one the last run used, else This computer's; the worker's own default shows as Default.
  const model = {
    value: session.model ?? latestRun(session)?.model ?? modelOf(computer, agent).value,
    placeholder: 'Default',
    options: AGENTS[agent].models.map(m => ({ value: m.value, label: m.label.replace(/^Claude /, '') })),
    onChange: value => setSessionModel(session.id, value),
  }
  // Like the sidebar row: the spinner while Legan works, otherwise what the session works on.
  const title = (
    <span className="as-sess-title">
      <span className="as-sess-mark">{live ? <WorkSpinner /> : <Icon name={session.document ? 'documents' : 'server'} />}</span>
      <span className="as-sess-name">{session.title}</span>
      <IconButton ref={more.ref} icon="more" label="Session options" pressed={more.open} onClick={more.toggle} />
    </span>
  )
  return (
    <div ref={root} className="as-session">
      <Panel hidden={compact && side} className={'as-sess' + (side ? ' split' : '')} title={title} bodyClassName="as-sess-body"
        actions={<IconButton ref={toggle} icon="asSideRight" label="Session details" aria-expanded={side} pressed={side} onClick={() => setRequested(!side)} />}>
        {more.open && <Menu anchor={more.anchor} onClose={more.close} width={220} items={sessionMenuItems(session, { workbench: true })} />}
        <div className="as-sess-scroll">
          <div className="as-sess-col as-ses-col">
            <SessionActivities session={session} />
            <div ref={end} />
          </div>
        </div>
        <div className="as-sess-col foot">
          <ReplyPill value={text} onChange={setText} onSend={send} onStop={() => stopWork(session.id)} busy={live} model={model} />
        </div>
      </Panel>
      {side && (
        <Panel as="aside" className="as-art" bodyClassName="as-art-content" aria-label="Session details"
          title={<span className="as-sess-name">Details</span>}
          actions={<IconButton autoFocus={compact} icon="close" label="Collapse details" onClick={closeSide} />}>
          <div className="as-ses-side">
            {issue && <IssueWidget issue={issue} />}
            <dl className="as-ses-props">
              <dt>Status</dt><dd><SessionBadge session={session} /></dd>
              <dt>Agent</dt><dd>{AGENT_NAME[run?.agent ?? session.agent]}</dd>
              {run?.model && <><dt>Model</dt><dd>{run.model}</dd></>}
            </dl>
            <SessionPlan plan={session.plan} />
            <SessionSources session={session} />
            <SessionFiles session={session} />
          </div>
        </Panel>
      )}
    </div>
  )
}

