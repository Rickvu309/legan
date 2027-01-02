import assert from 'node:assert/strict'
import type { PullRequest, WorkDelivery, WorkEvidence, WorkReview } from '../../../../../shared/index.ts'
import type { Platform, RunId } from '../../../platform/index.ts'
import type { TestPlatformOptions } from '../../../platform/testing/index.ts'
import { HEAD, REPO, evidence, setupBuilds } from './builds.ts'

export const AT = '2025-12-10T08:00:00.000Z'

export const pullRequest = (extra: Partial<PullRequest> = {}): PullRequest => ({
  url: 'https://github.com/Kestrel/client-portal/pull/7', number: 7, title: 'WO-1 Add the reminder job', branch: 'legan/wo-1-attempt-1', head: HEAD, state: 'open', seenAt: AT, ...extra,
})

type Options = { platform?: TestPlatformOptions; every?: Platform['every']; decision?: WorkReview['decision']; built?: Partial<WorkEvidence>; unproved?: WorkReview['unproved'] }

export async function setupDeliveries({ decision = 'accepted', built = {}, unproved = [], platform = {}, every }: Options = {}) {
  const s = await setupBuilds({}, { ...platform, ...(every && { every }) })
  const attemptId = `${s.id}:1`
  const claimed = async () => {
    const [run, ...rest] = await s.desk.claim()
    assert.ok(run)
    assert.equal(rest.length, 0)
    return run
  }
  await s.press('go')
  const run = await claimed()
  const patch = await s.desk.upload(run, 'change.patch', '+one\n')
  assert.equal(await s.desk.report(run, [{ seq: 1, type: 'done', text: 'secret summary', evidence: evidence({ patch, ...built }) }]), 200)
  const review: WorkReview = {
    id: 'review-1', order: s.id, attempt: attemptId, n: 1, decision, findings: [], note: 'private note', criteria: [{ id: 'c1', verdict: 'met', note: 'private note' }], unproved, proposal: null, guidance: null, at: AT, by: 'an',
  }
  await s.inTx(tx => s.orders.record(tx, s.person.accountId, { review }))
  const saved = async (collection: string, id: string) => (await s.record(s.person, collection, id))?.data
  const deliver = (requestId: string, options?: unknown) => s.call<{ delivery: WorkDelivery }>(s.person, 'POST', `/factory/attempts/${attemptId}/deliver`, { requestId, options })
  const delivery = async () => (await saved('workDeliveries', (await s.order()).latestDelivery ?? '')) as WorkDelivery | undefined
  const preview = async () => (await s.call<{ pullRequest: { title: string; body: string; branch: string; redacted: boolean } }>(s.person, 'GET', `/factory/attempts/${attemptId}/pull-request`)).body.pullRequest
  const refresh = (id: string, requestId: string) => s.call<{ run: string }>(s.person, 'POST', `/factory/deliveries/${id}/refresh`, { requestId })
  const deliverAs = async (requestId: string, extra: Partial<PullRequest> = {}) => {
    const { body } = await deliver(requestId)
    await s.desk.report(await claimed(), [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest(extra) }])
    return body.delivery
  }
  const stop = (id: string) => s.settle(s.runs.stop(s.person.accountId, id as RunId))
  return { ...s, attemptId, claimed, saved, deliver, delivery, preview, refresh, deliverAs, stop, REPO }
}
