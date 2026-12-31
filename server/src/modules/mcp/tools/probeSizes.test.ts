import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { deskOf, factOf, issue } from '../testing/office.ts'

type Data = Record<string, unknown>

async function studio(t: TestContext) {
  const desk = await deskOf(t)
  const { c, owner, place, put, records } = desk
  await put(place, [
    ['teams', 'crew', { name: 'Crew', key: 'OPS', access: 'open', members: ['mv'], joined: true }],
    ['teams', 'shop', { name: 'Shop', key: 'SHO', access: 'open', members: [], joined: false }],
    ['projects', 'fair', { name: 'Fair', team: 'crew', status: 'active', members: [] }],
    ['projects', 'stall', { name: 'Stall', team: 'shop', status: 'active', members: [] }],
    ['labels', 'email', { name: 'Email', color: '#000000' }],
    ['labels', 'brief', { name: 'Brief', color: '#000000' }],
    ['issues', 'OPS-1', issue('Desk', { description: 'Why', team: 'crew', project: 'launch', priority: 'none', assignee: null, parent: null })],
    ['issues', 'OPS-2', issue('Chair', { team: 'crew', project: 'fair' })],
    ['issues', 'QUI-1', issue('Shut', { team: 'quiet' })],
  ])
  const member = async () => {
    const joined = await c.join(owner, await c.person('Workshop'))
    await put(place, [['people', joined.person, { name: 'Linh Tran', role: 'Member' }]])
    return joined
  }
  const row = async (id = 'OPS-1') => (await records.get<string>(place, 'issues', id))
  const stored = async (id = 'OPS-1') => (await row(id))?.data ?? {}
  const revOf = async (id = 'OPS-1') => (await row(id))?.rev
  const lines = async (id = 'OPS-1') => (await records.list<string>(place, 'activity', { issue: id })).map(({ data }) => String(data?.['text']))
  const writes = async () => (await records.snapshot(place)).seq
  let n = 0
  const save = async (data: Data, from: Data = {}, id = 'OPS-1') => {
    const { body } = await c.visit(owner, 'POST', '/sync/mutations', { mutations: [{ mutationId: `page-${++n}`, op: 'patch', collection: 'issues', id, data, from }] })
    return (body as { results: { status: string }[] }).results[0]?.status
  }
  return { ...desk, member, row, stored, revOf, lines, writes, save }
}


const show = (name: string, value: unknown) => process.stdout.write(`PROBE ${name}: ${JSON.stringify(value)}\n`)

for (const size of [600, 1500, 3000]) test(`P-F a tree of ${size}`, async t => {
  const { owner, place, put, connect, records } = await studio(t)
  for (let from = 0; from < size; from += 500) await put(place, Array.from({ length: 500 }, (_, at) => ['issues', `OPS-${from + at + 10}`, issue(`Part ${from + at}`, { team: 'crew', parent: at + from < 10 ? 'OPS-1' : `OPS-${from + at}` })] as const).slice(0, size - from))
  const { use } = await connect(owner, { level: 'act' })
  const start = performance.now()
  const sent = await use('save_issue', { id: 'OPS-1', status: 'done' })
  show(`F ${size}`, { ms: Math.round(performance.now() - start), text: sent.content[0].text, done: (await records.list<string>(place, 'issues')).filter(({ data }) => data?.['status'] === 'done').length })
  assert.equal(factOf(sent)['finished'], size)
  assert.fail('Red on purpose, so that the lines above are printed')
})
