import assert from 'node:assert/strict'
import { AsyncResource } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import { z } from 'zod'
import { documents } from '../documents/index.ts'
import { factory, type FactoryHandle } from '../factory/index.ts'
import { builtFrom } from '../factory/testing/builtFrom.ts'
import { refusal } from './answers.ts'
import { grants } from '../grants/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { MISSING, type Named } from './scope.ts'
import { actingFor } from './building.ts'
import { bench } from './testing/bench.ts'
import { factOf as toldIn } from './testing/office.ts'
import { planTools } from './tools/plan.ts'
import type { AgentTool, JudgedActor, WriteCall } from './types.ts'

type More = Readonly<Record<string, unknown>>
type Act = (by: JudgedActor, id: string, more: { requestId: string }) => Promise<unknown>
type Given = { id: string; named: Named; more: More }

const input = { id: z.string(), named: z.record(z.string(), z.array(z.string())), more: z.record(z.string(), z.unknown()).default({}) }
const FAULT = /^Something went wrong in Legan/
const AT = '2025-12-10T08:00:00.000Z'

const actionsOf = ({ plan, builds, reviews, suggest }: FactoryHandle): Record<string, Act> => ({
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
  accept: (by, id, more) => reviews.accept(by, id, { after: null, changesShown: true, criteria: [{ id: 'c1', verdict: 'met' }], ...more }),
  request_changes: (by, id, more) => reviews.requestChanges(by, id, { after: null, changesShown: true, note: 'Once more', ...more }),
  accept_proposal: (by, id, more) => reviews.acceptProposal(by, id, { mark: 'an earlier one', ...more }),
  dismiss_proposal: (by, id, more) => reviews.dismissProposal(by, id, more),
  keep_lesson: (by, id, more) => reviews.keepLesson(by, id, more),
  dismiss_lesson: (by, id, more) => reviews.dismissLesson(by, id, more),
  deliver: (by, id, more) => reviews.deliver(by, id, more),
  check_pull_request: (by, id, more) => reviews.checkPullRequest(by, id, more),
  accept_suggestion: (by, id, more) => suggest.accept(by, { items: [{ suggestion: id }], ...more }),
  reject_suggestion: (by, id, more) => suggest.reject(by, { items: [{ suggestion: id }], ...more }),
  undo_decision: (by, id, more) => suggest.undo(by, { ...more, decision: id }),
})

const tool = (name: string, write: (given: Given, call: WriteCall) => Promise<unknown>) => ({
  name, title: name, words: name, app: 'factory', level: 'act', writes: true, destructive: false, idempotent: true, input, write,
  answer: async ({ records }: { records: readonly { kind: string; id: string }[] }) => ({ text: records.map(({ kind, id }) => `${kind} ${id}`).join(), data: {} }),
}) as unknown as AgentTool

async function studio(t: TestContext) {
  const s = await builtFrom({ mcp: { mode: 'on', host: 'mcp.legan.test' } })
  const { accountId } = s.person
  const at: { look?: (() => Promise<unknown>) | undefined; order?: (() => Promise<unknown>) | undefined } = {}
  const now = async (moment: keyof typeof at) => {
    const work = at[moment]
    delete at[moment]
    await work?.()
  }
  const by = (actor: JudgedActor) => ({
    ...actor,
    still: async (...asked: Parameters<JudgedActor['still']>) => {
      await now('look')
      await actor.still(...asked)
    },
    mayBuild: async (...asked: Parameters<JudgedActor['mayBuild']>) => {
      await now('order')
      await actor.mayBuild(...asked)
    },
  })
  const b = await bench(t, {
    platform: s.platform,
    tools(platform, use): AgentTool[] {
      const { db } = platform
      const work = use(factory)
      work.builds.connections(actingFor({ platform, records: use(workspace), runs: use(runs), grants: use(grants) }))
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
        ...planTools({ platform, documents: use(documents), factory: work }),
      ]
    },
  })
  await s.sync(s.person, { mutationId: 'project-later', collection: 'projects', id: 'later', op: 'put', data: { id: 'later', name: 'Later' } })
  const connect = (repositories: 'all' | string[] = 'all') => b.connect({ workspace: accountId, person: accountId }, { level: 'act', projects: ['portal'], repositories })
  const { use, narrow, end } = await connect()
  let n = 0
  const twice = async (name: string, id: string, named: Named, more: More = {}) => {
    const given = { id, named, more, request_id: `twice-${++n}` }
    const first = await use(name, given)
    assert.equal(first.isError, undefined, `${name}: ${first.content[0].text}`)
    const before = await s.records.everyId(accountId, 'activity')
    const held = await revisions()
    assert.deepEqual(await use(name, given), first, name)
    assert.deepEqual([await s.records.everyId(accountId, 'activity'), await revisions()], [before, held], name)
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
  const claimed = async () => {
    const [run, ...others] = await s.desk.claim()
    assert.ok(run && !others.length)
    return run
  }
  const reviewable = async () => {
    const order = await s.add()
    await twice('start', order, { workOrders: [order] }, { pick: s.pick })
    assert.equal(await s.built(await claimed()), 200)
    return { order, attempt: `${order}:1` }
  }
  const factOf = async (collection: string, id: unknown) => (await s.record(collection, String(id)))?.data ?? {}
  const put = (collection: string, id: string, data: More) => s.records.mutate<string>(accountId, 'server:factory', [{ mutationId: `factory:${id}`, collection, id, op: 'put', data }])
  const suggested = (id: string, project: string, of: string, before: string, after: string) => put('factorySuggestions', id, {
    project, session: null, run: null, kind: 'blueprint', of, why: 'It was unclear.', state: 'open', record: null, made: null, at: AT, updatedAt: AT, decidedAt: null,
    changes: [{ id: `${id}-title`, state: 'open', decidedAt: null, part: 'title', before, after }],
  })
  return { ...s, use, connect, narrow, end, twice, runOf, stage, revOf, revisions, going, at, claimed, reviewable, factOf, put, suggested }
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

test('an agent reviews, decides about proposals and lessons, delivers and looks at the pull request, and a repeat of each does nothing more', async t => {
  const s = await studio(t)
  const { id: blueprint } = s.blueprint
  const { order, attempt } = await s.reviewable()
  const [named, word] = [{ workAttempts: [attempt] }, `work_order ${order}`]
  const review = async (title: string) => {
    const { review: after } = await s.factOf('workAttempts', attempt)
    const change = { kind: 'blueprint', of: blueprint, title, body: [{ id: 'n', type: 'p', text: title }], why: 'It was unclear.' }
    assert.equal(await s.twice('request_changes', attempt, named, { after, change, lesson: title }), word)
    return s.factOf('workReviews', (await s.factOf('workAttempts', attempt))['review'])
  }
  const [first, second] = [await review('One reminder'), await review('No reminder')]
  assert.deepEqual([first['decision'], (first['agent'] as { name: string }).name, await s.stage(order)], ['changes_requested', 'Stand-in', 'changes_requested'])
  const mark = (await s.marks(s.person, blueprint))[blueprint]
  assert.equal(await s.twice('accept_proposal', String(first['proposal']), { specProposals: [String(first['proposal'])] }, { mark }), `${word},blueprint ${blueprint}`)
  assert.equal(await s.twice('dismiss_proposal', String(second['proposal']), { specProposals: [String(second['proposal'])] }), word)
  assert.equal(await s.twice('keep_lesson', String(first['guidance']), { guidanceNotes: [String(first['guidance'])] }), word)
  assert.equal(await s.twice('dismiss_lesson', String(second['guidance']), { guidanceNotes: [String(second['guidance'])] }), word)
  const states = async (collection: string, field: string) => Promise.all([first, second].map(async one => (await s.factOf(collection, one[field]))['state']))
  assert.deepEqual([await states('specProposals', 'proposal'), await states('guidanceNotes', 'guidance'), (await s.factOf('blueprints', blueprint))['title']], [['accepted', 'dismissed'], ['kept', 'dismissed'], 'One reminder'])

  assert.equal(await s.twice('accept', attempt, named, { after: second['id'] }), word)
  assert.equal(await s.stage(order), 'accepted')
  assert.equal(await s.twice('deliver', attempt, named), word)
  assert.equal(await s.opened(await s.claimed(), 'open'), 200)
  const delivery = (await s.orderOf(order)).data.latestDelivery ?? ''
  const stateOf = async () => ((await s.factOf('workDeliveries', delivery))['pullRequest'] as { state: string } | null)?.state
  assert.deepEqual([await s.stage(order), await stateOf()], ['delivered', 'open'])
  assert.equal(await s.twice('check_pull_request', delivery, { workDeliveries: [delivery] }), word)
  assert.equal(await s.opened(await s.claimed(), 'merged'), 200)
  assert.deepEqual([await stateOf(), await s.desk.claim()], ['merged', []])
})

test('an agent accepts, undoes and rejects a suggestion, and a repeat of each does nothing more', async t => {
  const s = await studio(t)
  const { id: blueprint, title } = s.blueprint
  await s.suggested('sug-near', 'portal', blueprint, title, 'Near')
  const named = { factorySuggestions: ['sug-near'] }
  const now = async () => [(await s.factOf('blueprints', blueprint))['title'], (await s.factOf('factorySuggestions', 'sug-near'))['state']]
  assert.equal(await s.twice('accept_suggestion', 'sug-near', named), `blueprint ${blueprint}`)
  assert.deepEqual(await now(), ['Near', 'accepted'])
  const [decision, ...more] = await s.decisions()
  assert.ok(decision && !more.length)
  assert.equal(await s.twice('undo_decision', decision, named), `blueprint ${blueprint}`)
  assert.deepEqual(await now(), [title, 'open'])
  await s.twice('reject_suggestion', 'sug-near', named)
  assert.deepEqual(await now(), [title, 'rejected'])
})

test('a review, a delivery and a look write nothing when their order is moved outside before or after the connection is asked', async t => {
  const s = await studio(t)
  const moments: [name: string, moment: 'look' | 'order'][] = [['accept', 'look'], ['accept', 'order'], ['request_changes', 'look'], ['request_changes', 'order'], ['deliver', 'look'], ['deliver', 'order'], ['check_pull_request', 'look']]
  for (const [name, moment] of moments) {
    const { order, attempt } = await s.reviewable()
    let id = attempt
    if (name === 'deliver' || name === 'check_pull_request') await s.twice('accept', attempt, { workAttempts: [attempt] })
    if (name === 'check_pull_request') {
      await s.twice('deliver', attempt, { workAttempts: [attempt] })
      assert.equal(await s.opened(await s.claimed(), 'open'), 200)
      id = (await s.orderOf(order)).data.latestDelivery ?? ''
    }
    const others = async () => (await s.revisions()).filter(one => !one.startsWith(`workOrders ${order} `))
    const before = await others()
    let isMoved = false
    s.at[moment] = AsyncResource.bind(async () => {
      const [moved] = await s.records.mutate<string>(s.person.accountId, 'server:factory', [{ mutationId: `factory:move-${order}`, collection: 'workOrders', id: order, op: 'patch', data: { project: 'later' } }])
      isMoved = moved?.status === 'applied'
    })
    assert.deepEqual(await s.use(name, { id, named: { projects: ['portal'] } }), refusal(MISSING), `${name} ${moment}`)
    assert.deepEqual([isMoved, await others(), await s.desk.claim()], [true, before, []], `${name} ${moment}`)
  }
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
  await s.put('workDeliveries', 'delivery-far', { order, attempt, n: 1, state: 'delivered', pullRequest: { number: 7, title: 'Far' } })
  await s.put('specProposals', 'proposal-far', { project: 'later', order, attempt, kind: 'blueprint', of: blueprint, state: 'proposed', title: 'Far', body: [], criteria: [] })
  await s.put('guidanceNotes', 'lesson-far', { project: 'later', order, attempt, state: 'proposed', text: 'Far' })
  await s.suggested('sug-far', 'later', blueprint, 'Outside', 'Far')
  await s.suggested('sug-near', 'portal', s.blueprint.id, s.blueprint.title, 'Near')
  await s.decided('decision-far', 'sug-far')
  const before = await s.revisions()
  const named = { projects: ['portal'], workOrders: [near] }
  const refuses = async (name: string, id: string, more: More = {}) => assert.deepEqual(await s.use(name, { id, named, more }), refusal(MISSING), `${name} ${id}`)
  const places: [far: string, names: string[]][] = [
    [order, ['start', 'leave_line', 'cancel', 'ready', 'link', 'pin', 'edit_order', 'restore_order']],
    [attempt, ['stop', 'run_checks', 'accept', 'request_changes', 'deliver']],
    ['delivery-far', ['check_pull_request']],
    ['proposal-far', ['accept_proposal', 'dismiss_proposal']],
    ['lesson-far', ['keep_lesson', 'dismiss_lesson']],
    ['sug-far', ['accept_suggestion', 'reject_suggestion']],
    ['decision-far', ['undo_decision']],
    [blueprint, ['approve', 'edit_blueprint']],
    [requirement, ['edit_requirement', 'archive_requirement']],
    ['later', ['stop_all', 'add_requirement', 'add_blueprint', 'add_order']],
  ]
  for (const [far, names] of places) for (const name of names) for (const id of [far, 'nowhere']) await refuses(name, id)
  for (const id of [order, 'nowhere']) await refuses('start_many', 'portal', { orders: [near, id], pick: s.pick })
  for (const id of ['sug-far', 'nowhere']) for (const name of ['accept_suggestion', 'reject_suggestion']) await refuses(name, 'sug-near', { items: [{ suggestion: 'sug-near' }, { suggestion: id }] })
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

test('a cancel through set_order stops the build as on the page, and the answer and its repeat say which one', async t => {
  const s = await studio(t)
  const { running, queued, ends } = await s.going()
  const idle = await s.add()
  const cancel = async (id: string, { use }: Pick<typeof s, 'use'> = s) => use('set_order', { id, revision: await s.revOf('workOrders', id), action: 'cancel', request_id: `cancel-${id}` })
  assert.match((await cancel(running, await s.connect(['github.com/kestrel/other']))).content[0].text, /^This connection may not use this repository/)
  assert.equal((await s.runOf(running))?.stopRequested, false)
  for (const id of [running, queued]) {
    const given = { id, revision: await s.revOf('workOrders', id), action: 'cancel', request_id: `stop-${id}` }
    const first = await s.use('set_order', given)
    assert.deepEqual([toldIn(first)['stopped'], toldIn(first)['status'], toldIn(first)['change']], [`${id}:1`, 'canceled', 'changed'])
    assert.match(first.content[0].text, new RegExp(`Its build ${id}:1 was told to stop\\.`))
    assert.deepEqual(toldIn(await s.use('set_order', given))['stopped'], `${id}:1`)
  }
  assert.deepEqual([(await s.runOf(running))?.stopRequested, (await s.runOf(queued))?.state], [true, 'stopped'])
  await ends()
  assert.equal((await s.runOf(running))?.state, 'stopped')
  assert.deepEqual([toldIn(await cancel(idle))['stopped'], await s.stage(idle)], [undefined, 'canceled'])
})

const inLine = async (s: Awaited<ReturnType<typeof studio>>) => {
  const [first, second] = [await s.add(), await s.add()]
  await s.twice('link', second, { workOrders: [second, first] }, { blockedBy: [first] })
  await s.twice('start_many', 'portal', { projects: ['portal'], workOrders: [second] }, { orders: [second], pick: s.pick })
  assert.equal((await s.orderOf(second)).data.line?.why.kind, 'merge')
  return second
}
const freed = async (s: Awaited<ReturnType<typeof studio>>, id: string) => {
  await s.make(`/factory/work-orders/${id}/links`, { blockedBy: [] })
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'factory.line', `look-${id}`, { accountId: s.person.accountId }))
  await s.platform.outbox.drain()
}

test('an order that an agent pressed starts under its connection when nothing is in its way any more', async t => {
  const s = await studio(t)
  const id = await inLine(s)
  await freed(s, id)
  const { agent, by } = (await s.factOf('workAttempts', `${id}:1`))['startedBy'] as { by: string; agent?: { name: string } }
  assert.deepEqual([await s.stage(id), by, agent?.name], ['queued', s.person.accountId, 'Stand-in'])
})

test('an order that an agent pressed leaves the line with a true sentence when connected agents are turned off', async t => {
  const s = await studio(t)
  const id = await inLine(s)
  s.platform.config.mcp = { ...s.platform.config.mcp, mode: 'off' }
  await freed(s, id)
  const { data } = await s.orderOf(id)
  assert.deepEqual([data.attempts, data.line ?? null, data.lineEnded], [0, null, { kind: 'refused', reason: 'connections_off', text: 'Connected agents are turned off for this workspace, so this was not built. To build it, press Build again.' }])
})

for (const [what, less, reason] of [
  ['stays in line while its connection may build it', null, null],
  ['leaves the line when its connection lost the repository', { repositories: [] }, 'connection_not_allowed'],
  ['leaves the line when its connection lost the project', { projects: ['later'] }, 'connection_not_allowed'],
  ['leaves the line when its connection may only read', { level: 'read' }, 'connection_not_allowed'],
  ['leaves the line when its connection ended', 'end', 'connection_ended'],
] satisfies [string, Parameters<Awaited<ReturnType<typeof studio>>['narrow']>[0] | 'end' | null, string | null][]) {
  test(`an order that an agent pressed and that waits for another one ${what}`, async t => {
    const s = await studio(t)
    const [first, second] = [await s.add(), await s.add()]
    await s.twice('link', second, { workOrders: [second, first] }, { blockedBy: [first] })
    await s.twice('start_many', 'portal', { projects: ['portal'], workOrders: [first, second] }, { orders: [first, second], pick: s.pick })
    const line = async () => (await s.orderOf(second)).data.line
    assert.equal((await line())?.why.kind, 'merge')
    const [other, { use: another }] = [await s.add(), await s.connect()]
    if (less === 'end') await s.end()
    else if (less) await s.narrow(less)
    toldIn(await another('link', { id: other, named: { workOrders: [other, first] }, more: { blockedBy: [first] } }))
    await s.platform.outbox.drain()
    const { data } = await s.orderOf(second)
    assert.equal(!!data.line, !reason)
    const why = reason ? data.lineEnded : data.line?.why
    assert.deepEqual([why?.kind, why?.kind === 'refused' ? why.reason : null], reason ? ['refused', reason] : ['merge', null])
    assert.equal((await s.orderOf(second)).data.attempts, 0)
  })
}

test('a running build and an order in line across mode changes',async t=>{
 const s=await studio(t)
 const id=await inLine(s)
 const build=await s.add()
 await s.twice('start',build,{workOrders:[build]},{pick:s.pick})
 const run=await s.claimed()
 for(const mode of ['off','list','on','off']){
   Object.assign(s.platform.config.mcp,{mode,accounts:new Set([s.person.accountId])})
   t.diagnostic('Measured: '+JSON.stringify(['BUILD',mode,JSON.stringify(await s.runOf(build)),(await s.orderOf(id)).data.line?.why.kind]))
   assert.equal((await s.runOf(build))?.state,'running')
 }
 await freed(s,id)
 assert.equal(await s.built(run),200)
 Object.assign(s.platform.config.mcp,{mode:'on'})
 await s.platform.outbox.drain()
 t.diagnostic('Measured: '+JSON.stringify(['AFTER',await s.stage(build),(await s.orderOf(id)).data.lineEnded]))
 assert.equal((await s.orderOf(id)).data.attempts,0)
})

for(const reverse of [true,false]) for(const scenario of ['approve','accept','deliver']) test('concurrent '+scenario+' '+reverse,{timeout:30000},async t=>{
 const s=await studio(t)
 const peer=await s.connect()
 let a,b,id:string
 if(scenario==='approve'){
   id=s.blueprint.id
   const named={blueprints:[id]}
   await s.twice('edit_blueprint',id,named,{version:await s.revOf('blueprints',id),title:'Revised'})
   const version=await s.revOf('blueprints',id)
   const marks=await s.marks(s.person,id)
   a=()=>s.use('approve',{id,named,more:{marks}})
   b=()=>peer.use('edit_blueprint',{id,named,more:{version,title:'Final'}})
 }else{
   const {order,attempt}=await s.reviewable()
   id=order
   const named={workAttempts:[attempt]}
   if(scenario==='deliver'){
     await s.twice('accept',attempt,named)
     const after=(await s.factOf('workAttempts',attempt))['review']
     a=()=>s.use('deliver',{id:attempt,named,more:{}})
     b=()=>peer.use('request_changes',{id:attempt,named,more:{after}})
   }else{
     a=()=>s.use('accept',{id:attempt,named,more:{}})
     b=()=>peer.use('start',{id:order,named:{workOrders:[order]},more:{pick:s.pick}})
   }
 }
 const sent=await Promise.all((reverse?[b,a]:[a,b]).map(fn=>fn()))
 const state=await s.factOf(scenario==='approve'?'blueprints':'workOrders',id)
 t.diagnostic('Measured: '+JSON.stringify(['PAIR',scenario,reverse,sent.map(r=>r.isError?r.content[0].text:'ok').join('|'),state['title'],state['stage'],state['attempts'],!!state['approved']]))
 assert.ok(sent.some(r=>!r.isError))
 assert.ok(sent.some(r=>r.isError))
})
