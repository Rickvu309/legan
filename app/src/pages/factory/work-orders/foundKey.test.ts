import assert from 'node:assert/strict'
import { test } from 'node:test'
import { textLeft } from '../../../lib/remote/leftText.ts'
import { getState, update } from '../../../lib/store.ts'
import { foundKey, takeOldDraft } from './foundKey.ts'

test('an unsent work order from a finding is a started item at logout, and its text is readable where text was left behind', () => {
  const key = foundKey({ attempt: 'wor-1:2', finding: 0 })
  const composerDrafts = { [key]: JSON.stringify({ title: 'Hide void invoices', text: 'In the list.', project: 'portal', requestId: 'r-1', extra: { phase: 'phs-1', criteria: [] } }) }
  assert.ok(key.startsWith('factory:new:'), 'logout names it as the new item you started, not as a message')
  const saved = JSON.stringify({ composerDrafts })
  const storage = { length: 1, key: () => 'legan.drafts.acct_1', getItem: (at: string) => (at === 'legan.drafts.acct_1' ? saved : null), setItem() {}, removeItem() {} }
  assert.deepEqual(textLeft(storage, 'acct_1').map(({ text }) => text), ['Hide void invoices\nIn the list.'])
  assert.notEqual(foundKey({ attempt: 'wor-1:2', finding: 1 }), key)
})

test('text kept under the name of the release before opens under the new one, and never replaces newer text', () => {
  const from = { attempt: 'wor-1:2', finding: 0 }
  const old = 'factory:order-from:wor-1:2:0'
  const other = { 'factory:order-from:wor-1:2:1': 'another finding' }
  update(() => ({ composerDrafts: { [old]: 'typed before', ...other } }))
  takeOldDraft(from)
  assert.deepEqual(getState().composerDrafts, { [foundKey(from)]: 'typed before', ...other })
  update(() => ({ composerDrafts: { [old]: 'typed before', [foundKey(from)]: 'typed now' } }))
  takeOldDraft(from)
  assert.deepEqual(getState().composerDrafts, { [old]: 'typed before', [foundKey(from)]: 'typed now' })
})
