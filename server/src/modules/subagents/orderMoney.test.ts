import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OrderEntry, SourcePick } from '../../../../shared/index.ts'
import type { MachineId, RunId } from '../../platform/index.ts'
import { bench, signIn, sourceOf, type Bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

const CLAUDE = sourceOf('claude')
const GONE = `claude/mark/${'9'.repeat(64)}`
const YES: OrderEntry[] = [{ source: CLAUDE, paid: { at: '2026-12-01T00:00:00.000Z' } }]
const FREE = [signIn('codex'), signIn('claude')]
const COSTS = [signIn('codex'), signIn('claude', { address: { host: 'ai.example.net', custom: false } })]

const MONEY = {
  'free': { accounts: FREE, before: [], after: [], may: true },
  'costs money': { accounts: COSTS, before: [], after: [], may: false },
  'costs money, with a yes': { accounts: COSTS, before: YES, after: YES, may: true },
  'costs money, and the yes is taken back while it waits': { accounts: COSTS, before: YES, after: [], may: false },
}

const PICKS = {
  'nothing': () => null,
  'the program': () => ({ agent: 'claude' }),
  'the computer': machine => ({ agent: 'claude', machine }),
  'the account': () => ({ source: CLAUDE, pickedAccount: true }),
} satisfies Record<string, (machine: MachineId) => SourcePick | null>

let n = 0
async function orderIs(s: Bench, list: OrderEntry[] | null): Promise<void> {
  const [answer] = await s.records.mutate(s.me, 'server:runs', [{ mutationId: `runs:money-${++n}`, op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, subagents: { on: true }, order: list ? { claude: [...list, { source: GONE }] } : {} } }])
  assert.equal(answer?.status, 'applied', JSON.stringify(answer))
}

async function isSent(s: Bench, id: string, running: string[]): Promise<boolean> {
  const got = [...await s.poll(s.desk, { running })]
  await s.runs.sweep()
  got.push(...await s.poll(s.desk, { running: [...running, ...got.map(one => one.id)] }))
  s.platform.clock.advance(5000)
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  const run = await s.run(id)
  const sent = got.some(one => one.id === id)
  if (!sent) assert.match(run.queuedReason ?? '', /yes to (its|the) cost/)
  return sent
}

for (const [money, { accounts, before, after, may }] of Object.entries(MONEY)) for (const [picked, pick] of Object.entries(PICKS)) {
  const spends = may || picked === 'the account'

  test(`a sub-agent that names the account of its chat, for which the person picked ${picked}, at an account that is “${money}”`, async () => {
    const s = await bench({ accounts })
    for (const times of [1, 2, 3]) {
      await orderIs(s, null)
      const main = await s.main({ pick: pick(s.desk.machineId) })
      let to: string | undefined
      for (let i = 1; i < times; i++) {
        const sub = await s.started(main.id, { pick: { source: CLAUDE }, ...(to && { to }) })
        to = sub.session
        await s.done(await s.works(sub.run))
      }
      await orderIs(s, before)
      const answer = await s.start(main.id, { pick: { source: CLAUDE }, ...(to && { to }) })
      if (answer.ok) {
        await orderIs(s, after)
        assert.equal(await isSent(s, answer.subagent.run, [main.id]), spends, `time ${times}`)
        await s.runs.stop(s.me, answer.subagent.run as RunId)
      } else assert.deepEqual([answer.reason, spends], ['not_ready', false], `time ${times}`)
      await s.done(main)
    }
  })

  test(`a chat for which the person picked ${picked} is woken by its sub-agent, at an account that is “${money}”`, async () => {
    const s = await bench({ accounts })
    const f = await family(s, 1, { pick: pick(s.desk.machineId) })
    await s.done(f.main)
    await orderIs(s, before)
    await s.report(f.specs[0]!, [{ type: 'done', text: 'One.' }])
    await s.drain()
    const [wake] = await f.wakes()
    assert.ok(wake)
    await orderIs(s, after)
    assert.equal(await isSent(s, wake.id, []), spends)
  })
}
