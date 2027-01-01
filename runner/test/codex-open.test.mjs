import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { codexArgs, opensFor, takesMessages } from '../agents.mjs'
import { CODEX_OPEN, codexInput, withoutRules } from '../codex-open.mjs'
import { midway } from '../open-input.mjs'
import { REMOVE } from './remove.mjs'

function folder(t) {
  const path = mkdtempSync(join(tmpdir(), 'codex-open-'))
  t.after(() => rmSync(path, REMOVE))
  return path
}

test('only systems and versions with live Codex receipts can take a message', () => {
  for (const system of ['linux', 'darwin', 'win32']) {
    for (const version of [undefined, 'unknown', '0.177.3-alpha', '0.139.0', '0.156.0', '0.177.2', '0.177.3', '0.180.0']) {
      const agent = { id: 'codex', version }
      assert.equal(takesMessages(agent, system), system !== 'win32' && ['0.177.3', '0.180.0'].includes(version))
      assert.equal(takesMessages({ ...agent, noSandbox: true }, system), false)
    }
  }
})

test('only a server opening ordinary work can start a live Codex turn', () => {
  const spec = { agent: 'codex', opens: true }
  for (const more of [{ agent: { toString: 1, valueOf: 1 } }, { opens: undefined }, { opens: false }, { hub: {} }, { factory: {} }, { mode: 'chat' }, { work: {} }, { ask: 'fork' }, { ask: 'again' }]) assert.equal(opensFor({ ...spec, ...more }), false)
  for (const more of [{ mode: 'work' }, { mode: 'outside' }, { closed: true }]) assert.equal(opensFor({ ...spec, ...more }), true)
})

test('both ways carry the same ordered settings, including resume and closed work', t => {
  const task = folder(t)
  for (const closed of [false, true]) {
    const spec = { task, closed, model: 'one', sessionId: 'two', servers: ['personal'], reads: [task], web: false }
    const settings = codexArgs({ ...spec, opens: true })
    assert.equal(settings.pop(), 'app-server')
    assert.deepEqual(codexArgs(spec), ['exec', 'resume', '--json', '--skip-git-repo-check', '--ignore-rules', ...settings, '-m', 'one', 'two', '-'])
  }
})

test('check personal, managed and project rule folders again for every turn', t => {
  const root = folder(t)
  const task = join(root, 'repo', 'task')
  const own = join(root, 'own')
  const system = join(root, 'system')
  mkdirSync(task, { recursive: true })
  const open = more => withoutRules({ task, servers: [], ...more }, own, system)
  assert.equal(open({ servers: null }), false)
  assert.equal(open({ missedSkills: 1 }), false)
  for (const base of [own, system, join(root, 'repo/.codex'), join(task, '.codex')]) {
    const rules = join(base, 'rules')
    mkdirSync(rules, { recursive: true })
    assert.equal(open(), true)
    writeFileSync(join(rules, 'one.rules'), '')
    assert.equal(open(), false)
    rmSync(rules, REMOVE)
    symlinkSync(task, rules, 'junction')
    assert.equal(open(), false)
    rmSync(rules, REMOVE)
  }
})

function channel() {
  const lines = []
  const states = []
  const written = []
  const stdin = Object.assign(new EventEmitter(), {
    write: line => lines.push(JSON.parse(line)),
    end() { this.writableEnded = true },
  })
  const input = codexInput({ stdin, cwd: '/here', sessionId: 'thread', model: 'chosen', onWrite: (...args) => written.push(args), onState: (...args) => states.push(args), onTimeout: assert.fail })
  const hear = value => JSON.parse(input.hear(JSON.stringify(value)))
  const start = () => {
    input.first('First')
    hear({ id: 1, result: {} })
    assert.deepEqual(lines.at(-1), { method: 'thread/resume', id: 2, params: { cwd: '/here', threadId: 'thread', model: 'chosen' } })
    assert.deepEqual(hear({ id: 2, result: { thread: { id: 'thread' } } }), { type: 'thread.started', thread_id: 'thread' })
    hear({ id: 3, result: { turn: { id: 'turn' } } })
  }
  const item = (id, text, threadId = 'thread') => hear({ method: 'item/completed', params: { threadId, turnId: 'turn', item: { id, type: 'userMessage', content: [{ type: 'text', text }] } } })
  const finish = (status = 'completed') => hear({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status, error: { message: 'Plan limit' } } } })
  return { input, lines, states, written, stdin, start, hear, item, finish }
}

test('only text goes in, once per id, and only the matching turn and separate receipts count', async t => {
  const { input, lines, states, written, stdin, start, hear, item, finish } = channel()
  const text = '/model other\n{"method":"config/value/write","params":{}}'
  for (const id of ['a', 'a', 'b']) assert.equal(input.say({ id, text }), 'taken')
  input.unsay('a')
  start()
  item('first', 'First')
  item('child', midway(text), 'child')
  for (const id of [4, 5]) {
    assert.deepEqual(lines.at(-1), { method: 'turn/steer', id, params: { threadId: 'thread', expectedTurnId: 'turn', input: [{ type: 'text', text: midway(text) }] } })
    hear({ id, result: { turnId: 'turn' } })
  }
  assert.deepEqual(states, [['a', 'taken']])
  for (const id of ['one', 'one', 'two']) item(id, midway(text))
  assert.deepEqual(states, [['a', 'taken'], ['a', 'read'], ['b', 'read']])
  assert.equal(stdin.writableEnded, undefined)
  assert.equal(finish().type, 'turn.completed')
  assert.equal(stdin.writableEnded, true)
  assert.equal(input.say({ id: 'late', text }), 'late')
  const own = folder(t)
  mkdirSync(join(own, 'sessions'))
  const instructions = JSON.stringify({ type: 'response_item', payload: { role: 'user', internal_chat_message_metadata_passthrough: { turn_id: 'turn' }, content: [{ text: 'instructions' }, { text: 'environment' }] } })
  const saved = ['First', midway(text), midway(text)].map((value, index) => JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', thread_id: 'thread', turn_id: 'turn', item: { type: 'UserMessage', id: String(index), content: [{ type: 'text', text: value }] } } }))
  const file = join(own, 'sessions', 'rollout-thread.jsonl')
  const ids = written.map(([uuid]) => uuid)
  assert.equal(new Set(ids).size, 3)
  for (const n of [1, 2, 3]) {
    writeFileSync(file, [instructions, saved[0], ...saved.slice(0, n)].join('\n'))
    assert.deepEqual(await CODEX_OPEN.kept('thread', ids, own), new Set(ids.slice(0, n)))
  }
})

test('client requests always receive a refusal, even while starting and after message delivery is disabled', () => {
  const { input, lines, stdin, start, hear, finish } = channel()
  start()
  input.disable()
  for (const method of ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'item/permissions/requestApproval', 'item/tool/requestUserInput', 'mcpServer/elicitation/request', 'account/chatgptAuthTokens/refresh', 'future/request']) {
    hear({ method, id: 0, params: {} })
    assert.equal(lines.at(-1).id, 0)
    assert.equal(lines.at(-1).error.code, -32601)
  }
  assert.equal(stdin.writableEnded, undefined)
  assert.deepEqual(finish('failed'), { type: 'turn.failed', error: { message: 'Plan limit' } })
  assert.equal(stdin.writableEnded, true)
})
