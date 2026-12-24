import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { startModules, type ModuleHandle } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform } from '../../platform/testing/index.ts'
import { chat, CLAUDE, MODULES } from './testing/chat.ts'

async function erasing(t: TestContext) {
  const c = await chat(t, { ownRuns: true })
  const computer = await c.computer('Office Mac', [CLAUDE], '1.0.0')
  await c.write('What is waiting for the lease?')
  c.at(1000)
  await c.handle.look()
  const [run] = await computer.poll()
  assert.ok(run)
  assert.equal(await computer.report(run, [{ type: 'started' }, { type: 'textDelta', text: 'The lease' }]), 200)
  await c.write('And for the memo?')
  assert.deepEqual(await c.states(), ['running', 'waiting'])
  const own = await testPlatform({ database: c.platform.database, start: c.platform.clock.now() })
  t.after(() => own.close())
  const handles: ModuleHandle[] = startModules(MODULES, own)
  const erase = (stopMs: number) => eraseAccount({ db: own.db, log: own.log, files: c.platform.files }, handles, c.accountId, { settleMs: 0, stopMs })
  const left = async () => (await countAccount(own, handles, c.accountId)).rows
  return { c, computer, run, erase, left }
}

test('an erase stops the running turn on its computer, starts no other turn, leaves nothing, and refuses a late report', async t => {
  const { c, computer, run, erase, left } = await erasing(t)
  const erased = erase(20_000)
  let told: string[] = []
  for (const end = Date.now() + 10_000; !told.length && Date.now() < end; ) {
    c.at(6000)
    await c.handle.look()
    const commands = await computer.commands([run.id])
    assert.deepEqual(commands.filter(command => command.type === 'run'), [])
    told = commands.flatMap(command => (command.type === 'stop' ? [command.runId] : []))
  }
  assert.deepEqual(told, [run.id])
  assert.deepEqual(await c.states(), ['stopped', 'stopped'])
  assert.equal(await computer.report(run, [{ seq: 3, type: 'stopped' }]), 200)
  await erased
  assert.deepEqual(await left(), {})
  assert.equal(await computer.report(run, [{ seq: 4, type: 'done', text: 'Too late', files: [] }]), 401)
  await c.handle.look()
  assert.deepEqual(await left(), {})
  assert.deepEqual(await c.said(), [])
})

test('an erase does not wait for a computer that never answers, and its late report writes nothing', async t => {
  const { c, computer, run, erase, left } = await erasing(t)
  await erase(0)
  assert.equal(await computer.report(run, [{ seq: 3, type: 'done', text: 'Too late', files: [] }]), 401)
  await c.handle.look()
  assert.deepEqual(await left(), {})
})
