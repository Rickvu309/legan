import type { PullOptions, PullRequest, WorkAttempt, WorkDelivery } from '../../../../../shared/index.ts'
import { getState, insert, patch, uid } from '../../../lib/store.ts'
import { missing } from '../demoStore.ts'
import { holdsKey } from './words.ts'
import { nowISO } from '../kit/clock.ts'

const WORKS_MS = 1200

const found = <T>(record: T | undefined): T => {
  if (!record) throw missing()
  return record
}

const attemptById = (id: string): WorkAttempt => found(getState().workAttempts?.find(one => one.id === id))
const titleOf = (attempt: WorkAttempt): string => `${found(getState().workOrders?.find(one => one.id === attempt.order)).key} ${attempt.title}`

const CHECKS = { passed: 'Passed', failed: 'Failed', timed_out: 'Timed out', not_run: 'Not run' }

function textOf(attempt: WorkAttempt): string {
  const checks = attempt.evidence?.checks.map(({ name, status }) => `- ${name}: **${CHECKS[status]}**`) ?? []
  const asked = attempt.feedback.flatMap(({ attempt: n, note, unmet }) => [`After attempt ${n}:`, ...(note ? ['', note] : []), ...(unmet.length ? ['', ...unmet.map(text => `- ${text}\n  Now: **Met**`)] : []), ''])
  return [
    '## Acceptance criteria', '', ...attempt.criteria.map(({ text }, i) => `${i + 1}. ${text} **Met**`), '',
    ...(asked.length && !holdsKey(attempt) ? ['## Asked for in review', '', ...asked] : []),
    '## Files changed', '', ...(attempt.evidence?.files.map(({ path, change }) => `- ${path} (${change})`) ?? []), '',
    '## Checks', '', ...checks,
  ].join('\n')
}

function finish(delivery: WorkDelivery, attempt: WorkAttempt): void {
  if (!getState().workDeliveries?.some(one => one.id === delivery.id)) return
  const at = nowISO()
  const { draft, target } = delivery.options ?? {}
  const pullRequest: PullRequest = { ...(draft && { draft }), ...(target && { target }), url: `https://${delivery.repository}/pull/128`, number: 128, title: titleOf(attempt), branch: delivery.branch, head: delivery.head, state: 'open', seenAt: at }
  patch('workDeliveries', delivery.id, { state: 'delivered', pullRequest, endedAt: at })
  patch('workOrders', delivery.order, { stage: 'delivered' })
}

type PullRequestText = { title: string; body: string; branch: string; head: string; redacted: boolean; checkedAt: string | null }

export function pullRequestText(id: string): PullRequestText {
  const attempt = attemptById(id)
  return { title: titleOf(attempt), body: textOf(attempt), branch: attempt.evidence?.branch ?? '', head: attempt.evidence?.head ?? '', redacted: holdsKey(attempt), checkedAt: getState().workDeliveries?.find(one => one.attempt === id)?.pullRequest?.seenAt ?? null }
}

export function deliver(id: string, options?: PullOptions): WorkDelivery {
  const attempt = attemptById(id)
  const { workDeliveries = [] } = getState()
  const delivery: WorkDelivery = {
    ...(options && { options }), id: uid('dlv'), order: attempt.order, attempt: id, n: workDeliveries.filter(one => one.order === attempt.order).length + 1, run: uid('run'), state: 'queued', repository: attempt.repository,
    branch: attempt.evidence?.branch ?? '', head: attempt.evidence?.head ?? '', pullRequest: null, error: null, reason: null, startedAt: nowISO(), endedAt: null,
  }
  insert('workDeliveries', delivery)
  patch('workOrders', attempt.order, { stage: 'delivering', latestDelivery: delivery.id })
  setTimeout(() => finish(delivery, attempt), WORKS_MS)
  return delivery
}

export function refresh(id: string): string {
  const { pullRequest } = found(getState().workDeliveries?.find(one => one.id === id))
  if (pullRequest) patch('workDeliveries', id, { pullRequest: { ...pullRequest, seenAt: nowISO() } })
  return ''
}

export function look(id: string): { checkedAt: string | null; looking: boolean } {
  return { checkedAt: found(getState().workDeliveries?.find(one => one.id === id)).pullRequest?.seenAt ?? null, looking: false }
}
