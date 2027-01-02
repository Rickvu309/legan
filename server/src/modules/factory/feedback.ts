import { stripVTControlCharacters } from 'node:util'
import { parseId, type AccountId, type Tx } from '../../platform/index.ts'
import type { Criterion, GuidanceNote, SpecProposal, WorkAttempt, WorkCheck, WorkDelivery, WorkFeedback, WorkReview } from '../../../../shared/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { INVISIBLE } from './customerWords.ts'
import { checksOf } from './gaps.ts'

const MAX_GUIDANCE = 30
const LOG_BYTES = 64 * 1024
const LOG_LINES = 60
const LOG_CHARS = 4_000
const ALL_LOGS_CHARS = 20_000

export type FactOf = { workAttempts: WorkAttempt; workReviews: WorkReview; workDeliveries: WorkDelivery; specProposals: SpecProposal; guidanceNotes: GuidanceNote }
export type Facts = keyof FactOf

type Reader = Pick<WorkspaceHandle, 'list'>

export async function factIn<C extends Facts>(records: Pick<WorkspaceHandle, 'get'>, tx: Tx, accountId: AccountId, collection: C, id: string): Promise<FactOf[C] | null> {
  const found = await records.get(accountId, collection, id, { tx })
  return found?.data && !found.deleted ? ({ ...found.data, id } as unknown as FactOf[C]) : null
}

const oldestFirst = <T extends { at: string; id: string }>(a: T, b: T) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)

export async function listed<C extends Facts>(records: Reader, tx: Tx, accountId: AccountId, collection: C, options?: { ids?: readonly string[]; fields?: readonly string[] }): Promise<FactOf[C][]> {
  return (await records.list(accountId, collection, { tx, ...options })).flatMap(record => (record.data && !record.deleted ? [{ ...record.data, id: record.id } as unknown as FactOf[C]] : []))
}

export async function attemptsOf(records: Reader, tx: Tx, accountId: AccountId, order: { id: string; attempts: number; latestAttempt?: string | null }, fields?: readonly string[]): Promise<WorkAttempt[]> {
  if (!order.attempts) return []
  const options = fields ? { fields } : undefined
  if (order.latestAttempt === `${order.id}:${order.attempts}`) {
    const ids = Array.from({ length: order.attempts }, (_, i) => `${order.id}:${i + 1}`)
    const found = await listed(records, tx, accountId, 'workAttempts', { ids, ...options })
    if (found.length === order.attempts) return found
  }
  return (await listed(records, tx, accountId, 'workAttempts', options)).filter(item => item.order === order.id)
}

export const NOT_CLEAR = 'Not clear if this is met: '
export const REVIEWER = 'Reviewer: '

const unmetOf = (asked: readonly Criterion[], review: Pick<WorkReview, 'criteria'>, metSince: ReadonlySet<string>): string[] => {
  const texts = new Map(asked.map(item => [item.id, item.text]))
  return review.criteria.flatMap(({ id, verdict: judged, note }) => {
    if (judged === 'met' || metSince.has(id)) return []
    const line = `${judged === 'unclear' ? NOT_CLEAR : ''}${texts.get(id) ?? id}`
    return [note ? `${line}\n${REVIEWER}${note}` : line]
  })
}

const NONE: ReadonlySet<string> = new Set()

export async function everHeldKey(records: Pick<WorkspaceHandle, 'list'>, tx: Tx, accountId: AccountId, order: string, built: number): Promise<boolean> {
  const ids = Array.from({ length: built }, (_, i) => `${order}:${i + 1}`)
  const all = await records.list(accountId, 'workAttempts', { tx, ids, fields: ['evidence'] })
  return all.some(({ data }) => data?.evidence?.redacted)
}

export async function feedbackFor(records: Reader, tx: Tx, accountId: AccountId, order: string | { id: string; attempts: number; latestAttempt?: string | null }, starter?: AccountId): Promise<{ asked: WorkFeedback[]; open: WorkFeedback[]; github?: string[]; latest?: WorkFeedback & { review: string } }> {
  if (typeof order !== 'string' && !order.attempts) return { asked: [], open: [] }
  const orderId = typeof order === 'string' ? order : order.id
  const attemptRows = typeof order === 'string'
    ? await listed(records, tx, accountId, 'workAttempts')
    : await attemptsOf(records, tx, accountId, order)
  const attempts = new Map(attemptRows.filter(item => item.order === orderId).map(item => [item.id, item]))
  const reviews = (await listed(records, tx, accountId, 'workReviews')).filter(review => review.order === orderId).toSorted((a, b) => a.n - b.n)
  const settles = reviews.some(review => review.decision === 'accepted' && attempts.get(review.attempt)?.github?.some(item => item.count))
  const deliveries = settles ? await listed(records, tx, accountId, 'workDeliveries', { fields: ['attempt', 'state'] }) : []
  const delivered = new Set(deliveries.filter(delivery => delivery.state === 'delivered').map(delivery => delivery.attempt))
  const metSince = new Set<string>()
  const github: string[] = []
  const accepted = new Set<string>()
  const requests: Array<{ asked: WorkFeedback; open: WorkFeedback }> = []
  let latest: WorkFeedback & { review: string } | undefined
  for (const review of reviews.toReversed()) {
    const attempt = attempts.get(review.attempt)
    if (attempt && review.decision === 'accepted' && delivered.has(attempt.id)) for (const item of attempt.github ?? []) if (item.count) accepted.add(item.review)
    if (attempt && review.decision === 'changes_requested') {
      if (review.githubCount && !accepted.has(review.id) && (!starter || review.by === starter)) github.push(review.id)
      const said = (settled: ReadonlySet<string>): WorkFeedback => ({ attempt: attempt.n, note: review.note, unmet: unmetOf(attempt.criteria, review, settled), ...(review.pictures?.length && { pictures: review.pictures }) })
      latest ??= { ...said(NONE), review: review.id }
      if (!review.githubCount || review.note || review.pictures?.length || review.criteria.some(one => one.verdict !== 'met')) requests.push({ asked: said(NONE), open: said(metSince) })
    }
    for (const { id, verdict } of review.criteria) if (verdict === 'met') metSince.add(id)
  }
  requests.reverse()
  return { ...(github.length && { github }), ...(latest && { latest }), asked: requests.map(item => item.asked), open: requests.map(item => item.open).filter(({ note, unmet, pictures }) => note.trim() || unmet.length || pictures) }
}

export type CheckResult = Pick<WorkCheck, 'name' | 'command' | 'status' | 'exitCode' | 'reason'> & { log: string | null }

type Reported = Pick<WorkAttempt, 'checks' | 'evidence'>

const unpassed = (attempt: Reported): WorkCheck[] => checksOf(attempt).filter(check => check.status !== 'passed')

function endOf(raw: string, most: number): string {
  const lines = stripVTControlCharacters(raw).split(/\r?\n|[\v\f\u0085\u2028\u2029]/).map(line => {
    const shown = line.trimEnd()
    return shown.slice(shown.lastIndexOf('\r') + 1).replace(/\t/g, '  ').replace(INVISIBLE, '')
  })
  const text = lines.join('\n').trimEnd().split('\n').slice(-LOG_LINES).join('\n')
  if (text.length <= most) return text
  const end = text.slice(-most)
  return end.slice(end.indexOf('\n') + 1).toWellFormed()
}

async function readEnd(files: Pick<FilesHandle, 'open'>, accountId: AccountId, fileId: string): Promise<string | null> {
  const id = parseId('file', fileId)
  if (!id) return null
  try {
    const found = await files.open(accountId, id)
    if (!found) return null
    let end = Buffer.alloc(0)
    for await (const chunk of found.stream) end = Buffer.concat([end, chunk as Buffer]).subarray(-LOG_BYTES)
    return end.toString('utf8')
  } catch {
    return null
  }
}

export async function readLogs(files: Pick<FilesHandle, 'open'>, accountId: AccountId, attempt: Reported): Promise<ReadonlyMap<string, string>> {
  const logs = new Map<string, string>()
  const named = unpassed(attempt).flatMap(({ log }) => (log ? [log] : []))
  for (const id of new Set(named)) {
    const text = await readEnd(files, accountId, id)
    if (text !== null) logs.set(id, endOf(text, Math.min(LOG_CHARS, Math.floor(ALL_LOGS_CHARS / named.length))))
  }
  return logs
}

export const resultsOf = (attempt: Reported, logs: ReadonlyMap<string, string>): CheckResult[] =>
  unpassed(attempt).map(({ name, command, status, exitCode, reason, log }) => ({ name, command, status, exitCode, ...(reason && { reason }), log: (log && logs.get(log)) ?? null }))

export async function keptGuidance(records: Reader, tx: Tx, accountId: AccountId, project: string): Promise<GuidanceNote[]> {
  return (await listed(records, tx, accountId, 'guidanceNotes')).filter(note => note.project === project && note.state === 'kept').toSorted(oldestFirst).slice(-MAX_GUIDANCE)
}
