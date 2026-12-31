import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { deskOf, factOf, issue } from '../testing/office.ts'

type Data = Record<string, unknown>

const below = (title: string, more: Data) => issue(title, { team: 'crew', project: 'launch', parent: 'OPS-1', ...more })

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

test('P-A one answer for hidden and missing, for every field and with expected', async t => {
  const { owner, place, put, connect, member } = await studio(t)
  const linh = await member()
  await put(place, [['issues', 'QUI-2', issue('Zed', { team: 'quiet', description: 'Why', parent: 'OPS-1' })], ['issues', 'OPS-9', issue('Priv', { team: 'crew', importedPrivate: true })]])
  const narrow = await connect(owner, { level: 'act', projects: ['launch'] })
  const wide = await connect(linh, { level: 'act' })
  const givens: Data[] = [{ status: 'done' }, { expected: 1, status: 'done' }, { expected: 7, status: 'done' }, { title: 'X' }, { description: '' }, { project: null }, { project: 'fair' }, { parent: 'OPS-1' }, { parent: null }, { assignee: 'me' }, { assignee: 'nobody' }, { add_labels: ['email'] }, { add_labels: ['none'] }, { add_labels: ['email'], remove_labels: ['email'] }, { due: null }, { status: 'todo' }, { priority: 'none' }]
  const bad: unknown[] = []
  for (const [who, use, hidden] of [['narrow', narrow.use, ['OPS-2', 'QUI-1', 'QUI-2', 'OPS-9']], ['member', wide.use, ['QUI-1', 'QUI-2', 'OPS-9']]] as const) {
    for (const given of givens) {
      const none = (await use('save_issue', { id: 'OPS-999', ...given })).content[0].text
      for (const id of hidden) {
        const answer = (await use('save_issue', { id, ...given })).content[0].text
        if (answer !== none) bad.push([who, id, given, answer, none])
      }
    }
    for (const field of ['parent', 'project', 'assignee'] as const) {
      const [hid, gone] = field === 'parent' ? ['QUI-2', 'QUI-7'] : field === 'project' ? ['hidden', 'hiddem'] : ['acct_x', 'acct_y']
      const [a, b] = [await use('save_issue', { id: 'OPS-1', [field]: hid }), await use('save_issue', { id: 'OPS-1', [field]: gone })].map(sent => sent.content[0].text)
      const plain = (text = '') => text.replaceAll(/outside [0-9a-f]{16}/g, 'outside')
      if (plain(a).replaceAll(hid, '#') !== plain(b).replaceAll(gone, '#')) bad.push([who, field, a, b])
    }
  }
  show('A', bad)
  assert.deepEqual(bad, [])
})

