import { useMemo } from 'react'
import type { GuidanceNote, SpecProposal, WorkOrder } from '../../../../../shared/index.ts'
import { Button, Icon, closeDialog, openDialog, toast } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { markOf } from '../kit/spec.ts'
import { nextRevision, nextStepOf, type CriteriaMove } from './nextSteps.ts'
import { ProposalDialog } from './ProposalDialog.tsx'
import { usePress } from './press.ts'
import { factoryApi } from '../api.ts'
import { useSpecs } from './useReview.ts'

const NONE: never[] = []

const UNREACHABLE = 'Legan can’t be reached, so this may not have been saved. Check your connection, then try again.'

const Problem = ({ text }: { text: string | null }) => <p className="fac-rv-problem" role="alert">{text}</p>

const MOVES = { added: 'Adds', changed: 'Changes', removed: 'Drops' } as const

const CriteriaMoves = ({ move }: { move: CriteriaMove }) => move.changes.length > 0 && (
  <ul className="fac-rv-moves">{move.changes.map(({ id, change, before, after }) => <li key={id}><b>{MOVES[change]} a criterion:</b> {after ?? before}</li>)}</ul>
)

function Proposal({ proposal, order }: { proposal: SpecProposal; order: WorkOrder }) {
  const { requirements, blueprints } = useSpecs()
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const { busy, problem, press } = usePress(UNREACHABLE)
  const spec = (proposal.kind === 'requirement' ? requirements : blueprints).find(item => item.id === proposal.of)
  const blueprint = blueprints.find(item => item.id === order.pins?.blueprint.id)
  const next = nextStepOf(proposal, order, blueprint, revisions)
  const key = spec?.key ?? (proposal.kind === 'requirement' ? 'The requirement' : 'The blueprint')
  const compare = () => spec && openDialog(() => <ProposalDialog proposal={proposal} name={spec.key} at={revisions.find(item => item.of === spec.id && item.n === proposal.from)?.at ?? proposal.at} onClose={closeDialog} />)
  const dismiss = () => press('dismiss', requestId => factoryApi().decideProposal(proposal.id, 'dismiss', { requestId }), () => toast(`Change to ${key} dismissed`))
  const accept = () => {
    if (!spec) return
    const mark = markOf(spec)
    void press(['accept', mark], requestId => factoryApi().decideProposal(proposal.id, 'accept', { requestId, mark }), result => toast(`${key} revision ${result.revision} saved`))
  }
  const linked = (blueprint?.requirements ?? []).flatMap(id => requirements.find(item => item.id === id) ?? [])
  const approve = () => {
    if (!blueprint) return
    const marks = Object.fromEntries([blueprint, ...linked].map(item => [item.id, markOf(item)]))
    void press(['approve', blueprint.id, marks], requestId => factoryApi().approveBlueprint(blueprint.id, { requestId, marks }), result => toast(`${result.key} approved, revision ${result.approved?.revision}`))
  }
  const use = () => next.step === 'use' && press(
    ['use', next.revision, next.move.criteria],
    requestId => factoryApi().moveWorkOrder(order.id, { requestId, revision: next.revision, criteria: next.move.criteria }),
    () => toast(`${order.key} builds from ${next.blueprint.key} revision ${next.revision}`),
  )
  const edited = !!spec && proposal.state === 'proposed' && markOf(spec) !== revisions.find(item => item.of === spec.id && item.n === proposal.from)?.mark
  const later = blueprint && proposal.kind === 'requirement' && linked.some(item => item.id !== proposal.of && markOf(item) !== item.revisionMark)
  return (
    <li className="fac-rv-follow">
      <p className="fac-rv-follow-head"><Icon name="docRow" /><b>{next.step === 'dismissed' ? 'You dismissed this change' : next.step === 'decide' ? `You suggested a change to ${key}` : next.step === 'approve' ? `${key} has your change` : next.step === 'use' ? `${next.blueprint.key} revision ${next.revision} is approved` : next.step === 'used' ? `${order.key} builds from ${blueprint?.key ?? 'the blueprint'} revision ${next.blueprint}` : `${key} has your change`}</b></p>
      <p className="fac-rv-note">{proposal.why}</p>
      {next.step === 'decide' && <>
        <p className="fac-rv-hint">{edited ? `${key} was edited after revision ${proposal.from}. Accepting puts your text in place of those edits. They stay in its revisions.` : `${key} stays at revision ${proposal.from} until you accept.`}</p>
        <Problem text={problem} />
        <div className="fac-rv-acts"><Button size="sm" onClick={compare}>See changes</Button><Button size="sm" loading={busy} onClick={dismiss}>Dismiss</Button><Button size="sm" kind="primary" disabled={!spec} loading={busy} onClick={accept}>Accept change</Button></div>
      </>}
      {next.step === 'approve' && <>
        <p className="fac-rv-hint">{next.blueprint.key} isn’t approved with it yet, so {order.key} keeps building from revision {order.pins?.blueprint.revision}.{later ? ' Other linked requirements were edited too. Read the blueprint before you approve.' : ''}</p>
        <Problem text={problem} />
        <div className="fac-rv-acts"><Button size="sm" to={`/blueprint/${next.blueprint.key}`}>Open {next.blueprint.key}</Button><Button size="sm" kind="primary" loading={busy} onClick={approve}>Approve {next.blueprint.key} (revision {nextRevision(next.blueprint, linked.map(item => ({ ...item, mark: markOf(item) })), markOf(next.blueprint), revisions)})</Button></div>
      </>}
      {next.step === 'use' && <>
        <p className="fac-rv-hint">{order.key} still builds from revision {order.pins?.blueprint.revision}.</p>
        <CriteriaMoves move={next.move} />
        <Problem text={problem} />
        <div className="fac-rv-acts"><Button size="sm" kind="primary" loading={busy} onClick={use}>Use it in {order.key}</Button></div>
      </>}
      {next.step === 'closed' && <p className="fac-rv-hint">{order.key} keeps the revisions it was accepted with. New work orders can use this one.</p>}
    </li>
  )
}

const LESSON: Record<GuidanceNote['state'], string> = { proposed: 'Keep this lesson?', kept: 'Lesson kept', dismissed: 'Lesson dismissed' }
const LESSON_HINT: Record<GuidanceNote['state'], string> = {
  proposed: 'Kept lessons go to the agent with every later work order in this project.',
  kept: 'Kept lessons go to the agent with every later work order in this project.',
  dismissed: 'No build gets it.',
}

function Lesson({ note, n }: { note: GuidanceNote; n: number | undefined }) {
  const { busy, problem, press } = usePress(UNREACHABLE)
  const decide = (decision: 'keep' | 'dismiss') => press(decision, requestId => factoryApi().decideGuidance(note.id, decision, { requestId }), () => toast(decision === 'keep' ? 'Lesson kept' : 'Lesson dismissed'))
  return (
    <li className="fac-rv-follow">
      <p className="fac-rv-follow-head"><Icon name="book" /><b>{LESSON[note.state]}</b></p>
      <p className="fac-rv-note">{note.text}</p>
      <p className="fac-rv-hint">{n ? `From attempt ${n}. ` : ''}{LESSON_HINT[note.state]}</p>
      <Problem text={problem} />
      <div className="fac-rv-acts">
        {note.state !== 'dismissed' && <Button size="sm" loading={busy} onClick={() => decide('dismiss')}>{note.state === 'kept' ? 'Stop using it' : 'Dismiss'}</Button>}
        {note.state !== 'kept' && <Button size="sm" kind={note.state === 'proposed' ? 'primary' : 'secondary'} loading={busy} onClick={() => decide('keep')}>Keep</Button>}
      </div>
    </li>
  )
}

export function FollowUps({ order, attempts, only }: { order: WorkOrder; attempts: readonly { id: string; n: number }[]; only?: string }) {
  const proposals = useStore(s => s.specProposals) ?? NONE
  const notes = useStore(s => s.guidanceNotes) ?? NONE
  const mine = useMemo(() => {
    const fits = (item: { order: string; attempt: string }) => item.order === order.id && (!only || item.attempt === only)
    return { proposals: proposals.filter(fits).toSorted((a, b) => b.at.localeCompare(a.at)), notes: notes.filter(fits).toSorted((a, b) => b.at.localeCompare(a.at)) }
  }, [proposals, notes, order.id, only])
  if (!mine.proposals.length && !mine.notes.length) return null
  return (
    <section className="fac-rv-follows" aria-label="From this review">
      <ul>
        {mine.proposals.map(proposal => <Proposal key={proposal.id} proposal={proposal} order={order} />)}
        {mine.notes.map(note => <Lesson key={note.id} note={note} n={attempts.find(item => item.id === note.attempt)?.n} />)}
      </ul>
    </section>
  )
}
