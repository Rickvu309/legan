import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answerInput, backInBox, followUpInput, hasQuote, quotedFrom, withReplyAdded } from './followUpInput.ts'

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

const PRICES = { label: 'Prices', text: 'Rice costs more.', documentId: 'doc-1' }
const MONTH = { label: 'Which month?', text: 'May or June?', runId: 'run_1' }

test('a message names every place its quotes come from once, and one it does not know as an unknown place', () => {
  const quoted = [{ runId: 'run_1' }, {}, { documentId: 'doc-1' }, { runId: 'run_1' }]
  const places = [{ document: 'doc-1' }, { run: 'run_1' }, {}]
  assert.deepEqual(quotedFrom(PRICES, quoted), { quote: places })
  assert.deepEqual(followUpInput({ session, run, requestId: 'req-1', documentId: null, message: 'Shorter', quote: PRICES, quoted, machineId: 'mach-1' }).quote, places)
  assert.deepEqual(answerInput({ requestId: 'req-1', text: 'May', quote: PRICES, quoted }).quote, places)
  assert.deepEqual(quotedFrom({ label: 'Pasted' } as object, [{ documentId: 'doc-1' }]), { quote: [{}, { document: 'doc-1' }] })
  assert.deepEqual(quotedFrom(null, [{ documentId: 'doc-1' }]), { quote: { document: 'doc-1' } })
  assert.deepEqual(quotedFrom(null, [{}, {}]), {})
})

test('a reply added to a first message adds its places to those of the first, also when nobody knows where the first quote is from', () => {
  const added = (quote: object | undefined, message = '> **Mail**\n> Pay now.\n\nMake this shorter') => withReplyAdded({ requestId: 'req-1', message, ...(quote && { quote }) }, { text: 'And this one', quote: MONTH, quoted: [{ documentId: 'doc-2' }] }, 'req-2').quote
  assert.deepEqual(added({ document: 'doc-1' }), [{ document: 'doc-1' }, { run: 'run_1' }, { document: 'doc-2' }])
  assert.deepEqual(added([{ document: 'doc-1' }, { run: 'run_1' }]), [{ document: 'doc-1' }, { run: 'run_1' }, { document: 'doc-2' }])
  assert.deepEqual(added(undefined), [{}, { run: 'run_1' }, { document: 'doc-2' }])
  assert.deepEqual(added(undefined, 'Count the pages'), [{ run: 'run_1' }, { document: 'doc-2' }])
})

test('replies put back into the box keep their words in order and name the place of every quote', () => {
  const [prices, month] = [{ runId: undefined, documentId: 'doc-1' }, { runId: 'run_1', documentId: undefined }]
  const unknown = { runId: undefined, documentId: undefined }
  assert.deepEqual(backInBox([{ text: 'Shorter', quote: PRICES }], { quote: null }, 'And the totals.'), { text: 'Shorter\n\nAnd the totals.', quote: PRICES })
  assert.deepEqual(backInBox([{ text: 'Shorter', quote: PRICES, quoted: [{ runId: 'run_1' }] }], { quote: null, quoted: [{}] }, ''), { text: 'Shorter', quote: PRICES, quoted: [month, unknown] })
  const both = backInBox([{ text: 'Shorter', quote: PRICES, quoted: [{}] }, { text: 'This one', quote: MONTH }], { quote: null, quoted: [{ documentId: 'doc-3' }] }, 'Go')
  assert.deepEqual(both, { text: '> **Prices**\n> Rice costs more.\n\nShorter\n\n> **Which month?**\n> May or June?\n\nThis one\n\nGo', quoted: [prices, unknown, month, { runId: undefined, documentId: 'doc-3' }] })
  assert.deepEqual(quotedFrom(null, both.quoted), { quote: [{ document: 'doc-1' }, {}, { run: 'run_1' }, { document: 'doc-3' }] })
  assert.deepEqual(backInBox([{ text: 'Shorter', quote: PRICES }], { quote: MONTH }, ''), { text: '> **Prices**\n> Rice costs more.\n\nShorter', quoted: [prices] })
})

test('a message that quotes from more than 50 places counts as quoting an unknown one, also over a first message with a known one', () => {
  const places = (count: number) => Array.from({ length: count }, (_, i) => ({ documentId: `doc-${i}` }))
  assert.equal([quotedFrom(null, places(50)).quote].flat().length, 50)
  assert.deepEqual(quotedFrom(null, places(51)), { quote: {} })
  const first = { requestId: 'r1', message: 'Hello', quote: { document: 'doc-0' } }
  assert.deepEqual(withReplyAdded(first, { text: 'More', quoted: places(51) }, 'r2').quote, {})
})

test('a text has a quote where a quote block starts, and typed quote marks are none', () => {
  for (const text of ['> **Prices**\n> Rice costs more.\n\nShorter', 'Look\n\n> **Prices**\n> Rice', '> **Prices**']) assert.equal(hasQuote(text), true, text)
  for (const text of ['', 'Shorter', '> a line I typed', 'Look\n> **Prices**']) assert.equal(hasQuote(text), false, text)
})

const reply = { session, run, requestId: 'req-9', documentId: null, message: 'Check it', machineId: 'mach-1' }
const request = { requestId: 'req-9', sessionId: 'ses-1', issueId: 'ADV-1', projectId: null, documentId: null, message: 'Check it', agent: 'claude', model: 'sonnet', machineId: 'mach-1' }

test('a reply names only the documents the person picked among its sources', () => {
  const picks = { sources: ['outline', 'plan'], addedByHand: ['plan'] }
  assert.deepEqual(followUpInput({ ...reply, ...picks }), { ...request, sources: ['outline', 'plan'], addedByHand: ['plan'] })
})

test('a follow-up leaves the open document and missing sources out of the person’s picks', () => {
  const picks = { sources: ['outline', 'plan', 'voice'], addedByHand: ['outline', 'plan', 'copy'] }
  assert.deepEqual(followUpInput({ ...reply, documentId: 'outline', ...picks }), { ...request, documentId: 'outline', sources: ['plan', 'voice'], addedByHand: ['plan'] })
})

test('an answer names each document picked for it once', () => {
  const answer = { requestId: 'req-10', text: 'May', sources: ['outline', 'plan', 'plan'], addedByHand: ['plan', 'plan'] }
  assert.deepEqual(answerInput(answer), { requestId: 'req-10', text: 'May', sources: ['outline', 'plan'], addedByHand: ['plan'] })
})

test('a reply with the same words can pick a document that is already on a waiting message', () => {
  const first = { requestId: 'req-11', message: 'Check it', sources: ['outline', 'plan'] }
  const next = { text: 'Check it', sources: ['plan'], addedByHand: ['plan'] }
  assert.deepEqual(withReplyAdded(first, next, 'req-12'), { requestId: 'req-12', message: 'Check it', sources: ['outline', 'plan'], addedByHand: ['plan'] })
})

test('a follow-up and an answer with only page sources send just those sources with the message', () => {
  const sources = ['outline', 'voice']
  assert.deepEqual(followUpInput({ ...reply, sources }), { ...request, sources: ['outline', 'voice'] })
  assert.deepEqual(answerInput({ requestId: 'req-13', text: 'May', sources }), { requestId: 'req-13', text: 'May', sources: ['outline', 'voice'] })
})

test('removing the last pick leaves just the page sources in the reply', () => {
  const left = { sources: ['outline'], addedByHand: [] }
  assert.deepEqual(followUpInput({ ...reply, ...left }), { ...request, sources: ['outline'] })
})
