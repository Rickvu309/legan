import { useDisplayPeople } from '../../../lib/presentation.js'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ActionMenu, Avatar, Icon, IconButton, Panel, PriorityIcon, StatusIcon, WorkSpinner, priorityLabel, statusLabel, useHotkey } from '../../../design-system'
import { hrefTo } from '../../../lib/router.js'
import { getState, useStore } from '../../../lib/store.js'
import { LatestPill, ReplyPill, stampOf, useFollow } from '../chat.jsx'
import { AGENT_NAME, isLive, latestRun } from '../../../lib/agent/agentSession.js'
import { followUp, markSeen, setSessionModel, stopWork } from '../sessions.js'
import { AGENTS, AGENT_IDS, modelOf, workTarget } from '../../../lib/agent/computer.js'
import { SessionActivities, SessionBadge, SessionDocument, SessionFiles, SessionPlan, SessionSources, useWaiting } from '../SessionView.jsx'
import { itemFor, sessionName } from '../workList.js'
import { openRename, workItemMenu } from './rowMenu.jsx'
import { markUnread } from './triage.js'
import { useDraft } from '../drafts.js'
import './session-page.css'

const NO_COMPUTER = {}

function IssueWidget({ issue }) {
  const people = useDisplayPeople()
  const assignee = people.find(p => p.id === issue.assignee)
  return (
    <div className="as-widget">
      <a className="as-widget-link" href={hrefTo('/issue/' + issue.id)}>
        <div className="as-widget-id">{issue.id}</div>
        <div className="as-widget-title">{issue.title}</div>
      </a>
      <div className="as-widget-foot">
        <span><StatusIcon status={issue.status} />{statusLabel(issue.status)}</span>
        <span><PriorityIcon priority={issue.priority} />{issue.priority === 'none' ? 'No priority' : priorityLabel(issue.priority)}</span>
        {assignee && <span><Avatar person={assignee} size={16} />{assignee.name}</span>}
        <a className="as-widget-act" href={hrefTo('/issue/' + issue.id)}>
          <Icon name="asAction" />Open
        </a>
      </div>
    </div>
  )
}

export function SessionPage({ session }) {
  const issue = useStore(s => s.issues.find(i => i.id === session.issue))
  const root = useRef(null)
  const toggle = useRef(null)
  const [compact, setCompact] = useState(false)
  const [requested, setRequested] = useState(null)
  const [text, setText] = useDraft(`session:${session.id}`)
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const { target, agentIds } = useMemo(() => workTarget(computer, listed), [computer, listed])
  const side = requested ?? false
  const run = latestRun(session)
  const record = useStore(s => s.agentRuns?.find(r => r.id === run?.id))
  const live = isLive(run)
  const waiting = useWaiting(session)
  const note = run?.state === 'stopping' ? 'Stopping…' : null
  const follow = useFollow([session.activities.length, session.activities.at(-1), run?.state])
  useLayoutEffect(() => {
    const measure = () => setCompact(root.current.clientWidth < 804)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])
  const name = sessionName(session, issue)
  useEffect(() => { document.title = name; return () => { document.title = 'Legan' } }, [name])
  useEffect(() => { markSeen(session.id) }, [session.id, session.activities.length, live])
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
  const agent = run?.agent ?? session.agent ?? [computer.agent].find(id => agentIds.includes(id)) ?? agentIds[0] ?? AGENT_IDS[0]
  const options = AGENTS[agent].models
  const known = value => value && (options.find(m => m.value === value) ?? options.find(m => value.includes(m.value)))?.value
  const model = agentIds.includes(agent) ? {
    value: session.model ?? known(run?.model) ?? known(record?.requestedModel) ?? known(modelOf(target, agent).value),
    placeholder: 'Default',
    options: options.map(m => ({ value: m.value, label: m.label.replace(/^Claude /, '') })),
    onChange: value => setSessionModel(session.id, value),
  } : undefined
  const stamp = stampOf(session.createdAt ?? session.activities[0]?.at)
  const title = (
    <span className="as-sess-title">
      <span className="as-sess-mark">{live && !waiting ? <WorkSpinner /> : <Icon name={session.document ? 'documents' : 'server'} />}</span>
      <span className="as-sess-name">{name}</span>
      <ActionMenu label="Session options" size="md" align="start" width={220}
        items={() => workItemMenu(itemFor(getState(), session.id) ?? { id: session.id }, { header: true })} />
    </span>
  )
  return (
    <div ref={root} className="as-session">
      <Panel hidden={compact && side} className={'as-sess' + (side ? ' split' : '')} title={title} bodyClassName="as-sess-body"
        actions={<IconButton ref={toggle} icon="asSideRight" label="Session details" aria-expanded={side} pressed={side} onClick={() => setRequested(!side)} />}>
        <div ref={follow.ref} className="as-sess-scroll">
          <div className="as-sess-col as-ses-col">
            {stamp && <div className="as-stamp">{stamp}</div>}
            <SessionActivities session={session} showRequest />
            {note && <p className="ses-note" role="status">{note}</p>}
            <SessionDocument session={session} />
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
            <SessionDocument session={session} />
            <SessionPlan plan={session.plan} />
            <SessionSources session={session} />
            <SessionFiles session={session} />
          </div>
        </Panel>
      )}
    </div>
  )
}
