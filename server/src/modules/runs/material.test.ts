import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { setup } from './testing/setup.ts'

const BESIDE = { text: 'Beside the request', given: ['SAID-1'] }

test('material is asked for each time a run is sent to its computer or tried again, and the run keeps no copy', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.poll(token)
  let material: { text: string; given: string[] } | null = BESIDE
  const asked: (string | null)[] = []
  s.runs.material(async (_tx, run) => {
    asked.push(run.requestId)
    return material
  })
  const { id } = await s.start(accountId, { requestId: 'channels:inb_1' })
  const [first] = await s.claim(token)
  assert.match(first?.prompt ?? '', /Tóm tắt hợp đồng\n\nBeside the request$/)
  assert.ok((await s.runs.givenTo(accountId, id)).includes('SAID-1'), 'what stands behind the material counts as given')
  assert.deepEqual((await s.platform.db.query("select 1 from runs_runs where strpos(to_jsonb(runs_runs)::text, 'Beside the request') > 0")).rows, [])
  material = null
  s.platform.clock.advance(20_000)
  const [again] = await s.claim(token)
  assert.equal(again?.id, id)
  assert.match(again?.prompt ?? '', /Tóm tắt hợp đồng$/)
  assert.deepEqual(asked, ['channels:inb_1', 'channels:inb_1'])
  let spec: typeof again | undefined = again
  for (const requestId of ['again-1', 'again-2']) {
    assert.ok(spec)
    assert.equal((await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error: 'Out of credit' }])).status, 200)
    assert.notEqual((await s.runs.rerun(accountId, spec.id, { requestId })).id, id)
    spec = (await s.claim(token))[0]
  }
  assert.deepEqual(asked.slice(2), ['channels:inb_1', 'channels:inb_1'], 'work that is tried again is known by the first try')
})

test('work is given what stands behind a document that its material was made from', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.poll(token)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'm-1', collection: 'issues', id: 'ISS-1', op: 'put', data: { title: 'Pay' } as never }, { mutationId: 'm-0', collection: 'issues', id: 'PAY-1', op: 'put', data: { title: 'Pay', importedPrivate: true } as never }, { mutationId: 'm-2', collection: 'documents', id: 'doc-1', op: 'put', data: { title: 'Memo', issue: 'ISS-1', copiedFor: ['ISS-2', 'unknown'], body: [] } as never }])
  s.runs.material(async () => ({ text: 'Beside the request', given: ['doc-1'] }))
  const { id } = await s.start(accountId, { requestId: 'channels:inb_1' })
  await s.claim(token)
  assert.deepEqual((await s.runs.givenTo(accountId, id)).toSorted(), ['ISS-1', 'ISS-2', 'doc-1', 'unknown'])
  assert.equal((await s.runs.closedRuns(accountId, [id])).has(id), true, 'a list that is not whole')
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'm-3', collection: 'issues', id: 'ISS-3', op: 'put', data: { title: 'Lunch' } as never }, { mutationId: 'm-4', collection: 'documents', id: 'doc-1', op: 'put', data: { title: 'Memo', issue: 'ISS-3', body: [] } as never }])
  assert.equal((await s.runs.closedRuns(accountId, [id])).has(id), true, 'also after the document was moved')
})

test('a lookup that fails holds back only its own work, and that work starts once the lookup answers', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.poll(token)
  let fails = true
  s.runs.material(async (tx, run) => {
    if (run.requestId !== 'channels:inb_1') return null
    if (fails) await tx.query('select 1 / 0')
    return BESIDE
  })
  const { id } = await s.start(accountId, { requestId: 'channels:inb_1', sessionId: 'ses_1' })
  const other = await s.start(accountId, { requestId: 'other', sessionId: 'ses_2' })
  assert.deepEqual((await s.claim(token)).map(run => run.id), [other.id])
  assert.equal((await s.runs.get(accountId, id))?.state, 'queued')
  fails = false
  const [first] = await s.claim(token)
  assert.equal(first?.id, id)
  fails = true
  s.platform.clock.advance(20_000)
  assert.ok(!(await s.claim(token)).some(run => run.id === id), 'it is not sent again without its text')
  assert.equal((await s.runs.get(accountId, id))?.state, 'running')
  fails = false
  const again = (await s.claim(token)).find(run => run.id === id)
  assert.match(again?.prompt ?? '', /Beside the request$/)
  assert.notEqual(again?.leaseToken, first?.leaseToken)
})

test('work that somebody else tries again goes without the material', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.poll(token)
  s.runs.material(async () => BESIDE)
  await s.start(accountId, { requestId: 'channels:inb_1' })
  const [first] = await s.claim(token)
  assert.ok(first)
  await s.report(token, first.id, first.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error: 'Out of credit' }])
  await s.runs.rerun(accountId, first.id, { requestId: 'again-1' })
  await s.platform.db.query("update runs_runs set started_by = 'acc_other' where id = $1", [first.id])
  const [again] = await s.claim(token)
  assert.match(again?.prompt ?? '', /Tóm tắt hợp đồng$/)
})

test('ten minutes after its lookup first failed, work ends and says what to do; how long it waited before does not count', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.poll(token)
  let fails = true
  s.runs.material(async () => {
    if (fails) throw new Error('The lookup failed')
    return BESIDE
  })
  const stateOf = async (id: RunId) => (await s.runs.get(accountId, id))?.state
  const { id } = await s.start(accountId, { requestId: 'channels:inb_1' })
  s.platform.clock.advance(60 * 60_000)
  assert.deepEqual(await s.claim(token), [])
  assert.equal(await stateOf(id), 'queued')
  fails = false
  const [first] = await s.claim(token)
  assert.equal(first?.id, id)
  fails = true
  s.platform.clock.advance(20 * 60_000)
  assert.deepEqual(await s.claim(token), [])
  assert.equal(await stateOf(id), 'running', 'the count begins again after a lookup that answered')
  s.platform.clock.advance(9 * 60_000)
  assert.deepEqual(await s.claim(token), [])
  assert.equal(await stateOf(id), 'running')
  s.platform.clock.advance(2 * 60_000)
  assert.deepEqual(await s.claim(token), [])
  const ended = await s.runs.get(accountId, id)
  assert.deepEqual([ended?.state, ended?.error], ['failed', 'Legan couldn’t read what you agreed to, so this did not start. Send it again.'])
})
