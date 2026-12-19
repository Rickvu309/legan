import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ActionMenu, DURATION, EASE, Icon, IconButton, Panel, PropertyList, PropertyRow, PropertySection, SplitView, StatusIcon, WorkSpinner, flyFrom, reduced, useHotkey, useToastClearance } from '../../../design-system'
import { getRoute, hrefTo, navigate, useRoute } from '../../../lib/router.js'
import { getState, useStore } from '../../../lib/store.js'
import { LatestPill, ReplyPill, stampOf, useFollow } from '../chat.jsx'
import { AGENT_NAME, isLive, latestRun, runSeconds } from '../../../lib/agent/agentSession.js'
import { followUp, markSeen, setSessionModel, stopRun } from '../sessions.js'
import { AGENTS, AGENT_IDS, computersOf, modelName, modelOf, workTarget } from '../../../lib/agent/computer.js'
import { dayAt, duration, useMinute } from '../time.js'
import { SessionActivities, SessionBadge, SessionFiles, SessionPlan, SessionSources, useCheckingOn, useWaiting } from '../SessionView.jsx'
import { sessionDocumentIds, useSessionDocuments } from '../sessionDocuments.js'
import { DocumentPane } from './DocumentPane.jsx'
import { DETAILS, paneHref, paneOf } from './paneQuery.js'
import { isDeck, itemFor, sessionName, threadDocumentId } from '../workList.js'
import { openRename, workItemMenu } from './rowMenu.jsx'
import { markUnread } from './triage.js'
import { useDraft } from '../drafts.js'
import { sendOrigin, takeSendOrigin } from './NewSession.jsx'
import { updateInbox } from '../runs.js'
import { pendingRerun } from '../rerun.js'
import { readOnSight } from '../../../lib/inbox.js'
import { replyDraftKey, usePendingReply, useReplySending } from '../replies.js'
import { promptTitle } from '../quote.js'
import { QuoteChip, removeQuoteOnBackspace } from '../QuotedText.jsx'
import { useReplySources } from '../replySources.js'
import './session-page.css'

const NO_COMPUTER = {}
const SENT_WITHIN = 500
const sentJustNow = () => sendOrigin && performance.now() - sendOrigin.at < SENT_WITHIN ? sendOrigin : null

function useArrivalFromHome(column, reply) {
  const [origin] = useState(sentJustNow)
  useLayoutEffect(() => {
    if (!origin) return
    takeSendOrigin()
    reply.current?.focus({ preventScroll: true })
    const bubble = column.current?.querySelector('.ses-prompt:not(.ses-request) .as-bubble')
    if (!bubble) return
    const motion = reduced()
      ? bubble.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATION.base, easing: EASE.out })
      : flyFrom(origin, bubble)
    return () => motion?.cancel()
  }, [origin, column, reply])
  return !!origin
}

function useRunComputerName(run) {
  return useStore(s => {
    const record = s.agentRuns?.find(r => r.id === run?.id)
    const id = record?.machine ?? record?.requestedMachine ?? run?.requestedMachine
    return id ? computersOf(s).list.find(c => c.id === id)?.name ?? null : null
  })
}

function SessionDetails({ session, issue, run, docs, onOpenDocument }) {
  const project = useStore(s => s.projects.find(p => p.id === (session.project ?? issue?.project)) ?? null)
  const computer = useRunComputerName(run)
  const now = useMinute()
  const worked = session.runs.reduce((sum, r) => sum + (runSeconds(r, Date.parse(now)) ?? 0), 0)
  const started = dayAt(session.createdAt ?? session.activities[0]?.at, now)
  const last = dayAt(session.activities.at(-1)?.at, now)
  const model = modelName(run?.model ?? session.model)
  return (
    <div className="as-ses-side">
      <PropertyList>
        <PropertySection>
          <PropertyRow label="Status"><SessionBadge session={session} /></PropertyRow>
          <PropertyRow icon="agent" label="Agent">{AGENT_NAME[run?.agent ?? session.agent]}</PropertyRow>
          {model && <PropertyRow icon="sparkle" label="Model">{model}</PropertyRow>}
          {computer && <PropertyRow icon="computer" label="Computer">{computer}</PropertyRow>}
          {started && <PropertyRow icon="calendar" label="Started">Started {started}</PropertyRow>}
          {last && <PropertyRow icon="clock" label="Last activity">Last activity {last}</PropertyRow>}
          {worked > 0 && <PropertyRow icon="server" label="Worked">Worked for {duration(worked)}</PropertyRow>}
          {issue && <PropertyRow icon={<StatusIcon status={issue.status} />} label="Work item" href={hrefTo('/issue/' + issue.id)}>{issue.id} {issue.title}</PropertyRow>}
          {project && <PropertyRow icon="projects" label="Project" href={hrefTo('/project/' + project.id)}>{project.name}</PropertyRow>}
          {docs.map(doc => <PropertyRow key={doc.id} icon={isDeck(doc) ? 'deck' : 'docRow'} label={isDeck(doc) ? 'Deck' : 'Document'} onClick={() => onOpenDocument(doc.id)}>{doc.title?.trim() || 'Untitled'}</PropertyRow>)}
        </PropertySection>
      </PropertyList>
      <SessionPlan plan={session.plan} />
      <SessionSources session={session} />
      <SessionFiles session={session} />
    </div>
  )
}

function useNoticeRead(id) {
  const unread = useStore(s => s.inbox.some(n => n.session === id && !n.read && readOnSight(n)))
  useEffect(() => {
    if (!unread) return undefined
    const read = () => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return
      updateInbox(list => list.map(n => (n.session === id && !n.read && readOnSight(n) ? { ...n, read: true } : n)))
    }
    read()
    document.addEventListener('visibilitychange', read)
    window.addEventListener('focus', read)
    return () => {
      document.removeEventListener('visibilitychange', read)
      window.removeEventListener('focus', read)
    }
  }, [id, unread])
}

function usePane(session, docs) {
  const { query } = useRoute()
  const closed = useRef(false)
  const known = useRef(null)
  known.current ??= new Set(sessionDocumentIds(session))
  const ids = docs.map(d => d.id)
  const { open, tab, expanded } = paneOf(query, ids)
  const write = next => {
    const route = getRoute()
    navigate(paneHref(route, { open, tab, expanded, ...next }), { replace: true })
  }
  useEffect(() => {
    const fresh = docs.filter(d => !known.current.has(d.id))
    if (!fresh.length) return
    for (const d of fresh) known.current.add(d.id)
    if (closed.current || document.visibilityState !== 'visible') return
    write({ open: true, tab: fresh.at(-1).id })
  }, [docs]) // eslint-disable-line react-hooks/exhaustive-deps
  return {
    open,
    tab,
    expanded,
    document: open && tab !== DETAILS ? tab : null,
    show: (next = tab) => write({ open: true, tab: next }),
    setTab: next => write({ tab: next }),
    setExpanded: next => write({ expanded: next }),
    close: () => {
      closed.current = true
      write({ open: false, expanded: false })
    },
  }
}

function useQuoteBack(session, setQuote) {
  const pending = usePendingReply(session)
  const failed = pending?.state === 'failed' && pending.quote ? pending : null
  useEffect(() => {
    if (failed) setQuote(current => current ?? failed.quote)
  }, [failed?.requestId]) // eslint-disable-line react-hooks/exhaustive-deps
}

export function SessionPage({ session, back = null }) {
  const issue = useStore(s => s.issues.find(i => i.id === session.issue))
  const toggle = useRef(null)
  const reply = useRef(null)
  const column = useRef(null)
  const arrived = useArrivalFromHome(column, reply)
  const foot = useRef(null)
  const [text, setText] = useDraft(replyDraftKey(session.id))
  const sending = useReplySending(session)
  const attach = useReplySources(session)
  const [quote, setQuote] = useState(null)
  useQuoteBack(session, setQuote)
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const { target, agentIds } = useMemo(() => workTarget(computer, listed), [computer, listed])
  const docs = useSessionDocuments(session)
  const pane = usePane(session, docs)
  const run = latestRun(session)
  const record = useStore(s => s.agentRuns?.find(r => r.id === run?.id))
  const live = isLive(run)
  const starting = useStore(s => !!pendingRerun(session, s.rerunning?.[session.id]))
  const waiting = useWaiting(session)
  const checking = useCheckingOn(run)
  const follow = useFollow([session.activities.length, session.activities.at(-1), run?.state])
  const name = sessionName(session, issue)
  useEffect(() => { document.title = name; return () => { document.title = 'Legan' } }, [name])
  useEffect(() => { markSeen(session.id) }, [session.id, session.activities.length, live])
  useNoticeRead(session.id)
  useToastClearance(foot)
  useEffect(() => { if (session.markedUnread) markUnread(session.id, false) }, [session.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const closePane = () => {
    pane.close()
    requestAnimationFrame(() => toggle.current?.focus())
  }
  useHotkey('escape', () => (pane.expanded ? pane.setExpanded(false) : closePane()), { enabled: pane.open })
  useHotkey('shift+r', () => openRename(session.id))
  const send = () => {
    const asked = quote && { label: quote.label, text: quote.text }
    if (followUp(session.id, text, { documentId: quote?.documentId ?? pane.document ?? undefined, quote: asked, ...attach.sent() })) {
      attach.clear()
      if (asked) setQuote(null)
      follow.toEnd()
    }
  }
  const agent = run?.agent ?? session.agent ?? [computer.agent].find(id => agentIds.includes(id)) ?? agentIds[0] ?? AGENT_IDS[0]
  const options = AGENTS[agent].models
  const known = value => value && (options.find(m => m.value === value) ?? options.find(m => value.includes(m.value)))?.value
  const model = agentIds.includes(agent) ? {
    value: session.model ?? known(run?.model) ?? known(record?.requestedModel) ?? known(modelOf(target, agent).value),
    placeholder: 'Default',
    options: options.map(m => ({ value: m.value, label: m.short })),
    onChange: value => setSessionModel(session.id, value),
  } : undefined
  const stamp = stampOf(session.createdAt ?? session.activities[0]?.at)
  const title = (
    <span className={'as-sess-title' + (arrived ? ' fade-in' : '')}>
      <span className="as-sess-mark">{starting || (live && !waiting && !checking && run.state !== 'stopping') ? <WorkSpinner /> : <Icon name={threadDocumentId(session) ? (isDeck(docs.find(d => d.id === threadDocumentId(session))) ? 'deck' : 'documents') : 'server'} />}</span>
      <span className="as-sess-name">{name}</span>
      <ActionMenu label="Session options" size="md" align="start" width={220}
        items={() => workItemMenu(itemFor(getState(), session.id) ?? { id: session.id }, { header: true })} />
    </span>
  )
  const askAbout = (reference, narrow) => {
    setQuote(reference)
    if (!narrow) return reply.current?.focus({ preventScroll: true })
    pane.close()
    requestAnimationFrame(() => reply.current?.focus({ preventScroll: true }))
  }
  const paneLabel = docs.length ? 'Documents and details' : 'Session details'
  const drawPane = pane.open && (({ narrow }) => (
    <DocumentPane docs={docs} tab={pane.tab} onTab={pane.setTab} expanded={pane.expanded} onExpand={pane.setExpanded} onClose={closePane} narrow={narrow}
      onAskLegan={() => reply.current?.focus()} onAskAbout={reference => askAbout(reference, narrow)} details={<SessionDetails session={session} issue={issue} run={run} docs={docs} onOpenDocument={id => pane.show(id)} />} />
  ))
  return (
    <SplitView id="work-session" label={docs.length ? 'document pane' : 'session details'} className="as-session" expanded={pane.expanded} pane={drawPane}>
      <Panel className={'as-sess' + (pane.open ? ' is-split' : '')} title={back ? <>{back}{title}</> : title} bodyClassName="as-sess-body"
        actions={<IconButton ref={toggle} icon="asSideRight" label={paneLabel} aria-expanded={pane.open} pressed={pane.open} onClick={() => (pane.open ? closePane() : pane.show())} />}>
        <div ref={follow.ref} className="as-sess-scroll">
          <div ref={column} className="as-sess-col as-ses-col">
            {stamp && <div className="as-stamp">{stamp}</div>}
            <SessionActivities session={session} showRequest openDocument={pane.document} onOpenDocument={id => pane.show(id)}
              onReply={a => { setQuote({ label: promptTitle(a.body), text: a.body }); reply.current?.focus() }} />
            <SessionFiles session={session} />
          </div>
        </div>
        <div ref={foot} className={'as-sess-col foot' + (arrived ? ' fade-in' : '')}
          onKeyDownCapture={e => removeQuoteOnBackspace(e, { quote, value: text, onRemove: () => setQuote(null) })}>
          <LatestPill follow={follow} />
          <QuoteChip quote={quote} onRemove={() => { setQuote(null); reply.current?.focus({ preventScroll: true }) }} />
          <ReplyPill value={text} onChange={setText} onSend={send} onStop={() => stopRun(session.id)} busy={live} sending={sending} stopping={run?.state === 'stopping'} model={model} inputRef={reply} {...attach.pill} />
        </div>
      </Panel>
    </SplitView>
  )
}
