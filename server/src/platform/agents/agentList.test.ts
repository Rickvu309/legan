import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { AGENT_IDS, AGENTS, can, firstAble, isAgent, listed, mayPick, nameOf, namesOf } from './agentList.ts'

test('the list names Claude Code, Codex and Grok Build, in this order', () => {
  assert.deepEqual(AGENT_IDS, ['claude', 'codex', 'grok'])
  assert.deepEqual(AGENT_IDS.map(nameOf), ['Claude Code', 'Codex', 'Grok Build'])
})

test('Codex lacks what only Claude Code can do', () => {
  const abilities = Object.keys(AGENTS.claude.can) as (keyof typeof AGENTS.claude.can)[]
  assert.deepEqual(abilities.filter(ability => !can('claude', ability)), [])
  assert.deepEqual(abilities.filter(ability => !can('codex', ability)), ['slideTools', 'buildsWithoutCommands', 'agentTests', 'factoryChat', 'botConversation'])
})

test('Grok Build works on documents and in ordinary chats, only for a person who chose it, and builds from the Legan that can', () => {
  assert.deepEqual((Object.keys(AGENTS.grok.can) as (keyof typeof AGENTS.grok.can)[]).filter(ability => can('grok', ability)), ['documents', 'readsChats', 'runsSubagents'])
  assert.deepEqual([mayPick('grok', 'documents'), AGENTS.grok.oldest, AGENTS.grok.oldestOnMac], [false, '1.0.121', '1.0.121'])
})

test('only Grok Build needs a sign-in that names its account and a certain Legan to build, and it reaches no address of a person yet', () => {
  assert.deepEqual(AGENT_IDS.map(id => [AGENTS[id].needsFingerprint, AGENTS[id].runsFrom, AGENTS[id].buildsFrom, can(id, 'addresses')]), [[false, '0.2.30', null, true], [false, '0.2.34', null, true], [true, AGENTS.grok.runsFrom, AGENTS.grok.runsFrom, false]])
})

test('an agent may have text from others only where its proof has passed on a system', () => {
  assert.deepEqual(AGENT_IDS.filter(id => can(id, 'outsideText') && AGENTS[id].outsideFrom?.systems.length === 0), [])
  assert.deepEqual([AGENTS.claude.outsideFrom, AGENTS.codex.outsideFrom], [null, { agent: '0.177.3', legan: '0.2.218', systems: ['Linux', 'macOS'] }])
})

test('an agent that answers a Factory chat may also have text from others', () => {
  assert.deepEqual(AGENT_IDS.filter(id => can(id, 'factoryChat') && !can(id, 'outsideText')), [])
})

test('an agent that is missing or not on the list can do nothing', () => {
  for (const agent of [null, undefined, '', 'third', 'Claude', 'constructor', 'toString', '__proto__']) {
    assert.equal(isAgent(agent), false, String(agent))
    assert.equal(listed(agent), null, String(agent))
    for (const ability of Object.keys(AGENTS.claude.can) as (keyof typeof AGENTS.claude.can)[]) assert.equal(can(agent, ability), false, `${String(agent)} ${ability}`)
  }
  assert.equal(nameOf('third'), 'third')
})

test('Legan may pick Claude Code and Codex by itself, and passes over one that a person has to choose', t => {
  assert.deepEqual(AGENT_IDS.map(id => AGENTS[id].byChoice), [false, false, true])
  assert.equal(firstAble('documents'), 'claude')
  t.after(() => Object.assign(AGENTS.claude, { byChoice: false }))
  Object.assign(AGENTS.claude, { byChoice: true })
  assert.deepEqual([can('claude', 'documents'), mayPick('claude', 'documents'), mayPick('codex', 'documents'), mayPick('third', 'documents')], [true, false, true, false])
  assert.equal(firstAble('documents'), 'codex')
  assert.throws(() => firstAble('agentTests'), /Legan may pick no agent on the list for agentTests/)
})

test('a sentence names every agent that can do the work, also one that a person has to choose', t => {
  assert.deepEqual([namesOf('outsideText'), namesOf('builds'), namesOf('documents')], ['Claude Code or Codex', 'Claude Code or Codex', 'Claude Code, Codex or Grok Build'])
  assert.deepEqual([namesOf('outsideText', 'claude'), namesOf('documents', 'claude')], ['Codex', 'Codex or Grok Build'])
  t.after(() => Object.assign(AGENTS.claude, { byChoice: false }))
  Object.assign(AGENTS.claude, { byChoice: true })
  assert.equal(namesOf('outsideText'), 'Claude Code or Codex')
})

test('each agent has its own start for the names of Legan’s tools, and only Grok Build a limit of pictures at once', () => {
  assert.deepEqual(AGENT_IDS.map(id => [AGENTS[id].toolPrefix, AGENTS[id].picturesAtOnce]), [['mcp__legan__', null], ['mcp__legan_work__', null], ['legan__', 5]])
})

test('only Grok Build has its own tool servers in a file of the project', () => {
  assert.deepEqual(AGENT_IDS.map(id => AGENTS[id].toolServersIn), [null, null, '.grok/config.toml'])
})

test('Codex and Grok Build find the tools they are given through a search of their own', () => {
  assert.deepEqual(AGENT_IDS.map(id => AGENTS[id].searchesTools), [false, true, true])
  assert.equal(listed('third')?.searchesTools ?? false, false)
})

const MODULES = join(import.meta.dirname, '../../modules')

const PICKS: Record<string, number> = {
  'bot/computers.ts': 2,
  'channels/steps.ts': 1,
  'factory/agentTests.ts': 1,
  'runs/setting.ts': 2,
}

const LOOKS_WITHOUT_PICKING: Record<string, number> = { 'bot/computers.ts': 1, 'machines/hubPlaces.ts': 1, 'machines/left.ts': 1, 'runs/hubMove.ts': 1, 'subagents/buildTools.ts': 1 }

function counted(pattern: RegExp): Record<string, number> {
  const files = readdirSync(MODULES, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.includes('testing/')).toSorted()
  return Object.fromEntries(files.map(file => [file, readFileSync(join(MODULES, file), 'utf8').match(pattern)?.length ?? 0] as const).filter(([, count]) => count > 0))
}

test('these are the places where the server picks an agent by itself: a new one is added here with a test that it passes over one that a person has to choose', () => {
  assert.deepEqual(counted(/\b(?:firstAble|mayPick)\(/g), PICKS)
  assert.deepEqual(counted(/\.(?:find|filter|some)\([^\n]*[^.\w]can\(/g), LOOKS_WITHOUT_PICKING, 'an agent that is searched for with can() may be one that a person has to choose')
})
