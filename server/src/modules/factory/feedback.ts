import type { AccountId, Tx } from '../../platform/index.ts'
import type { Criterion, GuidanceNote, SpecProposal, WorkAttempt, WorkFeedback, WorkReview } from '../../../../shared/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'

const MAX_GUIDANCE = 30

export type FactOf = { workAttempts: WorkAttempt; workReviews: WorkReview; specProposals: SpecProposal; guidanceNotes: GuidanceNote }
export type Facts = keyof FactOf

type Reader = Pick<WorkspaceHandle, 'list'>

export async function factIn<C extends Facts>(records: Pick<WorkspaceHandle, 'get'>, tx: Tx, accountId: AccountId, collection: C, id: string): Promise<FactOf[C] | null> {
  const found = await records.get(accountId, collection, id, { tx })
  return found?.data && !found.deleted ? ({ ...found.data, id } as unknown as FactOf[C]) : null
}

const oldestFirst = <T extends { at: string; id: string }>(a: T, b: T) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)

export async function listed<C extends Facts>(records: Reader, tx: Tx, accountId: AccountId, collection: C): Promise<FactOf[C][]> {
  return (await records.list(accountId, collection, { tx })).flatMap(record => (record.data && !record.deleted ? [{ ...record.data, id: record.id } as unknown as FactOf[C]] : []))
}

export const NOT_CLEAR = 'Not clear if this is met: '
export const REVIEWER = 'Reviewer: '

const unmetOf = (asked: readonly Criterion[], review: Pick<WorkReview, 'criteria'>): string[] => {
  const texts = new Map(asked.map(item => [item.id, item.text]))
  return review.criteria.flatMap(({ id, verdict: judged, note }) => {
    if (judged === 'met' || (judged === 'unclear' && !note)) return []
    const line = `${judged === 'unclear' ? NOT_CLEAR : ''}${texts.get(id) ?? id}`
    return [note ? `${line}\n${REVIEWER}${note}` : line]
  })
}

export async function feedbackFor(records: Reader, tx: Tx, accountId: AccountId, order: string): Promise<WorkFeedback[]> {
  const attempts = new Map((await listed(records, tx, accountId, 'workAttempts')).filter(item => item.order === order).map(item => [item.id, item]))
  return (await listed(records, tx, accountId, 'workReviews'))
    .filter(review => review.order === order && review.decision === 'changes_requested')
    .toSorted((a, b) => a.n - b.n)
    .flatMap(review => {
      const attempt = attempts.get(review.attempt)
      return attempt ? [{ attempt: attempt.n, note: review.note, unmet: unmetOf(attempt.criteria, review) }] : []
    })
}

export async function keptGuidance(records: Reader, tx: Tx, accountId: AccountId, project: string): Promise<GuidanceNote[]> {
  return (await listed(records, tx, accountId, 'guidanceNotes')).filter(note => note.project === project && note.state === 'kept').toSorted(oldestFirst).slice(-MAX_GUIDANCE)
}
