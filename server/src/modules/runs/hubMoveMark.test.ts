import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StartInput } from './index.ts'
import { DOCUMENT, key, moveBench } from './testing/hubMove.ts'
import { WORK, WORK_LABEL } from './testing/order.ts'
import { account, MARK } from './testing/router.ts'

const PAIR = { accounts: { 'old-1': { to: 'new-1', paid: true } } }

async function pickedAt() {
  const s = await moveBench({ laptop: [account('claude', MARK, { label: WORK_LABEL })], desktopHas: [key('old-1', 'DeepSeek')], studioHas: [key('new-1', 'DeepSeek')] })
  await s.set({ order: { claude: [{ source: WORK }] } })
  const pick = { source: s.DESK, account: 'old-1', pickedAccount: true } as StartInput['pick']
  const marks = async (...ids: string[]) => {
    const { rows } = await s.platform.db.query<{ id: string; bound: { source: string; account?: string }; picked_account: object | null }>('select id, bound, picked_account from runs_runs where id = any($1)', [ids])
    return ids.map(id => rows.find(row => row.id === id)).map(row => [row?.bound.source, row?.bound.account, row?.picked_account])
  }
  return { s, pick, marks }
}

test('an account of the old hub that a person picked is still picked at the new hub, for a waiting job and for the next message of a chat', async () => {
  const { s, pick, marks } = await pickedAt()
  const talk = await s.start({ sessionId: 'ses-a', pick })
  const [first] = await s.beat('laptop')
  assert.equal(first?.id, talk.id)
  await s.ends('laptop', talk.id, first.leaseToken)
  s.sleeps('desktop')
  await s.beat('laptop')
  const waiting = await s.start({ ...DOCUMENT, pick })
  assert.deepEqual(await s.beat('laptop'), [])
  await s.move(PAIR)
  const given = await s.go(6)
  assert.deepEqual(given.map(({ spec }) => [spec.id, spec.hub?.name, spec.hub?.account]), [[waiting.id, 'Studio', 'new-1']], 'the job begins, though the order has no yes to that account')
  assert.deepEqual(await marks(talk.id, waiting.id), Array.from({ length: 2 }, () => [s.STUDIO, 'new-1', { source: s.STUDIO, account: 'new-1' }]))
  await s.ends('laptop', waiting.id, given[0]!.spec.leaseToken)
  const next = await s.start({ sessionId: 'ses-a' })
  assert.deepEqual((await s.go(2)).map(({ spec }) => [spec.id, spec.hub?.name, spec.hub?.account]), [[next.id, 'Studio', 'new-1']])
})

test('after "Stay" a waiting job has the account that the person picked at first, and it begins there', async () => {
  const { s, pick, marks } = await pickedAt()
  s.sleeps('desktop')
  await s.beat('laptop')
  const job = await s.start({ ...DOCUMENT, pick })
  const sent = await marks(job.id)
  assert.deepEqual(sent, [[s.DESK, 'old-1', { source: s.DESK, account: 'old-1' }]])
  const mini = await s.pair(s.person.accountId, 'Mini')
  await s.move({ computers: [s.laptop.machineId, mini.machineId], ...PAIR })
  for (let i = 0; i < 9 && (await marks(job.id))[0]?.[0] !== s.STUDIO; i++) {
    if (i) assert.deepEqual(await s.beat('laptop'), [])
    await s.beat('studio')
    s.platform.clock.advance(1000)
  }
  assert.deepEqual(await marks(job.id), [[s.STUDIO, 'new-1', { source: s.STUDIO, account: 'new-1' }]])
  s.sleeps('studio')
  delete s.on.desktop.asleep
  await s.beat('desktop')
  await s.ask('DELETE', `/hub-plan/${await s.planId()}`)
  const given = await s.go(6)
  assert.deepEqual(given.map(({ spec }) => [spec.id, spec.hub?.name, spec.hub?.account]), [[job.id, 'Desktop', 'old-1']])
  assert.deepEqual(await marks(job.id), sent)
})
