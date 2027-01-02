import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Requirement, WorkReview } from '../../../../../shared/index.ts'
import type { ReviewRequest } from '../calls.ts'
import type { ReviewState } from './useReview.ts'

const toasts: string[] = []
const calls: ReviewRequest[] = []
const kept = new Map<string, WorkReview>()
let answerIt: (request: ReviewRequest) => WorkReview = () => { throw Error('not set') }
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true, reopenToasts: toasts,
  reopenApi: { reviewAttempt: async (_id: string, request: ReviewRequest) => answerIt(request) },
})
const standIns = new Map([
  ['/design-system/index.ts', 'export const toast = text => { globalThis.reopenToasts.push(text) }, confirmDialog = async () => true, useHotkey = () => {}, statusLabel = id => id'],
  ['/factory/tests/evidence.ts', 'export const useEvidence = () => ({ files: [], ready: [], uploading: false, failed: false }), forgetEvidence = () => {}'],
  ['/factory/api.ts', 'export const factoryApi = () => globalThis.reopenApi'],
])
const hooks = registerHooks({
  load(url, context, next) {
    for (const [path, source] of standIns) if (url.endsWith(path)) return { format: 'module', shortCircuit: true, source }
    return next(url, context)
  },
})
const { getState, startStore, update, useStore } = await import('../../../lib/store.ts')
const { ApiError } = await import('../../../lib/remote/index.ts')
const { attempt, review, showReview, textOnly, PASSED } = await import('./fixtures.ts')
const { useReview } = await import('./useReview.ts')
hooks.deregister()

test('a decision taken again after a lost answer is a request of its own', async () => {
  const listen = { addEventListener() {}, removeEventListener() {} }
  const document = { ...listen, activeElement: null, body: null }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ...listen, document, HTMLIFrameElement: class {} } })
  if (!globalThis.location) Object.defineProperty(globalThis, 'location', { configurable: true, value: { search: '' } })
  startStore([{ data: { composerDrafts: {}, requirements: [{ id: 'rqm-1', criteria: [{ id: 'one', text: 'Paid invoices get no email.' }] } as Requirement] } }])
  showReview({ attempts: [attempt(1, { evidence: textOnly({ checks: PASSED }) })] })
  answerIt = request => {
    calls.push(request)
    const saved = kept.get(request.requestId) ?? review(calls.length, request.decision, { attempt: attempt(1).id, note: request.note })
    kept.set(request.requestId, saved)
    update(s => ({
      workReviews: [...(s.workReviews ?? []).filter(item => item.id !== saved.id), saved],
      workAttempts: (s.workAttempts ?? []).map(item => ({ ...item, review: saved.id })),
      workOrders: (s.workOrders ?? []).map(item => ({ ...item, stage: saved.decision })),
    }))
    if (calls.length === 1) throw new ApiError({ code: 'internal', message: 'Said by the server.', status: 500 })
    return saved
  }
  const drawn: ReviewState[] = []
  function Page() {
    const orders = useStore(s => s.workOrders) ?? []
    const attempts = useStore(s => s.workAttempts) ?? []
    drawn.push(useReview(orders.at(-1)!, attempts[0]!, attempts, () => {}, true))
    return null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  await act(async () => root.render(createElement(Page)))
  const now = () => drawn.at(-1)!
  await act(async () => now().request())
  await act(async () => now().set({ note: 'Leave out paid invoices.' }))
  await act(async () => now().close())
  await act(async () => now().accept())
  if (!calls.length) await act(async () => now().confirm())
  assert.equal(calls[0]?.decision, 'accepted')
  assert.equal(now().decided?.decision, 'accepted')
  await act(async () => now().reopen!())
  await act(async () => now().confirm())
  assert.equal(calls[1]?.decision, 'changes_requested')
  assert.notEqual(calls[1]?.requestId, calls[0]?.requestId)
  assert.equal(getState().workReviews?.at(-1)?.decision, 'changes_requested')
  assert.deepEqual(toasts, ['Changes requested on attempt 1'])
  await act(async () => root.unmount())
})

test('closing a read stops the job and an older server cannot silently drop picks', async () => {
  const stopped: string[] = []
  let waits = true
  Object.assign(globalThis, { reopenApi: {
    readGithub: async () => 'read',
    stopGithub: async (run: string) => { stopped.push(run) },
    githubRead: async () => waits ? { waiting: 'Reading' } : { feedback: { number: 7, comments: [{}], checks: [] } },
    reviewAttempt: async () => review(2, 'changes_requested'),
  } })
  const first = attempt(1, { review: 'rvw-1' })
  showReview({ attempts: [first], reviews: [review(1, 'accepted')], order: { stage: 'delivered', latestDelivery: 'd1' } })
  update(() => ({ workDeliveries: [{ id: 'd1', attempt: first.id, pullRequest: { number: 7, state: 'open' } }] as ReturnType<typeof getState>['workDeliveries'] }))
  let state: ReviewState
  function Page() {
    state = useReview(getState().workOrders!.at(-1)!, first, [first], () => {}, true)
    return null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  await act(async () => root.render(createElement(Page)))
  try {
    await act(async () => state.reopen!())
    await act(async () => state.github.read())
    await act(async () => state.close())
    assert.deepEqual(stopped, ['read'])
    waits = false
    await act(async () => state.reopen!())
    await act(async () => state.github.read())
    await act(async () => state.github.toggle('c0'))
    waits = true
    await act(async () => state.github.read())
    assert.equal(state!.github.pick, null)
    assert.equal(state!.github.reading, null)
    await act(async () => state.close())
    waits = false
    await act(async () => state.reopen!())
    await act(async () => state.github.read())
    await act(async () => state.github.toggle('c0'))
    const before = toasts.length
    await act(async () => state.confirm())
    assert.match(state!.problem ?? '', /didn’t save.*GitHub/)
    assert.equal(toasts.length, before)
  } finally {
    await act(async () => root.unmount())
  }
})
