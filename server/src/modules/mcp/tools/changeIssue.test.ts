import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Sent } from '../answers.ts'
import { MISSING } from '../scope.ts'
import { deskOf, factOf, issue, partsOf, readsOf } from '../testing/office.ts'

type Data = Record<string, unknown>

const DUE = { due: 'Feb 3', dueFull: 'Feb 3', dueSort: 34, dueDate: '2027-02-03' }

const said = (sent: Sent) => {
  assert.equal(sent.isError, true, sent.content[0].text)
  return sent.content[0].text
}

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
  const lines = async (id = 'OPS-1') => (await records.list<string>(place, 'activity', { issue: id })).toSorted((one, other) => String(one.data?.['at']).localeCompare(String(other.data?.['at'])) || one.id.localeCompare(other.id)).map(({ data }) => String(data?.['text']))
  const writes = async () => (await records.snapshot(place)).seq
  let n = 0
  const save = async (data: Data, from: Data = {}, id = 'OPS-1') => {
    const { body } = await c.visit(owner, 'POST', '/sync/mutations', { mutations: [{ mutationId: `page-${++n}`, op: 'patch', collection: 'issues', id, data, from }] })
    return (body as { results: { status: string }[] }).results[0]?.status
  }
  return { ...desk, member, row, stored, revOf, lines, writes, save }
}

test('each field that is given changes, the rest stays, and the history has a signed line for it', async t => {
  const { owner, place, records, connect, member, stored, lines } = await studio(t)
  const { person } = await member()
  const { id: agent, use } = await connect(owner, { level: 'act' })
  const before = await stored()
  const given = { status: 'in-review', priority: 'high', assignee: 'linh tran', add_labels: ['Email', 'brief', 'email'], project: 'Fair', due: '2027-02-03', parent: 'OPS-2' }
  const sent = await use('save_issue', { id: 'OPS-1', ...given })
  assert.deepEqual(factOf(sent), { id: 'OPS-1', rev: 2, title: 'Desk', status: 'in-review', team: 'crew', project: 'fair', parent: 'OPS-2', assignee: person, outside: false, change: 'changed', finished: 0, left: 0 })
  assert.match(sent.content[0].text, /^OPS-1 changed \| in-review \| team crew \| project fair \| parent OPS-2 \| assignee acct_\w+ \| revision 2\nDesk$/)
  const { changedAt, ...now } = await stored()
  assert.equal(typeof changedAt, 'string')
  assert.deepEqual({ ...now, dueSort: DUE.dueSort }, { ...before, status: 'in-review', priority: 'high', assignee: person, labels: ['email', 'brief'], project: 'fair', parent: 'OPS-2', ...DUE, due: now['due'], dueFull: now['dueFull'] })
  assert.deepEqual(await lines(), [
    'changed status to In Review', 'set priority to High', 'assigned OPS-1 to Linh Tran', 'added the label Email', 'added the label Brief', 'moved OPS-1 to Fair', `set the due date to ${String(now['due'])}`,
  ])
  for (const { data } of await records.list<string>(place, 'activity')) assert.deepEqual([data?.['who'], data?.['kind'], data?.['agent']], ['mv', 'event', { id: agent, name: 'Stand-in' }])
  assert.equal((await use('save_issue', { id: 'OPS-1', assignee: null, project: null, due: null, parent: null, priority: 'none', remove_labels: ['email'] })).isError, undefined)
  const { assignee, project, dueDate, parent, priority, labels } = await stored()
  assert.deepEqual({ assignee, project, dueDate, parent, priority, labels }, { assignee: null, project: null, dueDate: null, parent: null, priority: 'none', labels: ['brief'] })
  await use('save_issue', { id: 'OPS-1', assignee: 'me' })
  assert.equal((await stored())['assignee'], 'mv')
})

test('new text marks the issue as outside text and ends the permission to use the web, and a new status or priority does neither', async t => {
  const { owner, records, connect, stored, revOf } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const plain = { status: 'in-progress', priority: 'low', due: '2027-02-03', add_labels: ['email'], assignee: 'me' }
  assert.equal(factOf(await use('save_issue', { id: 'OPS-1', ...plain }))['outside'], false)
  assert.equal((await stored())['outside'], undefined)
  const sent = await use('save_issue', { id: 'OPS-1', description: '# How\n\n- one\n', expected: await revOf() })
  assert.equal(factOf(sent)['outside'], true)
  assert.match(sent.content[0].text, /\n<<outside (\w+)>> Desk <<end of outside \1>>$/)
  await records.allowWeb(owner, 'OPS-1', { requestId: 'allow', allowed: true })
  const { web } = await stored()
  assert.ok(web)
  await use('save_issue', { id: 'OPS-1', status: 'todo', priority: 'high', due: null, remove_labels: ['email'], assignee: null })
  assert.deepEqual([(await stored())['status'], (await stored())['web']], ['todo', web])
  await use('save_issue', { id: 'OPS-1', title: 'Table', expected: await revOf() })
  const now = await stored()
  assert.deepEqual([now['title'], now['description'], now['outside'], now['web'], typeof now['agentWords']], ['Table', '# How\n\n- one', true, null, 'string'])
  assert.deepEqual(partsOf(await use('read', { ids: ['OPS-1'] }), 'description').map(part => [part.text, part.outside]), [['# How\n\n- one', true]])
})

test('done finishes the open issues below, leaves canceled ones, and only counts the ones that the connection can’t open', async t => {
  const { c, owner, place, put, connect, stored, lines, revOf } = await studio(t)
  await put(place, [
    ['issues', 'OPS-3', below('Legs', {})], ['issues', 'OPS-4', below('Screws', { parent: 'OPS-3', status: 'triage' })],
    ['issues', 'OPS-5', below('Paint', { status: 'canceled' })], ['issues', 'OPS-6', below('Saffron', { project: 'fair' })],
    ['issues', 'OPS-7', below('Turmeric', { parent: 'OPS-6' })], ['issues', 'OPS-8', below('Cumin', { importedPrivate: true, project: null })],
    ['issues', 'OPS-9', below('Nutmeg', { parent: 'OPS-7', project: 'fair' })], ['issues', 'OPS-10', below('Clove', { parent: 'OPS-5' })], ['issues', 'OPS-11', below('Anise', { parent: 'OPS-6', status: 'done' })],
  ])
  const { use } = await connect(owner, { level: 'act', projects: ['launch'] })
  const canceled = await stored('OPS-5')
  const sent = await use('save_issue', { id: 'OPS-1', status: 'done', request_id: 'a' })
  const { change, finished, left } = factOf(sent)
  assert.deepEqual({ change, finished, left }, { change: 'changed', finished: 2, left: 5 })
  assert.match(sent.content[0].text, /that are done now too: 2\.\nOpen issues under it that were not finished and stay open: 5\. They, or an issue above them, are closed to this connection or already done or canceled\.$/)
  assert.doesNotMatch(JSON.stringify(sent), /OPS-([6-9]|1[01])|Saffron|Turmeric|Cumin|Nutmeg|Clove|Anise|fair/i)
  for (const id of ['OPS-1', 'OPS-3', 'OPS-4']) {
    const { status, finishedAt } = await stored(id)
    assert.deepEqual([status, typeof finishedAt, await lines(id)], ['done', 'string', [`marked ${id} as Done`]])
  }
  assert.deepEqual(await stored('OPS-5'), canceled)
  for (const id of ['OPS-6', 'OPS-7', 'OPS-8', 'OPS-9', 'OPS-10']) assert.deepEqual([(await stored(id))['status'], await revOf(id), await lines(id)], ['todo', 1, []])
  const { rows: [logged] } = await c.db.query<{ outcome: { records: unknown } }>("select outcome from mcp_actions where request_id = 'a'")
  assert.deepEqual(logged?.outcome.records, ['OPS-1', 'OPS-3', 'OPS-4'].map(id => ({ kind: 'issue', id, before: 1, after: 2 })))
  assert.equal((await use('save_issue', { id: 'OPS-1', status: 'todo' })).isError, undefined)
  assert.ok(!(await stored())['finishedAt'])
  assert.equal((await stored('OPS-3'))['status'], 'done')
})

test('a connection to all projects tells a member nothing about open issues below in a team that is closed to them', async t => {
  const { place, put, connect, member, stored } = await studio(t)
  const linh = await member()
  await put(place, [['issues', 'QUI-2', issue('Hidden', { team: 'quiet', parent: 'OPS-1' })], ['issues', 'OPS-3', issue('Legs', { team: 'crew', parent: 'OPS-1' })], ['issues', 'QUI-3', issue('Deep', { team: 'quiet', parent: 'QUI-2' })], ['issues', 'OPS-4', issue('Seen', { team: 'crew', parent: 'QUI-2' })]])
  const { use } = await connect(linh, { level: 'act' })
  const { finished, left } = factOf(await use('save_issue', { id: 'OPS-1', status: 'done' }))
  assert.deepEqual([finished, left, (await stored('OPS-3'))['status'], (await stored('QUI-2'))['status']], [1, 1, 'done', 'todo'])
  for (const id of ['QUI-1', 'QUI-9']) assert.equal(said(await use('save_issue', { id, status: 'done' })), MISSING)
  assert.equal(said(await use('save_issue', { id: 'OPS-1', project: 'hidden' })), 'There is no project “hidden” here, or this connection can’t open it. Projects: fair Fair, launch Launch')
})

test('with another revision nothing is written, and the answer names the fields that changed and the present revision, never their text', async t => {
  const { owner, connect, save, stored, writes } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  assert.equal(await save({ description: 'Saffron' }, { description: 'Why' }), 'applied')
  assert.equal(await save({ due: 'Feb 3', dueFull: 'Feb 3', dueSort: 34, dueDate: '2027-02-03', status: 'in-progress' }), 'applied')
  const [before, count] = [await stored(), await writes()]
  assert.equal(said(await use('save_issue', { id: 'OPS-1', priority: 'high', expected: 1 })), 'This issue is at revision 3 now, so nothing was changed. Since revision 1 these fields changed: description, due, status. Read it again, then call again with expected 3.')
  assert.match(said(await use('save_issue', { id: 'OPS-1', priority: 'high', expected: 9 })), /never had revision 9\. It is at revision 3 now/)
  assert.deepEqual([await stored(), await writes()], [before, count])
  assert.equal(factOf(await use('save_issue', { id: 'OPS-1', priority: 'high', expected: 3 }))['rev'], 4)
})

test('two agents change two fields at the same moment and both stay, and of two on one field with expected only one is written', async t => {
  const { owner, connect, stored, lines } = await studio(t)
  const [one, other] = [await connect(owner, { level: 'act' }), await connect(owner, { level: 'act' })]
  for (const sent of await Promise.all([one.use('save_issue', { id: 'OPS-1', status: 'in-review' }), other.use('save_issue', { id: 'OPS-1', priority: 'urgent' })])) assert.equal(sent.isError, undefined)
  assert.deepEqual([(await stored())['status'], (await stored())['priority']], ['in-review', 'urgent'])
  const both = await Promise.all([one.use('save_issue', { id: 'OPS-1', status: 'todo', expected: 3 }), other.use('save_issue', { id: 'OPS-1', status: 'canceled', expected: 3 })])
  const [won, lost] = both.toSorted((a, b) => Number(!!a.isError) - Number(!!b.isError))
  assert.ok(won && lost)
  assert.equal((await stored())['status'], factOf(won)['status'])
  assert.match(said(lost), /at revision 4 now, .*changed: status\./)
  assert.equal((await lines()).length, 3)
})

test('what a person types while an agent changes something else stays, whichever is saved first', async t => {
  const { owner, connect, save, stored } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  readsOf(await use('read', { ids: ['OPS-1'] }))
  assert.equal(await save({ description: 'Typed before' }, { description: 'Why' }), 'applied')
  assert.equal((await use('save_issue', { id: 'OPS-1', status: 'done' })).isError, undefined)
  assert.equal(await save({ description: 'Typed after' }, { description: 'Typed before' }), 'applied')
  assert.deepEqual([(await stored())['description'], (await stored())['status']], ['Typed after', 'done'])
  const [status, sent] = await Promise.all([save({ description: 'Typed meanwhile' }, { description: 'Typed after' }), use('save_issue', { id: 'OPS-1', status: 'todo' })])
  assert.deepEqual([status, sent.isError, (await stored())['description'], (await stored())['status']], ['applied', undefined, 'Typed meanwhile', 'todo'])
})

test('text that is there is only replaced with the revision that was read, and a description on an empty one needs none', async t => {
  const { owner, connect, save, stored, writes } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const before = await writes()
  for (const given of [{ title: 'Table' }, { description: 'Other' }, { description: '' }]) assert.match(said(await use('save_issue', { id: 'OPS-1', status: 'done', ...given })), /give the revision that you read as expected/)
  assert.equal(await writes(), before)
  assert.equal(await save({ description: 'Typed' }, { description: 'Why' }), 'applied')
  assert.match(said(await use('save_issue', { id: 'OPS-1', description: 'Other', expected: 1 })), /changed: description\./)
  assert.equal((await stored())['description'], 'Typed')
  assert.equal(factOf(await use('save_issue', { id: 'OPS-1', title: 'Table', description: 'Other', expected: 2 }))['title'], 'Table')
  assert.equal(factOf(await use('save_issue', { id: 'OPS-2', description: 'First words' }))['change'], 'changed')
})

test('a parent that would make a loop is refused, and one that the connection can’t open reads as missing', async t => {
  const { owner, place, put, connect, stored, writes } = await studio(t)
  await put(place, [['issues', 'OPS-3', issue('Legs', { team: 'crew', project: 'launch', parent: 'OPS-1' })], ['issues', 'OPS-4', issue('Screws', { team: 'crew', project: 'launch', parent: 'OPS-3' })]])
  const { use } = await connect(owner, { level: 'act', projects: ['launch'] })
  const before = await writes()
  for (const parent of ['OPS-1', 'OPS-3', 'OPS-4']) assert.match(said(await use('save_issue', { id: 'OPS-1', parent })), /itself or stands somewhere under it/, parent)
  for (const parent of ['OPS-2', 'QUI-1', 'OPS-99']) assert.equal(said(await use('save_issue', { id: 'OPS-1', parent })), `There is no parent “${parent}” here, or this connection can’t open it.`)
  assert.equal(await writes(), before)
  assert.equal(factOf(await use('save_issue', { id: 'OPS-4', parent: 'OPS-1' }))['parent'], 'OPS-1')
  await put(place, [['issues', 'OPS-5', issue('Paint', { team: 'crew', project: 'launch', parent: 'OPS-2' })]])
  const { change, parent } = factOf(await use('save_issue', { id: 'OPS-5', parent: null }))
  assert.deepEqual([change, parent, (await stored('OPS-5'))['parent']], ['unchanged', null, 'OPS-2'])
})

test('two agents that put three issues under each other at the same moment never close the loop', async t => {
  const { owner, place, put, connect, stored } = await studio(t)
  await put(place, ['OPS-3', 'OPS-4', 'OPS-5'].map(id => ['issues', id, issue(id, { team: 'crew', parent: null })] as const))
  const [one, other] = [await connect(owner, { level: 'act' }), await connect(owner, { level: 'act' })]
  const sent = await Promise.all([one.use('save_issue', { id: 'OPS-3', parent: 'OPS-4' }), other.use('save_issue', { id: 'OPS-4', parent: 'OPS-5' }), one.use('save_issue', { id: 'OPS-5', parent: 'OPS-3' })])
  const refused = sent.filter(({ isError }) => isError)
  assert.equal(refused.length, 1)
  assert.match(refused.map(said).join(), /itself or stands somewhere under it/)
  assert.equal((await Promise.all(['OPS-3', 'OPS-4', 'OPS-5'].map(async id => (await stored(id))['parent']))).filter(Boolean).length, 2)
})

test('a call that changes nothing writes nothing and says so', async t => {
  const { owner, place, patch, connect, writes, stored } = await studio(t)
  await patch(place, 'issues', 'OPS-1', { ...DUE, assignee: 'mv', labels: ['email'], priority: 'high', parent: 'OPS-2' })
  const { use } = await connect(owner, { level: 'act' })
  const [before, count] = [await stored(), await writes()]
  const sent = await use('save_issue', { id: 'OPS-1', title: ' Desk ', description: 'Why', status: 'todo', priority: 'high', assignee: 'me', add_labels: ['email'], remove_labels: ['brief'], project: 'launch', parent: 'OPS-2', due: '2027-02-03' })
  const { rev, change } = factOf(sent)
  assert.deepEqual([rev, change], [2, 'unchanged'])
  assert.match(sent.content[0].text, /^OPS-1 unchanged \|.*\nDesk\nThe issue already was like this, so nothing changed\.$/)
  assert.deepEqual([await stored(), await writes()], [before, count])
})

test('an issue can’t leave the projects of its connection, nor go to a project of another team', async t => {
  const { owner, connect, writes, stored } = await studio(t)
  const [narrow, wide] = [await connect(owner, { level: 'act', projects: ['launch'] }), await connect(owner, { level: 'act' })]
  const before = await writes()
  assert.equal(said(await narrow.use('save_issue', { id: 'OPS-1', project: null })), 'This connection only reaches some projects, so the issue has to stay in one of them.')
  for (const project of ['fair', 'Fair', 'hidden', 'nowhere']) assert.equal(said(await narrow.use('save_issue', { id: 'OPS-1', project })), `There is no project “${project}” here, or this connection can’t open it. Projects: launch Launch`)
  for (const id of ['OPS-2', 'OPS-99']) assert.equal(said(await narrow.use('save_issue', { id, status: 'done' })), MISSING)
  assert.match(said(await wide.use('save_issue', { id: 'OPS-1', project: 'stall' })), /^There is no project “stall” here/)
  assert.match(said(await wide.use('save_issue', { id: 'OPS-1', team: 'shop' })), /stays in its team/)
  assert.equal(await writes(), before)
  assert.equal((await wide.use('save_issue', { id: 'OPS-1', project: 'fair' })).isError, undefined)
  assert.equal((await stored())['project'], 'fair')
  assert.equal(said(await narrow.use('save_issue', { id: 'OPS-1', status: 'done' })), MISSING)
})

test('a connection that may only suggest is told to comment, in the same words for an issue that is not there', async t => {
  const { owner, connect, writes } = await studio(t)
  const { use } = await connect(owner, { level: 'suggest' })
  const before = await writes()
  for (const id of ['OPS-1', 'QUI-1', 'OPS-99']) assert.equal(said(await use('save_issue', { id, status: 'done' })), 'This connection may only suggest, so it can’t change an issue. Use comment to write on the issue what should change.')
  assert.equal(await writes(), before)
})

test('fields that belong to a new issue or to one that is there are refused on the other, with nothing written', async t => {
  const { owner, connect, queriesOf, writes } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const before = await writes()
  for (const [given, words] of [
    [{ id: 'OPS-1' }, /at least one field/], [{ id: 'OPS-1', expected: 1 }, /at least one field/], [{ id: 'OPS-1', labels: ['email'] }, /add_labels or remove_labels/],
    [{ id: 'OPS-1', add_labels: ['email'], remove_labels: ['Email'] }, /in one of the two/], [{ id: 'OPS-1', add_labels: ['nowhere'] }, /^There is no label “nowhere” here/],
    [{ title: 'Plan', add_labels: ['email'] }, /give its id/], [{ title: 'Plan', expected: 1 }, /give its id/], [{ status: 'todo' }, /^title: Give the issue a title/], [{ title: 'Plan', status: 'done' }, /^status: /],
    [{ id: 'OPS-1', title: '\u200b' }, /^title: /], [{ id: 'OPS-1', status: 'duplicate' }, /^status: /],
  ] as const) assert.match(said(await use('save_issue', given)), words, JSON.stringify(given))
  assert.equal(await writes(), before)
  const none = await queriesOf(() => use('nothing'))
  const long = 'q'.repeat(201)
  for (const given of [{ id: long, status: 'done' }, { id: 'OPS-1', parent: long }, { id: 'OPS-1', project: long }, { id: 'OPS-1', assignee: long }, { id: 'OPS-1', add_labels: [long] }, { id: 'OPS-1', remove_labels: Array(51).fill('email') }]) {
    assert.equal(await queriesOf(async () => { said(await use('save_issue', given)) }), none)
  }
})

test('a change that is sent again is made once, and tells how the issue is now and that somebody changed it since', async t => {
  const { owner, place, connect, save, stored, lines, drop } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const given = { id: 'OPS-1', status: 'in-review', expected: 1, request_id: 'a' }
  assert.equal(factOf(await use('save_issue', given))['changed_since'], undefined)
  assert.equal(await save({ status: 'todo' }), 'applied')
  const again = await use('save_issue', given)
  const { rev, status, change, changed_since } = factOf(again)
  assert.deepEqual({ rev, status, change, changed_since }, { rev: 3, status: 'todo', change: 'changed', changed_since: true })
  assert.match(again.content[0].text, /Somebody has changed it since\./)
  assert.deepEqual([(await stored())['status'], await lines()], ['todo', ['changed status to In Review']])
  await drop(place, 'issues', 'OPS-1')
  assert.equal((await use('save_issue', given)).content[0].text, 'OPS-1 was changed, but it is no longer there, or this connection can’t open it now.')
})

test('work of Legan on the issue goes on when its status or person changes, as on the page', async t => {
  const { owner, place, patch, run, runs, connect, stored } = await studio(t)
  await patch(place, 'issues', 'OPS-1', { delegate: 'legan', status: 'in-progress' })
  const id = await run('work', { issueId: 'OPS-1' })
  const before = (await runs.latest(place)).find(one => one.id === id)?.state
  const { use } = await connect(owner, { level: 'act' })
  assert.equal((await use('save_issue', { id: 'OPS-1', status: 'done', assignee: 'me' })).isError, undefined)
  assert.deepEqual([(await stored())['delegate'], (await runs.latest(place)).find(one => one.id === id)?.state], ['legan', before])
  assert.ok(before)
})

for (const isShared of [false, true]) test(`an issue with 500 open issues below is finished within the time of a write${isShared ? ', for a member too' : ''}`, async t => {
  const { owner, place, put, member, connect, records } = await studio(t)
  await put(place, Array.from({ length: 500 }, (_, at) => ['issues', `OPS-${at + 10}`, issue(`Part ${at}`, { team: 'crew', parent: 'OPS-1' })] as const))
  const { use } = await connect(isShared ? await member() : owner, { level: 'act' })
  const from = performance.now()
  assert.equal(factOf(await use('save_issue', { id: 'OPS-1', status: 'done' }))['finished'], 500)
  assert.ok(performance.now() - from < 8_000)
  assert.equal((await records.list<string>(place, 'issues')).filter(({ data }) => data?.['status'] === 'done').length, 501)
  assert.equal((await records.list<string>(place, 'activity')).length, 501)
})

test('one change reads and writes in one transaction', async t => {
  const { owner, connect, secondOf } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  assert.deepEqual(await secondOf(() => use('save_issue', { id: 'OPS-1', status: 'done', assignee: 'me', add_labels: ['email'], project: 'fair', parent: 'OPS-2', expected: 1 })), [])
})

test('an issue that the connection can’t open and one that is not there get the same answer, whatever else is asked', async t => {
  const { owner, connect, member, writes } = await studio(t)
  const [narrow, wide] = [await connect(owner, { level: 'act', projects: ['launch'] }), await connect(await member(), { level: 'act' })]
  const before = await writes()
  const givens: Data[] = [
    { status: 'done' }, { status: 'done', expected: 1 }, { status: 'done', expected: 7 }, { title: 'Table' }, { assignee: 'nobody' }, { add_labels: ['nowhere'] }, { add_labels: ['email'], remove_labels: ['email'] },
    { parent: 'OPS-99' }, { parent: 'QUI-1' }, { project: 'nowhere' }, { project: null }, { status: 'todo' },
  ]
  for (const [use, closed] of [[narrow.use, 'OPS-2'], [narrow.use, 'QUI-1'], [wide.use, 'QUI-1']] as const) {
    for (const given of givens) for (const id of [closed, 'OPS-99']) assert.equal(said(await use('save_issue', { id, ...given })), MISSING, JSON.stringify({ id, ...given }))
  }
  assert.equal(await writes(), before)
})

test('who can be given an issue is judged at the project that it goes to', async t => {
  const { owner, place, put, connect, member, stored } = await studio(t)
  const { person } = await member()
  await put(place, [['issues', 'OPS-3', issue('Out', { project: null })], ['issues', 'OPS-4', issue('In', { project: 'hidden' })]])
  const { use } = await connect(owner, { level: 'act' })
  assert.match(said(await use('save_issue', { id: 'OPS-3', project: 'hidden', assignee: 'Linh Tran' })), /^There is no person “Linh Tran” here/)
  assert.equal((await stored('OPS-3'))['project'], null)
  assert.equal(factOf(await use('save_issue', { id: 'OPS-4', project: 'fair', assignee: 'Linh Tran' }))['assignee'], person)
})

test('an issue without a team can go to any project that is open, and one in a project of another team can keep it', async t => {
  const { owner, place, put, connect } = await studio(t)
  await put(place, [['issues', 'OPS-3', issue('Loose', {})], ['issues', 'OPS-4', issue('Apart', { team: 'crew', project: 'stall' })]])
  const { use } = await connect(owner, { level: 'act' })
  for (const project of ['stall', 'launch']) assert.equal(factOf(await use('save_issue', { id: 'OPS-3', project }))['project'], project)
  const { project, status, change } = factOf(await use('save_issue', { id: 'OPS-4', project: 'Stall', status: 'done' }))
  assert.deepEqual({ project, status, change }, { project: 'stall', status: 'done', change: 'changed' })
})

test('done finishes up to 1,000 open issues below, and with one more it writes nothing and says to begin further down', async t => {
  const { owner, place, put, connect, records, writes, drop } = await studio(t)
  const rows = Array.from({ length: 1_001 }, (_, at) => ['issues', `OPS-${at + 10}`, issue(`Part ${at}`, { team: 'crew', parent: at ? `OPS-${at + 9}` : 'OPS-1' })] as const)
  for (let at = 0; at < rows.length; at += 500) await put(place, rows.slice(at, at + 500))
  const { use } = await connect(owner, { level: 'act' })
  const before = await writes()
  assert.equal(said(await use('save_issue', { id: 'OPS-1', status: 'done', priority: 'high' })), 'More than 1,000 open issues under this one would be done too, which is more than one call can do, so nothing was changed. Finish parts of the tree first: give done to issues further down, then to this one.')
  assert.equal(await writes(), before)
  await drop(place, 'issues', 'OPS-1010')
  const from = performance.now()
  assert.equal(factOf(await use('save_issue', { id: 'OPS-1', status: 'done' }))['finished'], 1_000)
  assert.ok(performance.now() - from < 8_000)
  assert.equal((await records.list<string>(place, 'issues')).filter(({ data }) => data?.['status'] === 'done').length, 1_001)
})
