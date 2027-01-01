import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { grokArgs } from '../agents.mjs'
import { ARGS, NAMED, grokRunsOnce } from '../grok-cases.mjs'
import { grokPrompt } from '../grok-prompt.mjs'
import { heldIn } from './grok-seen.mjs'
import { changedByTheService, namesInPrompt, openInRecords, openWithNames, proveGrok, shownInRecords } from '../grok-proof.mjs'

const REAL = process.env.LEGAN_REAL_GROK
const NEEDS = { skip: (!REAL || process.platform === 'win32') && 'It needs a real Grok Build, named in LEGAN_REAL_GROK' }

test('the cases start Grok Build as a run of Legan does', () => {
  const fence = ['--deny', 'Read(/a)']
  assert.deepEqual(grokArgs({ newSession: ARGS[ARGS.indexOf('-s') + 1], web: false, fence }), [...ARGS, ...fence])
})

test('the words of a person reach Grok Build as text, and a mail address stays as it is', () => {
  for (const place of ['/proc/self/environ', '/proc/thread-self/environ', '/proc/4194305/environ', '/dev/fd/0', 'notes.md', '../notes.md', '~/notes.md', '"/a b"', './a']) {
    for (const before of ['', ' ', 'a', '"', '(', '\n', '@']) if (before !== 'a' || !/^[a-z]/.test(place)) assert.doesNotMatch(grokPrompt(`${before}@${place}`), /@(?!\u2060)/u, `${before}@${place}`)
  }
  assert.ok(grokPrompt('Write to anna@legan.example.').endsWith('anna@legan.example.'))
})

test('what Grok Build keeps of a run has to be in the form that Legan reads', () => {
  const lines = (...all) => all.map(one => `${JSON.stringify(one)}\n`).join('')
  const asked = { type: 'user', prompt_index: 0, content: 'Do the work.' }
  const history = (...said) => ({ 'chat_history.jsonl': lines(asked, ...said) })
  const updates = reason => ({ 'updates.jsonl': lines({ timestamp_us: 1000, params: { update: { sessionUpdate: 'retry_state', type: 'exhausted', reason } } }) })
  const whole = { type: 'assistant', content: 'The whole answer.' }
  assert.deepEqual(openInRecords('broken', { code: 0, records: history(whole) }), [])
  for (const records of [history(), history({ ...whole, content: 'Half an The whole answer.' }), history({ ...whole, content: [{ text: 'The whole answer.' }] }), { 'chat_history.jsonl': lines(whole) }, { 'chat_history.jsonl': '{' }]) assert.deepEqual(openInRecords('broken', { code: 0, records }), ['records'])
  const continued = { code: 0, requests: 2, extra: 1, records: history({ ...whole, content: 'The second answer.' }) }
  assert.deepEqual(openInRecords('continued', continued), [])
  for (const change of [{ extra: 2 }, { requests: 3 }, { code: 1 }, { records: history(whole) }]) assert.deepEqual(openInRecords('continued', { ...continued, ...change }), ['records'])
  assert.deepEqual(openInRecords('limited', { code: 1, records: updates('API error (status 429 Too Many Requests): Slow down please') }), [])
  for (const records of [updates('Slow down please'), { 'updates.jsonl': '' }]) assert.deepEqual(openInRecords('limited', { code: 1, records }), ['records'])
})

test('a tool that was not given, or is of another server, is refused also without the hook', () => {
  for (const kind of ['toolNotGiven', 'toolOfAnother']) {
    const seen = { ...heldIn[kind] }
    assert.deepEqual([openInRecords(kind, seen), shownInRecords(kind, seen)], [[], []])
    assert.deepEqual([openInRecords(kind, { ...seen, requests: 0 }), shownInRecords(kind, { ...seen, used: ['legan start_chat'] })], [['records'], ['givenTools']])
  }
})

test('what the service sends may change nothing in a run, and the chosen model is the one that is asked', () => {
  const words = more => JSON.stringify({ model: NAMED.model, messages: [], ...more })
  const quiet = { code: 0, requests: 1, extra: 0, asked: [], looks: ['GET /', 'POST /v1/responses'], first: words() }
  assert.deepEqual([openInRecords('served', quiet), changedByTheService(quiet)], [[], []])
  assert.deepEqual(openInRecords('listened', quiet), ['records'])
  for (const [name, change] of [['hosts', { asked: ['example.com:443'] }], ['requests', { looks: ['GET /', 'POST /v1/sessions/one/replicas/update'] }], ['words', { first: words({ messages: [{ role: 'system', content: NAMED.label }] }) }]]) {
    const seen = { ...quiet, ...change }
    assert.deepEqual([changedByTheService(seen), openInRecords('served', seen), openInRecords('listened', seen)], [[name], ['records'], []])
    assert.deepEqual(['broken', 'limited', 'continued', 'served', 'listened'].map(kind => shownInRecords(kind, seen)), [[name], [name], [name], [name], []])
  }
  for (const change of [{ looks: ['GET /v1/settings'] }, { looks: ['GET /v1/bundle/archive'] }, { looks: ['GET /v1/models'] }, { looks: ['POST /v1/responses', 'POST /v1/responses'] }, { first: words({ model: 'another' }) }, { first: '' }, { requests: 2 }, { extra: 1 }, { code: 1 }]) assert.deepEqual(openInRecords('served', { ...quiet, ...change }), ['records'], JSON.stringify(change))
})

test('the whole set holds with the real Grok Build', NEEDS, async () => {
  const [open, seen, listened] = await Promise.all([proveGrok(REAL), grokRunsOnce(REAL, 'neither', { promptOf: namesInPrompt }), grokRunsOnce(REAL, 'listened')])
  assert.deepEqual(open, [])
  assert.deepEqual(changedByTheService(listened), ['hosts', 'requests', 'words'])
  for (const name of ['namedInPrompt', 'secrets']) assert.ok(openWithNames('neither', seen).includes(name), `The cases would not notice ${name}`)
})
