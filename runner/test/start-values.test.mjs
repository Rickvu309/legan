import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { claudeArgs } from '../agents.mjs'
import { START_VALUES, otherValue, startValues } from '../start-values.mjs'

const RUN = {
  agent: 'claude', chat: false, closed: true, web: false, tools: null, source: null, hub: null, model: 'haiku', resumeSessionId: 'b5a0c2d4-0000-4000-8000-000000000009', ask: 'fork', folder: 'chat-1',
  signIn: { method: 'claude.ai', fingerprint: 'a'.repeat(64), mark: 'b'.repeat(64) }, id: 'run_1', leaseToken: 'lease', prompt: 'What do you think of this?', inputs: [],
}
const HERE = { server: 'https://legan.example', grants: { added: ['/srv/notes'], unheld: null }, usualModel: 'sonnet', turns: 3, program: '/usr/bin/claude', version: '2.1.358', signedIn: { method: 'claude.ai', fingerprint: 'a'.repeat(64), mark: 'b'.repeat(64) }, limited: false, runner: '0.2.230' }
const TOOLS = { path: '/api/runs/tools', token: 'runs_key', allow: ['mcp__legan__find_chats'] }

const CHANGES = {
  agent: [{ agent: 'codex' }], chat: [{ chat: true }], closed: [{ closed: false }], web: [{ web: true }], tools: [{ tools: TOOLS }], grants: [{}, { grants: { added: ['/srv/notes', '/srv/more'], unheld: null } }],
  source: [{ source: 'src-1' }], hub: [{ hub: { join: 'join-1', name: 'Desktop' } }], account: [{ hub: { join: 'join-1', name: 'Desktop', account: 'second' } }], model: [{ model: 'opus' }],
  conversation: [{ resumeSessionId: 'b5a0c2d4-0000-4000-8000-000000000010' }], turns: [{}, { turns: 4 }], copy: [{ ask: 'again' }], folder: [{ folder: 'chat-2' }], program: [{}, { program: '/opt/claude' }],
  version: [{}, { version: '2.1.359' }], mark: [{ signIn: { ...RUN.signIn, mark: 'c'.repeat(64) } }], signedIn: [{}, { signedIn: { ...HERE.signedIn, fingerprint: 'c'.repeat(64) } }], limited: [{}, { limited: true }], runner: [{}, { runner: '0.2.231' }],
}
const BEFORE = { account: { hub: { join: 'join-1', name: 'Desktop', account: 'first' } } }

test('every value that is fixed at the start has a change that is tested', () => {
  assert.deepEqual(Object.keys(CHANGES).toSorted(), Object.keys(START_VALUES).toSorted())
})

for (const [name, [run, here = {}]] of Object.entries(CHANGES)) test(`a program that was started before “${name}” changed is not the one for the work`, () => {
  const before = startValues({ ...RUN, ...BEFORE[name] }, HERE)
  assert.equal(otherValue(before, startValues({ ...RUN, ...run }, { ...HERE, ...here })), name)
})

test('a program with the same values is the one for the work, whatever the message, its files and the name of the work are', () => {
  const now = startValues({ ...RUN, id: 'run_2', leaseToken: 'other', prompt: 'Another question', inputs: [{ path: 'a.md' }] }, structuredClone(HERE))
  assert.equal(otherValue(startValues(RUN, HERE), now), null)
})

test('a value that nobody could read when the program started fits nothing', () => {
  const unread = startValues(RUN, { ...HERE, turns: undefined })
  assert.equal(otherValue(unread, unread), 'turns')
})

test('everything that Claude Code is started with is one of these values, and no words of Legan are among them', () => {
  const read = new Set()
  const options = { model: 'haiku', sessionId: RUN.resumeSessionId, closed: true, web: false, grants: HERE.grants, fork: true, newSession: 'b5a0c2d4-0000-4000-8000-000000000011' }
  const args = claudeArgs(new Proxy(options, { get: (of, name) => { read.add(name); return of[name] } }))
  assert.deepEqual([...read].toSorted(), [...new Set(Object.values(START_VALUES).flatMap(({ args: names = [] }) => names))].toSorted())
  assert.ok(!args.some(arg => /system-prompt/.test(arg)))
})
