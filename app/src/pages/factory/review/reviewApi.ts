import type { GuidanceNote, SpecKind, SpecProposal, SpecRevisionContent, WorkReview } from '../../../../../shared/index.ts'
import { ApiError, api, remote } from '../../../lib/remote/index.ts'
import { getState, insert, patch, uid } from '../../../lib/store.ts'
import { standIn } from '../api.ts'
import { gapsOf } from '../gaps.ts'
import { markOf } from '../kit/spec.ts'

type FactoryApi = ReturnType<typeof api>['factory']
type ReviewApi = Pick<FactoryApi, 'reviewAttempt' | 'decideProposal' | 'decideGuidance' | 'approveBlueprint' | 'moveWorkOrder' | 'revision'>

const refused = (code: string, message: string) => new ApiError({ code, message, status: 409 })
const missing = () => new ApiError({ code: 'not_found', message: 'Nothing is here.', status: 404 })

async function answer<T>(make: () => T): Promise<T> {
  await new Promise(resolve => setTimeout(resolve, standIn.waitMs))
  if (!standIn.reachable) throw new ApiError({ code: 'network', message: 'Legan can’t be reached.', status: 0 })
  return make()
}

const texts = new Map<string, string | null>()

export const storedTexts = {
  put: (id: string, text: string | null) => void texts.set(id, text),
  clear: () => texts.clear(),
  read: (id: string, limit: number) => answer(() => {
    const text = texts.get(id)
    if (text === undefined || text === null) throw missing()
    return { text: text.slice(0, limit), cut: text.length > limit }
  }),
}

const now = () => new Date().toISOString()

function freeze(kind: SpecKind, id: string, cause: 'approved' | 'proposal'): number {
  const record = (kind === 'requirement' ? getState().requirements : getState().blueprints)?.find(item => item.id === id)
  if (!record) throw missing()
  const mark = markOf(record)
  const linked = 'requirements' in record ? record.requirements.map(item => ({ id: item, revision: cause === 'approved' ? freeze('requirement', item, cause) : getState().requirements?.find(one => one.id === item)?.revision ?? 1 })) : []
  const last = getState().factoryRevisions?.find(item => item.of === id && item.n === record.revision)
  if (last?.mark === mark && JSON.stringify(last.requirements) === JSON.stringify(linked)) return last.n
  const n = (record.revision ?? 0) + 1
  const revision: SpecRevisionContent = { id: `${id}:${n}`, kind, of: id, key: record.key, project: record.project, n, title: record.title, body: record.body, criteria: 'criteria' in record ? record.criteria : [], requirements: linked, mark, at: now(), by: getState().session.me, cause }
  insert('factoryRevisions', revision)
  patch(kind === 'requirement' ? 'requirements' : 'blueprints', id, { revision: n, revisionMark: mark })
  return n
}

const demo: ReviewApi = {
  reviewAttempt: (id, { decision, note, criteria, change, lesson, acceptUnproved, changesShown }) => answer(() => {
    const attempt = getState().workAttempts?.find(item => item.id === id)
    if (!attempt) throw missing()
        const unproved = gapsOf(attempt, criteria, changesShown)
    if (decision === 'accepted' && unproved.length && !acceptUnproved) throw refused('unproved', 'Some of this was not proved. Read what is missing, then accept it anyway or ask for changes.')
    const facts = { order: attempt.order, attempt: id, project: attempt.project, at: now(), decidedAt: null }
    const review: WorkReview = {
      id: uid('rvw'), order: attempt.order, attempt: id, n: (getState().workReviews ?? []).filter(item => item.order === attempt.order).length + 1, decision, note, criteria, unproved,
      findings: [...(decision === 'changes_requested' && (note || criteria.some(item => item.verdict !== 'met')) ? ['defect' as const] : []), ...(change ? ['changed_understanding' as const] : []), ...(lesson ? ['lesson' as const] : [])],
      proposal: change ? uid('prp') : null, guidance: lesson ? uid('gdn') : null, at: facts.at, by: getState().session.me,
    }
    if (change && review.proposal) {
      const from = [attempt.pins.blueprint, ...attempt.pins.requirements].find(pin => pin.id === change.of)?.revision ?? 1
      insert('specProposals', { ...facts, ...change, id: review.proposal, from, state: 'proposed', revision: null } satisfies SpecProposal)
    }
    if (lesson && review.guidance) insert('guidanceNotes', { ...facts, id: review.guidance, text: lesson, review: review.id, state: 'proposed' } satisfies GuidanceNote)
    insert('workReviews', review)
    patch('workAttempts', id, { review: review.id })
    patch('workOrders', attempt.order, { stage: decision, acceptedAttempt: decision === 'accepted' ? id : null })
    return review
  }),
  decideProposal: (id, decision) => answer(() => {
    const proposal = getState().specProposals?.find(item => item.id === id)
    if (!proposal) throw missing()
    if (decision === 'accept') {
      const requirement = proposal.kind === 'requirement'
      patch(requirement ? 'requirements' : 'blueprints', proposal.of, { title: proposal.title, body: proposal.body, ...(requirement && { criteria: proposal.criteria }) })
      patch('specProposals', id, { state: 'accepted', revision: freeze(proposal.kind, proposal.of, 'proposal'), decidedAt: now() })
    } else patch('specProposals', id, { state: 'dismissed', decidedAt: now() })
    return getState().specProposals?.find(item => item.id === id) ?? proposal
  }),
  decideGuidance: (id, decision) => answer(() => {
    patch('guidanceNotes', id, { state: decision === 'keep' ? 'kept' : 'dismissed', decidedAt: now() })
    const note = getState().guidanceNotes?.find(item => item.id === id)
    if (!note) throw missing()
    return note
  }),
  approveBlueprint: id => answer(() => {
    const revision = freeze('blueprint', id, 'approved')
    const requirements = getState().factoryRevisions?.find(item => item.of === id && item.n === revision)?.requirements ?? []
    patch('blueprints', id, { approved: { revision, at: now(), by: getState().session.me, requirements } })
    const blueprint = getState().blueprints?.find(item => item.id === id)
    if (!blueprint) throw missing()
    return blueprint
  }),
  moveWorkOrder: (id, { criteria }) => answer(() => {
    const order = getState().workOrders?.find(item => item.id === id)
    const approved = getState().blueprints?.find(item => item.id === order?.pins?.blueprint.id)?.approved
    if (!order?.pins || !approved) throw missing()
    const next = { pins: { blueprint: { id: order.pins.blueprint.id, revision: approved.revision }, requirements: approved.requirements, at: now() }, ...(criteria && { criteria }) }
    patch('workOrders', id, next)
    return { ...order, ...next }
  }),
  revision: (id, n) => answer(() => {
    const revision = getState().factoryRevisions?.find(item => item.of === id && item.n === n)
    if (!revision) throw missing()
    const record = [...(getState().requirements ?? []), ...(getState().blueprints ?? [])].find(item => item.id === id)
    return { ...revision, body: 'body' in revision ? (revision as SpecRevisionContent).body : record?.body ?? [] }
  }),
}

export const reviewApi = (): ReviewApi => (remote() ? api().factory : demo)
