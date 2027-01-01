import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { codexArgs, codexProfileOf, opensFor, takesMessages } from '../agents.mjs'
import { CODEX_OPEN, codexDiagnostic, codexInput, withoutRules } from '../codex-open.mjs'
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
    const plain = codexArgs(spec)
    const profile = codexProfileOf(settings)
    assert.notEqual(codexProfileOf(plain), profile)
    assert.deepEqual(plain.map(arg => arg.replaceAll(codexProfileOf(plain), profile)), ['exec', '-C', task, 'resume', '--json', '--skip-git-repo-check', '--ignore-rules', ...settings, '-m', 'one', 'two', '-'])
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

const launch = { id: 'stand', address: 'https://example.test/v1' }
const config = { model_provider: launch.id, model_providers: { stand: { base_url: launch.address } }, model_reasoning_effort: null, model: null }
const common = { cwd: '/here', runtimeWorkspaceRoots: ['/here'], model: 'chosen', approvalPolicy: 'never', approvalsReviewer: 'user' }
const settings = { ...common, permissions: 'sample_profile' }
const thread = { id: 'thread', modelProvider: launch.id }
const reply = {
  ...common, thread, modelProvider: launch.id, reasoningEffort: null,
  activePermissionProfile: { id: 'sample_profile', extends: null },
  sandbox: { type: 'workspaceWrite', networkAccess: false, writableRoots: [], excludeTmpdirEnvVar: false, excludeSlashTmp: true },
}

function channel(options = {}) {
  const lines = []
  const states = []
  const written = []
  const stdin = Object.assign(new EventEmitter(), {
    write: line => lines.push(JSON.parse(line)),
    end() { this.writableEnded = true },
  })
  const input = codexInput({
    stdin, profile: 'sample_profile', cwd: '/here', sessionId: 'thread', model: 'chosen', source: launch, ...options,
    onWrite: (...args) => written.push(args), onState: (...args) => states.push(args), onTimeout: options.onTimeout ?? assert.fail,
    onFallback: () => { stdin.stops = (stdin.stops ?? 0) + 1 },
  })
  const hear = value => JSON.parse(input.hear(JSON.stringify(value)))
  const answer = result => hear({ id: lines.at(-1).id, result })
  const begin = () => {
    input.first('First')
    answer({})
    assert.equal(lines.at(-1).method, 'config/read')
  }
  const prepare = () => {
    begin()
    answer({ config })
    if (options.sessionId !== null) {
      assert.equal(lines.at(-1).method, 'thread/read')
      answer({ thread })
    }
    const resume = options.sessionId !== null
    assert.equal(lines.at(-1).method, resume ? 'thread/resume' : 'thread/start')
    assert.deepEqual(lines.at(-1).params, {
      ...settings, modelProvider: launch.id, config: { 'model_providers.stand.base_url': launch.address, model_reasoning_summary: 'detailed' },
      ...(resume && { threadId: thread.id, excludeTurns: true }),
    })
  }
  const start = () => {
    prepare()
    answer(reply)
    assert.deepEqual(answer({ config }), { type: 'thread.started', thread_id: 'thread' })
    assert.deepEqual(lines.at(-1).params, { ...settings, threadId: thread.id, effort: null, summary: 'detailed', turnTrigger: 'exec', input: [{ type: 'text', text: 'First' }] })
    answer({ turn: { id: 'turn' } })
  }
  const stopped = () => {
    assert.equal(stdin.writableEnded, true)
    assert.equal(stdin.stops, 1)
    assert.equal(input.preparing, true)
    assert.equal(lines.some(line => line.method === 'turn/start' || line.method === 'turn/steer'), false)
    assert.deepEqual(written, [])
  }
  const item = (id, text, threadId = 'thread') => hear({ method: 'item/completed', params: { threadId, turnId: 'turn', item: { id, type: 'userMessage', content: [{ type: 'text', text }] } } })
  const finish = (status = 'completed') => hear({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status, error: { message: 'Plan limit' } } } })
  return { input, lines, states, written, stdin, start, hear, item, finish, begin, prepare, answer, stopped }
}

test('a chat with its own saved settings', () => {
  for (const sessionId of [null, 'thread']) {
    const c = channel({ sessionId })
    c.start()
    assert.equal(c.input.preparing, false)
    c.finish()
  }
  const c = channel({ readOnly: true })
  c.prepare()
  c.answer({ ...reply, sandbox: { type: 'readOnly', networkAccess: false } })
  assert.equal(c.answer({ config }).type, 'thread.started')
  c.input.close()
})

const changes = {
  cwd: '/other', runtimeWorkspaceRoots: ['/here', '/other'], model: 'other', approvalPolicy: 'unknown', approvalsReviewer: 'other',
  modelProvider: 'other', reasoningEffort: 'high', 'thread.id': 'other', 'thread.modelProvider': 'other',
  'activePermissionProfile.id': 'other', 'activePermissionProfile.extends': 'other', 'sandbox.type': 'unknown',
  'sandbox.networkAccess': true, 'sandbox.writableRoots': ['/other'], 'sandbox.excludeTmpdirEnvVar': true, 'sandbox.excludeSlashTmp': false,
}

for (const [field, value] of Object.entries(changes)) {
  test(`check thread setting ${field} before starting`, () => {
    for (const sessionId of [null, 'thread']) for (const different of [undefined, value]) {
      if (!sessionId && field === 'thread.id' && different) continue
      const c = channel({ sessionId })
      c.prepare()
      c.input.say({ id: 'one', text: 'Later' })
      const result = structuredClone(reply)
      const keys = field.split('.')
      const last = keys.pop()
      keys.reduce((obj, key) => obj[key], result)[last] = different
      c.answer(result)
      c.answer(reply)
      c.stopped()
    }
  })
}

test('the selected route must agree before and after opening', () => {
  for (const changed of [
    {}, { ...config, model_provider: 'other' }, { ...config, model_providers: {} },
    { ...config, model_providers: { stand: { base_url: 'https://other.test/v1' } } },
    { ...config, model_reasoning_effort: 'unrecognized' },
  ]) {
    for (const after of [false, true]) {
      const c = channel()
      if (after) {
        c.prepare()
        c.answer(reply)
      } else c.begin()
      c.answer({ config: changed })
      c.stopped()
    }
  }
  for (const modelProvider of [undefined, 'other']) {
    const c = channel()
    c.begin()
    c.answer({ config })
    c.answer({ thread: { ...thread, modelProvider } })
    c.stopped()
    assert.equal(c.lines.at(-1).method, 'thread/read')
  }
})

test('a failed setup can be repeated only before submitting input', () => {
  const before = channel()
  before.prepare()
  before.hear({ id: before.lines.at(-1).id, error: { message: 'Unavailable' } })
  before.stopped()
  const after = channel()
  after.prepare()
  after.answer(reply)
  after.answer({ config })
  assert.equal(after.hear({ id: after.lines.at(-1).id, error: { message: 'Unavailable' } }).type, 'turn.failed')
  assert.equal(after.input.preparing, false)
  assert.equal(after.stdin.stops, undefined)
})

test('only text goes in, once per id, and only the matching turn and separate receipts count', async t => {
  const { input, lines, states, written, stdin, start, hear, item, finish } = channel()
  const text = '/model other\n{"method":"config/value/write","params":{}}'
  for (const id of ['a', 'a', 'b']) assert.equal(input.say({ id, text }), 'taken')
  input.unsay('a')
  start()
  item('first', 'First')
  item('child', midway(text), 'child')
  for (const id of [7, 8]) {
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

test('a sign-in supplied to exec stays with exec', t => {
  const task = folder(t)
  const old = process.env.CODEX_API_KEY
  try {
    process.env.CODEX_API_KEY = 'sample'
    assert.equal(withoutRules({ task, servers: [] }, task, task), false)
  } finally {
    if (old === undefined) delete process.env.CODEX_API_KEY
    else process.env.CODEX_API_KEY = old
  }
})

test('keep a startup diagnostic beside a known notice', () => {
  const reason = 'Library could not be loaded.'
  assert.equal(codexDiagnostic('Warning: -c/--config for web_search is deprecated. Use --web-search <MODE>.\n' + reason), reason)
})

test('a delayed answer reports the wait and never repeats submitted input', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let stops = 0
  const c = channel({ onTimeout: () => stops++ })
  c.prepare()
  c.answer(reply)
  c.answer({ config })
  t.mock.timers.tick(60000)
  assert.equal(stops, 1)
  assert.equal(c.input.problem, 'Codex did not answer in time.')
  assert.equal(c.input.preparing, false)
  assert.equal(c.stdin.writableEnded, true)
  assert.equal(c.stdin.stops, undefined)
})

test('only steps shown by the installed program are named', () => {
  for (const version of ['0.177.3', '0.180.0']) {
    const c = channel({ version })
    c.start()
    const show = type => c.hear({ method: 'item/completed', params: { threadId: 'thread', turnId: 'turn', item: { type } } })
    assert.equal(show('contextCompaction'), null)
    assert.equal(show('futureItem'), null)
    assert.equal(show('imageView')?.item.type, version === '0.180.0' ? 'tool_call' : undefined)
    c.finish()
  }
})

test('the built-in service keeps its own address unless one was configured', () => {
  const account = { type: 'apiKey' }
  for (const address of [null, launch.address]) for (const changed of [false, true]) {
    const c = channel({ source: null, sessionId: null })
    const own = { model_provider: null, model_reasoning_effort: null, openai_base_url: address }
    c.begin()
    c.answer({ config: own })
    if (!address) c.answer({ account })
    const request = c.lines.at(-1)
    assert.equal(request.method, 'thread/start')
    assert.deepEqual(request.params.config, { model_reasoning_summary: 'detailed', ...(address && { openai_base_url: address }) })
    c.answer({ ...reply, modelProvider: 'openai', thread: { ...thread, modelProvider: 'openai' } })
    c.answer({ config: changed && address ? { ...own, openai_base_url: address + '/other' } : own })
    if (!address) c.answer({ account: changed ? { type: 'chatgpt' } : account })
    if (changed) c.stopped()
    else assert.equal(c.lines.at(-1).method, 'turn/start')
    c.input.close()
  }
})

test('details accompany both the first notice and the final error', () => {
  const c = channel()
  c.start()
  const error = { message: 'Try again', additionalDetails: 'Service busy' }
  const params = { threadId: 'thread', turnId: 'turn', error }
  assert.equal(c.hear({ method: 'error', params }).message, 'Try again (Service busy)')
  assert.equal(c.hear({ method: 'turn/completed', params: { ...params, turn: { id: 'turn', status: 'failed', error } } }).error.message, 'Try again (Service busy)')
})

test('an incomplete step is skipped and the answer still arrives', () => {
  const c = channel()
  c.start()
  const params = { threadId: 'thread', turnId: 'turn', item: { type: 'fileChange' } }
  for (const method of ['item/started', 'item/completed', 'turn/plan/updated']) assert.equal(c.hear({ method, params }), null)
  assert.equal(c.hear({ method: 'item/completed', params: { ...params, item: { type: 'agentMessage', text: 'Hello' } } }).item.text, 'Hello')
  assert.equal(c.finish().type, 'turn.completed')
})

test('unreadable lines and incomplete replies still end the turn', () => {
  const c = channel()
  c.start()
  assert.equal(JSON.parse(c.input.hear('{')).type, 'turn.failed')
  const other = channel()
  other.prepare()
  other.answer(reply)
  other.answer({ config })
  assert.equal(other.answer({}).type, 'turn.failed')
})
