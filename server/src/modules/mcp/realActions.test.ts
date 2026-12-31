import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { z } from 'zod'
import { factory, type FactoryHandle } from '../factory/index.ts'
import { builtFrom } from '../factory/testing/builtFrom.ts'
import { refusal } from './answers.ts'
import { MISSING, type Named } from './scope.ts'
import { bench } from './testing/bench.ts'
import type { AgentTool, JudgedActor, WriteCall } from './types.ts'

type More = Readonly<Record<string, unknown>>
type Act = (by: JudgedActor & { mayBuild(): Promise<void> }, id: string, more: { requestId: string }) => Promise<unknown>
type Given = { id: string; named: Named; more: More }

const input = { id: z.string(), named: z.record(z.string(), z.array(z.string())), more: z.record(z.string(), z.unknown()).default({}) }
const FAULT = /^Something went wrong in Legan/

const actionsOf = ({ plan, builds }: FactoryHandle): Record<string, Act> => ({
  start: (by, id, more) => builds.start(by, id, more),
  start_many: (by, project, more) => builds.startMany(by, { orders: [], ...more, project }),
  run_checks: (by, id, more) => builds.runChecks(by, id, more),
  try_checks: (by, machine, more) => builds.tryChecks(by, { repository: 'github.com/kestrel/unknown', ...more, machine }),
  stop: (by, id, more) => builds.stop(by, id, more),
  stop_all: (by, project, more) => builds.stopAll(by, project, more),
  stop_chat: (by, chat, more) => builds.stopChat(by, chat, more),
  leave_line: (by, id, more) => builds.leaveLine(by, id, more),
  go_on: (by, id, more) => builds.goOn(by, id, more),
  cancel: (by, id, more) => plan.moveWorkOrder(by, id, 'cancel', more),
  ready: (by, id, more) => plan.moveWorkOrder(by, id, 'ready', more),
  link: (by, id, more) => plan.linkWorkOrder(by, id, { blockedBy: ['nowhere'], ...more }),
  pin: (by, id, more) => plan.pinWorkOrder(by, id, { revision: 1, ...more }),
  approve: (by, id, more) => plan.approveBlueprint(by, id, { marks: {}, ...more }),
  edit_requirement: (by, id, more) => plan.changeRequirement(by, id, { version: 9, title: 'New words', ...more }),
  edit_blueprint: (by, id, more) => plan.changeBlueprint(by, id, { version: 9, title: 'New words', ...more }),
  edit_order: (by, id, more) => plan.changeWorkOrder(by, id, { version: 9, title: 'New words', ...more }),
  archive_requirement: (by, id, more) => plan.archive(by, 'requirement', id, { version: 9, ...more }),
  restore_order: (by, id, more) => plan.restore(by, 'workOrder', id, { version: 9, ...more }),
  add_requirement: (by, project, more) => plan.createRequirement(by, { title: 'Made', ...more, project }),
  add_blueprint: (by, project, more) => plan.createBlueprint(by, { title: 'Made', ...more, project }),
  add_order: (by, project, more) => plan.createWorkOrder(by, { title: 'Made', ...more, project }),
})

const tool = (name: string, write: (given: Given, call: WriteCall) => Promise<unknown>) => ({
  name, title: name, words: name, app: 'factory', level: 'act', writes: true, destructive: false, idempotent: true, input, write,
  answer: async ({ records }: { records: readonly { kind: string; id: string }[] }) => ({ text: records.map(({ kind, id }) => `${kind} ${id}`).join(), data: {} }),
}) as unknown as AgentTool
const by = (actor: JudgedActor) => ({ ...actor, mayBuild: async () => {} })

async function studio(t: TestContext) {
  const s = await builtFrom({ mcp: { mode: 'on', host: 'mcp.legan.test' } })
  const { accountId } = s.person
  const b = await bench(t, {
    platform: s.platform,
    tools({ db }, use): AgentTool[] {
      const work = use(factory)
      const actions = actionsOf(work)
      const rename = (call: WriteCall, id: string, during: () => Promise<unknown>, done: WriteCall['done'] = call.done) => db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        await scope.change({ projects: [id] }, async () => {
          await b.records.mutate<string>(scope.grant, 'browser', [{ mutationId: `${call.key}:name`, collection: 'projects', id, op: 'patch', data: { name: 'Renamed' } }], { tx })
        })
        await during()
        await done(tx, { records: [], facts: {} })
      })
      return [
        ...Object.entries(actions).map(([name, act]) => tool(name, ({ id, named, more }, call) => call.act(({ actorFor, key }) => act(by(actorFor(named)), id, { ...more, requestId: key })))),
        tool('stop_inside', ({ id, named }, call) => rename(call, 'portal', () => work.builds.stop(by(call.actorFor(named)), id, { requestId: call.key }))),
        tool('stop_asked', ({ id, named }, call) => db.tx(async tx => {
          await call.scopeIn(tx)
          await work.builds.stop(by(call.actorFor(named)), id, { requestId: call.key })
        })),
        tool('stop_after', ({ id, named }, call) => call.act(
          { about: 'rename', write: ({ actorFor }) => rename(call, 'portal', async () => {}, tx => actorFor(named).done(tx, [])) },
          { about: 'stop', write: ({ actorFor, key }) => work.builds.stop(by(actorFor(named)), id, { requestId: key }) },
        )),
      ]
    },
  })
  await s.sync(s.person, { mutationId: 'project-later', collection: 'projects', id: 'later', op: 'put', data: { id: 'later', name: 'Later' } })
  const { use } = await b.connect({ workspace: accountId, person: accountId }, { projects: ['portal'] })
  let n = 0
  const twice = async (name: string, id: string, named: Named, more: More = {}) => {
    const given = { id, named, more, request_id: `twice-${++n}` }
    const first = await use(name, given)
    assert.equal(first.isError, undefined, `${name}: ${first.content[0].text}`)
    const before = await s.records.everyId(accountId, 'activity')
    const at = await revisions()
    assert.deepEqual(await use(name, given), first, name)
    assert.deepEqual([await s.records.everyId(accountId, 'activity'), await revisions()], [before, at], name)
    return first.content[0].text
  }
  const revisions = async () => (await s.records.snapshot(accountId)).records.map(({ collection, id, rev }) => `${collection} ${id} ${rev}`).toSorted()
  const runOf = async (order: string) => {
    const run = await s.runOf(order)
    return run && { state: run.state, stopRequested: run.stopRequested }
  }
  const stage = async (id: string) => (await s.orderOf(id)).data.stage
  const revOf = async (collection: string, id: string) => (await s.record(collection, id))?.rev
  const going = async () => {
    const running = await s.add()
    await twice('start', running, { workOrders: [running] }, { pick: s.pick })
    const [run, ...others] = await s.desk.claim()
    assert.ok(run && !others.length)
    const queued = await s.add()
    await twice('start', queued, { workOrders: [queued] }, { pick: s.pick })
    assert.deepEqual([await runOf(running), await runOf(queued)], [{ state: 'running', stopRequested: false }, { state: 'queued', stopRequested: false }])
    const ends = async () => assert.equal(await s.desk.report(run, [{ seq: 1, type: 'stopped' }]), 200)
    return { running, queued, ends }
  }
  return { ...s, use, twice, runOf, stage, revOf, revisions, going }
}

test('an agent cancels, stops and stops all of a queued and of a running build, and a repeat of each does nothing more', async t => {
  const s = await studio(t)
  for (const [name, end] of Object.entries<(order: string) => Promise<unknown>>({
    cancel: id => s.twice('cancel', id, { workOrders: [id] }),
    stop: id => s.twice('stop', `${id}:1`, { workAttempts: [`${id}:1`] }),
  })) {
    const { running, queued, ends } = await s.going()
    await end(running)
    assert.deepEqual([(await s.runOf(running))?.stopRequested, await s.runOf(queued)], [true, { state: 'queued', stopRequested: false }], name)
    await end(queued)
    assert.equal((await s.runOf(queued))?.state, 'stopped', name)
    await ends()
    assert.equal((await s.runOf(running))?.state, 'stopped', name)
    if (name === 'cancel') for (const id of [running, queued]) assert.equal(await s.stage(id), 'canceled')
  }
  const { running, queued } = await s.going()
  await s.twice('stop_all', 'portal', { projects: ['portal'] })
  assert.deepEqual([(await s.runOf(running))?.stopRequested, (await s.runOf(queued))?.state], [true, 'stopped'])
})

test('an agent makes, edits, approves, marks ready and starts several, and a repeat of each does nothing more', async t => {
  const s = await studio(t)
  const { id: blueprint } = s.blueprint
  await s.twice('edit_blueprint', blueprint, { blueprints: [blueprint] }, { version: await s.revOf('blueprints', blueprint), title: 'Reminder job by an agent' })
  assert.equal(await s.twice('approve', blueprint, { blueprints: [blueprint] }, { marks: await s.marks(s.person, blueprint) }), `blueprint ${blueprint}`)
  const [first, second] = [await s.add(), await s.add()]
  const made = await s.twice('add_order', 'portal', { projects: ['portal'] }, { blueprint, title: 'By an agent', body: [{ id: 'b', type: 'p', text: 'Words' }], criteria: [{ id: 'c', text: 'It works.' }], repository: 'github.com/kestrel/client-portal' })
  const third = made.replace('work_order ', '')
  await s.twice('edit_order', third, { workOrders: [third] }, { version: await s.revOf('workOrders', third), title: 'By an agent, again' })
  await s.twice('ready', third, { workOrders: [third] })
  assert.equal(await s.stage(third), 'ready')
  await s.twice('start_many', 'portal', { projects: ['portal'], workOrders: [first, second, third] }, { orders: [first, second, third], pick: s.pick })
  for (const id of [first, second, third]) assert.deepEqual([await s.stage(id), (await s.orderOf(id)).data.attempts], ['queued', 1])
})

test('an action that names one record and acts on another is answered like a missing record, and nothing is changed', async t => {
  const s = await studio(t)
  const near = await s.add()
  const outside = (path: string) => s.make(path, { project: 'later', title: 'Outside' })
  const [requirement, blueprint, order] = [await outside('/factory/requirements'), await outside('/factory/blueprints'), await outside('/factory/work-orders')]
  const attempt = `${order}:1`
  await s.records.mutate<string>(s.person.accountId, 'server:factory', [
    { mutationId: 'factory:attempt', collection: 'workAttempts', id: attempt, op: 'put', data: { project: 'later', order, n: 1, state: 'done', said: { alsoFound: [{ text: 'More' }] } } },
    { mutationId: 'factory:phase', collection: 'factoryPhases', id: 'phase-far', op: 'put', data: { project: 'later', name: 'Far' } },
  ])
  const before = await s.revisions()
  const named = { projects: ['portal'], workOrders: [near] }
  const refuses = async (name: string, id: string, more: More = {}) => assert.deepEqual(await s.use(name, { id, named, more }), refusal(MISSING), `${name} ${id}`)
  const places: [far: string, names: string[]][] = [
    [order, ['start', 'leave_line', 'cancel', 'ready', 'link', 'pin', 'edit_order', 'restore_order']],
    [attempt, ['stop', 'run_checks']],
    [blueprint, ['approve', 'edit_blueprint']],
    [requirement, ['edit_requirement', 'archive_requirement']],
    ['later', ['stop_all', 'add_requirement', 'add_blueprint', 'add_order']],
  ]
  for (const [far, names] of places) for (const name of names) for (const id of [far, 'nowhere']) await refuses(name, id)
  for (const id of [order, 'nowhere']) await refuses('start_many', 'portal', { orders: [near, id], pick: s.pick })
  await refuses('go_on', 'nowhere')
  await refuses('start_many', 'later', { orders: [order], pick: s.pick })
  for (const id of [requirement, 'nowhere']) await refuses('add_requirement', 'portal', { parent: id })
  for (const id of [blueprint, 'nowhere']) await refuses('add_blueprint', 'portal', { parent: id })
  for (const id of [attempt, 'nowhere']) await refuses('add_order', 'portal', { from: { attempt: id, finding: 0 } })
  for (const id of ['phase-far', 'nowhere']) {
    await refuses('add_order', 'portal', { phase: id })
    await refuses('edit_order', near, { phase: id })
  }
  const [version, title] = [await s.revOf('workOrders', near), 'New words']
  assert.deepEqual(await s.use('edit_order', { id: near, named: { workOrders: [order] }, more: { version, title } }), refusal(MISSING))
  assert.deepEqual(await s.revisions(), before)
  assert.deepEqual(await s.desk.claim(), [])
})

test('an action about something that no connection can be asked about is a fault, and does nothing', async t => {
  const s = await studio(t)
  const before = await s.revisions()
  for (const [name, id] of [['try_checks', s.desk.machineId], ['stop_chat', 'chat']] as const) {
    assert.match((await s.use(name, { id, named: { projects: ['portal'] } })).content[0].text, FAULT, name)
  }
  assert.deepEqual(await s.revisions(), before)
})

test('an action inside a change of its tool is a fault at once, and one in a later part goes on', async t => {
  const s = await studio(t)
  const { running } = await s.going()
  const nameOf = async () => (await s.record('projects', 'portal'))?.data?.['name']
  const given = { id: `${running}:1`, named: { workAttempts: [`${running}:1`] } }
  for (const name of ['stop_inside', 'stop_asked']) {
    assert.match((await s.use(name, given)).content[0].text, FAULT, name)
    const fault = s.platform.logs.findLast(note => note['event'] === 'mcp.failed')
    assert.ok(fault)
    assert.match((fault['error'] as Error).message, /inside a transaction of its own.*call\.act with the actor of actorFor/, name)
  }
  assert.deepEqual([(await s.runOf(running))?.stopRequested, await nameOf()], [false, 'Client portal'])
  assert.equal((await s.use('stop_after', given)).isError, undefined)
  assert.deepEqual([(await s.runOf(running))?.stopRequested, await nameOf()], [true, 'Renamed'])
})
