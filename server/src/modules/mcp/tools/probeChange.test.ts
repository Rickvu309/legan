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
      if (a?.replaceAll(hid, '#') !== b?.replaceAll(gone, '#')) bad.push([who, field, a, b])
    }
  }
  show('A', bad)
  assert.deepEqual(bad, [])
})

test('P-B the number of open issues left below', async t => {
  const { owner, place, put, connect, stored } = await studio(t)
  await put(place, [
    ['issues', 'OPS-3', below('H', { project: 'fair' })],
    ['issues', 'OPS-4', below('H1', { project: 'fair', parent: 'OPS-3' })], ['issues', 'OPS-5', below('H2', { project: 'fair', parent: 'OPS-3' })], ['issues', 'OPS-6', below('H3', { project: 'fair', parent: 'OPS-4' })],
    ['issues', 'OPS-7', below('In', { parent: 'OPS-3' })],
  ])
  const { use } = await connect(owner, { level: 'act', projects: ['launch'] })
  const sent = await use('save_issue', { id: 'OPS-1', status: 'done' })
  show('B', { text: sent.content[0].text, facts: factOf(sent), inScope: (await stored('OPS-7'))['status'] })
  assert.equal(factOf(sent)['left'], 4)
})

test('P-C clearing the description of an issue with a permission for the web', async t => {
  const { owner, records, connect, stored, revOf, patch, place } = await studio(t)
  await patch(place, 'issues', 'OPS-1', { outside: true })
  await records.allowWeb(owner, 'OPS-1', { requestId: 'allow', allowed: true })
  assert.ok((await stored())['web'])
  const { use } = await connect(owner, { level: 'act' })
  factOf(await use('save_issue', { id: 'OPS-1', description: '', expected: await revOf() }))
  const { web, outside, agentWords, description } = await stored()
  show('C', { web, outside, agentWords, description })
  assert.equal(web, null)
})

test('P-D the order of the lines of one call, as the page sorts them', async t => {
  const { owner, records, place, connect } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  factOf(await use('save_issue', { id: 'OPS-1', status: 'in-review', priority: 'high', assignee: 'me', add_labels: ['email', 'brief'], project: 'fair', due: '2027-02-03' }))
  const rows = (await records.list<string>(place, 'activity', { issue: 'OPS-1' })).map(({ id, data }) => ({ id, at: String(data?.['at']), text: String(data?.['text']) }))
  const sorted = rows.toSorted((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).map(({ text }) => text)
  show('D', { sorted, times: new Set(rows.map(({ at }) => at)).size })
  assert.deepEqual(sorted, ['changed status to In Review', 'set priority to High', 'assigned OPS-1 to Ann', 'added the label Email', 'added the label Brief', 'moved OPS-1 to Fair', 'set the due date to Feb 3'])
})

test('P-I done on a tree while people and agents change parts of it, both ways round', async t => {
  const { owner, place, put, connect, save, stored } = await studio(t)
  await put(place, Array.from({ length: 60 }, (_, at) => ['issues', `OPS-${at + 10}`, issue(`P${at}`, { team: 'crew', description: 'Old', parent: at ? `OPS-${at + 9}` : 'OPS-1' })] as const))
  const agents = await Promise.all([0, 1, 2].map(() => connect(owner, { level: 'act' })))
  const [a, b, c] = agents
  const all = await Promise.all([
    a!.use('save_issue', { id: 'OPS-1', status: 'done' }), b!.use('save_issue', { id: 'OPS-40', status: 'done' }), c!.use('save_issue', { id: 'OPS-10', status: 'done' }),
    b!.use('save_issue', { id: 'OPS-20', priority: 'high' }), c!.use('save_issue', { id: 'OPS-30', parent: null }),
    ...Array.from({ length: 10 }, (_, at) => save({ description: `Typed ${at}` }, { description: 'Old' }, `OPS-${at + 50}`)),
  ])
  const errors = all.filter(one => (typeof one === 'string' ? one !== 'applied' : one?.isError))
  const states = await Promise.all(Array.from({ length: 60 }, async (_, at) => stored(`OPS-${at + 10}`)))
  show('I', { errors, open: states.filter(one => one['status'] !== 'done').length, typed: states.filter(one => String(one['description']).startsWith('Typed')).length })
  assert.deepEqual([errors, states.filter(one => String(one['description']).startsWith('Typed')).length], [[], 10])
})

test('P-J the same call twice at the same moment, and later after a person changed it back', async t => {
  const { owner, connect, save, stored, lines } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const given = { id: 'OPS-1', title: 'Table', status: 'done', expected: 1, request_id: 'same' }
  const both = await Promise.all([use('save_issue', given), use('save_issue', given), use('save_issue', given)])
  show('J', both.map(sent => sent.content[0].text))
  assert.equal(await save({ status: 'todo', title: 'Mine' }, { title: 'Table' }), 'applied')
  factOf(await use('save_issue', given))
  assert.deepEqual([(await stored())['title'], (await stored())['status'], (await lines()).length], ['Mine', 'todo', 1])
  assert.equal((await use('save_issue', { ...given, title: 'Other' })).isError, true)
})

test('P-M a label that is gone, a hidden parent that is replaced, a loop through a hidden issue', async t => {
  const { owner, place, put, patch, connect, stored, drop, row } = await studio(t)
  await patch(place, 'issues', 'OPS-1', { labels: ['email', 'ghost'] })
  await put(place, [['issues', 'OPS-5', below('Kid', { parent: 'OPS-2' })], ['issues', 'OPS-6', below('HidMid', { project: 'fair', parent: 'OPS-1' })], ['issues', 'OPS-7', below('Low', { parent: 'OPS-6' })]])
  const { use } = await connect(owner, { level: 'act', projects: ['launch'] })
  show('M ghost', (await use('save_issue', { id: 'OPS-1', remove_labels: ['ghost'] })).content[0].text)
  show('M hidden parent replaced', (await use('save_issue', { id: 'OPS-5', parent: 'OPS-1' })).content[0].text)
  show('M loop', (await use('save_issue', { id: 'OPS-1', parent: 'OPS-7' })).content[0].text)
  show('M null', (await use('save_issue', { id: 'OPS-7', parent: null })).content[0].text)
  show('M null and status', (await use('save_issue', { id: 'OPS-7', parent: null, status: 'todo', priority: 'low' })).content[0].text)
  assert.equal((await stored('OPS-7'))['parent'], 'OPS-6')
  await drop(place, 'issues', 'OPS-2')
  show('M stored', (await row('OPS-5'))?.data?.['parent'])
})

test('P-N archived team, private child, due without a date, large text, and who may be assigned', async t => {
  const { owner, place, put, patch, connect, member, stored, revOf } = await studio(t)
  const linh = await member()
  await put(place, [
    ['teams', 'gone', { name: 'Gone', key: 'GON', access: 'open', members: ['mv'], archived: true }],
    ['issues', 'GON-1', issue('Old', { team: 'gone', parent: 'OPS-1' })], ['issues', 'OPS-8', issue('Priv', { team: 'crew', importedPrivate: true, parent: 'OPS-1' })],
    ['issues', 'OPS-20', issue('Due', { team: 'crew', due: 'Feb 3', dueSort: 34 })],
    ['issues', 'QUI-3', issue('Q', { team: 'quiet' })],
  ])
  const { use } = await connect(owner, { level: 'act' })
  show('N due', factOf(await use('save_issue', { id: 'OPS-20', due: null })))
  assert.equal((await stored('OPS-20'))['due'], null)
  const [real, none] = [await use('save_issue', { id: 'QUI-3', assignee: linh.person }), await use('save_issue', { id: 'QUI-3', assignee: 'acct_none' })].map(sent => sent.content[0].text)
  show('N assignee', [real, none])
  show('N large', (await use('save_issue', { id: 'OPS-20', description: 'q'.repeat(1_100_000) })).content[0].text)
  assert.equal(await revOf('OPS-20'), 2)
  show('N done', (await use('save_issue', { id: 'OPS-1', status: 'done' })).content[0].text)
  show('N children', [(await stored('GON-1'))['status'], (await stored('OPS-8'))['status']])
  await patch(place, 'issues', 'QUI-3', { assignee: 'mv' })
})
