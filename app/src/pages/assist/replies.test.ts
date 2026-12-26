import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { getState, update } from '../../lib/store.ts'
import { saveDraft } from '../../lib/drafts.ts'
import { runAfter } from './saveBeforeRun.ts'
import { quotedFrom } from './followUpInput.ts'
import { extrasOf, keepExtras } from './keptExtras.ts'
import { discardReply, editReply, haltReply, keyOf, meetsNewQuestion, replyDraftKey, replyInFlight, replyWaiting, retryReply, sendReply, unsentReply, whyRefused, withReply } from './replies.ts'

const ID = 'ses_reply'
const KEY = replyDraftKey(ID)
const draft = () => getState().composerDrafts[KEY]
const reply = () => getState().pendingReplies![ID]
const session = (extra: object = {}) => ({ id: ID, runs: [{ id: 'run_1', state: 'waiting_input' }], activities: [], ...extra })

function reset(text: string) {
  update({ composerDrafts: {}, pendingReplies: {} })
  saveDraft(KEY, text)
}

const fakeApi = (answer: (...args: unknown[]) => Promise<unknown>) => ({ runs: { answer } })
const rejecting = fakeApi(async () => { throw Object.assign(new Error('Legan can’t be reached.'), { network: true }) })

test('a reply the server rejects keeps its text in the bubble, not the draft, and reads Not sent', async () => {
  reset('Move it to Jan 19')
  const sent = await sendReply(ID, { requestId: 'req_1', text: 'Move it to Jan 19' }, () => rejecting.runs.answer('run_1', { requestId: 'req_1', text: 'Move it to Jan 19' }))
  assert.equal(sent, false)
  assert.equal(draft(), undefined)
  assert.equal(reply()!.text, 'Move it to Jan 19')
  assert.equal(reply()!.state, 'failed')
  assert.equal(replyInFlight(session(), reply()), false)
})

test('the box empties at send, and the reply keeps its text while the call is in flight', async () => {
  reset('Keep Jan 15')
  let resolve: ((value: unknown) => void) | undefined
  const done = sendReply(ID, { requestId: 'req_2', text: 'Keep Jan 15' }, () => new Promise(ok => { resolve = ok }))
  await new Promise(ok => setTimeout(ok, 5))
  assert.equal(draft(), undefined)
  assert.equal(reply()!.text, 'Keep Jan 15')
  assert.equal(reply()!.state, 'sending')
  assert.equal(replyInFlight(session(), reply()), true)
  resolve!({ run: { id: 'run_2' } })
  assert.equal(await done, true)
  assert.equal(draft(), undefined)
  assert.equal(reply()!.state, 'sent')
})

test('text typed while the reply was sending stays in the composer', async () => {
  reset('Keep Jan 15')
  const done = sendReply(ID, { requestId: 'req_3', text: 'Keep Jan 15' }, async () => ({}))
  saveDraft(KEY, 'Keep Jan 15, and tell Lan')
  await done
  assert.equal(draft(), 'Keep Jan 15, and tell Lan')
})

test('a failed reply leaves the emptied composer empty and keeps what was typed since', async () => {
  reset('Keep Jan 15')
  const done = sendReply(ID, { requestId: 'req_4', text: 'Keep Jan 15' }, () => rejecting.runs.answer())
  saveDraft(KEY, '')
  await done
  assert.equal(draft(), undefined)
  reset('Keep Jan 15')
  const again = sendReply(ID, { requestId: 'req_5', text: 'Keep Jan 15' }, () => rejecting.runs.answer())
  saveDraft(KEY, 'Ask Lan first')
  await again
  assert.equal(draft(), 'Ask Lan first')
})

test('Try again sends the same request id', async () => {
  reset('Keep Jan 15')
  const seen: string[] = []
  let fail = true
  const call = () => { seen.push('req_5'); return fail ? Promise.reject(new Error('down')) : Promise.resolve({}) }
  await sendReply(ID, { requestId: 'req_5', text: 'Keep Jan 15' }, call)
  fail = false
  assert.equal(await retryReply(ID), true)
  assert.deepEqual(seen, ['req_5', 'req_5'])
  assert.equal(draft(), undefined)
  assert.equal(retryReply(ID), null)
})

test('the server prompt with the same request id takes over the bubble', () => {
  const pending = { requestId: 'req_6', text: 'Keep Jan 15', at: '2026-12-18T10:00:00Z', state: 'sent' }
  const [segment] = withReply([], pending)
  assert.equal(segment!.key, 'req_6')
  assert.equal(keyOf(segment!.activities[0]!), 'req_6')
  const synced = session({
    runs: [{ id: 'run_1', state: 'done' }, { id: 'run_6', requestId: 'req_6', state: 'queued' }],
    activities: [{ id: 'run_6-ask', requestId: 'req_6', runId: 'run_6', type: 'prompt', body: 'Keep Jan 15' }],
  })
  assert.equal(keyOf(synced.runs[1]!), 'req_6')
  assert.equal(keyOf(synced.activities[0]!), 'req_6')
  assert.equal(replyWaiting(synced, pending), false)
  assert.equal(replyWaiting(session(), pending), true)
})

test('a reply leaves before Send returns, so it never waits for the page to draw', async () => {
  reset('Keep Jan 15')
  let left = false
  const done = sendReply(ID, { requestId: 'req_now', text: 'Keep Jan 15' }, async () => { left = true })
  assert.equal(left, true)
  assert.equal(await done, true)
})

test('a reply whose call throws at once is kept as Not sent', async () => {
  reset('Keep Jan 15')
  assert.equal(await sendReply(ID, { requestId: 'req_throw', text: 'Keep Jan 15' }, () => { throw new Error('broken') }), false)
  assert.equal(reply()!.state, 'failed')
})

const QUOTE = { label: 'Sales by month', text: 'Revenue grew 12%.' }

test('a quoted reply clears the draft against the typed text and shows the quote in its bubble', async () => {
  reset('Make this shorter')
  const sent: unknown[] = []
  const done = sendReply(ID, { requestId: 'req_q1', text: 'Make this shorter', quote: QUOTE }, () => { sent.push(reply()); return Promise.resolve({}) })
  const [segment] = withReply([], reply())
  assert.equal(segment!.activities[0]!.body, '> **Sales by month**\n> Revenue grew 12%.\n\nMake this shorter')
  assert.equal(await done, true)
  assert.equal(draft(), undefined)
  assert.deepEqual(reply()!.quote, QUOTE)
})

test('a failed quoted reply leaves the composer empty, keeps its quote, and Try again resends both', async () => {
  reset('Make this shorter')
  let fail = true
  const calls: string[] = []
  const call = () => { calls.push('req_q2'); return fail ? Promise.reject(new Error('down')) : Promise.resolve({}) }
  const done = sendReply(ID, { requestId: 'req_q2', text: 'Make this shorter', quote: QUOTE }, call)
  saveDraft(KEY, '')
  assert.equal(await done, false)
  assert.equal(draft(), undefined)
  assert.equal(reply()!.text, 'Make this shorter')
  assert.deepEqual(reply()!.quote, QUOTE)
  fail = false
  assert.equal(await retryReply(ID), true)
  assert.deepEqual(reply()!.quote, QUOTE)
  assert.deepEqual(calls, ['req_q2', 'req_q2'])
})

test('a reply with no quote shows its text as typed', () => {
  const [segment] = withReply([], { requestId: 'req_q3', text: '> not a quote card', at: '2026-12-18T10:00:00Z', state: 'sending' })
  assert.equal(segment!.activities[0]!.body, '> not a quote card')
})

const here = new URL('./', import.meta.url)
const source = (file: string) => readFileSync(new URL(file, here), 'utf8')

function enclosingBlock(text: string, at: number) {
  let depth = 0
  let start = at
  for (; start > 0; start--) {
    if (text[start] === '}') depth++
    if (text[start] === '{' && depth-- === 0) break
  }
  depth = 0
  for (let end = start; end < text.length; end++) {
    if (text[end] === '{') depth++
    if (text[end] === '}' && --depth === 0) return text.slice(start, end + 1)
  }
  return text.slice(start)
}

const CLEARS = /setText\(''\)|setReply\(|setDraft\(|saveDraft\(/

test('no host clears a reply draft next to followUp', () => {
  for (const file of ['work/SessionPage.tsx', 'SessionView.tsx', 'AgentPanel.tsx']) {
    const text = source(file)
    const calls = [...text.matchAll(/\bfollowUp\(/g)].filter(m => !/import [^\n]*$/.test(text.slice(text.lastIndexOf('\n', m.index), m.index)))
    assert.ok(calls.length > 0, `${file} sends replies with followUp`)
    for (const m of calls) assert.doesNotMatch(enclosingBlock(text, m.index), CLEARS, `${file} clears the draft before the server has the reply`)
  }
})

test('every runs call goes through send or sendReply, which clear only after it resolves', () => {
  const text = source('sessions.ts')
  const calls = [...text.matchAll(/\b(?:hostedRuns\(\)!?|runs|api\(\)\.runs)\.(?:start|answer|rerun|stop)\(/g)]
  assert.ok(calls.length >= 5)
  for (const m of calls) {
    const line = text.slice(text.lastIndexOf('\n', m.index), m.index)
    assert.match(line, /\b(?:send|sendReply)\(.*\(\) => $/, `a runs call outside send: ${line.trim()}`)
  }
  const pages = readdirSync(here, { recursive: true, encoding: 'utf8' }).filter(f => /\.tsx?$/.test(f) && !/\.(stories|test)\./.test(f) && f !== 'sessions.ts')
  for (const file of pages) assert.doesNotMatch(source(file), /api\(\)\.runs\.(?!resolve\()/, `${file} calls the runs API outside sessions.ts`)
})

const failing = (error: unknown) => () => Promise.reject(error)

test('a failed reply says why: offline for a network error, a problem otherwise', async () => {
  reset('Keep Jan 15')
  await sendReply(ID, { requestId: 'req_r1', text: 'Keep Jan 15' }, failing(Object.assign(new Error('down'), { network: true })))
  assert.equal(reply()!.reason, 'offline')
  reset('Keep Jan 15')
  await sendReply(ID, { requestId: 'req_r2', text: 'Keep Jan 15' }, failing(Object.assign(new Error('boom'), { status: 500 })))
  assert.equal(reply()!.reason, 'problem')
})

test('a reply refused because the software factory is off keeps its text and says what the server said', async () => {
  const off = 'The software factory is off. Turn it on in Settings, Software factory, then try again.'
  reset('Use UTC')
  await sendReply(ID, { requestId: 'req_off', text: 'Use UTC' }, failing(Object.assign(new Error(off), { status: 403, code: 'factory_off' })))
  assert.deepEqual([reply()!.state, reply()!.text, reply()!.note], ['failed', 'Use UTC', off])
})

test('an answer refused because its issue is private keeps its text and says to share it first', async () => {
  const why = 'Share it with Legan first.'
  reset('Use 2025')
  await sendReply(ID, { requestId: 'req_private', text: 'Use 2025' }, failing(Object.assign(new Error(why), { status: 409, code: 'issue_private' })))
  assert.deepEqual([reply()!.state, reply()!.text, reply()!.note], ['failed', 'Use 2025', why])
})

test('a reply refused because its document is too large says what the server said, and a code nobody knows says nothing', async () => {
  const why = 'This document is too large for Legan to work on. Split it into two documents.'
  reset('Use the plan')
  await sendReply(ID, { requestId: 'req_large', text: 'Use the plan' }, failing(Object.assign(new Error(why), { status: 422, code: 'document_over_limit' })))
  assert.deepEqual([reply()!.state, reply()!.text, reply()!.note], ['failed', 'Use the plan', why])
  reset('Use the plan')
  await sendReply(ID, { requestId: 'req_new_code', text: 'Use the plan' }, failing(Object.assign(new Error('internal words'), { status: 422, code: 'some_new_code' })))
  assert.deepEqual([reply()!.state, reply()!.note], ['failed', null])
})

const notWaiting = Object.assign(new Error('This run is not waiting for an answer.'), { status: 409, code: 'not_waiting' })
const refusedAnswer = async (requestId: string) => {
  reset('Keep Jan 15')
  await sendReply(ID, { requestId, text: 'Keep Jan 15', quote: { label: 'Brief', text: 'Jan 15' }, with: { documentId: 'doc_1', answers: 'run_1' } }, failing(notWaiting))
}

test('an answer to work that no longer waits keeps its words and its reason, also over a reload, and is never tried again as it is', async () => {
  await refusedAnswer('req_n1')
  assert.deepEqual([reply()!.state, reply()!.reason, reply()!.text], ['failed', 'refused', 'Keep Jan 15'])
  assert.equal(retryReply(ID), null)
  update({ pendingReplies: {} })
  const { reason, text, quote, with: carried } = unsentReply(ID)!
  assert.deepEqual([reason, text, quote, carried], ['refused', 'Keep Jan 15', { label: 'Brief', text: 'Jan 15' }, { documentId: 'doc_1', answers: 'run_1' }])
})

test('a refused answer says that the work was stopped only when the work it answers is the newest and was stopped', async () => {
  await refusedAnswer('req_n2')
  const why = (...runs: [string, string][]) => whyRefused({ runs: runs.map(([id, state]) => ({ id, state })) }, unsentReply(ID))
  const past = 'Legan is no longer waiting for this answer.'
  assert.equal(why(['run_1', 'stopped']), 'This work was stopped, so Legan didn’t start it again.')
  assert.equal(why(['run_1', 'waiting_input']), past)
  assert.equal(why(['run_1', 'done']), past)
  assert.equal(why(['run_1', 'waiting_input'], ['run_2', 'running']), past)
  assert.equal(why(['run_1', 'stopped'], ['run_2', 'stopped']), past)
  assert.equal(why(['run_0', 'stopped']), past)
})

test('words written for one question never go to another one, and only wait for the person to read them again', async () => {
  await refusedAnswer('req_e1')
  const meets = (...runs: [string, string][]) => meetsNewQuestion({ runs: runs.map(([id, state]) => ({ id, state })) }, unsentReply(ID))
  assert.equal(meets(['run_1', 'waiting_input'], ['run_2', 'waiting_input']), true)
  assert.equal(meets(['run_1', 'waiting_input']), false)
  assert.equal(meets(['run_1', 'waiting_input'], ['run_2', 'done']), false)
  await sendReply(ID, { requestId: 'req_e2', text: 'Keep Jan 15', with: { documentId: null, past: 'run_1' } }, failing(new Error('down')))
  assert.equal(meets(['run_1', 'waiting_input'], ['run_2', 'waiting_input']), true)
  assert.equal(meets(['run_1', 'waiting_input']), false)
})

test('a reply to edit goes into the box above what stands there, with its quote, and only then leaves the chat', async () => {
  const QUOTED = { label: 'Brief', text: 'Jan 15' }
  const quote = () => extrasOf(KEY).quote
  await refusedAnswer('req_e3')
  editReply(ID)
  assert.deepEqual([draft(), quote(), reply(), unsentReply(ID)], ['Keep Jan 15', QUOTED, undefined, null])

  await refusedAnswer('req_e4')
  update({ pendingReplies: {} })
  saveDraft(KEY, 'And ask Mira.')
  keepExtras(KEY, { quote: { label: 'Note', text: 'Shelf seven.' } })
  editReply(ID)
  assert.deepEqual([draft(), quote()], ['> **Brief**\n> Jan 15\n\nKeep Jan 15\n\nAnd ask Mira.', { label: 'Note', text: 'Shelf seven.' }])
  assert.equal(unsentReply(ID), null)
  editReply(ID)
  assert.match(draft()!, /^> \*\*Brief\*\*[^]*And ask Mira\.$/)
})

test('a reply refused because Legan is still working says so and can be tried again', async () => {
  const busy = 'Legan is still working on this. Stop it or wait for it to finish, then try again.'
  reset('Keep Jan 15')
  await sendReply(ID, { requestId: 'req_busy', text: 'Keep Jan 15' }, failing(Object.assign(new Error(busy), { status: 409, code: 'session_busy' })))
  assert.deepEqual([reply()!.reason, reply()!.note, reply()!.text], ['problem', busy, 'Keep Jan 15'])
  assert.notEqual(retryReply(ID), null)
})

test('a failed reply outlives the store and comes back as a failed reply with its text', async () => {
  reset('Move it to Jan 19')
  await sendReply(ID, { requestId: 'req_k1', text: 'Move it to Jan 19' }, failing(new Error('down')))
  update({ pendingReplies: {} })
  const saved = unsentReply(ID)
  assert.equal(saved!.requestId, 'req_k1')
  assert.equal(saved!.text, 'Move it to Jan 19')
  assert.equal(saved!.state, 'failed')
  assert.equal(draft(), undefined)
})

test('a sent reply leaves no saved copy, and Discard drops a failed one everywhere', async () => {
  reset('Keep Jan 15')
  await sendReply(ID, { requestId: 'req_k2', text: 'Keep Jan 15' }, async () => ({}))
  assert.equal(unsentReply(ID), null)
  reset('Keep Jan 15')
  await sendReply(ID, { requestId: 'req_k3', text: 'Keep Jan 15' }, failing(new Error('down')))
  discardReply(ID)
  assert.equal(reply(), undefined)
  assert.equal(unsentReply(ID), null)
  assert.equal(draft(), undefined)
  assert.equal(retryReply(ID), null)
})

test('every run start, answer and rerun waits for its documents to save', () => {
  const text = source('sessions.ts')
  const calls = [...text.matchAll(/\b(?:hostedRuns\(\)!?|runs)\.(?:start|answer|rerun)\(/g)]
  assert.ok(calls.length >= 4)
  for (const m of calls) {
    const line = text.slice(text.lastIndexOf('\n', m.index), m.index)
    assert.match(line, /\bafterSave\(.*\(\) => $/, `a run request that doesn’t wait for the save: ${line.trim()}`)
  }
})

test('a reply stopped before it leaves is kept as stopped, and Try again sends it once as the same request', async () => {
  reset('Keep Jan 15')
  const seen: string[] = []
  let save: (() => void) | undefined
  const asked = { requestId: 'req_s1', text: 'Keep Jan 15', with: { files: [{ fileId: 'f1', name: 'stock.csv' }] } }
  const done = sendReply(ID, asked, trip => runAfter(() => new Promise<void>(ok => { save = ok }), async () => { seen.push('req_s1') }, trip)())
  assert.deepEqual(await haltReply(ID), { sent: false })
  assert.equal(await done, false)
  save!()
  await new Promise(ok => setTimeout(ok, 5))
  assert.deepEqual(seen, [])
  assert.deepEqual([reply()!.state, reply()!.reason], ['failed', 'stopped'])
  update({ pendingReplies: {} })
  const saved = unsentReply(ID)!
  assert.deepEqual([saved.reason, saved.requestId, saved.with], ['stopped', 'req_s1', asked.with])
})

test('stopping a reply that has left waits for the run it started', async () => {
  reset('Keep Jan 15')
  let answer: ((run: unknown) => void) | undefined
  void sendReply(ID, { requestId: 'req_s2', text: 'Keep Jan 15' }, trip => { trip.left = true; return new Promise(ok => { answer = ok }) })
  const halted = haltReply(ID)
  assert.equal(reply()!.state, 'stopping')
  answer!({ id: 'run_9' })
  assert.deepEqual(await halted, { sent: true, run: { id: 'run_9' } })
})

test('a quoted reply keeps the run that wrote the words when it is sent again and when it is kept as unsent text', async () => {
  reset('Make this shorter')
  const quote = { label: 'Twelve pages', text: 'Twelve pages', runId: 'run_7' }
  keepExtras(KEY, { quote })
  assert.deepEqual(extrasOf(KEY).quote, quote)
  let fail = true
  const sent: unknown[] = []
  const call = () => { sent.push(quotedFrom(reply()!.quote)); return fail ? Promise.reject(new Error('down')) : Promise.resolve({}) }
  assert.equal(await sendReply(ID, { requestId: 'req_run', text: 'Make this shorter', quote }, call), false)
  assert.deepEqual(quotedFrom(unsentReply(ID)!.quote), { quote: { run: 'run_7' } })
  fail = false
  assert.equal(await retryReply(ID), true)
  assert.deepEqual(sent, [{ quote: { run: 'run_7' } }, { quote: { run: 'run_7' } }])
})
