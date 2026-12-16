import { useDisplayPeople } from '../../../lib/presentation.js'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Avatar, Icon, IconButton, Menu, Panel, PriorityIcon, StatusIcon, WorkSpinner, priorityLabel, statusLabel, useHotkey, usePopover } from '../../../design-system'
import { getState, useStore } from '../../../lib/store.js'
import { LatestPill, ReplyPill, stampOf, useFollow } from '../chat.jsx'
import { AGENT_NAME, isLive, latestRun } from '../agentSession.js'
import { followUp, markSeen, setSessionModel, stopWork } from '../sessions.js'
import { AGENTS, AGENT_IDS, modelOf } from '../../settings/computer.js'
import { SessionActivities, SessionBadge, SessionFiles, SessionPlan, SessionSources } from '../SessionView.jsx'
import { itemFor } from '../workList.js'
import { openRename, workItemMenu } from './rowMenu.jsx'
import { markUnread } from './triage.js'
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

// The same session as the issue's activity shows: when it started, what Legan did and said, its files, and a reply
// that continues it. The header has the session's menu, as its Work row does, and the details toggle.
export function SessionPage({ session }) {
  const issue = useStore(s => s.issues.find(i => i.id === session.issue))
  const root = useRef(null)
  const toggle = useRef(null)
  const [compact, setCompact] = useState(false)
  const [requested, setRequested] = useState(null)
  const [text, setText] = useState('')
  const more = usePopover()
  const computer = useStore(s => s.computer) ?? {}
  // Like Linear, the details open from the header and start closed.
  const side = requested ?? false
  const run = latestRun(session)
  const live = isLive(run)
  const follow = useFollow([session.activities.length, session.activities.at(-1), run?.state])
  useLayoutEffect(() => {
    const measure = () => setCompact(root.current.clientWidth < 804)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { document.title = session.title; return () => { document.title = 'Legan' } }, [session.title])
  // The person is looking at the session, so what Legan has said is read.
  useEffect(() => { markSeen(session.id) }, [session.id, session.activities.length, live])
  // Opening it reads it; Mark as unread from the header then holds until the person opens it again.
  useEffect(() => { if (session.markedUnread) markUnread(session.id, false) }, [session.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const closeSide = () => {
    setRequested(false)
    requestAnimationFrame(() => toggle.current?.focus())
  }
  useHotkey('escape', closeSide, { enabled: compact && side })
  useHotkey('shift+r', () => openRename(session.id))
  const send = () => {
    if (!followUp(session.id, text)) return
    setText('')
    follow.toEnd()
  }
  const agent = run?.agent ?? session.agent ?? computer.agent ?? AGENT_IDS[0]
  // The model picked here, else the one the last run used, else This computer's; the worker's own default shows as Default.
  // A run names its model in full ("claude-haiku-…"), so it matches the option it contains.
  const options = AGENTS[agent].models
  const ran = run?.model && options.find(m => run.model === m.value || run.model.includes(m.value))?.value
  const model = {
    value: session.model ?? ran ?? modelOf(computer, agent).value,
    placeholder: 'Default',
    options: options.map(m => ({ value: m.value, label: m.label.replace(/^Claude /, '') })),
    onChange: value => setSessionModel(session.id, value),
  }
  const stamp = stampOf(session.createdAt ?? session.activities[0]?.at)
  // Like the Work row: the spinner while Legan works, otherwise where the session works.
  const title = (
    <span className="as-sess-title">
      <span className="as-sess-mark">{live ? <WorkSpinner /> : <Icon name={session.document ? 'documents' : 'server'} />}</span>
      <span className="as-sess-name">{session.title}</span>
      <IconButton ref={more.ref} icon="more" label="Session options" aria-haspopup="menu" pressed={more.open} onClick={more.toggle} />
    </span>
  )
  return (
    <div ref={root} className="as-session">
      <Panel hidden={compact && side} className={'as-sess' + (side ? ' split' : '')} title={title} bodyClassName="as-sess-body"
        actions={<IconButton ref={toggle} icon="asSideRight" label="Session details" aria-expanded={side} pressed={side} onClick={() => setRequested(!side)} />}>
        {more.open && <Menu anchor={more.anchor} onClose={more.close} width={220} items={workItemMenu(itemFor(getState(), session.id) ?? { id: session.id }, { header: true })} />}
        <div ref={follow.ref} className="as-sess-scroll">
          <div className="as-sess-col as-ses-col">
            {stamp && <div className="as-stamp">{stamp}</div>}
            <SessionActivities session={session} />
            <SessionFiles session={session} />
          </div>
        </div>
        <div className="as-sess-col foot">
          <LatestPill follow={follow} />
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
