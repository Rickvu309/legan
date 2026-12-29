import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourceAnswer } from '../../../../shared/index.ts'
import { choosing, CLICKED, GROK, GROK_BUILD, grokAccount, grokBench } from './testing/grok.ts'
import { account, AGENTS, bench, MARK, RUNNER } from './testing/router.ts'

const [CLAUDE_CODE] = AGENTS
const CODEX = { id: 'codex', name: 'Codex' }

for (const router of [true, false]) test(`${router ? 'with the rule on' : 'with ROUTER=off'} work waits for an agent that is still being checked, and starts once it is ready`, async () => {
  const s = await bench({ router })
  const desk = await s.computer('Desk')
  const states = async () => (await s.records.snapshot(s.person.accountId)).records.filter(r => r.collection === 'computers').map(r => ((r.data?.['agents'] ?? []) as { id: string; version: unknown; problem?: string }[]).map(({ id, version, problem }) => [id, version, problem]))
  await s.set({ agent: 'codex' })
  await s.poll(desk, undefined, [], [CLAUDE_CODE, { ...CODEX, problem: 'unchecked' }])
  const run = await s.start()
  await s.settled()
  const waits = await s.run(run.id)
  assert.deepEqual([waits.agent, waits.state], ['codex', 'queued'])
  if (router) assert.equal(waits.queuedReason, 'Codex on “Desk” isn’t ready yet. Legan is still checking it there, and then the work begins.')
  else assert.match(waits.queuedReason ?? '', /^No online computer has Codex ready/)
  assert.deepEqual(await states(), [[['claude', CLAUDE_CODE?.version, undefined], ['codex', '', 'unchecked']]])
  assert.equal((await s.claim(desk))[0]?.id, run.id)
  assert.deepEqual(await states(), [AGENTS.map(({ id, version }) => [id, version, undefined])])
})

test('a report without a version is taken for an agent that is missing or still being checked, and refused for any other', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  const status = async (agent: object) =>
    (await s.request('POST', '/api/runner/poll', { token: desk.token, body: { ...RUNNER, agents: [CLAUDE_CODE, agent], running: [], accounts: [account('claude', MARK)] } })).status
  for (const problem of ['missing', 'unchecked']) assert.equal(await status({ ...CODEX, problem }), 200, problem)
  for (const agent of [CODEX, { ...CODEX, problem: 'signed_out' }, { ...CODEX, problem: 'outdated' }]) assert.equal(await status(agent), 400, JSON.stringify(agent))
})

const CHECKING = { ...GROK_BUILD, version: null, problem: 'unchecked' }
const STILL_CHECKING = 'Grok Build on “Desk” isn’t ready yet. Legan is still checking it there, and then the work begins.'

async function whileChecked(before: object[] | null, picksComputer = false) {
  const s = await grokBench()
  const desk = await s.pair(s.person.accountId, 'Desk')
  const beat = async (accounts: object[], program: object) => (await s.poll(desk, accounts, [], [program])).flatMap(command => (command.type === 'run' ? [command.run.id] : []))
  const known = async () => (await s.records.snapshot(s.person.accountId)).records.filter(({ collection }) => collection === 'agentAccounts').map(({ data }) => data?.['method'])
  if (before) await beat(before, GROK_BUILD)
  assert.deepEqual(await beat([], CHECKING), [])
  const { id } = await s.start(picksComputer ? { pick: { agent: GROK, ...CLICKED, machine: desk.machineId } } : choosing(true))
  assert.deepEqual(await beat([], CHECKING), [])
  await s.settled()
  const { state, agent, queuedCause, queuedReason } = await s.run(id)
  return { id, known: await known(), waits: [state, agent, queuedCause, queuedReason], begins: await beat([grokAccount()], GROK_BUILD) }
}

test('work waits for the check of an agent whose account was known before, and begins once the check has its answer', async () => {
  const { id, known, waits, begins } = await whileChecked([grokAccount()])
  assert.deepEqual([known, waits, begins], [['grok.com'], ['queued', GROK, 'chosen_not_ready', STILL_CHECKING], [id]])
})

for (const picksComputer of [false, true]) test(`work waits for the check of an agent while no account is known${picksComputer ? ', also on the computer the person picked,' : ','} and begins once the check has its answer`, async () => {
  const { id, known, waits, begins } = await whileChecked(null, picksComputer)
  assert.deepEqual([known, waits, begins], [[], ['queued', GROK, 'chosen_not_ready', STILL_CHECKING], [id]])
})

test('work waits for the check of an agent whose account an older report couldn’t read, and begins once the check has its answer', async () => {
  const { id, known, waits, begins } = await whileChecked([])
  assert.deepEqual([known, waits, begins], [['unread'], ['queued', GROK, 'chosen_not_ready', STILL_CHECKING], [id]])
})

for (const open of [false, true]) test(`where Grok Build is ${open ? 'open, its check changes only the words of work for it' : 'closed, a report of its check changes no answer'}`, async () => {
  const s = open ? await grokBench() : await bench()
  const desk = await s.pair(s.person.accountId, 'Desk')
  const signedOut = { ...CLAUDE_CODE, problem: 'signed_out' }
  const report = (...more: object[]) => s.poll(desk, [], [], [signedOut, ...more], { version: RUNNER.version })
  await report()
  const { id } = await s.start()
  const answers = async () => {
    await s.settled()
    const { state, queuedCause, queuedReason } = await s.run(id)
    const said = [JSON.stringify([state, queuedCause, queuedReason])]
    for (const kind of ['chat', 'document', 'message', 'thread', 'factory_chat', 'build', 'test']) for (const pick of [null, { agent: 'claude' }, { agent: GROK, ...CLICKED }]) {
      const response = await s.request('POST', '/api/runs/resolve', { headers: { ...s.person.headers, 'x-legan-agents': 'claude,codex,grok' }, body: { kind, pick } })
      said.push(`${kind} ${pick?.agent ?? 'no pick'} ${response.status} ${await response.text()}`)
    }
    return said
  }
  const before = await answers()
  await report(CHECKING)
  const changed = (await answers()).filter((said, at) => said !== before[at])
  if (open) {
    assert.ok(changed.length > 0)
    for (const said of changed) assert.match(said, new RegExp(`^(?!build|test)\\w+ ${GROK} 200 .*${STILL_CHECKING}`))
  } else assert.deepEqual(changed, [])
})

test('work for a picked computer says what is missing there once the check ends without an account, and begins when it is there', async () => {
  for (const end of [{ ...GROK_BUILD, problem: 'signed_out' }, { ...GROK_BUILD, version: null, problem: 'missing' }]) {
    const s = await grokBench()
    const [desk, laptop] = [await s.pair(s.person.accountId, 'Desk'), await s.pair(s.person.accountId, 'Laptop')]
    await s.poll(laptop, [grokAccount()], [], [GROK_BUILD])
    await s.poll(desk, [], [], [CHECKING])
    const { id } = await s.start({ pick: { agent: GROK, ...CLICKED, machine: desk.machineId } })
    await s.poll(desk, [], [], [end])
    await s.settled()
    const { state, queuedCause, queuedReason } = await s.run(id)
    assert.deepEqual([state, queuedCause, queuedReason], ['queued', 'chosen_not_ready', 'Grok Build isn’t ready on “Desk”. Check that it’s installed and signed in there, and the work begins.'], end.problem)
    assert.deepEqual((await s.poll(desk, [grokAccount()], [], [GROK_BUILD])).flatMap(command => (command.type === 'run' ? [command.run.id] : [])), [id])
  }
})

test('a computer that can’t take the picked work is refused with what is true there: the agent isn’t ready, the account isn’t there, or the computer is gone', async () => {
  const s = await grokBench()
  const [desk, laptop, old] = [await s.pair(s.person.accountId, 'Desk'), await s.computer('Laptop'), await s.computer('Old')]
  await s.poll(desk, [], [], [{ ...GROK_BUILD, problem: 'signed_out' }])
  const { source } = await s.keyOf(laptop, 'claude')
  assert.equal((await s.request('DELETE', `/api/machines/${old.machineId}`, { headers: s.person.headers })).status, 204)
  const refused = async (pick: object) => {
    const response = await s.request('POST', '/api/runs/resolve', { headers: { ...s.person.headers, 'x-legan-agents': 'claude,codex,grok' }, body: { kind: 'chat', pick } })
    const { refused: said } = (await response.json()) as SourceAnswer
    return [said?.reason, said?.text]
  }
  const gone = ['machine_unknown', 'That computer isn’t one of your computers now. Choose another one.']
  assert.deepEqual(await refused({ agent: GROK, ...CLICKED, machine: desk.machineId }), ['machine_unknown', 'Grok Build isn’t ready on “Desk”. Choose another computer or another agent.'])
  assert.deepEqual(await refused({ agent: 'codex', machine: desk.machineId }), ['machine_unknown', 'Codex isn’t ready on “Desk”. Choose another computer or another agent.'])
  assert.deepEqual(await refused({ source, machine: desk.machineId }), ['machine_unknown', 'That computer can’t use this account. Choose another computer, then send it again.'])
  assert.deepEqual([await refused({ agent: 'claude', machine: old.machineId }), await refused({ source, machine: old.machineId })], [gone, gone])
})

for (const [state, says] of [
  ['offline', '“Desk” is offline. Wake it up, or choose another computer. If it’s on already, start Legan again there.'],
  ['paused', '“Desk” is paused. Resume it in Router, or choose another computer.'],
] as const) test(`a picked computer that is ${state} before the check of the agent has an answer is said to be ${state}`, async () => {
  const s = await grokBench()
  const desk = await s.pair(s.person.accountId, 'Desk')
  await s.poll(desk, [], [], [CHECKING])
  if (state === 'offline') s.platform.clock.advance(10 * 60_000)
  else assert.ok((await s.request('PUT', `/api/machines/${desk.machineId}/paused`, { headers: s.person.headers, body: { paused: true } })).ok)
  const response = await s.request('POST', '/api/runs/resolve', { headers: { ...s.person.headers, 'x-legan-agents': 'claude,codex,grok' }, body: { kind: 'chat', pick: { agent: GROK, ...CLICKED, machine: desk.machineId } } })
  assert.equal(response.status, 200)
  const { refused } = (await response.json()) as SourceAnswer
  assert.deepEqual([refused?.reason, refused?.text], ['machine_unknown', says])
})
