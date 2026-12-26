import type { AgentSession, Issue, Need, NeedReason, QueuedCause, ValueRecord } from '../../../../shared/index.ts'
import type { AccountId, Clock } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { calendarIn, zoneOf, type Calendar } from './day.ts'

type Latest = Awaited<ReturnType<RunsHandle['latest']>>[number]
type Session = Partial<Pick<AgentSession, 'title' | 'project' | 'seenAt' | 'doneAt' | 'archivedAt'>>
type Item = Partial<Pick<Issue, 'title' | 'status' | 'project' | 'dueDate' | 'draft' | 'declined'>>
type Fact = Pick<Need, 'reason' | 'step' | 'since'> & { id?: string }

const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const titleOf = (value: unknown): string | null => textOf(value)?.trim() || null

const ISSUE_FIELDS = ['title', 'status', 'project', 'dueDate', 'draft', 'declined'] satisfies (keyof Item)[]
const CLOSED: ReadonlySet<string | undefined> = new Set(['done', 'canceled', 'duplicate'])

const GET_GOING: Record<Exclude<QueuedCause, 'computer_full'>, string> = {
  no_computer: 'Connect a computer',
  all_offline: 'Wake up a computer',
  all_paused: 'Resume a computer',
  agent_not_ready: 'Get the agent ready on a computer',
  chosen_removed: 'Get another computer ready',
  chosen_offline: 'Wake up its computer',
  chosen_paused: 'Resume its computer',
  chosen_not_ready: 'Get its computer ready',
  sign_in: 'Get its AI account ready',
  source_gone: 'Sign in to its AI account again',
  hub_off: 'Turn on the hub',
  hub_limit: 'Wait for your limit on the hub',
  still_held: 'Stop it and send it again',
}

export const waitsForComputer = (run: Latest | undefined): (Fact & { id: string }) | null =>
  run?.state === 'queued' && run.queuedCause && run.queuedCause !== 'computer_full' ? { id: `waiting:${run.id}:computer`, reason: 'waiting', step: GET_GOING[run.queuedCause], since: run.createdAt } : null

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
      return waitsForComputer(run) ?? { reason: 'working', step: run.queuedCause ? 'Waiting for its turn' : 'Starting', since: run.createdAt }
    case 'running':
    case 'stopping':
      return { reason: 'working', step: run.state === 'running' ? 'Working' : 'Stopping', since: run.claimedAt ?? run.createdAt }
  }
}

const stoppedByPerson = (run: Latest): boolean => (run.state === 'stopped' && !run.interrupted) || run.lostWhile === 'stopping'

const LEAVES_WHEN_OPENED: ReadonlySet<NeedReason> = new Set(['finished', 'failed'])

function runNeed(run: Latest, session: Session, issue: Item | undefined): Need[] {
  if (stoppedByPerson(run) || (run.issueGone && !issue)) return []
  const { id, reason, step, since } = factOf(run)
  const closed = !!session.doneAt || !!session.archivedAt || CLOSED.has(issue?.status)
  if (reason !== 'working' && closed) return []
  if (LEAVES_WHEN_OPENED.has(reason) && (textOf(session.seenAt) ?? '') >= since) return []
  const about = issue && run.issueId
  return [{
    id: id ?? `${reason}:${run.id}`, since, reason, product: 'office',
    title: titleOf(issue?.title) ?? titleOf(session.title) ?? 'Untitled chat',
    key: about || null,
    project: textOf(issue?.project) ?? textOf(session.project),
    path: about ? issuePath(about) : `/workbench/${encodeURIComponent(run.sessionId)}`,
    step, count: 1, issue: about || null, session: run.sessionId, run: run.id,
  }]
}

const issuePath = (id: string): string => `/issue/${encodeURIComponent(id)}`

function dueNeed(id: string, issue: Item, calendar: Calendar): Need[] {
  const dueDate = textOf(issue.dueDate)
  if (!dueDate || dueDate > calendar.today || CLOSED.has(issue.status) || issue.draft || issue.declined) return []
  const since = calendar.startOf(dueDate)
  return since ? [{
    id: `due:${id}:${dueDate}`, since, reason: 'due', product: 'office', title: titleOf(issue.title) ?? 'Untitled', key: id, project: textOf(issue.project), path: issuePath(id),
    step: 'Finish it or move the date', count: 1, issue: id, session: null, run: null,
  }] : []
}

export const zoneIn = (settings: WorkspaceRecord<'storeValues'> | null): unknown => ((settings?.data ?? {}) as Partial<ValueRecord<'settings'>>).value?.workspace?.timeZone

const SESSION_FIELDS = ['title', 'project', 'seenAt', 'doneAt', 'archivedAt'] satisfies (keyof Session)[]

export async function readKnown(records: WorkspaceHandle, runs: RunsHandle, accountId: AccountId) {
  const latest = await runs.latest(accountId)
  const asked = latest.filter(run => !run.order && !stoppedByPerson(run)).map(run => run.sessionId)
  const [sessions, settings] = await Promise.all([
    records.list(accountId, 'agentSessions', { ids: asked, fields: SESSION_FIELDS }),
    records.get(accountId, 'storeValues', 'settings'),
  ])
  return { latest, sessions, settings }
}

export const officeNeeds = (records: WorkspaceHandle, clock: Clock) => async (accountId: AccountId, { latest, sessions, settings }: Awaited<ReturnType<typeof readKnown>>, zone: string | null): Promise<Need[]> => {
  const sessionOf = new Map(sessions.map(one => [one.id, one.data as Session]))
  const calendar = calendarIn(zone ?? zoneOf(zoneIn(settings)), clock.now())
  const officeRuns = latest.filter(run => !run.order && !run.factory)
  const ids = officeRuns.flatMap(run => run.issueId ?? [])
  const issues = await records.issueCandidates(accountId, { ids, dueBy: calendar.today, fields: ISSUE_FIELDS })
  const issueOf = new Map(issues.map(one => [one.id, one.data as Item]))
  return [
    ...officeRuns.flatMap(run => {
      const session = sessionOf.get(run.sessionId)
      return session ? runNeed(run, session, run.issueId ? issueOf.get(run.issueId) : undefined) : []
    }),
    ...[...issueOf].flatMap(([id, issue]) => dueNeed(id, issue, calendar)),
  ]
}
