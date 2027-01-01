import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { newId, parseId } from './platform/index.ts'
import { invitedWorkspace } from './testing/invited.ts'
import { REPO, standInComputer } from './testing/standInComputer.ts'

test('a shared computer routes work using the starter’s plan or a key', async () => {
  const place = await invitedWorkspace()
  const { owner, member, colleague, admin, guest, named, computers, runs, fresh, platform } = place
  Object.assign(member.headers, named(member))
  const plan = await standInComputer(place, owner, 'Desk')
  const machine = parseId('mach', plan.machineId)
  assert.ok(machine)
  const workspace = owner.accountId
  await owner.put('teams', 'studio', { name: 'Studio', access: 'invite', members: ['mv', member.accountId] })
  await computers.setAudience(workspace, machine, 'team', 'studio')
  const pick = { agent: 'claude', machine } as const
  const resolve = (person: typeof owner, explicit = true) => runs.resolve(workspace, { kind: 'chat', ...(explicit && { pick }) }, { person: person.accountId })
  assert.equal((await resolve(owner)).chosen?.machine, machine)
  const blocked = await resolve(member)
  assert.equal(blocked.chosen, null)
  assert.equal(blocked.refused?.reason, 'personal_plan')
  assert.match(blocked.refused?.text ?? '', /Admin can add an API key/)
  assert.ok(!JSON.stringify(blocked).includes(plan.signIn.label))
  assert.equal((await resolve(member, false)).refused?.reason, 'personal_plan')
  assert.equal((await resolve(colleague)).refused?.reason, 'not_your_source')
  assert.equal((await resolve(admin)).refused?.reason, 'not_your_source')
  assert.equal((await resolve(guest)).refused?.reason, 'not_your_source')

  const report: { accounts?: unknown[] | null } = {}
  const service = await standInComputer(place, owner, 'Studio desk', report, 'api_key')
  const shared = parseId('mach', service.machineId)
  assert.ok(shared)
  await computers.setAudience(workspace, shared, 'team', 'studio')
  assert.equal((await resolve(member, false)).chosen?.machine, shared)
  const local = { id: 'local', agent: 'claude', name: 'Studio local', kind: 'local', host: '127.0.0.1', model: 'studio', rev: 1, problem: null }
  const delegate = await standInComputer(place, owner, 'Model desk', { sources: [local] })
  const modelDesk = parseId('mach', delegate.machineId)
  assert.ok(modelDesk)
  await computers.setAudience(workspace, modelDesk, 'workspace', null)
  const source = (await owner.all('aiSources')).find(row => row.data['machine'] === modelDesk)?.data['source']
  assert.equal(typeof source, 'string')
  assert.equal((await runs.resolve(workspace, { kind: 'chat', pick: { source: String(source), machine: modelDesk } }, { person: colleague.accountId })).chosen?.machine, modelDesk)
  const start = () => runs.start(workspace, { startedBy: member.accountId, sessionId: fresh(), requestId: fresh(), message: 'Draft a release note', pick: { agent: 'claude', machine: shared } })
  const ready = await start()
  const spec = await service.next(asked => asked.id === ready.id)
  await service.report(spec, { type: 'started', sessionId: fresh() }, { type: 'done', text: 'Ready.' })
  const waiting = await start()
  report.accounts = [plan.signIn]
  assert.ok(!(await service.claim()).some(asked => asked.id === waiting.id))
  assert.notEqual((await runs.get(workspace, waiting.id))?.state, 'running')
  report.accounts = [service.signIn]
  const resumed = await service.next(asked => asked.id === waiting.id)
  await service.report(resumed, { type: 'started', sessionId: fresh() }, { type: 'done', text: 'Ready.' })
  const unread = await start()
  report.accounts = [{ agent: 'claude', method: 'unread', fingerprint: null, expiresAt: null }]
  assert.ok(!(await service.claim()).some(asked => asked.id === unread.id))
  report.accounts = [service.signIn]
  const readAgain = await service.next(asked => asked.id === unread.id)
  await service.report(readAgain, { type: 'started', sessionId: fresh() }, { type: 'done', text: 'Ready.' })

  platform.config.router = false
  const cli = await runs.start(workspace, { startedBy: member.accountId, sessionId: fresh(), requestId: fresh(), message: 'Draft a release note', machineId: shared })
  report.accounts = []
  assert.ok(!(await service.claim()).some(asked => asked.id === cli.id))
  assert.match((await runs.get(workspace, cli.id))?.queuedReason ?? '', /Admin can add an API key/)
  report.accounts = [service.signIn]
  const back = await service.next(asked => asked.id === cli.id)
  await service.report(back, { type: 'started', sessionId: fresh() }, { type: 'done', text: 'Ready.' })
  const unchecked = await runs.start(workspace, { startedBy: member.accountId, sessionId: fresh(), requestId: fresh(), message: 'Draft a release note', machineId: shared })
  report.accounts = null
  assert.ok(!(await service.claim()).some(asked => asked.id === unchecked.id))
})

test('a code permit follows the sign-in on the computer running the build', async () => {
  const place = await invitedWorkspace()
  const { owner, member, named, platform, computers, runs, fresh, send } = place
  Object.assign(member.headers, named(member))
  const report: { accounts?: unknown[] } = {}
  const desk = await standInComputer(place, member, 'Build desk', report, 'api_key')
  const storage = await standInComputer(place, owner, 'Code storage', { proxy: { address: '100.64.0.10:47810', name: null } })
  const caller = parseId('mach', desk.machineId)
  const holder = parseId('mach', storage.machineId)
  assert.ok(caller && holder)
  const workspace = owner.accountId
  await owner.put('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  await computers.setAudience(workspace, caller, 'workspace', null)
  const account = await desk.connect()
  const run = await runs.start(workspace, {
    startedBy: owner.accountId, sessionId: fresh(), requestId: fresh(), message: 'Build it.', prompt: 'Build it.', machineId: caller,
    pick: { source: `${account}/1`, machine: caller },
    work: { action: 'build', order: 'work-order', key: 'WO-1', attempt: 1, title: 'Build', repository: REPO, account, proxy: null },
  })
  const spec = await desk.next(asked => asked.id === run.id)
  assert.equal(spec.work?.action, 'build')
  const id = parseId('run', run.id)
  assert.ok(id)
  const commit = 'a'.repeat(40)
  const issue = (asked = id) => platform.db.tx(tx => computers.code.issue(tx, { run: asked, owner: workspace, person: owner.accountId, caller, holder, repository: REPO, commit }))
  const given = await issue()
  assert.ok('code' in given, JSON.stringify(given))
  const { grant } = given.code
  const address = '100.64.0.11'
  const open = () => send('POST', { path: '/runner/code/open', headers: desk.headers, body: { grant, address, repository: REPO, commit } })
  const redeem = () => send('POST', { path: '/runner/code/redeem', headers: storage.headers, body: { grant, address, session: randomUUID() } })
  assert.equal((await open()).status, 200)
  report.accounts = [storage.signIn]
  await desk.claim()
  const denied = await redeem()
  assert.equal(denied.status, 403, denied.text)
  assert.equal(JSON.parse(denied.text).error.code, 'personal_plan')
  const ended = await open()
  assert.equal(ended.status, 403, ended.text)
  assert.equal(JSON.parse(ended.text).error.code, 'grant_refused')
  assert.match(JSON.stringify(await issue()), /personal_plan/)
  assert.match(JSON.stringify(await issue(newId('run'))), /factory_access_lost/)
})
