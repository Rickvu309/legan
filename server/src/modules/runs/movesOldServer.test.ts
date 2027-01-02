import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import type { RunId } from '../../platform/index.ts'
import { bench, SHARED } from './testing/router.ts'

const OLD_SERVER = {
  stopped: "state = 'stopped', ended_at = now(), lease_expires_at = null",
  failed: "state = 'failed', error = 'It broke.', ended_at = now(), lease_expires_at = null",
  done: "state = 'done', result_text = 'All of it.', ended_at = now(), lease_expires_at = null",
  lost: "state = 'lost', lost_while = 'stopping'",
  closed: "state = 'stopped', reason = 'source_closed', ended_at = now(), lease_hash = null, lease_expires_at = null",
}

async function left(how: keyof typeof OLD_SERVER) {
  const s = await bench({ router: true })
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  const run = await s.start({ sessionId: 'talk', pick: { source: SHARED, machine: desk.machineId } })
  const [spec] = await s.claim(desk)
  const report = (events: object[]) => s.report(desk.token, run.id, spec!.leaseToken, events)
  await report([{ seq: 1, type: 'started', sessionId: 'agent-session-1' }, { seq: 2, type: 'text', text: 'Half.' }])
  assert.equal((await s.post(`/api/runs/${run.id}/move`, { pick: { source: SHARED, machine: laptop.machineId } as SourcePick })).status, 200)
  await s.platform.db.query(`update runs_runs set ${OLD_SERVER[how]} where id = $1`, [run.id])
  const sweeps = async () => {
    for (let i = 0; i < 3; i++) {
      await Promise.all([s.runs.sweep(), s.runs.sweep()])
      await s.outbox()
    }
  }
  const rows = async () => (await s.platform.db.query<{ id: RunId; state: string }>('select id, state from runs_runs order by n')).rows
  const says = async () => {
    const now = await s.run(run.id)
    return [now.state, now.moving?.state, (await rows()).length]
  }
  return { s, laptop, run, report, sweeps, says }
}

for (const how of ['stopped', 'failed', 'lost'] as const) {
  test(`a move whose first work was written as ${how} by a server that knows no moves goes on once, with what was written`, async () => {
    const { s, laptop, run, report, sweeps, says } = await left(how)
    await sweeps()
    assert.deepEqual(await says(), [how === 'failed' ? 'failed' : 'stopped', 'moved', 2])
    const [next] = await s.claim(laptop)
    assert.equal(next?.id, (await s.run(run.id)).moving?.next)
    assert.match(next!.prompt, /<begun_answer>\nHalf\.\n<\/begun_answer>/)
    if (how === 'lost') assert.equal((await report([{ seq: 3, type: 'done', text: 'Late.' }])).status, 409)
    await s.finish(laptop, next!.id, next!.leaseToken, { type: 'done', text: 'Whole.' })
    await sweeps()
    assert.deepEqual((await says())[2], 2)
    await s.start({ sessionId: 'talk', message: 'And?' })
  })
}

for (const [how, state, moving] of [['done', 'done', 'finished'], ['closed', 'stopped', 'canceled']] as const) {
  test(`a move whose first work was ${how === 'done' ? 'done' : 'closed with its source'} on a server that knows no moves ends as ${moving}, and the chat takes a message`, async () => {
    const { s, run, sweeps, says } = await left(how)
    const { length } = await s.outbox()
    await sweeps()
    assert.deepEqual(await says(), [state, moving, 1])
    assert.equal((await s.outbox()).length, length)
    if (how === 'done') assert.equal((await s.run(run.id)).text, 'All of it.')
    await s.start({ sessionId: 'talk', message: 'And?' })
  })
}
