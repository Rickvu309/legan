import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Requirement, WorkReview } from '../../../../../shared/index.ts'
import type { ReviewRequest } from '../calls.ts'
import type { ReviewState } from './useReview.ts'

const calls: ReviewRequest[] = []
let answerIt: (request: ReviewRequest) => WorkReview = () => { throw Error('not set') }
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true, anywayToasts: [],
  anywayApi: { reviewAttempt: async (_id: string, request: ReviewRequest) => answerIt(request) },
})
const standIns = new Map([
  ['/design-system/index.ts', 'export const toast = text => { globalThis.anywayToasts.push(text) }, confirmDialog = async () => true, useHotkey = () => {}, statusLabel = id => id'],
  ['/factory/tests/evidence.ts', 'export const useEvidence = () => ({ files: [], ready: [], uploading: false, failed: false }), forgetEvidence = () => {}'],
  ['/factory/api.ts', 'export const factoryApi = () => globalThis.anywayApi'],
])
const hooks = registerHooks({
  load(url, context, next) {
    for (const [path, source] of standIns) if (url.endsWith(path)) return { format: 'module', shortCircuit: true, source }
    return next(url, context)
  },
})
const { startStore, useStore } = await import('../../../lib/store.ts')
const { ApiError } = await import('../../../lib/remote/index.ts')
const { attempt, review, showReview, textOnly, PASSED } = await import('./fixtures.ts')
const { useReview } = await import('./useReview.ts')
hooks.deregister()

test('accepting anyway again after a lost answer is the same request, also when the changes have loaded meanwhile', async () => {
  const listen = { addEventListener() {}, removeEventListener() {} }
  const document = { ...listen, activeElement: null, body: null }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ...listen, document, HTMLIFrameElement: class {} } })
  if (!globalThis.location) Object.defineProperty(globalThis, 'location', { configurable: true, value: { search: '' } })
  startStore([{ data: { composerDrafts: {}, requirements: [{ id: 'rqm-1', criteria: [{ id: 'one', text: 'Paid invoices get no email.' }] } as Requirement] } }])
  showReview({ attempts: [attempt(1, { evidence: textOnly({ checks: PASSED }) })] })
  answerIt = request => {
    calls.push(request)
    if (calls.length === 1) throw new ApiError({ code: 'network', message: 'Not reached.', status: 0 })
    return review(1, request.decision, { attempt: attempt(1).id })
  }
  const drawn: ReviewState[] = []
  let versionsComplete = true
  function Page() {
    const orders = useStore(s => s.workOrders) ?? []
    const attempts = useStore(s => s.workAttempts) ?? []
    drawn.push(useReview(orders.at(-1)!, attempts[0]!, attempts, () => {}, versionsComplete))
    return null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  await act(async () => root.render(createElement(Page)))
  const now = () => drawn.at(-1)!
  await act(async () => now().set({ verdicts: { one: 'met' } }))
  await act(async () => now().setChangesShown(false))
  assert.deepEqual(now().openGaps, [{ kind: 'changes' }])
  versionsComplete = false
  await act(async () => now().setChangesShown(true))
  assert.deepEqual(now().openGaps, [{ kind: 'changes' }])
  await act(async () => now().accept())
  await act(async () => now().confirm())
  assert.equal(calls[0]?.acceptUnproved, true)
  assert.equal(calls[0]?.changesShown, false)
  versionsComplete = true
  await act(async () => root.render(createElement(Page)))
  assert.deepEqual(now().gaps, [])
  await act(async () => now().confirm())
  assert.equal(calls[1]?.decision, 'accepted')
  assert.equal(calls[1]?.requestId, calls[0]?.requestId)
  await act(async () => root.unmount())
})
