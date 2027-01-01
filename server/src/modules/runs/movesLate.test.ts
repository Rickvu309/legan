import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import type { Module, RunId } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { runs, type RunsHandle } from './index.ts'
import { bench, SHARED } from './testing/router.ts'
import { MODULES } from './testing/setup.ts'

const MINUTE = 60_000
const LATE = /^More than an hour had passed, so Legan didn’t start it there by itself\. What it had written is kept\.$/

const OLD_SERVER = {
  stopped: "state = 'stopped', ended_at = $2, lease_expires_at = null",
  lost: "state = 'lost', lost_while = 'stopping', lease_expires_at = $2",
}

async function moving() {
  const s = await bench({ router: true })
  const { clock, db } = s.platform
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  const run = await s.start({ sessionId: 'talk', pick: { source: SHARED, machine: desk.machineId } })
  const [spec] = await s.claim(desk)
  const report = (events: object[]) => s.report(desk.token, run.id, spec!.leaseToken, events)
  await report([{ seq: 1, type: 'started', sessionId: 'agent-session-1' }, { seq: 2, type: 'text', text: 'Half.' }])
  const move = () => s.post(`/api/runs/${run.id}/move`, { pick: { source: SHARED, machine: laptop.machineId } as SourcePick })
  const ends = () => report([{ seq: 3, type: 'stopped' }])
  const waits = async (minutes: number) => {
    clock.advance(minutes * MINUTE)
    await s.poll(laptop)
  }
  const now = async () => {
    const { rows } = await db.query<{ id: RunId }>('select id from runs_runs order by n')
    const { state, moving: at } = await s.run(run.id)
    return { state, moving: at?.state, text: at?.text, runs: rows.length }
  }
  const endsOnOldServer = (how: keyof typeof OLD_SERVER) => db.query(`update runs_runs set ${OLD_SERVER[how]} where id = $1`, [run.id, clock.now()])
  const newerRun = async (state: 'done' | 'queued') => {
    const columns = (await db.query<{ name: string }>("select column_name as name from information_schema.columns where table_name = 'runs_runs' and is_generated = 'NEVER' and is_identity = 'NO'")).rows.map(({ name }) => name).filter(name => !['id', 'n', 'moving', 'state', 'request_id'].includes(name))
    await db.query(`insert into runs_runs (id, state, ${columns.join(', ')}) select $2, $3, ${columns.join(', ')} from runs_runs where id = $1`, [run.id, `${run.id.slice(0, -4)}zzzz`, state])
  }
  return { s, run, desk, laptop, move, ends, waits, now, endsOnOldServer, newerRun }
}

for (const [minutes, moves] of [[59, true], [60, true], [61, false]] as const) {
  test(`a move that could not start for ${minutes} minutes after the work stopped ${moves ? 'still starts' : 'starts nothing by itself'}`, async () => {
    const { s, laptop, move, ends, waits, now } = await moving()
    await move()
    await ends()
    await waits(minutes)
    await s.outbox()
    const { text, ...rest } = await now()
    assert.deepEqual(rest, { state: 'stopped', moving: moves ? 'moved' : 'refused', runs: moves ? 2 : 1 })
    if (moves) assert.equal(text, undefined)
    else assert.match(text!, LATE)
    assert.equal((await s.claim(laptop)).length, moves ? 1 : 0)
  })

  for (const how of ['stopped', 'lost'] as const) {
    test(`a move whose work an older server wrote as ${how} ${minutes} minutes ago ${moves ? 'still starts' : 'starts nothing by itself'}`, async () => {
      const { s, move, waits, now, endsOnOldServer } = await moving()
      await move()
      await endsOnOldServer(how)
      await waits(minutes)
      await s.runs.sweep()
      await s.outbox()
      const { text: _text, ...rest } = await now()
      assert.deepEqual(rest, { state: 'stopped', moving: moves ? 'moved' : 'refused', runs: moves ? 2 : 1 })
    })
  }
}

test('work whose computer went away long ago still moves when a person asks for it now', async () => {
  const { s, move, waits, now } = await moving()
  await waits(5)
  await s.runs.sweep()
  await waits(24 * 60)
  assert.equal((await now()).state, 'lost')
  assert.equal((await move()).status, 200)
  await s.outbox()
  assert.deepEqual(await now(), { state: 'stopped', moving: 'moved', text: undefined, runs: 2 })
})

test('after a move that came too late the chat keeps what was written, and goes on where the person chooses', async () => {
  const { s, run, desk, move, ends, waits } = await moving()
  await move()
  await ends()
  await waits(61)
  await s.poll(desk)
  await s.outbox()
  assert.ok(JSON.stringify(await s.record(s.person.accountId, 'agentSessions', 'talk')).includes('Half.'))
  const again = await s.post(`/api/runs/${run.id}/rerun`, { pick: { source: SHARED, machine: desk.machineId } as SourcePick })
  assert.ok(again.status < 300, JSON.stringify(again.body))
  const [job] = await s.claim(desk)
  assert.match(job!.prompt, /Earlier attempts.*Half\..*check before you do it again/s)
  assert.doesNotMatch(job!.prompt, /This request moved here/)
})

for (const state of ['done', 'queued'] as const) {
  test(`a move starts nothing when the chat has a newer run that is ${state}`, async () => {
    const { s, move, ends, now, newerRun } = await moving()
    await move()
    await ends()
    await newerRun(state)
    await s.outbox()
    assert.deepEqual(await now(), { state: 'stopped', moving: 'refused', text: 'This chat went on with a newer message, so Legan didn’t start the older work again. What it had written is kept.', runs: 2 })
  })
}

for (const [minutes, moves] of [[59, true], [61, false]] as const) {
  test(`two servers that look at the same old move after ${minutes} minutes ${moves ? 'start it once' : 'start nothing'}`, async () => {
    const { s, move, waits, now, endsOnOldServer } = await moving()
    await move()
    await endsOnOldServer('stopped')
    await waits(minutes)
    let other: RunsHandle | undefined
    const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start: (_platform, use) => { other = use(runs); return {} } }
    const second = await testApp([...MODULES, probe], { router: true, database: s.platform.database, start: s.platform.clock.now() })
    try {
      for (let i = 0; i < 3; i++) {
        await Promise.all([s.runs.sweep(), other!.sweep()])
        await Promise.all([s.outbox(), second.platform.outbox.drain()])
      }
      const { text: _text, ...rest } = await now()
      assert.deepEqual(rest, { state: 'stopped', moving: moves ? 'moved' : 'refused', runs: moves ? 2 : 1 })
    } finally {
      await second.platform.close()
    }
  })
}

test('the hour for a move after lost contact starts at lease expiry', async () => {
  const { s, move, waits, now } = await moving()
  await move()
  await waits(120)
  await s.runs.sweep()
  await s.outbox()
  assert.equal((await now()).moving, 'refused')
})

test('a move recovered from a lost row ends no later than recovery', async () => {
  const { s, move, run } = await moving()
  await move()
  const { clock, db } = s.platform
  const now = clock.now()
  await db.query(`update runs_runs set ${OLD_SERVER.lost} where id = $1`, [run.id, new Date(now.getTime() + MINUTE)])
  await s.runs.sweep()
  const { rows } = await db.query<{ ended_at: Date }>('select ended_at from runs_runs where id = $1', [run.id])
  assert.deepEqual(rows[0]?.ended_at, now)
})
