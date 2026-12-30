import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_IDS, AGENTS, can, nameOf } from '../../platform/agents/agentList.ts'
import { LATEST_RUNNER_VERSION } from '../machines/index.ts'
import { MARK, account, bench } from './testing/router.ts'

const REPORTED = AGENT_IDS.map(id => ({ id, name: nameOf(id), version: AGENTS[id].oldestBuilder ?? AGENTS[id].oldest }))
const OTHERS = AGENT_IDS.filter(id => !can(id, 'outsideText'))

for (const router of [false, true]) test(`each agent has its own oldest Legan for text from someone else, ${router ? 'with' : 'without'} the choice of accounts`, async t => {
  for (const agent of AGENT_IDS) {
    const { modesFrom } = AGENTS[agent]
    t.after(() => Object.assign(AGENTS[agent], { modesFrom }))
  }
  const s = await bench({ router })
  const desk = await s.pair(s.person.accountId, 'Desk')
  const poll = async (version: string) =>
    (await s.poll(desk, [account('claude', MARK)], [], REPORTED, { version })).flatMap(c => (c.type === 'run' ? [c.run.id] : []))
  await poll('0.2.150')
  await s.set({ machine: desk.machineId })
  await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'mail', collection: 'issues', id: 'MAIL', op: 'put', data: { title: 'From a client', outside: true } as never }])
  const start = async () => s.run((await s.start({ issueId: 'MAIL' })).id)
  for (const agent of OTHERS) Object.assign(AGENTS[agent], { modesFrom: '0.2.200' })
  const first = await start()
  assert.deepEqual(await poll('0.2.150'), [first.id])
  await s.runs.stop(s.person.accountId, first.id)
  Object.assign(AGENTS.claude, { modesFrom: '0.2.200' })
  const second = await start()
  assert.deepEqual(await poll('0.2.150'), [])
  await s.settled()
  const waiting = await s.run(second.id)
  assert.equal(waiting.state, 'queued')
  assert.match(waiting.queuedReason ?? '', /too old/)
  assert.deepEqual(await poll('0.2.200'), [second.id])
})

test('what a page hears before it starts work on a computer whose update needs a command has the sentence and no mark beside it', async t => {
  const { modesFrom } = AGENTS.claude
  t.after(() => Object.assign(AGENTS.claude, { modesFrom }))
  Object.assign(AGENTS.claude, { modesFrom: '0.2.200' })
  const s = await bench()
  const desk = await s.pair(s.person.accountId, 'Desk')
  await s.poll(desk, [account('claude', MARK)], [], REPORTED, { version: '0.2.150', notTaken: { version: LATEST_RUNNER_VERSION, why: 'needs_command' } })
  await s.set({ machine: desk.machineId })
  await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'mail', collection: 'issues', id: 'MAIL', op: 'put', data: { title: 'From a client', outside: true } as never }])
  const res = await s.request('POST', '/api/runs/resolve', { headers: s.person.headers, body: { kind: 'chat', pick: null, issueId: 'MAIL' } })
  assert.equal(res.status, 200)
  const heard = await res.text()
  assert.match(heard, /Legan on “Desk” is too old\. The computer’s page in Legan shows the command for the update/)
  assert.doesNotMatch(heard, /needsCommand/)
})

const NEEDS = { notTaken: { version: LATEST_RUNNER_VERSION, why: 'needs_command' } }
const BEGINS = 'It updates itself when it is idle, and the work begins.'
const COMMAND = 'The computer’s page in Legan shows the command for the update. Run it on that computer'

for (const router of [false, true]) test(`work and chats that wait for a newer Legan name the command when each computer they could go to needs it, ${router ? 'with' : 'without'} the choice of accounts`, async () => {
  const s = await bench({ router })
  const [desk, laptop] = [await s.pair(s.person.accountId, 'Desk'), await s.pair(s.person.accountId, 'Laptop')]
  const says = async (computer: typeof desk, more: object = {}) => {
    await s.poll(computer, [account('claude', MARK)], [], REPORTED.filter(one => one.id === 'claude'), { version: '0.2.30', ...more })
  }
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  await says(desk, NEEDS)
  await says(laptop)
  await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'mail', collection: 'issues', id: 'MAIL', op: 'put', data: { title: 'From a client', outside: true } as never }])
  const { id } = await s.start({ issueId: 'MAIL' })
  const reason = async () => {
    await s.settled()
    return (await s.run(id)).queuedReason ?? ''
  }
  const chat = async () => s.start({ mode: 'chat' }).then(() => '', (error: Error) => error.message)
  const mark = async () => {
    const wait = await turns.waits(s.person.accountId)
    return wait && 'needsCommand' in wait && wait.needsCommand
  }
  if (!router) {
    assert.equal(await reason(), `Legan on your computer is too old. ${BEGINS}`, 'the other computer updates by itself')
    assert.deepEqual([await chat(), await mark()], ['Legan on your computer is too old for this chat. It updates itself when it is idle, then try again.', false])
  }
  await says(laptop, NEEDS)
  assert.match(await reason(), new RegExp(`^Legan on (your computer|“(Desk|Laptop)”) is too old\\. ${COMMAND}, and the work begins\\.$`))
  assert.deepEqual([await chat(), await mark()], [`Legan on your computer is too old for this chat. ${COMMAND}, then try again.`, true])
  await says(desk)
  await says(laptop)
  assert.ok((await reason()).endsWith(BEGINS))
})
