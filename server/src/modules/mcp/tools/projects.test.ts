import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import type { ActivityNote, Milestone } from '../../../../../shared/index.ts'
import type { Sent } from '../answers.ts'
import { MISSING } from '../scope.ts'
import { deskOf, factOf, partsOf, readsOf } from '../testing/office.ts'

type Data = Record<string, unknown>

const said = (sent: Sent) => {
  assert.equal(sent.isError, true, JSON.stringify(sent.structuredContent))
  return sent.content[0].text
}
const textOf = (sent: Sent) => sent.content[0].text
const idOf = (sent: Sent): string => String(factOf(sent)['id'])
const revOf = (sent: Sent): number => Number(factOf(sent)['rev'])
const STEP = { status: 'todo', labels: [] }
const DRAFT: Milestone = { id: 'm-1', name: 'Draft', date: 'Dec 20', done: false, count: 2, total: 5 }
const REVIEW: Milestone = { id: 'm-2', name: 'Review', date: '', done: false, count: 0, total: 0 }
const READ_FIRST = 'This would replace or remove something that is there, and somebody may have changed it. Read the project, then give the revision that you read as expected. Nothing was changed.'
const OPENED: ActivityNote = { id: 'act-1', who: 'mv', text: 'Ann created the project', time: '2026-12-01T10:00:00.000Z' }

async function studio(t: TestContext) {
  const during: { converting?: () => Promise<unknown> } = {}
  const asPerson = AsyncLocalStorage.snapshot()
  const desk = await deskOf(t, { converting: () => asPerson(async () => during.converting?.()) })
  const { c, owner, place, put, records } = desk
  await put(place, [
    ['teams', 'crew', { name: 'Crew', access: 'open', members: ['mv'], joined: true }],
    ['teams', 'shop', { name: 'Shop', access: 'open', members: [], joined: false }],
    ['teams', 'old', { name: 'Old', access: 'open', members: ['mv'], joined: true, archived: true }],
    ['people', 'mv', { name: 'Ann Vale', first: 'Ann', role: 'Owner' }],
    ['people', 'gone', { name: 'Bo Marsh', first: 'Bo', role: 'Former' }],
    ['labels', 'email', { name: 'Email', color: '#000000' }],
    ['labels', 'report', { name: 'Report', color: '#000000' }],
    ['projects', 'fair', { name: 'Fair', team: 'shop', status: 'active', members: [] }],
    ['projects', 'visit', { name: 'Visit', team: 'crew', health: 'On track', priority: 'none', status: 'planned', lead: 'mv', members: ['mv'], labels: ['email'], start: 'Jan 4', target: 'Jan 15', summary: '', description: '', milestones: [DRAFT, REVIEW], activity: [OPENED] }],
    ['issues', 'ISS-1', { ...STEP, title: 'Step', team: 'crew', project: 'visit' }],
    ['issues', 'ISS-2', { ...STEP, title: 'Shut step', team: 'quiet', project: 'hidden' }],
  ])
  const member = async () => {
    const joined = await c.join(owner, await c.person('Workshop'))
    await put(place, [['people', joined.person, { name: 'Linh Trần', first: 'Linh', role: 'Member' }]])
    return joined
  }
  const row = async (id: string) => {
    const found = await records.get(place, 'projects', id)
    assert.ok(found?.data, id)
    return { ...found, data: found.data }
  }
  const stored = async (id: string) => (await row(id)).data
  const all = async () => (await records.list<string>(place, 'projects')).map(({ id, rev }) => `${id} ${rev}`)
  const updates = async () => (await records.list(place, 'updates')).map(({ data }) => data)
  return { ...desk, during, member, row, stored, all, updates }
}

test('a new project gets what was asked, is signed by the agent, and is read back the way it was made', async t => {
  const { owner, place, connect, member, stored } = await studio(t)
  const { person } = await member()
  const { id: connection, use } = await connect(owner, { level: 'act' })
  const sent = await use('save_project', {
    name: ' New shop ', summary: 'One place', description: '# Why\n\nOpen before the fair.', status: 'planned', priority: 'high', lead: 'linh tran', members: ['me'], start: '2027-01-04', target: '2027-03-31', team: 'SHOP', labels: ['Email', 'email', 'report'],
    milestones: [{ name: 'Draft', date: '2027-01-20' }, { name: 'Launch' }],
  })
  const [draft, launch] = factOf(sent)['milestones'] as Milestone[]
  assert.deepEqual(factOf(sent), {
    id: 'new-shop', rev: 1, change: 'created', name: 'New shop', status: 'planned', priority: 'high', team: 'shop', lead: person, members: [person, 'mv'], labels: ['email', 'report'], start: '2027-01-04', target: '2027-03-31',
    milestones: [{ id: draft?.id, name: 'Draft', date: '2027-01-20', done: false }, { id: launch?.id, name: 'Launch', date: '', done: false }], outside: true,
  })
  assert.match(textOf(sent), /^project \| new-shop \| planned \| team shop \| lead acct_\w+ \| start 2027-01-04 \| target 2027-03-31 \| revision 1\n<<outside (\w+)>> New shop <<end of outside \1>>\nMade the project\.\nMilestone m-\S+ <<outside (\w+)>> Draft <<end of outside \2>>, 2027-01-20\n/)
  const { activity = [], description, creator, outside, health } = await stored('new-shop')
  assert.deepEqual({ description, creator, outside, health }, { description: 'Why\nOpen before the fair.', creator: 'mv', outside: true, health: 'On track' })
  assert.deepEqual(activity.map(({ who, text, agent }) => [who, text, agent]), [['mv', 'Ann created the project', { id: connection, name: 'Stand-in' }]])
  const read = await use('read', { ids: ['new-shop'] })
  const [shown] = readsOf(read)
  assert.deepEqual([shown?.['priority'], shown?.['team'], shown?.['health'], shown?.['members'], shown?.['labels']], ['high', 'shop', 'On track', [{ id: person, name: 'Linh Trần', outside: true }, { id: 'mv', name: 'Ann Vale', outside: true }], [{ id: 'email', name: 'Email', outside: false }, { id: 'report', name: 'Report', outside: false }]])
  assert.deepEqual(partsOf(read, 'description').map(one => one.text.trim()), ['# Why\n\nOpen before the fair.'])
  assert.deepEqual(partsOf(read, 'milestone').map(one => [one.id, one.text, one['date'], one['done'], one.outside]), [[draft?.id, 'Draft', '2027-01-20', false, true], [launch?.id, 'Launch', undefined, false, true]])
  assert.equal(place, owner.workspace)
})

test('only a name is needed: the project goes to the first team of the person, for nobody, in the backlog', async t => {
  const { owner, connect } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const { team, status, priority, lead, members, start, target } = factOf(await use('save_project', { name: 'Plan' }))
  assert.deepEqual({ team, status, priority, lead, members, start, target }, { team: 'crew', status: 'backlog', priority: 'none', lead: null, members: [], start: '', target: '' })
  assert.match(said(await use('save_project', { summary: 'No name' })), /needs a name/)
  assert.match(said(await use('save_project', { name: 'Plan', update: { lines: ['Go'] } })), /give its id/)
  assert.match(said(await use('save_project', { name: 'Plan', expected: 1 })), /give its id/)
})

test('a change keeps the rest, names the agent on its own lines only, and marks the project once its words changed', async t => {
  const { owner, connect, stored } = await studio(t)
  const { id: connection, use } = await connect(owner, { level: 'act' })
  const before = await stored('visit')
  const sent = await use('save_project', { id: 'visit', status: 'active', target: '2027-02-01', add_labels: ['Report', 'email'] })
  assert.deepEqual([factOf(sent)['change'], revOf(sent), factOf(sent)['outside']], ['changed', 2, false])
  const { activity = [], ...after } = await stored('visit')
  const { activity: _activity, ...rest } = before
  assert.deepEqual(after, { ...rest, status: 'active', target: 'Feb 1', labels: ['email', 'report'] })
  assert.deepEqual(activity.map(({ text, agent }) => [text, agent?.id]), [['Ann set the target to Feb 1', connection], ['Ann changed status to In Progress', connection], [OPENED.text, undefined]])
  assert.deepEqual(activity.at(-1), OPENED)
  assert.equal(factOf(await use('save_project', { id: 'visit', summary: 'Two days' }))['outside'], true)
})

test('the name of a milestone alone marks a project as text from outside, and a date of one does not', async t => {
  const { owner, connect, stored } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  assert.equal(factOf(await use('save_project', { id: 'visit', milestones: [{ id: 'm-1', date: '2027-01-08' }] }))['outside'], false)
  assert.equal(factOf(await use('save_project', { id: 'visit', expected: 2, milestones: [{ id: 'Draft', name: 'First draft' }] }))['outside'], true)
  assert.deepEqual((await stored('visit')).milestones, [{ ...DRAFT, name: 'First draft', date: 'Jan 8' }, REVIEW])
})

test('milestones are added, changed and removed one by one, and one is removed only with the revision that was read', async t => {
  const { owner, connect, stored } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const asked = [{ name: 'Launch' }, { id: 'review', remove: true }, { id: 'm-1', done: true }]
  for (const one of [asked, [{ id: 'm-1', remove: true }]]) assert.equal(said(await use('save_project', { id: 'visit', milestones: one })), READ_FIRST)
  assert.deepEqual((await stored('visit')).milestones, [DRAFT, REVIEW])
  const saved = await use('save_project', { id: 'visit', expected: 1, milestones: asked })
  const { milestones = [] } = await stored('visit')
  assert.deepEqual(milestones.map(({ id: _id, ...one }) => one), [{ name: 'Draft', date: 'Dec 20', done: true, count: 5, total: 5 }, { name: 'Launch', date: '', done: false, count: 0, total: 0 }])
  const refused = async (...wrong: Data[]) => said(await use('save_project', { id: 'visit', milestones: wrong }))
  assert.match(await refused({ id: 'm-1', done: false }, { id: 'Draft', name: 'Again' }), /is named twice/)
  assert.match(await refused({ id: 'nowhere', done: true }), /^There is no milestone “nowhere” here.*Milestones: m-1/)
  assert.match(await refused({ date: '2027-01-01' }), /needs a name/)
  assert.match(await refused({ name: 'Extra', remove: true }), /needs its id/)
  assert.deepEqual((await stored('visit')).milestones, milestones)
  assert.equal(revOf(saved), 2)
  assert.ok(factOf(await use('save_project', { id: 'visit', expected: 2, milestones: [{ id: 'm-1', remove: true }] })))
  assert.deepEqual((await stored('visit')).milestones?.map(({ name }) => name), ['Launch'])
})

test('a project holds 200 milestones from an agent and no more', async t => {
  const { owner, place, patch, connect, stored } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  await patch(place, 'projects', 'visit', { milestones: Array.from({ length: 199 }, (_, n) => ({ ...REVIEW, id: `m-${n}`, name: `Step ${n}` })) })
  assert.match(said(await use('save_project', { id: 'visit', milestones: [{ name: 'One' }, { name: 'Two' }] })), /at most 200 milestones/)
  assert.ok(factOf(await use('save_project', { id: 'visit', milestones: [{ name: 'One' }] })))
  assert.match(said(await use('save_project', { id: 'visit', milestones: [{ name: 'Two' }] })), /at most 200 milestones/)
  assert.equal((await stored('visit')).milestones?.length, 200)
})

test('a second project with the same name gets the next free id, also when two connections ask at once and when the first is closed to one of them', async t => {
  const { owner, connect, member, stored } = await studio(t)
  const [one, other] = [await connect(owner, { level: 'act' }), await connect(await member(), { level: 'act' })]
  const ids = await Promise.all(Array.from({ length: 6 }, async (_, n) => idOf(await (n % 2 ? one : other).use('save_project', { name: 'Plan', summary: `Way ${n}`, team: 'crew' }))))
  assert.deepEqual(ids.toSorted(), ['plan', 'plan-2', 'plan-3', 'plan-4', 'plan-5', 'plan-6'])
  for (const [n, id] of ids.entries()) assert.equal((await stored(id)).summary, `Way ${n}`)
  assert.equal(idOf(await other.use('save_project', { name: 'Hidden', team: 'crew' })), 'hidden-2')
})

test('a connection with chosen projects changes those, makes none, and says where the person can widen it', async t => {
  const { owner, connect, all, stored } = await studio(t)
  const { use } = await connect(owner, { level: 'act', projects: ['visit'] })
  const before = await all()
  assert.equal(said(await use('save_project', { name: 'Plan', team: 'crew' })), 'This connection only reaches the projects that were chosen for it, so it can’t create one. The person can let it reach all projects in Legan, in Settings under connected apps.')
  for (const id of ['fair', 'hidden', 'nowhere']) assert.equal(said(await use('save_project', { id, status: 'active' })), MISSING, id)
  const refusal = said(await use('save_project', { id: 'visit', team: 'shop' }))
  assert.match(refusal, /^There is no team “shop” here, or this connection can’t open it\. Teams: crew Crew$/)
  assert.deepEqual(await all(), before)
  assert.equal(factOf(await use('save_project', { id: 'visit', status: 'active' }))['status'], 'active')
  assert.equal((await stored('visit')).status, 'active')
})

const changing = ({ members, labels, ...given }: Data): Data => ({ ...given, ...(members !== undefined && { add_members: members }), ...(labels !== undefined && { add_labels: labels }) })

const WRONG: readonly { name: string; given: Data; says: RegExp }[] = [
  { name: 'a private team that is not theirs', given: { team: 'quiet' }, says: /^There is no team “quiet” here, or this connection can’t open it\. Teams: crew Crew, shop Shop$/ },
  { name: 'an archived team', given: { team: 'Old' }, says: /^There is no team “Old” here/ },
  { name: 'a team that never was', given: { team: 'nowhere' }, says: /^There is no team “nowhere” here/ },
  { name: 'an unknown lead', given: { lead: 'Nobody' }, says: /^There is no person “Nobody” here, or this connection can’t open it\. People: / },
  { name: 'an unknown member', given: { members: ['me', 'Nobody'] }, says: /^There is no person “Nobody” here/ },
  { name: 'a label that is not there', given: { labels: ['email', 'nowhere'] }, says: /^There is no label “nowhere” here.*Labels: email Email, report Report$/ },
  { name: 'an end before the start', given: { start: '2027-01-20', target: '2027-01-19' }, says: /^The target date is before the start date/ },
  { name: 'a day that is none', given: { start: '2027-02-30' }, says: /^start: / },
  { name: 'a year before 1000', given: { start: '0999-12-31' }, says: /^start: Give a year from 1000 on\.$/ },
  { name: 'a status that is none', given: { status: 'done' }, says: /^status: / },
  { name: 'a field that is none', given: { deleted: true }, says: /deleted/ },
]

test('a closed team, an unknown person or label and an end before the start are refused in words, for a new project and for one that is there', async t => {
  const { connect, member, all } = await studio(t)
  const { use } = await connect(await member(), { level: 'act' })
  const before = await all()
  for (const { name, given, says } of WRONG) for (const about of [{ name: 'Plan' }, { id: 'visit' }]) assert.match(said(await use('save_project', { ...about, ...('id' in about ? changing(given) : given) })), says, `${name}, ${JSON.stringify(about)}`)
  assert.match(said(await use('save_project', { id: 'visit', target: '2027-01-03' })), /^The target date is before the start date/)
  assert.match(said(await use('save_project', { id: 'visit', start: '2027-01-16' })), /^The target date is before the start date/)
  assert.deepEqual(await all(), before)
  assert.equal(factOf(await use('save_project', { id: 'visit', start: '2027-01-15' }))['start'], '2027-01-15')
  assert.equal(factOf(await use('save_project', { id: 'visit', start: null, target: '2027-01-03' }))['target'], '2027-01-03')
})

test('text that is there is replaced only with the revision that was read, and empty text is filled without one', async t => {
  const { owner, place, patch, connect, row } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  assert.ok(factOf(await use('save_project', { id: 'visit', summary: 'Two days', description: 'Pack first.' })))
  const before = await row('visit')
  for (const given of [{ name: 'The visit' }, { summary: 'Three days' }, { summary: '' }, { description: 'Pack last.' }, { milestones: [{ id: 'm-1', name: 'First draft' }] }]) {
    assert.equal(said(await use('save_project', { id: 'visit', status: 'active', ...given })), READ_FIRST, JSON.stringify(given))
  }
  assert.deepEqual(await row('visit'), before)
  assert.equal(factOf(await use('save_project', { id: 'visit', expected: before.rev, name: 'The visit', summary: '' }))['name'], 'The visit')
  await patch(place, 'projects', 'visit', { name: 'By hand' })
  assert.match(said(await use('save_project', { id: 'visit', expected: before.rev + 1, name: 'By an agent' })), /these fields changed: name\./)
})

const DESCRIBED: readonly { name: string; body: Data[]; isKept: boolean }[] = [
  { name: 'a table', body: [{ id: 'b-1', type: 'table', rows: [['Item', 'Cost'], ['Hall', '900']], text: '' }], isKept: true },
  { name: 'a link', body: [{ id: 'b-1', type: 'issue', ref: 'ISS-1' }], isKept: true },
  { name: 'text', body: [{ id: 'b-1', type: 'p', text: 'By hand' }], isKept: true },
  { name: 'an empty line', body: [{ id: 'b-1', type: 'p', text: '' }], isKept: false },
]

for (const { name, body, isKept } of DESCRIBED) test(`a description that holds only ${name} is ${isKept ? 'replaced only with the revision that was read' : 'filled without a revision'}`, async t => {
  const { owner, place, patch, connect, row, stored } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  await patch(place, 'projects', 'visit', { descriptionBody: body, description: '' })
  const before = await row('visit')
  const sent = await use('save_project', { id: 'visit', description: 'By an agent' })
  if (isKept) {
    assert.equal(said(sent), READ_FIRST)
    assert.deepEqual(await row('visit'), before)
    assert.ok(factOf(await use('save_project', { id: 'visit', expected: before.rev, description: 'By an agent' })))
  }
  assert.equal((await stored('visit')).description, 'By an agent')
})

test('the plain text of the form for a new project reads as Markdown that gives the same lines again', async t => {
  const { owner, place, patch, connect, row, stored } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const lines = ['First line', 'Second line', '# of seats: 4', '* starred', '1. one', 'a_b_c <b>x</b>']
  await patch(place, 'projects', 'visit', { description: lines.join('\n') })
  const before = await row('visit')
  const [read] = partsOf(await use('read', { ids: ['visit'] }), 'description')
  assert.ok(read)
  assert.equal(factOf(await use('save_project', { id: 'visit', description: read.text }))['change'], 'unchanged')
  assert.deepEqual(await row('visit'), before)
  assert.equal(said(await use('save_project', { id: 'visit', description: 'By an agent' })), READ_FIRST)
  assert.ok(factOf(await use('save_project', { id: 'visit', expected: before.rev, description: `${read.text}\n\nThird line` })))
  const { description, descriptionBody } = await stored('visit')
  assert.equal(description, [...lines, 'Third line'].join('\n'))
  assert.deepEqual(descriptionBody?.map(block => (block as Data)['type']), Array(7).fill('p'))
})

test('a new project without words in its description holds no block', async t => {
  const { owner, connect, stored } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  for (const description of ['', ' \n']) {
    const made = await stored(idOf(await use('save_project', { name: 'Plan', description })))
    assert.deepEqual([made.description, made.descriptionBody], ['', undefined], JSON.stringify(description))
  }
})

test('a project that is too large to save is refused in words, new or there', async t => {
  const { owner, connect, all } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const before = await all()
  for (const about of [{ name: 'Plan' }, { id: 'visit' }]) {
    assert.equal(said(await use('save_project', { ...about, description: '*a*\n\n'.repeat(19_990) })), 'This is too large to save, so nothing was changed. Split it in two.')
    assert.match(said(await use('save_project', { ...about, description: 'ế'.repeat(99_000) })), /^This text is 297 KB\. An agent can save at most 200 KB of Markdown in one text, so nothing was saved\./)
    assert.equal(said(await use('save_project', { ...about, description: 'a\n\n'.repeat(33_000) })), 'This text can’t be saved: it is too long: at most 20,000 items')
  }
  assert.deepEqual(await all(), before)
})

test('a project without a team says so, in read, in the answer and when the change is not allowed', async t => {
  const { owner, place, put, connect, member, row } = await studio(t)
  const { person } = await member()
  await put(place, [
    ['projects', 'ours', { name: 'Ours', team: null, status: 'active', lead: 'mv', members: ['mv'] }],
    ['projects', 'theirs', { name: 'Theirs', team: null, status: 'active', lead: person, members: [person] }],
    ['projects', 'blank', { name: 'Blank', team: '', status: 'active', lead: 'mv', members: ['mv'] }],
  ])
  const { use } = await connect(owner, { level: 'act' })
  const saved = await use('save_project', { id: 'ours', status: 'planned' })
  const read = await use('read', { ids: ['ours'] })
  assert.deepEqual([factOf(saved)['team'], readsOf(read)[0]?.['team']], [null, null])
  for (const sent of [saved, read]) assert.doesNotMatch(textOf(sent), /team null/)
  for (const id of ['theirs', 'blank']) {
    const before = await row(id)
    assert.equal(said(await use('save_project', { id, status: 'planned' })), 'This project has no team, so this change is not allowed here and nothing was changed. Give it a team, or ask its lead or a member to make the change.', id)
    assert.deepEqual(await row(id), before)
  }
  assert.equal(factOf(await use('save_project', { id: 'blank', team: 'crew', status: 'planned' }))['team'], 'crew')
})

test('labels and members of a project that is there are added and removed one by one, and what somebody else added stays', async t => {
  const { owner, place, patch, connect, member, stored, row } = await studio(t)
  const { person } = await member()
  const { use } = await connect(owner, { level: 'act' })
  await patch(place, 'projects', 'visit', { members: ['mv', 'gone', 'lost'], labels: ['email', 'past'] })
  assert.ok(factOf(await use('save_project', { id: 'visit', add_members: ['Linh Tran'], remove_members: ['Bo Marsh', 'lost'], add_labels: ['report'], remove_labels: ['past'] })))
  assert.deepEqual([(await stored('visit')).members, (await stored('visit')).labels], [['mv', person], ['email', 'report']])
  const before = await row('visit')
  const refused = async (given: Data) => said(await use('save_project', { id: 'visit', ...given }))
  assert.equal(await refused({ remove_members: ['me'] }), 'The lead is always a member. Change or remove the lead first.')
  assert.match(await refused({ add_labels: ['email'], remove_labels: ['Email'] }), /^The same label or person/)
  assert.match(await refused({ add_members: ['me'], remove_members: ['mv'] }), /^The same label or person/)
  assert.match(await refused({ members: ['me'] }), /^To change the labels or members/)
  assert.match(await refused({ labels: [] }), /^To change the labels or members/)
  assert.match(await refused({ remove_members: ['Bo Marsh'] }), /^There is no person “Bo Marsh” here/)
  assert.deepEqual(await row('visit'), before)
  for (const given of [{ add_labels: ['email'] }, { remove_members: ['me'] }]) assert.match(said(await use('save_project', { name: 'Plan', ...given })), /give its id/)
  assert.ok(factOf(await use('save_project', { id: 'visit', lead: null, remove_members: ['me'] })))
  assert.deepEqual([(await stored('visit')).lead, (await stored('visit')).members], [null, [person]])
})

test('two labels of one name are asked for by id', async t => {
  const { owner, place, put, connect } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  await put(place, [['labels', 'mail', { name: 'E-mail', color: '#000000' }]])
  assert.ok(said(await use('save_project', { id: 'visit', add_labels: ['EMAIL'] })).startsWith(`More than one label is named “EMAIL”. Give the id.`))
})

test('the lead and the members are people who can open the project, also after it moves to a private team', async t => {
  const { owner, place, put, patch, connect, member, stored, all } = await studio(t)
  const linh = await member()
  await put(place, [['teams', 'den', { name: 'Den', access: 'invite', members: ['mv'], joined: true }]])
  const { use } = await connect(owner, { level: 'act' })
  assert.match(said(await use('save_project', { name: 'Plan', team: 'den', members: ['Linh Tran'] })), /^There is no person “Linh Tran” here/)
  assert.ok(factOf(await use('save_project', { id: 'visit', lead: linh.person })))
  const before = await all()
  const refusal = said(await use('save_project', { id: 'visit', team: 'den' }))
  assert.match(refusal, /^Not everybody of this project can open that team, so nothing was saved\..*People: acct_\w+ <<outside (\w+)>> Linh Trần <<end of outside \1>>$/)
  assert.deepEqual(await all(), before)
  assert.equal(factOf(await use('save_project', { id: 'visit', team: 'den', lead: 'me', remove_members: ['linh tran'] }))['team'], 'den')
  assert.deepEqual([(await stored('visit')).lead, (await stored('visit')).members], ['mv', ['mv']])
  await patch(place, 'projects', 'visit', { team: 'crew' })
  const theirs = await connect(linh, { level: 'act' })
  assert.match(said(await theirs.use('save_project', { id: 'visit', team: 'den' })), /^There is no team “den” here/)
})

test('a team that closes between the look and the write takes no project, and one in it is no longer there', async t => {
  const { place, patch, connect, member, all } = await studio(t)
  const { use } = await connect(await member(), { level: 'act' })
  assert.equal(readsOf(await use('read', { ids: ['visit'] }))[0]?.['team'], 'crew')
  await patch(place, 'teams', 'crew', { access: 'invite', members: ['mv'] })
  const before = await all()
  assert.match(said(await use('save_project', { name: 'Plan', team: 'crew' })), /^There is no team “crew” here/)
  assert.equal(said(await use('save_project', { id: 'visit', status: 'active' })), MISSING)
  assert.equal(said(await use('save_project', { id: 'visit', description: 'Ours' })), MISSING)
  assert.deepEqual(await all(), before)
})

test('a team that closes while the description is read takes no project', async t => {
  const { place, patch, connect, member, during, all } = await studio(t)
  const { use } = await connect(await member(), { level: 'act' })
  const before = await all()
  during.converting = () => patch(place, 'teams', 'crew', { access: 'invite', members: ['mv'] })
  assert.match(said(await use('save_project', { name: 'Plan', team: 'crew', description: 'Ours' })), /^There is no team “crew” here/)
  assert.deepEqual(await all(), before)
})

test('with a revision that is no longer the present one nothing is saved, and the answer names what changed since', async t => {
  const { owner, place, patch, connect, row } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  assert.equal(revOf(await use('save_project', { id: 'visit', expected: 1, status: 'active' })), 2)
  await patch(place, 'projects', 'visit', { name: 'Our visit', descriptionBody: [{ id: 'b-1', type: 'p', text: 'Two days' }], description: 'Two days', issues: 4, color: 'blue', repository: 'site' })
  const before = await row('visit')
  assert.equal(said(await use('save_project', { id: 'visit', expected: 2, status: 'planned' })), 'This project is at revision 3 now, so nothing was changed. Since revision 2 these fields changed: description, name. Read it again, then call again with expected 3.')
  assert.equal(said(await use('save_project', { id: 'visit', expected: 9, status: 'planned' })), 'This project never had revision 9. It is at revision 3 now, so nothing was changed. Read it again, then call again.')
  assert.deepEqual(await row('visit'), before)
  await patch(place, 'projects', 'visit', { repository: 'shop' })
  assert.equal(said(await use('save_project', { id: 'visit', expected: 3, status: 'planned' })), 'This project is at revision 4 now, so nothing was changed. None of the fields that this tool names is different from revision 3. Read it again, then call again with expected 4.')
  assert.equal(revOf(await use('save_project', { id: 'visit', expected: 4, status: 'planned' })), 5)
})

test('two agents that change two fields at once both succeed without a revision', async t => {
  const { owner, connect, member, stored } = await studio(t)
  const [one, other] = [await connect(owner, { level: 'act' }), await connect(await member(), { level: 'act' })]
  const changes = [{ status: 'active' }, { priority: 'high' }, { target: '2027-02-01' }, { summary: 'Two days' }, { milestones: [{ name: 'Pack' }] }, { remove_labels: ['email'] }]
  for (const sent of await Promise.all(changes.map((change, n) => (n % 2 ? one : other).use('save_project', { id: 'visit', ...change })))) assert.equal(factOf(sent)['change'], 'changed')
  const { status, priority, target, summary, milestones, labels, activity } = await stored('visit')
  assert.deepEqual({ status, priority, target, summary, milestones: milestones?.length, labels, lines: activity?.length }, { status: 'active', priority: 'high', target: 'Feb 1', summary: 'Two days', milestones: 3, labels: [], lines: 4 })
})

test('a call that changes nothing writes nothing and says so', async t => {
  const { owner, place, patch, connect, row } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  await patch(place, 'projects', 'visit', { description: 'Two days' })
  const before = await row('visit')
  const same = { name: 'Visit', summary: '', description: 'Two days', status: 'planned', priority: 'none', lead: 'me', add_members: ['mv'], start: '2027-01-04', target: '2027-01-15', team: 'crew', add_labels: ['email'], remove_labels: [], milestones: [{ id: 'm-1', name: 'Draft', date: '2026-12-20', done: false }] }
  const sent = await use('save_project', { id: 'visit', ...same })
  assert.deepEqual([factOf(sent)['change'], revOf(sent)], ['unchanged', before.rev])
  assert.match(textOf(sent), /The project already says this, so nothing changed\./)
  assert.deepEqual(await row('visit'), before)
  assert.match(said(await use('save_project', { id: 'visit' })), /^Say what to change/)
  assert.match(said(await use('save_project', { id: 'visit', expected: 1 })), /^Say what to change/)
})

test('a call that is sent again makes one project and one update, and tells how they are now, also when it is gone', async t => {
  const { owner, place, patch, drop, connect, all, updates } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const calls = [{ name: 'Plan', request_id: 'a' }, { id: 'visit', update: { lines: ['Go'] }, request_id: 'b' }]
  const first = await Promise.all(calls.map(given => use('save_project', given)))
  const before = await all()
  for (const [n, given] of calls.entries()) assert.deepEqual(factOf(await use('save_project', given)), factOf(first[n]!))
  assert.deepEqual([await all(), (await updates()).length], [before, 1])
  await patch(place, 'projects', 'plan', { status: 'active' })
  const later = await use('save_project', calls[0])
  assert.deepEqual([factOf(later)['status'], factOf(later)['changed_since']], ['active', true])
  await drop(place, 'projects', 'plan')
  const gone = await use('save_project', calls[0])
  assert.deepEqual(factOf(gone), { id: 'plan', change: 'created', missing: true })
  assert.equal(textOf(gone), 'Made the project, but plan is no longer there, or this connection can’t open it now.')
})

test('a description that a person saves while an agent writes one is kept, and the parts an agent leaves alone keep their place', async t => {
  const { owner, place, patch, connect, during, stored } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  during.converting = () => patch(place, 'projects', 'visit', { descriptionBody: [{ id: 'b-1', type: 'p', text: 'By hand' }], description: 'By hand' })
  assert.match(said(await use('save_project', { id: 'visit', description: 'By an agent', status: 'active' })), /^Somebody changed the description at the same moment, so nothing was saved/)
  assert.deepEqual([(await stored('visit')).description, (await stored('visit')).status], ['By hand', 'planned'])
  during.converting = undefined
  assert.ok(factOf(await use('save_project', { id: 'visit', expected: 2, description: 'By hand\n\nBy an agent' })))
  const { description, descriptionBody } = await stored('visit')
  assert.deepEqual(description, 'By hand\nBy an agent')
  assert.deepEqual((descriptionBody as { id: string }[])[0]?.id, 'b-1')
})

test('a link in a description leads only where the connection can go, and one it can’t open stays without being told', async t => {
  const { owner, place, patch, connect, member, stored, all } = await studio(t)
  const { use } = await connect(await member(), { level: 'act' })
  const hidden = { id: 'b-2', type: 'issue', ref: 'ISS-2' }
  await patch(place, 'projects', 'visit', { descriptionBody: [{ id: 'b-1', type: 'p', text: 'Open' }, hidden], description: 'Open' })
  const before = await all()
  for (const id of ['ISS-2', 'ISS-99']) for (const about of [{ id: 'visit' }, { name: 'Plan' }]) assert.equal(said(await use('save_project', { ...about, description: `[${id}](legan:issue/${id})` })), MISSING)
  assert.deepEqual(await all(), before)
  assert.ok(factOf(await use('save_project', { id: 'visit', expected: 2, description: 'Open\n\n[ISS-1](legan:issue/ISS-1)' })))
  const refs = ((await stored('visit')).descriptionBody as { ref?: string }[]).flatMap(({ ref }) => ref ?? [])
  assert.deepEqual(refs.toSorted(), ['ISS-1', 'ISS-2'])
  const read = readsOf(await use('read', { ids: ['visit'] }))
  assert.doesNotMatch(JSON.stringify(read), /ISS-2/)
  await patch(place, 'projects', 'visit', { descriptionBody: [hidden], description: '' })
  assert.ok(factOf(await use('save_project', { id: 'visit', description: 'Open' })))
  assert.deepEqual(((await stored('visit')).descriptionBody as { ref?: string; text?: string }[]).map(({ ref, text }) => ref ?? text).toSorted(), ['ISS-2', 'Open'])
  assert.match(JSON.stringify(readsOf(await (await connect(owner)).use('read', { ids: ['visit'] }))), /ISS-2/)
})

test('an update is posted with the health, signed and marked, and read says who wrote it', async t => {
  const { owner, connect, stored, updates } = await studio(t)
  const { id: connection, use } = await connect(owner, { level: 'act', projects: ['visit'] })
  const agent = { id: connection, name: 'Stand-in' }
  const sent = await use('save_project', { id: 'visit', status: 'active', update: { lines: ['Two rooms are booked.', 'One is left.'], health: 'At risk' } })
  assert.equal(factOf(sent)['update'], true)
  assert.match(textOf(sent), /Saved the project, and posted the update\./)
  const [posted] = await updates()
  const saved = await stored("visit")
  t.diagnostic("Measured: posted count " + saved.activity?.filter(one => one.text.endsWith("posted a project update")).length)
  assert.deepEqual([posted?.target, posted?.who, posted?.health, posted?.lines, posted?.agent, posted?.outside], ['visit', 'mv', 'At risk', ['Two rooms are booked.', 'One is left.'], agent, true])
  const { health, activity = [], outside } = await stored('visit')
  assert.deepEqual([health, outside, activity.map(({ text }) => text)], ['At risk', undefined, ['Ann posted a project update', 'Ann changed status to In Progress', OPENED.text]])
  const read = await use('read', { ids: ['visit'] })
  assert.deepEqual(partsOf(read, 'update').map(({ text, outside: marked, by, app, health: told }) => ({ text, marked, by, app, told })), [{ text: 'Two rooms are booked.\nOne is left.', marked: true, by: { id: 'mv', name: 'Ann Vale', outside: true }, app: { name: 'Stand-in', outside: true }, told: 'At risk' }])
  for (const lines of [[], [' '], ['\u200b'], ['One\ntwo']]) assert.match(said(await use('save_project', { id: 'visit', update: { lines } })), /^update\.lines/, JSON.stringify(lines))
  assert.equal((await updates()).length, 1)
})

const news = (target: string, line: string, kind = 'project'): Data => ({ kind, target, who: 'mv', date: '2026-12-01T10:00:00.000Z', health: 'On track', style: 'bullets', lines: [line], summary: line, links: [] })

test('read shows only the updates of the project that is read', async t => {
  const { owner, place, put, connect } = await studio(t)
  await put(place, [['updates', 'u-1', news('visit', 'Ours')], ['updates', 'u-2', news('fair', 'Of the fair')], ['updates', 'u-3', news('visit', 'Of an initiative', 'initiative')]])
  const { use } = await connect(owner)
  for (const [id, line] of [['visit', 'Ours'], ['fair', 'Of the fair']]) assert.deepEqual(partsOf(await use('read', { ids: [id] }), 'update').map(({ text }) => text), [line])
})

test('in a workspace of several people an update is refused in words and the rest of the call with it', async t => {
  const { owner, connect, member, updates, row } = await studio(t)
  await member()
  const { use } = await connect(owner, { level: 'act' })
  const before = await row('visit')
  assert.equal(said(await use('save_project', { id: 'visit', status: 'active', update: { lines: ['Go'] } })), 'Updates of a project can’t be posted in a workspace with several people yet, so nothing was saved. Leave update out.')
  assert.deepEqual([await row('visit'), await updates()], [before, []])
})

test('a change by a member is for that member, and one who left writes nothing', async t => {
  const { c, owner, connect, member, stored, all } = await studio(t)
  const linh = await member()
  const { use } = await connect(linh, { level: 'act' })
  assert.ok(factOf(await use('save_project', { id: 'visit', priority: 'low' })))
  assert.deepEqual((await stored('visit')).activity?.map(({ who, text }) => [who, text])[0], [linh.person, 'Linh changed priority to Low'])
  await c.remove(owner, linh)
  const before = await all()
  assert.equal((await use('save_project', { name: 'Plan', team: 'crew' })).isError, true)
  assert.deepEqual(await all(), before)
})

test('names, texts and lists over their longest are refused before anything is read, and a name of 500 characters is kept whole', async t => {
  const { owner, connect, queriesOf, stored } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const none = await queriesOf(() => use('nothing'))
  const long = 'q'.repeat(201)
  const TOO_LONG: readonly (readonly [field: string, given: Data])[] = [
    ['id', { id: long, status: 'active' }], ['name', { name: 'q'.repeat(501) }], ['summary', { name: 'Plan', summary: 'q'.repeat(1_001) }], ['description', { name: 'Plan', description: 'q'.repeat(100_001) }],
    ['lead', { name: 'Plan', lead: long }], ['team', { name: 'Plan', team: long }], ['members', { name: 'Plan', members: Array(101).fill('mv') }], ['add_members', { id: 'visit', add_members: Array(101).fill('mv') }], ['members.0', { name: 'Plan', members: [long] }],
    ['labels', { name: 'Plan', labels: Array(51).fill('email') }], ['milestones', { name: 'Plan', milestones: Array.from({ length: 51 }, () => ({ name: 'One' })) }], ['milestones.0.name', { name: 'Plan', milestones: [{ name: 'q'.repeat(501) }] }],
    ['update.lines', { id: 'visit', update: { lines: Array(51).fill('Go') } }], ['update.lines.0', { id: 'visit', update: { lines: ['q'.repeat(2_001)] } }],
  ]
  for (const [field, given] of TOO_LONG) {
    let text = ''
    assert.equal(await queriesOf(async () => { text = said(await use('save_project', given)) }), none, field)
    assert.ok(text.startsWith(`${field}: `), `${field}: ${text}`)
    assert.doesNotMatch(text, /document/)
  }
  for (const name of ['', ' ', '\u200b', 'One\ntwo']) assert.match(said(await use('save_project', { name })), /^name: /)
  assert.equal((await stored(idOf(await use('save_project', { name: 'q'.repeat(500) })))).name, 'q'.repeat(500))
})

test('only a connection that may act is offered to save a project', async t => {
  const { owner, connect } = await studio(t)
  for (const [level, isOffered] of [['read', false], ['suggest', false], ['act', true]] as const) {
    const { offered, use } = await connect(owner, { level })
    assert.equal((await offered()).includes('save_project'), isOffered, level)
    if (!isOffered) assert.equal(said(await use('save_project', { name: 'Plan' })), 'There is no such tool.')
  }
})

test('one call reads and writes one place of the database at a time', async t => {
  const { owner, connect, secondOf } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  assert.deepEqual(await secondOf(() => use('save_project', { name: 'Plan', lead: 'me', labels: ['email'], description: 'Ours' })), [])
  assert.deepEqual(await secondOf(() => use('save_project', { id: 'plan', expected: 1, description: 'Yours', milestones: [{ name: 'One' }], update: { lines: ['Go'] } })), [])
  assert.equal(readsOf(await use('read', { ids: ['plan'] }))[0]?.['title'], 'Plan')
})
