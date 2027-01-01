import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { setReason } from '../runs/testing/kept.ts'
import { AT_ONCE } from './limits.ts'
import { bench, signIn, sourceOf, turn, type Bench } from './testing/bench.ts'
import { toolsOf } from './testing/tools.ts'

const subs = (s: Bench, main: string) => s.subagents.list(s.me, main as RunId)
const part = (more: object = {}) => ({ subagents: [{ key: 'one', title: 'Part', task: 'Read it', ...more }] })

const called = (name: string, one: object) => (name === 'message_chat' ? { messages: [one] } : one)

test('one call starts three sub-agents, each with its own AI, without a look at the computers first', async () => {
  const s = await bench()
  await s.done(await s.main({ pick: { agent: 'grok', chosen: true } }))
  const main = await s.main({ message: 'Ask Codex and Grok Build too' })
  const { begin } = await toolsOf(s, main.id)
  const said = await begin({ title: 'Prices', agent: 'Codex' }, { title: 'Contract', agent: 'grok build' }, { title: 'Sums' })
  assert.match(said, /^Started 3 of 3\.\n\nA1 “Prices”: Codex\.\nA2 “Contract”: Grok Build.*\.\nA3 “Sums”: Claude Code.*\.\n\nEnd your turn now.*when all of them are done/)
  const all = await subs(s, main.id)
  assert.deepEqual(await Promise.all(all.map(async one => (await s.run(one.run)).agent)), ['codex', 'grok', 'claude'])
  assert.deepEqual(all.map(({ title }) => title), ['Prices', 'Contract', 'Sums'])
})

test('a part that can’t start says why, and the others start', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, refuses } = await toolsOf(s, main.id)
  const said = await begin({ agent: 'gemini' }, { computer: 'Lab' }, { title: 'Good' })
  assert.match(said, /^Started 1 of 3\./)
  assert.match(said, /Not started, “Part 0”: Legan knows no agent named "gemini"\./)
  assert.match(said, /Not started, “Part 1”: The person has no computer named "Lab"\. Their computers: “Desk”\./)
  assert.match(said, /A1 “Good”: /)
  const nothing = await refuses('start_subagent', part({ key: 'other', agent: 'gemini' }))
  assert.doesNotMatch(nothing, /End your turn/)
  assert.equal((await subs(s, main.id)).length, 1)
})

test('the same key never starts a second sub-agent, in one call, in the next one and in a later request', async () => {
  const s = await bench()
  const main = await s.main({ sessionId: 'talk' })
  const { begin, says } = await toolsOf(s, main.id)
  assert.match(await begin({ key: 'one', title: 'First' }, { key: 'one', title: 'Second' }), /Not started, “Second”: Another part of this call has the same key\./)
  const [first] = await subs(s, main.id)
  assert.match(await says('start_subagent', part({ computer: 'Gone' })), /^A1 “First”: this key started it before, so nothing new started\. If the task in this call was a different one, it was not given\. It still goes on\./)
  await s.done(await s.works(first!.run))
  await s.done(main)
  const later = await s.main({ sessionId: 'talk' })
  const again = await (await toolsOf(s, later.id)).says('start_subagent', part())
  assert.equal(again, 'A1 “First”: this key started it before, so nothing new started. If the task in this call was a different one, it was not given. It is done. For other work, use a new key.')
  assert.deepEqual((await subs(s, later.id)).map(({ session }) => session), [first!.session])
})

test('the key of a deleted sub-agent, also when its chat came back, is refused with what to do', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, refuses } = await toolsOf(s, main.id)
  await begin({ key: 'one' })
  const [first] = await subs(s, main.id)
  const chat = (await s.records.get(s.me, 'agentSessions', first!.session))?.data
  await s.write('agentSessions', first!.session, null)
  await s.drain()
  assert.match(await refuses('start_subagent', part()), /deleted the chat.*start a new.*with a new key/)
  await s.write('agentSessions', first!.session, chat as object)
  assert.match(await refuses('start_subagent', part()), /new key/)
  assert.equal((await subs(s, main.id)).length, 0)
})

test('a name stays with its sub-agent after another one is deleted, and the name of the deleted one is refused', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, says, refuses } = await toolsOf(s, main.id)
  await begin({ title: 'One' }, { title: 'Two' })
  const [first, second] = await subs(s, main.id)
  await s.write('agentSessions', first!.session, null)
  await s.drain()
  for (const [name, more] of [['stop_subagent', {}], ['message_chat', { message: 'Go on' }]] as const) assert.match(await refuses(name, called(name, { chat: 'A1', ...more })), /no sub-agent named "A1"\. It has A2 “Two”\..*start a new sub-agent with a new key/)
  assert.match(await begin({ key: 'three', title: 'Three' }), /A3 “Three”/)
  assert.match(await says('stop_subagent', { chat: 'A2' }), /^A2 “Two” is stopped/)
  assert.deepEqual((await subs(s, main.id)).map(({ session, goesOn }) => [session === second!.session, goesOn]), [[true, false], [false, true]])
})

test('half a character in a task, a title, a key or a message is made whole and starts', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, says } = await toolsOf(s, main.id)
  assert.match(await begin({ key: 'k\ud83d', title: 'Title \ud83d', task: 'Read \ud83d it' }), /^Started 1 of 1/)
  const [one] = await subs(s, main.id)
  assert.ok((await s.run(one!.run)).message.isWellFormed())
  await s.done(await s.works(one!.run))
  assert.match(await says('message_chat', { messages: [{ chat: 'A1', message: 'And \udc00 this' }] }), /has its next task/)
  assert.ok((await s.run((await subs(s, main.id))[0]!.run)).message.isWellFormed())
})

test('files go along by their name in the folder, and an unknown one gives the names there are', async () => {
  const s = await bench()
  const inputs = [await s.file('plan.md'), await s.file('offer.md')]
  const main = await s.main({ inputs })
  const { begin, refuses } = await toolsOf(s, main.id)
  assert.match(await refuses('start_subagent', part({ files: ['secret.md'] })), /no file named “secret\.md”.*“inputs\/plan\.md”, “inputs\/offer\.md”/)
  await begin({ files: ['plan.md', './inputs/offer.md'] })
  assert.deepEqual((await s.run((await subs(s, main.id))[0]!.run)).inputs.map(({ fileId }) => fileId), inputs.map(({ fileId }) => fileId))
})

test('a file by its name is told as it was when the turn began, unless the computer looked at it first or the call has its id', async () => {
  const s = await bench()
  const inputs = [await s.file('plan.md'), await s.file('offer.md')]
  const main = await s.main({ inputs })
  const [older, newer] = [await toolsOf(s, main.id), await toolsOf(s, main.id, undefined, { filesSent: true })]
  const said = await older.begin({ key: 'one', files: ['plan.md', inputs[1]!.fileId] })
  assert.match(said, /“inputs\/plan\.md” went along as it was when this turn began\. What you changed since then is not in it\./)
  assert.doesNotMatch(said, /offer/)
  assert.doesNotMatch(await newer.begin({ key: 'two', files: ['plan.md'] }), /went along as/)
  assert.doesNotMatch(await older.begin({ key: 'three', files: [inputs[0]!.fileId] }), /went along as/)
})

test('the person’s own hub is offered and used without a paid key, and with one only as the default for sub-agents', async () => {
  for (const kinds of [['key'], ['local'], ['local', 'key']] as const) {
    const s = await bench()
    const source = await s.hub('Hub box', kinds)
    const main = await s.main()
    const { says, use } = await toolsOf(s, main.id)
    const agent = 'Claude Code through the hub on Hub box'
    const pays = kinds.some(kind => kind === 'key')
    const list = await says('list_computers')
    assert.equal(/Not now: Claude Code through the hub.*has not allowed it for sub-agents/.test(list), pays, list)
    const answer = await use('start_subagent', part({ agent }))
    assert.deepEqual([answer.isError, /may cost money/.test(answer.text)], [pays, pays], answer.text)
    if (!pays) continue
    assert.match(answer.text, /You can use: (?!.*through the hub)/)
    await s.settings({ source })
    assert.doesNotMatch(await says('list_computers'), /has not allowed it/)
    await says('start_subagent', part({ key: 'two', agent }))
    assert.equal((await s.run((await subs(s, main.id)).at(-1)!.run)).choice?.source, source)
  }
})

test('each name that a refusal gives works when it is used', async () => {
  const s = await bench()
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  await s.poll(s.desk, { sources: [{ id: 'src-one', agent: 'claude', name: 'Gateway', kind: 'local', host: 'ai.example.net', model: 'big', rev: 1, problem: null }] })
  const source = await s.hub('Hub box', ['key'])
  assert.ok(source)
  const main = await s.main()
  const { refuses, says } = await toolsOf(s, main.id)
  const said = await refuses('start_subagent', part({ agent: 'Claude Code through the hub on Hub box' }))
  const names = /You can use: (.*)\.$/.exec(said)?.[1]?.split('; ') ?? []
  assert.ok(names.length >= 3 && names.some(name => name.includes('Gateway')), said)
  for (const [i, agent] of names.entries()) {
    await says('start_subagent', part({ key: `k${i}`, agent }))
    await says('stop_subagent', { chat: `A${i + 1}` })
  }
})

test('a plan at its limit is not offered and not started, with one time in both', async () => {
  const s = await bench()
  const resetsAt = new Date(s.platform.clock.now().getTime() + 3_600_000).toISOString()
  await s.poll(s.desk, { left: [{ agent: 'codex', window: 'five_hour', used: 100, resetsAt, agoMs: 0 }] })
  const main = await s.main()
  const { says, refuses } = await toolsOf(s, main.id)
  const until = `until ${resetsAt.slice(0, 16).replace('T', ' ')} UTC`
  assert.ok((await says('list_computers')).includes(`Not now: Codex, because its plan limit is reached ${until}`))
  assert.ok((await refuses('start_subagent', part({ agent: 'codex' }))).includes(`is at its plan limit ${until}. Choose another AI`))
})

test('an account whose last run ended on its limit is not offered either', async () => {
  const s = await bench()
  const resetsAt = new Date(s.platform.clock.now().getTime() + 3_600_000).toISOString()
  const main = await s.main({ message: 'Ask Codex' })
  const { begin, says } = await toolsOf(s, main.id)
  await begin({ agent: 'codex' })
  await s.report(await s.works((await subs(s, main.id))[0]!.run), [{ type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt } }])
  assert.match(await says('list_computers'), /Not now: Codex, because its plan limit is reached until/)
})

test('the state of each sub-agent is told with its computer and its newest step', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, says } = await toolsOf(s, main.id)
  assert.equal(await says('check_subagents'), 'This chat has no sub-agent.')
  await begin({ title: 'Prices' }, { title: 'Contract' }, { title: 'Sums' })
  const [one, two] = await subs(s, main.id)
  await s.report(await s.works(one!.run), [{ type: 'step', id: 'a', tool: 'Read', label: 'Reading old.md', detail: 'secret-detail' }, { type: 'step', id: 'b', tool: 'Read', label: 'Reading offer.md', detail: '' }])
  await s.done(await s.works(two!.run), { text: 'The secret answer' })
  s.platform.clock.advance(4 * 60_000)
  const said = await says('check_subagents')
  assert.match(said, /A1 “Prices”: works for 4 minutes, .*on “Desk”\. Newest step: “Reading offer\.md”/)
  assert.match(said, /A2 “Contract”: done\. What it wrote comes with your next turn/)
  assert.match(said, /2 of 3 still go on/)
  assert.doesNotMatch(said, /secret|old\.md/)
})

test('a sub-agent of another chat is not seen, stopped or written to', async () => {
  const s = await bench()
  const [main, other] = [await s.main(), await s.main()]
  await (await toolsOf(s, other.id)).begin({ title: 'Theirs' })
  const { says, refuses } = await toolsOf(s, main.id)
  assert.equal(await says('check_subagents'), 'This chat has no sub-agent.')
  const [theirs] = await subs(s, other.id)
  for (const chat of ['A1', theirs!.session]) for (const [name, more] of [['stop_subagent', {}], ['message_chat', { message: 'Go on' }]] as const) assert.equal(await refuses(name, called(name, { chat, ...more })), 'This chat has no sub-agent.')
  assert.equal((await subs(s, other.id))[0]?.goesOn, true)
})

test('a sub-agent is stopped by its name, once', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, says } = await toolsOf(s, main.id)
  await begin({ title: 'One' }, { title: 'Two' })
  assert.match(await says('stop_subagent', { chat: 'a2' }), /^A2 “Two” is stopped\./)
  assert.deepEqual((await subs(s, main.id)).map(({ goesOn }) => goesOn), [true, false])
  assert.match(await says('stop_subagent', { chat: 'A2' }), /had ended before/)
  const { rows } = await s.platform.db.query<{ stopped_by: string | null }>('select stopped_by from subagents_starts order by n')
  assert.deepEqual(rows.map(row => row.stopped_by), [null, 'main_agent'])
})

test('a message goes to a sub-agent that has ended, once, and not to one that works', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, says, refuses, use } = await toolsOf(s, main.id)
  await begin({ title: 'One' })
  const next = { messages: [{ chat: 'A1', message: 'Now the second offer' }] }
  assert.match(await refuses('message_chat', next), /^A1 “One” still works, so it can’t take a message now\./)
  const [first] = await subs(s, main.id)
  await s.done(await s.works(first!.run))
  const both = await Promise.all([use('message_chat', next), use('message_chat', next)])
  assert.ok(both.some(({ isError }) => !isError), JSON.stringify(both))
  assert.match(await says('message_chat', next), /^A1 “One” has this message already, so nothing was sent twice\./)
  assert.match(await refuses('message_chat', { messages: [{ chat: 'A1', message: 'Now the third offer' }] }), /still works/)
  const [now] = await subs(s, main.id)
  assert.equal(now?.session, first?.session)
  assert.notEqual(now?.run, first?.run)
  assert.equal((await s.run(now!.run)).message, 'Now the second offer')
  await s.done(await s.works(now!.run))
  await says('message_chat', next)
  assert.notEqual((await subs(s, main.id))[0]?.run, now?.run)
  const { rows: [count] } = await s.platform.db.query<{ n: number }>('select count(*)::int as n from subagents_starts')
  assert.equal(count?.n, 3)
  assert.equal(await says('message_chat', { messages: [{ chat: '@Chat-7f3k2a9b', message: 'Hello', kind: 'ask' }] }), 'asked chat-7f3k2a9b')
  assert.equal(await says('message_chat', { messages: [{ chat: 'chat-7f3k2a9b', message: 'Do it', kind: 'work' }] }), 'gave chat-7f3k2a9b')
  assert.equal(await says('stop_subagent', { chat: 'chat-7f3k2a9b' }), 'took back chat-7f3k2a9b')
  assert.match(await refuses('message_chat', { messages: [{ chat: 'chat-7f3k2a9b', message: 'Hello' }] }), /“ask” for a question .*, or “work” for a task .*This message was not sent/)
})

test('two different messages at once: one is sent, and the other is refused', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, use } = await toolsOf(s, main.id)
  await begin({})
  await s.done(await s.works((await subs(s, main.id))[0]!.run))
  const both = await Promise.all(['First', 'Second'].map(message => use('message_chat', { messages: [{ chat: 'A1', message }] })))
  assert.deepEqual(both.map(({ isError }) => isError).toSorted(), [false, true], JSON.stringify(both))
  const sent = both.findIndex(({ isError }) => !isError)
  assert.equal((await s.run((await subs(s, main.id))[0]!.run)).message, ['First', 'Second'][sent])
})

test('a question for the main chat can be answered, and one for the person can’t', async () => {
  for (const hears of ['main', 'person'] as const) {
    const s = await bench()
    const main = await s.main()
    const { begin, says, use } = await toolsOf(s, main.id, async () => hears)
    await begin({ title: 'One' })
    const [one] = await subs(s, main.id)
    await s.report(await s.works(one!.run), [{ type: 'question', text: 'Which offer?' }])
    const said = await says('check_subagents')
    assert.equal(/It asks: “Which offer\?”\. Answer with message_chat/.test(said), hears === 'main', said)
    assert.equal(/only the person can answer/.test(said), hears === 'person')
    const answer = await use('message_chat', { messages: [{ chat: 'A1', message: 'The first' }] })
    assert.equal(answer.isError, hears === 'person', answer.text)
    assert.equal((await s.run((await subs(s, main.id))[0]!.run)).state, hears === 'main' ? 'queued' : 'waiting_input')
  }
})

test('words of a sub-agent that holds text from someone else don’t reach a chat that can use the web', async () => {
  const s = await bench()
  await s.write('issues', 'OPEN', { title: 'Own', description: 'Own words', project: null })
  const main = await s.main({ sources: ['OPEN'] })
  const { begin, says } = await toolsOf(s, main.id)
  await s.records.markOutside(s.me, 'server:runs', { mutationId: 'runs:later:outside', id: 'OPEN' })
  await begin({ title: 'Hidden title', documents: ['OPEN'] })
  const [one] = await subs(s, main.id)
  assert.equal(one?.clean, false)
  await s.report(await s.works(one.run), [{ type: 'step', id: 'a', tool: 'Read', label: 'Hidden step', detail: '' }])
  assert.match(await says('check_subagents'), /^A1: works/)
  assert.doesNotMatch(await says('check_subagents'), /Hidden/)
  const spec = await s.works(one.run)
  await s.call(`/api/runner/runs/${spec.id}/events`, s.desk.token, { leaseToken: spec.leaseToken, events: [{ seq: 3, type: 'question', text: 'Hidden question' }] })
  const said = await says('check_subagents')
  assert.match(said, /^A1: asks something\. You get the question with your next turn\./)
  assert.doesNotMatch(said, /Hidden|read_chat/)
  assert.doesNotMatch(await says('stop_subagent', { chat: 'A1' }), /Hidden/)
})

test('a sub-agent that turned out to hold text from someone else after the list was read keeps its words back', async () => {
  const s = await bench()
  await s.write('issues', 'OPEN', { title: 'Own', description: 'Own words', project: null })
  const main = await s.main({ sources: ['OPEN'] })
  const { begin, says } = await toolsOf(s, main.id)
  await s.records.markOutside(s.me, 'server:runs', { mutationId: 'runs:later:outside', id: 'OPEN' })
  await begin({ title: 'Hidden title', documents: ['OPEN'] })
  await s.report(await s.works((await subs(s, main.id))[0]!.run), [{ type: 'step', id: 'a', tool: 'Read', label: 'Hidden step', detail: '' }])
  const { list } = s.subagents
  s.subagents.list = async (...given) => (await list(...given)).map(one => ({ ...one, clean: true }))
  assert.doesNotMatch(await says('check_subagents'), /Hidden/)
})

test('a chat with text from someone else and no web sees the words of its sub-agents, as theirs', async () => {
  const s = await bench()
  await s.write('issues', 'MAIL', { title: 'From a mail', description: 'Read this', project: null, outside: true })
  const main = await s.main({ issueId: 'MAIL' })
  const { begin, says } = await toolsOf(s, main.id)
  await begin({ title: 'Letter' })
  await s.report(await s.works((await subs(s, main.id))[0]!.run), [{ type: 'step', id: 'a', tool: 'Read', label: 'Reading letter.md', detail: '' }])
  assert.match(await says('check_subagents'), /^A1: works .*Newest step: “Reading letter\.md” Title: “Letter”\n\nWords in quotes after/)
})

for (const [name, args] of [['list_computers', {}], ['check_subagents', {}], ['start_subagent', part({ key: 'late' })], ['message_chat', { messages: [{ chat: 'A1', message: 'Go on' }] }]] as const) test(`${name} gives nothing when its run ends while it works`, async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, use } = await toolsOf(s, main.id)
  await begin({ title: 'One' })
  await s.done(await s.works((await subs(s, main.id))[0]!.run))
  const before = (await subs(s, main.id)).map(({ run }) => run)
  const { choices } = s.runs
  const { list } = s.subagents
  const stop = () => s.runs.stop(s.me, main.id as RunId)
  if (name === 'message_chat') s.subagents.list = async (...given) => { const found = await list(...given); await stop(); return found }
  else s.runs.choices = async (...given) => { const found = await choices(...given); await stop(); return found }
  await assert.rejects(use(name, args), { code: 'tools_closed' })
  assert.deepEqual((await list(s.me, main.id as RunId)).map(({ run }) => run), before)
})

test('no tool answers once its run has ended', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, use } = await toolsOf(s, main.id)
  await begin({ title: 'One' })
  await s.done(await s.works((await subs(s, main.id))[0]!.run))
  const all = [['start_subagent', part({ key: 'late' })], ['check_subagents', {}], ['stop_subagent', { chat: 'A1' }], ['message_chat', { messages: [{ chat: 'A1', message: 'Go on' }] }], ['list_computers', {}]] as const
  await s.runs.stop(s.me, main.id as RunId)
  const before = await s.chats()
  for (const [name, args] of all) await assert.rejects(use(name, args), { code: 'tools_closed' }, name)
  assert.deepEqual(await s.chats(), before)
})

test('with sub-agents turned off nothing starts, and the refusal says so', async () => {
  const s = await bench()
  const main = await s.main()
  const { refuses } = await toolsOf(s, main.id)
  turn(s.platform, 'off')
  assert.match(await refuses('start_subagent', part()), /Sub-agents are turned off/)
})

test('one call takes at most three parts, and nothing that it does not know', async () => {
  const s = await bench()
  const main = await s.main()
  const { refuses, ask } = await toolsOf(s, main.id)
  assert.match(await refuses('start_subagent', { subagents: Array.from({ length: AT_ONCE + 1 }, (_, i) => ({ key: `${i}`, title: 'Part', task: 'Read' })) }), /A chat can have only 3 sub-agents at work at once, so one call takes at most 3, and this call started nothing\. Send the first 3 now, and the rest when one has ended\./)
  await refuses('start_subagent', part({ person: 'acct_other' }))
  assert.equal((await subs(s, main.id)).length, 0)
  const { result } = await ask('tools/list', {})
  assert.deepEqual((result['tools'] as { name: string }[]).map(({ name }) => name), ['start_subagent', 'check_subagents', 'stop_subagent', 'message_chat', 'list_computers'])
})

test('a paid sign-in is named as such and refused, and the names of the others come along', async () => {
  const s = await bench({ accounts: [signIn('codex'), signIn('claude', { method: 'api_key' })] })
  const main = await s.main({ pick: { source: sourceOf('codex'), chosen: true } })
  const { refuses } = await toolsOf(s, main.id)
  assert.match(await refuses('start_subagent', part({ agent: 'claude' })), /may cost money for each use.*You can use: Codex\.$/s)
})

for (const when of ['before it is looked at', 'while it is written'] as const) test(`two starts with one key, the other one done ${when}: one sub-agent, and only its own call says it started`, async () => {
  const s = await bench()
  const main = await s.main()
  const { use } = await toolsOf(s, main.id)
  const rival = () => s.subagents.start(s.me, { run: main.id as RunId, key: 'one', title: 'First', task: 'The first task' })
  const [{ start }, { start: write }] = [s.subagents, s.runs]
  let first: Awaited<ReturnType<typeof rival>> | undefined
  if (when === 'while it is written') s.runs.start = async (...given) => { s.runs.start = write; first = await rival(); return write(...given) }
  else s.subagents.start = async (...given) => { s.subagents.start = start; first = await rival(); return start(...given) }
  const { text, isError } = await use('start_subagent', part({ title: 'Second', task: 'The second task' }))
  assert.ok(first?.ok && first.isNew)
  assert.ok(!isError, text)
  assert.match(text, /^A1 “First”: this key started it before, so nothing new started\. If the task in this call was a different one, it was not given\./)
  const all = await subs(s, main.id)
  assert.deepEqual([all.length, (await s.run(all[0]!.run)).message], [1, 'The first task'])
})

test('a failed sub-agent and a failed chat say why, with the time of a plan limit', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, says } = await toolsOf(s, main.id)
  await begin({ title: 'Limit' }, { title: 'Signed out' }, { title: 'Odd' })
  const all = await subs(s, main.id)
  const ends = [
    { error: 'Raw usage words', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt: '2027-01-01T14:30:00.000Z' } },
    { error: 'Raw login words', reason: 'account_signed_out' }, { error: 'Raw odd words' },
  ]
  for (const [i, end] of ends.entries()) await s.report(await s.works(all[i]!.run), [{ type: 'failed', ...end }])
  const said = await says('check_subagents')
  assert.match(said, /A1 “Limit”: ended, because its AI reached its plan limit\. It can go on at 2027-01-01 14:30 UTC\. You can give the work to another AI\./)
  assert.match(said, /A2 “Signed out”: failed, because its AI is signed out on that computer\./)
  assert.match(said, /A3 “Odd”: failed\. It said: “Raw odd words”\.[^]*Words in quotes after/)
  assert.doesNotMatch(said, /Raw usage|Raw login/)
  const reads = await s.call(main.tools!.path, main.tools!.token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_chat', arguments: { chat: 'A1' } } })
  const read = await reads.text()
  assert.match(read, /\(no answer, it ended, because its AI reached its plan limit\. It can go on at 2027-01-01 14:30 UTC\)/)
  assert.doesNotMatch(read, /Raw/)
})

const OUT = /its AI is signed out on that computer\. The person has to sign in there again\./
const DELETED = /something it worked on was deleted or made private\./
const HUB = /the hub it used gave no answer\./
const NO_ACCOUNT = /Legan couldn’t tell which account its AI uses on that computer\./
const SAFE = /Legan couldn’t keep its AI inside the folder of the work on that computer\./
const NOT_FOR_IT = /its AI can’t do this work\. Give it to another AI\./
const UNREAD = /Legan couldn’t read what it needed\. Start the work again\./
const ENDS: Record<string, RegExp> = {
  account_signed_out: OUT, agent_signed_out: OUT,
  account_expired: /the sign-in of its AI on that computer has expired\./, account_changed: /another account is signed in there now\./, account_disconnected: /disconnected its AI account in Router\./,
  account_unnamed: NO_ACCOUNT, account_unasked: NO_ACCOUNT,
  agent_missing: /isn’t installed on that computer\./, agent_outdated: /is too old on that computer\./,
  sandbox: SAFE, sandbox_unavailable: SAFE, computer_folder: SAFE,
  conversation_too_long: /too long for its AI\. Split it/, conversation_gone: /Start a new sub-agent\./, model: /doesn’t have the model it was given\./,
  source_refused: /the AI address refused its key\./, source_unreachable: /the service of its AI couldn’t be reached\./,
  hub_off: HUB, hub_refused: HUB, hub_left: HUB, hub_no_account: HUB, hub_account_refused: HUB,
  machine_revoked: /no longer connected to Legan\./, machine_paused: /is paused in Router\./, runner_restarted: /Legan restarted on its computer\./,
  not_held: /can’t take text from someone else yet\./, agent_not_open: NOT_FOR_IT, agent_not_chosen: NOT_FOR_IT,
  issue_gone: DELETED, issue_private: DELETED, earlier_issue_gone: DELETED, document_gone: DELETED, document_private: DELETED,
  sources_not_read: UNREAD, material_not_read: UNREAD,
}

test('each reason why a sub-agent failed is said in Legan’s words, never in those of the program', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, says } = await toolsOf(s, main.id)
  await begin({ title: 'Part' })
  const { run } = (await subs(s, main.id))[0]!
  await s.report(await s.works(run), [{ type: 'failed', error: 'Raw words' }])
  for (const [reason, words] of Object.entries(ENDS)) {
    await setReason(s.platform.db, run as RunId, reason)
    const said = await says('check_subagents')
    assert.match(said, /^A1 “Part”: failed, because /, reason)
    assert.match(said, words, reason)
    assert.doesNotMatch(said, /Raw words|It said/, reason)
  }
})

test('a model that a computer never named starts, and the answer says who decides', async () => {
  const s = await bench()
  const main = await s.main({ message: 'Ask Codex' })
  const { begin } = await toolsOf(s, main.id)
  assert.match(await begin({ agent: 'Codex', model: 'gpt-nope' }), /^Started 1 of 1\.[^]*“Desk” didn’t tell Legan its models, so Codex decides whether it has “gpt-nope”\./)
  assert.equal((await s.run((await subs(s, main.id))[0]!.run)).requestedModel, 'gpt-nope')
})

test('parts of one call fill what is left at once, and each other one says why it did not start', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin } = await toolsOf(s, main.id)
  await s.started(main.id)
  const said = await begin({}, {}, {})
  assert.match(said, /^Started 2 of 3\./)
  assert.match(said, /Not started, “Part 2”: This chat already has 3 sub-agents at work/)
  assert.equal((await subs(s, main.id)).length, 3)
})

test('what changes between two parts of one call counts for the later part, and a part that is refused changes nothing for the next', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin } = await toolsOf(s, main.id)
  const { start } = s.runs
  s.runs.start = async (...given) => {
    s.runs.start = start
    const run = await start(...given)
    await s.settings({ not: [sourceOf('codex')] })
    return run
  }
  const said = await begin({ agent: 'claude' }, { agent: 'codex' }, { agent: 'claude' })
  assert.match(said, /^Started 2 of 3\./)
  assert.match(said, /Not started, “Part 1”: .*turned off for sub-agents/)
})

test('Stop between two parts of one call: the later parts start nothing, and the first is stopped with its chat', async () => {
  const s = await bench()
  const main = await s.main()
  const { use } = await toolsOf(s, main.id)
  const { start } = s.runs
  s.runs.start = async (...given) => {
    s.runs.start = start
    const run = await start(...given)
    await s.runs.stop(s.me, main.id as RunId)
    return run
  }
  const parts = ['one', 'two', 'three'].map(key => ({ key, title: key, task: 'Read it' }))
  await assert.rejects(use('start_subagent', { subagents: parts }), /the run that used them has ended/)
  await s.drain()
  const all = await subs(s, main.id)
  assert.deepEqual(all.map(({ title }) => title), ['one'])
  assert.equal((await s.run(all[0]!.run)).state, 'stopped')
})
