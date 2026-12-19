import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deckTarget } from './deckTarget.js'

const REPORT = 'doc-report'
const item = { id: 'MKT-7' }
const chat = (id, document = null) => ({ id, document })

test('a report from a work item goes to that item’s session', () => {
  assert.deepEqual(deckTarget(REPORT, { items: [item], threads: [chat('ses-a', REPORT)] }, [{ id: 'ses-item', issue: 'MKT-7' }]), { issue: 'MKT-7', session: 'ses-item' })
})

test('a work item with no session yet is started on that item', () => {
  assert.deepEqual(deckTarget(REPORT, { items: [item], threads: [] }, [{ id: 'ses-other', issue: 'MKT-9' }]), { issue: 'MKT-7', session: null })
})

test('without an item, the chat whose document is the report wins', () => {
  assert.deepEqual(deckTarget(REPORT, { threads: [chat('ses-new'), chat('ses-made', REPORT), chat('ses-old')] }), { issue: null, session: 'ses-made' })
})

test('otherwise the oldest chat that touched the report', () => {
  assert.deepEqual(deckTarget(REPORT, { threads: [chat('ses-new', 'doc-other'), chat('ses-old', 'doc-other')] }), { issue: null, session: 'ses-old' })
})

test('with no work at all, a new chat starts', () => {
  assert.deepEqual(deckTarget(REPORT, {}), { issue: null, session: null })
  assert.deepEqual(deckTarget(REPORT, { items: [], threads: [] }), { issue: null, session: null })
})
