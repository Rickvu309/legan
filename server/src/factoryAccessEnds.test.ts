import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Blueprint, Requirement, TestCase, TestRun, WorkAttempt, WorkDelivery, WorkOrder } from '../../shared/index.ts'
import type { RunId } from './platform/index.ts'
import { membersFor } from './modules/identity/testing/members.ts'
import type { RunSpec } from './modules/machines/index.ts'
import { keptJobs } from './modules/runs/testing/kept.ts'
import { insideOf } from './modules/runs/testing/turns.ts'
import { twoAccounts, type Person } from './testing/addresses.ts'
import { REPO, standInComputer } from './testing/standInComputer.ts'
import { textMark } from './testing/textMark.ts'

const CLOSED = 'factory_access_lost'
const BODY = [{ id: 'b1', type: 'p', text: 'Show the new appointment.' }]
const CRITERIA = [{ id: 'c1', text: 'The appointment is visible.' }]
const STEP = [{ id: 's1', action: 'Open the calendar.', expected: 'The appointment is visible.' }]
const commit = 'b'.repeat(40)
const goesTo = (id: string) => ({ work }: RunSpec) => work?.order === id

const switchSetting = (on: boolean) => ({ value: { features: { factory: { enabled: on } } } })

test('Factory ends each kind of open work for the person whose access ends', { timeout: 120_000 }, async t => {
  const jobs: { ms: number; run: () => unknown }[] = []
  const limitHold = new Set<string>()
  const env = await twoAccounts({ every: (ms, run) => void jobs.push({ ms, run }), limitHold, messagesNow: true })
  const { first: owner, platform, runs, fresh } = env
  const workspace = owner.accountId
  platform.config.invitesOpenFor = new Set([workspace])
  platform.config.factoryMembersFor = new Set([workspace])
  limitHold.add(workspace)
  await owner.ok('POST', '/auth/workspace', { name: 'Kestrel', slug: 'kestrel' })
  await owner.put('storeValues', 'settings', switchSetting(true))
  const members = membersFor(platform.db, workspace)
  await members.allowSeveral()

  const deskOf = async (who: Person, name: string) => {
    const desk = await standInComputer(env, who, name, { proxy: { address: '100.64.0.9:47810', name: null } })
    const account = await desk.connect()
    await who.ok('PUT', `/machines/${desk.machineId}/at-once`, { atOnce: 4 })
    return { ...desk, pick: { source: `${account}/1`, machine: desk.machineId, model: 'haiku' } }
  }
  const ownerDesk = await deskOf(owner, 'Owner desk')
  const tick = async (ms: number) => {
    for (const { run } of jobs.filter(job => job.ms === ms)) await run()
    await platform.outbox.drain()
  }
  const storedRun = (id: string) => runs.get(workspace, id as RunId)

  for (const loss of ['Factory grant', 'Admin role', 'project team', 'team membership', 'workspace membership', 'workspace switch', 'workspace leaves the rollout'] as const) {
    await t.test(loss, async () => {
      const named = loss.replaceAll(' ', '-').toLowerCase()
      const person = await env.person(named)
      const project = named + '-calendar'
      const team = project + '-team'
      const privateTeam = project + '-private'
      const patchMember = (data: object) => owner.ok('PATCH', '/members/' + person.accountId, data)
      await members.join(person.accountId, loss === 'Admin role' ? 'Admin' : 'Member')
      Object.assign(person.headers, { 'x-legan-workspace': workspace })
      if (loss !== 'Admin role') await patchMember({ factory: true })
      await owner.put('teams', team, { name: 'Calendar', access: loss === 'team membership' ? 'private' : 'open', members: [workspace, person.accountId] })
      await owner.put('teams', privateTeam, { name: 'Private team', access: 'private', members: [workspace] })
      await owner.put('projects', project, { name: 'Calendar', team })
      const desk = await deskOf(person, 'Desk ' + named)
      const other = await deskOf(person, 'Laptop ' + named)
      const call = <T>(path: string, data: object = {}, actor = person) => actor.ok<T>('POST', '/factory/' + path, { requestId: fresh(), ...data })
      const content = { project, title: 'Calendar', body: BODY, criteria: CRITERIA }
      const { requirement } = await call<{ requirement: Requirement }>('requirements', content)
      const { blueprint } = await call<{ blueprint: Blueprint }>('blueprints', { ...content, requirements: [requirement.id] })
      await call(`blueprints/${blueprint.id}/approve`, { marks: { [blueprint.id]: textMark(blueprint), [requirement.id]: textMark(requirement) } })
      const ready = async (blockedBy: string[] = []) => {
        const { workOrder } = await call<{ workOrder: WorkOrder }>('work-orders', { ...content, blueprint: blueprint.id, repository: REPO, blockedBy })
        await call(`work-orders/${workOrder.id}/ready`)
        return workOrder.id
      }
      const start = (order: string, target = desk, actor = person) =>
        call<{ attempt: WorkAttempt }>(`work-orders/${order}/attempts`, { pick: target.pick, anyway: true }, actor).then(({ attempt }) => attempt)

      const built = async (completed = true) => {
        const order = await ready()
        const attempt = await start(order)
        const job = await desk.next(goesTo(order))
        assert.equal(job.id, attempt.run)
        assert.equal(job.work?.action, 'build')
        await desk.report(job, { type: 'started' }, completed ? {
          type: 'done', text: 'Calendar done.', evidence: {
            repository: REPO, base: 'a'.repeat(40), head: commit, branch: job.work.branch,
            files: [{ path: 'calendar.ts', change: 'added', added: 1, removed: 0 }], patch: null, patchTruncated: false, redacted: false,
            checks: [{ name: 'Tests', command: 'npm test', status: 'passed', exitCode: 0, durationMs: 10, online: true, log: null }],
          },
        } : { type: 'question', text: 'Which calendar?' })
        return { order, attempt, job }
      }
      const accept = ({ attempt }: Awaited<ReturnType<typeof built>>) => call(`attempts/${attempt.id}/review`, {
        after: null, decision: 'accepted', changesShown: true, acceptUnproved: true, note: 'Ready.', criteria: [{ id: 'c1', verdict: 'met' }],
      })

      const delivered = await built()
      await accept(delivered)
      const { delivery } = await call<{ delivery: WorkDelivery }>(`attempts/${delivered.attempt.id}/deliver`)
      const shipped = await desk.next(goesTo(delivered.order))
      const seenAt = platform.clock.now().toISOString()
      await desk.report(shipped, { type: 'started' }, { type: 'done', text: 'Open.', pullRequest: {
        url: 'https://github.com/kestrel/client-portal/pull/7', number: 7, title: 'Calendar', branch: delivery.branch, head: commit, state: 'open', seenAt,
      } })

      platform.clock.advance(31 * 60_000)
      await desk.claim()
      await other.claim()
      await ownerDesk.claim()
      const chatInput = { sessionId: named + '-chat', projectId: project, factory: { record: requirement.id }, agent: 'claude', model: 'haiku', machineId: other.machineId, pick: other.pick }
      const { run: chat } = await person.ok<{ run: { id: string } }>('POST', '/runs', { ...chatInput, requestId: fresh(), message: 'Look at the calendar.' })
      const chatJob = (await other.claim()).find(({ id }) => id === chat.id)
      assert.ok(chatJob, JSON.stringify(await storedRun(chat.id)))
      await other.report(chatJob, { type: 'started' })
      const { waiting } = await person.ok<{ waiting: { id: string } }>('POST', '/runs', { ...chatInput, requestId: fresh(), waits: true, message: 'Wait for a reply.' })
      assert.ok(waiting?.id)

      const forDelivery = await built()
      await accept(forDelivery)
      const forCheck = await built()
      const question = await built(false)
      const movingOrder = await ready()
      const moving = await start(movingOrder)
      const movingJob = await desk.next(goesTo(movingOrder))
      await desk.report(movingJob, { type: 'started' })
      await call(`attempts/${moving.id}/move`, { pick: other.pick })
      await desk.report(movingJob, { type: 'stopped' })
      await person.ok('PUT', `/machines/${desk.machineId}/at-once`, { atOnce: 1 })

      const limited = await ready()
      const held = await ready()
      await call('presses', { project, orders: [limited, held], pick: desk.pick, anyway: true })
      const limitedJob = await desk.next(goesTo(limited))
      await desk.report(limitedJob, { type: 'failed', reason: 'plan_limit', error: 'Usage limit reached.', limit: { window: 'five_hour', resetsAt: new Date(platform.clock.now().getTime() + 3_600_000).toISOString() } })
      const heldAttempt = (await owner.all('workAttempts')).find(({ id }) => id === held + ':1')
      assert.ok(heldAttempt?.data['hold'], JSON.stringify(heldAttempt?.data))
      await person.ok('PUT', `/machines/${desk.machineId}/at-once`, { atOnce: 4 })

      const blocker = await ready()
      const line = await ready([blocker])
      const ownerLine = await ready([blocker])
      await call('presses', { project, orders: [line], pick: desk.pick, anyway: true })
      await call('presses', { project, orders: [ownerLine], pick: ownerDesk.pick, anyway: true }, owner)

      const running = await start(await ready(), other)
      const runningJob = await other.next(({ id }) => id === running.run)
      await other.report(runningJob, { type: 'started' })
      const publishing = await call<{ delivery: WorkDelivery }>(`attempts/${forDelivery.attempt.id}/deliver`)
      const publishingJob = await desk.next(({ id }) => id === publishing.delivery.run)
      await desk.report(publishingJob, { type: 'started' })
      const checked = await call<{ attempt: WorkAttempt }>(`attempts/${forCheck.attempt.id}/checks`)
      assert.ok(checked.attempt.press?.run)
      const { testCase } = await call<{ testCase: TestCase }>('test-cases', { project, title: 'Calendar opens', requirement: requirement.id, criterion: 'c1', steps: STEP, proof: 'command' })
      const { testRun } = await call<{ testRun: TestRun }>('test-runs', { project, title: 'Calendar suite', cases: [testCase.id], workOrder: forCheck.order, attempt: forCheck.attempt.id })
      const testJob = (await call<{ testRun: TestRun }>(`test-runs/${testRun.id}/agent`, { act: 'start' })).testRun.agentRun
      assert.ok(testJob?.run)
      const queued = await start(await ready(), other)
      const untouched = await start(await ready(), ownerDesk, owner)

      await tick(60_000)
      const compare = (await keptJobs(platform.db, workspace, 'compare')).find(job => job.person === person.accountId)
      const pull = (await keptJobs(platform.db, workspace, 'deliver')).find(job => job.person === person.accountId && job.state === 'queued')
      assert.ok(compare)
      assert.ok(pull)
      assert.equal((await storedRun(queued.run))?.state, 'queued')

      if (loss === 'workspace leaves the rollout') {
        platform.config.factoryMembersFor = new Set()
        const permit = await env.send('POST', { path: `/runner/runs/${publishingJob.id}/factory-access`, headers: desk.headers, body: { leaseToken: publishingJob.leaseToken } })
        assert.equal(permit.status, 403, permit.text)
        assert.equal((await other.claim()).some(({ id }) => id === queued.run), false)
        assert.equal((await storedRun(queued.run))?.reason, CLOSED)
        assert.equal((await storedRun(running.run))?.reason, CLOSED)
        assert.equal((await storedRun(publishing.delivery.run))?.reason, CLOSED)
        assert.equal((await storedRun(untouched.run))?.state, 'queued')
        return
      }
      if (loss === 'Factory grant') await patchMember({ factory: false })
      if (loss === 'Admin role') await patchMember({ role: 'Member' })
      if (loss === 'project team') await owner.patch('projects', project, { team: privateTeam })
      if (loss === 'team membership') await owner.patch('teams', team, { members: [workspace] })
      if (loss === 'workspace membership') await owner.ok('DELETE', '/members/' + person.accountId)
      if (loss === 'workspace switch') await owner.patch('storeValues', 'settings', switchSetting(false))
      if (loss !== 'workspace switch') {
        const permit = await env.send('POST', { path: `/runner/runs/${publishingJob.id}/factory-access`, headers: desk.headers, body: { leaseToken: publishingJob.leaseToken } })
        assert.equal(permit.status, loss === 'workspace membership' ? 401 : 403, permit.text)
      }
      if (loss === 'Factory grant') await patchMember({ factory: true })
      for (let i = 0; i < (loss === 'workspace switch' ? 5 : 1); i++) await runs.sweep()
      await platform.outbox.drain()
      await tick(10_000)

      const unfinished = { queued: queued.run, active: running.run, question: question.attempt.run, hold: heldAttempt.data['run'], move: moving.run, test: testJob.run, checks: checked.attempt.press.run, delivery: publishing.delivery.run, compare: compare.id, pull: pull.id, chat: chat.id }
      if (loss === 'workspace switch') {
        assert.equal((await storedRun(queued.run))?.reason, 'factory_off')
        assert.equal((await storedRun(running.run))?.state, 'running')
        assert.equal((await storedRun(chat.id))?.state, 'running')
      } else {
        for (const [label, id] of Object.entries(unfinished)) {
          assert.equal(typeof id, 'string')
          const run = await storedRun(String(id))
          assert.deepEqual([run?.state, run?.reason], ['stopped', CLOSED], label)
        }
        const state = (await owner.all('workAttempts')).find(({ id }) => id === running.id)?.data
        assert.equal(state?.['reason'], CLOSED)
        assert.match(String(state?.['error']), /can’t use Factory in this project any more/)
        assert.doesNotMatch(String(state?.['error']), /Calendar/)
        const message = (await insideOf(platform.db)).at(-1)
        assert.deepEqual([message?.state, message?.reason, message?.message], ['stopped', CLOSED, ''])
        const pulls = (await owner.all('workDeliveries')).find(({ id }) => id === delivery.id)?.data as WorkDelivery | undefined
        assert.equal(pulls?.unseen?.reason, CLOSED)
        assert.equal(pulls?.pullRequest?.seenAt, seenAt)
        assert.equal((await storedRun(untouched.run))?.state, 'queued')
      }
      const orders = await owner.all('workOrders')
      const orderOf = (id: string) => orders.find(row => row.id === id)?.data as WorkOrder | undefined
      const endedLine = orderOf(line)
      if (loss === 'workspace switch') {
        assert.equal((endedLine?.line?.why as { reason?: string })?.reason, 'factory_off')
      } else {
        assert.equal(endedLine?.line, null)
        assert.equal((endedLine?.lineEnded as { reason?: string })?.reason, CLOSED)
        assert.equal(orderOf(ownerLine)?.line?.why.kind, 'merge')
      }
      assert.equal((await storedRun(delivered.attempt.run))?.state, 'done')

      if (loss === 'Admin role') await patchMember({ factory: true })
      if (loss === 'project team') await owner.patch('projects', project, { team })
      if (loss === 'team membership') await owner.patch('teams', team, { access: 'open' })
      if (loss === 'workspace membership') {
        await members.join(person.accountId, 'Member')
        await patchMember({ factory: true })
      }
      if (loss === 'workspace switch') await owner.patch('storeValues', 'settings', switchSetting(true))
      await platform.outbox.drain()
      await tick(10_000)
      assert.equal((await storedRun(queued.run))?.state, 'stopped')
      assert.equal((await owner.all('workOrders')).find(({ id }) => id === line)?.data['attempts'], 0)
    })
  }
})
