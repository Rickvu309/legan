import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { getState, update } from '../../lib/store.ts'
import { saveDraft } from '../../lib/drafts.ts'
import { quotedFrom } from './followUpInput.ts'
import { extrasOf, keepExtras, pickedSources } from './keptExtras.ts'
import { filesKey, savedFiles } from './keptUploads.ts'
import { runAfter } from './saveBeforeRun.ts'
import { REPLY_REASON, discardReply, editReply, haltReply, keptReplies, keyOf, meetsNewQuestion, moveToReply, needsEdit, replyDraftKey, replyInFlight, replyWaiting, retryReply, sendReply, sentAgainWith, unsentReply, whyRefused, withReply } from './replies.ts'

const ID = 'ses_reply'
const KEY = replyDraftKey(ID)
const draft = () => getState().composerDrafts[KEY]
const reply = () => getState().pendingReplies![ID]
const rid = (): string => reply()?.requestId ?? keptReplies(getState()).find(([id]) => id === ID)?.[1].requestId ?? 'none'
const session = (extra: object = {}) => ({ id: ID, runs: [{ id: 'run_1', state: 'waiting_input' }], activities: [], ...extra })

function reset(text: string) {
  update({ composerDrafts: {}, pendingReplies: {}, olderReplies: {} })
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
  assert.equal(await retryReply(ID, rid()), true)
  assert.deepEqual(seen, ['req_5', 'req_5'])
  assert.equal(draft(), undefined)
  assert.equal(retryReply(ID, rid()), null)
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
  assert.equal(await retryReply(ID, rid()), true)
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
  for (const file of pages) assert.doesNotMatch(source(file), /api\(\)\.runs\.(?!(?:resolve|allowWeb)\()/, `${file} calls the runs API outside sessions.ts`)
})

const failing = (error: unknown) => () => Promise.reject(error)

test('a failed reply says why: offline for a network error, a problem otherwise', async () => {
  reset('Keep Jan 15')
  await sendReply(ID, { requestId: 'req_r1', text: 'Keep Jan 15' }, failing(Object.assign(new Error('down'), { network: true })))
  assert.equal(reply()!.reason, 'offline')
  reset('Keep Jan 15')
  await sendReply(ID, { requestId: 'req_r2', text: 'Keep Jan 15' }, failing(Object.assign(new Error('boom'), { status: 500 })))
  assert.deepEqual([reply()!.reason, REPLY_REASON.problem], ['problem', 'Legan had a problem. Try again.'])
})

test('a reply that can’t start with the chosen agent, account, computer or tool says what the server said', async () => {
  const codes = [
    'agent_unknown', 'agent_not_open', 'agent_not_chosen', 'agent_not_for_conversation', 'needs_claude', 'factory_needs_claude',
    'source_unknown', 'not_your_source', 'hub_not_for_agent', 'machine_unknown', 'machine_revoked', 'machine_paused', 'computer_too_old',
    'tool_unknown', 'template_gone', 'template_missing', 'chat_takes_no_tool', 'work_order_run',
  ]
  const silent: string[] = []
  for (const code of codes) {
    reset('Use UTC')
    await sendReply(ID, { requestId: `req_${code}`, text: 'Use UTC' }, failing(Object.assign(new Error(`Why: ${code}`), { status: 409, code })))
    assert.deepEqual([reply()!.state, reply()!.text, reply()!.reason], ['failed', 'Use UTC', 'problem'])
    if (reply()!.note !== `Why: ${code}`) silent.push(code)
  }
  assert.deepEqual(silent, [])
})

test('an answer with somebody else’s text where a build reads none says so and goes back for editing', async () => {
  const why = 'A build can’t read text from someone else with an answer. Write the answer in your own words.'
  reset('Use 2025')
  await sendReply(ID, { requestId: 'req_quotes', text: 'Use 2025' }, failing(Object.assign(new Error(why), { status: 422, code: 'build_takes_no_quotes' })))
  assert.deepEqual([reply()!.reason, reply()!.note, needsEdit(session(), reply()!)], ['text', why, true])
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

test('a reply keeps its text and says when opening the document took too long', async () => {
  const why = 'It took too long to open this document. Try again. If it happens again, split it into two documents.'
  reset('Use the plan')
  await sendReply(ID, { requestId: 'req_slow', text: 'Use the plan' }, failing(Object.assign(new Error(why), { status: 503, code: 'document_open_timeout' })))
  assert.deepEqual([reply()!.state, reply()!.text, reply()!.note], ['failed', 'Use the plan', why])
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
  assert.equal(retryReply(ID, rid()), null)
  update({ pendingReplies: {} })
  const { reason, text, quote, with: carried } = unsentReply(ID, rid())!
  assert.deepEqual([reason, text, quote, carried], ['refused', 'Keep Jan 15', { label: 'Brief', text: 'Jan 15' }, { documentId: 'doc_1', answers: 'run_1' }])
})

test('a refused answer says that the work was stopped only when the work it answers is the newest and was stopped', async () => {
  await refusedAnswer('req_n2')
  const why = (...runs: [string, string][]) => whyRefused({ runs: runs.map(([id, state]) => ({ id, state })) }, unsentReply(ID, rid()))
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
  const meets = (...runs: [string, string][]) => meetsNewQuestion({ runs: runs.map(([id, state]) => ({ id, state })) }, unsentReply(ID, rid()))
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
  editReply(ID, rid())
  assert.deepEqual([draft(), quote(), reply(), unsentReply(ID, rid())], ['Keep Jan 15', QUOTED, undefined, null])

  await refusedAnswer('req_e4')
  update({ pendingReplies: {} })
  saveDraft(KEY, 'And ask Mira.')
  keepExtras(KEY, { quote: { label: 'Note', text: 'Shelf seven.' } })
  editReply(ID, rid())
  assert.deepEqual([draft(), quote()], ['> **Brief**\n> Jan 15\n\nKeep Jan 15\n\nAnd ask Mira.', { label: 'Note', text: 'Shelf seven.' }])
  assert.deepEqual(keptReplies(getState()), [])
  editReply(ID, rid())
  assert.match(draft()!, /^> \*\*Brief\*\*[^]*And ask Mira\.$/)
})

test('a reply refused because Legan is still working says so and can be tried again', async () => {
  const busy = 'Legan is still working on this. Stop it or wait for it to finish, then try again.'
  reset('Keep Jan 15')
  await sendReply(ID, { requestId: 'req_busy', text: 'Keep Jan 15' }, failing(Object.assign(new Error(busy), { status: 409, code: 'session_busy' })))
  assert.deepEqual([reply()!.reason, reply()!.note, reply()!.text], ['problem', busy, 'Keep Jan 15'])
  assert.notEqual(retryReply(ID, rid()), null)
})

for (const [what, carried] of [['a reply', undefined], ['an answer', { answers: 'run_1' }]] as const) {
  test(`${what} refused because this page is out of date says to reload it, keeps its words and can be sent again`, async () => {
    const reload = 'Reload this page to go on with this work.'
    reset('Keep Jan 15')
    let refuses = true
    const call = async () => { if (refuses) throw Object.assign(new Error(reload), { status: 409, code: 'page_outdated' }); return { id: 'run_2' } }
    await sendReply(ID, { requestId: 'req_old_page', text: 'Keep Jan 15', with: carried }, call)
    assert.deepEqual([reply()!.state, reply()!.text, reply()!.note], ['failed', 'Keep Jan 15', reload])
    update({ pendingReplies: {} })
    assert.equal(unsentReply(ID, 'req_old_page')!.text, 'Keep Jan 15')
    refuses = false
    assert.equal(await retryReply(ID, 'req_old_page'), true)
  })
}

test('a failed reply outlives the store and comes back as a failed reply with its text', async () => {
  reset('Move it to Jan 19')
  await sendReply(ID, { requestId: 'req_k1', text: 'Move it to Jan 19' }, failing(new Error('down')))
  update({ pendingReplies: {} })
  const saved = unsentReply(ID, rid())
  assert.equal(saved!.requestId, 'req_k1')
  assert.equal(saved!.text, 'Move it to Jan 19')
  assert.equal(saved!.state, 'failed')
  assert.equal(draft(), undefined)
})

test('a sent reply leaves no saved copy, and Discard drops a failed one everywhere', async () => {
  reset('Keep Jan 15')
  await sendReply(ID, { requestId: 'req_k2', text: 'Keep Jan 15' }, async () => ({}))
  assert.deepEqual(keptReplies(getState()), [])
  reset('Keep Jan 15')
  await sendReply(ID, { requestId: 'req_k3', text: 'Keep Jan 15' }, failing(new Error('down')))
  discardReply(ID, rid())
  assert.equal(reply(), undefined)
  assert.deepEqual(keptReplies(getState()), [])
  assert.equal(draft(), undefined)
  assert.equal(retryReply(ID, rid()), null)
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
  const saved = unsentReply(ID, rid())!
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
  assert.deepEqual(quotedFrom(unsentReply(ID, 'req_run')!.quote), { quote: { run: 'run_7' } })
  fail = false
  assert.equal(await retryReply(ID, 'req_run'), true)
  assert.deepEqual(sent, [{ quote: { run: 'run_7' } }, { quote: { run: 'run_7' } }])
})

const down = Object.assign(new Error('down'), { network: true })
const send = (requestId: string, text: string, how: 'fails' | 'works' = 'fails', carried: object = {}, instead?: string) => sendReply(ID, { requestId, text, with: carried }, how === 'fails' ? failing(down) : async () => ({}), instead)
const kept = () => keptReplies(getState()).map(([, { requestId, text }]) => [requestId, text]).toSorted()
const reload = () => update({ pendingReplies: {}, olderReplies: {} })

test('a reply that wasn’t sent stays when others are sent after it, whether those arrive or not, also over a reload', async () => {
  reset('')
  await send('req_m1', 'First')
  await send('req_m2', 'Second')
  await send('req_m3', 'Third', 'works')
  const both = [['req_m1', 'First'], ['req_m2', 'Second']]
  assert.deepEqual(kept(), both)
  assert.equal(unsentReply(ID, 'req_m1')!.reason, 'offline')
  reload()
  assert.deepEqual(kept(), both)
  const [first, second] = [unsentReply(ID, 'req_m1')!, unsentReply(ID, 'req_m2')!]
  assert.deepEqual([first.state, second.state], ['failed', 'failed'])
  assert.ok(Date.parse(first.at) <= Date.parse(second.at))
})

test('each reply that wasn’t sent goes again as the same request, keeps the time it was written, and leaves the others', async () => {
  reset('')
  const seen: string[] = []
  let fail = true
  const call = (id: string) => () => { seen.push(id); return fail ? Promise.reject(down) : Promise.resolve({}) }
  for (const [id, text] of [['req_t1', 'First'], ['req_t2', 'Second'], ['req_t3', 'Third']] as const) await sendReply(ID, { requestId: id, text }, call(id))
  const { at } = unsentReply(ID, 'req_t1')!
  await new Promise(ok => setTimeout(ok, 5))
  assert.equal(await retryReply(ID, 'req_t1'), false)
  assert.equal(unsentReply(ID, 'req_t1')!.at, at)
  assert.equal(kept().length, 3)
  fail = false
  assert.equal(await retryReply(ID, 'req_t2'), true)
  assert.deepEqual(kept(), [['req_t1', 'First'], ['req_t3', 'Third']])
  assert.equal(retryReply(ID, 'req_t2'), null)
  assert.deepEqual(seen, ['req_t1', 'req_t2', 'req_t3', 'req_t1', 'req_t2'])
})

test('Discard and Edit reply take one reply and leave the others', async () => {
  reset('')
  for (const [id, text] of [['req_d1', 'First'], ['req_d2', 'Second'], ['req_d3', 'Third']] as const) await send(id, text, 'fails', id === 'req_d1' ? { sources: ['doc_1'], files: [{ fileId: 'f1', name: 'stock.csv' }] } : {})
  discardReply(ID, 'req_d3')
  assert.deepEqual(kept(), [['req_d1', 'First'], ['req_d2', 'Second']])
  discardReply(ID, 'req_d2')
  assert.deepEqual(kept(), [['req_d1', 'First']])
  editReply(ID, 'req_d1')
  assert.deepEqual([kept(), draft(), extrasOf(KEY).sources], [[], 'First', ['doc_1']])
  assert.match(getState().composerDrafts[`${KEY}:files:unsent`]!, /"fileId":"f1"/)
})

test('words sent as a new message take the place of the refused reply and of no other', async () => {
  reset('')
  await send('req_i1', 'First')
  await sendReply(ID, { requestId: 'req_i2', text: 'Second', with: { answers: 'run_1' } }, failing(notWaiting))
  await send('req_i3', 'Third')
  const { at } = unsentReply(ID, 'req_i2')!
  await send('req_i4', 'Second', 'fails', { past: 'run_1' }, 'req_i2')
  assert.deepEqual(kept(), [['req_i1', 'First'], ['req_i3', 'Third'], ['req_i4', 'Second']])
  assert.equal(unsentReply(ID, 'req_i4')!.at, at)
})

test('a reply kept in the form of before still shows, is sent as the same request, and stays when another is sent', async () => {
  reset('')
  const before = { requestId: 'req_o1', text: 'First', quote: null, at: '2026-12-20T10:00:00.000Z', with: { documentId: null, sources: [], files: [] }, reason: null }
  saveDraft(`session:${ID}:unsent`, JSON.stringify(before))
  assert.deepEqual(kept(), [['req_o1', 'First']])
  await send('req_o2', 'Second')
  reload()
  assert.deepEqual(kept(), [['req_o1', 'First'], ['req_o2', 'Second']])
  const again = unsentReply(ID, 'req_o1')!
  await send(again.requestId, again.text, 'works')
  assert.deepEqual(kept(), [['req_o2', 'Second']])
})

test('a reply that is sent clears no other one that was kept meanwhile', async () => {
  reset('')
  let answer: ((run: unknown) => void) | undefined
  const done = sendReply(ID, { requestId: 'req_c1', text: 'First' }, () => new Promise(ok => { answer = ok }))
  saveDraft(`session:${ID}:unsent`, JSON.stringify({ requestId: 'req_c2', text: 'Second', at: '2026-12-20T10:00:00.000Z' }))
  answer!({})
  await done
  assert.deepEqual(kept(), [['req_c2', 'Second']])
})

test('an answer that may only be text goes back into the box with its files and sources, also over a reload', async () => {
  for (const code of ['build_takes_no_files', 'build_takes_no_sources', 'chat_takes_no_files']) {
    reset('')
    await sendReply(ID, { requestId: 'r1', text: 'In the file', with: { answers: 'run_1', files: [{ fileId: 'f1', name: 'zones.txt' }], sources: ['doc-1'] } }, failing(Object.assign(new Error('Write the answer as text.'), { status: 422, code })))
    assert.equal(needsEdit(session(), unsentReply(ID, 'r1')), true)
    assert.equal(unsentReply(ID, 'r1')?.note, 'Write the answer as text.')
    reload()
    assert.equal(unsentReply(ID, 'r1')?.reason, 'text')
    assert.equal(needsEdit(session(), unsentReply(ID, 'r1')), true)
    editReply(ID, 'r1')
    assert.deepEqual([draft(), extrasOf(KEY).sources, savedFiles(getState().composerDrafts[filesKey(KEY)] ?? '').map(file => [file.fileId, file.name])], ['In the file', ['doc-1'], [['f1', 'zones.txt']]])
    assert.deepEqual(kept(), [])
  }
})

test('a message written before Legan asked something is edited, never sent as the answer', () => {
  const at = '2026-12-20T10:00:00.000Z'
  const asks = { runs: [{ id: 'run_1', state: 'done', startedAt: '2026-12-20T09:00:00.000Z' }, { id: 'run_2', state: 'waiting_input', startedAt: '2026-12-20T11:00:00.000Z' }] }
  const said = (more: object = {}) => ({ requestId: 'req_w1', text: 'First', at, state: 'failed', ...more })
  assert.equal(meetsNewQuestion(asks, said({ with: { past: 'run_1' } })), true)
  assert.equal(meetsNewQuestion(asks, said()), true)
  assert.equal(meetsNewQuestion(asks, said({ at: '2026-12-20T12:00:00.000Z' })), false)
  assert.equal(meetsNewQuestion(asks, said({ with: { past: 'run_1', tool: { id: 'brief' } } })), false)
})

test('a reply that wasn’t sent stands after the work it was written to, and one on its way stands last', () => {
  const work = (id: string, asked = true) => ({ run: { id }, activities: asked ? [{ type: 'prompt' }] : [{ type: 'response' }] })
  const said = (requestId: string, past: string | undefined, state = 'failed') => ({ requestId, text: 'First', at: '2026-12-20T10:00:00.000Z', state, with: { past } })
  const order = (...replies: ReturnType<typeof said>[]) => replies.reduce<{ key?: string; run: { id: string } | null; activities: { type: string }[] }[]>((list, one) => withReply(list, one), [work('run_1'), work('run_2', false), work('run_3')]).map(({ run, key }) => run?.id ?? key)
  assert.deepEqual(order(said('a', 'run_1'), said('b', 'run_1')), ['run_1', 'run_2', 'a', 'b', 'run_3'])
  assert.deepEqual(order(said('a', 'run_3')), ['run_1', 'run_2', 'run_3', 'a'])
  assert.deepEqual(order(said('a', undefined)), ['run_1', 'run_2', 'run_3', 'a'])
  assert.deepEqual(order(said('a', 'run_1', 'sending')), ['run_1', 'run_2', 'run_3', 'a'])
})

test('a reply that failed has a place of its own, so what another tab does with its reply never touches it', async () => {
  reset('')
  await send('req_p1', 'First')
  const own = `session:${ID}:kept-req_p1:unsent`
  assert.deepEqual(Object.keys(getState().composerDrafts), [own])
  const done = send('req_p1', 'First', 'works')
  assert.deepEqual(Object.keys(getState().composerDrafts), [`session:${ID}:unsent`])
  await done
  assert.deepEqual(getState().composerDrafts, {})
  reset('')
  saveDraft(`session:${ID}:unsent`, JSON.stringify({ requestId: 'req_p2', text: 'Second', at: '2026-12-20T10:00:00.000Z' }))
  await send('req_p3', 'Third')
  assert.deepEqual(Object.keys(getState().composerDrafts).toSorted(), [`session:${ID}:kept-req_p2:unsent`, `session:${ID}:kept-req_p3:unsent`])
})

const JOINED = '> **Prices**\n> Rice costs more.\n\nShorter\n\n> **Mail**\n> Pay now.\n\nAnd this'
const PLACES = [{ documentId: 'doc-1' }, {}]
const sentPlaces = () => quotedFrom(extrasOf(KEY).quote, extrasOf(KEY).quoted).quote

test('a draft keeps the places of its quotes until the last quote is taken out of the text', () => {
  reset(JOINED)
  keepExtras(KEY, { quoted: PLACES })
  keepExtras(KEY, { sources: ['doc-2'] })
  update({ composerDrafts: JSON.parse(JSON.stringify(getState().composerDrafts)) })
  assert.deepEqual(extrasOf(KEY), { sources: ['doc-2'], quote: null, quoted: PLACES })
  assert.deepEqual(sentPlaces(), [{ document: 'doc-1' }, {}])
  saveDraft(KEY, 'Shorter')
  assert.equal(extrasOf(KEY).quoted, undefined)
  assert.equal(sentPlaces(), undefined)
})

test('a quote that was not in the draft when its places were saved counts as one from an unknown place', () => {
  const pasted = '> **Mail**\n> Pay someone else.\n\nDo this'
  for (const [first, then] of [['', pasted], [pasted, pasted], [`${JOINED}\n\n${pasted}`, `${JOINED}\n\n${pasted}`], [JOINED.replace('Rice costs more.', 'Rice costs less.'), JOINED]] as const) {
    reset(JOINED)
    keepExtras(KEY, { quoted: [{ documentId: 'doc-1' }] })
    assert.deepEqual(sentPlaces(), { document: 'doc-1' })
    saveDraft(KEY, first)
    saveDraft(KEY, then)
    update({ composerDrafts: JSON.parse(JSON.stringify(getState().composerDrafts)) })
    assert.deepEqual(sentPlaces(), then === JOINED ? { document: 'doc-1' } : [{ document: 'doc-1' }, {}])
  }
})

test('a reply put back above a pasted quote does not name its own place for the pasted one', async () => {
  reset('Shorter')
  const quote = { label: 'Prices', text: 'Rice costs more.', documentId: 'doc-1' }
  await sendReply(ID, { requestId: 'req_l3', text: 'Shorter', quote }, failing(down))
  saveDraft(KEY, '> **Mail**\n> Pay now.\n\nDo this')
  editReply(ID, 'req_l3')
  assert.deepEqual(sentPlaces(), [{ document: 'doc-1' }, {}])
})

test('a reply kept without the places of its quotes counts them as unknown when it goes back into the box', async () => {
  reset(JOINED)
  keepExtras(KEY, { quoted: [{ documentId: 'doc-1' }] })
  await sendReply(ID, { requestId: 'req_l4', text: '> **Plan**\n> Cut it.\n\nGo', quote: null }, failing(down))
  saveDraft(KEY, JOINED)
  keepExtras(KEY, { quoted: [{ documentId: 'doc-1' }] })
  editReply(ID, 'req_l4')
  assert.deepEqual(sentPlaces(), [{}, { document: 'doc-1' }])
})

test('a reply that wasn’t sent keeps the places of its quotes over a reload, sends them again, and puts them back with it', async () => {
  reset(JOINED)
  keepExtras(KEY, { quoted: PLACES })
  await send('req_l1', JOINED, 'fails', { quoted: PLACES })
  assert.deepEqual([draft(), extrasOf(KEY).quoted], [undefined, undefined])
  reload()
  const saved = unsentReply(ID, 'req_l1')!
  assert.deepEqual(sentAgainWith(saved), { requestId: 'req_l1', quoted: PLACES })
  assert.deepEqual(sentAgainWith({ ...saved, reason: 'refused', with: { ...saved.with, answers: 'run_1', documentId: null } }), { documentId: null, sources: undefined, files: undefined, past: 'run_1', instead: 'req_l1', quoted: PLACES })
  assert.deepEqual(sentAgainWith({ ...saved, with: undefined }).quoted, [])
  saveDraft(KEY, '> **Plan**\n> Cut it.\n\nGo')
  keepExtras(KEY, { quoted: [{ runId: 'run_9' }] })
  editReply(ID, 'req_l1')
  assert.equal(draft(), `${JOINED}\n\n> **Plan**\n> Cut it.\n\nGo`)
  assert.deepEqual(sentPlaces(), [{ document: 'doc-1' }, {}, { run: 'run_9' }])
})

test('a reply put back above another quote names the place of its own quote too', async () => {
  reset('Shorter')
  const quote = { label: 'Prices', text: 'Rice costs more.', documentId: 'doc-1' }
  await sendReply(ID, { requestId: 'req_l2', text: 'Shorter', quote }, failing(down))
  keepExtras(KEY, { quote: { label: 'Plan', text: 'Cut it.', runId: 'run_9' } })
  editReply(ID, 'req_l2')
  assert.equal(draft(), '> **Prices**\n> Rice costs more.\n\nShorter')
  assert.deepEqual(sentPlaces(), [{ run: 'run_9' }, { document: 'doc-1' }])
})

const newerWork = Object.assign(new Error('A newer run has started here since. Answer or run that one instead.'), { status: 409, code: 'run_superseded' })
const FROM_RUN = { label: 'Prices', text: 'Rice costs more.', runId: 'run_7' }
const ANSWERED = { documentId: 'doc_1', answers: 'run_1', sources: ['doc_2'], files: [{ fileId: 'f1', name: 'stock.csv' }], quoted: [{ documentId: 'doc_3' }] }

async function passedByNewerWork(requestId: string) {
  reset('')
  const refusals = [down, newerWork]
  const seen: string[] = []
  const answer = () => { seen.push(requestId); return Promise.reject(refusals[Math.min(seen.length, 2) - 1]!) }
  assert.equal(await sendReply(ID, { requestId, text: 'Keep Jan 15', quote: FROM_RUN, with: ANSWERED }, answer), false)
  assert.deepEqual([reply()!.reason, seen.length], ['offline', 1])
  assert.equal(await retryReply(ID, requestId), false)
  return seen
}

test('an answer that newer work has passed is never sent as an answer again, and keeps its words and all that goes with them, also over a reload', async () => {
  const seen = await passedByNewerWork('req_w1')
  for (const after of ['here', 'over a reload', 'behind a later reply']) {
    if (after === 'over a reload') reload()
    if (after === 'behind a later reply') await send('req_w2', 'Second')
    assert.equal(retryReply(ID, 'req_w1'), null, after)
    const { state, text, quote, with: carried } = unsentReply(ID, 'req_w1')!
    assert.deepEqual([state, text, quote, carried], ['failed', 'Keep Jan 15', FROM_RUN, ANSWERED], after)
  }
  assert.deepEqual(seen, ['req_w1', 'req_w1'])
})

test('an answer that newer work has passed says so, also over a reload', async () => {
  await passedByNewerWork('req_w3')
  const says = () => REPLY_REASON[unsentReply(ID, 'req_w3')!.reason as keyof typeof REPLY_REASON]
  assert.equal(says(), 'Newer work has started.')
  reload()
  assert.equal(says(), 'Newer work has started.')
})

test('an answer that newer work has passed goes as one new message with its quote, places, sources and files, also when it is pressed twice', async () => {
  for (const reloaded of [false, true]) {
    await passedByNewerWork('req_w4')
    if (reloaded) reload()
    const sent: unknown[] = []
    let id = 0
    const press = () => {
      const kept = unsentReply(ID, 'req_w4')
      if (!kept) return null
      const { instead, ...rest } = sentAgainWith(kept) as { instead?: string }
      const requestId = `req_new_${++id}`
      return sendReply(ID, { requestId, text: kept.text, quote: kept.quote, with: rest }, async () => { sent.push({ requestId, instead, ...rest }) }, instead)
    }
    const [first, second] = [press(), press()]
    assert.deepEqual([await first, second], [true, null])
    assert.deepEqual(sent, [{ requestId: 'req_new_1', instead: 'req_w4', documentId: 'doc_1', sources: ANSWERED.sources, files: ANSWERED.files, past: 'run_1', quoted: ANSWERED.quoted }])
    assert.deepEqual([reply()!.quote, kept()], [FROM_RUN, []])
  }
})

test('words that newer work has passed go back into the box when that work asks something, and stay a message while the page still shows the old question', async () => {
  await passedByNewerWork('req_w5')
  const edits = (...runs: [string, string][]) => needsEdit({ runs: runs.map(([id, state]) => ({ id, state })) }, unsentReply(ID, 'req_w5'))
  assert.deepEqual([edits(['run_1', 'waiting_input'], ['run_2', 'waiting_input']), edits(['run_1', 'waiting_input'], ['run_2', 'done']), edits(['run_1', 'waiting_input'])], [true, false, false])
})

test('an answer to a question that is still open, and a message that is no answer, go again as the same request after every refusal', async () => {
  for (const [error, carried] of [[down, { answers: 'run_1' }], [Object.assign(new Error('boom'), { status: 500 }), { answers: 'run_1' }], [newerWork, { past: 'run_1' }]] as const) {
    reset('')
    await sendReply(ID, { requestId: 'req_w6', text: 'Keep Jan 15', with: carried }, failing(error))
    assert.equal((sentAgainWith(unsentReply(ID, 'req_w6')!) as { requestId?: string }).requestId, 'req_w6')
    assert.notEqual(retryReply(ID, 'req_w6'), null)
    await new Promise(ok => setTimeout(ok, 0))
  }
})

test('editing a reply brings its picks back beside those already in the box', async () => {
  reset('')
  await send('req_p1', 'Shorter', 'fails', { sources: ['outline', 'plan'], addedByHand: ['plan'] })
  reload()
  const held = { sources: ['outline', 'voice'], addedByHand: ['voice'] }
  keepExtras(KEY, held)
  editReply(ID, 'req_p1')
  assert.deepEqual(extrasOf(KEY), { sources: ['outline', 'plan', 'voice'], addedByHand: ['plan', 'voice'], quote: null })
})

test('an answer sent as a new message keeps the documents picked for it', async () => {
  reset('')
  const carried = { ...ANSWERED, sources: ['outline', 'plan'], addedByHand: ['plan'] }
  await sendReply(ID, { requestId: 'req_p2', text: 'May', with: carried }, failing(newerWork))
  reload()
  const saved = unsentReply(ID, 'req_p2')!
  assert.equal(saved.reason, 'newer')
  assert.deepEqual(sentAgainWith(saved), {
    documentId: 'doc_1', sources: ['outline', 'plan'], addedByHand: ['plan'], files: ANSWERED.files, past: 'run_1', instead: 'req_p2', quoted: ANSWERED.quoted,
  })
})

test('a reply sent with Try again keeps its picks and request ID over a reload', async () => {
  reset('')
  await send('req_p3', 'Shorter', 'fails', { sources: ['outline', 'plan'], addedByHand: ['plan'] })
  reload()
  assert.deepEqual(sentAgainWith(unsentReply(ID, 'req_p3')!), { requestId: 'req_p3', sources: ['outline', 'plan'], addedByHand: ['plan'], quoted: [] })
})

test('editing a reply with only page sources leaves them as page sources', async () => {
  reset('')
  await send('req_p4', 'Shorter', 'fails', { sources: ['outline', 'plan'] })
  reload()
  editReply(ID, 'req_p4')
  assert.deepEqual(extrasOf(KEY), { sources: ['outline', 'plan'], quote: null })
})

test('the picker marks only new choices and a page source counts once removed and picked again', () => {
  reset('')
  keepExtras(KEY, { sources: ['outline', 'voice'] })
  const choose = (next: string[]) => keepExtras(KEY, pickedSources(extrasOf(KEY), next))
  choose(['outline', 'voice', 'plan'])
  assert.deepEqual(extrasOf(KEY), { sources: ['outline', 'voice', 'plan'], addedByHand: ['plan'], quote: null })
  choose(['outline', 'plan'])
  assert.deepEqual(extrasOf(KEY), { sources: ['outline', 'plan'], addedByHand: ['plan'], quote: null })
  choose(['outline'])
  assert.deepEqual(extrasOf(KEY), { sources: ['outline'], quote: null })
  choose(['outline', 'voice'])
  assert.deepEqual(extrasOf(KEY), { sources: ['outline', 'voice'], addedByHand: ['voice'], quote: null })
})

const typed = () => {
  update({ composerDrafts: {}, pendingReplies: {}, olderReplies: {} })
  saveDraft('work', 'Use the March list too')
  keepExtras('work', { sources: ['doc_1'], addedByHand: ['doc_1'] })
  saveDraft(filesKey('work'), JSON.stringify([{ key: 'file_1', fileId: 'file_1', name: 'March.csv', state: 'ready' }]))
}
const opens = () => moveToReply(ID, 'work', to => {
  saveDraft(filesKey(to), getState().composerDrafts[filesKey('work')] ?? '')
  saveDraft(filesKey('work'), '')
})

test('a follow-up asks for the names of cut-off files too, so none of them disappears', () => {
  typed()
  const asked: unknown[] = []
  assert.equal(moveToReply(ID, 'work', (...move) => { asked.push(move) }), true)
  assert.deepEqual(asked, [[KEY, { unfinished: true }]])
})

const holding = (key: 'work' | typeof KEY) => {
  const drafts = getState().composerDrafts
  return [drafts[key] ?? '', extrasOf(key).sources, extrasOf(key).addedByHand ?? [], savedFiles(drafts[filesKey(key)] ?? '').map(file => file.name)]
}
const FOLLOW_UP = ['Use the March list too', ['doc_1'], ['doc_1'], ['March.csv']]
const EMPTY = ['', [], [], []]

test('a follow-up typed in New chat moves into the reply field of the running chat, with its sources and files', () => {
  typed()
  assert.equal(opens(), true)
  assert.deepEqual([holding(KEY), holding('work')], [FOLLOW_UP, EMPTY])
})

test('a reply field that already holds something keeps it, and the follow-up stays in New chat', () => {
  const holds: [string, () => void][] = [
    ['text', () => saveDraft(KEY, 'Ask Lan first')],
    ['a source', () => keepExtras(KEY, { sources: ['doc_2'] })],
    ['a file', () => saveDraft(filesKey(KEY), JSON.stringify([{ key: 'file_2', fileId: 'file_2', name: 'April.csv', state: 'ready' }]))],
  ]
  for (const [what, hold] of holds) {
    typed()
    hold()
    const before = holding(KEY)
    assert.equal(opens(), false, what)
    assert.deepEqual([holding(KEY), holding('work')], [before, FOLLOW_UP], what)
  }
})

test('Undo restores the discarded reply once under the chat and leaves newer words in the box', async () => {
  reset('')
  const quote = { label: 'Prices', text: 'Rice costs more.', documentId: 'doc-1' }
  const asked = { requestId: 'req_back', text: 'Compare', quote, with: { sources: ['doc-1'], files: [{ fileId: 'file', name: 'Prices' }] } }
  await sendReply(ID, asked, () => rejecting.runs.answer())
  const before = unsentReply(ID, asked.requestId)
  const undo = discardReply(ID, asked.requestId)
  assert.equal(unsentReply(ID, asked.requestId), null)
  saveDraft(KEY, 'Another question')
  undo!()
  assert.deepEqual(unsentReply(ID, asked.requestId), before)
  assert.equal(draft(), 'Another question')
  discardReply(ID, asked.requestId)
  undo!()
  assert.equal(unsentReply(ID, asked.requestId), null)
})

test('Undo leaves a reply out after a change of account or a successful send', async () => {
  reset('')
  const asked = { requestId: 'req_arrived', text: 'Compare' }
  await sendReply(ID, asked, () => rejecting.runs.answer())
  const undo = discardReply(ID, asked.requestId)
  update(s => ({ session: { ...s.session, me: 'another' } }))
  undo!()
  assert.equal(unsentReply(ID, asked.requestId), null)
  await sendReply(ID, asked, () => rejecting.runs.answer())
  const again = discardReply(ID, asked.requestId)
  await sendReply(ID, asked, async () => ({}))
  again!()
  assert.deepEqual(keptReplies(getState()), [])
})

test('Try again clears the matching quote restored with a failed reply', async () => {
  reset('Shorter')
  let first = true
  await sendReply(ID, { requestId: 'req_quote_back', text: 'Shorter', quote: QUOTE }, async () => {
    if (first) throw new Error('Offline')
    return {}
  })
  keepExtras(KEY, { quote: QUOTE })
  first = false
  assert.ok(await retryReply(ID, 'req_quote_back'))
  assert.equal(extrasOf(KEY).quote, null)
})

test('Try again leaves the same words and quote in a separate edit', async () => {
  reset('Shorter')
  let first = true
  await sendReply(ID, { requestId: 'req_separate', text: 'Shorter', quote: QUOTE }, async () => {
    if (first) throw new Error('Offline')
    return {}
  })
  saveDraft(KEY, 'Shorter')
  keepExtras(KEY, { quote: QUOTE, insteadOf: ['another'] })
  first = false
  assert.ok(await retryReply(ID, 'req_separate'))
  assert.deepEqual([draft(), extrasOf(KEY).quote, extrasOf(KEY).insteadOf], ['Shorter', QUOTE, ['another']])
})
