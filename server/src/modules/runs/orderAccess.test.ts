import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OrderAccounts } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { account } from './testing/router.ts'
import { HOME, HOME_LABEL, orderBench, PAID, WORK_LABEL } from './testing/order.ts'

async function twoPeople() {
  const s = await orderBench()
  const workspace = s.person.accountId
  const member = await testSignIn(s.app, s.platform)
  assert.equal((await s.request('POST', '/api/auth/workspace', { headers: s.person.headers, body: { name: 'Studio' } })).status, 201)
  const members = membersFor(s.platform.db, workspace)
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  const theirs = { ...member.headers, 'x-legan-workspace': workspace }
  const read = async (path: string, headers: Record<string, string> = theirs) => {
    const res = await s.request('GET', path, { headers })
    return { status: res.status, body: await res.text() }
  }
  const [put] = await s.records.mutate<string>(workspace, 'browser', [{ mutationId: 'plan', collection: 'issues', id: 'plan', op: 'put', data: { title: 'Plan', team: null, project: null } }])
  assert.equal(put?.status, 'applied')
  const key = await s.keySource()
  assert.equal(await s.save({ claude: [{ source: HOME }, { source: key, paid: { at: PAID, rev: 1 } }] }), 'applied')
  s.platform.clock.advance(1)
  const resetsAt = new Date(s.platform.clock.now().getTime() + 14_400_000).toISOString()
  await s.tell(s.desktop, { more: { left: [{ agent: 'claude', window: 'five_hour', used: 100, resetsAt, agoMs: 0, reached: true }] } })
  return { ...s, workspace, member, theirs, read, key }
}

const THIRD = '9'.repeat(64)
const SECRETS = [HOME_LABEL, WORK_LABEL, 'DeepSeek', 'in your order of accounts', 'skipped', 'not_in_order']
const told = (body: string) => SECRETS.filter(secret => body.includes(secret))

test('another person of the workspace reads the work of the owner without the accounts of its order and without the reason of its wait', async () => {
  const s = await twoPeople()
  const { id } = await s.start({ sessionId: 'talk', issueId: 'plan' })
  const [job] = await s.beat(s.laptop)
  assert.deepEqual([job?.id, (await s.run(id)).choice?.order?.skipped?.map(({ source }) => source)], [id, [HOME]])
  const waits = await s.start({ sessionId: 'other', issueId: 'plan', pick: { source: s.key }, mark: { brought: true } })
  assert.equal(await s.save({ claude: [{ source: HOME }] }), 'applied')
  await s.settled()
  const paths = [id, waits.id].flatMap(one => [`/api/runs/${one}`, `/api/runs/${one}/events`])
  for (const path of [...paths, '/api/sync/snapshot', '/api/runs/order/accounts']) {
    const [mine, others] = [await s.read(path, s.person.headers), await s.read(path)]
    assert.equal(mine.status, 200, path)
    assert.equal(others.status, 200, path)
    assert.deepEqual(told(others.body), [], path)
  }
  assert.ok(told((await s.read(`/api/runs/${id}`, s.person.headers)).body).includes('skipped'))
  assert.ok(told((await s.read(`/api/runs/${waits.id}`, s.person.headers)).body).includes('in your order of accounts'))
  assert.ok(told((await s.read('/api/sync/snapshot', s.person.headers)).body).includes('skipped'))
})

test('the default of another person of the workspace is used as before, also when it costs money and the owner has an order', async () => {
  const s = await twoPeople()
  const phone = await s.pair(s.workspace, 'Phone', undefined, s.member.accountId)
  await s.poll(phone, [account('claude', THIRD, { label: 'm•••@e•••.net', address: { host: 'ai.example.net', custom: false } })])
  const { id } = await s.start({ startedBy: s.member.accountId })
  assert.partialDeepStrictEqual(await s.run(id), { queuedReason: null, choice: { source: `claude/mark/${THIRD}` } })
})

test('work of another person of the workspace does not follow the order of its owner', async () => {
  const s = await twoPeople()
  const phone = await s.pair(s.workspace, 'Phone', undefined, s.member.accountId)
  await s.poll(phone, [account('claude', THIRD, { label: 'm•••@e•••.net' })])
  const res = await s.request('POST', '/api/runs', { headers: s.theirs, body: { requestId: 'theirs', sessionId: 'theirs', message: 'Plan', issueId: 'plan' } })
  const body = await res.text()
  assert.equal(res.status, 200, body)
  assert.deepEqual(told(body), [])
  const { run } = JSON.parse(body) as { run: { id: Parameters<typeof s.run>[0] } }
  assert.deepEqual([(await s.run(run.id)).choice?.source, (await s.run(run.id)).choice?.order], [`claude/mark/${THIRD}`, undefined])
  const { accounts } = JSON.parse((await s.read('/api/runs/order/accounts')).body) as OrderAccounts
  assert.deepEqual([...new Set(accounts.flatMap(({ computers }) => computers))], ['Phone'])
})
