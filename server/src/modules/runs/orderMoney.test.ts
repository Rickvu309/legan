import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { OrderEntry } from '../../../../shared/index.ts'
import { WORK } from './testing/order.ts'
import { COSTS, isSent, lone, MONEY, tableOf, work } from './testing/orderMoney.ts'

for (const [name, check] of tableOf('a chat')) test(name, check)

for (const [money, { signIn, before, after, may }] of Object.entries(MONEY)) for (const named of [false, true]) {
  test(`an agent’s test at an account that is ${money}${named ? ', and the settings name the account' : ''}`, async () => {
    const s = await lone(signIn)
    const save = (list: OrderEntry[]) => s.orderIs(list, named ? { routes: { build: { agent: 'claude', source: WORK, model: null } } } : {})
    await save(before)
    const sent = await isSent(s, () => work(s, { name: 'test-one', n: 1, pick: { source: WORK, machine: s.laptop.machineId } }, 'test'), () => save(after))
    assert.equal(sent, may || named)
  })
}

test('work that the person sends to an account by hand spends there only when the call says that the person picked it', async () => {
  const s = await lone(COSTS)
  await s.orderIs([])
  for (const pickedAccount of [false, true]) {
    const { id } = await s.start({ sessionId: `sent-${pickedAccount}` })
    const { status } = await s.post(`/api/runs/${id}/rerun`, { pick: { source: WORK, ...(pickedAccount && { pickedAccount }) } })
    assert.equal(status, 200)
    await s.settled()
    assert.deepEqual((await s.beat(s.laptop)).map(one => one.id), pickedAccount ? [id] : [])
    if (!pickedAccount) await s.runs.stop(s.person.accountId, id)
  }
})

test('of the jobs from before, only one that a person sent to a key that they picked counts as picked', async () => {
  const s = await lone(COSTS)
  const key = await s.keySource()
  const by = async (source: string, reason: string, wrote = false) => {
    const { id } = await s.start({ sessionId: `${source}-${reason}-${wrote}` })
    await s.platform.db.query('update runs_runs set source = $2, source_reason = $3, quote = $4 where id = $1', [id, source, reason, wrote ? JSON.stringify([{ run: id, wrote: { by: 'agent', run: id } }]) : null])
    return id
  }
  const picked = [await by(key, 'picked'), await by(key, 'sent_by_hand')]
  for (const [source, reason, wrote] of [[key, 'picked', true], [key, 'continues'], [WORK, 'picked'], [WORK, 'default_agent']] as const) await by(source, reason, wrote)
  await s.platform.db.query('alter table runs_runs drop column picked_account')
  await s.platform.db.query(readFileSync(new URL('./migrations/056_picked_account.sql', import.meta.url), 'utf8'))
  const { rows } = await s.platform.db.query<{ id: string; picked_account: unknown }>('select id, picked_account from runs_runs where picked_account is not null order by n')
  assert.deepEqual(rows, picked.map(id => ({ id, picked_account: { source: key } })))
})

test('every statement that writes a new job writes whether the person picked its account', () => {
  const inserts = readdirSync(new URL('.', import.meta.url)).filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .flatMap(file => readFileSync(new URL(file, import.meta.url), 'utf8').match(/insert into runs_runs \([^)]*\)/g) ?? [])
  assert.equal(inserts.length, 4)
  for (const insert of inserts) assert.match(insert, /\bpicked_account\b/)
})
