import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import { AGENTS, bench, REPO } from './testing/router.ts'

const LATER = 'later-agent'
const PROGRAMS = [...AGENTS, { id: LATER, name: 'Later Agent', version: '3.0.0' }]

type Bench = Awaited<ReturnType<typeof bench>>

async function storedFor(s: Bench, id: string) {
  await s.platform.db.query('alter table runs_runs drop constraint if exists runs_runs_agent_check')
  await s.platform.db.query(
    `update runs_runs set agent = $2, source = null, bound = case when bound is null then null else bound || jsonb_build_object('agent', $2::text, 'source', null) end where id = $1`,
    [id, LATER],
  )
}

function alsoSignedIn(s: Bench) {
  const signIns = s.machines.signIns
  s.machines.signIns = (async (...asked: Parameters<typeof signIns>) =>
    (await signIns(...asked)).flatMap(one => (one.agent === 'claude' ? [one, { ...one, id: `${one.id}x`, agent: LATER, mark: 'f'.repeat(64) }] : [one]))) as typeof signIns
}

const polled = async (s: Bench, on: Awaited<ReturnType<Bench['computer']>>, running: string[] = [], programs = PROGRAMS) =>
  (await s.poll(on, undefined, running, programs)).flatMap(command => (command.type === 'run' ? [command.run.id] : []))

for (const router of [true, false]) {
  const said = router ? 'with the router' : 'without the router'

  test(`${said}, a computer gets its other work when one of two waiting runs names an agent the server doesn’t know`, async () => {
    const s = await bench({ router })
    const laptop = await s.computer('laptop')
    const waiting = await s.start()
    await storedFor(s, waiting.id)
    const other = await s.start()

    assert.deepEqual(await polled(s, laptop), [other.id])
    await s.settled()
    assert.deepEqual(await polled(s, laptop, [other.id]), [])
    const kept = await s.run(waiting.id)
    assert.deepEqual([kept.state, kept.agent], ['queued', LATER])
  })

  test(`${said}, a computer gets its other work when it is signed in to that agent too`, async () => {
    const s = await bench({ router })
    const laptop = await s.computer('laptop')
    alsoSignedIn(s)
    const waiting = await s.start()
    await storedFor(s, waiting.id)
    await s.platform.db.query('update runs_runs set bound = null where id = $1', [waiting.id])
    const other = await s.start()

    assert.deepEqual(await polled(s, laptop), [other.id])
    assert.equal((await s.run(waiting.id)).state, 'queued')
  })

  test(`${said}, a computer gets its other work after six runs for an agent it is signed in to and the server doesn’t know`, async () => {
    const s = await bench({ router })
    const laptop = await s.computer('laptop')
    alsoSignedIn(s)
    for (let i = 0; i < 6; i++) {
      const waiting = await s.start()
      await storedFor(s, waiting.id)
      await s.platform.db.query('update runs_runs set bound = null where id = $1', [waiting.id])
    }
    const other = await s.start()

    assert.deepEqual(await polled(s, laptop), [other.id])
  })

  test(`${said}, a run given to a computer just before isn’t given again when the server doesn’t know its agent`, async () => {
    const s = await bench({ router })
    const laptop = await s.computer('laptop')
    const given = await s.start()
    assert.deepEqual(await polled(s, laptop), [given.id])
    await storedFor(s, given.id)
    s.platform.clock.advance(60_000)

    assert.deepEqual(await polled(s, laptop), [])
    const kept = await s.run(given.id)
    assert.deepEqual([kept.state, kept.agent], ['queued', LATER])
  })
}

test('a build for an agent the server doesn’t know isn’t given to a computer', async () => {
  const s = await bench()
  const laptop = await s.computer('laptop')
  const { id: account, source } = await s.keyOf(laptop, 'claude')
  const work = { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, from: null, account, proxy: null } as unknown as WorkSpec
  const build = await s.start({ sessionId: 'wo-1', prompt: 'Build it.', pick: { source, machine: laptop.machineId }, machineId: laptop.machineId, work })
  await storedFor(s, build.id)

  assert.deepEqual(await polled(s, laptop, [], [...AGENTS]), [])
  const kept = await s.run(build.id)
  assert.deepEqual([kept.state, kept.agent], ['queued', LATER])
})
