import type { Review } from '../../../../shared/index.ts'

export function pendingCount(reviews: Review[]) {
  const as = 'mv'
  return reviews.filter(r => {
    if (['audience-approved', 'recovered', 'needs-input', 'failed', 'partial', 'changes-requested'].includes(r.status) && r.creator === as) return true
    return r.reviewers?.some(p => p.person === as && p.requested && !p.passive && !p.decision && ['waiting', 'ready'].includes(r.status))
  }).length
}

export const data = () => ({ ...fresh(), reviewsUi: { tab: null, order: 'recent', showDone: true, kind: 'all', collapsed: { done: true } } })

export function fresh() {
  return { reviews: [], reviewsAs: 'mv', reviewsPending: 0, reviewsOffline: false }
}
