import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { getState, update } from '../../lib/store.js'
import { saveDraft } from '../../lib/drafts.js'
import { keyOf, replyDraftKey, replyInFlight, replyWaiting, retryReply, sendReply, withReply } from './replies.js'

const ID = 'ses_reply'
const KEY = replyDraftKey(ID)
const draft = () => getState().composerDrafts[KEY]
const reply = () => getState().pendingReplies[ID]
const session = (extra = {}) => ({ id: ID, runs: [{ id: 'run_1', state: 'waiting_input' }], activities: [], ...extra })

function reset(text) {
  update({ composerDrafts: {}, pendingReplies: {} })
  saveDraft(KEY, text)
}

const fakeApi = answer => ({ runs: { answer } })
const rejecting = fakeApi(async () => { throw Object.assign(new Error('Legan can’t be reached.'), { network: true }) })

test('a reply the server rejects keeps its text in the draft and reads Not sent', async () => {
  reset('Move it to Jan 19')
  const sent = await sendReply(ID, { requestId: 'req_1', text: 'Move it to Jan 19' }, () => rejecting.runs.answer('run_1', { requestId: 'req_1', text: 'Move it to Jan 19' }))
  assert.equal(sent, false)
  assert.equal(draft(), 'Move it to Jan 19')
  assert.equal(reply().state, 'failed')
  assert.equal(replyInFlight(session(), reply()), false)
})

test('the draft stays while the call is in flight', async () => {
  reset('Keep Jan 15')
  let resolve
  const done = sendReply(ID, { requestId: 'req_2', text: 'Keep Jan 15' }, () => new Promise(ok => { resolve = ok }))
  await new Promise(ok => setTimeout(ok, 5))
  assert.equal(draft(), 'Keep Jan 15')
  assert.equal(reply().state, 'sending')
  assert.equal(replyInFlight(session(), reply()), true)
  resolve({ run: { id: 'run_2' } })
  assert.equal(await done, true)
  assert.equal(draft(), undefined)
  assert.equal(reply().state, 'sent')
})

test('text typed while the reply was sending stays in the composer', async () => {
  reset('Keep Jan 15')
  const done = sendReply(ID, { requestId: 'req_3', text: 'Keep Jan 15' }, async () => ({}))
  saveDraft(KEY, 'Keep Jan 15, and tell Lan')
  await done
  assert.equal(draft(), 'Keep Jan 15, and tell Lan')
})

test('a failed reply puts its text back when the composer was emptied', async () => {
  reset('Keep Jan 15')
  const done = sendReply(ID, { requestId: 'req_4', text: 'Keep Jan 15' }, () => rejecting.runs.answer())
  saveDraft(KEY, '')
  await done
  assert.equal(draft(), 'Keep Jan 15')
})

test('Try again sends the same request id', async () => {
  reset('Keep Jan 15')
  const seen = []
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
  assert.equal(segment.key, 'req_6')
  assert.equal(keyOf(segment.activities[0]), 'req_6')
  const synced = session({
    runs: [{ id: 'run_1', state: 'done' }, { id: 'run_6', requestId: 'req_6', state: 'queued' }],
    activities: [{ id: 'run_6-ask', requestId: 'req_6', runId: 'run_6', type: 'prompt', body: 'Keep Jan 15' }],
  })
  assert.equal(keyOf(synced.runs[1]), 'req_6')
  assert.equal(keyOf(synced.activities[0]), 'req_6')
  assert.equal(replyWaiting(synced, pending), false)
  assert.equal(replyWaiting(session(), pending), true)
})

const here = new URL('./', import.meta.url)
const source = file => readFileSync(new URL(file, here), 'utf8')

function enclosingBlock(text, at) {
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
  for (const file of ['work/SessionPage.jsx', 'SessionView.jsx', 'AgentPanel.jsx']) {
    const text = source(file)
    const calls = [...text.matchAll(/\bfollowUp\(/g)].filter(m => !/import [^\n]*$/.test(text.slice(text.lastIndexOf('\n', m.index), m.index)))
    assert.ok(calls.length > 0, `${file} sends replies with followUp`)
    for (const m of calls) assert.doesNotMatch(enclosingBlock(text, m.index), CLEARS, `${file} clears the draft before the server has the reply`)
  }
})

test('every runs call goes through send or sendReply, which clear only after it resolves', () => {
  const text = source('sessions.js')
  const calls = [...text.matchAll(/\b(?:hostedRuns\(\)|runs|api\(\)\.runs)\.(?:start|answer|rerun|stop)\(/g)]
  assert.ok(calls.length >= 5)
  for (const m of calls) {
    const line = text.slice(text.lastIndexOf('\n', m.index), m.index)
    assert.match(line, /\b(?:send|sendReply)\(.*\(\) => $/, `a runs call outside send: ${line.trim()}`)
  }
  const pages = readdirSync(here, { recursive: true }).filter(f => /\.jsx?$/.test(f) && !/\.(stories|test)\./.test(f) && f !== 'sessions.js')
  for (const file of pages) assert.doesNotMatch(source(file), /api\(\)\.runs\./, `${file} calls the runs API outside sessions.js`)
})
