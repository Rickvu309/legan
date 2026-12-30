import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentId, AiSource, Computer, Hub, SourceSetting, ThisComputer } from '../../../../shared/index.ts'
import type { AppState } from '../store.ts'
import { accountsOf } from '../accounts/accounts.ts'
import { defaultOffer, offerText } from './defaultOffer.ts'

const METHOD: Record<AgentId, string> = { claude: 'claude.ai', codex: 'chatgpt', grok: 'grok.com' }
const program = (id: AgentId, problem?: string): Computer['agents'][number] => ({ id, name: id, version: '9.9.9', model: null, ...(problem && { problem }) })
const at = (id: string, agents: Computer['agents'], more: Partial<Computer> = {}): Computer => ({ id, name: id, os: 'Ubuntu 24.04', status: 'online', lastSeenAt: '2027-01-15T09:00:00.000Z', pausedAt: null, runnerVersion: '0.3.0', updateAvailable: false, agents, ...more })
const signIn = (machine: string, agent: AgentId, state: AgentAccount['state'] = 'ready', more: Partial<AgentAccount> = {}): AgentAccount => ({ id: `${machine}-${agent}`, machine, agent, method: METHOD[agent], plan: null, label: '', source: `${agent}/mark/${machine}`, state, connectedAt: null, checkedAt: null, expiresAt: null, ...more })

type Own = { hubs?: Hub[]; aiSources?: AiSource[]; factory?: boolean; conversation?: boolean }
type Saved = Partial<Pick<ThisComputer, 'agent' | 'machine' | 'routes'>>
function offer(computers: Computer[], signIns: AgentAccount[], { agent = 'claude', ...saved }: Saved = {}, { factory = false, conversation = false, ...own }: Own = {}) {
  const found = defaultOffer({ computer: { agent, ...saved }, computers, signIns, accounts: accountsOf({ computers, agentAccounts: signIns, ...own }), settings: { features: { factory: { enabled: factory } } } as unknown as AppState['settings'], conversation })
  return found && [found.agent, found.computer, found.waitsFor]
}

const CODEX = at('Desk', [program('codex')])
const CODEX_IN = signIn('Desk', 'codex')
const FROM_CODEX = ['codex', 'Desk', 'claude']

test('nothing is offered while the default agent is ready', () => {
  assert.equal(offer([at('Desk', [program('claude'), program('codex')])], [signIn('Desk', 'claude'), CODEX_IN]), null)
  assert.equal(offer([CODEX, at('Studio', [program('claude')])], [CODEX_IN, signIn('Studio', 'claude')]), null)
})

test('Codex is offered when only Codex is ready, whether Claude Code is absent, not installed, signed out or can’t start', () => {
  assert.deepEqual(offer([CODEX], [CODEX_IN]), FROM_CODEX)
  for (const problem of ['missing', 'signed_out', 'outdated', 'sandbox', 'own_folder']) assert.deepEqual(offer([at('Desk', [program('claude', problem), program('codex')])], [CODEX_IN]), FROM_CODEX, problem)
  for (const state of ['signed_out', 'disconnected', 'changed'] as const) assert.deepEqual(offer([at('Desk', [program('claude'), program('codex')])], [CODEX_IN, signIn('Desk', 'claude', state)]), FROM_CODEX, state)
})

test('Grok Build is offered only when a computer lists it and no other agent is ready', () => {
  const grok = at('Laptop', [program('grok')])
  const own = signIn('Laptop', 'grok')
  assert.deepEqual(offer([grok], [own]), ['grok', 'Laptop', 'claude'])
  assert.equal(offer([at('Laptop', [])], [own]), null)
  assert.equal(offer([grok], [{ ...own, method: 'api_key' }]), null)
  assert.deepEqual(offer([grok, CODEX], [own, CODEX_IN]), FROM_CODEX)
  assert.deepEqual(offer([at('Desk', [program('grok'), program('codex')])], [signIn('Desk', 'grok'), CODEX_IN]), FROM_CODEX)
})

test('nothing is offered while an expired sign-in of the default agent may still work, unless its program or its computer can’t', () => {
  const at9 = '2027-01-15T09:00:00.000Z'
  const studio = (more: Partial<Computer> = {}, problem?: string) => at('Studio', [program('claude', problem)], more)
  const expired = signIn('Studio', 'claude', 'expired')
  for (const method of ['claude.ai', 'api_key']) assert.equal(offer([CODEX, studio()], [CODEX_IN, { ...expired, method }]), null, method)
  assert.deepEqual(offer([CODEX, studio({}, 'signed_out')], [CODEX_IN, expired]), FROM_CODEX)
  assert.equal(offer([CODEX, studio(), at('Laptop', [program('claude')])], [CODEX_IN, expired, signIn('Laptop', 'claude', 'signed_out')]), null)
  assert.equal(offer([CODEX, studio(), at('Laptop', [program('claude')])], [CODEX_IN, expired, signIn('Laptop', 'claude', 'changed', { source: expired.source! })]), null)
  assert.deepEqual(offer([CODEX, studio()], [CODEX_IN, { ...expired, state: 'signed_out' }]), FROM_CODEX)
  for (const problem of ['missing', 'outdated', 'sandbox']) assert.deepEqual(offer([CODEX, studio({}, problem)], [CODEX_IN, expired]), FROM_CODEX, problem)
  for (const more of [{ status: 'offline' as const }, { pausedAt: at9 }, { os: 'Windows 11' }]) assert.deepEqual(offer([CODEX, studio(more)], [CODEX_IN, expired]), FROM_CODEX)
})

test('Claude Code and Codex are ready with an API key as with a person’s account', () => {
  const claude = signIn('Desk', 'claude', 'ready', { method: 'api_key' })
  const codex = signIn('Desk', 'codex', 'ready', { method: 'apikey' })
  const desk = at('Desk', [program('claude'), program('codex')])
  assert.equal(offer([desk], [claude, CODEX_IN]), null)
  assert.equal(offer([desk], [signIn('Desk', 'claude'), codex], { agent: 'codex' }), null)
  assert.deepEqual(offer([CODEX], [codex]), FROM_CODEX)
  assert.deepEqual(offer([at('Desk', [program('claude')])], [claude], { agent: 'codex' }), ['claude', 'Desk', 'codex'])
})

test('a computer that reports no list of agents changes nothing', () => {
  const { agents: _, ...bare } = at('Bare', [])
  assert.deepEqual(offer([bare as Computer, CODEX], [CODEX_IN]), FROM_CODEX)
  assert.equal(offer([bare as Computer], []), null)
})

test('another default agent that isn’t ready gets the same offer, with Codex before the others', () => {
  const desk = (...ids: AgentId[]) => [[at('Desk', ids.map(id => program(id)))], ids.map(id => signIn('Desk', id))] as const
  const from = (agent: AgentId, ...ids: AgentId[]) => offer([...desk(...ids)[0]], [...desk(...ids)[1]], { agent })
  assert.deepEqual(from('grok', 'claude'), ['claude', 'Desk', 'grok'])
  assert.deepEqual(from('codex', 'claude', 'grok'), ['claude', 'Desk', 'codex'])
  assert.deepEqual(from('grok', 'claude', 'codex'), ['codex', 'Desk', 'grok'])
})

test('nothing is offered while the default agent only waits for its computer to wake up or to be resumed', () => {
  const studio = (more: Partial<Computer>, problem?: string) => [CODEX, at('Studio', [program('claude', problem)], more)]
  const pausedAt = '2027-01-15T09:00:00.000Z'
  for (const state of ['ready', 'unknown'] as const) assert.equal(offer(studio({ status: 'offline' }), [CODEX_IN, signIn('Studio', 'claude', state)]), null, state)
  assert.equal(offer(studio({ pausedAt }), [CODEX_IN, signIn('Studio', 'claude')]), null)
  assert.deepEqual(offer(studio({ status: 'offline' }, 'outdated'), [CODEX_IN, signIn('Studio', 'claude', 'unknown')]), FROM_CODEX)
  assert.deepEqual(offer(studio({ status: 'offline' }), [CODEX_IN, signIn('Studio', 'claude', 'disconnected')]), FROM_CODEX)
  assert.deepEqual(offer(studio({ pausedAt }, 'missing'), [CODEX_IN]), FROM_CODEX)
})

test('nothing is offered before Legan knows how things stand', () => {
  const both = (problem?: string) => [at('Desk', [program('claude', problem), program('codex')])]
  const early = { computer: { agent: 'claude' as const }, computers: [CODEX], signIns: [CODEX_IN], accounts: [], settings: {} as AppState['settings'], conversation: false }
  assert.equal(defaultOffer({ ...early, computers: undefined }), null)
  assert.equal(defaultOffer({ ...early, signIns: undefined }), null)
  assert.equal(offer(both('unchecked'), [CODEX_IN]), null)
  assert.equal(offer(both('unchecked'), [CODEX_IN, signIn('Desk', 'claude', 'expired')]), null)
  assert.equal(offer(both(), [CODEX_IN, signIn('Desk', 'claude', 'unknown')]), null)
  assert.equal(offer(both(), [CODEX_IN]), null)
  assert.equal(offer([CODEX], [CODEX_IN], { agent: 'quill' as AgentId }), null)
})

test('an agent is offered only from a computer that can take work', () => {
  assert.equal(offer([], []), null)
  for (const more of [{ status: 'offline' as const }, { pausedAt: '2027-01-15T09:00:00.000Z' }, { os: 'Windows 11' }]) assert.equal(offer([{ ...CODEX, ...more }], [CODEX_IN]), null)
  assert.equal(offer([at('Desk', [program('codex', 'outdated')])], [CODEX_IN]), null)
  assert.equal(offer([CODEX], [signIn('Desk', 'codex', 'disconnected')]), null)
  assert.deepEqual(offer([at('Front', [program('claude')], { os: 'Windows 11' }), CODEX], [signIn('Front', 'claude'), CODEX_IN]), FROM_CODEX)
})

test('the offer names the default computer when the agent is ready there, else the first one that is ready', () => {
  const laptop = at('Laptop', [program('codex')])
  const [list, signIns] = [[CODEX, laptop], [CODEX_IN, signIn('Laptop', 'codex')]]
  assert.deepEqual(offer(list, signIns, { machine: 'Laptop' }), ['codex', 'Laptop', 'claude'])
  assert.deepEqual(offer(list, signIns, { machine: 'removed' }), FROM_CODEX)
  assert.deepEqual(offer(list, signIns), FROM_CODEX)
  assert.deepEqual(offer([{ ...CODEX, status: 'offline' }, laptop], signIns, { machine: 'Desk' }), ['codex', 'Laptop', 'claude'])
})

test('nothing is offered while the person’s own hub does the work of Claude Code, which it does only with no account connected, and an address of their own doesn’t count', () => {
  const computers = [at('Desk', [program('claude', 'signed_out'), program('codex')]), at('Hub', [])]
  const hub: Hub = { id: 'Hub', machine: 'Hub', on: true, address: '', version: null, accounts: [{ id: 'k', label: 'Key', kind: 'key', form: 'anthropic', on: true }], callers: [{ join: 'j', machine: 'Desk', name: 'Desk', state: 'joined', refusal: null, lastUsedAt: null }] }
  const address = { id: 'asrc_1', source: 'asrc_1/1', machine: 'Desk', agent: 'claude', name: 'Own', kind: 'key', state: 'ready' } as unknown as AiSource
  assert.equal(offer(computers, [CODEX_IN], {}, { hubs: [hub] }), null)
  assert.equal(offer(computers, [CODEX_IN, signIn('Desk', 'claude', 'disconnected')], {}, { hubs: [hub] }), null)
  for (const state of ['signed_out', 'changed'] as const) assert.deepEqual(offer(computers, [CODEX_IN, signIn('Desk', 'claude', state)], {}, { hubs: [hub] }), FROM_CODEX, state)
  assert.deepEqual(offer(computers, [CODEX_IN], {}, { hubs: [{ ...hub, on: false }] }), FROM_CODEX)
  assert.deepEqual(offer(computers, [CODEX_IN], {}, { aiSources: [address] }), FROM_CODEX)
})

const SET: SourceSetting = { source: null, agent: 'codex', model: null }
const EVERY = { chat: SET, document: SET, message: SET }

test('nothing is offered once every kind of work that a person sees has a choice of its own', () => {
  assert.equal(offer([CODEX], [CODEX_IN], { routes: EVERY }), null)
  assert.equal(offer([CODEX], [CODEX_IN], { routes: EVERY }, { factory: true, conversation: true }), null)
  for (const kind of ['chat', 'document', 'message'] as const) assert.deepEqual(offer([CODEX], [CODEX_IN], { routes: { ...EVERY, [kind]: undefined } }), FROM_CODEX, kind)
  assert.deepEqual(offer([CODEX], [CODEX_IN], { routes: { ...EVERY, chat: { source: 'claude/hub/guest_1', agent: 'claude', model: null } } }), FROM_CODEX)
})

test('the offer names the default agent that isn’t ready, and says where the offered agent stops', () => {
  const said = (agent: AgentId, waitsFor: AgentId) => offerText({ agent, computer: 'Desk', waitsFor })
  assert.deepEqual(said('codex', 'claude'), { title: 'Codex is ready on “Desk”', text: 'Your default agent is Claude Code, which isn’t ready. Some new work waits for it. Work from email still needs Claude Code.' })
  assert.deepEqual(said('claude', 'codex'), { title: 'Claude Code is ready on “Desk”', text: 'Your default agent is Codex, which isn’t ready. Some new work waits for it.' })
  assert.deepEqual(said('grok', 'claude'), { title: 'Grok Build is ready on “Desk”', text: 'Claude Code, your default agent, isn’t ready. Grok Build works on documents and chats. Work from email still needs Claude Code.' })
  assert.equal(said('grok', 'codex').text, 'Codex, your default agent, isn’t ready. Grok Build works on documents and chats. Work from email still needs Claude Code.')
})
