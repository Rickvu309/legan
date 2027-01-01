import type { AgentSession, Issue, Need, NeedReason, QueuedCause, ValueRecord } from '../../../../shared/index.ts'
import type { AccountId, Clock, RunId } from '../../platform/index.ts'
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
  plan_limit: 'See why it waits, or select Go on',
}

export const waitsForComputer = (run: Latest | undefined): (Fact & { id: string }) | null =>
  run?.state === 'queued' && run.queuedCause && run.queuedCause !== 'computer_full' ? { id: `waiting:${run.id}:computer`, reason: 'waiting', step: run.queuedCause === 'plan_limit' && !run.order ? 'Wait until an account is back, or choose another one' : GET_GOING[run.queuedCause], since: run.createdAt } : null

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

const GOING: ReadonlySet<Latest['state']> = new Set(['queued', 'running', 'stopping'])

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
    path: about ? issuePath(about) : `/work/${encodeURIComponent(run.sessionId)}`,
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

export async function sharedIssueNotice(records: WorkspaceHandle, runs: RunsHandle, accountId: AccountId, runId: RunId): Promise<Need | undefined> {
  if (!(await runs.mayReadSharedIssue(accountId, runId))) return
  const run = (await runs.latest(accountId)).find(one => one.id === runId)
  if (!run?.issueId) return
  const [session, issue] = await Promise.all([
    records.get(accountId, 'agentSessions', run.sessionId),
    records.get(accountId, 'issues', run.issueId),
  ])
  if (!session?.data || !issue?.data) return
  const { seenAt, doneAt, archivedAt } = session.data
  return runNeed(run, { seenAt, doneAt, archivedAt }, issue.data)[0]
}

async function withoutDeletedIssue(records: WorkspaceHandle, accountId: AccountId, latest: Latest[], listed: ReadonlySet<string>): Promise<Latest[]> {
  const missingOf = (run: Latest): string[] => (run.issueId && !run.order && !GOING.has(run.state) && !listed.has(run.issueId) ? [run.issueId] : [])
  const missing = latest.flatMap(missingOf)
  if (!missing.length) return latest
  const deleted = new Set(await records.known(accountId, missing))
  return latest.filter(run => !missingOf(run).some(id => deleted.has(id)))
}

const ANY_SOURCE = ['documents', 'issues'] as const

const sources = (run: Latest) => [run.issueId, run.documentId, ...run.sources].filter((id): id is string => !!id)

export async function readKnown(records: WorkspaceHandle, runs: RunsHandle, clock: Clock, accountId: AccountId, zone: string | null, person = accountId) {
  const own = person === accountId
  const all = await runs.latest(accountId, { startedBy: person })
  const asked = all.filter(run => !run.order && !stoppedByPerson(run)).map(run => run.sessionId)
  const [sessions, settings] = await Promise.all([
    records.list(accountId, 'agentSessions', { ids: asked, fields: SESSION_FIELDS }),
    own ? records.get(accountId, 'storeValues', 'settings') : null,
  ])
  const calendar = calendarIn(zone ?? zoneOf(zoneIn(settings)), clock.now())
  const issues = own ? await records.issueCandidates(accountId, { ids: all.flatMap(run => run.issueId ?? []), dueBy: calendar.today, closed: CLOSED, fields: ISSUE_FIELDS }) : []
  const recent = await withoutDeletedIssue(records, accountId, all, new Set(issues.map(one => one.id)))
  const projects = sessions.flatMap(one => textOf(one.data?.project) ?? [])
  const ids = new Set([...issues.map(one => one.id), ...recent.flatMap(sources), ...projects])
  const hidden = await records.closedSources({ workspace: accountId, person }, [...ids])
  const isHidden = (run: Latest) => (!!run.issueId && hidden(run.issueId, 'issues')) || (!!run.documentId && hidden(run.documentId, 'documents')) || run.sources.some(id => hidden(id, ...(run.sourceKinds[id] ?? ANY_SOURCE)))
  return {
    latest: recent.filter(run => !isHidden(run)),
    issues: issues.filter(one => !hidden(one.id, 'issues')),
    sessions: sessions.filter(one => !hidden(textOf(one.data?.project) ?? '', 'projects')),
    settings,
    calendar,
  }
}

export const officeNeeds = ({ latest, issues, sessions, calendar }: Awaited<ReturnType<typeof readKnown>>): Need[] => {
  const sessionOf = new Map(sessions.map(one => [one.id, one.data as Session]))
  const issueOf = new Map(issues.map(one => [one.id, one.data as Item]))
  return [
    ...latest.filter(run => !run.order && !run.factory).flatMap(run => {
      const session = sessionOf.get(run.sessionId)
      return session ? runNeed(run, session, run.issueId ? issueOf.get(run.issueId) : undefined) : []
    }),
    ...[...issueOf].flatMap(([id, issue]) => dueNeed(id, issue, calendar)),
  ]
}
