import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Blueprint } from '../../../../../shared/index.ts'
import type { Sent } from '../answers.ts'
import { CRITERIA, factoryDesk, words } from '../testing/factoryDesk.ts'

type Data = Record<string, unknown>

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

probe('a link that the connection can not open', async t => {
  const d = await desk(t)
  const two = (await d.page('/requirements', { project: 'launch', title: 'Second', body: words('More.'), criteria: CRITERIA })).requirement
  for (const far of [d.requirement.id, 'rqm_gone']) {
    if (far === d.requirement.id) await d.save('patch', 'requirements', far, { project: 'later' })
    await d.save('patch', 'blueprints', d.blueprint.id, { requirements: [far, two.id] })
    await d.readAll([d.blueprint.id, two.id])
    say('agent approves', told(await d.approve()))
    const marks: Data = { [far]: 'x' }
    for (const id of [d.requirement.id, two.id, d.blueprint.id]) marks[id] = (await d.readOne(id))['mark']
    const answer = await d.c.visit(d.owner, 'POST', `/factory/blueprints/${d.blueprint.id}/approve`, { requestId: `look-${far}`, marks })
    say('the person approves', { status: answer.status, body: answer.body })
    say('agent removes the link', told(await d.near.use('save_record', { kind: 'blueprint', id: d.blueprint.id, revision: (await d.readOne(d.blueprint.id))['rev'], requirements: [two.id] })))
    await d.readAll([d.blueprint.id, two.id])
    say('agent approves then', told(await d.approve()))
  }
})
