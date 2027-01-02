import type { GuidanceNote, SpecProposal, WorkAttempt, WorkCheck, WorkReview } from '../../../../../shared/index.ts'
import { getState, insert, patch, uid } from '../../../lib/store.ts'
import type { ReviewRequest } from '../calls.ts'
import { freeze, missing, refusal } from '../demoStore.ts'
import { gapsOf } from '../gaps.ts'
import { nowISO } from '../kit/clock.ts'

const texts = new Map<string, string | null>()

const looksWritten = (id: string): boolean => /\s/.test(id)

export const storedTexts = {
  put: (id: string, text: string | null) => void texts.set(id, text),
  clear: () => texts.clear(),
  read(id: string, limit: number): { text: string; cut: boolean } {
    const text = texts.get(id) ?? (looksWritten(id) ? id : null)
    if (text === null) throw missing()
    return { text: text.slice(0, limit), cut: text.length > limit }
  },
}

function frozen({ kind, of }: SpecProposal): number {
  const { requirements = [], blueprints = [] } = getState()
  const record = (kind === 'requirement' ? requirements : blueprints).find(item => item.id === of)
  if (!record) throw missing()
  const pins = 'requirements' in record ? record.requirements.map(id => ({ id, revision: requirements.find(item => item.id === id)?.revision ?? 1 })) : []
  return freeze(kind, record, pins, 'proposal')
}

export function reviewAttempt(id: string, { decision, note, pictures, criteria, github, change, lesson, acceptUnproved, changesShown, checkedAt = null }: ReviewRequest): WorkReview {
  const attempt = getState().workAttempts?.find(item => item.id === id)
  if (!attempt) throw missing()
  if ((attempt.evidence?.again?.at ?? null) !== checkedAt) throw refusal(409, 'checks_changed', 'The checks ran again meanwhile. Read their results, then decide.')
  const unproved = gapsOf(attempt, criteria, changesShown)
  if (decision === 'accepted' && unproved.length && !acceptUnproved) throw refusal(409, 'unproved', 'Some of this was not proved. Read what is missing, then accept it anyway or ask for changes.')
  const facts = { order: attempt.order, attempt: id, project: attempt.project, at: nowISO(), decidedAt: null }
  const review: WorkReview = {
    id: uid('rvw'), order: attempt.order, attempt: id, n: (getState().workReviews ?? []).filter(item => item.order === attempt.order).length + 1, decision, note, criteria, unproved,
    ...(pictures && { pictures: pictures.map(fileId => ({ fileId, name: 'Picture' })) }),
    ...(github && { githubCount: github.ids.length }),
    findings: [...(decision === 'changes_requested' && (note || github || criteria.some(item => item.verdict !== 'met')) ? ['defect' as const] : []), ...(change ? ['changed_understanding' as const] : []), ...(lesson ? ['lesson' as const] : [])],
    proposal: change ? uid('prp') : null, guidance: lesson ? uid('gdn') : null, at: facts.at, by: getState().session.me,
  }
  if (change && review.proposal) {
    const from = [attempt.pins.blueprint, ...attempt.pins.requirements].find(pin => pin.id === change.of)?.revision ?? 1
    insert('specProposals', { ...facts, ...change, id: review.proposal, from, state: 'proposed', revision: null } satisfies SpecProposal)
  }
  if (lesson && review.guidance) insert('guidanceNotes', { ...facts, id: review.guidance, text: lesson, review: review.id, state: 'proposed' } satisfies GuidanceNote)
  insert('workReviews', review)
  patch('workAttempts', id, { review: review.id })
  if (decision === 'accepted') {
    for (const later of getState().workAttempts ?? []) if (later.order === attempt.order && later.n > attempt.n && later.state === 'lost') patch('workAttempts', later.id, { state: 'stopped', endedAt: facts.at })
  }
  patch('workOrders', attempt.order, { stage: decision, acceptedAttempt: decision === 'accepted' ? id : null })
  return review
}

export function decideProposal(id: string, decision: 'accept' | 'dismiss'): SpecProposal {
  const proposal = getState().specProposals?.find(item => item.id === id)
  if (!proposal) throw missing()
  if (decision === 'accept') {
    const requirement = proposal.kind === 'requirement'
    patch(requirement ? 'requirements' : 'blueprints', proposal.of, { title: proposal.title, body: proposal.body, ...(requirement && { criteria: proposal.criteria }) })
    patch('specProposals', id, { state: 'accepted', revision: frozen(proposal), decidedAt: nowISO() })
  } else patch('specProposals', id, { state: 'dismissed', decidedAt: nowISO() })
  return getState().specProposals?.find(item => item.id === id) ?? proposal
}

export function decideGuidance(id: string, decision: 'keep' | 'dismiss'): GuidanceNote {
  patch('guidanceNotes', id, { state: decision === 'keep' ? 'kept' : 'dismissed', decidedAt: nowISO() })
  const note = getState().guidanceNotes?.find(item => item.id === id)
  if (!note) throw missing()
  return note
}

const PRESS_TAKES_MS = 4000

export function checkAttempt(id: string, install: boolean): WorkAttempt {
  const find = () => getState().workAttempts?.find(item => item.id === id)
  const attempt = find()
  if (!attempt?.evidence) throw missing()
  const press = { run: uid('run'), at: nowISO(), state: 'running' as const, install, reason: null, error: null }
  patch('workAttempts', id, { press })
  setTimeout(() => {
    const { evidence, press: now } = find() ?? {}
    if (!evidence || now?.run !== press.run || now.state !== 'running') return
    const ran = ({ name, command, online }: WorkCheck): WorkCheck => ({ name, command, status: 'passed', exitCode: 0, durationMs: 7_000, log: null, ...(online && { online }) })
    const first = install ? 0 : evidence.checks.findIndex(check => check.online)
    const installed = install ? ran({ ...evidence.checks[0]!, name: 'Install', command: 'npm ci' }) : null
    patch('workAttempts', id, { press: { ...press, state: 'done' }, evidence: { ...evidence, checks: evidence.checks.map((check, i) => i < first ? check : ran(check)), again: { at: press.at, install: installed } } })
  }, PRESS_TAKES_MS)
  return { ...attempt, press }
}

export function stopPress(run: string): boolean {
  const attempt = getState().workAttempts?.find(item => item.press?.run === run)
  if (attempt?.press) patch('workAttempts', attempt.id, { press: { ...attempt.press, state: 'failed', reason: 'stopped', error: 'The checks were stopped.' } })
  return !!attempt
}
