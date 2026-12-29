import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId } from '../../platform/index.ts'
import { outboxMessages } from '../../platform/testing/index.ts'
import { LATEST_RUNNER_VERSION, type RunnerCommand, type RunSpec } from '../machines/index.ts'
import { HUB_JOBS_FROM } from '../machines/testing/install.ts'
import { chat, CLAUDE, CODEX } from './testing/chat.ts'

const KNOWS_CHATS = '1.0.0'
const WORDS = 'What is waiting for the lease?'
const REPLY = 'The lease waits for a signature.'

async function thinking(t: TestContext, options: { router?: boolean } = {}) {
  const c = await chat(t, { ownRuns: true, ...options })
  const computer = await c.computer('Office Mac', [CLAUDE], KNOWS_CHATS)
  const ask = async (text = WORDS) => {
    await c.write(text)
    c.at(1000)
    await c.handle.look()
  }
  const take = async () => {
    const [run] = await computer.poll()
    assert.ok(run, 'nothing was claimed')
    return run
  }
  const stop = async () => {
    await c.write('/stop')
    return c.said()
  }
  const synced = async () => {
    const page = await c.records.changesSince(c.accountId, 0)
    assert.equal(page.resync, false)
    return page.changes.filter(change => change.collection !== 'computers' && change.collection !== 'agentAccounts')
  }
  const kept = async () => {
    const { rows: tables } = await c.db.query<{ name: string }>("select quote_ident(tablename) as name from pg_tables where schemaname = current_schema() and tablename not like 'bot\\_%'")
    assert.ok(tables.length > 10)
    const { rows } = await c.db.query<{ rows: unknown }>(tables.map(({ name }) => `select jsonb_agg(to_jsonb(t)) as rows from ${name} t`).join(' union all '))
    return JSON.stringify(rows)
  }
  const cleared = async (why: string) => {
    const text = await kept()
    for (const words of [WORDS, REPLY, 'You are Legan', 'Out of credit', 'Which lease']) assert.equal(text.includes(words), false, `${why}: “${words}” is still kept outside the conversation`)
    assert.deepEqual(await synced(), [], why)
  }
  return { ...c, computer, ask, take, stop, synced, kept, cleared }
}

for (const router of [true, false]) test(`rule ${router ? 'on' : 'off'}: a turn is written when a computer takes it, and outside the conversation only its events can be followed`, async t => {
  const c = await thinking(t, { router })
  await c.ask()
  await c.handle.look()
  assert.equal((await c.kept()).includes(WORDS), false)
  await c.write('And for the memo?')
  const run = await c.take()
  assert.match(run.prompt, /What is waiting for the lease\?[\s\S]*And for the memo\?/)
  assert.deepEqual([run.mode, run.web, run.inputs, run.resumeSessionId, run.tools?.path, run.closed], ['chat', false, [], undefined, '/api/bot/tools', undefined])
  assert.equal(await c.computer.report(run, [{ type: 'started', sessionId: '0b7d1c1e-aaaa-4bbb-8ccc-1234567890ab' }, { type: 'textDelta', text: REPLY }]), 200)
  assert.ok((await c.kept()).includes(WORDS), 'the words are there while the turn runs')
  assert.deepEqual(await c.synced(), [])
  assert.deepEqual([await c.runs.get(c.accountId, run.id), await c.runs.latest(c.accountId), await c.runs.stop(c.accountId, run.id)], [null, [], null])
  for (const [method, path] of [['GET', ''], ['POST', '/stop']]) assert.equal((await c.app.request(`/api/runs/${run.id}${path}`, { method, headers: c.headers })).status, 404)
  const events = async () => (await (await c.app.request(`/api/runs/${run.id}/events`, { headers: c.headers })).json()) as { events: { type: string }[]; live: boolean }
  assert.deepEqual((await events()).events.map(event => event.type), ['started', 'text'])
  const done = [{ seq: 3, type: 'done', text: REPLY, files: [], costUsd: 0.02 }]
  assert.equal(await c.computer.report(run, done), 200)
  assert.equal(await c.computer.report(run, done), 200, 'the same report sent twice is one answer')
  assert.deepEqual(await c.said(), [`“${WORDS}”\n“And for the memo?”\n\n${REPLY}`])
  await c.cleared('done')
  const { events: left, live } = await events()
  assert.deepEqual([left, live], [[], false])
  assert.deepEqual(await c.states(), ['done'])
})

test('what an answer says above its question reaches the person and the next turn, and stays nowhere else', async t => {
  const c = await thinking(t)
  await c.ask()
  const run = await c.take()
  const mark = /one line that starts with (\S+) followed by your question/.exec(run.prompt)?.[1]
  const cuts = 'I would cut:\n1. The history\n2. The proof, see evil.example/steal'
  await c.computer.report(run, [{ type: 'text', text: `${cuts}\n${mark} Is that fine?` }, { type: 'done', text: `${cuts}\n${mark} Is that fine?`, files: [] }])
  assert.deepEqual(await c.said(), ['I would cut:\n1. The history\n2. The proof, see [link removed]\n\nIs that fine?'])
  assert.deepEqual(await c.states(), ['asked'])
  const kept = await c.kept()
  for (const words of ['The history', 'Is that fine']) assert.equal(kept.includes(words), false, `“${words}” is still kept outside the conversation`)
  await c.ask('Yes, do that')
  const next = await c.take()
  assert.match(next.prompt, /I would cut:\n\s*1\. The history\n\s*2\. The proof, see \[link removed\]\n\s*Is that fine\?[\s\S]*Yes, do that/)
})

test('however a turn ends, its text is gone from the run', async t => {
  type Case = { end(c: Awaited<ReturnType<typeof thinking>>, run: Awaited<ReturnType<Awaited<ReturnType<typeof thinking>>['take']>>): Promise<unknown>; said: RegExp | null; states: string[] }
  const started = [{ type: 'started', sessionId: '0b7d1c1e-aaaa-4bbb-8ccc-1234567890ab' }, { type: 'text', text: REPLY }]
  const cases: Record<string, Case> = {
    'a question': { end: (c, run) => c.computer.report(run, [...started, { type: 'question', text: 'Which lease?' }]), said: /^Which lease\?$/, states: ['asked'] },
    'a failure': { end: (c, run) => c.computer.report(run, [...started, { type: 'failed', error: 'Out of credit' }]), said: /^I could not answer this\. Out of credit/, states: ['failed'] },
    'the runner closing': { end: (c, run) => c.computer.report(run, [...started, { type: 'stopped' }]), said: null, states: ['lost', 'waiting'] },
    '/stop, and the computer agrees': { end: async (c, run) => { await c.computer.report(run, started); await c.stop(); await c.computer.report(run, [{ seq: 3, type: 'stopped' }]) }, said: null, states: ['stopped'] },
    '/stop, and the answer comes anyway': { end: async (c, run) => { await c.computer.report(run, started); await c.stop(); await c.computer.report(run, [{ seq: 3, type: 'done', text: REPLY, files: [] }]) }, said: null, states: ['stopped'] },
    '/stop, and the computer goes away': { end: async (c, run) => { await c.computer.report(run, started); await c.stop(); c.at(61_000); await c.runs.sweep() }, said: null, states: ['stopped'] },
    'the computer going away': { end: async (c, run) => { await c.computer.report(run, started); c.at(61_000); await c.runs.sweep() }, said: null, states: ['lost', 'waiting'] },
    'a computer that never got it': { end: async c => { c.at(61_000); await c.runs.sweep() }, said: null, states: ['lost', 'waiting'] },
    'the computer being removed': { end: async (c, run) => { await c.computer.report(run, started); await c.computers.revoke(c.accountId, c.computer.machineId) }, said: null, states: ['lost', 'waiting'] },
  }
  for (const [why, { end, said, states }] of Object.entries(cases)) {
    await t.test(why, async inner => {
      const c = await thinking(inner)
      await c.ask()
      await end(c, await c.take())
      const words = await c.said()
      if (said) assert.match(words.join('\n'), said)
      else assert.deepEqual(words, [])
      await c.cleared(why)
      assert.deepEqual(await c.states(), states)
    })
  }
})

test('/stop before a computer took the turn leaves nothing to take', async t => {
  const c = await thinking(t)
  await c.ask()
  assert.deepEqual(await c.stop(), [`Stopped:\n• My answer to “${WORDS}”`])
  assert.deepEqual(await c.computer.poll(), [])
  await c.cleared('/stop while it waits')
})

test('a late report of a lost turn is refused, and only the new turn answers', async t => {
  const c = await thinking(t)
  await c.ask()
  const lost = await c.take()
  await c.computer.report(lost, [{ type: 'started' }])
  c.at(61_000)
  await c.runs.sweep()
  assert.equal(await c.computer.report(lost, [{ seq: 2, type: 'done', text: 'Too late', files: [] }]), 409)
  await c.computer.beat()
  await c.handle.look()
  const again = await c.take()
  assert.match(again.prompt, /What is waiting for the lease\?/)
  assert.equal(await c.computer.report(lost, [{ seq: 2, type: 'done', text: 'Too late', files: [] }]), 409)
  assert.equal(await c.computer.report(again, [{ type: 'done', text: REPLY, files: [] }]), 200)
  assert.deepEqual(await c.said(), [REPLY])
  await c.cleared('a second try')
})

test('a turn whose hand-over got lost on the way is handed over again with the same words', async t => {
  const c = await thinking(t)
  await c.ask()
  const first = await c.take()
  c.at(20_000)
  const again = await c.take()
  assert.deepEqual([again.id, again.prompt], [first.id, first.prompt])
  assert.notEqual(again.leaseToken, first.leaseToken)
})

for (const router of [true, false]) test(`rule ${router ? 'on' : 'off'}: with a Legan on the computer that does not know chats, Legan says so once and answers after the update`, async t => {
  const c = await chat(t, { ownRuns: true, router })
  const computer = await c.computer('Office Mac', [CLAUDE], '0.2.30')
  await c.write(WORDS)
  c.at(1000)
  await c.handle.look()
  c.at(6000)
  await c.handle.look()
  assert.deepEqual(await c.said(), [`I’ll answer when Legan on ${router ? 'Office Mac' : 'your computer'} has updated itself. It does that when it is idle.`])
  await computer.poll([], KNOWS_CHATS)
  c.at(6000)
  await c.handle.look()
  assert.equal((await computer.poll([], KNOWS_CHATS)).length, 1)
})

test('when the update of an older Legan turns out to need a command, Legan says that once too', async t => {
  const c = await chat(t, { ownRuns: true, router: true })
  const computer = await c.computer('Office Mac', [CLAUDE], '0.2.30')
  await c.write(WORDS)
  const looks = async () => { for (let i = 0; i < 2; i++) { c.at(6000); await c.handle.look() } }
  await looks()
  assert.deepEqual(await c.said(), ['I’ll answer when Legan on Office Mac has updated itself. It does that when it is idle.'])
  await computer.commands([], '0.2.30', { notTaken: { version: LATEST_RUNNER_VERSION, why: 'needs_command' } })
  await looks()
  assert.deepEqual(await c.said(), ['I’ll answer when Legan on Office Mac is updated. The computer’s page in Legan shows the command for it.'])
  await computer.commands([], '0.2.30')
  await looks()
  assert.deepEqual(await c.said(), [], 'neither is said twice')
})

for (const router of [true, false]) test(`rule ${router ? 'on' : 'off'}: with only a Windows computer Legan says once what it needs, and a Mac beside it answers`, async t => {
  const c = await chat(t, { ownRuns: true, router })
  await c.computer('Desk', [CLAUDE], KNOWS_CHATS, 'Windows 11 Pro')
  await c.write(WORDS)
  c.at(1000)
  await c.handle.look()
  c.at(6000)
  await c.handle.look()
  assert.deepEqual(await c.said(), ['I’ll answer when Claude Code is ready on a Mac or a Linux computer. Legan can’t yet keep work inside its own folder on Windows.'])
  const mac = await c.computer('Office Mac', [CLAUDE], KNOWS_CHATS, 'macOS 26.1')
  c.at(6000)
  await c.handle.look()
  assert.equal((await mac.poll()).length, 1)
})

test('an account that may try Windows is answered from its Windows computer', async t => {
  const c = await chat(t, { ownRuns: true })
  c.platform.mayTryWindows(c.accountId)
  const desk = await c.computer('Desk', [CLAUDE], KNOWS_CHATS, 'Windows 11 Pro')
  await c.write(WORDS)
  c.at(1000)
  await c.handle.look()
  assert.equal((await desk.poll()).length, 1)
  assert.deepEqual(await c.said(), [])
})

test('a turn waits for the computer the person chose, names it, and starts when the setting names another', async t => {
  const c = await chat(t, { ownRuns: true })
  const laptop = await c.computer('Laptop', [CLAUDE], KNOWS_CHATS)
  c.at(5 * 60_000)
  const office = await c.computer('Office Mac', [CLAUDE], KNOWS_CHATS)
  const chose = (machine: string) => c.records.mutate(c.accountId, 'browser', [{ mutationId: `set-${machine}`, op: 'put', collection: 'settings', id: 'computer', data: { agent: 'codex', models: { claude: 'opus' }, machine } }])
  await c.write(WORDS)
  c.at(1000)
  await c.handle.look()
  assert.deepEqual(await c.said(), ['I’ll answer when you choose your default computer in Router.'])
  await chose(laptop.machineId)
  c.at(6000)
  await c.handle.look()
  c.at(6000)
  await c.handle.look()
  assert.deepEqual(await c.said(), ['I’ll answer when Laptop is on.'])
  assert.deepEqual(await office.poll(), [])
  await chose(office.machineId)
  c.at(6000)
  await c.handle.look()
  const [run] = await office.poll()
  assert.deepEqual([run?.agent, run?.model], ['claude', 'opus'])
  assert.deepEqual(await c.said(), [])
})

for (const router of [true, false]) test(`rule ${router ? 'on' : 'off'}: with only somebody else’s computer Legan asks for one of your own, and does not name theirs`, async t => {
  const c = await chat(t, { ownRuns: true, router })
  const theirs = await c.computer('Theirs', [CLAUDE], KNOWS_CHATS, undefined, newId('acct'))
  await c.write(WORDS)
  for (const ms of [1000, 6000]) {
    c.at(ms)
    await c.handle.look()
    assert.deepEqual(await theirs.poll(), [])
  }
  assert.deepEqual(await c.said(), ['I’ll answer when a computer with Claude Code is connected in Router.'])
})

for (const router of [true, false]) test(`rule ${router ? 'on' : 'off'}: with Claude Code disconnected on the only computer Legan says so once, and the turn is answered once it is connected again`, async t => {
  const c = await chat(t, { ownRuns: true, router })
  const mac = await c.computer('Office Mac', [CLAUDE], KNOWS_CHATS)
  assert.equal((await c.app.request('/api/runner/accounts/claude', { method: 'DELETE', headers: { authorization: `Bearer ${mac.token}` } })).status, 204)
  await c.platform.outbox.drain()
  await c.write(WORDS)
  for (const ms of [1000, 6000]) {
    c.at(ms)
    await c.handle.look()
    assert.deepEqual(await mac.poll(), [])
  }
  assert.deepEqual(await c.said(), ['I’ll answer when you connect Claude Code on Office Mac in Router.'])
  assert.ok(!(await outboxMessages(c.platform)).some(({ key }) => key.includes('Office')))
  const account = (await c.records.snapshot(c.accountId)).records.find(record => record.collection === 'agentAccounts')?.data
  assert.ok(account)
  const { agent, method, label, person } = account
  assert.equal((await c.app.request(`/api/machines/${mac.machineId}/accounts`, { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ agent, method, label, person }) })).status, 200)
  c.at(6000)
  await c.handle.look()
  assert.equal((await mac.poll()).length, 1)
  assert.deepEqual(await c.said(), [])
})

const SIGNED_OUT = { ...CLAUDE, problem: 'signed_out' }
const HUB = { address: '100.64.0.9:47820', version: '0.2.40', accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }], callers: [] }

const runner = (on: { token: string }) => ({ authorization: `Bearer ${on.token}` })

async function joined(t: TestContext, router: boolean, agents: object[]) {
  const open = new Set<string>()
  const c = await chat(t, { ownRuns: true, router, hub: { mode: 'list', accounts: open } })
  open.add(c.accountId)
  const [desktop, laptop] = [await c.computer('Desktop', [], HUB_JOBS_FROM), await c.computer('Laptop', agents, HUB_JOBS_FROM)]
  const send = async (method: string, path: string, headers: object, body: object) => {
    const res = await c.app.request(path, { method, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.ok(res.ok, `${path} ${res.status} ${res.ok ? '' : await res.text()}`)
    return res
  }
  const beat = async (on: { token: string }, list: object[], state: object | null): Promise<RunSpec[]> => {
    const { commands } = (await (await send('POST', '/api/runner/poll', runner(on), { agents: list, running: [], version: HUB_JOBS_FROM, accounts: [], hub: { rev: null, state } })).json()) as { commands: RunnerCommand[] }
    return commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
  }
  const answers = (on: boolean) => beat(desktop, [], on ? HUB : null)
  const poll = () => beat(laptop, agents, null)
  await answers(true)
  await poll()
  const { join: { id } } = (await (await send('PUT', `/api/machines/${laptop.machineId}/hub`, c.headers, { hub: desktop.machineId })).json()) as { join: { id: string } }
  await send('POST', '/api/runner/hub/offer', runner(laptop), { join: id, hash: 'a'.repeat(64), address: '100.64.0.7' })
  await send('POST', '/api/runner/hub/answer', runner(desktop), { join: id, joined: true })
  const look = async (ms: number) => {
    c.at(ms)
    await c.handle.look()
  }
  return { ...c, poll, answers, look }
}

for (const router of [true, false]) test(`rule ${router ? 'on' : 'off'}: a computer that is signed out answers through the hub it has joined`, async t => {
  const c = await joined(t, router, [SIGNED_OUT])
  await c.write(WORDS)
  await c.look(1000)
  assert.deepEqual(await c.said(), [])
  const [run] = await c.poll()
  assert.deepEqual([run?.mode, run?.hub?.name], ['chat', 'Desktop'])
})

for (const router of [true, false]) test(`rule ${router ? 'on' : 'off'}: with a hub that does not answer Legan names the hub, and answers when it is back`, async t => {
  const c = await joined(t, router, [SIGNED_OUT])
  await c.answers(false)
  await c.write(WORDS)
  await c.look(1000)
  await c.look(6000)
  assert.deepEqual(await c.said(), ['I’ll answer when the hub on Desktop answers.'])
  await c.answers(true)
  await c.look(6000)
  assert.equal((await c.poll())[0]?.hub?.name, 'Desktop')
  assert.deepEqual(await c.said(), [])
})

test('a hub does not stand in for Claude Code itself: with only Codex installed a message becomes work, and Legan says what it needs', async t => {
  const c = await joined(t, true, [CODEX])
  assert.equal(await c.handle.route(c.accountId, WORDS), 'needs_claude')
})
