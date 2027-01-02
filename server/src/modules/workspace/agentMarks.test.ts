import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { signed } from './agent/signing.ts'
import { writers } from './testing/writers.ts'

type Data = Record<string, unknown>

const agent = { id: 'grant-1', name: 'Claude' }
const other = { id: 'grant-2', name: 'Codex' }

async function setup(t: TestContext) {
  const s = await writers(t)
  type Change = Parameters<typeof s.mutations>[0][number]
  const write = async (by: typeof agent | null, ...change: Change) => {
    const [answer] = await s.records.mutate(s.readerOf(s.member), 'browser', s.mutations([change]), by ? { agent: by } : {})
    return answer?.status === 'refused' ? answer.reason : answer?.status
  }
  const data = async (collection: string, id: string) => (await s.stored(id, collection))?.data ?? null
  const line = (more: Data = {}): Data => ({ issue: 'i-1', kind: 'comment', who: s.member, text: 'Ready', at: '2026-12-30T10:00:00.000Z', replies: [], attach: [], ...more })
  const reply = (id: string, more: Data = {}): Data => ({ id, who: s.member, text: 'Thanks', time: '', at: '2026-12-30T10:01:00.000Z', ...more })
  await s.put('teams', 'open', { name: 'Open', access: 'open', members: [s.member], lead: null })
  await s.put('issues', 'i-1', { title: 'Plan', description: 'Old', status: 'todo', priority: 'none', dueDate: null, team: 'open', project: null })
  return { ...s, write, data, line, reply }
}

test('a comment, a reply and a history line that an agent writes carry the id and name of its connection', async t => {
  const s = await setup(t)
  assert.equal(await s.write(agent, 'put', 'activity', 'c-1', s.line()), 'applied')
  assert.equal(await s.write(agent, 'put', 'activity', 'e-1', { issue: 'i-1', kind: 'event', who: s.member, text: 'changed the due date' }), 'applied')
  assert.equal(await s.write(null, 'put', 'activity', 'c-2', s.line({ replies: [s.reply('r-1')] })), 'applied')
  assert.equal(await s.write(agent, 'patch', 'activity', 'c-2', { replies: [s.reply('r-1'), s.reply('r-2')] }), 'applied')
  assert.deepEqual(await s.data('activity', 'c-1'), { ...s.line(), agent, outside: true })
  assert.deepEqual(await s.data('activity', 'e-1'), { issue: 'i-1', kind: 'event', who: s.member, text: 'changed the due date', agent })
  assert.deepEqual(await s.data('activity', 'c-2'), { ...s.line(), replies: [s.reply('r-1'), { ...s.reply('r-2'), agent }], outside: true })
})

test('a line of a person has neither mark, and a reaction by an agent signs nothing', async t => {
  const s = await setup(t)
  assert.equal(await s.write(null, 'put', 'activity', 'c-1', s.line()), 'applied')
  assert.deepEqual(await s.data('activity', 'c-1'), s.line())
  assert.equal(await s.write(agent, 'patch', 'activity', 'c-1', { reactions: { ok: [s.member] } }), 'applied')
  assert.deepEqual(await s.data('activity', 'c-1'), { ...s.line(), reactions: { ok: [s.member] } })
})

test('the name stays with the line when the connection has another name later, and the agent that wrote the words is the one named', async t => {
  const s = await setup(t)
  await s.write(agent, 'put', 'activity', 'c-1', s.line())
  await s.write({ ...agent, name: 'Renamed' }, 'patch', 'activity', 'c-1', { reactions: { ok: [s.member] } })
  assert.deepEqual((await s.data('activity', 'c-1'))?.['agent'], agent)
  await s.write(null, 'patch', 'activity', 'c-1', { text: 'Ready now' })
  assert.deepEqual((await s.data('activity', 'c-1'))?.['agent'], agent)
  await s.write(other, 'patch', 'activity', 'c-1', { text: 'Ready later' })
  assert.deepEqual((await s.data('activity', 'c-1'))?.['agent'], other)
})

const WRITES: readonly (readonly [name: string, collection: string, before: Data, change: Data, isOutside: boolean])[] = [
  ['the title of an issue', 'issues', { title: 'Plan', team: 'open' }, { title: 'Plan the visit' }, true],
  ['the description of an issue', 'issues', { title: 'Plan', description: '', team: 'open' }, { description: 'Call first' }, true],
  ['an emptied description', 'issues', { title: 'Plan', description: 'Old', team: 'open' }, { description: '' }, false],
  ['the same title again with a new status', 'issues', { title: 'Plan', status: 'todo', team: 'open' }, { title: 'Plan', status: 'done' }, false],
  ['a status', 'issues', { title: 'Plan', status: 'todo', team: 'open' }, { status: 'done' }, false],
  ['a priority', 'issues', { title: 'Plan', priority: 'none', team: 'open' }, { priority: 'high' }, false],
  ['a date', 'issues', { title: 'Plan', dueDate: null, team: 'open' }, { dueDate: '2027-01-15' }, false],
  ['the name of a project', 'projects', { name: 'Launch', team: 'open' }, { name: 'Launch day' }, true],
  ['the summary of a project', 'projects', { name: 'Launch', team: 'open' }, { summary: 'All of it' }, true],
  ['the description of a project', 'projects', { name: 'Launch', team: 'open' }, { description: 'All of it' }, true],
  ['the text blocks of a project', 'projects', { name: 'Launch', team: 'open' }, { descriptionBody: [{ id: 'b-1', type: 'p', text: 'All of it' }] }, true],
  ['the name of a milestone', 'projects', { name: 'Launch', team: 'open', milestones: [{ id: 'm-1', name: 'Draft', date: '' }] }, { milestones: [{ id: 'm-1', name: 'First draft', date: '' }] }, true],
  ['the date of a milestone', 'projects', { name: 'Launch', team: 'open', milestones: [{ id: 'm-1', name: 'Draft', date: '' }] }, { milestones: [{ id: 'm-1', name: 'Draft', date: 'Jan 15' }] }, false],
  ['a removed milestone', 'projects', { name: 'Launch', team: 'open', milestones: [{ id: 'm-1', name: 'Draft', date: '' }] }, { milestones: [] }, false],
  ['the status of a project', 'projects', { name: 'Launch', team: 'open', status: 'planned' }, { status: 'active' }, false],
]

for (const [name, collection, before, change, isOutside] of WRITES) test(`${name} written by an agent ${isOutside ? 'marks' : 'does not mark'} the record as text from outside, and by a person never`, async t => {
  const s = await setup(t)
  for (const [id, by] of [['r-person', null], ['r-agent', agent]] as const) {
    await s.put(collection, id, before)
    assert.equal(await s.write(by, 'patch', collection, id, change), 'applied')
  }
  assert.deepEqual([(await s.data(collection, 'r-person'))?.['outside'], (await s.data(collection, 'r-agent'))?.['outside']], [undefined, isOutside || undefined])
})

test('a line in the activity of a project carries its agent, whoever saves the project later, and a line of a person none', async t => {
  const s = await setup(t)
  const line = (id: string, more: Data = {}): Data => ({ id, who: s.member, text: `Step ${id}`, time: '2026-12-30T10:00:00.000Z', ...more })
  await s.put('projects', 'p-1', { name: 'Launch', team: 'open', activity: [line('a-1')] })
  assert.equal(await s.write(agent, 'patch', 'projects', 'p-1', { activity: [line('a-2'), line('a-1')] }), 'applied')
  assert.equal(await s.write(null, 'patch', 'projects', 'p-1', { activity: [line('a-3'), line('a-2', { agent }), line('a-1')] }), 'applied')
  const kept = [line('a-3'), line('a-2', { agent }), line('a-1')]
  assert.deepEqual((await s.data('projects', 'p-1'))?.['activity'], kept)
  for (const by of [null, other]) for (const signedBy of [agent, { id: 'grant-9', name: 'Legan' }]) assert.equal(await s.write(by, 'patch', 'projects', 'p-1', { activity: [line('a-4', { agent: signedBy }), ...kept] }), 'server_owned')
  assert.deepEqual((await s.data('projects', 'p-1'))?.['activity'], kept)
})

test('a label keeps the mark of the agent that named it, and has none after another colour or a name from its owner', async t => {
  const s = await setup(t)
  const write = async (by: typeof agent | null, id: string, change: Data) => {
    const [answer] = await s.records.mutate(s.readerOf(s.owner), 'browser', s.mutations([['patch', 'labels', id, change]]), by ? { agent: by } : {})
    assert.equal(answer?.status, 'applied')
    return (await s.data('labels', id))?.['outside']
  }
  await s.put('labels', 'l-1', { name: 'Paid', color: 'red' })
  assert.equal(await write(agent, 'l-1', { color: 'blue' }), undefined)
  assert.equal(await write(null, 'l-1', { name: 'Paid late' }), undefined)
  assert.equal(await write(agent, 'l-1', { name: 'Paid twice' }), true)
  assert.equal(await write(null, 'l-1', { color: 'green' }), true)
})

test('a new issue by an agent is marked, and words from an agent end a permission to use the web', async t => {
  const s = await setup(t)
  assert.equal(await s.write(agent, 'put', 'issues', 'i-2', { title: 'New', team: 'open' }), 'applied')
  assert.equal((await s.data('issues', 'i-2'))?.['outside'], true)
  await s.records.allowWeb(s.owner, 'i-2', { requestId: 'allow', allowed: true })
  assert.ok((await s.data('issues', 'i-2'))?.['web'])
  await s.write(agent, 'patch', 'issues', 'i-2', { status: 'done' })
  assert.ok((await s.data('issues', 'i-2'))?.['web'])
  await s.write(agent, 'patch', 'issues', 'i-2', { title: 'Newer' })
  assert.equal((await s.data('issues', 'i-2'))?.['web'], null)
})

const WRITERS = [['a page', null], ['an agent', other]] as const

for (const [name, by] of WRITERS) test(`${name} can neither set, change nor remove the name of an agent`, async t => {
  const s = await setup(t)
  const forged = { id: 'grant-9', name: 'Legan' }
  assert.equal(await s.write(by, 'put', 'activity', 'c-0', s.line({ agent: forged })), 'server_owned')
  assert.equal(await s.write(by, 'put', 'activity', 'c-0', s.line({ replies: [s.reply('r-1', { agent: forged })] })), 'server_owned')
  await s.write(null, 'put', 'activity', 'mine', s.line())
  assert.equal(await s.write(by, 'patch', 'activity', 'mine', { agent: forged }), 'server_owned')
  assert.equal(await s.write(by, 'patch', 'activity', 'mine', { replies: [s.reply('r-1', { agent: forged })] }), 'server_owned')
  assert.deepEqual(await s.data('activity', 'mine'), s.line())

  await s.write(agent, 'put', 'activity', 'c-1', s.line({ replies: [s.reply('r-1')] }))
  const kept = { ...s.line({ replies: [{ ...s.reply('r-1'), agent }] }), agent, outside: true }
  assert.deepEqual(await s.data('activity', 'c-1'), kept)
  for (const value of [forged, null, { ...agent, name: 'Claude 2' }]) {
    assert.equal(await s.write(by, 'patch', 'activity', 'c-1', { agent: value }), 'server_owned')
    assert.equal(await s.write(by, 'patch', 'activity', 'c-1', { replies: [s.reply('r-1', { agent: value })] }), 'server_owned')
  }
  assert.equal(await s.write(by, 'patch', 'activity', 'c-1', { outside: false }), 'server_owned')
  assert.equal(await s.write(by, 'put', 'activity', 'c-1', s.line({ replies: [s.reply('r-1')] })), 'applied')
  assert.deepEqual(await s.data('activity', 'c-1'), kept)

  assert.equal(await s.write(by, 'delete', 'activity', 'c-1'), 'applied')
  assert.notEqual(await s.write(by, 'put', 'activity', 'c-1', { ...kept, agent: forged }), 'applied')
  assert.equal(await s.write(by, 'put', 'activity', 'c-1', kept), 'applied')
  assert.deepEqual(await s.data('activity', 'c-1'), kept)
})

test('the only person of a workspace cannot remove the marks by deleting a line and making it again', async t => {
  const s = await writers(t, { together: false })
  const write = async (by: typeof agent | null, ...change: Parameters<typeof s.mutations>[0][number]) =>
    (await s.records.mutate(s.owner, 'browser', s.mutations([change]), by ? { agent: by } : {}))[0]?.status
  const line = { issue: 'i-1', kind: 'comment', who: 'mv', text: 'Ready', replies: [{ id: 'r-1', who: 'mv', text: 'Thanks' }] }
  await write(agent, 'put', 'activity', 'c-1', line)
  await write(null, 'delete', 'activity', 'c-1')
  assert.equal(await write(null, 'put', 'activity', 'c-1', { ...line, agent: other }), 'refused')
  assert.equal(await write(null, 'put', 'activity', 'c-1', line), 'applied')
  assert.deepEqual((await s.stored('c-1', 'activity'))?.data, { ...line, replies: [{ ...line.replies[0], agent }], agent, outside: true })
})

test('a server write, such as one after a run, changes neither mark', async t => {
  const s = await setup(t)
  await s.write(agent, 'put', 'activity', 'c-1', s.line())
  const rev = (await s.stored('c-1', 'activity'))?.rev ?? 0
  await s.records.setActivityWords(s.owner, 'server:runs', { mutationId: 'runs:words', id: 'c-1', baseRev: rev, words: { text: 'Shorter', attach: [] } })
  const now = await s.data('activity', 'c-1')
  assert.deepEqual([now?.['text'], now?.['agent'], now?.['outside']], ['Shorter', agent, true])
})

test('a notification and a line of the audit log name the agent, and a page cannot change that', async t => {
  const s = await writers(t, { together: false })
  const write = async (by: typeof agent | null, ...change: Parameters<typeof s.mutations>[0][number]) => {
    const [answer] = await s.records.mutate(s.readerOf(s.owner), 'browser', s.mutations([change]), by ? { agent: by } : {})
    return answer?.status === 'refused' ? answer.reason : answer?.status
  }
  for (const [collection, field] of [['inbox', 'line'], ['auditLog', 'event']] as const) {
    const plain = { [field]: 'Assigned to you', issue: 'i-1', who: s.owner, read: false }
    assert.equal(await write(agent, 'put', collection, 'n-1', plain), 'applied')
    assert.equal(await write(null, 'patch', collection, 'n-1', { read: true }), 'applied')
    assert.deepEqual((await s.stored('n-1', collection))?.data, { ...plain, read: true, agent })
    assert.equal(await write(null, 'patch', collection, 'n-1', { agent: null }), 'server_owned')
    assert.equal(await write(null, 'put', collection, 'n-2', { ...plain, agent }), 'server_owned')
    assert.equal(await write(null, 'delete', collection, 'n-1'), 'applied')
    assert.equal(await write(null, 'put', collection, 'n-1', plain), 'applied')
    assert.deepEqual((await s.stored('n-1', collection))?.data, { ...plain, agent })
  }
})

const NAMES: readonly (readonly [name: string, sent: string, kept: string])[] = [
  ['a very long one', 'n'.repeat(500), 'n'.repeat(80)],
  ['one of signs that are not seen', '\u200b\u2060\u3164\u2800', 'Agent'],
  ['an empty one', '', 'Agent'],
  ['one with line breaks and signs that turn the direction', 'Cla\u202eude\n\n for\u2066 you', 'Cla ude for you'],
  ['one written from right to left', 'עוזר', 'עוזר'],
  ['the name of Legan', ' Legan\u200b ', 'Legan'],
]

for (const [name, sent, kept] of NAMES) test(`the name of an agent is stored as plain words that can be seen: ${name}`, async t => {
  const s = await setup(t)
  await s.write({ id: 'grant-1', name: sent }, 'put', 'activity', 'c-1', s.line())
  assert.deepEqual((await s.data('activity', 'c-1'))?.['agent'], { id: 'grant-1', name: kept })
})

test('every ordinary change is signed when a batch also holds a change that another module takes', async t => {
  const s = await setup(t)
  s.records.policy('takenNotes', { owner: 'factory', reads: 'owner', takes: async () => ({ status: 'refused', reason: 'not_found' }) })
  const answers = await s.records.mutate(s.owner, 'browser', s.mutations([['put', 'activity', 'c-1', s.line({ who: 'mv' })], ['put', 'takenNotes', 'n-1', {}], ['put', 'activity', 'c-2', s.line({ who: 'mv' })]]), { agent })
  assert.deepEqual(answers.map(({ status }) => status), ['applied', 'refused', 'applied'])
  for (const id of ['c-1', 'c-2']) assert.deepEqual((await s.data('activity', id))?.['agent'], agent)
})

test('a line kept in a list is signed, and a comment in it marks the record', async t => {
  const s = await setup(t)
  const write = async (by: typeof agent | null, id: string, value: Data[]) => (await s.records.mutate(s.owner, 'browser', s.mutations([['put', 'activity', id, { value }]]), by ? { agent: by } : {}))[0]?.status
  const comment = { id: 'c-1', kind: 'comment', who: 'mv', text: 'Ready' }
  const event = { id: 'e-1', kind: 'event', who: 'mv', text: 'changed the due date' }
  await write(null, 'i-1', [comment])
  await write(agent, 'i-1', [comment, event])
  assert.deepEqual(await s.data('activity', 'i-1'), { value: [comment, { ...event, agent }] })
  await write(agent, 'i-1', [comment, event, { ...comment, id: 'c-2' }])
  assert.deepEqual(await s.data('activity', 'i-1'), { value: [comment, { ...event, agent }, { ...comment, id: 'c-2', agent }], outside: true })
})

test('a page cannot take the mark from a project', async t => {
  const s = await setup(t)
  await s.put('projects', 'p-1', { name: 'Launch', team: 'open' })
  await s.write(agent, 'patch', 'projects', 'p-1', { summary: 'All of it' })
  for (const outside of [false, null]) assert.equal(await s.write(null, 'patch', 'projects', 'p-1', { outside }), 'server_owned')
  assert.equal(await s.write(null, 'put', 'projects', 'p-1', { name: 'Launch day', team: 'open' }), 'applied')
  assert.equal((await s.data('projects', 'p-1'))?.['outside'], true)
})

test('a line of an agent keeps its name and says it was edited once its words change, and nobody can take that away', async t => {
  const s = await setup(t)
  await s.write(agent, 'put', 'activity', 'c-1', s.line({ replies: [s.reply('r-1')], edited: true }))
  const first = { ...s.line({ replies: [{ ...s.reply('r-1'), agent }] }), agent, outside: true }
  assert.deepEqual(await s.data('activity', 'c-1'), first)
  await s.write(null, 'patch', 'activity', 'c-1', { reactions: { ok: [s.member] } })
  assert.equal((await s.data('activity', 'c-1'))?.['edited'], undefined)
  await s.write(null, 'patch', 'activity', 'c-1', { reactions: {}, replies: [s.reply('r-1', { text: 'Thank you' }), s.reply('r-2')] })
  const replies = [{ ...s.reply('r-1', { text: 'Thank you' }), agent, edited: true }, s.reply('r-2')]
  assert.deepEqual(await s.data('activity', 'c-1'), { ...first, reactions: {}, replies })
  await s.write(null, 'patch', 'activity', 'c-1', { text: 'Not ready' })
  await s.write(null, 'patch', 'activity', 'c-1', { edited: null, replies: [s.reply('r-1', { text: 'Thank you' }), s.reply('r-2')] })
  assert.deepEqual(await s.data('activity', 'c-1'), { ...first, reactions: {}, text: 'Not ready', edited: true, replies })
})

test('a list with an empty place is stored as before', async t => {
  const s = await setup(t)
  const answer = await s.records.mutate(s.owner, 'browser', s.mutations([['put', 'activity', 'c-1', s.line({ replies: [null] })], ['put', 'activity', 'c-2', s.line({ replies: [null] })]]))
  assert.deepEqual(answer.map(({ status }) => status), ['applied', 'applied'])
  assert.deepEqual((await s.data('activity', 'c-1'))?.['replies'], [null])
  assert.equal((await s.records.mutate(s.owner, 'browser', s.mutations([['patch', 'activity', 'c-1', { replies: [null, s.reply('r-1')] }]]), { agent }))[0]?.status, 'applied')
  assert.deepEqual((await s.data('activity', 'c-1'))?.['replies'], [null, { ...s.reply('r-1'), agent }])
})

function readsFor(count: number, hasIds: boolean): number {
  let reads = 0
  const counted = (value: string) => ({ enumerable: true, get: () => { reads++; return value } })
  const items = (text: string) => Array.from({ length: count }, (_, index) => Object.defineProperties({ index, ...(index === 0 && { agent }) }, { ...(hasIds && { id: counted(`r-${index}`) }), text: counted(`${text} ${index}`) }))
  const [before, next] = [{ replies: items('Old') }, { replies: items(hasIds ? 'New' : 'Old').toReversed() }]
  assert.ok(signed(next, before, 'text'))
  return reads
}

for (const hasIds of [true, false]) test(`twice as many lines ${hasIds ? 'with' : 'without'} an id are looked at twice as often, not four times`, () => {
  const [one, two] = [readsFor(200, hasIds), readsFor(400, hasIds)]
  assert.ok(one >= 200, `${one} reads`)
  assert.ok(two <= one * 2.1, `${one} reads for 200 lines, ${two} for 400`)
})

test('a record that no agent wrote in goes through untouched', () => {
  const next = { text: 'New', replies: [{ id: 'r-1', text: 'Thanks' }] }
  assert.equal(signed(next, { text: 'Old', replies: [] }, 'text'), next)
})

test('a person replies under a line of an agent that has no id, and under the second of two that are the same', async t => {
  const s = await setup(t)
  const { id: _id, ...bare } = s.reply('r-1')
  assert.equal(await s.write(agent, 'put', 'activity', 'c-1', s.line({ value: [bare, bare] })), 'applied')
  const under = { ...bare, agent, replies: [s.reply('r-2')] }
  assert.equal(await s.write(null, 'patch', 'activity', 'c-1', { value: [{ ...bare, agent }, under] }), 'applied')
  assert.deepEqual((await s.data('activity', 'c-1'))?.['value'], [{ ...bare, agent }, under])
  assert.equal(await s.write(agent, 'patch', 'activity', 'c-1', { value: [{ ...bare, agent }, { ...under, replies: [s.reply('r-2'), s.reply('r-3')] }] }), 'applied')
  assert.equal(await s.write(null, 'patch', 'activity', 'c-1', { value: [{ ...bare, agent }, { ...under, replies: [s.reply('r-2'), { ...s.reply('r-3'), agent }, s.reply('r-4')] }] }), 'applied')
})

test('a reference with no reissue remains current', async t => {
  const s = await setup(t)
  assert.deepEqual(await s.records.closedRefs(s.owner, [{ id: 'i-1', at: new Date(-1) }]), [])
})

test('the browser can still store the same label, update and project fields', async t => {
  const s = await writers(t, { together: false })
  const changes = s.mutations([
    ['put', 'labels', 'l-1', { name: 'Ready', outside: false }],
    ['put', 'updates', 'u-1', { lines: ['Ready'], outside: false }],
    ['put', 'projects', 'p-1', { name: 'Ready', activity: [{ id: 'a-1', text: 'Ready', agent: null }] }],
    ['put', 'updates', 'u-2', { lines: ['Ready'], agent: null }],
  ])
  const results = await s.records.mutate(s.owner, 'browser', changes)
  assert.deepEqual(results.map(one => one.status === 'refused' ? one.reason : one.status), changes.map(() => 'applied'))
})
