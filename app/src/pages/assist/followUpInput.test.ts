import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answerInput, followUpInput, quotedFrom, withReplyAdded } from './followUpInput.ts'

type FollowUp = Parameters<typeof followUpInput>[0]

const session: FollowUp['session'] = { id: 'ses-1', issue: 'ADV-1', project: null, agent: 'claude', model: null }
const run: FollowUp['run'] = { agent: 'claude', model: 'sonnet' }

test('a follow-up’s run request carries the documents and files added to the reply', () => {
  const input = followUpInput({ session, run, requestId: 'req-1', documentId: 'deck-1', message: 'Check it', machineId: 'mach-1',
    sources: ['doc-2', 'deck-1', 'doc-2', null], files: [{ fileId: 'file-1', name: 'Send dates.csv' }, { name: 'not ready' }] })
  assert.deepEqual(input.sources, ['doc-2'])
  assert.deepEqual(input.files, [{ fileId: 'file-1' }])
  assert.equal(input.documentId, 'deck-1')
  assert.equal(input.model, 'sonnet')
})

test('a follow-up with nothing added sends neither field', () => {
  const input = followUpInput({ session, run, requestId: 'req-2', documentId: null, message: 'Again', machineId: 'mach-1' })
  assert.equal('sources' in input, false)
  assert.equal('files' in input, false)
  assert.equal('tool' in input, false)
})

test('a follow-up that starts a ready-made tool names it with its template', () => {
  const input = followUpInput({ session, run, requestId: 'req-3', documentId: null, message: 'Proposal', machineId: 'mach-1', tool: { id: 'proposal', template: 'lease' } })
  assert.deepEqual(input.tool, { id: 'proposal', template: 'lease' })
})

test('quoted words travel with the run that wrote them, or with the document they stand in', () => {
  const sent = (quote: FollowUp['quote']) => followUpInput({ session, run, requestId: 'req-4', documentId: null, message: 'Shorter', quote, machineId: 'mach-1' }).quote
  assert.deepEqual(sent({ runId: 'run_1' }), { run: 'run_1' })
  assert.deepEqual(sent({ documentId: 'doc-1' }), { document: 'doc-1' })
  for (const quote of [null, undefined, {}]) {
    assert.equal(sent(quote), undefined)
    assert.deepEqual(quotedFrom(quote), {})
  }
})

test('a quoted reply added to a first message keeps both quotes with their own words between them', () => {
  const first = { requestId: 'req-5', message: '> **Prices**\n> Rice costs more.\n\nMake this shorter', quote: { document: 'doc-1' } }
  const both = withReplyAdded(first, { text: 'And this one', quote: { label: 'Which month?', text: 'Which month?\nMay or June?', runId: 'run_1' } }, 'req-6')
  assert.equal(both.message, '> **Prices**\n> Rice costs more.\n\nMake this shorter\n\n> **Which month?**\n> Which month?\n> May or June?\n\nAnd this one')
  assert.equal(both.requestId, 'req-6')
  const plain = withReplyAdded({ requestId: 'req-7', message: 'Count the pages' }, { text: 'And this one', quote: { label: 'Prices', text: 'Rice costs more.', documentId: 'doc-1' } }, 'req-8')
  assert.deepEqual([plain.message, (plain as FollowUp['quote'] & { quote?: object }).quote], ['> **Prices**\n> Rice costs more.\n\nCount the pages\n\nAnd this one', { document: 'doc-1' }])
})

test('an answer carries the documents and files added to it and the run its quoted words come from, and no field for what was not added', () => {
  assert.deepEqual(answerInput({ requestId: 'req-4', text: 'Jan 19', sources: ['doc-2', 'doc-2'], files: [{ fileId: 'file-1', name: 'Send dates.csv' }] }), { requestId: 'req-4', text: 'Jan 19', sources: ['doc-2'], files: [{ fileId: 'file-1' }] })
  assert.deepEqual(answerInput({ requestId: 'req-5', text: 'Jan 19', sources: [], files: [] }), { requestId: 'req-5', text: 'Jan 19' })
  assert.deepEqual(answerInput({ requestId: 'req-6', text: 'This one', quote: { runId: 'run_1' }, sources: ['doc-2'], files: [{ fileId: 'file-1' }] }), { requestId: 'req-6', text: 'This one', quote: { run: 'run_1' }, sources: ['doc-2'], files: [{ fileId: 'file-1' }] })
})
