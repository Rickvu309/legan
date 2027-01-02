import { stopWords } from '../../lib/presentation.ts'
import { Fragment, isValidElement, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ComponentProps, ReactElement, ReactNode, RefObject } from 'react'
import {
  ActivityItem, Avatar, Badge, Button, Callout, Composer, DURATION, Dialog, Icon, IconButton, Menu, ResourceLink, StatusIcon, copyWithToast, exitGhost, openDialog, toast, useArrived, usePopover,
  ShimmerSheen,
} from '../../design-system/index.ts'
import { hrefTo, navigate } from '../../lib/router.ts'
import { getState, useStore } from '../../lib/store.ts'
import { sourceOf } from '../../lib/triage.ts'
import { feedTime } from '../../lib/feed.ts'
import { useTime } from '../../lib/presentation.ts'
import { moveSign, seesSubagents } from './seesSubagents.ts'
import { agentDocument, agentIssue } from './access.ts'
import { AGENT_NAME, DOING, STATE_LABEL, isLive, latestRun, opensTurn, sessionState, stateLine, thread } from '../../lib/agent/agentSession.ts'
import { isStoppable, stopsWhenBack } from '../../lib/stopping/stopping.ts'
import { factoryOn } from '../../lib/available.ts'
import { sandboxRepair } from '../../lib/agent/fixes.ts'
import { AGENTS, computersOf } from '../../lib/agent/computer.ts'
import { modelRan } from './runModel.ts'
import { COMPUTER_LINK, caughtUp, followUp, pendingOf, pendingSession, readSessionFile, runAgain, sessionFiles, stopRun, stopWork, tryAgain } from './sessions.ts'
import { runFacts, useWaiting, type Waiting as WaitsFor } from '../../lib/waiting/waiting.ts'
import { checkingOn, computerList, doing, runMachineNames, runLine, waitingForComputer, withConfirmation } from './waiting.ts'
import { STEADY_MS, useSteady } from '../../lib/useSteady.ts'
import type { Line } from './waiting.ts'
import { limitTitle, resetLine } from './planLimit.ts'
import { readLine } from './readWords.ts'
import { pendingRerun, withRerun } from './rerun.ts'
import { useDraft } from './drafts.ts'
import { keepExtras, useKeptExtras } from './keptExtras.ts'
import { quotedFrom } from './followUpInput.ts'
import { AccountLine } from './AccountLine.tsx'
import { ChangeOrder, useHeldAt, useWaitsForYes } from './OrderWays.tsx'
import { OutsidePlace } from './outsideChoice.tsx'
import { CancelMove, MoveWork } from './MoveWork.tsx'
import { isAway, suggestedName } from './movePlaces.ts'
import { ElsewhereMenu, SendElsewhere, useElsewhere } from './SendElsewhere.tsx'
import { useWorkTarget } from './workTarget.ts'
import { useReplySources } from './replySources.ts'
import { useSources } from './Sources.tsx'
import { QuoteChip } from './kit/QuotedText.tsx'
import { WorkFiles } from './workFiles.tsx'
import { failedFiles } from './work/sendReason.ts'
import { REPLY_REASON, discardReply, editReply, focusReply, holdReplyBox, isFinal, keyOf, needsEdit, replyDraftKey, unsentReply, usePendingReplies, useReplySending, whyRefused, withReply } from './replies.ts'
import { runDocuments, sessionDocumentIds, unversionedDocuments, useSessionDocuments } from './sessionDocuments.ts'
import { ResultCard } from './ResultCard.tsx'
import { DraftCard } from './DraftCard.tsx'
import { draftOf, plainLabel, resultLine } from './resultDraft.ts'
import type { ResultDraft } from './resultDraft.ts'
import { ToolsFold, WorkedFor } from './chat.tsx'
import { PromptBubble, Shimmer } from './kit/bubbles.tsx'
import { useChatMentions } from './otherChats.ts'
import { useMentions } from './Mentions.tsx'
import { ReadChats } from './ReadChats.tsx'
import { LateAnswer } from './LateAnswer.tsx'
import { SentWith } from './SentWith.tsx'
import { Markdown } from './kit/Markdown.tsx'
import { keepFocus, useKeepFocus } from './keepFocus.ts'
import { QuietSteps, RecordLinks } from './kit/RecordText.tsx'
import { hubEnding } from '../../lib/hubs/hubs.ts'
import type { WaitsAt } from '../../lib/order/order.ts'
import { costLine, goesOnLine, staysLine, waitsLine } from '../../lib/order/orderWords.ts'
import { useOrder } from '../../lib/order/useOrder.ts'
import { placeOf, whyOf } from '../../lib/why/why.ts'
import { reasonsIn, threadVoice, type Reason } from './threadVoice.ts'
import { useReveal } from './useReveal.ts'
import { WrittenBy } from './WrittenBy.tsx'
import { isOwnChat } from '../../lib/rights/rights.ts'
import { goesOnByItself } from './waitingReplies.ts'
import { insideAloud, piecesOf } from './messagesNow.ts'
import { lineAloud } from './waitingLine.ts'
import { EditedAnswer } from './EditedAnswer.tsx'
import { OtherModel } from './OtherModel.tsx'
import { TOGETHER } from './joinChoices.ts'
import { FromMain } from './FromMain.tsx'
import { WaitingLine, useLine } from './WaitingLine.tsx'
import { alsoStops, stoppedWithChat, waitsNow } from './builds.ts'
import { stoppedLine, subagentsOf } from './subagents.ts'
import { askedAloud, asksFirst } from './askFirst.ts'
import { usedAloud, usedHere } from './messagesUsed.ts'
import { useSubagentsRead } from './subagentsRead.ts'
import { talksAloud } from './talks.ts'
import { firstAsked } from './writer.ts'
import { toolSteps, unsavedLines } from './toolSummary.ts'
import { showsWriting, writingTail } from './writingTail.ts'
import { api, useLiveSession } from '../../lib/remote/index.ts'
import './icons.ts'
import './session.css'
import { documentMark } from '../../lib/documentMark.ts'
import type { ActivityFile, AgentSession, PlanItem, SessionActivity, SessionRun } from '../../../../shared/index.ts'

type Run = SessionRun & { sending?: true; elsewhere?: true; unconfirmed?: true; requestedMachine?: string }

type Activity = SessionActivity & { discard?: (() => void) | undefined }

type Session = Partial<Omit<AgentSession, 'id' | 'issue' | 'agent' | 'runs' | 'activities'>> & Pick<AgentSession, 'id' | 'issue' | 'agent'> & { runs: Run[]; activities: Activity[] }

type Shown = Omit<Activity, 'reason'> & { reason?: string | null | undefined; resets?: string | null | undefined; reply?: string | undefined; note?: string | null | undefined }

type LooseShown = Omit<Shown, 'id' | 'at'> & Partial<Pick<Shown, 'id' | 'at'>>

type Seg = { key?: string | undefined; run: Run | null; activities: Shown[] }

type EndKind = NonNullable<ReturnType<typeof endKind>>

type RunDoc = ReturnType<typeof runDocuments> extends Map<string, (infer D)[]> ? D : never

type TurnItem = Partial<RunDoc> & { id: string; title: string | undefined; kind: 'deck' | 'document'; did?: string | undefined }

type Made = { byRun: Map<string, TurnItem[]>; loose: TurnItem[] }

type MenuItem = Extract<ComponentProps<typeof Menu>['items'], readonly unknown[]>[number]

type FolderFile = Awaited<ReturnType<typeof sessionFiles>>[number]

const TONE: Record<string, ComponentProps<typeof Badge>['tone']> = { pending: 'neutral', active: 'accent', awaitingInput: 'pending', error: 'error', complete: 'review', stale: 'neutral', stopping: 'neutral', stopped: 'neutral', lost: 'pending', interrupted: 'neutral' }

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

export function useSessionOrPending(id: string | null | undefined): Session | null {
  const session = useStore(s => (id ? s.agentSessions.find(x => x.id === id) : null))
  const pending = useStore(s => (id ? pendingOf(s, id) : null))
  return session && caughtUp(session, pending) ? session : pending ? pendingSession(id!, pending) as Session : null
}

export function SessionBadge({ session: stored }: { session: Session }) {
  const rerun = useStore(s => s.rerunning?.[stored.id] ?? null)
  const session = withConfirmation(withRerun(stored, rerun), useStore(runFacts))
  const waiting = useWaiting(session)
  const waits = useStore(s => waitsNow(session, subagentsOf(s.agentSessions, session.id), s)?.label)
  return waiting || waits
    ? <Badge tone="pending" className="ses-badge">{waits ?? STATE_LABEL.waiting}</Badge>
    : <Badge tone={TONE[sessionState(session)]} className="ses-badge">{STATE_LABEL[sessionState(session)]}</Badge>
}

export function sessionMenuItems(session: Session, inWork = true) {
  const run = latestRun(session)
  const answer = session.activities.findLast(a => a.type === 'response' && !a.signal && !a.about)
  const model = modelRan(run, getState().agentRuns?.find(r => r.id === run?.id))
  const agent = run && (model?.startsWith(AGENT_NAME[run.agent]) ? model : [AGENT_NAME[run.agent], model].filter(Boolean).join(', '))
  const also = isOwnChat(session) ? alsoStops(session, getState()) : null
  const items: (MenuItem | '' | false | null | undefined)[] = [
    agent && { header: agent },
    pendingRerun(session, getState().rerunning?.[session.id]) ? null : isLive(run)
      ? { id: 'stop', label: also ? `Stop, also ${also}` : 'Stop', icon: 'stop', onSelect: () => stopWork(session.id) }
      : { id: 'again', label: 'Run again', icon: 'asUp', onSelect: () => runAgain(session.id) },
    inWork && { id: 'work', label: 'Open in Work', icon: 'openOut', onSelect: () => navigate('/work/' + session.id) },
    { separator: true },
    { id: 'copy', label: 'Copy response', icon: 'copy', disabled: !answer, onSelect: () => copyWithToast(answer!.body!, 'Response copied') },
  ]
  return items.filter((x): x is MenuItem => Boolean(x))
}

export function SessionMenu({ session }: { session: Session }) {
  const menu = usePopover<HTMLButtonElement>()
  return (
    <>
      <IconButton ref={menu.ref} icon="more" size="sm" label="More for this chat" pressed={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={200} items={sessionMenuItems(session)} />}
    </>
  )
}

export function SessionPlan({ plan }: { plan: PlanItem[] | null | undefined }) {
  if (!plan?.length) return null
  const done = plan.filter(p => p.state === 'completed').length
  return (
    <section className="ses-plan" aria-label="Plan">
      <div className="ses-label">Plan <span>{done}/{plan.length}</span></div>
      <ul>
        {plan.map((item, i) => (
          <li key={i} className={'is-' + item.state}>
            <StatusIcon status={PLAN_STATUS[item.state] ?? 'todo'} size={14} />
            <span>{item.text}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
const PLAN_STATUS: Partial<Record<string, ComponentProps<typeof StatusIcon>['status']>> = { pending: 'todo', inProgress: 'in-progress', completed: 'done', canceled: 'canceled' }

const ENDED: ReadonlySet<string> = new Set(['response', 'error', 'elicitation'])
export function SessionActivities({ session: stored, stated = false, follow = false, skipFirstPrompt = false, hideEnding = false, showRequest = false, onChoose = null, openDocument = null, onOpenDocument = id => navigate('/document/' + id), onReply = null, replyBox = null }: {
  session: Session
  stated?: boolean
  follow?: boolean
  skipFirstPrompt?: boolean
  hideEnding?: boolean
  showRequest?: boolean
  openDocument?: string | null | undefined
  onOpenDocument?: (id: string) => void
  onReply?: ((a: LooseShown) => void) | null
  replyBox?: RefObject<HTMLTextAreaElement | null> | null
  onChoose?: ((choice: string) => void) | null
}) {
  const followed = useLiveSession(stored)
  const facts = useStore(runFacts)
  const session = useMemo(() => withConfirmation(followed, facts), [followed, facts])
  const replies = usePendingReplies(session)
  const segments = replies.filter(({ reason }) => reason !== 'sending').reduce<Seg[]>((list, reply) => {
    const note = whyRefused(session, reply)
    return withReply(list, note ? { ...reply, note } : reply)
  }, thread(session))
  const made = useRunDocuments(session)
  const last = latestRun(session)
  const live = isLive(last)
  const me = useStore(s => s.session.me)
  const mine = !session.creator || session.creator === me
  const waitsForMe = mine && last?.state === 'waiting_input'
  const held = useRef<ResultDraft | null>(null)
  const draft = held.current = draftOf(session.activities, last?.id, held.current)
  const waiting = useWaiting(session)
  const checking = useCheckingOn(last)
  const said = useRunSaid({ session: session.id, run: last, waiting, checking })
  const records = useStore(s => s.agentRuns)
  const result = (run: Run | null | undefined) => {
    if (run?.state !== 'done' || !(run.saving || run.notKept)) return ''
    const files = records?.find(record => record.id === run.id)?.files ?? []
    return resultLine(made.byRun.get(run.id) ?? [], files, !!run.saving, draftOf(session.activities, run.id, null)?.kind === 'deck')
  }
  const savingStatus = useSavingStatus(last, made, result(last))
  const brought = useSubagentsRead(session.id)
  const asks = useStore(() => asksFirst(session))
  const sees = useStore(() => seesSubagents(session))
  const usedUp = useStore(() => usedHere(session, brought))
  const line = useLine(session)
  const isOwn = useStore(s => isOwnChat(session, s))
  const offer = brought?.moveSuggestion
  const suggestion = useStore(s => offer && offer.id === moveSign(session) && offer.run === last?.id ? suggestedName(offer, s.computers) : null)
  const reasons = useMemo(() => [
    ...reasonsIn(session.activities),
    ...suggestion && offer && last ? [{ key: offer.id, text: `${AGENT_NAME[last.agent]} suggests continuing on ${suggestion} with ${AGENT_NAME[offer.agent]}${offer.model ? ` (${offer.model})` : ''}.` }] : [],
    ...asks ? askedAloud(session) : [],
    ...usedUp ? usedAloud(usedUp) : [],
    ...isOwn ? [...lineAloud(session, line), ...insideAloud(session, line)] : [],
    ...sees ? talksAloud(session, brought) : [],
  ], [session, suggestion, offer, last, asks, usedUp, isOwn, line, sees, brought])
  const inFactory = useContext(RecordLinks) !== null
  const unsaved = useMemo(() => inFactory ? unsavedLines(session.activities) : null, [inFactory, session.activities])
  const first = skipFirstPrompt && firstAsked(session.activities)
  const request = useRequest(session, showRequest)
  const known = useRef<{ activities: Set<string>; ended: Set<string>; results: Set<string> } | null>(null)
  known.current ??= { activities: new Set(session.activities.map(keyOf)), ended: new Set(session.runs.filter(r => !isLive(r)).map(r => r.id)), results: madeKeys(made) }
  const seenLive = useRef(new Set<string>())
  for (const { requestId } of session.line ?? []) known.current.activities.add(requestId)
  const fresh = (key: string) => known.current!.activities.has(key) ? '' : 'arrived'
  const landed = (key: string) => known.current!.results.has(key) ? '' : 'fade-in'
  const late = (key: string) => fresh(key) && !seenLive.current.has(key) ? 'arrived ses-late' : fresh(key)
  const openRun = openDocument && segments.findLast(({ run }) => run && made.byRun.get(run.id)?.some(item => item.id === openDocument))?.run?.id
  const labelOf = (requestId: string) => {
    const reply = replies.find(r => r.requestId === requestId)
    if (!reply) return undefined
    return needsEdit(session, reply) ? 'Edit reply' : isFinal(reply) ? 'Send as new message' : 'Try again'
  }
  const current = useRef(session)
  current.current = session
  const retry = useCallback((requestId: string) => {
    const reply = unsentReply(stored.id, requestId)
    if (!reply) return
    if (needsEdit(current.current, reply)) {
      if (editReply(stored.id, requestId)) toast(TOGETHER)
      if (replyBox) replyBox.current?.focus()
      else focusReply(stored.id)
      return
    }
    if (!tryAgain(stored.id, reply)) toast('Legan is still working. Send this once it’s done.')
  }, [stored.id, replyBox])
  const discard = useCallback((requestId: string) => {
    const undo = discardReply(stored.id, requestId)
    if (undo) toast('Message discarded', { action: 'Undo', onAction: undo })
  }, [stored.id])
  const webEnded = brought && 'main' in brought ? brought.main.webEnded : null
  const refusal = useStore(s => s.refusedRuns?.[session.id])
  const refused = refusal && refusal.run === last?.id ? refusal.text : null
  const computers = useStore(computerList)
  const names = useMemo(() => runMachineNames(facts, computers), [facts, computers])
  const ownComputers = useStore(s => s.computers)
  const machineOf = (run: Run) => names.get(run.id) ?? null
  const machineBy = (run: Run | null | undefined) => {
    const fact = run && facts.find(one => one.id === run.id)
    return fact ? ownComputers?.find(one => one.id === (fact.machine ?? fact.requestedMachine)) : undefined
  }
  const back = useComputerBack(last)
  const rerun = useStore(s => s.rerunning?.[session.id] ?? null)
  const asked = pendingRerun(session, rerun)
  const elsewhere = last && <SendElsewhere session={session.id} run={last.id} onSent={keepFocus} />
  const shown: Seg[] = asked ? [...segments, { run: asked, activities: [] }] : segments
  return (
    <div className="ses-thread">
      <ThreadStatus key={session.id} runId={last?.id} live={live} line={savingStatus || (live && last ? writtenLine(session.activities, last.id) : '')} end={last && !live ? endLine(last, session.activities.findLast(a => !a.about)) : ''} reasons={reasons} />
      {request && <Request {...request} />}
      {made.loose.length > 0 && (
        <div className="ses-seg">
          {made.loose.map(item => <ResultCard key={item.id} item={item} open={!openRun && item.id === openDocument} onOpen={onOpenDocument} className={landed('loose:' + item.id)} />)}
        </div>
      )}
      {shown.map(({ key, run, activities }, i) => {
        const rerunOf = (j: number) => j > 0 && shown[j]?.run && !shown[j].activities.some(opensTurn)
        const folded = run && rerunOf(i + 1)
        if (!run && !key) return <div key={'loose' + i} className="ses-seg">{activities.map(a => <Activity key={keyOf(a)} a={a} className={fresh(keyOf(a))} />)}</div>
        const prompts = activities.filter(a => opensTurn(a) && a !== first)
        const work = activities.filter(a => a.type === 'thought' || a.type === 'action' || a.inside)
        const kind = run && !folded && !isAway(run) && (!live || run !== last) ? endKind(run) : null
        const ending = run && seenLive.current.has(run.id)
        const endNote = kind && activities.findLast(a => ENDED.has(a.type) && a.type !== 'elicitation' && !a.about)
        const ended = activities.filter(a => ENDED.has(a.type) && a !== endNote && !((folded || isAway(run)) && (a.type === 'error' || a.signal)))
        const running = run && (run === asked || (live && run === last))
        if (running) for (const id of [run.id, ...work.map(keyOf)]) seenLive.current.add(id)
        const line = result(run)
        const after: ReactElement[] = [
          ...(run && made.byRun.get(run.id) || []).map((item, n) => <ResultCard key={'doc:' + item.id} item={item} open={run!.id === openRun && item.id === openDocument} onOpen={onOpenDocument}
            again={n === 0 && run === last && run.state === 'done' && !asked ? () => runAgain(session.id) : null} refused={n === 0 && run === last && run.state === 'done' ? refused : null} className={draft?.run === run!.id ? '' : landed(run!.id + ':' + item.id)} />),
          ...(line && run?.saving ? [<SavingTurn key="doc:saving" line={line} run={run} draft={draft?.run === run.id && !made.byRun.get(run.id)?.some(item => item.kind === draft.kind) ? draft : null} documents={sessionDocumentIds(session)} />] : []),
          ...(line && !run?.saving ? [<NotKeptTurn key="doc:saving" line={line} />] : []),
          ...(isWithoutDocument(run, made) ? [<NotKeptTurn key="doc:saving" line={NO_DOCUMENT} />] : []),
          ...ended.map(a => <Activity key={keyOf(a)} a={a} sentRun={run} answered={a !== session.activities.at(-1)} className={late(keyOf(a))} onReply={mine ? onReply : null} onChoose={waitsForMe && a.runId === last.id ? onChoose : null} />),
          ...kind && !hideEnding ? [<RunEnd key="end" session={session.id} kind={kind} run={run!} a={endNote} className={endNote ? late(keyOf(endNote)) : ''}
            onAgain={run === last && !asked && (run.state !== 'lost' || back) ? () => runAgain(session.id) : null} refused={run === last ? refused : null} stops={run === last && !asked} />] : [],
        ]
        const read = !running && readLine(run, inFactory, machineBy(run))
        const whyOpen = run && !folded && (running || !work.some(a => !a.inside) || ENDED_BADLY.has(run.state))
        const again = rerunOf(i) && (run!.claimedAt ?? run!.startedAt)
        let tries = 1
        while (rerunOf(i - tries + 1) && i - tries >= 0) tries++
        const before = again ? shown[i - 1]!.run : null
        const tried = before ? triedLine(before, shown[i - 1]!.activities.findLast(a => a.type === 'error' || (a.type === 'response' && a.signal)), tries - 1, machineOf(before)) + ' ' : ''
        return (
          <div key={again ? 'again:' + shown[i - 1]!.run?.id : key ?? keyOf(run!)} className="ses-seg">
            {again && <p className="ses-rerun">{before?.moving?.state === 'moved' ? movedLine(before, machineOf(before)) : <>{tried}Ran again at {timeOf(again)}{tried && '.'}</>}</p>}
            {run && !prompts.length && !again && <SentWith session={session} run={run} />}
            {prompts.map((a, n) => <Activity key={keyOf(a)} a={a} className={fresh(keyOf(a))} onRetry={retry} retryLabel={a.reply && labelOf(a.id)} onDiscard={discard} sentSession={stored} sentRun={run && n === prompts.length - 1 ? run : null} />)}
            {run?.startedIn === 'telegram' && <p className="ses-rerun">Started from Telegram.</p>}
            {run?.startedAgain && <p className="ses-rerun">Started again from the link in an email.</p>}
            {run?.startedFrom && <p className="ses-rerun">Sent by email from {run.startedFrom}.</p>}
            {run?.continued && <p className="ses-rerun">Continued from the saved text.</p>}
            <ReadChats ids={run?.chats} />
            {mine && run?.toolsOff && <p className="ses-rerun">{run.toolsOff}</p>}
            {run && run.id === webEnded && <p className="ses-rerun">A sub-agent’s answer holds text from someone else, so Legan works without the web in this chat from here on.</p>}
            {whyOpen && <RunWhy run={run} />}
            {run && <GoesOn run={run.id} />}
            {read && <p className="ses-rerun">{read}</p>}
            {!run
              ? activities[0]!.reply !== 'failed' && <RunWork items={[]} live reply={activities[0]!.reply} />
              : running
              ? <RunWork items={work} run={(run === last && said.run) || run} live stated={stated} follow={follow} fresh={fresh} waiting={said.waiting} checking={run === last ? said.checking : null} after={after} draft={draft?.run === run.id ? draft : null} documents={sessionDocumentIds(session)} elsewhere={elsewhere} move={run === last && moveOf(session, run)} refused={refused} />
              : (
                <RunWork run={run} after={after} fold={work.length > 0 && piecesOf(work, run).map(({ message, steps, seconds, isFirst, isLast }) => (
                  <Fragment key={message ? keyOf(message) : 'first'}>
                    {message && <Activity a={message} className={fresh(keyOf(message))} />}
                    {steps.length > 0 && (
                      <WorkedFor seconds={seconds} stopped={isLast && run.state === 'stopped'} note={isLast ? unsaved?.get(run.id) ?? null : null} ending={ending!} arrived={!ending && !known.current!.ended.has(run.id)}>
                        {!whyOpen && isFirst && <RunWhy run={run} />}
                        <RunWork items={steps} run={run} />
                      </WorkedFor>
                    )}
                  </Fragment>
                ))} />
              )}
            {run?.moving?.state === 'finished' && <p className="ses-rerun">This was done before it could move to {run.moving.computer}.</p>}
            {run && <LateAnswer run={run.id} />}
          </div>
        )
      })}
      <FromMain session={session} />
      <WaitingLine session={session} line={line} box={replyBox} />
    </div>
  )
}

const announced = new Set<string>()

function ThreadStatus({ runId = '', live, line, end, reasons }: { runId?: string | undefined; live: boolean; line: string; end: string; reasons: readonly Reason[] }) {
  const [text, setText] = useState(line)
  const answered = useStore(s => !s.remote || s.remote.status === 'live')
  const voice = useRef<ReturnType<typeof threadVoice> | null>(null)
  voice.current ??= threadVoice({ live, line, reasons, answered }, setText, announced)
  useEffect(() => voice.current!.next({ run: runId, live, line, end, reasons, answered }), [runId, live, line, reasons, answered]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => voice.current!.stop(), [])
  return <p className="sr-only" role="status">{text}</p>
}

function useRequest(session: Session, show: boolean) {
  const issue = useStore(s => show && session.issue ? s.issues.find(i => i.id === session.issue) ?? null : null)
  const feed = useStore(s => show && session.issue ? s.activity?.[session.issue] ?? null : null)
  const myEmail = useStore(s => s.people.find(p => p.id === s.session.me)?.email ?? null)
  const firstRun = session.runs[0]
  if (!issue || !firstRun || session.activities.some(a => opensTurn(a) && a.runId === firstRun.id)) return null
  const description = issue.description?.trim()
  const channel = issue.source ? sourceOf(issue.source.kind) : null
  const sender = issue.source && issue.source.from !== myEmail ? issue.source.name || issue.source.from : null
  const via = channel ? `${channel.via.charAt(0).toUpperCase()}${channel.via.slice(1)}${sender ? ' from ' + sender : ''}` : description ? `${issue.id} ${issue.title}` : issue.id
  const attached: readonly (string | Partial<ActivityFile>)[] = feed?.find(e => e.source)?.attach ?? []
  const files = attached.map(f => typeof f === 'string' ? undefined : f.name ?? f.path).filter((x): x is string => Boolean(x))
  return { text: description || issue.title, via, icon: channel?.icon ?? 'issues', files }
}

function Request({ text, via, icon, files }: NonNullable<ReturnType<typeof useRequest>>) {
  return (
    <div className="ses-prompt ses-request">
      <span className="ses-request-via"><Icon name={icon} size={14} /><span className="ses-request-text">{via}</span></span>
      <PromptBubble text={text} files={files} />
    </div>
  )
}

function BeforePress({ to }: { to: Pick<WaitsAt, 'label' | 'costs' | 'state'> | null }) {
  if (!to) return null
  return <p className="ses-note">{[to.costs && costLine(to.label), staysLine(to.label), waitsLine(to.label, to.state)].filter(Boolean).join(' ')}</p>
}

function Waiting({ waiting, run, stated, elsewhere, refused }: { waiting: WaitsFor; run: string | undefined; stated: boolean; elsewhere: ReactNode; refused: string | null }) {
  const time = useTime()
  const record = useStore(s => s.agentRuns?.find(one => one.id === run))
  const asks = useWaitsForYes({ cause: waiting.cause, agent: record?.agent, source: record?.choice?.source })
  const held = useHeldAt(record, !!asks)
  return (
    <Callout tone="pending" icon="server" title={stated ? null : waiting.label} className="ses-callout ses-waiting" role="status">
      {waiting.reason && <p>{time(waiting.reason)}</p>}
      <div className="ses-callout-actions">
        {waiting.cause && <Button size="sm" onClick={() => navigate(COMPUTER_LINK)}>{waiting.cause === 'no_computer' ? 'Connect a computer' : 'Open Router'}</Button>}
        <ChangeOrder agent={asks ?? (record?.choice?.order?.until ? record.agent : null)} />
        {held && <Button size="sm" onClick={event => { keepFocus(event.currentTarget); void runAgain(record!.session, held.source, null, held.account) }}>Use {held.label}</Button>}
        {elsewhere}
      </div>
      <BeforePress to={held} />
      {refused && <p className="ses-end-refused" role="alert">{refused}</p>}
    </Callout>
  )
}

const END_ACTION = { stopped: 'Continue', interrupted: 'Continue', failed: 'Try again', lost: 'Run again' }
const endKind = (run: Run) => run.state === 'stopped' ? (run.interrupted === true ? 'interrupted' : 'stopped') : run.state === 'failed' || run.state === 'lost' ? run.state : null
const timeOf = (at: string) => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

function RunWhy({ run }: { run: Run }) {
  const { names, at } = useOrder(useStore(s => !!s.agentRuns?.find(r => r.id === run.id)?.choice?.order))
  const time = useTime()
  const text = useStore(s => {
    const record = s.agentRuns?.find(r => r.id === run.id)
    if (!record?.choice || record.state === 'queued') return ''
    const { what, why } = whyOf(record, placeOf(record.machine, computersOf(s)), names, at)
    return isLive(record) ? what : `${what} ${why}`
  })
  return text && <p className="ses-why">{time(text)}</p>
}

function GoesOn({ run }: { run: string }) {
  const text = useStore(s => {
    const record = s.agentRuns?.find(one => one.id === run)
    return record?.choice?.order?.anew && record.choice.label ? goesOnLine(record.agent, record.choice.label) : ''
  })
  return text && <p className="ses-rerun">{text}</p>
}

const ENDED_BADLY: ReadonlySet<string> = new Set(['failed', 'stopped', 'lost'])

function useComputerBack(run: Run | undefined) {
  return useStore(s => {
    if (run?.state !== 'lost') return false
    const record = s.agentRuns?.find(r => r.id === run.id)
    const id = record?.machine ?? record?.requestedMachine ?? run.requestedMachine
    const list = computersOf(s).list
    const own = id && list.find(c => c.id === id)
    return own ? own.status === 'online' : list.some(c => c.status === 'online')
  })
}

const ORDINAL = ['First', 'Second', 'Third', 'Fourth', 'Fifth']
const tryName = (n: number) => ORDINAL[n - 1] ? ORDINAL[n - 1] + ' try' : 'Try ' + n

function triedLine(run: Run, end: Shown | null | undefined, n: number, machine: string | null) {
  const at = timeOf(end?.at ?? run.endedAt ?? run.lostAt ?? run.startedAt)
  const where = machine ?? 'its computer'
  const kind = endKind(run)
  if (kind === 'lost') return `${tryName(n)} lost contact with ${where} at ${at}.`
  if (kind === 'failed' && (end?.reason ?? run.reason) === 'runner_restarted') return `${tryName(n)} stopped at ${at} when ${where} restarted.`
  if (kind === 'failed') return `${tryName(n)} couldn’t finish at ${at}.`
  if (run.moving?.state === 'refused') return notMoved(run.moving)
  if (kind === 'interrupted') return `${tryName(n)} stopped before finishing at ${at}.`
  if (kind === 'stopped') return `You stopped the ${tryName(n).toLowerCase()} at ${at}.`
  return `${tryName(n)} finished at ${at}.`
}

const notMoved = ({ computer }: { computer: string }) => `This didn’t move to ${computer}, and the work has stopped.`

const movedLine = (run: Run, machine: string | null) => `Moved from ${machine ?? 'its computer'} to ${run.moving!.computer} at ${timeOf(run.endedAt ?? run.startedAt)}.`

function moveOf(session: Session, run: Run): ReactNode {
  if (run.state === 'running' && !run.sending && !run.unconfirmed) return <MoveWork session={session.id} run={run.id} activities={session.activities} />
  return run.state === 'stopping' && run.moving?.state === 'stopping' && !run.moving.sent && <CancelMove run={run.id} moveId={run.moving.id} />
}

function endLine(run: Run, last: Shown | undefined) {
  const title = last?.type === 'error' ? last.title : undefined
  if (run.state === 'waiting_input') return 'Legan needs your input.'
  if (run.state === 'lost') return `${title ?? STATE_LABEL.lost}.`
  if (run.state === 'failed') return `${title ?? 'Legan couldn’t finish'}.`
  if (run.moving?.state === 'refused') return notMoved(run.moving)
  if (run.state === 'stopped' && stopWords(run.reason)) return stopWords(run.reason)!
  if (run.state === 'stopped') return run.interrupted === true ? 'Legan stopped before finishing.' : 'You stopped Legan.'
  return 'Legan finished.'
}

function useHubEnd(run: Run, a: Shown | null | undefined, sendsOn: boolean) {
  const facts = useStore(s => {
    const record = s.agentRuns?.find(r => r.id === run.id)
    const session = record && s.agentSessions.find(one => one.id === record.session)
    const about = (field: 'issue' | 'document') => session?.[field] ?? record?.[field]
    return JSON.stringify({ issue: about('issue'), document: about('document'), kind: record?.choice?.kind, source: record?.choice?.source, label: record?.choice?.label, computer: computersOf(s).list.find(c => c.id === record?.machine)?.name })
  })
  const known = JSON.parse(facts) as Pick<Parameters<typeof hubEnding>[0], 'issue' | 'document' | 'kind' | 'source' | 'label' | 'computer'>
  const said = hubEnding({ ...known, sendsOn, reason: a?.reason ?? run.reason, agent: run.agent, limit: run.limit })
  return said && { title: said.title, body: said.text, resets: (a?.reason ?? run.reason) === 'plan_limit' ? resetLine(run.limit, undefined, run.agent) : null }
}

function atLimit(run: Run, a: Shown | null | undefined) {
  if ((a?.reason ?? run.reason) !== 'plan_limit') return null
  return { title: limitTitle(run.limit), resets: resetLine(run.limit, undefined, run.agent) }
}

function GoOn({ session, next, onSent }: { session: string; next: ReturnType<typeof useElsewhere>['next']; onSent: (button: HTMLElement) => void }) {
  if (!next) return null
  return <Button size="sm" kind="primary" onClick={event => { onSent(event.currentTarget); void runAgain(session, next.source, null, next.account) }}>Go on with {next.label}</Button>
}

const againLabel = (kind: EndKind, run: Run, a: Shown | null | undefined) => (a?.reason ?? run.reason) === 'runner_restarted' ? END_ACTION.lost : END_ACTION[kind]

function StopLost({ session }: { session: string }) {
  const [asking, setAsking] = useState(false)
  const place = useRef<HTMLSpanElement>(null)
  useKeepFocus(place)
  const stop = () => {
    setAsking(true)
    void stopRun(session).catch(() => setAsking(false))
  }
  return <span ref={place}><Button size="sm" disabledReason={asking ? stateLine('stopping') : undefined} onClick={stop}>Stop</Button></span>
}

function useStopLost(run: Run) {
  const stoppable = useStore(s => run.state === 'lost' && isStoppable(run, s))
  const line = useStore(s => {
    const record = s.agentRuns?.find(r => r.id === run.id)
    return run.state === 'lost' && record ? stopsWhenBack({ state: run.state, stopRequested: record.stopRequested }, s.computers?.find(c => c.id === record.machine)) : null
  })
  return { stoppable, line }
}

function useStoppedLine(session: string, run: Run, isLast: boolean) {
  const read = useSubagentsRead(session)
  const together = useStore(s => {
    if (!isLast || !read || !('main' in read)) return 0
    const ended = new Set(read.main.subagents.filter(one => one.stoppedBy === 'with_main').map(one => one.session))
    return subagentsOf(s.agentSessions, session).filter(one => ended.has(one.id) && sessionState(one) === 'stopped').length
  })
  const builds = useStore(s => (isLast && read && 'main' in read ? stoppedWithChat(session, s) : 0))
  return stoppedLine(run, isLast ? read : null, together, builds)
}

function RunEnd({ session, kind, run, a, onAgain, refused, stops, className = '' }: { session: string; kind: EndKind; run: Run; a: Shown | null | undefined; onAgain: (() => void) | null; refused: string | null; stops: boolean; className?: string }) {
  const { stoppable, line } = useStopLost(run)
  const places = useElsewhere(session, run.id, a?.reason ?? run.reason)
  const outside = kind === 'failed' && ((a?.reason ?? run.reason) === 'not_held' || refused) ? places.outside : null
  const next = onAgain && (a?.reason ?? run.reason) === 'plan_limit' ? places.next : null
  const noneWith = onAgain && (a?.reason ?? run.reason) === 'plan_limit' && !next ? places.noneWith : null
  const hubEnd = useHubEnd(run, a, !!onAgain && places.others.length > 0)
  const stopped = useStoppedLine(session, run, stops)
  return (
    <div className={'ses-end ' + className} data-end={kind}>
      {kind === 'lost' ? (
        <div className="ses-end-lost">
          <p className="ses-end-title">{a?.title ?? STATE_LABEL.lost}{(a?.at ?? run.lostAt) && <time className="ses-end-time" dateTime={a?.at ?? run.lostAt}>{timeOf((a?.at ?? run.lostAt)!)}</time>}</p>
          {a?.body && <p className="ses-note">{a.body}</p>}
          {line && <p className="ses-note" role="status">{line}</p>}
        </div>
      ) : kind === 'failed' ? (
        <Activity sentRun={run} a={{ type: 'error', ...a, body: a?.body ?? run.error, ...atLimit(run, a), ...hubEnd }} />
      ) : (
        <p className="ses-note">{run.moving?.state === 'refused' ? [notMoved(run.moving), run.moving.text, onAgain && 'To go on, send a message, or choose another computer.'].filter(Boolean).join(' ') : stopped}</p>
      )}
      {onAgain && outside?.help && <p className="ses-note">{outside.help} <a className="ses-end-link" href={hrefTo(COMPUTER_LINK)}>{outside.label}</a></p>}
      {noneWith && <p className="ses-note">No other account in your order has {noneWith}. To go on now, choose another model for your next message.</p>}
      {(onAgain || kind === 'lost') && (
        <div className="ses-end-actions">
          <GoOn session={session} next={next} onSent={keepFocus} />
          {onAgain && !outside?.help && <Button size="sm" kind={outside ? 'primary' : undefined} onClick={e => {
            const button = e.currentTarget
            if (outside) return outside.choose(({ source }) => { keepFocus(button); void runAgain(session, source) })
            keepFocus(button)
            onAgain()
          }}>{outside?.label ?? againLabel(kind, run, a)}</Button>}
          {onAgain && outside && <OutsidePlace place={outside.place} />}
          {onAgain && (!outside || outside.showMenu) && <ElsewhereMenu places={places} onSent={keepFocus} />}
          {a?.discard && <Button size="sm" variant="ghost" onClick={a.discard}>Discard</Button>}
          {stops && kind === 'lost' && <MoveWork session={session} run={run.id} />}
          {stops && stoppable && <StopLost session={session} />}
          {kind === 'lost' && <a className="ses-end-link" href={hrefTo(COMPUTER_LINK)}>Open Router</a>}
        </div>
      )}
      <BeforePress to={next} />
      {refused && <p className="ses-end-refused" role="alert">{refused}</p>}
    </div>
  )
}

const REPLY_STATUS: Partial<Record<string, string>> = { sending: 'Sending…', sent: 'Sending…', stopping: stateLine('stopping'), elsewhere: 'Sending in another tab…' }

export function useCheckingOn(run: Run | null | undefined) {
  const agentRuns = useStore(runFacts)
  const computers = useStore(computerList)
  return checkingOn(run, agentRuns, computers)
}

type RunSaid = { session: string; run: Run | undefined; waiting: WaitsFor | null; checking: string | null }

const CONFIRM_WITHIN_MS = 1000

function useRunSaid(now: RunSaid): RunSaid {
  const { run } = now
  const unconfirmed = run?.state === 'running' && run.unconfirmed ? run.id : null
  const [late, setLate] = useState(unconfirmed)
  const said = useRef(now)
  useEffect(() => {
    if (!unconfirmed) return
    const timer = setTimeout(() => setLate(unconfirmed), CONFIRM_WITHIN_MS)
    return () => {
      clearTimeout(timer)
      setLate(null)
    }
  }, [unconfirmed])
  const early = unconfirmed !== null && late !== unconfirmed
  useEffect(() => { if (!early) said.current = now })
  if (!early || said.current.session !== now.session) return now
  return isLive(said.current.run) ? said.current : { ...now, run: { ...run!, sending: true }, waiting: null, checking: null }
}

const STATUS_EXIT: Parameters<typeof exitGhost>[1] = [[null, [{ opacity: 1 }, { opacity: 0 }]]]

function useStatusExit(live: boolean) {
  const box = useRef<HTMLDivElement>(null)
  const status = useRef<HTMLDivElement>(null)
  const shown = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    if (live) { shown.current = status.current; return }
    const gone = shown.current
    shown.current = null
    if (gone) exitGhost(gone, STATUS_EXIT, DURATION.fast, { place: ghost => box.current?.append(ghost) })
  })
  return { box, status }
}

const same = (a: unknown, b: unknown): boolean => Object.is(a, b)
  || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i])))
  || (isValidElement<object>(a) && isValidElement<object>(b) && a.type === b.type && a.key === b.key && sameProps(a.props, b.props))

function sameProps(a: object, b: object): boolean {
  const keys = Object.keys(a) as (keyof typeof a)[]
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]))
}

const Tools = memo(function Tools({ items, run, flat, className }: { items: readonly Shown[]; run: string | undefined; flat: boolean; className: string }) {
  const records = useContext(RecordLinks)
  const steps = toolSteps(items, run)
  return records ? <QuietSteps steps={steps} className={className} /> : <ToolsFold steps={steps} flat={flat} className={className} />
}, sameProps)

const RunWork = memo(function RunWork({ items = [], run = null, live = false, stated = false, follow = false, fresh = () => '', waiting = null, checking = null, reply = null, fold = null, after = [], draft = null, documents = [], elsewhere = null, move = null, refused = null }: {
  items?: Shown[]
  run?: Run | null
  live?: boolean
  stated?: boolean
  follow?: boolean
  fresh?: (key: string) => string
  waiting?: WaitsFor | null
  checking?: string | null
  reply?: string | null | undefined
  fold?: ReactNode
  after?: ReactElement[]
  draft?: ResultDraft | null
  documents?: readonly string[]
  elsewhere?: ReactNode
  move?: ReactNode
  refused?: string | null
}) {
  const exit = useStatusExit(live)
  const active = live ? items.filter(a => a.type === 'action' && a.action!.state === 'active') : []
  const parts: (Shown | Shown[])[] = []
  for (const a of items) {
    if (active.includes(a)) continue
    const prev = parts.at(-1)
    if (a.type !== 'action') parts.push(a)
    else if (Array.isArray(prev)) prev.push(a)
    else parts.push([a])
  }
  const writing = active.at(-1)
  const now = writing?.action
  const latest = items.at(-1)
  const told = follow ? now ?? (latest?.type === 'action' && !latest.action!.folded ? latest.action : undefined) : now
  const said: Line | null = reply ? { text: REPLY_STATUS[reply]! } : live && !waiting ? runLine(run!, follow && told ? doing(told) : told, checking) : null
  const line = useSteady(said, said ? `${said.text} ${said.detail ?? ''}` : '', follow && said ? STEADY_MS : 0)
  const shown = stated && !follow && line?.state ? null : line
  const isDraft = !!draft && writing?.id === draft.step
  const count = now && line?.moving && WRITES.has(now.tool) ? line.detail : null
  return (
    <div ref={exit.box} className="ses-work">
      {fold}
      {[
        ...parts.map(p => Array.isArray(p)
          ? <Tools key={p[0]!.id} items={p} run={run?.state} flat={!live} className={fresh(p[0]!.id)} />
          : <Activity key={keyOf(p)} a={p} className={fresh(keyOf(p))} />),
        ...after,
      ]}
      {live && waiting && <Waiting waiting={waiting} run={run?.id} stated={stated} elsewhere={elsewhere} refused={refused} />}
      {live && shown && (
        <div ref={exit.status} className="ses-status">
          <Shimmer still={!line!.moving} detail={count ? null : line!.detail} className={run?.state === 'stopping' ? 'is-stopping' : ''}>{line!.text}</Shimmer>
          {count && !isDraft && <span className="ses-status-count">{count}</span>}
        </div>
      )}
      {live && move && <div className="ses-end-actions">{move}</div>}
      {live && draft && <DraftCard draft={draft} documents={documents} writing={isDraft} />}
      {live && !waiting && run?.state === 'running' && !isDraft && writing?.body !== undefined && showsWriting(writing.action!.label) && <Writing text={writing.body} label={writing.action!.label} />}
    </div>
  )
}, sameProps)

function Typed({ text }: { text: string }) {
  return <Markdown text={useReveal(text)} breaks />
}

const WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

function writtenLine(items: readonly Shown[], runId: string) {
  const last = items.findLast(a => a.runId === runId && a.action && a.action.state !== 'active' && WRITES.has(a.action.tool))?.action
  return last && last.state !== 'failed' ? plainLabel(last.label) : ''
}

const YOU_DECIDE = 'You decide'

function Answers({ choices, onChoose }: { choices: string[]; onChoose: (choice: string) => void }) {
  const group = useRef<HTMLDivElement>(null)
  useKeepFocus(group)
  return (
    <div ref={group} className="ses-choices" role="group" aria-label="Answers">
      {[...choices, YOU_DECIDE].map(choice => <Button key={choice} size="sm" className="ses-choice" onClick={() => onChoose(choice)}>{choice}</Button>)}
    </div>
  )
}

const READABLE = /\.(md|markdown|txt)$/i

function Writing({ text, label }: { text: string; label: string }) {
  const shown = writingTail(useReveal(text))
  return (
    <div className="ses-writing" aria-hidden="true" inert>
      <div className="ses-writing-clip">
        <div className="ses-writing-text">{READABLE.test(label) ? <Markdown text={shown} /> : <pre>{shown}</pre>}</div>
      </div>
    </div>
  )
}

function SandboxHelp({ run }: { run: Run }) {
  const repair = useStore(s => {
    if (!factoryOn(s)) return false
    const machine = s.agentRuns?.find(record => record.id === run.id)?.machine
    return s.computers?.some(computer => computer.id === machine && sandboxRepair(computer, run.agent))
  })
  return repair ? <Button size="sm" onClick={() => navigate(COMPUTER_LINK)}>Fix in Router</Button> : null
}

const Activity = memo(function Activity({ a, answered = false, className = '', onRetry, retryLabel, onDiscard, sentSession, sentRun = null, onReply, onChoose }: {
  a: LooseShown
  answered?: boolean
  className?: string
  onRetry?: (requestId: string) => void
  retryLabel?: string | undefined
  onDiscard?: (requestId: string) => void
  sentSession?: Session
  sentRun?: Run | null
  onReply?: ((a: LooseShown) => void) | null | undefined
  onChoose?: ((choice: string) => void) | null | undefined
}) {
  switch (a.type) {
    case 'prompt': return a.by ? (
      <WrittenBy session={sentSession} a={a}>{sentSession && sentRun && <SentWith session={sentSession} run={sentRun} />}</WrittenBy>
    ) : (
      <div className={'ses-prompt ' + className}>
        <PromptBubble text={a.body!} files={a.files} connection={a.connection} mark={a.reply === 'failed' && a.reason !== 'waits' && <Icon name="alertCircle" size={16} className="ses-prompt-alert" />} />
        {sentSession && sentRun && <SentWith session={sentSession} run={sentRun} />}
        {a.inside && <div className="ses-prompt-row ses-prompt-note is-waiting"><span>Read</span></div>}
        {a.reply && (
          <div className={'ses-prompt-row ses-prompt-note' + (a.reason === 'waits' ? ' is-waiting' : '')} aria-live="polite">
            {a.reply === 'failed' && a.reason === 'waits' && (
              <>
                <span>Waits until Legan is done. Keep this page open.</span>
                <Button size="sm" variant="ghost" onClick={event => { keepFocus(event.currentTarget); onDiscard?.(a.id!) }}>Discard</Button>
              </>
            )}
            {a.reply === 'failed' && a.reason !== 'waits' && (
              <>
                <span>{a.reason === 'unsure' ? REPLY_REASON.unsure : a.note || a.reason ? `Not sent. ${a.note ?? REPLY_REASON[a.reason as keyof typeof REPLY_REASON]}` : 'Not sent.'}</span>
                <Button size="sm" variant="ghost" onClick={() => onRetry?.(a.id!)}>{retryLabel}</Button>
                <Button size="sm" variant="ghost" onClick={event => { keepFocus(event.currentTarget); onDiscard?.(a.id!) }}>Discard</Button>
              </>
            )}
          </div>
        )}
      </div>
    )
    case 'thought': return <div className={'ses-thought ' + className}><Typed text={a.body!} /></div>
    case 'response': return a.signal === 'stop'
      ? <p className={'ses-note ' + className}>{a.body}</p>
      : (
        <div className={'ses-response ' + className}>
          <Typed text={a.body!} />
          {a.attach && (
            <div className="ses-file-list">
              {a.attach.map(file => <ResourceLink key={file.fileId} icon="file" title={file.name} href={api().files.downloadUrl(file.fileId)} />)}
            </div>
          )}
        </div>
      )
    case 'error': {
      const sandbox = (a.reason ?? sentRun?.reason) === 'sandbox' && sentRun
      return (
        <Callout tone="error" title={a.title ?? (sandbox ? AGENTS[sandbox.agent].sandboxTitle : 'Legan couldn’t finish')} className={'ses-callout ' + className}>
          {a.resets && <p>{a.resets}</p>}
          <p>{a.body}</p>
          {sandbox && <SandboxHelp run={sandbox} />}
        </Callout>
      )
    }
    case 'elicitation': return answered
      ? <div className={'ses-response ' + className}><Markdown text={a.body!} breaks /></div>
      : (
        <Callout tone="pending" icon="agent" title="Legan needs your input" className={'ses-callout ' + className}>
          <Markdown text={a.body ?? ''} breaks />
          {a.choices && (onChoose ? <Answers choices={a.choices} onChoose={onChoose} /> : <div className="as-md"><ul aria-label="Answers">{a.choices.map(choice => <li key={choice}>{choice}</li>)}</ul></div>)}
          <div className="ses-callout-actions">
            {a.link && <Button size="sm" kind="primary" onClick={() => navigate(a.link!.to)}>{a.link.label}</Button>}
            {onReply && !(onChoose && a.choices) && <Button size="sm" aria-label="Reply to this question" onClick={() => onReply(a)}>Reply</Button>}
          </div>
        </Callout>
      )
    default: return null
  }
})

const sizes = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const fileSize = (bytes: unknown) => typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0 ? undefined : bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${sizes.format(bytes / 1024)} KB` : `${sizes.format(bytes / 1048576)} MB`

export function useSessionFiles(session: Session) {
  const [files, setFiles] = useState<FolderFile[] | null>(null)
  const run = latestRun(session)
  const key = `${session.runs.length}:${run?.state}:${session.activities.length}`
  useEffect(() => {
    if (!run) return
    let current = true
    sessionFiles(session).then(list => { if (current) setFiles(list) }, () => {})
    return () => { current = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return files
}

export function SessionSources({ session }: { session: Session }) {
  const settings = useStore(s => s.settings)
  const people = useStore(s => s.people)
  const me = useStore(s => s.session)
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const documents = useStore(s => s.documents)
  const issues = useStore(s => s.issues)
  const state = { settings, people, session: me, teams, projects }
  const items = (session.sources ?? []).map(id => {
    const doc = documents.find(d => d.id === id && agentDocument(state, d))
    if (doc) return { id, title: doc.title, icon: documentMark(doc), to: '/document/' + id }
    const issue = issues.find(i => i.id === id && agentIssue(state, i))
    return issue && { id, title: issue.id + ' ' + issue.title, icon: 'issues', to: '/issue/' + id }
  }).filter(x => x !== undefined)
  if (!items.length) return null
  return (
    <section className="ses-files" aria-label="Sources">
      <div className="ses-label">Sources <span>{items.length}</span></div>
      <div className="ses-file-list">
        {items.map(x => <ResourceLink key={x.id} block icon={x.icon} title={x.title} onClick={() => navigate(x.to)} />)}
      </div>
    </section>
  )
}

function useRunDocuments(session: Session): Made {
  const docs = useSessionDocuments(session)
  const versions = useStore(s => s.documentVersions)
  const all = useMemo(() => runDocuments(docs, versions), [docs, versions])
  return useMemo(() => {
    const ran = new Set(session.runs.map(r => r.id))
    const byRun = new Map<string, TurnItem[]>([...all].filter(([run]) => ran.has(run)))
    const placed = new Set([...byRun.values()].flat().map(x => x.id))
    const rest = unversionedDocuments(docs.filter(d => !placed.has(d.id)), session, versions)
    for (const [run, items] of rest.byRun) byRun.set(run, [...(byRun.get(run) ?? []), ...items])
    return { byRun, loose: rest.loose }
  }, [docs, all, versions, session.runs, session.activities])
}

const madeKeys = (made: Made) => new Set([...made.loose.map(item => 'loose:' + item.id), ...[...made.byRun].flatMap(([run, items]) => items.map(item => run + ':' + item.id))])

const isWithoutDocument = (run: Run | null | undefined, made: Made) => !!run?.noDocument && !run.saving && !run.notKept && run.state === 'done' && !made.byRun.get(run.id)?.length
const savingLine = (computer: string | null, line: string) => computer ? waitingForComputer(computer) : line
const NO_DOCUMENT = 'Legan didn’t change or add a document.'
const savedList = new Intl.ListFormat('en', { type: 'conjunction' })

function useSavingOn(run: Run | null | undefined) {
  return useCheckingOn(run ? { ...run, state: 'running' } : null)
}

function SavingTurn({ run, draft, documents, line }: { line: string; run: Run | null; draft: ResultDraft | null; documents: readonly string[] }) {
  return <DraftCard draft={draft} documents={documents} saving={savingLine(useSavingOn(run), line)} />
}

function NotKeptTurn({ line }: { line: string }) {
  return (
    <div className="ses-doc is-not-kept">
      <span className="ses-doc-main"><span className="ses-doc-title">{line}</span></span>
    </div>
  )
}

function useSavingStatus(last: Run | undefined, made: Made, line: string) {
  const watched = useRef<string | null>(null)
  const computer = useSavingOn(line && last?.saving ? last : null)
  useEffect(() => { if (line && last) watched.current = last.id })
  if (line) return savingLine(computer, line)
  if (isWithoutDocument(last, made)) return NO_DOCUMENT
  const landed = last && watched.current === last.id ? made.byRun.get(last.id) ?? [] : []
  return landed.length ? `${savedList.format(landed.map(item => item.title || 'Untitled'))} saved` : ''
}

export function SessionFiles({ session }: { session: Session }) {
  const files = useSessionFiles(session)
  const arrived = useArrived(files && (files.length ? ['files'] : []))
  if (!files?.length) return null
  return (
    <section className={'ses-files' + (arrived('files') ? ' arrived' : '')} aria-label="Files">
      <div className="ses-label">Files <span>{files.length}</span></div>
      <div className="ses-file-list">
        {files.map(f => <ResourceLink key={f.name} block icon="file" title={f.name} subtitle={fileSize(f.size)} onClick={() => openSessionFile(session, f.name)} />)}
      </div>
    </section>
  )
}

export async function openSessionFile(session: Session, name: string): Promise<ReturnType<typeof toast> | void> {
  let text: string
  try {
    text = await readSessionFile(session, name)
  } catch (e) {
    return toast((e as Error).message)
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = name.split('/').at(-1)!
    a.click()
    URL.revokeObjectURL(url)
  }
  openDialog((close: () => void) => (
    <Dialog title={name} width={720} onClose={close} className="ses-file-dialog"
      footer={<><Button onClick={() => copyWithToast(text, 'Copied')}>Copy</Button><Button onClick={download}>Download</Button></>}>
      <div className="ses-file-body">
        {/\.(md|markdown|txt)$/i.test(name) ? <Markdown text={text} /> : <pre>{text}</pre>}
      </div>
    </Dialog>
  ))
}

export function SessionReply({ session, placeholder = 'Reply to Legan…' }: { session: Session; placeholder?: string }) {
  const [text, setText] = useDraft(replyDraftKey(session.id))
  const me = useStore(s => s.session.me)
  const run = latestRun(session)
  const live = isLive(run)
  const sending = useReplySending(session)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => holdReplyBox(session.id, box), [session.id])
  const draft = replyDraftKey(session.id)
  const attach = useReplySources(session)
  const { sources = [], onSourcesChange = () => {}, uploads } = attach.pill
  const { chips } = useSources(sources, onSourcesChange)
  const { quote, quoted, original } = useKeptExtras(draft)
  const { uses, edit } = useWorkTarget({ kind: 'chat', sessionId: session.id, documentId: quote?.documentId, sources, files: uploads?.ready, ...quotedFrom(quote, quoted) }, original)
  const field = useRef<HTMLTextAreaElement>(null)
  const mention = useMentions(field, text, setText, useChatMentions(session.id))
  const reason = failedFiles(uploads?.files ?? []) ?? (uploads?.uploading ? 'Your files are still uploading.' : null)
  const send = (body?: string) => {
    if (reason) return
    if (!followUp(session.id, body ?? text, { preview: edit, documentId: quote?.documentId, quote, ...attach.sent() })) return
    attach.clear()
    if (quote) keepExtras(draft, { quote: null })
  }
  return (
    <div ref={box} className="ses-reply-box">
      {quote && <QuoteChip quote={quote} onRemove={() => keepExtras(draft, { quote: null })} />}
      {(uploads?.files.length || chips) ? <WorkFiles files={uploads?.files ?? []} onRemove={key => uploads?.remove(key)}>{chips}</WorkFiles> : null}
      <EditedAnswer session={session} />
      <OtherModel session={session} edit={edit} />
      <Composer variant="reply" className="ses-reply" inputRef={field} assist={mention} value={text} onChange={setText} onSubmit={send} submitLabel="Reply" submitting={sending || !!reason} submitReason={text.trim() ? reason ?? undefined : undefined}
        leading={<Avatar id={me} size={18} />}
        placeholder={placeholder} disabled={live && !goesOnByItself(session)}
        footerRight={(live || sending) && <Button size="sm" icon="stop" onClick={() => stopWork(session.id)}>Stop</Button>} />
      {(!live || edit) && <AccountLine uses={uses} />}
    </div>
  )
}

export function useLatestTryTime(session: Session | null | undefined, time: string) {
  const format = useTime()
  const last = session && latestRun(session)
  const rerun = last && session.runs.length > 1 && !session.activities.some(a => opensTurn(a) && a.runId === last.id)
  const at = rerun ? (isLive(last) ? null : last.endedAt ?? last.lostAt) ?? last.claimedAt ?? last.startedAt : null
  return at ? format(feedTime({ at })) : time
}

export function SessionCard({ session, time }: { session: Session; time: string }) {
  const shown = useLatestTryTime(session, time)
  return (
    <ActivityItem actor="legan" actorName="Legan" className="ses-card" time={shown}
      action={<SessionState session={session} />}
      actions={<SessionMenu session={session} />}
      footer={<SessionReply session={session} />}>
      <SessionBody session={session} />
    </ActivityItem>
  )
}

export function SessionState({ session: stored }: { session: Session }) {
  const rerun = useStore(s => s.rerunning?.[stored.id] ?? null)
  const session = withConfirmation(withRerun(stored, rerun), useStore(runFacts))
  const state = sessionState(session)
  const waiting = useWaiting(session)
  const checking = useCheckingOn(latestRun(session))
  if (waiting) return <span className="ses-state" data-state="waiting">is {lowerFirst(waiting.label)}</span>
  if (checking) return <span className="ses-state" data-state="waiting">is {lowerFirst(waitingForComputer(checking))}</span>
  return <span className={'ses-state' + (state === 'active' ? ' shimmer' : '')} data-state={state}>{DOING[state]}{state === 'active' && <ShimmerSheen text={DOING[state]} />}</span>
}

export function SessionBody({ session, skipFirstPrompt = false, hideEnding = false, follow = false, onReply = () => focusReply(session.id) }: { session: Session; skipFirstPrompt?: boolean; hideEnding?: boolean; follow?: boolean; onReply?: () => void }) {
  return (
    <div className="ses-body" data-session={session.id}>
      <SessionPlan plan={session.plan} />
      <SessionActivities session={session} stated follow={follow} skipFirstPrompt={skipFirstPrompt} hideEnding={hideEnding} onReply={onReply} />
      <SessionFiles session={session} />
    </div>
  )
}
