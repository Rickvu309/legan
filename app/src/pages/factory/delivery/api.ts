import type { PullRequest, WorkAttempt, WorkDelivery } from '../../../../../shared/index.ts'
import { ApiError, api, remote } from '../../../lib/remote/index.ts'
import { getState, insert, patch, uid } from '../../../lib/store.ts'
import { standIn } from '../api.ts'
import { holdsKey } from './words.ts'

type FactoryApi = ReturnType<typeof api>['factory']

const WORKS_MS = 1200

async function reached<T>(make: () => T): Promise<T> {
  if (standIn.waitMs) await new Promise(resolve => setTimeout(resolve, standIn.waitMs))
  if (!standIn.reachable) throw new ApiError({ code: 'network', message: 'Legan can’t be reached right now. Check your connection, then try again.', status: 0 })
  return make()
}

const found = <T>(record: T | undefined): T => {
  if (!record) throw new ApiError({ code: 'not_found', message: 'Nothing is here.', status: 404 })
  return record
}

const attemptById = (id: string): WorkAttempt => found(getState().workAttempts?.find(one => one.id === id))
const titleOf = (attempt: WorkAttempt): string => `${found(getState().workOrders?.find(one => one.id === attempt.order)).key} ${attempt.title}`

const CHECKS = { passed: 'Passed', failed: 'Failed', timed_out: 'Timed out', not_run: 'Not run' }

function textOf(attempt: WorkAttempt): string {
  const checks = attempt.evidence?.checks.map(({ name, status }) => `- ${name}: **${CHECKS[status]}**`) ?? []
  return ['## Acceptance criteria', '', ...attempt.criteria.map(({ text }, i) => `${i + 1}. ${text} **Met**`), '', '## Checks', '', ...checks].join('\n')
}

function finish(delivery: WorkDelivery, attempt: WorkAttempt): void {
  const at = new Date().toISOString()
  const pullRequest: PullRequest = { url: `https://${delivery.repository}/pull/128`, number: 128, title: titleOf(attempt), branch: delivery.branch, head: delivery.head, state: 'open', seenAt: at }
  patch('workDeliveries', delivery.id, { state: 'delivered', pullRequest, endedAt: at })
  patch('workOrders', delivery.order, { stage: 'delivered' })
}

const standIns = {
  pullRequestText: id => reached(() => {
    const attempt = attemptById(id)
    return { title: titleOf(attempt), body: textOf(attempt), branch: attempt.evidence?.branch ?? '', head: attempt.evidence?.head ?? '', redacted: holdsKey(attempt) }
  }),
  deliverAttempt: id => reached(() => {
    const attempt = attemptById(id)
    const { workDeliveries = [] } = getState()
    const delivery: WorkDelivery = {
      id: uid('dlv'), order: attempt.order, attempt: id, n: workDeliveries.filter(one => one.order === attempt.order).length + 1, run: uid('run'), state: 'queued', repository: attempt.repository,
      branch: attempt.evidence?.branch ?? '', head: attempt.evidence?.head ?? '', pullRequest: null, error: null, reason: null, startedAt: new Date().toISOString(), endedAt: null,
    }
    insert('workDeliveries', delivery)
    patch('workOrders', attempt.order, { stage: 'delivering', latestDelivery: delivery.id })
    setTimeout(() => finish(delivery, attempt), WORKS_MS)
    return delivery
  }),
  refreshDelivery: id => reached(() => {
    const { pullRequest } = found(getState().workDeliveries?.find(one => one.id === id))
    if (pullRequest) patch('workDeliveries', id, { pullRequest: { ...pullRequest, seenAt: new Date().toISOString() } })
    return ''
  }),
} satisfies Partial<FactoryApi>

export const deliveryApi = (): Pick<FactoryApi, keyof typeof standIns> => (remote() ? api().factory : standIns)

export const stopDelivery = async (run: string): Promise<void> => {
  if (remote()) await api().runs.stop(run)
}
