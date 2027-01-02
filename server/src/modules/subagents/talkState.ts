import type { SubagentsTalk, SubagentsTalkState } from '../../../../shared/index.ts'
import type { AskEnd } from './fromRuns.ts'
import { MOST_ROUNDS } from './limits.ts'
import type { Standing } from './rounds.ts'
import type { Talk, TalkRow } from './talkRows.ts'
import type { Shut } from './mayWrite.ts'
import { whyFor } from './talkWords.ts'
import type { WorkItem } from './work.ts'

export type RowEnd = { state: 'waits' | 'waits_for_chat' | 'works' | 'done' | 'failed' | 'stopped'; why: string | null }
export type Asking = { goesOn: boolean; isSameRequest: boolean; shutBy?: Shut }
export type Shown = Pick<SubagentsTalk, 'kind' | 'state' | 'round' | 'mostRounds' | 'openPoints' | 'messages' | 'needsYou' | 'mayStop' | 'why'>

const WHY_SHUT: Readonly<Record<Shut, string | null>> = { no: 'You said no, so the review ended.', only_named: whyFor('only_named', null) }
const ON_ITS_WAY: ReadonlySet<string> = new Set(['queued', 'running', 'stopping'])
const GOES: ReadonlySet<RowEnd['state']> = new Set(['waits', 'waits_for_chat', 'works'])
const STOPS: ReadonlySet<RowEnd['state']> = new Set(['waits', 'waits_for_chat'])

export const isGoing = ({ state, mayStop }: Shown): boolean => mayStop || state === 'works' || state === 'waits'

export const askEnd = (end: AskEnd | undefined, isClosed: boolean): RowEnd =>
  !end || end.state === 'done' ? { state: 'done', why: null } : end.state === 'stopped' || end.state === 'stopping' ? { state: 'stopped', why: null } : end.state === 'failed' ? { state: 'failed', why: whyFor(end.reason, isClosed ? null : end.error) } : { state: 'waits', why: null }

export function workEnd(item: WorkItem | undefined, isClosed: boolean): RowEnd {
  if (!item) return { state: 'done', why: null }
  const { progress: { runId, state, goesOn, reason, error } } = item
  if (runId === item.line && state === 'queued') return { state: 'waits_for_chat', why: null }
  if (state === 'stopped' || state === 'failed') return { state, why: whyFor(item.refusal ?? reason, isClosed ? null : error) }
  if (state === 'waiting_input' || item.waitsForConsent) return { state: 'waits', why: null }
  if (goesOn || ON_ITS_WAY.has(state)) return { state: 'works', why: null }
  if (state === 'done') return { state, why: null }
  return { state: 'failed', why: whyFor(item.refusal ?? reason, isClosed ? null : error) }
}

function reviewState(newest: TalkRow, end: RowEnd, standing: Standing, isStopped: boolean, asking: Asking): SubagentsTalkState {
  if (isStopped || newest.stoppedBy === 'person') return 'stopped'
  if (GOES.has(end.state)) return 'waits'
  if (end.state === 'failed' || end.state === 'stopped') return end.state
  if (standing.is === 'agreed' || standing.is === 'undecided') return standing.is
  return asking.shutBy ? 'stopped' : asking.goesOn ? 'open' : 'left'
}

const stateOfRow = ({ kind, stoppedBy }: TalkRow, { state }: RowEnd): SubagentsTalkState => (kind === 'work' ? state : stoppedBy === 'person' ? 'stopped' : state === 'done' ? 'answered' : state)

export function shownOf({ latest, review, messages }: Talk, ends: ReadonlyMap<string, RowEnd>, standing: Standing | null, isStopped: boolean, asking: Asking): Shown {
  const isOnItsWay = ({ run }: TalkRow) => GOES.has(ends.get(run)!.state)
  const now = latest.findLast(isOnItsWay) ?? latest.at(-1)!
  const last = review.at(-1)
  const isReview = !!last && !!standing && (!!now.review || (last.requestRun === now.requestRun && !isOnItsWay(now)))
  const row = isReview ? last : now
  const end = ends.get(row.run)!
  const state = isReview ? reviewState(last, end, standing, isStopped, asking) : stateOfRow(row, end)
  const isUnanswered = state === 'waits' || ((state === 'failed' || state === 'stopped') && end.state !== 'done')
  return {
    kind: isReview ? 'review' : row.kind === 'work' ? 'work' : 'question', state, round: isReview ? standing.round + Number(isUnanswered) : 0, mostRounds: MOST_ROUNDS,
    openPoints: isReview && (state === 'open' || state === 'undecided' || state === 'left') ? standing.open?.points.length ?? 0 : 0, messages,
    needsYou: state === 'undecided' && asking.isSameRequest, mayStop: state === 'open' || latest.some(one => one.kind !== 'work' ? STOPS.has(ends.get(one.run)!.state) : ends.get(one.run)!.state === 'waits_for_chat'), why: state === 'failed' || (state === 'stopped' && row.kind === 'work') ? end.why : isReview && state === 'stopped' && asking.shutBy && !isStopped && end.state === 'done' ? WHY_SHUT[asking.shutBy] : null,
  }
}
