import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { AGENT_IDS, AGENTS, can, firstAble, isAgent, listed, mayPick, nameOf } from './agentList.ts'

test('the list names Claude Code and Codex, in this order', () => {
  assert.deepEqual(AGENT_IDS, ['claude', 'codex'])
  assert.deepEqual(AGENT_IDS.map(nameOf), ['Claude Code', 'Codex'])
})

test('Codex lacks what only Claude Code can do', () => {
  const abilities = Object.keys(AGENTS.claude.can) as (keyof typeof AGENTS.claude.can)[]
  assert.deepEqual(abilities.filter(ability => !can('claude', ability)), [])
  assert.deepEqual(abilities.filter(ability => !can('codex', ability)), ['slideTools', 'outsideText', 'hub', 'buildsWithoutCommands', 'agentTests', 'factoryChat', 'botConversation'])
})

test('an agent that is missing or not on the list can do nothing', () => {
  for (const agent of [null, undefined, '', 'third', 'Claude', 'constructor', 'toString', '__proto__']) {
    assert.equal(isAgent(agent), false, String(agent))
    assert.equal(listed(agent), null, String(agent))
    for (const ability of Object.keys(AGENTS.claude.can) as (keyof typeof AGENTS.claude.can)[]) assert.equal(can(agent, ability), false, `${String(agent)} ${ability}`)
  }
  assert.equal(nameOf('third'), 'third')
})

test('Legan may pick every agent by itself today, and passes over one that a person has to choose', t => {
  assert.deepEqual(AGENT_IDS.map(id => AGENTS[id].byChoice), [false, false])
  assert.equal(firstAble('chat'), 'claude')
  t.after(() => Object.assign(AGENTS.claude, { byChoice: false }))
  Object.assign(AGENTS.claude, { byChoice: true })
  assert.deepEqual([can('claude', 'chat'), mayPick('claude', 'chat'), mayPick('codex', 'chat'), mayPick('third', 'chat')], [true, false, true, false])
  assert.equal(firstAble('chat'), 'codex')
  assert.throws(() => firstAble('hub'), /Legan may pick no agent on the list for hub/)
})

const MODULES = join(import.meta.dirname, '../../modules')

const PICKS: Record<string, number> = {
  'bot/computers.ts': 2,
  'channels/steps.ts': 1,
  'factory/agentTests.ts': 2,
  'runs/choose.ts': 1,
  'runs/reach.ts': 1,
  'runs/read.ts': 1,
  'runs/setting.ts': 2,
  'runs/store.ts': 4,
  'runs/turn.ts': 1,
}

const LOOKS_WITHOUT_PICKING: Record<string, number> = { 'machines/hubPlaces.ts': 1, 'machines/left.ts': 1 }

function counted(pattern: RegExp): Record<string, number> {
  const files = readdirSync(MODULES, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.includes('testing/')).toSorted()
  return Object.fromEntries(files.map(file => [file, readFileSync(join(MODULES, file), 'utf8').match(pattern)?.length ?? 0] as const).filter(([, count]) => count > 0))
}

test('these are the places where the server picks an agent by itself: a new one is added here with a test that it passes over one that a person has to choose', () => {
  assert.deepEqual(counted(/\b(?:firstAble|mayPick)\(/g), PICKS)
  assert.deepEqual(counted(/\.(?:find|filter|some)\([^\n]*[^.\w]can\(/g), LOOKS_WITHOUT_PICKING, 'an agent that is searched for with can() may be one that a person has to choose')
})
