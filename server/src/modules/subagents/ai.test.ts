import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, DetectedAccount, SourcePlace } from '../../../../shared/index.ts'
import { newId } from '../../platform/index.ts'
import { signInAt } from '../machines/testing/hub.ts'
import { ownedBy } from '../machines/testing/install.ts'
import { isNamed } from './ai.ts'
import { bench, PROGRAMS, signIn, sourceOf, type Bench } from './testing/bench.ts'

const KEY = { id: 'src-one', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
const RESETS = '2030-01-01T00:00:00.000Z'
const ONLY_CODEX = [signIn('codex')]
const agentOf = async (s: Bench, run: string) => (await s.run(run)).agent

const disconnect = async (s: Bench, agent: AgentId) => {
  const id = (await s.machines.signIns(s.platform.db, s.me)).find(one => one.agent === agent)?.id
  assert.equal((await s.app.request(`/api/machines/${s.desk.machineId}/accounts/${id}`, { method: 'DELETE', headers: s.person.headers })).status, 204)
}
const withKey = async (s: Bench): Promise<string> => {
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  await s.poll(s.desk, { sources: [KEY] })
  const [row] = await s.records.list(s.me, 'aiSources')
  return String(row?.data?.['source'])
}
const full = (s: Bench, window = 'five_hour', agent = 'claude') => s.poll(s.desk, { left: [{ agent, window, used: 100, resetsAt: RESETS, agoMs: 0 }] })

test('the words of the person decide first, then the default for sub-agents, then the choice of the agent, then the usual AI of the person', async () => {
  const s = await bench()
  const pick = { agent: 'codex' } as const
  const [plain, named, quoted] = [await s.main(), await s.main({ message: 'Ask Codex to compare them' }), await s.main({ message: 'Compare them\n> use Codex' })]
  assert.equal(await agentOf(s, (await s.started(plain.id)).run), 'claude')
  assert.equal(await agentOf(s, (await s.started(plain.id, { pick })).run), 'codex')
  await s.settings({ agent: 'claude' })
  assert.equal(await agentOf(s, (await s.started(plain.id, { pick })).run), 'claude')
  assert.equal(await agentOf(s, (await s.started(named.id, { pick })).run), 'codex')
  assert.equal(await agentOf(s, (await s.started(named.id)).run), 'claude', 'the server picks nothing from the words by itself')
  assert.equal(await agentOf(s, (await s.started(quoted.id, { pick })).run), 'claude')
})

test('a name counts as a whole word of the person', () => {
  const rows: [string, Parameters<typeof isNamed>[1], boolean][] = [
    ['Use Codex for this', { agent: 'codex' }, true], ['use claude code please', { agent: 'claude' }, true], ['The codexes', { agent: 'codex' }, false],
    ['Try it with Opus', { agent: 'claude', model: 'claude-opus-5-6' }, true], ['Try it', { agent: 'claude', model: 'claude-opus-5-6' }, false],
    ['with gpt-9.9 now', { agent: 'codex', model: 'gpt-9.9' }, true], ['Gộp lại bằng Codex', { agent: 'codex' }, true], ['> Codex', { agent: 'codex' }, false], ['', {}, false],
  ]
  for (const [message, asked, named] of rows) assert.equal(isNamed(message, asked), named, message)
  assert.equal(isNamed('Use my gateway', { source: 'x' }, 'My gateway'), true)
})

test('an account that is turned off starts nothing, also when the person’s message names it', async () => {
  const s = await bench()
  const main = await s.main({ message: 'Use Codex' })
  await disconnect(s, 'codex')
  const before = await s.chats()
  for (const pick of [{ agent: 'codex' }, { source: sourceOf('codex') }] as const) {
    const answer = await s.refused(main.id, { pick })
    assert.equal(answer.reason, 'turned_off')
    assert.match(answer.text, /can turn it on in Router/)
    assert.ok(answer.choices?.some(choice => choice.agent === 'claude'))
    assert.ok(!answer.choices?.some(choice => choice.agent === 'codex'))
  }
  assert.deepEqual(await s.chats(), before)
})

test('an account that is turned off after the choice and before the start starts nothing', async () => {
  const s = await bench()
  const main = await s.main()
  const { limit } = s.runs.chats
  s.runs.chats.limit = async (...given) => {
    s.runs.chats.limit = limit
    await disconnect(s, 'codex')
    return limit(...given)
  }
  const before = await s.chats()
  assert.equal((await s.refused(main.id, { pick: { agent: 'codex' } })).reason, 'turned_off')
  assert.deepEqual(await s.chats(), before)
})

test('an account that is turned off for sub-agents is used only when the person’s message names it', async () => {
  const s = await bench()
  const not = [sourceOf('codex')]
  await s.settings({ not })
  const [main, named] = [await s.main(), await s.main({ message: 'Ask Codex to compare them' })]
  const before = await s.chats()
  const answer = await s.refused(main.id, { pick: { agent: 'codex' } })
  assert.equal(answer.reason, 'only_named')
  assert.ok(answer.choices?.some(choice => choice.agent === 'claude'))
  assert.ok(!answer.choices?.some(choice => choice.agent === 'codex'))
  assert.deepEqual(await s.chats(), before)
  assert.equal(await agentOf(s, (await s.started(main.id)).run), 'claude')
  assert.equal(await agentOf(s, (await s.started(named.id, { pick: { agent: 'codex' } })).run), 'codex')
})

test('a default that is turned off for sub-agents starts nothing and names Router, and the wish of the agent is tried next', async () => {
  const s = await bench()
  await s.settings({ source: sourceOf('codex'), not: [sourceOf('codex')] })
  const main = await s.main()
  const answer = await s.refused(main.id)
  assert.equal(answer.reason, 'only_named')
  assert.match(answer.text, /^The default for sub-agents can’t work now: .*choose another default for sub-agents in Router/)
  assert.equal(await agentOf(s, (await s.started(main.id, { pick: { agent: 'claude' } })).run), 'claude')
})

test('an account that is turned off for sub-agents after the choice and before the start starts nothing', async () => {
  const s = await bench()
  const main = await s.main()
  const { limit } = s.runs.chats
  s.runs.chats.limit = async (...given) => {
    s.runs.chats.limit = limit
    await s.settings({ not: [sourceOf('codex')] })
    return limit(...given)
  }
  const before = await s.chats()
  assert.equal((await s.refused(main.id, { pick: { agent: 'codex' } })).reason, 'only_named')
  assert.deepEqual(await s.chats(), before)
})

test('an agent that works only for people who chose it counts as chosen when it is the default for sub-agents', async () => {
  const s = await bench()
  const main = await s.main()
  assert.equal((await s.refused(main.id, { pick: { agent: 'grok' } })).reason, 'agent_not_chosen')
  await s.settings({ agent: 'grok', source: sourceOf('grok') })
  assert.equal(await agentOf(s, (await s.started(main.id)).run), 'grok')
})

test('a list of turned-off accounts that can’t be read turns sub-agents off', async () => {
  const s = await bench()
  const main = await s.main()
  await s.settings({ not: 'codex' })
  assert.equal((await s.refused(main.id)).reason, 'off')
})

test('a paid key is used only as the default for sub-agents or when the chat runs on it, not because a message names it', async () => {
  const s = await bench()
  const source = await withKey(s)
  const main = await s.main({ message: 'Use My gateway' })
  const answer = await s.refused(main.id, { pick: { source } })
  assert.equal(answer.reason, 'costs')
  assert.match(answer.text, /default for sub-agents in Router/)
  assert.ok(!answer.choices?.some(choice => choice.source === source))
  await s.settings({ source })
  assert.equal((await s.run((await s.started(main.id)).run)).choice?.source, source)
  await s.settings({})
  const paid = await s.main({ pick: { source, chosen: true } })
  assert.equal((await s.run((await s.started(paid.id, { pick: { source } })).run)).choice?.source, source)
})

test('a plan signed in with a key of the company that sells the AI costs money too', async () => {
  const s = await bench({ accounts: [signIn('codex'), signIn('claude', { method: 'api_key' })] })
  const main = await s.main({ pick: { agent: 'codex', chosen: true } })
  assert.equal((await s.refused(main.id, { pick: { agent: 'claude' } })).reason, 'costs')
})

const ELSEWHERE = { host: 'ai.example.net', custom: false }
const SENT_ELSEWHERE: [string, 'claude' | 'codex', Partial<DetectedAccount>][] = [
  ['a Claude account', 'claude', { address: ELSEWHERE }],
  ['a token of Claude', 'claude', { method: 'oauth_token', fingerprint: null, address: { ...ELSEWHERE, custom: true } }],
  ['a ChatGPT account', 'codex', { address: ELSEWHERE }],
]
for (const [name, agent, over] of SENT_ELSEWHERE) test(`${name} that sends its work to another address costs money`, async () => {
  const other = agent === 'claude' ? 'codex' : 'claude'
  const s = await bench({ accounts: [signIn(other), signIn(agent, over)] })
  const main = await s.main({ pick: { agent: other, chosen: true } })
  assert.equal((await s.refused(main.id, { pick: { agent } })).reason, 'costs')
  if (over.method) return
  await s.poll(s.desk, { accounts: [signIn(other), signIn(agent)] })
  await s.started(main.id, { pick: { agent } })
})

test('a report that says less about an account counts what it says of the address, and otherwise what was known', async () => {
  const s = await bench({ accounts: [signIn('codex'), signIn('claude')] })
  const main = await s.main({ pick: { agent: 'codex', chosen: true } })
  const reports = async (over: Partial<DetectedAccount>) => {
    await s.poll(s.desk, { accounts: [signIn('codex'), signIn('claude', over)] })
    const [now] = (await s.machines.signIns(s.platform.db, s.me)).filter(one => one.agent === 'claude')
    return now?.elsewhere
  }
  assert.equal(await reports({ mark: null, address: ELSEWHERE }), ELSEWHERE.host)
  assert.equal((await s.refused(main.id, { pick: { agent: 'claude' } })).reason, 'costs')
  assert.equal(await reports({ address: ELSEWHERE }), ELSEWHERE.host)
  assert.equal(await reports({ mark: null, address: undefined }), ELSEWHERE.host)
  assert.equal(await reports({ mark: null }), null)
})

test('an account that Legan can’t read may cost money', async () => {
  const s = await bench({ accounts: ONLY_CODEX })
  const main = await s.main({ pick: { agent: 'codex', chosen: true } })
  assert.equal((await s.refused(main.id, { pick: { agent: 'claude' } })).reason, 'costs')
})

test('the hub of another person is used only as the default for sub-agents or when the chat runs on it', async () => {
  const s = await bench()
  const main = await s.main({ message: 'Use the hub of Linh' })
  const source = 'claude/hub/guest-1'
  const place = { source, own: source, agent: 'claude', label: 'Linh’s hub', machine: s.desk.machineId, machineName: 'Desk', owner: s.me, state: 'ready', on: true, shares: false, hub: 'Linh', guest: true } satisfies SourcePlace
  s.machines.hubs.places = async () => [place]
  const answer = await s.refused(main.id, { pick: { source } })
  assert.equal(answer.reason, 'costs')
  assert.match(answer.text, /belongs to another person/)
})

test('a plan at its limit refuses at once with the time and the other choices, and a window of another model doesn’t count', async () => {
  const s = await bench()
  const main = await s.main()
  await full(s, 'seven_day_opus')
  await s.started(main.id, { pick: { agent: 'claude', model: 'claude-sonnet-5-6' } })
  assert.equal((await s.refused(main.id, { pick: { agent: 'claude', model: 'claude-opus-5-6' } })).reason, 'plan_limit')
  await full(s)
  const answer = await s.refused(main.id)
  assert.deepEqual([answer.reason, answer.until, answer.choices?.map(choice => choice.agent).includes('codex'), answer.choices?.some(choice => choice.agent === 'claude')], ['plan_limit', RESETS, true, false])
})

test('an account whose last run ended on its limit is refused too', async () => {
  const s = await bench()
  const main = await s.main({ pick: { agent: 'codex', chosen: true } })
  const sub = await s.started(main.id, { pick: { agent: 'claude' } })
  await s.report(await s.works(sub.run), [{ type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt: RESETS } }])
  const answer = await s.refused(main.id, { pick: { agent: 'claude' } })
  assert.deepEqual([answer.reason, answer.until], ['plan_limit', RESETS])
})

test('a default that can’t work is refused with why, and the agent’s own choice counts when it made one', async () => {
  const s = await bench()
  await s.settings({ agent: 'claude' })
  const main = await s.main({ pick: { agent: 'codex', chosen: true } })
  await full(s)
  const answer = await s.refused(main.id)
  assert.equal(answer.reason, 'plan_limit')
  assert.match(answer.text, /^The default for sub-agents can’t work now/)
  const own = await s.start(main.id, { pick: { agent: 'codex' } })
  assert.ok(own.ok)
  assert.equal(await agentOf(s, own.subagent.run), 'codex')
  assert.match(own.note ?? '', /default for sub-agents can’t work now/)
})

test('the usual AI is not changed in silence when it can’t hold text from outside', async () => {
  const s = await bench()
  await s.settings({}, { agent: 'codex' })
  await s.write('issues', 'MAIL', { title: 'Mail', description: 'Read', project: null, outside: true })
  const main = await s.main({ issueId: 'MAIL' })
  const answer = await s.refused(main.id)
  assert.equal(answer.reason, 'not_held')
  assert.match(answer.text, /Codex/)
  assert.equal(await agentOf(s, (await s.started(main.id, { pick: { agent: 'claude' } })).run), 'claude')
})

test('an AI that is not ready is refused, not left waiting', async () => {
  const s = await bench({ accounts: ONLY_CODEX })
  await s.poll(s.desk, { agents: PROGRAMS.map(one => (one.id === 'claude' ? { ...one, problem: 'signed_out' } : one)) })
  const main = await s.main({ pick: { agent: 'codex', chosen: true } })
  const answer = await s.refused(main.id, { pick: { agent: 'claude' } })
  assert.equal(answer.reason, 'not_ready')
  assert.deepEqual(answer.choices?.map(choice => choice.agent), ['codex'])
})

const twoComputers = async () => {
  const s = await bench()
  const lab = await s.pair('Lab')
  await s.poll(lab)
  await s.roomy(lab)
  const at = async (run: string) => { const found = await s.run(run); return [found.agent, found.requestedMachineId] }
  const away = async () => { s.platform.clock.advance(600_000); await s.poll(s.desk) }
  return { s, lab, at, away }
}

test('a sub-agent runs on the computer that is named, with an agent, with an account and with only the computer', async () => {
  const { s, lab, at } = await twoComputers()
  const main = await s.main()
  const { machineId: machine } = lab
  for (const [pick, agent] of [[{ agent: 'codex', machine }, 'codex'], [{ source: sourceOf('codex'), machine }, 'codex'], [{ machine }, 'claude']] as const) {
    const sub = await s.started(main.id, { pick })
    assert.deepEqual(await at(sub.run), [agent, machine])
    const [spec] = await s.poll(lab)
    assert.equal(spec?.id, sub.run)
    await s.subagents.stop(s.me, s.me, (await s.run(main.id)).sessionId, sub.session, 'person')
  }
})

test('only a computer: the default agent there, otherwise the first that is ready, and a refusal when none is', async () => {
  const { s, lab, at } = await twoComputers()
  const main = await s.main()
  const pick = { machine: lab.machineId }
  const without = (...out: string[]) => s.poll(lab, { accounts: [], agents: PROGRAMS.map(one => (out.includes(one.id) ? { ...one, problem: 'signed_out' } : one)) })
  await s.settings({}, { agent: 'codex' })
  assert.deepEqual(await at((await s.started(main.id, { pick })).run), ['codex', lab.machineId])
  await s.poll(lab, { accounts: [signIn('claude')], agents: PROGRAMS.map(one => (one.id === 'claude' ? one : { ...one, problem: 'signed_out' })) })
  const answered = await s.start(main.id, { pick })
  assert.ok(answered.ok)
  assert.deepEqual(await at(answered.subagent.run), ['claude', lab.machineId])
  assert.match(JSON.stringify(answered), /Codex, the usual AI of the person, can’t work there now/)
  await without('claude', 'codex', 'grok')
  const answer = await s.refused(main.id, { pick })
  assert.equal(answer.reason, 'not_ready')
  assert.match(answer.text, /that computer/)
})

test('a computer that is offline or paused is refused and never changed for another one', async () => {
  const { s, lab, away } = await twoComputers()
  const main = await s.main()
  await s.machines.setPaused(s.me, lab.machineId, true)
  for (const pick of [{ machine: lab.machineId }, { agent: 'claude', machine: lab.machineId }] as const) assert.match((await s.refused(main.id, { pick })).text, /“Lab” is paused/)
  await s.machines.setPaused(s.me, lab.machineId, false)
  const twin = await s.main()
  await away()
  const before = await s.chats()
  for (const pick of [{ machine: lab.machineId }, { source: sourceOf('claude'), machine: lab.machineId }] as const) {
    const answer = await s.refused(twin.id, { pick })
    assert.deepEqual([answer.reason, answer.text.startsWith('“Lab” is offline')], ['not_ready', true])
  }
  assert.deepEqual(await s.chats(), before)
})

test('a computer of another person and one that doesn’t exist are refused alike', async () => {
  const { s } = await twoComputers()
  const theirs = await s.pair('Theirs', newId('acct'))
  await s.poll(theirs)
  const main = await s.main()
  const answers = await Promise.all([theirs.machineId, newId('mach')].map(machine => s.refused(main.id, { pick: { agent: 'claude', machine } })))
  assert.equal(answers[0]?.reason, 'unknown_computer')
  assert.deepEqual(answers[0], answers[1])
})

test('a computer that goes away after the choice and before the start starts nothing', async () => {
  const { s, lab } = await twoComputers()
  const main = await s.main()
  const { limit } = s.runs.chats
  s.runs.chats.limit = async (...given) => {
    s.runs.chats.limit = limit
    await s.machines.setPaused(s.me, lab.machineId, true)
    return limit(...given)
  }
  assert.match((await s.refused(main.id, { pick: { agent: 'claude', machine: lab.machineId } })).text, /“Lab” is paused/)
})

test('the default for sub-agents decides the AI and the agent the computer, and a paid key stays closed there', async () => {
  const { s, lab, at } = await twoComputers()
  await s.settings({ agent: 'codex' })
  const main = await s.main()
  assert.deepEqual(await at((await s.started(main.id, { pick: { agent: 'claude', machine: lab.machineId } })).run), ['codex', lab.machineId])
  assert.deepEqual(await at((await s.started(main.id, { pick: { machine: lab.machineId } })).run), ['codex', lab.machineId])
  await s.settings({})
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  await s.poll(lab, { sources: [KEY] })
  const [row] = await s.records.list(s.me, 'aiSources')
  assert.equal((await s.refused(main.id, { pick: { source: String(row?.data?.['source']), machine: lab.machineId } })).reason, 'costs')
})

for (const [name, kinds, pays] of [['a paid key', ['key'], true], ['an AI on the person’s own computer', ['local'], false], ['both', ['local', 'key'], true]] as const) test(`the person’s own hub with ${name} ${pays ? 'costs, and is no choice' : 'costs nothing'}`, async () => {
  const s = await bench()
  const source = await s.hub('Hub box', kinds)
  const main = await s.main({ message: 'Use the hub' })
  if (!pays) return void assert.equal((await s.run((await s.started(main.id, { pick: { source } })).run)).choice?.source, source)
  const answer = await s.refused(main.id, { pick: { source } })
  assert.equal(answer.reason, 'costs')
  assert.match(answer.text, /may cost money for each use/)
  assert.ok(answer.choices?.length && !answer.choices.some(choice => choice.source === source))
  await s.settings({ source })
  assert.equal((await s.run((await s.started(main.id)).run)).choice?.source, source)
})

test('an AI on the computer of another person in the workspace is not used', async () => {
  const s = await bench({ accounts: ONLY_CODEX })
  const theirs = await s.pair('Theirs', newId('acct'))
  await s.poll(theirs, { accounts: [signIn('claude', { fingerprint: '9'.repeat(64), mark: '9'.repeat(64) })] })
  const main = await s.main({ pick: { agent: 'codex', chosen: true } })
  const answer = await s.refused(main.id, { pick: { source: `claude/mark/${'9'.repeat(64)}` } })
  assert.ok(!answer.choices?.some(choice => choice.source.endsWith('9')))
  assert.doesNotMatch(answer.text, /m•••@claude/)
})

const disconnectAt = async (s: Bench, computer: string, agent: AgentId) => {
  const id = await signInAt(s.platform.db, computer, agent)
  assert.equal((await s.app.request(`/api/machines/${computer}/accounts/${id}`, { method: 'DELETE', headers: s.person.headers })).status, 204)
}

for (const moment of ['before the choice', 'after the choice and before the start']) test(`an account that is turned off on the named computer ${moment} starts nothing, though it is on elsewhere`, async () => {
  const { s, lab } = await twoComputers()
  const main = await s.main()
  const { limit } = s.runs.chats
  if (moment === 'before the choice') await disconnectAt(s, lab.machineId, 'codex')
  else s.runs.chats.limit = async (...given) => {
    s.runs.chats.limit = limit
    await disconnectAt(s, lab.machineId, 'codex')
    return limit(...given)
  }
  assert.equal((await s.refused(main.id, { pick: { agent: 'codex', machine: lab.machineId } })).reason, 'turned_off')
  await s.started(main.id, { pick: { agent: 'codex' } })
})

test('what is turned off on the computer of another person is refused as somebody else’s, without a word on its state', async () => {
  const s = await bench({ accounts: ONLY_CODEX })
  const [theirs, mark] = [await s.pair('Theirs'), '9'.repeat(64)]
  await s.poll(theirs, { accounts: [signIn('claude', { fingerprint: mark, mark })] })
  await disconnectAt(s, theirs.machineId, 'claude')
  await ownedBy(s.platform.db, theirs.machineId, newId('acct'))
  const main = await s.main({ pick: { agent: 'codex', chosen: true } })
  const off = await s.refused(main.id, { pick: { source: `claude/mark/${mark}` } })
  assert.equal(off.reason, 'not_your_source')
  assert.doesNotMatch(off.text, /turned off|Theirs|Claude/)
})
