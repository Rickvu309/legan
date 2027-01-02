import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AgentRun, AgentSession, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { ActivityItem, Button, Callout } from '../../../design-system/index.ts'
import { useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { CopyCommand } from '../kit/CopyCommand.tsx'
import { StageMark } from '../kit/marks.tsx'
import { LogBlock } from '../review/CheckLog.tsx'
import { shownLog } from '../review/log.ts'
import { useTarget } from '../target/useTarget.ts'
import { slots } from '../work-orders/slots.ts'
import { Answer, UnsentAnswer } from './Answer.tsx'
import { builtOnLine, isWithoutCode } from './builtOn.ts'
import { resumedLine } from './resumed.ts'
import { Evidence } from './Evidence.tsx'
import { failureOf, reasonOf, stoppedLine, type Failure } from './failures.ts'
import { isOnTheMove, moveEnd, movedHere, moveNote } from './move.ts'
import { unfinishedLine } from './unfinished.ts'
import { changedSince } from './changed.ts'
import { GoOn } from './GoOn.tsx'
import { HELD, heldWords, holdOf, saidOf } from './held.ts'
import { openGiven } from './Given.tsx'
import { Asked } from './Said.tsx'
import { hasSteps, questionOf, sessionOf } from './runs.ts'
import { clock, isLive, isTicking, timeLine, workedMs } from './times.ts'
import { buildId, focusAnswer, useContent, useReviewOf, useRuns, useStarting, useStop } from './useAttempt.ts'
import { STARTING } from './starting.ts'
import { stateOf } from './words.ts'
import { nowMs } from '../kit/clock.ts'
import './attempts.css'

type CardProps = { order: WorkOrder; attempts: readonly WorkAttempt[]; attempt: WorkAttempt; latest?: boolean; seek?: boolean; actions?: ReactNode }

export function AttemptCard({ order, attempts, attempt, latest = false, seek = false, actions: end }: CardProps) {
  const { n, state } = attempt
  const content = useRef<HTMLDivElement>(null)
  const review = useReviewOf(attempt)
  const runs = useRuns(attempt)
  const stored = useStore(s => s.agentSessions.find(one => one.id === attempt.session))
  const session = useMemo(() => sessionOf(attempt, stored, runs), [attempt, stored, runs])
  const SessionBody = useSessionBody()
  useEffect(() => { if (seek) content.current?.closest('article')?.scrollIntoView({ block: 'start' }) }, [seek])
  const starting = useStarting(attempt)
  const { words, stage } = stateOf(attempt, review, starting)
  const computers = useStore(s => s.computers)
  const failure = failureOf(attempt, computers)
  const run = runs.at(-1)
  const from = isOnTheMove(attempt) ? moveNote(attempt) : movedHere(attempts, attempt)
  const stopped = attempt.moving?.state === 'refused' ? null : moveEnd(attempts, attempt) ?? stoppedLine(attempt, { began: !runs.length || runs.some(one => one.claimedAt), byYou: !run?.interrupted })
  const kept = unfinishedLine(attempt)
  const feedback = attempt.feedback.at(-1)
  const finished = state === 'done' || !!attempt.evidence
  const { ReviewSlot } = slots
  return (
    <ActivityItem className="fac-at-item" label={`Attempt ${n}`} icon={<StageMark stage={stage} latestAttempt={state} />} actorName={`Attempt ${n}`} action={<span role="status">{holdOf(attempt, run) ? HELD : words}</span>} actions={end}>
      <div ref={content} id={buildId(order.id, n)} className="fac-at">
        <Bar attempt={attempt} runs={runs} />
        {latest && <Outdated order={order} attempt={attempt} />}
        {feedback && <Asked feedback={feedback} />}
        {failure && (latest ? <LatestFailed order={order} failure={failure} noneWith={attempt.reason === 'plan_limit' ? run?.choice?.noneWith : undefined} /> : <Callout tone="error" size="sm" title={reasonOf(attempt) || failure.title} />)}
        {attempt.moving?.state === 'refused' && latest && <Callout tone="error" size="sm" title={`This didn’t move to ${attempt.moving.computer}, and the build has stopped`}><p>{attempt.moving.text}</p></Callout>}
        {(from || stopped || kept) && <p className="fac-at-quiet">{[from, stopped, kept].filter(Boolean).join(' ')}</p>}
        <Run attempt={attempt} run={run} session={session} SessionBody={SessionBody} starting={starting} />
        {state === 'waiting_input' && (!run || run.state === 'waiting_input') && <Answer key={run?.id ?? attempt.run} attempt={attempt} run={run?.id ?? attempt.run} ready={!session || !!SessionBody} question={SessionBody && session ? null : questionOf(stored, runs)} />}
        {latest && <UnsentAnswer attempt={attempt} />}
        {!finished && (attempt.builtOn?.why || (attempt.onto && attempt.builtOn?.how === 'summary')) && !isWithoutCode(attempt) && <p className="fac-at-quiet">{builtOnLine(attempt)}</p>}
        {!finished && attempt.resumed && <p className="fac-at-quiet">{resumedLine(attempt)}</p>}
        {attempt.onto && attempt.reason !== 'no_conflicts' && <p className="fac-at-quiet">{attempt.onto.resolve ? `Resolves conflicts on pull request #${attempt.onto.number}.` : `Builds on pull request #${attempt.onto.number}. Changes other people made stay.`}</p>}
        {finished && <Evidence attempt={attempt} orderKey={order.key} accepted={review?.decision === 'accepted'} />}
        {review && ReviewSlot && <ReviewSlot order={order} attempts={attempts} attempt={attempt} />}
      </div>
    </ActivityItem>
  )
}

function Bar({ attempt, runs }: { attempt: WorkAttempt; runs: readonly AgentRun[] }) {
  const time = useTime()
  const { stopping, stop } = useStop(attempt, runs)
  const { state } = attempt
  return (
    <div className="fac-at-bar">
      <span className="fac-at-where">{(isTicking(state) || state === 'waiting_input') && <Elapsed runs={runs} ticking={isTicking(state)} />}{time(timeLine(attempt, runs))}</span>
      <Button size="sm" kind="ghost" onClick={() => openGiven(attempt)}>See what it was given</Button>
      {state === 'waiting_input' && <Button size="sm" loading={stopping} onClick={stop}>Stop</Button>}
    </div>
  )
}

function Elapsed({ runs, ticking }: { runs: readonly AgentRun[]; ticking: boolean }) {
  const [now, setNow] = useState(() => nowMs())
  useEffect(() => {
    if (!ticking) return
    const timer = setInterval(() => setNow(nowMs()), 1000)
    return () => clearInterval(timer)
  }, [ticking])
  const worked = workedMs(runs, now)
  return worked === null ? null : <><span className="fac-at-clock" role="timer" aria-label="Time worked">{clock(worked)}</span> </>
}

function Outdated({ order, attempt }: { order: WorkOrder; attempt: WorkAttempt }) {
  const found = useContent(attempt.id)
  return changedSince(order, attempt, found.state === 'ready' ? found.content : null) && <p className="fac-at-caption">Built from an earlier text.</p>
}

function LatestFailed({ order, failure, noneWith }: { order: WorkOrder; failure: Failure; noneWith: string | undefined }) {
  const { act, state: { blocked } } = useTarget(order)
  const { title, text, command, log, action, about, blocks } = failure
  if (blocks && blocked?.reason === blocks) return <Callout tone="error" size="sm" title={title} />
  return (
    <Callout tone="error" size="sm" title={title}>
      <p>{text}</p>
      {noneWith && <p>No other account in your order has {noneWith}. To go on now, choose another model, then build again.</p>}
      {(command || action) && (
        <div className="fac-callout-acts">
          {command && <CopyCommand command={command} />}
          {action && <Button size="sm" onClick={() => act(action.does, about, action.at)}>{action.label}</Button>}
        </div>
      )}
      {log && <LogBlock label="Log of the install command" text={shownLog(log).text} />}
    </Callout>
  )
}

const LOOK_AGAIN_MS = 250

function useSessionBody() {
  const [, look] = useState(0)
  const { SessionBody } = actions
  useEffect(() => {
    if (SessionBody) return
    const timer = setInterval(() => look(n => n + 1), LOOK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [SessionBody])
  return SessionBody
}

type RunProps = { attempt: WorkAttempt; run: AgentRun | undefined; session: AgentSession | null; SessionBody: typeof actions.SessionBody; starting: boolean }

function Run({ attempt, run, session, SessionBody, starting }: RunProps) {
  const time = useTime()
  const { id, state, target, summary } = attempt
  if (starting && (state === 'running' || !hasSteps(session))) {
    return <p className="fac-at-quiet">{STARTING} on {target.machineName}. What the agent does shows here as it works.</p>
  }
  if (state === 'queued' && !hasSteps(session)) {
    const hold = holdOf(attempt, run)
    return (
      <div className="fac-at-quiet">
        <p>{hold ? time(heldWords(hold)) : saidOf(run) ?? `Waiting for ${target.machineName} to be free.`}</p>
        <p>Nothing has started yet. What the agent does shows here as it works.</p>
        {hold && <><p>Go on ends this wait for all builds. Another limit can still keep some waiting.</p><GoOn hold={hold.id} /></>}
      </div>
    )
  }
  if (!session || (!hasSteps(session) && !isTicking(state))) return summary ? <p className="fac-at-typed">{summary}</p> : null
  if (!SessionBody) return <p className="fac-at-quiet" aria-busy="true">{isLive(state) ? 'Opening the build…' : 'Opening what the agent did…'}</p>
  return <div className="fac-at-run ses-threaded"><SessionBody session={session} skipFirstPrompt hideEnding follow onReply={() => focusAnswer(id)} /></div>
}
