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
