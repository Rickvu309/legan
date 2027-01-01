import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import type { Blueprint, SpecRevision } from '../../../../../shared/index.ts'
import type { Sent } from '../answers.ts'
import { CRITERIA, factoryDesk, words } from '../testing/factoryDesk.ts'

type Data = Record<string, unknown>

const LONG = Array.from({ length: 600 }, (_, n) => ({ id: `b${n}`, type: 'p', text: `Line ${n} of a long text, with words that take room.` }))
async function desk(t: TestContext, options: Parameters<typeof factoryDesk>[1] = {}, body: Data[] = words('Remind the client.')) {
  const d = await factoryDesk(t, options)
  const stored = async <T = Data>(collection: string, id: string) => {
    const row = await d.records.get<string>(d.place, collection, id)
    assert.ok(row?.data)
    return row.data as T
  }
  const { requirement } = await d.page('/requirements', { project: 'launch', title: 'Remind clients', body, criteria: CRITERIA })
  const { blueprint } = await d.page('/blueprints', { project: 'launch', title: 'Reminder job', body, requirements: [requirement.id] })
  const readAll = async (ids: readonly string[] = [requirement.id, blueprint.id], by = d.near) => {
    for (const id of ids) for (let from: string | undefined, more = true; more; more = !!from) from = (await d.readOne(id, from, by)).from
  }
  const approve = (more: Data = {}, by = d.near) => by.use('approve_blueprint', { id: blueprint.id, ...more })
  const approval = async () => (await stored<Blueprint>('blueprints', blueprint.id)).approved
  const byPage = async (status = 200) => {
    const marks: Data = {}
    for (const id of [...(await stored<Blueprint>('blueprints', blueprint.id)).requirements, blueprint.id]) marks[id] = (await d.readOne(id))['mark']
    return d.page(`/blueprints/${blueprint.id}/approve`, { marks }, status)
  }
  return { ...d, requirement, blueprint, stored, readAll, approve, approval, byPage }
}


const lines: string[] = []
const say = (name: string, value: unknown) => void lines.push(`REPORT ${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
const told = (sent: Sent) => `${sent.isError ? 'REFUSED' : 'OK'} ${sent.content[0].text.replaceAll('\n', ' / ')} ${JSON.stringify(sent.structuredContent ?? null)}`
const probe = (name: string, run: (t: TestContext) => Promise<void>) => test(name, async t => {
  lines.length = 0
  try {
    await run(t)
  } catch (error) {
    say(`${name} THREW`, String(error instanceof Error ? error.stack : error).slice(0, 900))
  }
  assert.fail(`\n${lines.join('\n')}\nEND`)
})

probe('two calls', async t => {
  const d = await desk(t)
  await d.readAll()
  const both = await Promise.all([d.approve(), d.approve()])
  for (const one of both) say('two ids', told(one))
  await d.save('patch', 'blueprints', d.blueprint.id, { title: 'Next' })
  await d.readAll()
  for (const one of await Promise.all([d.approve({ request_id: 'one' }), d.approve({ request_id: 'one' })])) say('one id', told(one))
  say('one id again', told(await d.approve({ request_id: 'one' })))
  say('approval', await d.approval())
})

probe('ends during', async t => {
  const d = await desk(t)
  await d.readAll()
  d.halfway.reached = async () => d.turn(false)
  say('factory off', told(await d.approve()))
  say('approval', await d.approval())
  await d.turn(true)
  d.halfway.reached = async () => d.near.narrow({ projects: ['later'] })
  say('projects moved', told(await d.approve()))
  say('approval', await d.approval())
  await d.near.narrow({ projects: ['launch'] })
  d.halfway.reached = async () => { await d.near.end() }
  say('ended', told(await d.approve()))
  say('approval', await d.approval())
})

probe('between check and write', async t => {
  const outside = AsyncLocalStorage.snapshot()
  let after: (() => Promise<void>) | null = null
  const d = await desk(t, { through: parts => ({ ...parts, served: { ...parts.served, async wasWholeTextWithThisMarkSentTo(...asked) {
    const was = await parts.served.wasWholeTextWithThisMarkSentTo(...asked)
    const change = after
    after = null
    if (change) await outside(change)
    return was
  } } }) })
  const two = (await d.page('/requirements', { project: 'launch', title: 'Second', body: words('More.'), criteria: CRITERIA })).requirement
  const at = '2026-12-10T08:00:00.000Z'
  const cases: [string, string, string, Data, Data][] = [
    ['requirement archived', 'requirements', d.requirement.id, { archivedAt: at }, { archivedAt: null }],
    ['requirement moved away', 'requirements', d.requirement.id, { project: 'later' }, { project: 'launch' }],
    ['requirement moved away and archived', 'requirements', d.requirement.id, { project: 'later', archivedAt: at }, { project: 'launch', archivedAt: null }],
    ['blueprint moved away', 'blueprints', d.blueprint.id, { project: 'later' }, { project: 'launch' }],
    ['blueprint archived', 'blueprints', d.blueprint.id, { archivedAt: at }, { archivedAt: null }],
    ['link added', 'blueprints', d.blueprint.id, { requirements: [d.requirement.id, two.id] }, { requirements: [d.requirement.id] }],
    ['link replaced', 'blueprints', d.blueprint.id, { requirements: [two.id] }, { requirements: [d.requirement.id] }],
    ['link removed', 'blueprints', d.blueprint.id, { requirements: [] }, { requirements: [d.requirement.id] }],
  ]
  await d.readAll([d.requirement.id, d.blueprint.id, two.id])
  for (const [name, collection, id, data, back] of cases) {
    after = async () => d.save('patch', collection, id, data)
    say(name, told(await d.approve()))
    say(`${name} approval`, await d.approval())
    await d.save('patch', collection, id, back)
  }
  const both = async () => {
    await d.save('patch', 'requirements', d.requirement.id, { project: 'later' })
    await d.save('patch', 'blueprints', d.blueprint.id, { project: 'later' })
  }
  after = both
  say('both moved away', told(await d.approve()))
  say('both moved away approval', await d.approval())
})

probe('back to a text that was read', async t => {
  const d = await desk(t)
  await d.readAll()
  await d.save('patch', 'blueprints', d.blueprint.id, { title: 'B' })
  await d.readAll()
  d.halfway.reached = async () => d.save('patch', 'blueprints', d.blueprint.id, { title: 'Reminder job' })
  say('changed in the call to a text read before', told(await d.approve()))
})

probe('person after agent', async t => {
  const d = await desk(t)
  const step = 'Mark the seventh invoice as paid, then run the job by hand.'
  await d.near.use('save_record', { kind: 'blueprint', id: d.blueprint.id, revision: (await d.readOne(d.blueprint.id))['rev'], text: step })
  await d.page('/test-cases', { project: 'launch', title: 'The seventh invoice', preconditions: '', steps: [{ id: 's1', action: step, expected: '' }], requirement: null, criterion: null })
  const order = () => d.near.use('save_record', { kind: 'work_order', project: 'launch', title: 'Build it', blueprint: d.blueprint.id, text: step })
  d.c.clock.advance(1_000)
  await d.readAll()
  say('agent approves', told(await d.approve()))
  d.c.clock.advance(1_000)
  await d.byPage()
  say('person approves the same text', await d.approval())
  say('order', told(await order()))
  await d.save('patch', 'blueprints', d.blueprint.id, { title: 'By a person' })
  d.c.clock.advance(1_000)
  await d.byPage()
  say('person approves the next', await d.approval())
  say('order', told(await order()))
  await d.save('patch', 'blueprints', d.blueprint.id, { title: 'By the agent' })
  d.c.clock.advance(1_000)
  await d.readAll()
  say('agent approves the third', told(await d.approve()))
  say('order', told(await order()))
  const kept = await d.stored<SpecRevision>('factoryRevisions', `${d.blueprint.id}:1`)
  say('first revision', { by: kept.by, agent: kept.agent, approved: kept.approved })
})

probe('repeat', async t => {
  const d = await desk(t)
  await d.readAll()
  const given = { request_id: 'x' }
  say('first', told(await d.approve(given)))
  await d.save('patch', 'requirements', d.requirement.id, { title: 'Edited after' })
  say('requirement edited', told(await d.approve(given)))
  await d.save('patch', 'requirements', d.requirement.id, { project: 'later' })
  say('requirement hidden', told(await d.approve(given)))
  await d.save('patch', 'requirements', d.requirement.id, { project: 'launch' })
  await d.save('patch', 'blueprints', d.blueprint.id, { archivedAt: '2026-12-10T08:00:00.000Z' })
  say('archived', told(await d.approve(given)))
  say('read archived', await d.readOne(d.blueprint.id))
  say('other', told(await d.approve({ ...given, id: 'BP-1' })))
  await d.save('patch', 'blueprints', d.blueprint.id, { project: 'later' })
  say('hidden', told(await d.approve(given)))
})

probe('cut off page', async t => {
  const d = await desk(t, {}, LONG)
  await d.readAll([d.requirement.id])
  const { from } = await d.readOne(d.blueprint.id, undefined, d.near)
  await d.save('patch', 'blueprints', d.blueprint.id, { title: 'Moved' })
  const rest = await d.readOne(d.blueprint.id, from, d.near)
  say('rest of another version', JSON.stringify(rest).slice(0, 200))
  for (let next = from as string | undefined, n = 0; next && n < 20; n++) next = (await d.readOne(d.blueprint.id, next.replace(/^\d+/, String((rest['rev'] as number | undefined) ?? 99)), d.near)).from
  const last = (await d.readOne(d.blueprint.id))['rev']
  for (let next = from ? from.replace(/^\d+/, String(last)) : undefined, n = 0; next && n < 20; n++) next = (await d.readOne(d.blueprint.id, next, d.near)).from
  say('only the tail of the new version', told(await d.approve()))
})

probe('what the markdown drops', async t => {
  const d = await desk(t, {}, [
    { id: 'c', type: 'callout', tone: 'danger', title: 'CALLTITLE', text: 'calltext' }, { id: 'k', type: 'code', lang: 'CODELANG', caption: 'CODECAP', text: 'codetext' },
    { id: 'h', type: 'check', checked: true, done: true, text: 'checktext' }, { id: 'l', type: 'p', text: '<a href="https://example.com/HREF">linktext</a> <!-- COMMENT --> zero\u200bwidth' }, { id: 't', type: 'table', rows: [['cellone', 'celltwo']], caption: 'TABLECAP' },
    { id: 'p', type: 'picture', file: 'file_x', alt: 'ALTWORDS', width: 10, height: 10, caption: 'PICCAP' },
  ])
  say('told', await d.readOne(d.blueprint.id, undefined, d.near))
  await d.readAll()
  say('approve', told(await d.approve()))
})

probe('time of fifty', async t => {
  const d = await desk(t)
  const ids: string[] = []
  for (let n = 0; n < 50; n++) ids.push((await d.page('/requirements', { project: 'launch', title: `Requirement ${n}`, body: words('Words.'), criteria: CRITERIA })).requirement.id)
  await d.save('patch', 'blueprints', d.blueprint.id, { requirements: ids })
  await d.readAll([d.blueprint.id, ...ids])
  const started = performance.now()
  const sent = await d.approve()
  say('fifty', `${Math.round(performance.now() - started)} ms, ${sent.content[0].text.length} characters, ${sent.isError}`)
})
