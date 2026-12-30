import type { WorkAttempt, WorkOrder, WorkReview } from '../../../../../shared/index.ts'
import { Button } from '../../../design-system/index.ts'
import { StepLine } from '../kit/Step.tsx'
import { stepOf } from '../kit/steps.ts'
import { StageMark } from '../kit/marks.tsx'
import { Claim } from './Claim.tsx'
import { reviewPath } from './paths.ts'
import { useSpecs } from './useReview.ts'
import { gapWords, plural } from './words.ts'
import { whenText } from '../kit/clock.ts'

type Specs = ReturnType<typeof useSpecs>

const movedTo = (before: WorkAttempt, after: WorkAttempt, { requirements, blueprints }: Specs): string[] => {
  const pins = (attempt: WorkAttempt) => [attempt.pins.blueprint, ...attempt.pins.requirements]
  return pins(after).flatMap(pin => {
    const old = pins(before).find(item => item.id === pin.id)
    const key = [...requirements, ...blueprints].find(item => item.id === pin.id)?.key ?? 'A revision'
    return old && old.revision !== pin.revision ? [`${key} revision ${old.revision} → ${pin.revision}`] : []
  })
}

function Next({ attempt, next, specs }: { attempt: WorkAttempt; next: WorkAttempt | undefined; specs: Specs }) {
  if (!next) return null
  const moved = movedTo(attempt, next, specs)
  return (
    <div className="fac-rv-next">
      <p><b>What changed in attempt {next.n}</b></p>
      <p>{moved.length ? `Built from ${moved.join(' and ')}.` : 'Built from the same revisions, with your note.'}</p>
      {next.summary && <Claim lead="The agent says: " text={next.summary} />}
    </div>
  )
}

function Entry({ order, review, attempt, next, specs }: { order: WorkOrder; review: WorkReview; attempt: WorkAttempt; next: WorkAttempt | undefined; specs: Specs }) {
  const step = stepOf(review)
  const open = review.criteria.filter(item => item.verdict !== 'met')
  return (
    <li className="fac-rv-entry">
      <p className="fac-rv-decided-head"><StageMark stage={review.decision} /><b>{review.decision === 'accepted' ? 'Accepted' : 'Changes requested'}, attempt {attempt.n}</b><Button kind="ghost" size="sm" to={reviewPath(order.key, attempt.n)}>Open</Button></p>
      <p className="fac-rv-by">{whenText(review.at)}{attempt.evidence ? `. ${plural(attempt.evidence.files.length + (attempt.evidence.left?.files ?? 0), 'file', 'files')} changed` : ''}</p>
      {step && !step && <StepLine does="Decided by" step={step} />}
      {review.note && <p className="fac-rv-note">{review.note}</p>}
      {review.decision === 'changes_requested' && open.length > 0 && (
        <ul className="fac-rv-asked">{open.map(item => <li key={item.id}><b>{item.verdict === 'unmet' ? 'Not met' : 'Unclear'}:</b> {attempt.criteria.find(criterion => criterion.id === item.id)?.text}{item.note && <span>{item.note}</span>}</li>)}</ul>
      )}
      {review.decision === 'accepted' && review.unproved.length > 0 && <ul className="fac-rv-asked">{review.unproved.map((gap, i) => <li key={i}>{gapWords(gap, attempt.criteria)}</li>)}</ul>}
      <Next attempt={attempt} next={next} specs={specs} />
    </li>
  )
}

export function History({ order, attempts, reviews, shown, title }: { order: WorkOrder; attempts: readonly WorkAttempt[]; reviews: readonly WorkReview[]; shown?: string | null; title: string }) {
  const specs = useSpecs()
  const entries = reviews.toReversed().flatMap(review => {
    const attempt = attempts.find(item => item.id === review.attempt)
    const last = reviews.findLast(item => item.attempt === review.attempt)?.id === review.id
    return attempt && review.id !== shown ? [{ review, attempt, next: last ? attempts.find(item => item.n === attempt.n + 1) : undefined }] : []
  })
  if (!entries.length) return null
  return (
    <section className="fac-rv-history" aria-label={title}>
      <h2 className="type-section">{title}</h2>
      <ol>{entries.map(entry => <Entry key={entry.review.id} order={order} specs={specs} {...entry} />)}</ol>
    </section>
  )
}
