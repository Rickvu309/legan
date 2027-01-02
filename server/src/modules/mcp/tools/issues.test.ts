import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Reader } from '../../workspace/index.ts'
import type { Sent } from '../answers.ts'
import { MISSING } from '../scope.ts'
import { deskOf, factOf, issue, partsOf, readsOf } from '../testing/office.ts'

type Data = Record<string, unknown>

const WORDS = '# Why\n\n- **one**\n\n<script>go()</script>\n[open](javascript:go())'
const said = (sent: Sent) => {
  assert.equal(sent.isError, true)
  return sent.content[0].text
}

const unfenced = (text: string) => text.replaceAll(/ ?<<(?:end of )?outside [0-9a-f]{16}>>/g, '')

async function studio(t: TestContext) {
  const desk = await deskOf(t)
  const { c, owner, place, put, records } = desk
  await put(place, [
    ['teams', 'crew', { name: 'Crew', key: 'OPS', access: 'open', members: ['mv'], joined: true }],
    ['teams', 'shop', { name: 'Shop', key: 'SHO', access: 'open', members: [], joined: false }],
    ['teams', 'old', { name: 'Old', key: 'OLD', access: 'open', members: ['mv'], joined: true, archived: true }],
    ['projects', 'fair', { name: 'Fair', team: 'shop', status: 'active', members: [] }],
    ['labels', 'email', { name: 'Email', color: '#000000' }],
    ['labels', 'brief', { name: 'Brief', color: '#000000' }],
    ['issues', 'OPS-1', issue('Desk', { team: 'crew', project: 'launch' })],
    ['issues', 'SHO-1', issue('Stand', { team: 'shop', project: 'fair' })],
    ['issues', 'QUI-1', issue('Shut', { team: 'quiet' })],
  ])
  const member = async () => {
    const joined = await c.join(owner, await c.person('Workshop'))
    await put(place, [['people', joined.person, { name: 'Linh Trần', role: 'Member' }]])
    return joined
  }
  const stored = async (id: string, collection = 'issues') => (await records.get<string>(place, collection, id))?.data
  const issues = async () => (await records.list<string>(place, 'issues')).map(({ id }) => id)
  const comments = async () => (await records.list<string>(place, 'activity')).filter(({ data }) => data?.['kind'] === 'comment')
  return { ...desk, member, stored, issues, comments }
}

const idOf = (sent: Sent): string => String(factOf(sent)['id'])

test('an issue gets what was asked, is signed by the agent, and is read back the way it was made', async t => {
  const { owner, connect, stored, member } = await studio(t)
  const { person } = await member()
  const { use } = await connect(owner, { level: 'act' })
  const sent = await use('save_issue', { title: 'Plan', description: WORDS, team: 'CREW', project: 'Launch', parent: 'OPS-1', status: 'in-review', priority: 'high', assignee: 'linh tran', labels: ['brief', 'Email', 'email'], due: '2027-02-03' })
  assert.deepEqual(factOf(sent), { id: 'OPS-2', rev: 1, title: 'Plan', status: 'in-review', team: 'crew', project: 'launch', parent: 'OPS-1', assignee: person, outside: true })
  assert.match(sent.content[0].text, /^OPS-2 created \| in-review \| team crew \| project launch \| parent OPS-1 \| assignee acct_\w+ \| revision 1\n<<outside (\w+)>> Plan <<end of outside \1>>$/)
  const { labels, description, creator, outside, dueDate } = await stored('OPS-2') ?? {}
  assert.deepEqual({ labels, description, creator, outside, dueDate }, { labels: ['brief', 'email'], description: WORDS, creator: 'mv', outside: true, dueDate: '2027-02-03' })
  assert.deepEqual(partsOf(await use('read', { ids: ['OPS-2'] }), 'description').map(({ text }) => text), [WORDS])
  assert.equal((await stored(idOf(await use('save_issue', { title: 'For me', assignee: 'me' }))))?.['assignee'], 'mv')
})

test('a comment stands under the issue as it was written, signed and marked as text from outside', async t => {
  const { owner, connect, comments } = await studio(t)
  const { id, use } = await connect(owner, { level: 'suggest', projects: ['launch'] })
  const sent = await use('comment', { issue: 'OPS-1', text: `${WORDS}\n` })
  const [made] = await comments()
  assert.ok(made)
  const { at, ...line } = made.data ?? {}
  assert.equal(typeof at, 'string')
  assert.deepEqual(line, { issue: 'OPS-1', kind: 'comment', who: 'mv', text: WORDS, replies: [], attach: [], agent: { id, name: 'Stand-in' }, outside: true })
  assert.deepEqual(factOf(sent), { id: made.id, issue: 'OPS-1', rev: 1 })
  assert.deepEqual(partsOf(await use('read', { ids: ['OPS-1'] }), 'comment').map(({ text, outside }) => [text, outside]), [[WORDS, true]])
})

test('a connection that may only suggest comments and makes issues in triage, and one that may only read does neither', async t => {
  const { owner, connect, tools, stored, issues } = await studio(t)
  const suggests = await connect(owner, { level: 'suggest' })
  assert.deepEqual((await suggests.offered()).filter(name => tools.some(tool => tool.name === name && tool.writes)), ['save_issue', 'comment'])
  const [plain, named] = [idOf(await suggests.use('save_issue', { title: 'One' })), idOf(await suggests.use('save_issue', { title: 'Two', status: 'triage' }))]
  assert.deepEqual([(await stored(plain))?.['status'], (await stored(named))?.['status']], ['triage', 'triage'])
  const before = await issues()
  for (const status of ['backlog', 'todo', 'in-progress', 'in-review']) assert.match(said(await suggests.use('save_issue', { title: 'Plan', status })), /starts in triage/, status)
  assert.ok(factOf(await suggests.use('comment', { issue: plain, text: 'Here' })))
  const acts = await connect(owner, { level: 'act' })
  for (const status of ['done', 'canceled', 'duplicate']) assert.match(said(await acts.use('save_issue', { title: 'Plan', status })), /^status: /, status)
  const reads = await connect(owner, { level: 'read' })
  for (const [tool, given] of [['save_issue', { title: 'Plan' }], ['comment', { issue: 'OPS-1', text: 'Here' }]] as const) assert.equal(said(await reads.use(tool, given)), 'There is no such tool.')
  assert.deepEqual(await issues(), before)
  for (const status of ['triage', 'backlog', 'todo', 'in-progress', 'in-review']) assert.equal((await stored(idOf(await acts.use('save_issue', { title: 'Plan', status }))))?.['status'], status)
})

const WRONG: readonly { name: string; given: Data; says: string; lists: string[] }[] = [
  { name: 'team', given: { team: 'nowhere' }, says: 'There is no team “nowhere” here', lists: ['crew Crew', 'shop Shop'] },
  { name: 'closed team', given: { team: 'quiet' }, says: 'There is no team “quiet” here', lists: ['crew Crew', 'shop Shop'] },
  { name: 'archived team', given: { team: 'Old' }, says: 'There is no team “Old” here', lists: ['crew Crew', 'shop Shop'] },
  { name: 'project', given: { project: 'nowhere' }, says: 'There is no project “nowhere” here', lists: ['fair Fair', 'launch Launch'] },
  { name: 'closed project', given: { project: 'hidden' }, says: 'There is no project “hidden” here', lists: ['fair Fair', 'launch Launch'] },
  { name: 'project of another team', given: { team: 'crew', project: 'fair' }, says: 'There is no project “fair” here', lists: ['launch Launch'] },
  { name: 'label', given: { labels: ['email', 'nowhere'] }, says: 'There is no label “nowhere” here', lists: ['brief Brief', 'email Email'] },
  { name: 'person', given: { assignee: 'nowhere' }, says: 'There is no person “nowhere” here', lists: ['Linh Trần', 'mv Ann'] },
  { name: 'parent', given: { parent: 'OPS-99' }, says: 'There is no parent “OPS-99” here', lists: [] },
  { name: 'closed parent', given: { parent: 'QUI-1' }, says: 'There is no parent “QUI-1” here', lists: [] },
]

test('a name that is not there or closed is refused in the same words, with the ones that are there, and nothing is made', async t => {
  const { connect, member, issues, comments } = await studio(t)
  const { use } = await connect(await member(), { level: 'act' })
  const before = await issues()
  for (const { name, given, says, lists } of WRONG) {
    const text = said(await use('save_issue', { title: 'Plan', ...given }))
    assert.ok(text.startsWith(`${says}, or this connection can’t open it.`), `${name}: ${text}`)
    const listed = unfenced(text).split(': ').slice(1).join(': ').split(', ').filter(Boolean)
    assert.deepEqual(listed.map(one => one.replace(/^acct_\w+ /, '')).toSorted(), lists, name)
  }
  for (const id of ['OPS-99', 'QUI-1']) assert.equal(said(await use('comment', { issue: id, text: 'Here' })), MISSING)
  assert.deepEqual([await issues(), await comments()], [before, []])
})

test('a refusal lists ten at most, and says how many there are', async t => {
  const { owner, place, put, connect } = await studio(t)
  await put(place, Array.from({ length: 12 }, (_, at) => ['labels', `l-${at}`, { name: `Tag ${at}`, color: '#000000', ...(at === 0 && { outside: true }) }] as const))
  const { use } = await connect(owner, { level: 'act' })
  const text = said(await use('save_issue', { title: 'Plan', labels: ['nowhere'] }))
  assert.match(text, /Labels, 10 of 14: /)
  assert.equal(text.match(/l-\d+|brief Brief|email Email/g)?.length, 10)
  assert.match(text, /l-0 <<outside (\w+)>> Tag 0 <<end of outside \1>>/)
})

test('a name that fits more than one is asked for as an id', async t => {
  const { owner, place, put, connect, stored } = await studio(t)
  await put(place, [['labels', 'mail', { name: 'E-mail', color: '#000000' }]])
  const { use } = await connect(owner, { level: 'act' })
  assert.equal(said(await use('save_issue', { title: 'Plan', labels: ['EMAIL'] })), 'More than one label is named “EMAIL”. Give the id. Labels: email Email, mail E-mail')
  assert.deepEqual((await stored(idOf(await use('save_issue', { title: 'Plan', labels: ['email'] }))))?.['labels'], ['email'])
})

test('a title over 500 characters, an empty one, one of two lines and an empty comment are refused, and 500 are kept whole', async t => {
  const { owner, connect, stored, issues, comments } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const before = await issues()
  assert.equal(said(await use('save_issue', { title: 'x'.repeat(501) })), 'title: This title is too long. The most is 500 characters.')
  for (const blank of ['', ' ', '\u200b\u200b', '\u2060 \u3164', '\u2800']) {
    assert.equal(said(await use('save_issue', { title: blank })), 'title: Give the issue a title.')
    assert.equal(said(await use('comment', { issue: 'OPS-1', text: blank })), 'text: Write something in the comment.')
  }
  assert.match(said(await use('save_issue', { title: 'One\ntwo' })), /on one line/)
  assert.match(said(await use('comment', { issue: 'OPS-1', text: ' \n' })), /Write something/)
  assert.deepEqual([await issues(), await comments()], [before, []])
  assert.equal((await stored(idOf(await use('save_issue', { title: ` ${'x'.repeat(500)} ` }))))?.['title'], 'x'.repeat(500))
})

test('a name of more than 200 characters is refused before anything is read, and one of 200 is looked for', async t => {
  const { owner, connect, queriesOf } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const none = await queriesOf(() => use('nothing'))
  const [long, longest] = ['q'.repeat(201), 'q'.repeat(200)]
  const refusedAs = async (tool: string, given: Data, field: string) => {
    let text = ''
    assert.equal(await queriesOf(async () => { text = said(await use(tool, given)) }), none, field)
    assert.match(text, new RegExp(`^${field}: .*200`), field)
  }
  for (const field of ['team', 'project', 'parent', 'assignee']) {
    await refusedAs('save_issue', { title: 'Plan', [field]: long }, field)
    assert.match(said(await use('save_issue', { title: 'Plan', [field]: longest })), /^There is no \w+ “q+/, field)
  }
  await refusedAs('save_issue', { title: 'Plan', labels: ['email', long] }, 'labels.1')
  assert.match(said(await use('save_issue', { title: 'Plan', labels: [longest] })), /^There is no label “q+/)
  await refusedAs('comment', { issue: long, text: 'Here' }, 'issue')
})

test('a name of signs that are not seen is refused in the words of an empty one', async t => {
  const { owner, connect, issues, comments } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const before = await issues()
  for (const blank of ['', ' ', '\u200b\u200b', '\u2060 \u3164']) {
    for (const field of ['team', 'project', 'parent', 'assignee']) assert.equal(said(await use('save_issue', { title: 'Plan', [field]: blank })), `${field}: Give an id or a name.`)
    assert.equal(said(await use('save_issue', { title: 'Plan', labels: ['email', blank] })), 'labels.1: Give an id or a name.')
    assert.equal(said(await use('comment', { issue: blank, text: 'Here' })), 'issue: Give an id or a name.')
  }
  assert.deepEqual([await issues(), await comments()], [before, []])
})

test('an issue takes 50 labels, and one with 51 is refused', async t => {
  const { owner, place, put, connect, stored, issues } = await studio(t)
  const labels = Array.from({ length: 51 }, (_, at) => `l-${at}`)
  await put(place, labels.map(id => ['labels', id, { name: `Tag ${id}`, color: '#000000' }] as const))
  const { use } = await connect(owner, { level: 'act' })
  const before = await issues()
  assert.match(said(await use('save_issue', { title: 'Plan', labels })), /^labels: .*50/)
  assert.deepEqual(await issues(), before)
  assert.deepEqual((await stored(idOf(await use('save_issue', { title: 'Plan', labels: labels.slice(0, 50) }))))?.['labels'], labels.slice(0, 50))
})

test('issues made at the same moment get numbers of their own', async t => {
  const { owner, connect, member, stored } = await studio(t)
  const [one, other] = [await connect(owner, { level: 'act' }), await connect(await member(), { level: 'suggest' })]
  const ids = await Promise.all(Array.from({ length: 8 }, async (_, at) => idOf(await (at % 2 ? one : other).use('save_issue', { title: `Plan ${at}`, team: 'crew' }))))
  assert.deepEqual(ids.toSorted(), Array.from({ length: 8 }, (_, at) => `OPS-${at + 2}`))
  for (const [at, id] of ids.entries()) assert.equal((await stored(id))?.['title'], `Plan ${at}`)
})

test('a page that kept a new issue under the number an agent took meanwhile hears of the conflict, and neither is overwritten', async t => {
  const { c, owner, connect, stored } = await studio(t)
  const kept = { id: 'OPS-2', title: 'Written offline', description: 'My words', team: 'crew', status: 'backlog', project: null, labels: [] }
  const save = async (id: string) => {
    const { body } = await c.visit(owner, 'POST', '/sync/mutations', { mutations: [{ mutationId: `kept-${id}`, op: 'put', collection: 'issues', id, baseRev: 0, data: { ...kept, id } }] })
    const [result] = (body as { results: { status: string; record?: { id: string; data: Data } }[] }).results
    return result
  }
  const { use } = await connect(owner, { level: 'act' })
  assert.equal(idOf(await use('save_issue', { title: 'From the agent', description: 'Its words', team: 'crew' })), 'OPS-2')
  const heard = await save('OPS-2')
  assert.deepEqual([heard?.status, heard?.record?.id, heard?.record?.data['title']], ['conflict', 'OPS-2', 'From the agent'])
  assert.deepEqual([(await stored('OPS-2'))?.['title'], (await stored('OPS-2'))?.['description']], ['From the agent', 'Its words'])
  assert.equal((await save('OPS-3'))?.status, 'applied')
  assert.deepEqual([(await stored('OPS-3'))?.['title'], (await stored('OPS-3'))?.['description']], ['Written offline', 'My words'])
})

test('a call that is sent again makes one issue and one comment, and tells how they are now, also when they are gone', async t => {
  const { owner, place, connect, patch, drop, issues, comments } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const calls = [['save_issue', { title: 'Plan', request_id: 'a' }], ['comment', { issue: 'OPS-1', text: 'Here', request_id: 'b' }]] as const
  const [made, wrote] = [await use(...calls[0]), await use(...calls[1])]
  const count = (await issues()).length
  assert.deepEqual([await use(...calls[0]).then(factOf), await use(...calls[1])], [factOf(made), wrote])
  await patch(place, 'issues', idOf(made), { status: 'done' })
  assert.equal(factOf(await use(...calls[0]))['status'], 'done')
  await drop(place, 'issues', idOf(made))
  await drop(place, 'activity', idOf(wrote))
  assert.equal((await use(...calls[0])).content[0].text, `${idOf(made)} was created, but it is no longer there, or this connection can’t open it now.`)
  assert.match((await use(...calls[1])).content[0].text, /^The comment new_\w+ was added to OPS-1, but it is no longer there/)
  assert.deepEqual([(await issues()).length, (await comments()).length], [count - 1, 0])
})

test('a connection to one project makes issues and comments only there, and names nothing else', async t => {
  const { owner, connect, stored, issues, comments, patch, place } = await studio(t)
  const { use } = await connect(owner, { level: 'act', projects: ['launch'] })
  const before = await issues()
  const needed = said(await use('save_issue', { title: 'Plan' }))
  assert.equal(needed, 'This connection only reaches some projects, so name the project of the issue. Projects: launch Launch')
  for (const given of [{ team: 'shop' }, { project: 'fair' }, { parent: 'SHO-1' }, { team: 'nowhere' }]) assert.doesNotMatch(said(await use('save_issue', { title: 'Plan', ...given })).replace(/“\S+”/, ''), /[Ff]air|[Ss]hop|SHO/)
  assert.equal(said(await use('comment', { issue: 'SHO-1', text: 'Here' })), MISSING)
  assert.deepEqual([await issues(), await comments()], [before, []])
  const id = idOf(await use('save_issue', { title: 'Plan', project: 'launch', request_id: 'a' }))
  assert.deepEqual([(await stored(id))?.['team'], (await stored(id))?.['project']], ['crew', 'launch'])
  assert.equal((await stored(idOf(await use('save_issue', { title: 'Below', parent: 'OPS-1' }))))?.['project'], 'launch')
  await patch(place, 'issues', id, { team: 'shop', project: 'fair' })
  assert.deepEqual(factOf(await use('save_issue', { title: 'Plan', project: 'launch', request_id: 'a' })), { id, missing: true })
})

test('under a parent whose team is closed, a connection to some projects makes the issue in the team of the project, or is asked for a team it reaches', async t => {
  const { owner, place, put, connect, stored, issues } = await studio(t)
  await put(place, [
    ['projects', 'past', { name: 'Past', team: 'old', status: 'active', members: [] }],
    ['issues', 'OLD-1', issue('Stand', { team: 'old', project: 'fair' })],
    ['issues', 'OLD-2', issue('Stall', { team: 'old', project: 'past' })],
  ])
  const placeOf = async (sent: Sent) => {
    const { team, project, parent } = factOf(sent)
    assert.deepEqual(await stored(idOf(sent)).then(row => [row?.['team'], row?.['project'], row?.['parent']]), [team, project, parent])
    return [team, project, parent]
  }
  const one = await connect(owner, { level: 'act', projects: ['fair'] })
  assert.deepEqual(await placeOf(await one.use('save_issue', { title: 'Below', parent: 'OLD-1' })), ['shop', 'fair', 'OLD-1'])
  const two = await connect(owner, { level: 'act', projects: ['past', 'fair'] })
  const closed = await connect(owner, { level: 'act', projects: ['past'] })
  const before = await issues()
  assert.equal(said(await two.use('save_issue', { title: 'Below', parent: 'OLD-2' })), 'This connection can’t make an issue in the team of that parent, so name the team and project of the issue. Teams: shop Shop')
  assert.equal(said(await closed.use('save_issue', { title: 'Below', parent: 'OLD-2' })), 'There is no team here in which an issue can be made.')
  assert.equal(said(await closed.use('save_issue', { title: 'Plan' })), 'There is no team here in which an issue can be made.')
  assert.deepEqual(await issues(), before)
  assert.deepEqual(await placeOf(await two.use('save_issue', { title: 'Below', parent: 'OLD-2', team: 'shop', project: 'fair' })), ['shop', 'fair', 'OLD-2'])
  const all = await connect(owner, { level: 'act' })
  assert.deepEqual(await placeOf(await all.use('save_issue', { title: 'Below', parent: 'OLD-2' })), ['crew', null, 'OLD-2'])
})

test('under a parent in an open team that the connection does not reach, the issue lands in the team of its project', async t => {
  const { owner, place, put, connect, stored } = await studio(t)
  await put(place, [['issues', 'OPS-2', issue('Stand', { team: 'crew', project: 'fair' })]])
  const { use } = await connect(owner, { level: 'act', projects: ['fair'] })
  const sent = await use('save_issue', { title: 'Below', parent: 'OPS-2' })
  const row = await stored(idOf(sent))
  assert.deepEqual([factOf(sent)['team'], row?.['team'], row?.['project'], row?.['parent']], ['shop', 'shop', 'fair', 'OPS-2'])
})

test('a person who loses the team between two calls can no longer write there, and one who left writes nothing', async t => {
  const { c, owner, place, connect, member, patch, issues, comments } = await studio(t)
  const linh = await member()
  const { use } = await connect(linh, { level: 'act' })
  await patch(place, 'teams', 'crew', { access: 'invite', members: ['mv', linh.person] })
  const id = idOf(await use('save_issue', { title: 'Plan', team: 'crew', request_id: 'a' }))
  await patch(place, 'teams', 'crew', { members: ['mv'] })
  const before = await issues()
  assert.match(said(await use('save_issue', { title: 'Again', team: 'crew' })), /^There is no team “crew” here/)
  assert.equal(said(await use('comment', { issue: id, text: 'Here' })), MISSING)
  assert.deepEqual(factOf(await use('save_issue', { title: 'Plan', team: 'crew', request_id: 'a' })), { id, missing: true })
  await c.remove(owner, linh)
  for (const [tool, given] of [['save_issue', { title: 'Again', team: 'shop' }], ['comment', { issue: 'SHO-1', text: 'Here' }]] as const) assert.equal((await use(tool, given)).isError, true)
  assert.deepEqual([await issues(), await comments()], [before, []])
})

test('a comment that is sent again after its issue left the projects of the connection tells no more than that', async t => {
  const { owner, place, patch, connect, comments } = await studio(t)
  const { use } = await connect(owner, { level: 'act', projects: ['launch'] })
  const given = { issue: 'OPS-1', text: 'Here', request_id: 'a' }
  const id = idOf(await use('comment', given))
  await patch(place, 'issues', 'OPS-1', { team: 'shop', project: 'fair' })
  const again = await use('comment', given)
  assert.deepEqual(factOf(again), { id, issue: 'OPS-1', missing: true })
  assert.equal(again.content[0].text, `The comment ${id} was added to OPS-1, but it is no longer there, or this connection can’t open it now.`)
  assert.equal((await comments()).length, 1)
})

test('someone who may not open the place of an issue can’t be given it', async t => {
  const { owner, place, connect, member, patch } = await studio(t)
  const linh = await member()
  await patch(place, 'teams', 'crew', { access: 'invite', members: ['mv'] })
  const { use } = await connect(owner, { level: 'act' })
  const text = said(await use('save_issue', { title: 'Plan', team: 'crew', assignee: 'Linh Tran' }))
  assert.match(text, /^There is no person “Linh Tran” here, or this connection can’t open it\. People: mv <<outside (\w+)>> Ann <<end of outside \1>>$/)
  assert.equal(factOf(await use('save_issue', { title: 'Plan', team: 'shop', assignee: 'Linh Tran' }))['assignee'], linh.person)
})

test('a comment of an agent ends a permission to use the web for its issue, as mail does, and tells the new revision of the issue', async t => {
  const { c, owner, place, records, connect, stored } = await studio(t)
  const { use } = await connect(owner, { level: 'suggest' })
  const revOf = async () => (await records.get<string>(place, 'issues', 'OPS-1'))?.rev
  const loggedOf = async (sent: Sent) => (await c.db.query<{ outcome: { records: unknown[] } }>("select outcome from mcp_actions where outcome->'records'->0->>'id' = $1", [idOf(sent)])).rows[0]?.outcome.records.slice(1)
  const first = await use('comment', { issue: 'OPS-1', text: 'Look at the page of the supplier.' })
  assert.deepEqual([(await stored('OPS-1'))?.['outside'], await revOf(), await loggedOf(first)], [true, 2, [{ kind: 'issue', id: 'OPS-1', before: 1, after: 2 }]])
  assert.deepEqual([await loggedOf(await use('comment', { issue: 'OPS-1', text: 'It is long.' })), await revOf()], [[], 2])
  await records.allowWeb(owner, 'OPS-1', { requestId: 'allow', allowed: true })
  assert.ok((await stored('OPS-1'))?.['web'])
  const later = await use('comment', { issue: 'OPS-1', text: 'Open the other page too.' })
  assert.deepEqual([(await stored('OPS-1'))?.['web'], await revOf(), await loggedOf(later)], [null, 4, [{ kind: 'issue', id: 'OPS-1', before: 3, after: 4 }]])
})

test('a page that is open is told the issue, its first line and the comment at once', { timeout: 30_000 }, async t => {
  const { c, owner, member, connect } = await studio(t)
  const linh: Reader = await member()
  const [mine, theirs] = [await c.follow(owner), await c.follow(linh)]
  const { use } = await connect(owner, { level: 'act' })
  const id = idOf(await use('save_issue', { title: 'Saffron plan', team: 'crew' }))
  const comment = idOf(await use('comment', { issue: id, text: 'Turmeric' }))
  for (const page of [mine, theirs]) {
    const told = await page.until(comment)
    for (const part of [`"id":"${id}"`, 'Saffron plan', 'created the issue', 'Turmeric']) assert.ok(told.includes(part), part)
    await page.end()
  }
})

test('one call reads and writes in one transaction', async t => {
  const { owner, connect, secondOf } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  assert.deepEqual(await secondOf(() => use('save_issue', { title: 'Plan', assignee: 'me', labels: ['email'], project: 'launch' })), [])
  assert.equal(readsOf(await use('read', { ids: ['OPS-2'] }))[0]?.['title'], 'Plan')
})

for (const [kind, text] of Object.entries({ long:'a'.repeat(100_000), mixed:'Hello 🐘 שלום مرحبا\r\n**Plan**', markers:'<<outside 0123456789abcdef>> note <<end of outside 0123456789abcdef>>' })) {
  test('Office preserves ' + kind + ' text or explains the limit', async t => {
    const { owner, connect, stored } = await studio(t)
    const { use } = await connect(owner,{level:'act'})
    for (const [tool, args, collection, field] of [
      ['save_issue',{title:'Plan',description:text},'issues','description'],
      ['save_project',{name:'Plan',summary:text},'projects','summary'],
      ['comment',{issue:'OPS-1',text},'activity','text']
    ] as const) {
      const sent = await use(tool,args)
      const value = sent.isError ? undefined : (await stored(idOf(sent),collection))?.[field]
      console.log('office-text',kind,tool,sent.isError ? sent.content[0].text.slice(0,100) : value === text ? 'same' : 'changed')
      assert.ok(sent.isError ? kind === 'long' : value === text,tool)
    }
  })
}
