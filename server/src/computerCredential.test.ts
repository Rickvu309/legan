import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkTargets } from '../../shared/index.ts'
import { oneBefore, SHARED_FROM } from './modules/machines/testing/install.ts'
import { parseId } from './platform/index.ts'
import { invitedWorkspace } from './testing/invited.ts'
import { REPO, SHARED_REPORT, standInComputer } from './testing/standInComputer.ts'

test('a shared computer advertises and claims only builds for configured AI addresses', async () => {
  const place = await invitedWorkspace()
  const { owner, member, named, computers, runs, fresh, platform } = place
  Object.assign(member.headers, named(member))
  const report = { ...SHARED_REPORT, commands: true, version: SHARED_FROM }
  const bench = await standInComputer(place, owner, 'Desk', report)
  const machine = parseId('mach', bench.machineId)
  assert.ok(machine)
  const workspace = owner.accountId
  platform.config.factoryMembersFor = new Set([workspace])
  await owner.put('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  await owner.ok('PATCH', '/members/' + member.accountId, { factory: true })
  await owner.put('teams', 'studio', { access: 'open', members: ['mv'], name: 'Studio' })
  await owner.put('projects', 'portal', { name: 'Portal', team: 'studio' })
  const source = (await owner.all('aiSources')).find(row => row.data['machine'] === machine)
  assert.ok(source)
  const pick = { source: String(source.data['source']), machine }
  const targets = async () => (await member.ok<WorkTargets>('GET', '/machines/targets?repository=' + REPO))
  const target = () => platform.db.tx(tx => computers.target(tx, workspace, member.accountId, { machine, account: source.id, repository: REPO, model: null }))
  const choose = (kind: 'build' | 'chat' | 'test' | 'document', by = pick) => runs.resolve(workspace, { kind, pick: by, repository: REPO, projectId: 'portal' }, { person: member.accountId })
  const blocked = async () => (await targets()).computers.find(one => one.id === machine)?.block?.reason
  const enable = () => computers.setAudience(workspace, machine, 'workspace', null)

  platform.config.ownSourcesFor = { mode: 'off', accounts: new Set() }
  await assert.rejects(enable(), { code: 'shared_addresses' })
  platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  report.commands = false
  await bench.claim()
  await assert.rejects(enable(), { code: 'shared_sandbox' })
  report.commands = true
  report.version = oneBefore(SHARED_FROM)
  await bench.claim()
  await assert.rejects(enable(), { code: 'shared_update' })
  report.version = SHARED_FROM
  report.sharedLinux = false
  await bench.claim()
  await assert.rejects(enable(), { code: 'shared_platform' })
  report.sharedLinux = true
  await bench.claim()
  assert.equal(await enable(), true)
  for (const kind of ['chat', 'test', 'document'] as const) {
    const answer = await choose(kind)
    assert.equal(answer.chosen, null)
    assert.equal(answer.refused?.reason, 'shared_work')
  }
  assert.equal((await choose('build')).chosen?.machine, machine)
  const offered = await targets()
  assert.equal(offered.computers.find(one => one.id === machine)?.accounts[source.id]?.block, null)
  assert.deepEqual(offered.sharedSources?.map(({ host, name, machine: at }) => ({ host, name, at })), [{ host: '', name: 'Local model', at: machine }])
  assert.equal((await target()).target?.account, source.id)

  const run = await runs.start(workspace, {
    startedBy: member.accountId, projectId: 'portal', sessionId: fresh(), requestId: fresh(), message: 'Build it.', prompt: 'Build it.', machineId: machine,
    pick, work: { action: 'build', order: 'work-order', key: 'WO-1', attempt: 1, title: 'Build', repository: REPO, account: source.id, proxy: null },
  })
  report.version = oneBefore(SHARED_FROM)
  assert.ok(!(await bench.claim()).some(asked => asked.id === run.id))
  assert.equal(await blocked(), 'shared_update')
  report.version = SHARED_FROM
  report.commands = false
  assert.ok(!(await bench.claim()).some(asked => asked.id === run.id))
  assert.equal(await blocked(), 'shared_sandbox')
  const refused = await target()
  assert.ok(!refused.target)
  assert.equal(refused.block.reason, 'shared_sandbox')
  assert.equal((await choose('build')).refused?.reason, 'shared_sandbox')
  assert.match((await runs.get(workspace, run.id))?.queuedReason ?? '', /working safety sandbox/)
  report.commands = true
  const spec = await bench.next(asked => asked.id === run.id)
  assert.match(spec.work?.shared?.starter ?? '', /^[a-f0-9]{64}$/)
  assert.equal(spec.source, 'work-local')
  assert.equal(spec.signIn, undefined)
  await bench.report(spec, { type: 'started', sessionId: fresh() }, { type: 'done', text: 'Ready.' })
  platform.config.ownSourcesFor = { mode: 'off', accounts: new Set() }
  assert.equal(await blocked(), 'shared_addresses')
  assert.equal((await choose('build')).refused?.reason, 'shared_addresses')
})

test('a computer with only its personal sign-in cannot be shared', async () => {
  const place = await invitedWorkspace()
  const { owner, computers, runs } = place
  const desk = await standInComputer(place, owner, 'Desk', { sharedLinux: true })
  const machine = parseId('mach', desk.machineId)
  assert.ok(machine)
  assert.equal((await runs.resolve(owner.accountId, { kind: 'chat', pick: { agent: 'claude', machine } }, { person: owner.accountId })).chosen?.machine, machine)
  await assert.rejects(computers.setAudience(owner.accountId, machine, 'workspace', null), { code: 'shared_account' })
})
