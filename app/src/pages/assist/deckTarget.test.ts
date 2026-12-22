import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deckTarget } from './deckTarget.ts'

const REPORT = 'doc-report'
const item = { id: 'ADV-7' }
const chat = (id: string, document: string | null = null) => ({ id, document })

test('a report from a work item goes to that item’s session', () => {
  assert.deepEqual(deckTarget({ items: [item], chat: chat('ses-a', REPORT) }, [{ id: 'ses-item', issue: 'ADV-7' }]), { issue: 'ADV-7', session: 'ses-item' })
})

test('a work item with no session yet is started on that item', () => {
  assert.deepEqual(deckTarget({ items: [item] }, [{ id: 'ses-other', issue: 'ADV-9' }]), { issue: 'ADV-7', session: null })
})

test('without an item, the deck goes to the chat the report names, the same one its chip shows', () => {
  assert.deepEqual(deckTarget({ chat: chat('ses-made', REPORT) }), { issue: null, session: 'ses-made' })
  assert.deepEqual(deckTarget({ chat: chat('ses-first', 'doc-other') }), { issue: null, session: 'ses-first' })
})

test('with no work at all, a new chat starts', () => {
  assert.deepEqual(deckTarget({}), { issue: null, session: null })
  assert.deepEqual(deckTarget({ items: [], chat: null }), { issue: null, session: null })
})
