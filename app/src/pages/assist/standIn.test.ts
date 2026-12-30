import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import type { AgentId, Computer, HubUse, SourceSetting, ThisComputer, WorkRunWith } from '../../../../shared/index.ts'

Object.assign(createRequire(import.meta.url)('react') as object, { useSyncExternalStore: (_: unknown, read: () => unknown) => read() })

const { demoComputer, workTarget } = await import('../../lib/agent/computer.ts')
const { getState, update } = await import('../../lib/store.ts')
const { moveWork, pickWorkModel, runModel } = await import('./runModel.ts')
const { standInWords } = await import('./work/sendReason.ts')
const { useStandIn: readStandIn, useWorkPick: readWorkPick } = await import('./workTarget.ts')

const computer = (id: string, name: string, agents: Computer['agents'], more: Partial<Computer> = {}) => ({ id, name, os: 'Ubuntu 24.04', status: 'online', lastSeenAt: '2026-12-29T08:00:00.000Z', agents, ...more }) as Computer
const ready = (...ids: AgentId[]): Computer['agents'] => ids.map(id => ({ id, name: id, version: '1', model: null }))
const signedOut = (id: AgentId): Computer['agents'][number] => ({ id, name: id, version: '1', model: null, problem: 'signed_out' })
const mac = computer('mac', 'Studio Mac', ready('claude', 'codex'))

function said(usual: AgentId, there: Computer, { runWith = moveWork(undefined, there.id), others = [mac], routes = {}, hubUses = [], refused = null, enabled = {} }: { runWith?: WorkRunWith; others?: Computer[]; routes?: Record<string, SourceSetting>; hubUses?: HubUse[]; refused?: { reason: string; text: string } | null; enabled?: ThisComputer['enabled'] } = {}) {
  const setting = { ...demoComputer(), agent: usual, enabled, models: {}, machine: there.id, routes } as ThisComputer
  update({ computer: setting, computers: [there, ...others], workView: { ...getState()?.workView, runWith }, hubs: [], hubUses })
  const pick = readWorkPick('chat')
  const found = workTarget(setting, [there, ...others], { machine: there.id })
  const { agent } = runModel({ ...found, pick })
  return { agent, words: standInWords(agent, readStandIn('chat', agent, there.id), { ...found, ready: found.agentIds, refused }) }
}

test('a computer where the usual agent isn’t ready says which agent stands in', () => {
  assert.deepEqual(said('codex', computer('linux', 'Linux desktop', [...ready('claude'), signedOut('codex')])), { agent: 'claude', words: 'Codex isn’t ready on “Linux desktop”, so this goes to Claude Code.' })
  assert.deepEqual(said('claude', computer('linux', 'Linux desktop', ready('codex'))), { agent: 'codex', words: 'Claude Code isn’t ready on “Linux desktop”, so this goes to Codex.' })
})

test('the only computer isn’t called by its name', () => {
  assert.equal(said('codex', computer('linux', 'Linux desktop', ready('claude')), { others: [] }).words, 'Codex isn’t ready on your computer, so this goes to Claude Code.')
})

test('an agent that Legan works with only on Linux says so on another system', () => {
  assert.equal(said('grok', computer('pc', 'Office PC', ready('claude'), { os: 'Windows 11' })).words, 'Legan works with Grok Build only on Linux, so this goes to Claude Code.')
})

test('the agent set for chats counts as the usual one', () => {
  const routes = { chat: { agent: 'codex', model: null, source: 'codex/mark/one' } as SourceSetting }
  assert.equal(said('claude', computer('linux', 'Linux desktop', ready('claude')), { routes }).words, 'Codex isn’t ready on “Linux desktop”, so this goes to Claude Code.')
})

test('nothing is said when the usual agent works, while it is being checked, or when the person chose the agent', () => {
  const linux = computer('linux', 'Linux desktop', ready('claude'))
  assert.deepEqual(said('claude', linux), { agent: 'claude', words: null })
  assert.deepEqual(said('codex', computer('linux', 'Linux desktop', [...ready('claude'), { ...signedOut('codex'), problem: 'unchecked' }])), { agent: 'codex', words: null })
  assert.equal(standInWords('claude', 'codex', { ...workTarget(getState().computer, [mac], { machine: mac.id }), ready: ['claude', 'codex'], refused: null }), null)
  assert.deepEqual(said('codex', linux, { runWith: pickWorkModel('claude', 'opus', 'linux') }), { agent: 'claude', words: null })
})

const linuxWith = (usual: AgentId, stands: AgentId, more: Partial<Computer> = {}) => computer('linux', 'Linux desktop', [...ready(stands), signedOut(usual)], more)

test('nothing is said about an agent that works through an address or a hub', () => {
  const at = (agent: AgentId, source: string) => ({ chat: { agent, model: null, source } as SourceSetting })
  const joined: HubUse = { id: 'linux', machine: 'linux', mark: 'guest_1', name: 'Mira', state: 'answers', limited: null, forms: [{ form: 'anthropic', kind: 'key' }] }
  assert.equal(said('codex', linuxWith('codex', 'claude'), { routes: at('codex', 'asrc_one') }).words, null)
  assert.equal(said('claude', linuxWith('claude', 'codex'), { routes: at('claude', 'claude/hub/mac') }).words, null)
  assert.equal(said('claude', linuxWith('claude', 'codex'), { hubUses: [joined] }).words, null)
  assert.equal(said('claude', linuxWith('claude', 'codex')).words, 'Claude Code isn’t ready on “Linux desktop”, so this goes to Codex.')
  assert.equal(said('codex', linuxWith('codex', 'claude'), { hubUses: [joined] }).words, 'Codex isn’t ready on “Linux desktop”, so this goes to Claude Code.')
})

test('nothing is said while Send starts nothing there', () => {
  const refused = { reason: 'not_held', text: 'Choose Claude Code for this work, then run it again.' }
  assert.equal(said('codex', linuxWith('codex', 'claude', { status: 'offline' })).words, null)
  assert.equal(said('codex', linuxWith('codex', 'claude'), { refused }).words, null)
})

test('an agent that is switched off is not said to be missing', () => {
  assert.equal(said('codex', computer('linux', 'Linux desktop', ready('claude', 'codex')), { enabled: { codex: false } as ThisComputer['enabled'] }).words, null)
})
