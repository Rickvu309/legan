import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick, WorkSpec } from '../../../../shared/index.ts'
import type { MachineId } from '../../platform/index.ts'
import { ASTRA, LUNA, modelBench, PICK } from './testing/models.ts'
import { REPO } from './testing/router.ts'

type Bench = Awaited<ReturnType<typeof modelBench>>

async function build(s: Bench, attempt: number, pick: SourcePick | null) {
  const sessionId = 'wo-1'
  const ask = { sessionId, repository: REPO, pick }
  const { chosen, refused } = await s.platform.db.tx(async tx => (await s.runs.holdBuilds(tx, s.person.accountId, s.person.accountId, [sessionId], async () => [ask])).resolve(ask))
  assert.ok(chosen?.machine && chosen.account, refused?.text)
  const work: WorkSpec = { action: 'build', order: 'wor_1', key: 'WO-1', attempt, title: 'x', repository: REPO, branch: 'legan/wo-1', from: null, account: chosen.account, proxy: null }
  return s.run((await s.start({ sessionId, requestId: `b-${attempt}`, prompt: 'Build it.', machineId: chosen.machine as MachineId, work, pick } as never)).id)
}

for (const [which, pick, given] of [['a chosen model goes along by name', PICK, LUNA], ['a default model is left to the program', { ...PICK, usualModel: true }, null]] as const) {
  test(`a build whose computer no longer lists the model when it takes the work: ${which}`, async () => {
    const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA] })
    const run = await build(s, 1, pick)
    assert.equal(!!run.choice?.modelChosen, given !== null)
    s.reportsNow(s.laptop, [ASTRA])
    const job = (await s.jobOf(run.id))?.job
    assert.ok(job)
    assert.equal(job.model, given)
    assert.equal(job.work && 'modelChosen' in job.work, false)
  })

  test(`the next build of a work order without a new choice: ${which}`, async () => {
    const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA] })
    await s.finish((await build(s, 1, pick)).id)
    s.platform.clock.advance(1000)
    const next = await build(s, 2, null)
    assert.deepEqual([next.requestedModel, !!next.choice?.modelChosen], [LUNA, given !== null])
  })
}
