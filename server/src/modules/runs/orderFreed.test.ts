import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import { HOME, orderBench, PAID, WORK } from './testing/order.ts'
import { COSTS, lone, work } from './testing/orderMoney.ts'

type Lone = Awaited<ReturnType<typeof lone>>

const chatAt = (source: string) => ({ routes: { chat: { agent: 'claude', source, model: null } } })

const markOf = async (s: Pick<Lone, 'platform'>, id: string) => (await s.platform.db.query<{ source: string; source_reason: string; picked_account: unknown }>('select source, source_reason, picked_account from runs_runs where id = $1', [id])).rows[0]!

function beforeTheLock({ platform: { db } }: Lone, act: () => Promise<unknown>): () => boolean {
  const { tx } = db
  let done = false
  db.tx = run => tx.call(db, client => run({ ...client, query: (async (text: string, values?: unknown[]) => {
    if (!done && /given, kinds, quote from runs_runs where id = any/.test(text)) {
      done = true
      db.tx = tx
      await act()
    }
    return client.query(text, values)
  }) as typeof client.query })) as never
  return () => done
}

const FIRST: Record<string, { pick?: (s: Lone) => SourcePick; sent?: true }> = {
  'nothing': {},
  'the program': { pick: () => ({ agent: 'claude' }) },
  'the computer': { pick: s => ({ agent: 'claude', machine: s.laptop.machineId }) },
  'the account that the page only showed': { pick: () => ({ source: WORK }) },
  'the account, sent there by a page that doesn’t say who picked it': { sent: true },
}

for (const [first, { pick, sent }] of Object.entries(FIRST)) for (const named of [false, true]) test(`a job that waits for a yes, started with ${first}, begins when the person picks that same account${named ? ' and its computer' : ''}`, async () => {
  const s = await lone(COSTS)
  await s.orderIs([])
  const { id } = await s.start({ sessionId: 'talk', pick: pick?.(s) ?? null })
  const sendTo = async (to: SourcePick) => s.post(`/api/runs/${id}/rerun`, { pick: to, ifWaiting: true })
  if (sent) assert.equal((await sendTo({ source: WORK })).status, 200)
  await s.settled()
  assert.deepEqual(await s.beat(s.laptop), [])
  const picked = { source: WORK, pickedAccount: true, ...(named && { machine: s.laptop.machineId }) } as const
  assert.equal((await sendTo(picked)).status, 200)
  await s.settled()
  assert.deepEqual((await s.beat(s.laptop)).map(one => one.id), [id])
  const again = await sendTo(picked)
  assert.deepEqual([again.status, again.body.run?.id], [200, id])
})

test('a job that waits at an account of a hub begins when the person picks that same account of the hub', async () => {
  const s = await orderBench()
  await s.join()
  await s.orderIs({ source: HOME })
  const at = { source: s.HUB, account: 'acc-1' }
  const { id } = await s.start({ sessionId: 'talk', pick: at })
  await s.settled()
  assert.deepEqual(await s.beat(s.laptop), [])
  await s.post(`/api/runs/${id}/rerun`, { pick: { ...at, pickedAccount: true } })
  await s.settled()
  assert.deepEqual((await s.beat(s.laptop)).map(one => one.id), [id])
})

test('waiting work whose first account is gone, and whose key was taken out of the order, goes to the account that the setting names now, and is marked with it', async () => {
  const s = await orderBench({ signIn: COSTS })
  const key = { source: await s.keySource(), paid: { at: PAID, rev: 1 } }
  assert.equal(await s.save({ claude: [{ source: HOME }, key] }, chatAt(HOME)), 'applied')
  const resetsAt = new Date(s.platform.clock.now().getTime() + 4 * 60 * 60_000).toISOString()
  await s.tell(s.desktop, { more: { left: [{ agent: 'claude', window: 'five_hour', used: 100, resetsAt, agoMs: 0, reached: true }] } })
  const { id } = await s.start({ sessionId: 'talk' })
  const mark = async () => (await s.platform.db.query<{ source: string; picked_account: unknown }>('select source, picked_account from runs_runs where id = $1', [id])).rows[0]
  assert.deepEqual(await mark(), { source: key.source, picked_account: { source: HOME } })
  assert.equal(await s.save({ claude: [{ source: HOME }] }, chatAt(WORK)), 'applied')
  assert.ok((await s.request('DELETE', `/api/machines/${s.desktop.machineId}`, { headers: s.person.headers })).ok)
  await s.settled()
  assert.deepEqual(await mark(), { source: WORK, picked_account: { source: WORK } })
  assert.deepEqual((await s.beat(s.laptop)).map(one => one.id), [id])
})

test('a build at an account without a yes is refused before it starts, and the words say to build again', async () => {
  const s = await lone(COSTS)
  await s.orderIs([])
  await assert.rejects(work(s, { name: 'refused', n: 1, pick: { source: WORK } }, 'build'), (error: Error) => {
    assert.match(error.message, /Put it back there or choose an account, then build again\.$/)
    return true
  })
  assert.equal((await s.platform.db.query('select 1 from runs_runs')).rows.length, 0)
})

test('a job that the order moved on, and that was then sent by its program alone, takes the mark of the account that the person picks, also when it is there already', async () => {
  const s = await orderBench({ signIn: COSTS })
  assert.equal(await s.save({ claude: [{ source: HOME }, { source: WORK, paid: { at: PAID } }] }, chatAt(HOME)), 'applied')
  const resetsAt = new Date(s.platform.clock.now().getTime() + 4 * 60 * 60_000).toISOString()
  await s.tell(s.desktop, { more: { left: [{ agent: 'claude', window: 'five_hour', used: 100, resetsAt, agoMs: 0, reached: true }] } })
  const { id } = await s.start({ sessionId: 'talk' })
  const sendTo = async (pick: SourcePick) => {
    assert.equal((await s.post(`/api/runs/${id}/rerun`, { pick, ifWaiting: true })).status, 200)
    return markOf(s, id)
  }
  assert.deepEqual(await sendTo({ agent: 'claude' }), { source: WORK, source_reason: 'sent_by_hand', picked_account: { source: HOME } })
  assert.deepEqual(await sendTo({ source: WORK, pickedAccount: true }), { source: WORK, source_reason: 'sent_by_hand', picked_account: { source: WORK } })
})

const LISTS = { 'an order without a yes': [], 'a yes in the order': [{ source: WORK, paid: { at: PAID } }] }

for (const [name, list] of Object.entries(LISTS)) for (const sent of [false, true]) test(`a pick that arrives while a computer takes the job is kept, with ${name}${sent ? ', for a job already sent there by a page that doesn’t say who picked it' : ''}`, async () => {
  const s = await lone(COSTS)
  await s.orderIs(list)
  const { id } = await s.start({ sessionId: 'talk' })
  const sendTo = async (pick: SourcePick) => assert.equal((await s.post(`/api/runs/${id}/rerun`, { pick, ifWaiting: true })).status, 200)
  if (sent) await sendTo({ source: WORK })
  await s.settled()
  const arrived = beforeTheLock(s, () => sendTo({ source: WORK, pickedAccount: true }))
  const first = await s.beat(s.laptop)
  assert.ok(arrived())
  assert.deepEqual((await markOf(s, id)).picked_account, { source: WORK })
  const [job] = first.length ? first : await s.beat(s.laptop)
  assert.equal(job?.id, id)
  assert.deepEqual((await markOf(s, id)).picked_account, { source: WORK })
  await s.finish(s.laptop, id, job!.leaseToken)
  await s.orderIs([])
  const next = await s.start({ sessionId: 'talk', requestId: 'next' })
  await s.settled()
  assert.deepEqual((await s.beat(s.laptop)).map(one => one.id), [next.id])
})
