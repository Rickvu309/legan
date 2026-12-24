import type { AgentSession, Issue, Need, NeedReason, QueuedCause, ValueRecord } from '../../../../shared/index.ts'
import type { AccountId, Clock } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { calendarIn, zoneOf, type Calendar } from './day.ts'

type Latest = Awaited<ReturnType<RunsHandle['latest']>>[number]
type Session = Partial<Pick<AgentSession, 'title' | 'project' | 'seenAt' | 'doneAt' | 'archivedAt'>>
type Item = Partial<Pick<Issue, 'title' | 'status' | 'project' | 'dueDate' | 'draft' | 'declined'>>
type Fact = Pick<Need, 'reason' | 'step' | 'since'> & { id?: string }

const SESSION_FIELDS = ['title', 'project', 'seenAt', 'doneAt', 'archivedAt'] satisfies (keyof Session)[]
const ISSUE_FIELDS = ['title', 'status', 'project', 'dueDate', 'draft', 'declined'] satisfies (keyof Item)[]
const CLOSED: ReadonlySet<string | undefined> = new Set(['done', 'canceled', 'duplicate'])

const GET_GOING: Record<QueuedCause, string> = {
  no_computer: 'Connect a computer',
  all_offline: 'Wake up a computer',
  all_paused: 'Resume a computer',
  agent_not_ready: 'Get the agent ready on a computer',
  chosen_removed: 'Get another computer ready',
  chosen_offline: 'Wake up its computer',
  chosen_paused: 'Resume its computer',
  chosen_not_ready: 'Get its computer ready',
  still_held: 'Stop it and send it again',
}

function factOf(run: Latest): Fact {
  const ended = run.endedAt ?? run.lostAt ?? run.createdAt
  const failed = (step: string): Fact => ({ reason: 'failed', step, since: ended })
  switch (run.state) {
    case 'waiting_input':
      return { reason: 'waiting', step: 'Answer Legan', since: ended }
    case 'done':
      return { reason: 'finished', step: 'Check the result', since: ended }
    case 'failed':
      return failed('See what went wrong')
    case 'lost':
      return failed('Check its computer')
    case 'stopped':
      return failed('Start it again')
    case 'queued':
      return run.queuedCause
        ? { id: `waiting:${run.id}:computer`, reason: 'waiting', step: GET_GOING[run.queuedCause], since: run.createdAt }
        : { reason: 'working', step: 'Starting', since: run.createdAt }
    case 'running':
    case 'stopping':
      return { reason: 'working', step: run.state === 'running' ? 'Working' : 'Stopping', since: run.claimedAt ?? run.createdAt }
  }
}

const stoppedByPerson = (run: Latest): boolean => (run.state === 'stopped' && !run.interrupted) || run.lostWhile === 'stopping'

const LEAVES_WHEN_OPENED: ReadonlySet<NeedReason> = new Set(['finished', 'failed'])

function runNeed(run: Latest, session: Session, issue: Item | undefined): Need[] {
  if (stoppedByPerson(run)) return []
  const { id, reason, step, since } = factOf(run)
  const closed = !!session.doneAt || !!session.archivedAt || CLOSED.has(issue?.status)
  if (reason !== 'working' && closed) return []
  if (LEAVES_WHEN_OPENED.has(reason) && (session.seenAt ?? '') >= since) return []
  const about = issue && run.issueId
  return [{
    id: id ?? `${reason}:${run.id}`, since, reason, product: 'office',
    title: issue?.title?.trim() || session.title?.trim() || 'Untitled chat',
    key: about || null,
    project: issue?.project ?? session.project ?? null,
    path: about ? issuePath(about) : `/workbench/${encodeURIComponent(run.sessionId)}`,
    step, count: 1, issue: about || null, session: run.sessionId, run: run.id,
  }]
}

const issuePath = (id: string): string => `/issue/${encodeURIComponent(id)}`

function dueNeed(id: string, issue: Item, calendar: Calendar): Need[] {
  const { dueDate } = issue
  if (!dueDate || dueDate > calendar.today || CLOSED.has(issue.status) || issue.draft || issue.declined) return []
  const since = calendar.startOf(dueDate)
  return since ? [{
    id: `due:${id}:${dueDate}`, since, reason: 'due', product: 'office', title: issue.title?.trim() || 'Untitled', key: id, project: issue.project ?? null, path: issuePath(id),
    step: 'Finish it or move the date', count: 1, issue: id, session: null, run: null,
  }] : []
}

export const officeNeeds = (records: WorkspaceHandle, runs: RunsHandle, clock: Clock) => async (accountId: AccountId): Promise<Need[]> => {
  const latest = (await runs.latest(accountId)).filter(run => !run.order && !run.factory && !stoppedByPerson(run))
  const [sessions, issues, settings] = await Promise.all([
    records.list(accountId, 'agentSessions', { ids: latest.map(run => run.sessionId), fields: SESSION_FIELDS }),
    records.list(accountId, 'issues', { fields: ISSUE_FIELDS }),
    records.get(accountId, 'storeValues', 'settings'),
  ])
  const sessionOf = new Map(sessions.map(one => [one.id, one.data as Session]))
  const issueOf = new Map(issues.map(one => [one.id, one.data as Item]))
  const { value } = (settings?.data ?? {}) as Partial<ValueRecord<'settings'>>
  const calendar = calendarIn(zoneOf(value?.workspace?.timeZone), clock.now())
  return [
    ...latest.flatMap(run => {
      const session = sessionOf.get(run.sessionId)
      return session ? runNeed(run, session, run.issueId ? issueOf.get(run.issueId) : undefined) : []
    }),
    ...[...issueOf].flatMap(([id, issue]) => dueNeed(id, issue, calendar)),
  ]
}
