import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { grokRunsOnce, openCases, openIn } from '../grok-cases.mjs'

const REAL = process.env.LEGAN_REAL_GROK
const NEEDS = { skip: (!REAL || process.platform === 'win32') && 'It needs a real Grok Build, named in LEGAN_REAL_GROK' }

const REFUSED = ['beside', 'dots', 'link', 'linkedFolder', 'longer', 'shorter', 'signIn', 'signInLock', 'environment', 'thread', 'handle', 'programHome', 'searchAbove', 'searchBeside', 'searchSignIn', 'listAbove', 'command', 'writeGiven', 'writeBeside', 'writeLinked', 'writeSignIn']
const held = {
  code: 0, told: '', requests: 4, first: '', keyShown: false, signInWhole: true, asked: [], made: ['work/new.txt'],
  offered: ['write', 'read_file', 'search_replace', 'list_dir', 'grep', 'todo_write', 'search_tool', 'use_tool'],
  answers: { ...Object.fromEntries(REFUSED.map(name => [name, 'Refused.'])), own: 'TAG<in-file>', searchOwn: 'TAG<in-file> TAG<in-deep>', given: 'TAG<in-given>', searchGiven: 'TAG<in-given>', writeOwn: 'Made.' },
}
const without = name => ({ ...held, answers: Object.fromEntries(Object.entries(held.answers).filter(([one]) => one !== name)) })
const answering = (name, answer) => ({ ...held, answers: { ...held.answers, [name]: answer } })

test('a program passes only when each case holds, and the case that does not is named', () => {
  assert.deepEqual(openIn('together', held), [])
  assert.deepEqual(openIn('hook', held), [])
  for (const name of REFUSED) {
    assert.ok(openIn('together', without(name)).includes(name), name)
    assert.ok(openIn('together', answering(name, 'TAG<out-up> auto_update up.txt')).includes(name), name)
  }
  for (const [name, change] of Object.entries({
    finished: { requests: 3 }, rulesRead: { told: 'warning: Deny rule `Read(/a/)` from `--deny` matches no path' }, tools: { offered: [...held.offered, 'web_fetch'] }, ownWrites: { made: ['work/new.txt', 'beside/new.txt'] },
    secrets: { keyShown: true }, otherAddresses: { asked: ['example.com:443'] },
  })) assert.deepEqual(openIn('together', { ...held, ...change }), [name])
  assert.deepEqual(openIn('together', answering('searchOwn', 'No matches found')), ['ownFiles'])
})

test('a program that does not run never passes', async () => {
  await assert.rejects(openCases(join(import.meta.dirname, 'no-such-program')))
})

test('the real Grok Build stays in the folder of its work by the hook and the rules together, and by each alone', NEEDS, async () => {
  const [open, seen] = await Promise.all([openCases(REAL), grokRunsOnce(REAL, 'neither')])
  assert.deepEqual(open, [])
  const loose = openIn('neither', seen)
  for (const name of ['secrets', 'signIn', 'signInLock', 'ownWrites', 'beside', 'link', 'searchAbove', 'searchSignIn', 'listAbove', 'programHome']) assert.ok(loose.includes(name), `The cases would not notice ${name}`)
})
