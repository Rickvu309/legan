import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { HttpError, newId, ToolRefused } from '../../platform/index.ts'
import { AGENT_IDS, AGENTS, can, nameOf } from '../../platform/agents/agentList.ts'
import { computersText, type Choices } from './computersText.ts'
import { listComputers } from './listComputers.ts'
import { agentNamed, uniqueNames } from './names.ts'

type Computer = Choices[number]
type Choice = Computer['agents'][number]

const now = new Date('2026-12-31T08:00:00.000Z')
const LATER = '2026-12-31T14:30:00.000Z'
const choice = (agent: AgentId, over: Partial<Choice> = {}): Choice => ({ agent, source: `${agent}/mark/1`, own: 'agac_1/1', kind: 'account', name: null, costs: false, models: [], state: 'ready', windows: [], fullUntil: null, ...over })
const computer = (name: string, agents: Choice[] = [], over: Partial<Computer> = {}): Computer => ({ id: `mach_${name}`, name, state: 'ready', places: 2, load: { taken: 0, waiting: 0 }, agents, ...over })
const used = (percent: number, window = 'five_hour', resetsAt: string | null = LATER) => ({ window, used: percent, resetsAt, reportedAt: now.toISOString() })
const notCodex = (agent: string) => agent !== 'codex'
const text = (all: Choices, { agent = null, at = null, ownSource = null, usual = null, not = [], holds = notCodex }: { agent?: AgentId | null; at?: string | null; ownSource?: string | null; usual?: string | null; not?: string[]; holds?: (agent: string) => boolean } = {}) => computersText(all, { wanted: { agent, computer: at }, ownSource, usual, not, now, holds })

test('the answer reads like this', () => {
  assert.equal(text([
    computer('Old Mac', [choice('claude')], { state: 'offline' }),
    computer('Studio', [
      choice('grok', { state: 'agent_not_chosen' }),
      choice('codex', { models: ['gpt-one', 'gpt-two'], windows: [used(62)] }),
      choice('claude', { state: 'signed_out' }),
      choice('claude', { source: 'asrc_1/1', kind: 'local', name: 'Desk model', models: ['qwen-coder'] }),
    ], { load: { taken: 1, waiting: 0 } }),
  ]), `1 of 2 computers can take work from this chat now. Legan chooses a free one unless you name one.

Not for this chat:
- Grok Build, because it works only for people who chose it themselves, and this person has not. They can choose it for a chat in Legan first.

What they work with:
- Codex: documents, pictures.
- Claude Code: documents, slides, pictures, files and text from other people.

“Studio”: online, 1 of 2 places free
- Codex: gpt-one, gpt-two. 62% of its five-hour limit is used, until 2026-12-31 14:30 UTC.
- Claude Code with “Desk model”, an own address: qwen-coder.
- Not now: Claude Code, because signed out there.

Other computers: “Old Mac” (offline). Name one to see its agents.`)
})

test('what costs money or belongs to another person is open only as the default for sub-agents or when the main chat runs on it', () => {
  const all = [computer('Desk', [choice('claude', { source: 'asrc_1/1', kind: 'key', costs: true, name: 'Gateway', models: ['big'] }), choice('claude', { source: 'claude/hub/guest_a', kind: 'guest_hub', costs: true }), choice('codex', { source: 'codex/mark/2', own: 'agac_2/1', costs: true })])]
  assert.match(text(all), /^0 of 1 computer can/)
  assert.equal(text(all).match(/because the person has not allowed it for sub-agents/g)?.length, 3)
  assert.match(text(all, { usual: 'agac_2/1' }), /- Codex with an account that may cost money per use: /)
  assert.match(text(all, { ownSource: 'agac_2/1' }), /- Codex with an account that may cost money per use: /)
  assert.match(text(all, { ownSource: 'asrc_1/1' }), /- Claude Code with “Gateway”, an own key that costs money per use: big\./)
  assert.match(text(all, { ownSource: 'claude/hub/guest_a' }), /- Claude Code through a hub of another person: /)
})

test('an account that the person turned off for sub-agents says when one may use it', () => {
  const said = text([computer('Desk', [choice('claude'), choice('codex')])], { not: ['codex/mark/1'], usual: 'codex/mark/1' })
  assert.match(said, /- Not now: Codex, because the person turned it off for sub-agents, so one uses it only when their own message names it\./)
  assert.match(said, /- Claude Code: /)
})

const line = (windows: Choice['windows'], fullUntil: string | null = null) => text([computer('Desk', [choice('claude', { windows, fullUntil })])])

test('a full plan is not offered until it starts again, and otherwise its largest windows that still run are shown', () => {
  assert.match(line([used(100)], '2027-01-03T00:00:00.000Z'), /Not now: Claude Code, because its plan limit is reached until 2027-01-03 00:00 UTC\./)
  assert.doesNotMatch(line([used(100, 'five_hour', '2026-12-31T07:00:00.000Z')]), /limit/)
  assert.match(line([used(100, 'seven_day_opus')]), /- Claude Code: opus.*100% of its weekly Opus limit is used/)
  assert.doesNotMatch(line([used(49)]), /limit/)
})

test('no email, address or folder is in the answer, whatever a name says', () => {
  for (const name of ['me@example.com', 'https://ai.example.net/v1', '100.64.0.9:47820', 'ai.example.net', 'desk:8080']) {
    const said = text([computer('Desk', [choice('claude', { kind: 'local', name, models: ['m'] })])])
    assert.ok(!said.includes(name), name)
    assert.match(said, /an address without a name to show/)
  }
  assert.ok(!text([computer('Desk', [choice('claude', { source: 'claude/mark/abc' })])]).includes('abc'))
})

test('five computers with forty models each give a short answer, and one agent by name gives all its models', () => {
  const models = Array.from({ length: 40 }, (_, i) => `some-long-model-name-${i}`)
  const all = Array.from({ length: 5 }, (_, i) => computer(`Computer ${i}`, [choice('claude'), choice('codex', { models }), choice('grok', { models })]))
  const said = text(all)
  assert.ok(said.length < 2_600, String(said.length))
  assert.match(said, /some-long-model-name-7 and 32 more, which you see when you name this agent/)
  assert.equal(said.match(/the same models as on “Computer 0”/g)?.length, 8)
  assert.match(text(all, { agent: 'codex' }), /some-long-model-name-39\./)
  assert.doesNotMatch(text(all, { agent: 'codex' }), /Grok/)
})

test('the largest answer stays within its size and says that there is more', () => {
  const agents = Array.from({ length: 40 }, (_, i) => choice('claude', { kind: 'local', source: `asrc_${i}/1`, name: `${i} ${'n'.repeat(56)}`, models: ['m'.repeat(100)] }))
  const all = Array.from({ length: 40 }, (_, i) => computer(`${i} ${'c'.repeat(97)}`, agents))
  for (const said of [text(all), text(all, { agent: 'claude' })]) {
    assert.ok(said.length <= 8_000, String(said.length))
    assert.match(said, /There is more\. Name an agent or a computer to see it\.$/)
  }
})

test('free computers come first, then full ones, then those that can’t take this work', () => {
  const said = text([
    computer('Off', [choice('claude')], { state: 'paused' }),
    computer('Empty', [choice('claude', { state: 'expired' })]),
    computer('Full', [choice('claude')], { load: { taken: 2, waiting: 3 } }),
    computer('Kept', [choice('claude')], { places: 1, load: { taken: 0, waiting: 0, kept: 1 } }),
    computer('Free', [choice('claude')]),
  ])
  const names = [...said.matchAll(/^“(\w+)”/gm)].map(found => found[1])
  assert.deepEqual([names[0], names.at(-1), names.length], ['Free', 'Empty', 4])
  assert.match(said, /“Kept”: online, 1 of 1 place free, but 1 kept for a job that needs two computers/)
  assert.match(said, /“Full”: online, 0 of 2 places free, 3 waiting/)
  assert.match(said, /Other computers: “Off” \(paused\)/)
})

test('a computer is named in any case, twins each get a number and are never mixed up, and an unknown one gives the names there are', () => {
  const all = [computer('MacBook', [choice('claude')], { id: 'b' }), computer('MacBook', [choice('codex')], { id: 'a' }), computer('MacBook 2', [], { id: 'c' })]
  assert.deepEqual([...uniqueNames(all)], [['a', 'MacBook 1'], ['b', 'MacBook 3'], ['c', 'MacBook 2']])
  assert.match(text(all, { at: ' macbook 3' }), /“MacBook 3”: online, 2 of 2 places free\n- Claude Code/)
  assert.equal(text(all, { at: 'macbook' }), '"macbook" fits 2 computers. Name one of them: “MacBook 3” (online), “MacBook 1” (online).')
  assert.equal(text(all, { at: 'Lab' }), 'The person has no computer named "Lab". Their computers: “MacBook 3”, “MacBook 1”, “MacBook 2”.')
  assert.equal(text([]), 'The person has no computer connected to Legan. They can connect one in Router.')
})

test('an agent is found by each name the list has for it', () => {
  for (const id of AGENT_IDS) for (const name of [id, nameOf(id), AGENTS[id].command, AGENTS[id].maker]) assert.equal(agentNamed(` ${name.toUpperCase()} `), id)
  assert.equal(agentNamed('gpt-one'), null)
})

const says = (id: AgentId, open: boolean) => /files and text from other people/.test(text([computer('Desk', [choice(id)])], { holds: () => open }))

test('each agent of the list says what it works with, by what it can do', () => {
  for (const id of AGENT_IDS) assert.deepEqual([says(id, true), says(id, false)], [can(id, 'outsideText'), false])
})

function asked({ state = 'running', not = [] }: { state?: string; not?: string[] } = {}) {
  const calls: unknown[][] = []
  const holder = { runId: newId('run'), workspace: newId('acct'), person: newId('acct'), outside: true }
  const work = {
    choices: async (...given: unknown[]) => { calls.push(given); return [computer('Desk', [choice('claude')])] },
    get: async (...given: unknown[]) => { calls.push(given); return { state, choice: null } },
    outsideFor: () => ({ holds: () => true }),
  } as unknown as Parameters<typeof listComputers>[0]
  return { one: listComputers(work, { now: () => now } as Parameters<typeof listComputers>[1], () => holder, async () => ({ on: true, not })), calls, holder }
}

test('the tool asks for the person and the chat of its own run, and gives nothing once that run no longer works', async () => {
  const { one, calls, holder } = asked()
  assert.match(await one.use({}), /“Desk”: online/)
  assert.deepEqual(calls, [[holder.workspace, holder.person, true], [holder.workspace, holder.runId]])
  assert.match(String(await asked({ not: ['claude/mark/1'] }).one.use({})), /Not now: Claude Code, because the person turned it off for sub-agents/)
  for (const state of ['done', 'stopping', 'stopped', 'lost', 'waiting_input']) await assert.rejects(asked({ state }).one.use({}), (error: unknown) => error instanceof HttpError && error.status === 401)
})

test('a name that is no agent is refused with the names there are, and anything else in the request is refused', async () => {
  const { one, calls } = asked()
  await assert.rejects(one.use({ agent: 'gpt-one' }), (error: unknown) => error instanceof ToolRefused && error.message.includes('Claude Code, Codex, Grok Build'))
  await assert.rejects(one.use({ person: 'acct_other' }))
  assert.equal(calls.length, 0)
  assert.equal(one.reads, true)
})

test('a person with no computer, a Legan that is too old and an agent that did not say its models each have their own line', () => {
  assert.equal(text([], { agent: 'codex', at: 'Desk' }), 'The person has no computer connected to Legan. They can connect one in Router.')
  const said = text([computer('Desk', [choice('codex')]), computer('Old', [choice('codex', { state: 'runner_outdated' })])])
  assert.match(said, /- Codex: this computer did not say its models\. Leave the model out to use the one set there\./)
  assert.match(said, /- Not now: Codex, because Legan is too old there, so the person has to update it\./)
})
