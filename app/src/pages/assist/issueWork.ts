import type { SourcePick } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { useStore } from '../../lib/store.ts'
import { isLive, latestRun } from '../../lib/agent/agentSession.ts'
import { elsewhereNow, pendingOf, pendingStarts } from './pendingWork.ts'
import type { Start } from './pendingWork.ts'
import { REPLY_REASON, keptReplies, replyInFlight, usePendingReply } from './replies.ts'

type State = Pick<AppState, 'agentSessions' | 'pendingWork' | 'stoppedWork' | 'composerDrafts'>

const issueOf = (start: Start) => (start.input as { issueId?: string | null }).issueId
const failed = (start: Start) => !!start.error || (!!start.unsent && !start.elsewhere)
const underway = (start: Start) => !failed(start) && !start.stoppedAt
const refusedTool = (start: Start) => failed(start) && !!(start.input as { tool?: object }).tool

type Fits = (start: Start) => boolean

function startOn(state: State, issueId: string, fits: Fits = () => true): [string, Start] | null {
  return Object.entries(pendingStarts(state)).find(([id, start]) => issueOf(start) === issueId && fits(start) && !state.agentSessions.some(session => session.id === id)) ?? null
}

export const heldStart = (state: State, issueId: string, fits: Fits = () => true): [string, Start] | null => startOn(state, issueId, start => !underway(start) && fits(start))

export const shownStart = (state: State, issueId: string): [string, Start] | null => startOn(state, issueId, underway) ?? startOn(state, issueId, refusedTool) ?? startOn(state, issueId)

export function goingOn(state: State & Pick<AppState, 'pendingReplies'>, issueId: string): string[] {
  const sentElsewhere = keptReplies(state).filter(([, reply]) => elsewhereNow().has(reply.requestId)).map(([id]) => id)
  const works = state.agentSessions.filter(session => {
    const run = latestRun(session)
    return session.issue === issueId && ((isLive(run) && run!.state !== 'stopping') || replyInFlight(session, state.pendingReplies?.[session.id]) || sentElsewhere.includes(session.id))
  })
  const start = startOn(state, issueId, start => underway(start) && !start.stopping)
  return [...works.map(session => session.id), ...(start ? [start[0]] : [])]
}

type Ask = { message?: string | null | undefined; tool?: { id: string; template?: string } | null | undefined; files?: unknown[] | undefined; sources?: string[] | undefined; pick?: SourcePick | null | undefined }

export function sameWork(before: Ask, next: Ask): boolean {
  const [a, b] = [before, next].map(({ message, tool, files = [], sources = [], pick }) => JSON.stringify([message, tool?.id, tool?.template, files, sources, pick && Object.entries(pick).toSorted()]))
  return a === b
}

export function whyNotDone(start: Start | null, reply: ReturnType<typeof usePendingReply>): string | null {
  if (start && failed(start)) return (start.input as { tool?: object }).tool ? start.error ?? '' : null
  return reply?.state === 'failed' && reply.with?.tool ? reply.note ?? REPLY_REASON[reply.reason as keyof typeof REPLY_REASON] ?? REPLY_REASON.problem : null
}

export function useIssueWork(issueId: string) {
  const session = useStore(s => s.agentSessions.find(x => x.issue === issueId))
  const startId = useStore(s => shownStart(s, issueId)?.[0] ?? null)
  const start = useStore(s => (startId ? pendingOf(s, startId) : null))
  const reply = usePendingReply(session)
  const id = session?.id ?? startId
  const going = !!start && !failed(start) && !start.stoppedAt
  const refused = whyNotDone(start, reply)
  const code = start && failed(start) ? start.code : reply?.code
  return { id, code, busy: going || isLive(session && latestRun(session)) || replyInFlight(session, reply), refused }
}
