import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultComputer, settingFor } from './setting.ts'

const SOURCE = 'codex/mark/one'

test('each kind of work starts with the default agent and its model, and follows its own setting once it is set', () => {
  const settings = { agent: 'claude', models: { claude: 'opus', codex: 'gpt-6.2-sol' }, routes: { build: { agent: 'codex', source: SOURCE, model: 'gpt-6.3-astra' } } }
  assert.deepEqual(settingFor('document', settings), { agent: 'claude', source: null, model: 'opus' })
  assert.deepEqual(settingFor('build', settings), { agent: 'codex', source: SOURCE, model: 'gpt-6.3-astra' })
  assert.deepEqual(settingFor('test', settings), settingFor('build', settings))
})

test('work that only Claude Code does keeps the person’s Claude model when the default agent or its own route is Codex', () => {
  const settings = { agent: 'codex', models: { claude: 'opus', codex: 'gpt-6.2-sol' } }
  const routed = { ...settings, routes: { thread: { agent: 'codex', source: SOURCE, model: 'gpt-6.3-astra' }, factory_chat: { agent: 'claude', source: 'claude/mark/one', model: 'sonnet' } } }
  for (const kind of ['thread', 'factory_chat'] as const) assert.deepEqual(settingFor(kind, settings), { agent: 'claude', source: null, model: 'opus' })
  assert.deepEqual(settingFor('thread', routed), { agent: 'claude', source: null, model: 'opus' })
  assert.deepEqual(settingFor('factory_chat', routed), { agent: 'claude', source: 'claude/mark/one', model: 'sonnet' })
})

test('a record that is missing, old or wrong gives Claude Code with its own model, and one bad route spoils no other', () => {
  for (const settings of [null, undefined, 'x', {}, { agent: 'gemini', models: 'all' }, { agent: 'claude', models: { claude: '--model' } }]) {
    assert.deepEqual(settingFor('message', settings), { agent: 'claude', source: null, model: null }, JSON.stringify(settings))
  }
  const settings = { agent: 'codex', models: {}, routes: { chat: { agent: 'gemini', source: SOURCE }, message: { agent: 'codex', source: SOURCE, model: ' -x' } } }
  assert.deepEqual(settingFor('chat', settings), { agent: 'codex', source: null, model: null })
  assert.deepEqual(settingFor('message', settings), { agent: 'codex', source: SOURCE, model: null })
})

test('the default computer is read from the same record', () => {
  assert.equal(defaultComputer({ machine: 'mach_1' }), 'mach_1')
  for (const settings of [null, {}, { machine: 7 }]) assert.equal(defaultComputer(settings), null)
})
