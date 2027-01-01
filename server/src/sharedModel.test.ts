import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../shared/index.ts'
import { invitedWorkspace } from './testing/invited.ts'
import { REPO, SHARED_REPORT, standInComputer } from './testing/standInComputer.ts'
import { SHARED_FROM } from './modules/machines/testing/install.ts'
import { parseId } from './platform/index.ts'

const LUNA = 'gpt-6-luna'
const OWN = 'gpt-5.4-mini'

async function sharedDesk(model: string | null) {
  const place = await invitedWorkspace()
  const { owner, member, computers, runs, fresh, platform } = place
  const workspace = owner.accountId
  platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  platform.config.factoryMembersFor = new Set([workspace])
  const report = { ...SHARED_REPORT, commands: true, version: SHARED_FROM, sources: SHARED_REPORT.sources.map(source => ({ ...source, model })) }
  const bench = await standInComputer(place, owner, 'Desk', report)
  const machine = parseId('mach', bench.machineId)
  assert.ok(machine)
  await owner.put('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  await owner.ok('PATCH', '/members/' + member.accountId, { factory: true })
  await owner.put('teams', 'studio', { access: 'open', members: ['mv'], name: 'Studio' })
  await owner.put('projects', 'portal', { name: 'Portal', team: 'studio' })
  const source = (await owner.all('aiSources')).find(row => row.data['machine'] === machine)
  assert.ok(source)
  assert.equal(await computers.setAudience(workspace, machine, 'workspace', null), true)
  const at = { source: String(source.data['source']), machine }
  const ask = (pick: SourcePick) => runs.resolve(workspace, { kind: 'build', pick, repository: REPO, projectId: 'portal' }, { person: member.accountId })
  const start = (pick: SourcePick) => runs.start(workspace, {
    startedBy: member.accountId, projectId: 'portal', sessionId: fresh(), requestId: fresh(), message: 'Build it.', prompt: 'Build it.', machineId: machine, pick, model: pick.model ?? null,
    work: { action: 'build', order: 'work-order', key: 'WO-1', attempt: 1, title: 'Build', repository: REPO, account: source.id, proxy: null },
  })
  return { at, ask, start, bench }
}

test('a build on a shared computer never takes another model than the one that was chosen', async () => {
  const { at, ask, start, bench } = await sharedDesk(OWN)
  const chosen = { ...at, model: LUNA }
  const says = /^“.+” doesn’t have GPT-6 Luna\. Choose another model or another account\.$/
  const { chosen: taken, refused } = await ask(chosen)
  assert.equal(taken, null)
  assert.match(refused?.text ?? '', says)
  await assert.rejects(start(chosen), { message: says })
  assert.deepEqual(await bench.claim(), [])
  for (const pick of [at, { ...at, model: OWN }, { ...at, model: LUNA, usualModel: true }]) {
    assert.equal((await ask(pick)).chosen?.model, OWN)
  }
  const run = await start({ ...at, model: LUNA, usualModel: true })
  assert.equal((await bench.next(one => one.id === run.id)).model, OWN)
})

test('a build on a shared computer takes the chosen model along to an address that names no model', async () => {
  const { at, ask, start, bench } = await sharedDesk(null)
  assert.equal((await ask({ ...at, model: LUNA })).chosen?.model, LUNA)
  const run = await start({ ...at, model: LUNA })
  assert.equal((await bench.next(one => one.id === run.id)).model, LUNA)
})
