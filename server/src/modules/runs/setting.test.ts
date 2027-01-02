import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readPick } from './choose.ts'
import { holdsByList } from '../../platform/holders/holders.ts'
import { defaultComputer, movedComputer, settingFor } from './setting.ts'

const SOURCE = 'codex/mark/one'

test('each kind of work starts with the default agent and its model, and follows its own setting once it is set', () => {
  const settings = { agent: 'claude', models: { claude: 'opus', codex: 'gpt-6.2-sol' }, routes: { build: { agent: 'codex', source: SOURCE, model: 'gpt-6.3-astra' } } }
  assert.deepEqual(settingFor('document', settings), { agent: 'claude', source: null, model: 'opus' })
  assert.deepEqual(settingFor('build', settings), { agent: 'codex', source: SOURCE, model: 'gpt-6.3-astra' })
  assert.deepEqual(settingFor('test', settings), { agent: 'claude', source: null, model: 'opus' }, 'Codex can’t test')
  const claude = { ...settings, routes: { build: { agent: 'claude', source: 'claude/mark/one', model: 'sonnet' } } }
  assert.deepEqual(settingFor('test', claude), settingFor('build', claude))
})

test('work that only Claude Code does keeps the person’s Claude model when the default agent or its own route is Codex', () => {
  const settings = { agent: 'codex', models: { claude: 'opus', codex: 'gpt-6.2-sol' } }
  const routed = { ...settings, routes: { thread: { agent: 'codex', source: SOURCE, model: 'gpt-6.3-astra' }, factory_chat: { agent: 'claude', source: 'claude/mark/one', model: 'sonnet' } } }
  for (const kind of ['thread', 'factory_chat'] as const) assert.deepEqual(settingFor(kind, settings), { agent: 'claude', source: null, model: 'opus' })
  assert.deepEqual(settingFor('thread', routed), { agent: 'claude', source: null, model: 'opus' })
  assert.deepEqual(settingFor('factory_chat', routed), { agent: 'claude', source: 'claude/mark/one', model: 'sonnet' })
})

test('a record that is missing, old or wrong gives Claude Code with its own model, and one bad route spoils no other', () => {
  for (const settings of [null, undefined, 'x', {}, { agent: 7, models: 'all' }, { agent: 'Not an id' }, { agent: 'claude', models: { claude: '--model' } }]) {
    assert.deepEqual(settingFor('message', settings), { agent: 'claude', source: null, model: null }, JSON.stringify(settings))
  }
  const settings = { agent: 'codex', models: {}, routes: { chat: { agent: 7, source: SOURCE }, message: { agent: 'codex', source: SOURCE, model: ' -x' } } }
  assert.deepEqual(settingFor('chat', settings), { agent: 'codex', source: null, model: null })
  assert.deepEqual(settingFor('message', settings), { agent: 'codex', source: SOURCE, model: null })
})

test('an agent the server doesn’t know stays the agent of a setting, so nobody is sent to Claude Code instead', () => {
  const later = { agent: 'later-agent', source: 'later-agent/mark/one', model: null }
  assert.deepEqual(settingFor('message', { agent: 'later-agent', models: { claude: 'opus' } }), { agent: 'later-agent', source: null, model: null })
  assert.deepEqual(settingFor('message', { agent: 'later-agent' }, holdsByList), { agent: 'later-agent', source: null, model: null }, 'also for text from someone else')
  assert.deepEqual(settingFor('chat', { agent: 'codex', routes: { chat: later } }), later)
  assert.deepEqual(settingFor('thread', { agent: 'later-agent', models: { claude: 'opus' } }), { agent: 'claude', source: null, model: 'opus' }, 'work that only Claude Code does stays with it')
})

test('a setting and a pick take the same model names, also with a slash, and never one that starts with a dash', () => {
  for (const [model, good] of [['open-models/big-model:free', true], ['a'.repeat(100), true], ['--model', false], ['a/-b', false], ['../a', false], ['a'.repeat(101), false]] as const) {
    const kept = good ? model : null
    assert.deepEqual([settingFor('chat', { agent: 'codex', models: { codex: model } }).model, settingFor('chat', { routes: { chat: { agent: 'codex', source: SOURCE, model } } }).model], [kept, kept], model)
    for (const pick of [{ source: SOURCE, model }, { agent: 'codex', model }]) {
      if (good) assert.deepEqual(readPick(pick), pick)
      else assert.throws(() => readPick(pick), model)
    }
  }
})

test('the default computer is read from the same record', () => {
  assert.equal(defaultComputer({ machine: 'mach_1' }), 'mach_1')
  for (const settings of [null, {}, { machine: 7 }]) assert.equal(defaultComputer(settings), null)
})

test('a kind of work keeps the computer it names, and a name that is not text is left out without spoiling the account', () => {
  const set = { agent: 'codex', source: SOURCE, model: null }
  assert.equal(settingFor('chat', { routes: { chat: { ...set, machine: 'mach_1' } } }).machine, 'mach_1')
  for (const machine of [7, null, {}]) {
    const found = settingFor('chat', { routes: { chat: { ...set, machine } } })
    assert.deepEqual([found.source, found.machine], [SOURCE, undefined])
  }
})

test('a computer that got a new entry is renamed in the default and in each kind of work that names it', () => {
  const set = { agent: 'codex', source: SOURCE, model: null }
  const routes = { chat: { ...set, machine: 'mach_1' }, document: { ...set, machine: 'mach_3' }, message: set }
  assert.deepEqual(movedComputer({ machine: 'mach_1', routes }, 'mach_1', 'mach_2'), { machine: 'mach_2', routes: { ...routes, chat: { ...set, machine: 'mach_2' } } })
  assert.deepEqual(movedComputer({ machine: 'mach_1' }, 'mach_1', 'mach_2'), { machine: 'mach_2' })
  assert.equal(movedComputer({ machine: 'mach_4', routes }, 'mach_5', 'mach_2'), null)
})
