import type { WorkAttempt, WorkAttemptContent, WorkOrder } from '../../../../../shared/index.ts'
import { contentMark } from '../mark.ts'

type Order = Pick<WorkOrder, 'title' | 'outOfScope' | 'criteria' | 'body'>

const criteriaMark = (criteria: WorkOrder['criteria']) => contentMark(criteria.map(({ id, text }) => ({ id, text: text.trim() })).filter(one => one.text))

export function changedSince(order: Order, attempt: WorkAttempt, content: Pick<WorkAttemptContent, 'body'> | null): boolean {
  return order.title.trim() !== attempt.title.trim()
    || order.outOfScope.trim() !== attempt.outOfScope.trim()
    || criteriaMark(order.criteria) !== criteriaMark(attempt.criteria)
    || (!!content && contentMark(order.body) !== contentMark(content.body))
}
