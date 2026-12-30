import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { Button, Icon } from '../../../design-system/index.ts'
import type { AttemptProps, Step } from '../work-orders/slots.ts'
import { FollowUps } from './FollowUps.tsx'
import { lastFinished } from './lastFinished.ts'
import { reviewPath } from './paths.ts'
import { useReviews } from './useReview.ts'
import { gapWords, plural } from './words.ts'
import { StepName } from '../kit/Step.tsx'
import { stepOf } from '../kit/steps.ts'
import { whenText } from '../kit/clock.ts'
import './review.css'

export function useReviewStep(order: WorkOrder, attempts: readonly WorkAttempt[]): Step | null {
  const finished = order.stage === 'failed' && attempts.findLast(one => one.state === 'done')
  if (finished && !lastFinished(finished, attempts).newer) {
    return { primary: <Button to={reviewPath(order.key, finished.n)}>Review attempt {finished.n}</Button>, note: `Attempt ${finished.n} was the last to finish. You can still accept it.` }
  }
  const attempt = attempts.find(item => item.id === order.latestAttempt)
  if (order.stage !== 'review' || !attempt) return null
  return { primary: <Button kind="primary" to={reviewPath(order.key)}>Review attempt {attempt.n}</Button>, note: 'The build finished. Nobody has checked it yet.' }
}

export function ReviewSlot({ order, attempts, attempt }: AttemptProps) {
  const review = useReviews(order.id).find(item => item.id === attempt.review)
  if (!review) return null
  const step = stepOf({ by: review.by })
  const met = review.criteria.filter(item => item.verdict === 'met').length
  const open = review.criteria.filter(item => item.verdict !== 'met')
  return (
    <section className="fac-rv-said" aria-label={step ? 'Review' : 'Your review'}>
      <p className="fac-rv-decided-head"><b>{step ? <StepName step={step} /> : 'You'} {review.decision === 'accepted' ? 'accepted this' : 'asked for changes'}</b><span className="fac-rv-by">{whenText(review.at)}</span><Button kind="ghost" size="sm" to={reviewPath(order.key, attempt.n)}>Open review</Button></p>
      {review.note && <p className="fac-rv-note">{review.note}</p>}
      <p className="fac-rv-by">{met} of {plural(attempt.criteria.length, 'criterion', 'criteria')} met</p>
      {review.decision === 'accepted'
        ? review.unproved.length > 0 && <div className="fac-rv-unproved"><h3>Not proved</h3><ul className="fac-rv-gaps">{review.unproved.map((gap, i) => <li key={i}><Icon name="alert" /><span>{gapWords(gap, attempt.criteria)}</span></li>)}</ul></div>
        : open.length > 0 && <ul className="fac-rv-asked">{open.map(item => <li key={item.id}><b>{item.verdict === 'unmet' ? 'Not met' : 'Unclear'}:</b> {attempt.criteria.find(one => one.id === item.id)?.text}{item.note && <span>{item.note}</span>}</li>)}</ul>}
      <FollowUps order={order} attempts={attempts} only={attempt.id} />
    </section>
  )
}
