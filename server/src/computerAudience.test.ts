import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { parseId } from './platform/index.ts'
import { waitFor } from './platform/testing/index.ts'
import type { WorkTargets } from '../../shared/index.ts'
import { workspaceRecordPeople } from './modules/workspace/testing/queries.ts'
import { invitedWorkspace } from './testing/invited.ts'
import { REPO, standInComputer } from './testing/standInComputer.ts'

test('a computer follows its team into lists, snapshots and work targets', async () => {
  const place = await invitedWorkspace()
  const { platform, owner, member, colleague, admin, guest, stranger, named, computers, runs, fresh } = place
  for (const who of [member, colleague, admin]) Object.assign(who.headers, named(who))
  const screen = async (who: typeof owner) => (await who.ok<{ computers: { id: string }[] }>('GET', '/machines')).computers
  const snapshot = async (who: typeof owner) => await who.ok<{ records: { collection: string; id: string; data: object }[] }>('GET', '/sync/snapshot')
  const mine = await standInComputer(place, owner, 'Workbench', { proxy: { address: '100.64.0.9:47810', name: null } }, 'api_key')
  const holder = await standInComputer(place, owner, 'Code storage', { proxy: { address: '100.64.0.10:47810', name: null } })
  const id = mine.machineId
  const machine = parseId('mach', id)
  assert.ok(machine)
  const account = await mine.connect()
  const source = (await owner.all('agentAccounts')).find(one => one.id === account)?.data['source']
  assert.equal(typeof source, 'string')
  const workspace = owner.accountId
  assert.equal((await screen(member)).some(one => one.id === id), false)
  const team = 'team-workbench'
  await owner.put('teams', team, { access: 'invite', members: ['mv', member.accountId], name: 'Workbench' })
  const audience = async (kind: 'person' | 'team' | 'workspace', target: string | null) => {
    for (const computer of [mine, holder]) {
      const computerId = parseId('mach', computer.machineId)
      assert.ok(computerId)
      assert.equal(await computers.setAudience(workspace, computerId, kind, target), true)
    }
  }
  const pick = { agent: 'claude', machine } as const
  const canPick = async (who: typeof owner) => (await runs.resolve(workspace, { kind: 'chat', pick }, { person: who.accountId })).chosen?.machine === machine
  const expectResync = async (who: typeof owner, change: () => Promise<unknown>) => {
    const { seq } = await who.ok<{ seq: string }>('GET', '/sync/snapshot')
    const control = new AbortController()
    const stream = await place.app.request('/api/sync/stream?after=' + encodeURIComponent(seq), {
      headers: who.headers, signal: control.signal,
    })
    assert.equal(stream.status, 200)
    const reader = stream.body!.getReader()
    const decoder = new TextDecoder()
    const readUntil = async (event: string) => {
      let told = ''
      while (!told.includes(`event: ${event}\n`)) {
        const part = await waitFor(event, reader.read(), { timeoutMs: 5000 })
        assert.ok(!part.done, `stream saw no ${event}`)
        told += decoder.decode(part.value, { stream: true })
      }
    }
    try {
      await readUntil('ready')
      await change()
      await readUntil('resync')
    } finally {
      control.abort()
      await reader.cancel()
    }
  }
  await expectResync(member, () => audience('team', team))
  assert.deepEqual(await workspaceRecordPeople(platform.db, workspace, 'computers', id), [null])
  for (const [who, may] of [[owner, true], [member, true], [colleague, false], [admin, false]] as const) {
    assert.equal(await canPick(who), may)
    assert.equal((await screen(who)).some(one => one.id === id), may)
    const seen = (await snapshot(who)).records
    assert.equal(seen.some(one => one.collection === 'computers' && one.id === id), may)
    const targets = await who.ok<{ computers: { id: string }[] }>('GET', '/machines/targets?repository=' + REPO)
    assert.equal(targets.computers.some(one => one.id === id), may)
  }
  for (const who of [guest, stranger]) assert.equal(await canPick(who), false)
  const memberSnapshot = await snapshot(member)
  assert.deepEqual(Object.keys(memberSnapshot.records.find(one => one.collection === 'computers' && one.id === id)!.data).toSorted(), ['agents', 'commands', 'name', 'status'])
  const managerCopy = (await snapshot(owner)).records.find(one => one.collection === 'computers' && one.id === id)?.data
  assert.ok(managerCopy && 'lastSeenAt' in managerCopy && !('sharedComputer' in managerCopy))
  assert.ok(!JSON.stringify(memberSnapshot).includes('100.64.0.9'))
  assert.ok(!memberSnapshot.records.some(one => one.collection === 'agentAccounts' && one.id === account))
  assert.deepEqual(await member.ok('GET', '/runs/order/accounts'), { accounts: [] })
  assert.equal((await member.ask('PUT', { path: `/machines/${machine}/paused`, body: { paused: true } })).status, 404)
  const privateFolder = '/home/owner/private-project'
  const blocked = await standInComputer(place, owner, 'Build desk', {
    repos: [{ key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [], problem: `Cannot use ${privateFolder}` }],
  })
  const blockedId = parseId('mach', blocked.machineId)
  assert.ok(blockedId)
  await computers.setAudience(workspace, blockedId, 'team', team)
  const target = async (who: typeof owner) => (await who.ok<WorkTargets>('GET', '/machines/targets?repository=' + REPO)).computers.find(one => one.id === blockedId)
  assert.match((await target(owner))?.block?.detail ?? '', new RegExp(privateFolder))
  assert.deepEqual(await target(member), { id: blockedId, accounts: {}, block: { reason: 'repo_missing', about: 'computer', text: 'This computer can’t build this repository.' }, warning: null })
  await owner.ok('PUT', `/machines/${blockedId}/paused`, { paused: true })
  assert.deepEqual((await target(member))?.block, { reason: 'machine_paused', about: 'computer', text: 'This computer is not ready for work.' })
  const commit = 'a'.repeat(40)
  const build = async (who: typeof owner) => runs.start(workspace, {
    startedBy: who.accountId, projectId: 'portal', sessionId: fresh(), requestId: fresh(),
    machineId: machine, message: 'Add the release note', prompt: 'Add the release note', pick: { source: String(source), machine },
    work: {
      action: 'build', order: 'order', key: 'WO-1', attempt: 1, title: 'Release note', repository: REPO, account, proxy: null,
      code: { attempt: 1, commit, branch: 'legan/earlier', machine: holder.machineId, computer: 'Code storage', other: true },
    },
  })
  platform.config.factoryMembersFor = new Set([workspace])
  await owner.put('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  for (const who of [member, colleague]) await owner.ok('PATCH', '/members/' + who.accountId, { factory: true })
  const open = 'team-studio'
  await owner.put('teams', open, { access: 'open', members: ['mv'], name: 'Studio' })
  await owner.put('projects', 'portal', { name: 'Portal', team: open })
  const runsOn = async (who: typeof owner) => {
    const run = await build(who)
    const spec = await mine.next(asked => asked.id === run.id)
    assert.equal(spec.work?.action, 'build')
    const grant = spec.work?.action === 'build' && spec.work.proxy?.grant
    assert.ok(grant)
    await mine.tell('/runner/grants/open', { grant, address: null })
    const permission = await mine.tell<{ grant: string }>(`/runner/runs/${spec.id}/code`, { leaseToken: spec.leaseToken })
    assert.ok(permission.grant)
    const address = '100.64.0.9'
    await mine.tell('/runner/code/open', { grant: permission.grant, address, repository: REPO, commit })
    const code = await holder.tell<{ commit: string }>('/runner/code/redeem', { grant: permission.grant, address, session: randomUUID() })
    assert.equal(code.commit, commit)
    await mine.tell('/runner/grants/redeem', { grant, address: null, session: randomUUID(), signedIn: [mine.signIn] })
    await mine.report(spec, { type: 'started', sessionId: fresh() }, { type: 'done', text: 'Ready.' })
  }
  await runsOn(owner)
  await runsOn(member)
  const messageRun = await runs.start(workspace, {
    startedBy: member.accountId, sessionId: fresh(), requestId: fresh(), message: 'Draft a short update', pick,
  })
  const messageSpec = await mine.next(asked => asked.id === messageRun.id)
  await mine.report(messageSpec, { type: 'started', sessionId: fresh() }, { type: 'done', text: 'Ready.' })
  await expectResync(member, () => owner.patch('teams', team, { archived: true }))
  assert.equal(await canPick(member), false)
  assert.equal((await snapshot(member)).records.some(one => one.collection === 'computers' && one.id === id), false)
  await expectResync(member, () => owner.patch('teams', team, { archived: false }))
  assert.equal(await canPick(member), true)
  for (const who of [colleague, admin]) await assert.rejects(build(who), { code: 'machine_revoked' })
  const running = await build(member)
  const inHand = await mine.next(asked => asked.id === running.id)
  const accountGrant = inHand.work?.action === 'build' && inHand.work.proxy?.grant
  assert.ok(accountGrant)
  const codeGrant = await mine.tell<{ grant: string }>(`/runner/runs/${inHand.id}/code`, { leaseToken: inHand.leaseToken })
  const waiting = await build(member)
  await expectResync(member, () => owner.patch('teams', team, { members: ['mv'] }))
  assert.equal((await snapshot(member)).records.some(one => one.collection === 'computers' && one.id === id), false)
  assert.ok(!(await mine.claim()).some(spec => spec.id === waiting.id))
  assert.equal((await runs.get(workspace, waiting.id))?.reason, 'machine_revoked')
  const grants = await Promise.all([
    place.send('POST', { path: '/runner/grants/open', headers: mine.headers, body: { grant: accountGrant, address: null } }),
    place.send('POST', { path: '/runner/code/open', headers: mine.headers, body: { grant: codeGrant.grant, address: '100.64.0.9', repository: REPO, commit } }),
  ])
  assert.deepEqual(grants.map(result => result.status), [403, 403])
  await mine.report(inHand, { type: 'started', sessionId: fresh() }, { type: 'done', text: 'Ready.' })

  await audience('workspace', null)
  await runsOn(colleague)
  await runsOn(admin)
  for (const who of [owner, member, colleague, admin]) assert.equal((await screen(who)).some(one => one.id === id), true)
  assert.equal((await guest.ask('GET', { path: '/machines', headers: named(guest) })).status, 404)
  await expectResync(colleague, () => audience('person', null))
  assert.equal((await snapshot(colleague)).records.some(one => one.collection === 'computers' && one.id === id), false)
})
