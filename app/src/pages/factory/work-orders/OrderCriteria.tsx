import type { Criterion, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { Icon } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { Criteria } from '../kit/Criteria.tsx'
import { VERDICTS } from '../review/words.ts'
import { settled } from './rows.ts'

export function OrderCriteria({ order, attempts, onChange }: { order: WorkOrder; attempts: readonly WorkAttempt[]; onChange: (criteria: Criterion[]) => void }) {
  const reviews = useStore(s => s.workReviews)
  const review = reviews?.filter(one => one.order === order.id).toSorted((a, b) => a.at.localeCompare(b.at)).at(-1)
  const attempt = attempts.find(one => one.id === review?.attempt)
  if (settled(order) && !order.criteria.length) return null
  return (
    <Criteria value={order.criteria} onChange={onChange} end={({ id, text }) => {
      const verdict = VERDICTS.find(one => one.id === review?.criteria.find(said => said.id === id)?.verdict)
      if (!verdict || !attempt || attempt.criteria.find(one => one.id === id)?.text !== text) return null
      return <span className="wo-verdict" data-verdict={verdict.id}><Icon name={verdict.icon} />{verdict.label}{attempt.id === order.latestAttempt ? <span className="sr-only"> in attempt {attempt.n}</span> : ` in attempt ${attempt.n}`}</span>
    }} />
  )
}
