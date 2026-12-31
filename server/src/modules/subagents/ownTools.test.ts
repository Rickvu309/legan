import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_IDS, AGENTS, can, nameOf } from '../../platform/agents/agentList.ts'
import { newId, type RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { setHeld } from '../runs/testing/kept.ts'
import { createKeys } from './keys.ts'
import { bench, turn, type Bench } from './testing/bench.ts'

const READING = ['find_chats', 'read_chat']
const STARTING = ['start_subagent', 'check_subagents', 'stop_subagent', 'message_chat', 'list_computers']
const PATH = '/api/subagents/tools'

const send = (s: Bench, spec: RunSpec, method: string, params: object = {}, headers: Record<string, string> = {}) => {
  assert.ok(spec.tools, 'this run got no tools')
  return s.app.request(spec.tools.path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${spec.tools.token}`, ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
}
const use = async (s: Bench, spec: RunSpec, name: string, args: object = {}) => {
  const res = await send(s, spec, 'tools/call', { name, arguments: args })
  assert.equal(res.status, 200, await res.clone().text())
  const { result } = await res.json() as { result: { content: { text: string }[]; isError?: boolean } }
  return { text: result.content[0]!.text, isError: !!result.isError }
}
const part = (more: object = {}) => ({ subagents: [{ key: 'one', title: 'Part', task: 'Read it', ...more }] })
const codeOf = async (res: Response) => [res.status, (await res.json() as { error?: { code?: string } }).error?.code]

test('a chat of the person gets all its tools at one address with one key, and the rules for sub-agents', async () => {
  const s = await bench()
  const main = await s.main()
  assert.equal(main.tools?.path, PATH)
  assert.deepEqual(main.tools?.allow, [...READING, ...STARTING].map(name => `mcp__legan__${name}`))
  const { result } = await (await send(s, main, 'tools/list')).json() as { result: { tools: { name: string }[] } }
  assert.deepEqual(result.tools.map(({ name }) => name), [...READING, ...STARTING])
  const hello = await (await send(s, main, 'initialize')).json() as { result: { instructions: string } }
  assert.match(hello.result.instructions, /You can start sub-agents.*end your turn/s)
})

test('a sub-agent is started, seen, written to and stopped through the address, and half a character breaks nothing', async () => {
  const s = await bench()
  const main = await s.main()
  assert.match((await use(s, main, 'start_subagent', part({ key: 'k\ud83d', title: 'Title \ud83d', task: 'Read \ud83d it' }))).text, /^Started 1 of 1/)
  const sub = async () => (await s.subagents.list(s.me, main.id as RunId))[0]!
  await s.done(await s.works((await sub()).run))
  assert.match((await use(s, main, 'check_subagents')).text, /^A1 .*: done\./)
  assert.deepEqual((await use(s, main, 'message_chat', { messages: [{ chat: 'A1', message: 'And \udc00 this' }] })).isError, false)
  assert.ok((await s.run((await sub()).run)).message.isWellFormed())
  assert.match((await use(s, main, 'stop_subagent', { chat: 'A1' })).text, /is stopped/)
  assert.match((await use(s, main, 'list_computers')).text, /“Desk”: online/)
})

const asks = async (s: Bench, spec: RunSpec, method: string) => (await (await send(s, spec, method, { protocolVersion: '2025-11-25' })).json() as { result: unknown }).result

test('the greeting and the list that come with the work are what the address answers, for a chat that starts sub-agents and for one that only reads', async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.works((await s.started(main.id)).run)
  for (const spec of [main, sub]) assert.deepEqual(spec.tools?.answers, { initialize: await asks(s, spec, 'initialize'), 'tools/list': await asks(s, spec, 'tools/list') })
  assert.ok(JSON.stringify(main.tools?.answers).includes('start_subagent'))
  assert.ok(!JSON.stringify(sub.tools?.answers).includes('start_subagent'))
})

test('a list that is no longer right when the agent begins opens nothing: each call is judged by what holds then', async () => {
  const s = await bench()
  const closed = await s.main()
  await setHeld(s.platform.db, closed.id as RunId, { outside: true, web: true })
  const calls = { find_chats: { words: 'plan' }, start_subagent: part(), message_chat: { messages: [{ chat: 'A1', message: 'Go on' }] } }
  for (const [name, args] of Object.entries(calls)) {
    assert.ok(givenTo(closed).includes(name))
    assert.deepEqual(await use(s, closed, name, args), { text: 'There is no such tool.', isError: true })
  }
  const off = await s.main()
  await s.settings({ on: false })
  assert.match(JSON.stringify(off.tools?.answers), /start_subagent/)
  assert.match((await use(s, off, 'start_subagent', part())).text, /Sub-agents are turned off/)
  assert.deepEqual(await s.subagents.list(s.me, off.id as RunId), [])
})

const givenTo = (spec: RunSpec) => (spec.tools?.allow ?? []).map(name => name.replace('mcp__legan__', ''))

test('no tool to start sub-agents is given with the switch or the setting off, to a sub-agent, to work that no person started here, or to an agent that can’t', async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id)
  assert.deepEqual(givenTo(await s.works(sub.run)), READING)
  await s.done(await s.works(sub.run))
  const given = async (more: Parameters<Bench['main']>[0]) => { const run = await s.main(more); await s.done(run); return givenTo(run).includes('start_subagent') }
  for (const more of [{ kind: 'message' }, { factory: { record: null } }, { startedFrom: 'telegram' }] as const) assert.equal(await given(more), false, JSON.stringify(more))
  for (const agent of AGENT_IDS) assert.equal(await given({ pick: { agent, chosen: true } }), can(agent, 'runsSubagents'), agent)
})

for (const off of ['switch', 'setting'] as const) test(`with the ${off} off a chat gets no tool to start sub-agents, and a key given before starts nothing`, async () => {
  const s = await bench()
  const main = await s.main()
  if (off === 'switch') turn(s.platform, 'off')
  else await s.write('settings', 'computer', { agent: 'claude', models: {} })
  const next = await s.main()
  assert.deepEqual(givenTo(next), off === 'switch' ? [] : READING)
  if (off === 'setting') {
    const { result } = await (await send(s, next, 'tools/list')).json() as { result: { tools: { name: string }[] } }
    assert.deepEqual(result.tools.map(({ name }) => name), READING)
    assert.doesNotMatch(await (await send(s, next, 'initialize')).text(), /sub-agents/)
    assert.match((await use(s, next, 'check_subagents')).text, /no such tool/)
  }
  if (off === 'switch') assert.deepEqual(await codeOf(await send(s, main, 'tools/call', { name: 'start_subagent', arguments: part() })), [401, 'tools_closed'])
  else assert.match((await use(s, main, 'start_subagent', part())).text, /turned off/)
  assert.equal((await s.subagents.list(s.me, main.id as RunId)).length, 0)
})

test('a chat of another person in the workspace gets no tool', async () => {
  const s = await bench()
  const [person, sent] = [newId('acct'), { sessionId: 'theirs', requestId: 'theirs', message: 'Compare them' }]
  const theirs = await s.pair('Theirs', person)
  await s.poll(theirs)
  await s.runs.start(s.me, { ...sent, startedBy: person, pick: { agent: 'claude', chosen: true } })
  const [spec] = await s.poll(theirs)
  assert.ok(spec)
  assert.equal(spec.tools, undefined)
})

test('the key opens nothing from a browser, with a cookie, when it is wrong, or after its run', async () => {
  const s = await bench()
  const main = await s.main()
  for (const headers of [{ origin: 'https://legan.example' }, { cookie: 'a=b' }, { authorization: 'Bearer subs_wrong' }, { authorization: '' }] satisfies Record<string, string>[] as Record<string, string>[]) {
    assert.deepEqual(await codeOf(await send(s, main, 'tools/list', {}, headers)), [401, 'tools_closed'], JSON.stringify(headers))
  }
  await s.done(main)
  for (const method of ['initialize', 'tools/list', 'tools/call']) assert.deepEqual(await codeOf(await send(s, main, method, { name: 'check_subagents' })), [401, 'tools_closed'])
  const { rows } = await s.platform.db.query<{ token_hash: string }>('select token_hash from subagents_runs')
  assert.ok(rows.length && !JSON.stringify(rows).includes(main.tools!.token))
})

test('a run that is given its key again keeps only what the newest key allows', async () => {
  const s = await bench()
  const main = await s.main()
  const keys = createKeys(s.platform)
  const key = { runId: main.id as RunId, workspace: s.me, person: s.me, session: main.sessionId, outside: false }
  for (const starts of [true, false]) {
    await s.platform.db.tx(tx => keys.keep(tx, { ...key, starts }, `hash-${starts}`))
    assert.equal((await keys.holding(`hash-${starts}`))?.starts, starts)
  }
  assert.equal(await keys.holding('hash-true'), null)
})

for (const [ability, left] of [['runsSubagents', READING], ['readsChats', STARTING]] as const) {
  test(`a chat with an agent that lacks ${ability} gets only the other tools, also when that comes about while it works`, async t => {
    const all = AGENTS.codex.can
    t.after(() => Object.assign(AGENTS.codex, { can: all }))
    const s = await bench()
    const pick = { agent: 'codex', chosen: true } as const
    const before = await s.main({ pick })
    Object.assign(AGENTS.codex, { can: { ...all, [ability]: false } })
    assert.deepEqual(givenTo(await s.main({ pick, sessionId: 'later' })), left)
    if (ability === 'readsChats') assert.equal((await use(s, before, 'find_chats', {})).text, 'There is no such tool.')
  })
}

const timesTold = ({ prompt }: RunSpec) => prompt.split('You can’t start sub-agents').length - 1

for (const agent of AGENT_IDS.filter(id => can(id, 'runsSubagents'))) for (const outside of [false, true]) for (const web of [false, true]) {
  const all = outside && web ? [] : [...READING, ...STARTING]
  const what = `${outside ? 'with' : 'without'} text from someone else and ${web ? 'with' : 'without'} the web`
  test(`a chat with ${nameOf(agent)}, ${what}, gets ${all.length ? 'all seven tools' : 'none of them, and no key'}, also when that comes about while it works`, async () => {
    const s = await bench({ codexOutside: 'open' })
    const pick = { agent, chosen: true as const }
    const names = async (spec: RunSpec) => ((await (await send(s, spec, 'tools/list')).json()) as { result: { tools: { name: string }[] } }).result.tools.map(({ name }) => name)
    if (!outside || can(agent, 'outsideText')) {
      await s.write('issues', 'MAIL', { title: 'From a mail', description: 'Read this', project: null, outside: true })
      if (web) await s.records.allowWeb(s.me, 'MAIL', { requestId: 'yes', allowed: true })
      const { id } = await s.runs.start(s.me, { sessionId: 'talk', ...(outside && { issueId: 'MAIL' }), message: 'Go', startedBy: s.me, pick })
      if (!outside) await setHeld(s.platform.db, id, { outside, web })
      let spec = await s.works(id)
      assert.deepEqual([spec.mode, spec.web, givenTo(spec)], [outside ? 'outside' : 'work', web, all])
      if (all.length) assert.deepEqual(await names(spec), all)
      assert.equal(timesTold(spec), all.length ? 0 : 1)
      s.platform.clock.advance(1000)
      const again = (await s.poll(s.desk)).find(run => run.id === id)
      assert.ok(again, 'the same work is sent again')
      assert.equal(timesTold(again), all.length ? 0 : 1)
      spec = again
      const { rows } = await s.platform.db.query('select 1 from subagents_runs')
      assert.equal(rows.length, all.length ? 1 : 0)
      await s.done(spec)
    }

    const main = await s.main({ pick })
    assert.match((await use(s, main, 'start_subagent', part())).text, /^Started 1 of 1/)
    await setHeld(s.platform.db, main.id as RunId, { outside, web })
    assert.deepEqual(await names(main), all)
    for (const [name, args] of [['list_computers', {}], ['check_subagents', {}], ['start_subagent', part({ key: 'two' })], ['message_chat', { messages: [{ chat: 'A1', message: 'Go on' }] }], ['stop_subagent', { chat: 'A1' }], ['find_chats', {}], ['read_chat', { chat: 'A1' }]] as const) {
      const { text } = await use(s, main, name, args)
      assert.equal(text === 'There is no such tool.', !all.length, `${name}: ${text}`)
      if (!all.length) assert.doesNotMatch(text, /Desk|Codex/)
    }
    const [sub] = await s.subagents.list(s.me, main.id as RunId)
    if (!all.length) assert.equal(sub?.goesOn, true)
  })
}

for (const why of ['the switch off', 'the setting off', 'an agent that can’t', 'work that no person started here', 'a computer that is too old'] as const) test(`with ${why} a chat with text from someone else and the web is not told that it can’t start sub-agents`, async t => {
  const { can: all, toolsFrom } = AGENTS.codex
  t.after(() => Object.assign(AGENTS.codex, { can: all, toolsFrom }))
  const s = await bench({ codexOutside: 'open' })
  await s.write('issues', 'MAIL', { title: 'From a mail', description: 'Read this', project: null, outside: true })
  await s.records.allowWeb(s.me, 'MAIL', { requestId: 'yes', allowed: true })
  const told = async (more: object = {}) => {
    const spec = await s.main({ issueId: 'MAIL', pick: { agent: 'codex', chosen: true }, ...more })
    assert.deepEqual([spec.mode, spec.web, givenTo(spec)], ['outside', true, []])
    await s.done(spec)
    return timesTold(spec)
  }
  assert.equal(await told(), 1)
  if (why === 'the switch off') turn(s.platform, 'off')
  if (why === 'the setting off') await s.write('settings', 'computer', { agent: 'claude', models: {} })
  if (why === 'an agent that can’t') Object.assign(AGENTS.codex, { can: { ...all, runsSubagents: false } })
  if (why === 'a computer that is too old') Object.assign(AGENTS.codex, { toolsFrom: { ...toolsFrom, agent: '999.0.0' } })
  assert.equal(await told(why === 'work that no person started here' ? { startedFrom: 'telegram' } : {}), 0)
})
