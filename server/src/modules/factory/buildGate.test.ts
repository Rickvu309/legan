import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt } from '../../../../shared/index.ts'
import { evidence, setupBuilds } from './testing/builds.ts'
import { setupDeliveries } from './testing/deliveries.ts'

type Builds = Awaited<ReturnType<typeof setupBuilds>>

const REASON = 'Building isn’t open for your account yet.'
const NOT_OPEN = [403, 'build_not_open', REASON]

const refusalOf = ({ status, body }: { status: number; body: object }) => {
  const { error } = body as { error?: { code: string; message: string } }
  return [status, error?.code, error?.message]
}
const endOf = ({ state, reason, error }: WorkAttempt) => [state, reason, error]

test('an account that is not on the list writes work orders with the factory on, and is refused when it asks for a build', async () => {
  const s = await setupBuilds()
  s.mayBuild(s.person, false)
  const written = await s.makeRequirement(s.person, { requestId: 'r2', title: 'Send a receipt' })
  assert.equal(written.title, 'Send a receipt')
  const before = await s.records.snapshot(s.person.accountId)
  assert.deepEqual(refusalOf(await s.press('go')), NOT_OPEN)
  assert.deepEqual(refusalOf(await s.press('elsewhere', { machine: 'none', account: 'none' })), NOT_OPEN, 'before anything about computers')
  assert.deepEqual(await s.records.snapshot(s.person.accountId), before)
  assert.deepEqual(await s.desk.claim(), [])
  s.mayBuild(s.person, true)
  assert.equal((await s.press('go')).status, 200)
})

test('with the factory off the switch is named first, and the list of one account opens nothing for another', async () => {
  const s = await setupBuilds()
  s.mayBuild(s.person, false)
  s.mayBuild(await s.someone('binh@example.com', 'site'), true)
  assert.deepEqual(refusalOf(await s.press('go')), NOT_OPEN)
  await s.turn(s.person, false)
  assert.equal(refusalOf(await s.press('off'))[1], 'factory_off')
})

test('nothing that starts or answers a build gets around the list from inside the server', async () => {
  const s = await setupBuilds()
  await s.press('go')
  const [run] = await s.desk.claim()
  assert.ok(run?.work)
  await s.desk.report(run, [{ seq: 1, type: 'question', text: 'Which time zone?' }])
  s.mayBuild(s.person, false)
  const { accountId } = s.person
  const refused = { status: 403, code: 'build_not_open', message: REASON }
  await assert.rejects(s.runs.answer(accountId, run.id, { startedBy: accountId, text: 'UTC' }), refused)
  await assert.rejects(s.runs.start(accountId, { startedBy: accountId, sessionId: 'wo-other', message: 'Attempt 1', agent: 'claude', machineId: s.desk.machineId, work: run.work }), refused)
  assert.equal((await s.attempt(1)).state, 'waiting_input')
  s.mayBuild(s.person, true)
  await s.settle(s.runs.answer(accountId, run.id, { startedBy: accountId, text: 'UTC' }))
  assert.equal((await s.desk.claim()).length, 1)
})

test('the list is named before anything the rule says about a computer, on Build, on Build again and on an answer', async () => {
  const s = await setupBuilds()
  const pause = (paused: boolean) => s.machines.setPaused(s.person.accountId, s.desk.machineId, paused)
  const closed = async (request: string) => {
    s.mayBuild(s.person, false)
    await pause(true)
    assert.deepEqual(refusalOf(await s.press(request)), NOT_OPEN)
    s.mayBuild(s.person, true)
    assert.equal(refusalOf(await s.press(request))[1], 'machine_paused')
    await pause(false)
  }
  await closed('build')
  await s.press('go')
  const [first] = await s.desk.claim()
  assert.ok(first)
  await s.desk.report(first, [{ seq: 1, type: 'failed', error: 'x' }])
  await closed('again')
  await s.press('again')
  const [second] = await s.desk.claim()
  assert.ok(second)
  await s.desk.report(second, [{ seq: 1, type: 'question', text: 'Which time zone?' }])
  s.mayBuild(s.person, false)
  await pause(true)
  await assert.rejects(s.runs.answer(s.person.accountId, second.id, { startedBy: s.person.accountId, text: 'UTC' }), { status: 403, code: 'build_not_open' })
})

for (const [how, notice] of [['its computer asks for work', (s: Builds) => s.desk.claim()], ['its computer stays away', (s: Builds) => s.runs.sweep()]] as const) {
  test(`a build that waits when its account leaves the list never starts and says why once ${how}`, async () => {
    const s = await setupBuilds()
    await s.press('go')
    s.mayBuild(s.person, false)
    const found = await s.settle<unknown>(notice(s))
    if (Array.isArray(found)) assert.deepEqual(found, [])
    assert.deepEqual([...endOf(await s.attempt(1)), (await s.order()).stage], ['stopped', 'build_not_open', REASON, 'failed'])
    s.mayBuild(s.person, true)
    assert.deepEqual(await s.desk.claim(), [])
    assert.equal((await s.press('again')).body.attempt.n, 2)
    assert.equal((await s.desk.claim()).length, 1)
  })
}

test('a build handed to a computer that never took it is not handed out again to an account off the list', async () => {
  const s = await setupBuilds()
  await s.press('go')
  assert.equal((await s.desk.claim()).length, 1)
  s.mayBuild(s.person, false)
  s.platform.clock.advance(5000)
  assert.deepEqual(await s.settle(s.desk.claim()), [])
  assert.deepEqual(endOf(await s.attempt(1)), ['stopped', 'build_not_open', REASON])
})

test('a build that runs when its account leaves the list finishes, and its result is kept', async () => {
  const s = await setupBuilds()
  await s.press('go')
  const [run] = await s.desk.claim()
  assert.ok(run)
  await s.desk.report(run, [{ seq: 1, type: 'started' }])
  s.mayBuild(s.person, false)
  await s.runs.sweep()
  assert.deepEqual(await s.desk.claim([run.id]), [])
  assert.equal(await s.desk.report(run, [{ seq: 2, type: 'done', text: 'Added it.', evidence: evidence() }]), 200)
  assert.deepEqual([(await s.attempt(1)).state, (await s.order()).stage], ['done', 'review'])
})

test('finished work is delivered for an account that left the list', async () => {
  const t = await setupDeliveries()
  t.mayBuild(t.person, false)
  await t.deliver('d1')
  await t.settle(t.runs.sweep())
  assert.equal((await t.delivery())?.state, 'queued')
  assert.equal((await t.desk.claim()).length, 1)
})
