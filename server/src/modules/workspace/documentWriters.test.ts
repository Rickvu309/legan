import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { ADMIN_ADDRESS, entry, writers } from './testing/writers.ts'

type Data = Record<string, unknown>
type Setup = Awaited<ReturnType<typeof writers>>

const [O, E, V] = ['Owner', 'Can edit', 'Can view'] as const
const MINUTE = 60_000

async function setup(t: TestContext) {
  const s = await writers(t)
  const holds = (id: string, data: Data = {}) => s.put('documents', id, { owner: s.member, visibility: 'Restricted', title: id, ...data })
  const listOf = async (id: string) => (await s.stored(id))?.data?.['access']
  const own = entry(s.member, O)
  return { ...s, holds, listOf, own }
}

const plain = ({ mutationId: _id, ...answer }: Awaited<ReturnType<Setup['one']>>) => answer
const told = ({ status, ...rest }: Awaited<ReturnType<Setup['one']>>) => [status, 'reason' in rest ? rest.reason : null]

async function changesNothing(s: Setup, person: AccountId, id: string, writes: readonly Parameters<Setup['one']>[]) {
  const before = await s.stored(id)
  for (const [, op, , , data, more] of writes) {
    const answer = await s.one(person, op, 'documents', id, data, more)
    assert.deepEqual([JSON.stringify([op, data]), told(answer)], [JSON.stringify([op, data]), ['refused', 'forbidden']])
    assert.deepEqual(await s.stored(id), before)
  }
}

test('a person who can view a document changes nothing in it and hears its current value', async t => {
  const s = await setup(t)
  await s.holds('d', { access: [s.own, entry(s.colleague, V)] })
  const id = 'd'
  await changesNothing(s, s.colleague, id, [
    [s.colleague, 'patch', 'documents', id, { title: 'Two' }],
    [s.colleague, 'patch', 'documents', id, { title: 'Two' }, { baseRev: 9 }],
    [s.colleague, 'patch', 'documents', id, { access: [s.own, entry(s.colleague, E)] }, { baseRev: 1 }],
    [s.colleague, 'put', 'documents', id, { title: 'Two', visibility: 'Workspace' }, { baseRev: 1 }],
    [s.colleague, 'patch', 'documents', id, { visibility: 'Workspace' }, { baseRev: 1 }],
    [s.colleague, 'delete', 'documents', id],
  ])
  const answer = await s.one(s.colleague, 'patch', 'documents', id, { title: 'Two' })
  assert.deepEqual('record' in answer && [answer.record?.rev, answer.record?.data?.['title']], [1, 'd'])
  await s.one(s.member, 'patch', 'documents', id, { access: [s.own, entry(s.colleague, E)] }, { baseRev: 1 })
  assert.equal((await s.one(s.colleague, 'patch', 'documents', id, { title: 'Two' })).status, 'applied')
  assert.equal((await s.stored(id))?.data?.['title'], 'Two')
})

test('a person who can edit adds members who can edit or view, and nobody else', async t => {
  const s = await setup(t)
  const list = [s.own, entry(s.colleague, E)]
  await s.holds('d', { access: list })
  const wants = (access: unknown): Parameters<Setup['one']> => [s.colleague, 'patch', 'documents', 'd', { access }, { baseRev: 1 }]
  await changesNothing(s, s.colleague, 'd', [
    wants([s.own, entry(s.colleague, O)]),
    wants([...list, entry(s.admin, O)]),
    wants([...list, entry(s.stranger, V)]),
    wants([...list, entry('nobody', V)]),
    wants([...list, entry(s.admin, E), entry(s.admin, V)]),
    wants('everybody'),
  ])
  assert.equal((await s.one(...wants([...list, entry(s.admin, E)]))).status, 'applied')
  assert.equal((await s.one(s.colleague, 'patch', 'documents', 'd', { access: [...list, entry(s.admin, E), entry(s.guest, V)] }, { baseRev: 2 })).status, 'applied')
  assert.deepEqual(await s.listOf('d'), [...list, entry(s.admin, E), entry(s.guest, V)])
})

test('a guest who can edit changes the words and adds nobody', async t => {
  const s = await setup(t)
  const list = [s.own, entry(s.guest, E)]
  await s.holds('d', { access: list })
  await changesNothing(s, s.guest, 'd', [[s.guest, 'patch', 'documents', 'd', { access: [...list, entry(s.admin, V)] }, { baseRev: 1 }]])
  assert.equal((await s.one(s.guest, 'patch', 'documents', 'd', { title: 'Two' })).status, 'applied')
})

test('only the owner of a document lowers, removes, hands over, opens, moves and deletes', async t => {
  const s = await setup(t)
  await s.put('teams', 'studio', { name: 'Studio', access: 'open', members: [s.owner] })
  await s.put('projects', 'launch', { name: 'Launch', team: 'studio', members: [] })
  const list = [s.own, entry(s.colleague, E), entry(s.admin, E)]
  const given = [entry(s.colleague, O), entry(s.member, E), entry(s.admin, E)]
  const writes: Data[] = [
    { access: list.slice(0, 2) },
    { access: [s.own, entry(s.colleague, E), entry(s.admin, V)] },
    { owner: s.colleague, access: given },
    { visibility: 'Workspace' },
    { visibility: 'Studio', team: 'studio' },
    { visibility: 'Studio', project: 'launch' },
    { draft: true },
  ]
  for (const [at, data] of writes.entries()) {
    const id = `d${at}`
    await s.holds(id, { access: list })
    await changesNothing(s, s.colleague, id, [[s.colleague, 'patch', 'documents', id, data, { baseRev: 1 }], [s.colleague, 'delete', 'documents', id]])
    assert.equal((await s.one(s.member, 'patch', 'documents', id, data, { baseRev: 1 })).status, 'applied', JSON.stringify(data))
    const now = (await s.stored(id))?.data
    for (const [field, value] of Object.entries(data)) assert.deepEqual(now?.[field], value)
  }
  assert.equal((await s.one(s.member, 'delete', 'documents', 'd0')).status, 'applied')
  assert.equal((await s.stored('d0'))?.deleted, true)
})

test('of two changes to one person the smaller right holds in both orders', async t => {
  const s = await setup(t)
  const without = [s.own]
  const lowered = [s.own, entry(s.colleague, V)]
  for (const [at, [first, second, end]] of ([[without, lowered, without], [lowered, without, without]] as const).entries()) {
    const id = `d${at}`
    await s.holds(id, { access: [s.own, entry(s.colleague, E)] })
    for (const access of [first, second]) await s.one(s.member, 'patch', 'documents', id, { access }, { baseRev: 1 })
    assert.deepEqual(await s.listOf(id), end)
  }
  await s.holds('three', { access: [s.own, entry(s.colleague, V)] })
  await s.one(s.member, 'patch', 'documents', 'three', { access: without }, { baseRev: 1 })
  await s.one(s.member, 'patch', 'documents', 'three', { access: [s.own, entry(s.colleague, E)] }, { baseRev: 1 })
  assert.deepEqual(await s.listOf('three'), without)
})

test('two additions from one starting point are both kept, also within one batch', async t => {
  const s = await setup(t)
  const list = [s.own, entry(s.colleague, E)]
  const [one, two] = [[...list, entry(s.admin, V)], [...list, entry(s.guest, V)]]
  await s.holds('d', { access: list })
  await s.one(s.member, 'patch', 'documents', 'd', { access: one }, { baseRev: 1 })
  assert.equal((await s.one(s.colleague, 'patch', 'documents', 'd', { access: two }, { baseRev: 1 })).status, 'applied')
  await s.holds('e', { access: list })
  const answers = await s.send(s.member, ['patch', 'documents', 'e', { access: one }, { baseRev: 1 }], ['patch', 'documents', 'e', { access: two }, { baseRev: 1 }])
  assert.deepEqual(answers.map(({ status }) => status), ['applied', 'applied'])
  for (const id of ['d', 'e']) assert.deepEqual(await s.listOf(id), [...one, entry(s.guest, V)])
})

test('a change of the list names the state it started from', async t => {
  const s = await setup(t)
  const list = [s.own, entry(s.colleague, E)]
  const wider = [...list, entry(s.admin, V)]
  await s.holds('d', { access: list })
  const tries: [Parameters<Setup['one']>[5], string][] = [[undefined, 'conflict'], [{ from: { access: [s.own] } }, 'conflict'], [{ baseRev: 7 }, 'conflict'], [{ from: { access: list } }, 'applied']]
  for (const [more, status] of tries) {
    const answer = await s.one(s.member, 'patch', 'documents', 'd', { access: wider }, more)
    assert.equal(answer.status, status)
    if (status === 'conflict') assert.deepEqual('record' in answer && answer.record?.data?.['access'], list)
  }
  assert.deepEqual(await s.listOf('d'), wider)
  const mixed = await s.one(s.member, 'patch', 'documents', 'd', { title: 'Two', access: [s.own] }, { baseRev: 1 })
  assert.equal(mixed.status, 'conflict')
  assert.deepEqual((await s.stored('d'))?.data, { owner: s.member, visibility: 'Restricted', title: 'd', access: wider })
})

test('words change without a word about the list, and a whole record keeps the list it leaves out', async t => {
  const s = await setup(t)
  const list = [s.own, entry(s.colleague, E)]
  await s.holds('d', { access: list, pinned: true })
  assert.equal((await s.one(s.colleague, 'put', 'documents', 'd', { title: 'Two' }, { baseRev: 1 })).status, 'applied')
  assert.deepEqual((await s.stored('d'))?.data, { owner: s.member, visibility: 'Restricted', title: 'Two', access: list })
  assert.equal((await s.one(s.colleague, 'patch', 'documents', 'd', { body: [{ id: 'b', text: 'Text' }] })).status, 'conflict')
  assert.deepEqual(told(await s.one(s.colleague, 'patch', 'documents', 'd', { sample: true })), ['refused', 'server_owned'])
})

test('an address on the list opens the document for nobody', async t => {
  const s = await setup(t)
  await s.holds('d')
  assert.equal((await s.one(s.member, 'patch', 'documents', 'd', { access: [s.own, { email: ADMIN_ADDRESS, role: E }] }, { baseRev: 1 })).status, 'applied')
  assert.deepEqual(told(await s.one(s.admin, 'patch', 'documents', 'd', { title: 'Two' })), ['refused', 'not_found'])
  assert.equal(await s.records.get(s.readerOf(s.admin), 'documents', 'd'), null)
})

test('a deleted document made again keeps who may open it and where it lies', async t => {
  const s = await setup(t)
  const access = [s.own, entry(s.colleague, E), entry(s.admin, V)]
  await s.holds('d', { access })
  await s.one(s.member, 'delete', 'documents', 'd')
  for (const who of [s.colleague, s.admin]) for (const op of ['put', 'patch', 'delete'] as const) assert.deepEqual(told(await s.one(who, op, 'documents', 'd', { title: 'Two' })), ['refused', 'deleted'])
  for (const who of [s.owner, s.guest]) assert.deepEqual(told(await s.one(who, 'put', 'documents', 'd', { owner: who, title: 'Two' })), ['refused', 'not_found'])
  assert.equal((await s.one(s.member, 'put', 'documents', 'd', { owner: s.member, visibility: 'Workspace', access: [s.own], title: 'Again' }, { baseRev: 2 })).status, 'applied')
  assert.deepEqual((await s.stored('d'))?.data, { owner: s.member, visibility: 'Restricted', title: 'Again', access })
  assert.equal((await s.one(s.member, 'patch', 'documents', 'd', { visibility: 'Workspace' }, { baseRev: 3 })).status, 'applied')
  assert.equal((await s.stored('d'))?.data?.['visibility'], 'Workspace')
})

test('a new document belongs to the person who writes it', async t => {
  const s = await setup(t)
  assert.equal((await s.one(s.colleague, 'put', 'documents', 'a', { title: 'New', visibility: 'Restricted' }, { baseRev: 0 })).status, 'applied')
  assert.equal((await s.stored('a'))?.data?.['owner'], s.colleague)
  for (const data of [{ owner: s.member }, { owner: s.owner }, { owner: 'mv' }, { access: [entry(s.colleague, O), entry(s.stranger, V)] }, { access: [entry(s.member, O)] }]) {
    assert.deepEqual(told(await s.one(s.colleague, 'put', 'documents', 'b', { visibility: 'Restricted', ...data })), ['refused', 'forbidden'])
  }
  assert.equal(await s.stored('b'), null)
  assert.equal((await s.one(s.colleague, 'put', 'documents', 'b', { owner: s.colleague, visibility: 'Restricted', access: [entry(s.colleague, O), entry(s.member, V)] })).status, 'applied')
  assert.equal((await s.one(s.owner, 'put', 'documents', 'c', { owner: 'mv', visibility: 'Restricted' })).status, 'applied')
  assert.equal((await s.stored('c'))?.data?.['owner'], 'mv')
})

test('a document goes only to a team or project its writer is let into', async t => {
  const s = await setup(t)
  await s.put('teams', 'open', { name: 'Open', access: 'open', members: [] })
  await s.put('teams', 'quiet', { name: 'Quiet', access: 'invite', members: [s.member] })
  await s.put('projects', 'theirs', { name: 'Theirs', team: 'quiet', members: [] })
  await s.put('projects', 'shared', { name: 'Shared', team: 'quiet', members: [s.colleague] })
  await s.put('projects', 'launch', { name: 'Launch', team: 'open', members: [s.colleague] })
  const places: [Data, boolean][] = [
    [{ visibility: 'Open', team: 'open' }, true],
    [{ visibility: 'Launch', project: 'launch' }, true],
    [{ visibility: 'Shared', project: 'shared' }, false],
    [{ visibility: 'Quiet', team: 'quiet' }, false],
    [{ visibility: 'Restricted', team: 'quiet' }, false],
    [{ visibility: 'Theirs', project: 'theirs' }, false],
    [{ visibility: 'Nowhere', team: 'nowhere' }, false],
    [{ visibility: 'Nowhere', project: 'nowhere' }, false],
  ]
  for (const [at, [place, isOpen]] of places.entries()) {
    const want = isOpen ? ['applied', null] : ['refused', 'forbidden']
    assert.deepEqual(told(await s.one(s.colleague, 'put', 'documents', `new-${at}`, { owner: s.colleague, ...place })), want)
    await s.one(s.colleague, 'put', 'documents', `old-${at}`, { owner: s.colleague, visibility: 'Restricted' })
    assert.deepEqual(told(await s.one(s.colleague, 'patch', 'documents', `old-${at}`, place, { baseRev: 1 })), want)
  }
})

test('a person who is only on the list of a project in a private team opens there their own document and one shared with them by name', async t => {
  const s = await setup(t)
  await s.put('teams', 'quiet', { name: 'Quiet', access: 'invite', members: [s.member] })
  await s.put('projects', 'shared', { name: 'Shared', team: 'quiet', members: [s.colleague] })
  const place = { visibility: 'Shared', project: 'shared' }
  await s.put('documents', 'own', { owner: s.colleague, title: 'own', ...place })
  await s.holds('named', { ...place, access: [s.own, entry(s.colleague, V)] })
  await s.holds('theirs', place)
  const opened = []
  for (const id of ['own', 'named', 'theirs']) if (await s.records.get(s.readerOf(s.colleague), 'documents', id)) opened.push(id)
  assert.deepEqual(opened, ['own', 'named'])
  assert.equal((await s.one(s.colleague, 'patch', 'documents', 'own', { title: 'Two' })).status, 'applied')
})

test('the later time of a move holds, up to a few minutes ahead of the clock', async t => {
  const s = await setup(t)
  const now = s.platform.clock.now().getTime()
  await s.holds('d', { access: [s.own, entry(s.colleague, E)], movedAt: now - MINUTE })
  const movedTo = async (who: AccountId, movedAt: unknown) => {
    await s.one(who, 'patch', 'documents', 'd', { movedAt })
    return (await s.stored('d'))?.data?.['movedAt']
  }
  assert.equal(await movedTo(s.member, now - 2 * MINUTE), now - MINUTE)
  assert.equal(await movedTo(s.colleague, now), now - MINUTE)
  assert.equal(await movedTo(s.member, 'now'), now - MINUTE)
  assert.equal(await movedTo(s.member, now), now)
  const ahead = await movedTo(s.member, now + 1000 * MINUTE)
  assert.ok(typeof ahead === 'number' && ahead > now && ahead <= s.platform.clock.now().getTime() + 5 * MINUTE)
})

test('the time of a move is set by whoever may move the document, and by nobody else', async t => {
  const s = await setup(t)
  const now = s.platform.clock.now().getTime()
  const people = [s.owner, s.admin, s.member, s.colleague, s.guest]
  for (const [at, own] of people.entries()) {
    const access = people.map(who => entry(who, who === own ? O : E))
    for (const [nth, who] of people.entries()) {
      const id = `d-${at}-${nth}`
      await s.holds(id, { owner: own, access, movedAt: now - MINUTE })
      assert.equal((await s.one(who, 'patch', 'documents', id, { title: 'Two', movedAt: now })).status, 'applied')
      const isSet = (await s.stored(id))?.data?.['movedAt'] === now
      const isMoved = (await s.one(who, 'patch', 'documents', id, { draft: true }, { baseRev: 2 })).status === 'applied'
      assert.deepEqual([at, nth, isSet, isMoved], [at, nth, own === who && who !== s.guest, own === who && who !== s.guest])
    }
    const made = await s.one(own, 'put', 'documents', `new-${at}`, { owner: own, visibility: 'Restricted', movedAt: now })
    assert.equal(made.status, 'applied')
    assert.equal((await s.stored(`new-${at}`))?.data?.['movedAt'], own === s.guest ? undefined : now)
  }
})

test('a document is linked only to an issue its writer may read, and hears one answer for a closed one and none', async t => {
  const s = await setup(t)
  for (const id of ['one', 'two', 'gone']) await s.put('issues', id, { title: id })
  await s.one(s.owner, 'delete', 'issues', 'gone')
  const no = ['refused', 'forbidden']
  for (const [at, who] of [s.member, s.guest, s.admin].entries()) {
    await s.holds(`d${at}`, { owner: who, issue: 'one' })
    await s.holds(`x${at}`, { owner: who, issue: 'one' })
    await s.one(who, 'delete', 'documents', `x${at}`)
    const before = await s.stored(`d${at}`)
    const answers = []
    for (const issue of ['two', 'gone', 'nowhere', 7, ['two']]) {
      answers.push(plain(await s.one(who, 'patch', 'documents', `d${at}`, { title: 'Two', issue })))
      assert.deepEqual(told(await s.one(who, 'put', 'documents', `d${at}`, { owner: who, issue }, { baseRev: 1 })), no)
      assert.deepEqual(told(await s.one(who, 'put', 'documents', `new${at}`, { owner: who, issue })), no)
      assert.deepEqual(told(await s.one(who, 'put', 'documents', `x${at}`, { issue })), no)
    }
    for (const answer of answers) assert.deepEqual(answer, answers[0])
    assert.deepEqual(answers[0] && told({ mutationId: 'm', ...answers[0] }), no)
    assert.deepEqual(await s.stored(`d${at}`), before)
    assert.equal(await s.stored(`new${at}`), null)
    assert.equal((await s.one(who, 'patch', 'documents', `d${at}`, { title: 'Two', issue: 'one' })).status, 'applied')
    assert.equal((await s.one(who, 'patch', 'documents', `d${at}`, { issue: null })).status, 'applied')
    assert.deepEqual(told(await s.one(who, 'patch', 'documents', `d${at}`, { issue: 'one' })), no)
    assert.equal((await s.one(who, 'put', 'documents', `x${at}`, { title: 'Again', issue: 'one' })).status, 'applied')
  }
})

test('the workspace owner links a document to an issue, also to one made before it in the batch', async t => {
  const s = await setup(t)
  await s.put('issues', 'one', { title: 'One' })
  const [linked, issue, late, gone, after] = await s.send(s.owner,
    ['put', 'documents', 'a', { owner: s.owner, issue: 'one' }],
    ['put', 'issues', 'two', { title: 'Two', team: null, project: null }],
    ['patch', 'documents', 'a', { issue: 'two' }],
    ['delete', 'issues', 'one'],
    ['patch', 'documents', 'a', { issue: 'one' }],
  )
  assert.deepEqual([linked, issue, late, gone, after].map(answer => answer && told(answer)), [['applied', null], ['applied', null], ['applied', null], ['applied', null], ['refused', 'forbidden']])
  assert.equal((await s.stored('a'))?.data?.['issue'], 'two')
})

test('the stored id of the workspace owner stays as it is when the list changes', async t => {
  const s = await setup(t)
  const mine = { person: 'mv', role: O }
  await s.holds('d', { owner: 'mv', access: [mine, entry(s.colleague, E)] })
  assert.equal((await s.one(s.colleague, 'patch', 'documents', 'd', { access: [mine, entry(s.colleague, E), entry(s.admin, V)] }, { baseRev: 1 })).status, 'applied')
  assert.equal((await s.one(s.owner, 'patch', 'documents', 'd', { access: [mine, entry(s.admin, V)] }, { baseRev: 2 })).status, 'applied')
  assert.deepEqual([(await s.stored('d'))?.data?.['owner'], await s.listOf('d')], ['mv', [mine, entry(s.admin, V)]])
})

test('a right is read as it stands after the changes of teams and projects before it in the batch', async t => {
  const s = await setup(t)
  await s.put('teams', 'quiet', { name: 'Quiet', access: 'invite', members: [s.owner, s.colleague] })
  await s.holds('d', { visibility: 'Quiet', team: 'quiet' })
  const [team, words] = await s.send(s.owner, ['patch', 'teams', 'quiet', { members: [s.colleague] }], ['patch', 'documents', 'd', { title: 'Two' }])
  assert.deepEqual([team && told(team), words && told(words)], [['applied', null], ['refused', 'not_found']])
})

test('every write to a closed or deleted document is answered like one to an id that is nowhere', async t => {
  const s = await setup(t)
  for (const id of ['closed', 'gone']) await s.holds(id)
  await s.one(s.member, 'delete', 'documents', 'gone')
  const before = [await s.stored('closed'), await s.stored('gone')]
  const tries: [Parameters<Setup['one']>[1], Data | undefined, Parameters<Setup['one']>[5]][] = [
    ['patch', { title: 'Two' }, undefined], ['patch', { title: 'Two' }, { baseRev: 9, from: { title: 'Older' } }], ['patch', { sample: true }, undefined], ['patch', undefined, undefined],
    ['put', { title: 'Two' }, { baseRev: 1 }], ['put', undefined, { baseRev: 9 }], ['delete', undefined, undefined], ['delete', undefined, { baseRev: 1 }],
  ]
  for (const who of [s.owner, s.admin, s.colleague, s.guest]) {
    for (const [op, data, more] of tries) for (const id of ['closed', 'gone', 'nowhere']) assert.deepEqual([op, id, told(await s.one(who, op, 'documents', id, data, more))], [op, id, ['refused', 'not_found']])
    for (const id of ['closed', 'gone']) assert.deepEqual(told(await s.one(who, 'put', 'documents', id, { owner: who })), ['refused', 'not_found'])
  }
  assert.deepEqual([await s.stored('closed'), await s.stored('gone')], before)
  assert.equal((await s.one(s.member, 'patch', 'documents', 'closed', { title: 'Two' })).status, 'applied')
})

test('a guest makes a closed document of their own and shares it with nobody', async t => {
  const s = await setup(t)
  await s.put('projects', 'theirs', { name: 'Theirs', members: [s.guest] })
  for (const data of [{ visibility: 'Workspace' }, { visibility: 'Theirs', project: 'theirs' }, { visibility: 'Restricted', access: [entry(s.guest, O), entry(s.member, V)] }]) {
    assert.deepEqual(told(await s.one(s.guest, 'put', 'documents', 'd', data)), ['refused', 'forbidden'])
  }
  assert.equal((await s.one(s.guest, 'put', 'documents', 'd', { visibility: 'Restricted' })).status, 'applied')
  assert.equal((await s.stored('d'))?.data?.['owner'], s.guest)
})

test('a removal and a smaller role sent at the same moment end in the removal', async t => {
  const s = await setup(t)
  const lowered = [s.own, entry(s.colleague, V)]
  await Promise.all(Array.from({ length: 6 }, async (_, at) => {
    const id = `d${at}`
    await s.holds(id, { access: [s.own, entry(s.colleague, E)] })
    const lists = at % 2 ? [[s.own], lowered] : [lowered, [s.own]]
    await Promise.all(lists.map(access => s.one(s.member, 'patch', 'documents', id, { access }, { baseRev: 1 })))
    assert.deepEqual(await s.listOf(id), [s.own])
  }))
})

test('a change of the list can start from a state written earlier in its batch', async t => {
  const s = await setup(t)
  const [first, second] = [[s.own, entry(s.admin, V)], [s.own, entry(s.admin, V), entry(s.guest, V)]]
  await s.holds('d', { access: [s.own] })
  const answers = await s.send(s.member, ['patch', 'documents', 'd', { access: first }, { baseRev: 1 }], ['patch', 'documents', 'd', { title: 'Two' }], ['patch', 'documents', 'd', { access: second }, { baseRev: 2 }])
  assert.deepEqual(answers.map(({ status }) => status), ['applied', 'applied', 'applied'])
  assert.deepEqual(await s.listOf('d'), second)
})
