import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { AgentId, Computer } from '../../../../shared/index.ts'
import { startStore, update } from '../store.ts'
import { AGENTS as LIST } from './agentList.ts'
import { AGENTS, AGENT_IDS, anyAgent, emptyComputer, workTarget } from './computer.ts'
import { agentIssue, sandboxRepair, sandboxSteps } from './fixes.ts'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location

const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }],
}
const opened = (computers?: Computer[]) => startStore([{ data: { computer: emptyComputer(), ...(computers && { computers }) } }])
type Ability = keyof (typeof LIST)['grok']['can']

function whenAble(agent: 'codex' | 'grok', ability: Ability, look: () => void) {
  const { can } = LIST[agent]
  const before = can[ability]
  can[ability] = !before
  try { look() } finally { can[ability] = before }
}

test('the page’s copy of the list is the server’s, byte for byte', () => {
  assert.equal(readFileSync(new URL('./agentList.ts', import.meta.url), 'utf8'), readFileSync(new URL('../../../../server/src/platform/agents/agentList.ts', import.meta.url), 'utf8'))
})

test('names, makers, commands and oldest versions come from the list', () => {
  assert.deepEqual(AGENT_IDS.map(id => [AGENTS[id].label, AGENTS[id].maker, AGENTS[id].command, AGENTS[id].min, AGENTS[id].minOnMac, AGENTS[id].update]), [
    ['Claude Code', 'Anthropic', 'claude', '2.1.319', '2.1.319', 'npm install -g @anthropic-ai/claude-code@latest'],
    ['Codex', 'OpenAI', 'codex', '0.139', '0.156', 'npm install -g @openai/codex@latest'],
    ['Grok Build', 'xAI', 'grok', '1.0.121', '1.0.121', 'grok update'],
  ])
  assert.deepEqual(AGENT_IDS.map(id => [AGENTS[id].byChoice, AGENTS[id].protocol, AGENTS[id].reports, AGENTS[id].planSignIn?.label, AGENTS[id].needsFingerprint]), [
    [false, 'anthropic-messages', false, 'Claude account', false],
    [false, 'openai-responses', true, 'ChatGPT account', false],
    [true, 'openai-chat', true, 'grok.com account', true],
  ])
  assert.deepEqual([emptyComputer().agent, Object.keys(emptyComputer().agents), emptyComputer().enabled], ['claude', ['claude', 'codex', 'grok'], { claude: true, codex: true, grok: true }])
  const old = agentIssue({ os: 'macOS 16.2', agents: { codex: { version: '0.100.0', state: 'outdated' } } }, 'codex')
  assert.deepEqual([old?.needs, old?.steps[0]?.command], ['0.156', 'npm install -g @openai/codex@latest'])
})

test('where the page isn’t told what is open, a sentence for everybody names Grok Build only once one of the person’s computers has it', () => {
  const withGrok = { ...LAPTOP, id: 'office', agents: [...LAPTOP.agents, { id: 'grok' as const, name: 'Grok Build', version: '1.0.121', model: null }] }
  for (const computers of [undefined, [], [LAPTOP]]) {
    opened(computers)
    assert.equal(anyAgent(), 'Claude Code or Codex')
  }
  opened([LAPTOP, withGrok])
  assert.equal(anyAgent(), 'Claude Code, Codex or Grok Build')
  assert.equal(anyAgent('factoryChat'), 'Claude Code')
  whenAble('grok', 'factoryChat', () => {
    assert.equal(anyAgent('factoryChat'), 'Claude Code or Grok Build')
    opened([LAPTOP])
    assert.equal(anyAgent('factoryChat'), 'Claude Code')
  })
  whenAble('codex', 'factoryChat', () => assert.equal(anyAgent('factoryChat'), 'Claude Code or Codex'))
})

test('Grok Build is named once it is open to the account, for no computer yet or one with Linux, and never for a Mac, Windows or an unknown system', () => {
  const TWO = 'Claude Code or Codex'
  const THREE = 'Claude Code, Codex or Grok Build'
  const NONE = 'Claude Code or Codex, or Grok Build on Linux'
  const on = (os: string): Computer => ({ ...LAPTOP, id: os || 'unknown', os })
  const own = [undefined, [], [LAPTOP], [on('Debian 13')], [LAPTOP, on('Debian 13')], [on('Windows 11')], [on('')]]
  for (const computers of own) {
    opened(computers)
    assert.deepEqual([anyAgent(), anyAgent({ ability: 'documents', onlyChoice: true }), anyAgent(on('Debian 13'))], [TWO, '', TWO])
  }
  const said = own.map(computers => {
    opened(computers)
    update(s => ({ session: { ...s.session, openAgents: ['claude', 'codex', 'grok'] } }))
    assert.equal(anyAgent({ ability: 'documents', onlyChoice: true }), 'Grok Build')
    for (const work of ['builds', 'outsideText', 'factoryChat', 'botConversation'] as const) assert.doesNotMatch(anyAgent(work), /Grok/)
    assert.deepEqual(['Debian 13', 'Ubuntu 24.04', 'macOS 16.2', 'darwin', 'Windows 11', '', ' '].map(os => anyAgent(on(os))), [THREE, THREE, TWO, TWO, TWO, TWO, TWO])
    return anyAgent()
  })
  assert.deepEqual(said, [NONE, NONE, TWO, THREE, THREE, TWO, TWO])
})

test('every agent a person has to choose works on Linux only, as the sentence for everybody says of all of them', () => {
  const offered = (id: AgentId) => ['Debian 13', 'macOS 16.2', 'Windows 11'].map(os => AGENTS[id].on({ os }).offered)
  for (const id of AGENT_IDS.filter(id => LIST[id].byChoice)) assert.deepEqual(offered(id), [true, false, false], id)
})

test('the steps for commands name the agent that can build and can’t build without them', () => {
  const steps = () => sandboxSteps({ os: 'Debian 13', commands: false }, true).map(({ text }) => text)
  assert.deepEqual(steps(), ['Codex uses this small tool to build its sandbox.'])
  whenAble('codex', 'buildsWithoutCommands', () => assert.deepEqual(steps(), []))
  whenAble('codex', 'builds', () => assert.deepEqual(steps(), []))
})

test('a default agent the page doesn’t know counts as ready only on a computer that lists it', () => {
  const quill = 'quill' as AgentId
  const setting = { ...emptyComputer(), agent: quill }
  const has = { ...LAPTOP, id: 'office', agents: [...LAPTOP.agents, { id: quill, name: 'Quill', version: '1.0.0', model: null }] }
  const on = (machine: string) => workTarget(setting, [LAPTOP, has], { machine }).agentIds
  assert.deepEqual([on('laptop'), on('office')], [['claude'], ['claude', quill]])
})

test('an agent stopped by its sandbox names the computer only on the page about this computer', () => {
  const page = (id: AgentId) => agentIssue({ os: 'Debian 13', agents: { [id]: { version: null, state: 'sandbox' } } }, id)?.title
  assert.deepEqual([AGENTS.grok.sandboxTitle, AGENTS.codex.sandboxTitle], ['Grok Build can’t start', 'Codex can’t write files'])
  assert.deepEqual([page('grok'), page('codex')], ['Grok Build can’t start on this computer', 'Codex can’t write files on this computer'])
})

test('a program unavailable on the laptop is named only when another computer supports it', () => {
  const grok = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
  const mac = { ...LAPTOP, agents: [{ ...grok, problem: 'not_on_mac' }] }
  const stopped = { ...mac, os: 'Debian', agents: ['grok', 'codex'].map(id => ({ ...grok, id, problem: 'sandbox' })) }
  assert.deepEqual([sandboxRepair(stopped, 'grok'), sandboxRepair(stopped, 'codex')], [false, true])
  opened([mac])
  assert.equal(anyAgent(), 'Claude Code or Codex')
  opened([mac, { ...LAPTOP, os: 'Debian', id: 'desk', agents: [grok] }])
  assert.equal(anyAgent(), 'Claude Code, Codex or Grok Build')
})
