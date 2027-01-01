import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react'
import type { Doc, Issue } from '../../../../../shared/index.ts'
import { ActionMenu, Button, DURATION, EASE, Icon, IconButton, ModelLogo, Panel, PropertyList, PropertyRow, PropertySection, SplitView, StatusIcon, WorkSpinner, flyFrom, reduced, useHotkey, useToastClearance } from '../../../design-system/index.ts'
import { getRoute, hrefTo, navigate, useRoute } from '../../../lib/router.ts'
import { isOwnChat } from '../../../lib/rights/rights.ts'
import { productOf } from '../../../lib/places/places.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { ReplyPill, stampOf } from '../chat.tsx'
import { goesOnByItself } from '../waitingReplies.ts'
import { takesNow } from '../messagesNow.ts'
import { takesLine } from '../waitingLine.ts'
import { EditedAnswer } from '../EditedAnswer.tsx'
import { useSendWhenChecked } from '../sendWhenChecked.ts'
import { LatestPill, useFollow } from '../kit/follow.tsx'
import { AGENT_NAME, isLive, latestRun, runSeconds } from '../../../lib/agent/agentSession.ts'
import { followUp, markSeen, setSessionModel, stopRun } from '../sessions.ts'
import { modelRan, picksModel, runModel } from '../runModel.ts'
import { SuggestedMove } from '../SuggestedMove.tsx'
import { AskFirst } from '../AskFirst.tsx'
import { MessagesUsed } from '../MessagesUsed.tsx'
import { SubagentsBlock } from '../SubagentsBlock.tsx'
import { Talks } from '../Talks.tsx'
import { countOf, stopsAlso, subagentsOf } from '../subagents.ts'
import { useReadSubagents } from '../subagentsRead.ts'
import { computersOf, modelName, modelsOf } from '../../../lib/agent/computer.ts'
import { AccountLine, usesText } from '../AccountLine.tsx'
import { useRunRecord, useWorkTarget } from '../workTarget.ts'
import { dayAt, duration, useMinute } from '../time.ts'
import { SessionActivities, SessionBadge, SessionFiles, SessionPlan, SessionSources, useCheckingOn } from '../SessionView.tsx'
import { useWaiting } from '../../../lib/waiting/waiting.ts'
import { sessionDocumentIds, useSessionDocuments } from '../sessionDocuments.ts'
import { DocumentPane } from './DocumentPane.tsx'
import type { SlideCount } from './deckPreview.ts'
import { SlideSteps, useBuildingDeck } from './buildingDeck.ts'
import { DETAILS, paneHref, paneOf } from './paneQuery.ts'
import { arrive, isWriting } from './paneArrivals.ts'
import { isDeck, itemFor, sessionName, threadDocumentId } from '../workList.ts'
import { openRename, workItemMenu } from './rowMenu.tsx'
import { markUnread } from './triage.ts'
import { useDraft } from '../drafts.ts'
import { sendOrigin, takeSendOrigin } from './NewSession.tsx'
import { updateInbox } from '../runs.ts'
import { pendingRerun } from '../rerun.ts'
import { readOnSight } from '../../../lib/inbox.ts'
import { replyDraftKey, usePendingReply, useReplySending } from '../replies.ts'
import { promptTitle } from '../kit/quote.ts'
import { QuoteChip, removeQuoteOnBackspace } from '../kit/QuotedText.tsx'
import { useReplySources } from '../replySources.ts'
import { useChatMentions } from '../otherChats.ts'
import { keepExtras, useKeptExtras } from '../keptExtras.ts'
import { quotedFrom } from '../followUpInput.ts'
import './session-page.css'
import { documentMark } from '../../../lib/documentMark.ts'

type Session = ComponentProps<typeof SessionBadge>['session']

type Run = Session['runs'][number]

type NamedSession = Parameters<typeof sessionName>[0]

type ModelSession = NonNullable<Parameters<typeof runModel>[0]['session']>

type ThreadSession = Parameters<typeof threadDocumentId>[0]

type Quote = { label: string; text: string; runId?: string | undefined; documentId?: string | undefined }

type Pane = Partial<Parameters<typeof paneHref>[1]>

type DetailsProps = {
  session: Session
  issue: Issue | undefined
  run: Run | undefined
  docs: Doc[]
  onOpenDocument: (id: string) => void
}

const SENT_WITHIN = 500
const sentJustNow = () => sendOrigin && performance.now() - sendOrigin.at < SENT_WITHIN ? sendOrigin : null

function useArrivalFromHome(column: RefObject<HTMLElement | null>, reply: RefObject<HTMLTextAreaElement | null>) {
  const [origin] = useState(sentJustNow)
  useLayoutEffect(() => {
    if (!origin) return
    takeSendOrigin()
    reply.current?.focus({ preventScroll: true })
    const bubble = column.current?.querySelector<HTMLElement>('.ses-prompt:not(.ses-request) .as-bubble')
    if (!bubble) return
    const motion = reduced()
      ? bubble.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATION.base, easing: EASE.out })
      : flyFrom(origin, bubble)
    return () => motion?.cancel()
  }, [origin, column, reply])
  return !!origin
}

function useRunComputerName(run: Run | undefined) {
  return useStore(s => {
    const record = s.agentRuns?.find(r => r.id === run?.id)
    const id = record?.machine ?? record?.requestedMachine ?? run?.requestedMachine
    return id ? computersOf(s).list.find(c => c.id === id)?.name ?? null : null
  })
}

function SessionDetails({ session, issue, run, docs, onOpenDocument }: DetailsProps) {
  const project = useStore(s => s.projects.find(p => p.id === (session.project ?? issue?.project)) ?? null)
  const computer = useRunComputerName(run)
  const now = useMinute()
  const agent = run?.agent ?? session.agent
  const worked = session.runs.reduce((sum, r) => sum + (runSeconds(r, Date.parse(now)) ?? 0), 0)
  const started = dayAt(session.createdAt ?? session.activities[0]?.at, now)
  const last = dayAt(session.activities.at(-1)?.at, now)
  const record = useRunRecord(run?.id)
  const model = run?.model ? modelRan(run, record) : modelName(session.model, run?.agent ?? session.agent)
  return (
    <div className="as-ses-side">
      <PropertyList>
        <PropertySection>
          <PropertyRow label="Status"><SessionBadge session={session} /></PropertyRow>
          {agent && <PropertyRow icon="agent" label="Agent">{AGENT_NAME[agent]}</PropertyRow>}
          {model && <PropertyRow icon="sparkle" label="Model">{model}</PropertyRow>}
          {computer && <PropertyRow icon="computer" label="Computer">{computer}</PropertyRow>}
          {started && <PropertyRow icon="calendar" label="Started">{started}</PropertyRow>}
          {last && <PropertyRow icon="clock" label="Last activity">{last}</PropertyRow>}
          {worked > 0 && <PropertyRow icon="server" label="Worked">{duration(worked)}</PropertyRow>}
          {issue && <PropertyRow icon={<StatusIcon status={issue.status} />} label="Issue" href={hrefTo('/issue/' + issue.id)}>{issue.id} {issue.title}</PropertyRow>}
          {project && <PropertyRow icon="projects" label="Project" href={hrefTo('/project/' + project.id)}>{project.name}</PropertyRow>}
          {docs.map(doc => <PropertyRow key={doc.id} icon={documentMark(doc)} label={isDeck(doc) ? 'Deck' : 'Document'} onClick={() => onOpenDocument(doc.id)}>{doc.title?.trim() || 'Untitled'}</PropertyRow>)}
        </PropertySection>
      </PropertyList>
      <SessionPlan plan={session.plan} />
      <SessionSources session={session} />
      <SessionFiles session={session} />
    </div>
  )
}

function useNoticeRead(id: string) {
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

function usePane(session: Session, docs: Doc[]) {
  const { query } = useRoute()
  const closed = useRef(false)
  const known = useRef<Set<string> | null>(null)
  known.current ??= new Set(sessionDocumentIds(session))
  const waiting = useRef<readonly string[]>([])
  const ids = docs.map(d => d.id)
  const { open, tab, expanded } = paneOf(query, ids)
  const write = (next: Pane) => {
    waiting.current = []
    const route = getRoute()
    navigate(paneHref(route, { open, tab, expanded, ...next }), { replace: true })
  }
  const take = (fresh: readonly string[]) => {
    const next = arrive({
      fresh, waiting: waiting.current, ids, closed: closed.current, visible: document.visibilityState === 'visible',
      reading: open && tab !== DETAILS, writing: isWriting(document.activeElement),
    })
    waiting.current = next.waiting
    if (next.open) write({ open: true, tab: next.open })
  }
  useEffect(() => {
    const fresh = ids.filter(id => !known.current!.has(id))
    if (!fresh.length) return
    for (const id of fresh) known.current!.add(id)
    take(fresh)
  }, [docs]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const back = () => take([])
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  })
  return {
    open,
    tab,
    expanded,
    document: open && tab !== DETAILS ? tab : null,
    show: (next: string = tab) => write({ open: true, tab: next }),
    setTab: (next: string) => write({ tab: next }),
    setExpanded: (next: boolean) => write({ expanded: next }),
    gone: () => write({ open: false, expanded: false }),
    close: () => {
      closed.current = true
      write({ open: false, expanded: false })
    },
  }
}

function useQuoteBack(session: Session, quote: Quote | null, setQuote: (next: Quote | null) => void) {
  const pending = usePendingReply(session)
  const failed = pending?.state === 'failed' && pending.quote ? pending : null
  useEffect(() => {
    if (failed && !quote) setQuote(failed.quote!)
  }, [failed?.requestId]) // eslint-disable-line react-hooks/exhaustive-deps
}

type NoticeTools = { items: ReturnType<typeof workItemMenu>; anchor: RefObject<HTMLButtonElement | null> }

export function SessionPage({ session, back = null, notice }: { session: Session; back?: ReactNode; notice?: NoticeTools }) {
  const issue = useStore(s => s.issues.find(i => i.id === session.issue))
  const toggle = useRef<HTMLButtonElement>(null)
  const reply = useRef<HTMLTextAreaElement>(null)
  const mentions = useChatMentions(session.id)
  const column = useRef<HTMLDivElement>(null)
  const arrived = useArrivalFromHome(column, reply)
  const foot = useRef<HTMLDivElement>(null)
  const [text, setText] = useDraft(replyDraftKey(session.id))
  const sending = useReplySending(session)
  const lines = useStore(s => takesLine(session, s))
  const takes = useStore(s => takesNow(session, s))
  const attach = useReplySources(session)
  const { quote, quoted, original } = useKeptExtras(replyDraftKey(session.id))
  const setQuote = (next: Quote | null) => keepExtras(replyDraftKey(session.id), { quote: next })
  useQuoteBack(session, quote, setQuote)
  const docs = useSessionDocuments(session)
  const [slideSteps, setSlideSteps] = useState<SlideCount | null>(null)
  const { building, docs: shownDocs } = useBuildingDeck(session, slideSteps, issue, docs)
  const pane = usePane(session, shownDocs)
  const { target, agentIds, uses, edit } = useWorkTarget({
    kind: threadDocumentId(session as ThreadSession) ? 'document' : 'chat', sessionId: session.id, documentId: quote?.documentId ?? pane.document,
    sources: attach.pill.sources, files: attach.pill.uploads?.ready, ...quotedFrom(quote, quoted),
  }, original)
  const run = latestRun(session)
  const record = useRunRecord(run?.id)
  const live = isLive(run)
  const starting = useStore(s => !!pendingRerun(session, s.rerunning?.[session.id]))
  const waiting = useWaiting(session)
  const checking = useCheckingOn(run)
  const last = session.activities.at(-1)
  const follow = useFollow([session.activities.length, last, run?.state])
  const name = sessionName(session as NamedSession, issue)
  useEffect(() => { document.title = name; return () => { document.title = productOf(getRoute().path)?.title ?? 'Legan' } }, [name])
  useEffect(() => { markSeen(session.id) }, [session.id, session.activities.length, live])
  useNoticeRead(session.id)
  useReadSubagents(session)
  const also = useStore(s => (isOwnChat(session, s) ? stopsAlso(subagentsOf(s.agentSessions, session.id), s) : 0))
  useToastClearance(foot)
  useEffect(() => { if (session.markedUnread) markUnread(session.id, false) }, [session.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const closePane = () => {
    pane.close()
    requestAnimationFrame(() => toggle.current?.focus())
  }
  const onGone = () => {
    pane.gone()
    requestAnimationFrame(() => {
      if (document.activeElement !== reply.current) toggle.current?.focus()
    })
  }
  useHotkey('escape', () => (pane.expanded ? pane.setExpanded(false) : closePane()), { enabled: pane.open })
  useHotkey('shift+r', () => openRename(session.id))
  const send = useSendWhenChecked(session.id, edit, [text, quote, pane.document, attach.pill.uploads?.files.map(({ key }) => key)], (later?: true) => {
    if (followUp(session.id, text, { later, preview: edit, documentId: quote?.documentId ?? pane.document ?? undefined, quote, ...attach.sent() })) {
      attach.clear()
      if (quote) setQuote(null)
      follow.toEnd()
    }
  })
  const choice = runModel({ edit, target, agentIds, session: session as ModelSession, record })
  const options = modelsOf(target, choice.agent)
  const model = picksModel(agentIds, choice.agent) && isOwnChat(session) ? {
    value: choice.model ?? undefined,
    placeholder: 'Default',
    note: uses && usesText(uses),
    options: options.map(m => ({ value: m.value, label: m.short, iconNode: <ModelLogo model={m.value} agent={choice.agent} /> })),
    onChange: (value: string) => setSessionModel(session.id, value, edit),
  } : undefined
  const stamp = stampOf(session.createdAt ?? session.activities[0]?.at)
  const title = (
    <span className={'as-sess-title' + (arrived ? ' fade-in' : '')}>
      <span className="as-sess-mark">{starting || (live && !waiting && !checking && run!.state !== 'stopping') ? <WorkSpinner /> : <Icon name={threadDocumentId(session as ThreadSession) ? documentMark(docs.find(d => d.id === threadDocumentId(session as ThreadSession))) : 'server'} />}</span>
      <span className="as-sess-name">{name}</span>
      <ActionMenu ref={notice?.anchor} label="Chat options" size="md" align="start" width={220}
        items={() => [...(notice?.items ?? []), ...workItemMenu(itemFor(getState(), session.id) ?? { id: session.id }, { header: true })]} />
    </span>
  )
  const askAbout = (reference: Quote, narrow: boolean) => {
    setQuote(reference)
    if (!narrow) return reply.current?.focus({ preventScroll: true })
    pane.close()
    requestAnimationFrame(() => reply.current?.focus({ preventScroll: true }))
  }
  const paneLabel = docs.length ? 'Documents and details' : 'Chat details'
  const drawPane = pane.open && (({ narrow }: { narrow: boolean }) => (
    <DocumentPane docs={shownDocs} building={building} tab={pane.tab} onTab={pane.setTab} expanded={pane.expanded} onExpand={pane.setExpanded} onClose={closePane} onGone={onGone} narrow={narrow}
      onAskLegan={() => reply.current?.focus()} onAskAbout={reference => askAbout(reference, narrow)} details={<SessionDetails session={session} issue={issue} run={run} docs={docs} onOpenDocument={id => pane.show(id)} />} />
  ))
  return (
    <SplitView id="work-session" label={docs.length ? 'document pane' : 'chat details'} className="as-session" expanded={pane.expanded} pane={drawPane}>
      <Panel className={'as-sess' + (pane.open ? ' is-split' : '')} title={back ? <>{back}{title}</> : title} bodyClassName="as-sess-body"
        actions={<IconButton ref={toggle} icon="asSideRight" label={paneLabel} aria-expanded={pane.open} pressed={pane.open} onClick={() => (pane.open ? closePane() : pane.show())} />}>
        <div ref={follow.ref} className="as-sess-scroll">
          <div ref={column} className="as-sess-col as-ses-col">
            {stamp && <div className="as-stamp">{stamp}</div>}
            <SessionActivities session={session} showRequest openDocument={pane.document} onOpenDocument={id => pane.show(id)}
              onChoose={choice => { followUp(session.id, choice) }}
              onReply={a => { setQuote({ label: promptTitle(a.body), text: a.body!, runId: a.runId }); reply.current?.focus() }} replyBox={reply} />
            <AskFirst session={session} />
            <SubagentsBlock session={session} />
            <Talks key={session.id} session={session} keepsPlace={follow.letGo} />
            <MessagesUsed session={session} />
            {last?.type !== 'error' && last?.discard && <div className="ses-end-actions"><Button size="sm" variant="ghost" onClick={last.discard}>Discard</Button></div>}
            <SessionFiles session={session} />
            <SlideSteps session={session} onCount={setSlideSteps} />
          </div>
        </div>
        <div ref={foot} className={'as-sess-col foot' + (arrived ? ' fade-in' : '')}
          onKeyDownCapture={e => removeQuoteOnBackspace(e, { quote, value: text, onRemove: () => setQuote(null) })}>
          <LatestPill follow={follow} />
          {session.moveSuggestion && <SuggestedMove key={session.moveSuggestion.id} session={session} />}
          <QuoteChip quote={quote} onRemove={() => { setQuote(null); reply.current?.focus({ preventScroll: true }) }} />
          <EditedAnswer session={session} />
          <ReplyPill value={text} onChange={setText} onSend={() => send()} onSendLater={takes ? () => send(true) : undefined} onStop={() => stopRun(session.id)} busy={live || (lines && sending)} keeps={lines || !!goesOnByItself(session)} sending={sending && !lines} stopping={run?.state === 'stopping'} stopLabel={also ? `Stop, also ${countOf(also)}` : undefined} model={model} inputRef={reply} mentions={mentions} {...attach.pill} />
          {(!live || edit) && <AccountLine uses={uses} className="as-sess-uses" />}
        </div>
      </Panel>
    </SplitView>
  )
}
