import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Mutation, MutationResult, Policy } from './index.ts'
import { LIMITS } from './limits.ts'
import { applyMutations } from './mutate.ts'
import { applyInParts } from './parts.ts'
import { replayKey } from './replay.ts'
import { entry, writers } from './testing/writers.ts'

type Data = Record<string, unknown>
type Try = readonly ['put' | 'patch' | 'delete', Data | undefined, Data?]

const NOT_FOUND = { status: 'refused', reason: 'not_found', message: 'No record has this id.' }
const bare = ({ mutationId: _id, ...answer }: MutationResult) => answer

const TRIES: readonly Try[] = [
  ['patch', { title: 'Mine' }],
  ['patch', { title: 'Mine' }, { baseRev: 1 }],
  ['patch', { title: 'Mine' }, { baseRev: 9, from: { title: 'Older' } }],
  ['patch', { body: ['Mine'] }],
  ['patch', { sample: true }],
  ['patch', undefined],
  ['put', { title: 'Mine' }, { baseRev: 1 }],
  ['put', undefined, { baseRev: 9 }],
  ['delete', undefined],
  ['delete', undefined, { baseRev: 1 }],
]

test('a write to a closed or deleted document is answered like one to an id that is nowhere', async t => {
  const s = await writers(t)
  await s.put('documents', 'closed', { owner: s.member, visibility: 'Restricted', title: 'Whitby', body: ['Yarrow'] })
  await s.put('documents', 'gone', { owner: s.member, visibility: 'Restricted', title: 'Whitby' })
  await s.one(s.member, 'delete', 'documents', 'gone')
  const before = [await s.stored('closed'), await s.stored('gone')]
  for (const who of [s.owner, s.admin, s.colleague, s.guest, s.stranger]) for (const [op, data, more] of TRIES) for (const id of ['closed', 'gone', 'nowhere']) {
    assert.deepEqual([op, id, bare(await s.one(who, op, 'documents', id, data, more))], [op, id, NOT_FOUND])
  }
  for (const who of [s.owner, s.admin, s.colleague, s.guest, s.stranger]) for (const id of ['closed', 'gone']) {
    assert.deepEqual(bare(await s.one(who, 'put', 'documents', id, { owner: who, title: 'Mine' })), NOT_FOUND)
  }
  assert.deepEqual([await s.stored('closed'), await s.stored('gone')], before)
  assert.deepEqual(bare(await s.one(s.stranger, 'put', 'documents', 'new', { owner: s.stranger })), NOT_FOUND)
  const conflict = await s.one(s.member, 'patch', 'documents', 'closed', { title: 'Mine' }, { baseRev: 9 })
  assert.match(JSON.stringify(conflict), /Whitby/)
})

test('one request id from two people is two requests, and each hears their own answer again', async t => {
  const s = await writers(t)
  const same = { mutationId: 'one-id' }
  const people = [s.owner, s.member, s.colleague]
  const words = (who: string) => `Title ${people.indexOf(who as typeof s.owner)}`
  for (const [at, who] of people.entries()) {
    const send = () => s.one(who, 'put', 'documents', `d${at}`, { owner: who, visibility: 'Restricted', title: words(who) }, same)
    const [first, again] = [await send(), await send()]
    assert.deepEqual([first.mutationId, first.status, again.mutationId, again.status], ['one-id', 'applied', 'one-id', 'duplicate'])
    assert.equal(again.status === 'duplicate' && again.first.status === 'applied' && again.first.record.data?.['title'], words(who))
  }
  for (const [at, who] of people.entries()) assert.equal((await s.stored(`d${at}`))?.data?.['title'], words(who))
})

test('a request id belongs to one record', async t => {
  const s = await writers(t)
  const same = { mutationId: 'one-id' }
  for (const id of ['a', 'b']) await s.put('documents', id, { owner: s.member, visibility: 'Restricted', title: id })
  assert.equal((await s.one(s.member, 'patch', 'documents', 'a', { title: 'Whitby' }, same)).status, 'applied')
  const other = await s.one(s.member, 'patch', 'documents', 'b', { title: 'Whitby' }, same)
  assert.deepEqual([other.status, 'reason' in other && other.reason], ['refused', 'invalid_mutation'])
  assert.equal((await s.stored('b'))?.data?.['title'], 'b')
})

test('a repeated write after a right is gone tells nothing of the document', async t => {
  const s = await writers(t)
  const list = [entry(s.member, 'Owner'), entry(s.colleague, 'Can edit')]
  await s.put('documents', 'd', { owner: s.member, visibility: 'Restricted', title: 'Whitby', access: list })
  const writes: [Data, Data][] = [[{ title: 'Yarrow' }, { mutationId: 'done' }], [{ title: 'Other' }, { mutationId: 'late', baseRev: 1 }], [{ visibility: 'Workspace' }, { mutationId: 'no', baseRev: 2 }]]
  const sends = async () => {
    const answers: MutationResult[] = []
    for (const [data, more] of writes) answers.push(await s.one(s.colleague, 'patch', 'documents', 'd', data, more))
    return answers
  }
  assert.deepEqual((await sends()).map(({ status }) => status), ['applied', 'conflict', 'refused'])
  const again = await sends()
  assert.deepEqual(again.map(answer => answer.status === 'duplicate' && answer.first.status), ['applied', 'conflict', 'refused'])
  for (const answer of again) assert.match(JSON.stringify(answer), /Yarrow/)
  await s.one(s.member, 'patch', 'documents', 'd', { access: list.slice(0, 1) }, { baseRev: 2 })
  assert.deepEqual((await sends()).map(bare), writes.map(() => NOT_FOUND))
})

test('a write to a document that closes for its writer later in the batch is done and answers without its content', async t => {
  const s = await writers(t)
  await s.put('teams', 'quiet', { name: 'Quiet', access: 'invite', members: [s.owner, s.member] })
  await s.put('documents', 'd', { owner: s.member, visibility: 'Quiet', team: 'quiet', title: 'Whitby' })
  const [words, team, late] = await s.send(s.owner, ['patch', 'documents', 'd', { title: 'Yarrow' }], ['patch', 'teams', 'quiet', { members: [s.member] }], ['patch', 'documents', 'd', { title: 'Late' }])
  assert.deepEqual(words && bare(words), { status: 'applied', seq: 0, record: { collection: 'documents', id: 'd', data: null, rev: 0, deleted: true } })
  assert.equal(team?.status, 'applied')
  assert.deepEqual(late && bare(late), NOT_FOUND)
  assert.equal((await s.stored('d'))?.data?.['title'], 'Yarrow')
})

test('a request id belongs to one record within a batch too', async t => {
  const s = await writers(t)
  const same = { mutationId: 'one-id' }
  const answers = await s.send(s.member, ['put', 'documents', 'a', { title: 'A' }, same], ['put', 'documents', 'b', { title: 'B' }, same], ['put', 'documents', 'a', { title: 'A' }, same])
  assert.deepEqual(answers.map(answer => ['reason' in answer ? answer.reason : answer.status, answer.mutationId]), [['applied', 'one-id'], ['invalid_mutation', 'one-id'], ['duplicate', 'one-id']])
  assert.equal(await s.stored('b'), null)
})

test('the answer about a project leaves out the text of its files, as a reading does', async t => {
  const s = await writers(t)
  const files = [{ fileId: 'one', text: 'Whitby', excerpt: 'Whitby' }]
  const answer = await s.one(s.owner, 'put', 'projects', 'p', { name: 'One', team: null, members: [s.owner], files })
  assert.deepEqual(answer.status === 'applied' && answer.record.data?.['files'], [{ fileId: 'one' }])
  assert.deepEqual((await s.stored('p', 'projects'))?.data?.['files'], files)
})

test('an answer holds no running number of the workspace', async t => {
  const s = await writers(t)
  for (const who of [s.owner, s.member, s.guest]) {
    const id = `of-${who}`
    const send = () => s.one(who, 'put', 'documents', id, { owner: who, visibility: 'Restricted' }, { mutationId: 'first' })
    const [first, again] = [await send(), await send()]
    assert.equal(first.status === 'applied' && first.seq, 0)
    assert.equal(again.status === 'duplicate' && again.first.status === 'applied' && again.first.seq, 0)
  }
})

test('records without a rule for several writers are the workspace owner’s to change', async t => {
  const s = await writers(t)
  await s.put('issues', 'i', { title: 'Whitby' })
  for (const who of [s.admin, s.member, s.guest, s.stranger]) for (const collection of ['issues', 'storeValues', 'deckTemplates', 'activity', 'documentVersions', 'unheard']) {
    for (const op of ['put', 'patch', 'delete'] as const) assert.deepEqual(bare(await s.one(who, op, collection, 'i', { title: 'Mine' })), NOT_FOUND)
  }
  assert.equal((await s.stored('i', 'issues'))?.data?.['title'], 'Whitby')
  assert.equal((await s.one(s.owner, 'patch', 'issues', 'i', { title: 'Mine' })).status, 'applied')
  const deleted = await s.one(s.owner, 'delete', 'issues', 'i')
  assert.deepEqual(deleted.status === 'applied' && deleted.record, { collection: 'issues', id: 'i', data: null, rev: 3, deleted: true })
})

test('several answers come back in the order sent, closed ones among them', async t => {
  const s = await writers(t)
  await s.put('documents', 'closed', { owner: s.member, visibility: 'Restricted' })
  const answers = await s.send(s.colleague, ['put', 'documents', 'a', { title: 'A' }], ['patch', 'documents', 'closed', { title: 'B' }], ['put', 'issues', 'i', {}], ['put', 'documents', 'c', { title: 'C' }], ['put', 'documents', ' ', {}])
  assert.deepEqual(answers.map(answer => ['reason' in answer ? answer.reason : answer.status]), [['applied'], ['not_found'], ['not_found'], ['applied'], ['invalid_id']])
  assert.equal(new Set(answers.map(({ mutationId }) => mutationId)).size, 5)
})

const script = [
  ['put', 'documents', 'd', { title: 'One', visibility: 'Restricted', owner: 'other' }],
  ['put', 'documents', 'd', { title: 'One', visibility: 'Restricted', owner: 'other' }, { mutationId: 'twice' }],
  ['put', 'documents', 'd', { title: 'One' }, { mutationId: 'twice' }],
  ['patch', 'issues', 'nowhere', { title: 'Two' }, { mutationId: 'twice' }],
  ['patch', 'documents', 'd', { title: 'Two', access: 'any', movedAt: 9e15 }, { baseRev: 7 }],
  ['patch', 'documents', 'd', { title: 'Two', access: 'any', movedAt: 9e15 }],
  ['patch', 'documents', 'nowhere', { title: 'Two' }],
  ['patch', 'documents', 'd', { sample: true }],
  ['delete', 'documents', 'd'],
  ['put', 'documents', 'd', { visibility: 'Workspace' }],
  ['put', 'storeValues', 'v', { value: 1 }],
  ['put', 'documents', ' ', {}],
] as const

const same = (text: string, account: string) => text.replaceAll(account, 'me')
const seqs = (text: string) => text.replaceAll(/"seq":\d+/g, '"seq":1')

test('one person alone gets the answers and the records the account id gets', async t => {
  const [one, other] = [await writers(t, { together: false }), await writers(t, { together: false })]
  const rows = async (s: typeof one) => same(JSON.stringify((await s.db.query('select collection, id, op, data, rev, origin, mutation_id from workspace_changes where account_id = $1 order by seq', [s.owner])).rows), s.owner)
  for (const change of script) {
    const [mine] = await one.records.mutate(one.owner, 'browser', one.mutations([change]))
    const [theirs] = await other.send(other.owner, change)
    assert.equal(seqs(same(JSON.stringify(theirs), other.owner)), seqs(same(JSON.stringify(mine), one.owner)))
    assert.ok(!JSON.stringify(theirs).includes('"seq":0'))
  }
  assert.equal(await rows(other), await rows(one))
})

test('the account id stays the way of the server beside other people', async t => {
  const s = await writers(t)
  await s.put('documents', 'closed', { owner: s.member, visibility: 'Restricted', title: 'Whitby' })
  const [answer] = await s.asServer(['patch', 'documents', 'closed', { title: 'Yarrow' }])
  assert.ok(answer?.status === 'applied' && answer.seq > 0)
  assert.equal(answer.record.data?.['title'], 'Yarrow')
  await assert.rejects(s.records.mutate(s.readerOf(s.member), 'server:documents', []), /browser/)
})

test('a long batch of one person finds their earlier answers', async t => {
  const s = await writers(t)
  const count = Math.floor(LIMITS.partBytes / LIMITS.recordBytes) + 1
  await s.put('documents', 'd', { owner: s.member, visibility: 'Restricted' })
  const batch = s.mutations(Array.from({ length: count }, (_, n) => ['patch', 'documents', 'd', { title: `Title ${n}` }] as const))
  const first = await s.records.mutateInParts(s.readerOf(s.member), batch)
  assert.deepEqual(new Set(first?.map(({ status }) => status)), new Set(['applied']))
  const again = await s.records.mutateInParts(s.readerOf(s.member), batch)
  assert.deepEqual(again?.map(({ mutationId, status }) => [mutationId, status]), batch.map(({ mutationId }) => [mutationId, 'duplicate']))
  assert.deepEqual(new Set((await s.records.mutateInParts(s.readerOf(s.colleague), batch))?.map(answer => 'reason' in answer && answer.reason)), new Set(['not_found']))
})

test('a long batch sent again is cut by the size of the answers its person got', async t => {
  const usual = { ...LIMITS }
  t.after(() => void Object.assign(LIMITS, usual))
  const s = await writers(t)
  await s.put('documents', 'd', { owner: s.member, visibility: 'Restricted', notes: 'x'.repeat(15_000) })
  Object.assign(LIMITS, { recordBytes: 20_000, partBytes: 500_000, answerBytes: 2_000_000 })
  const batch = s.mutations(Array.from({ length: 40 }, (_, n) => ['patch', 'documents', 'd', { title: `Title ${n}` }] as const))
  const first = await s.records.mutateInParts(s.readerOf(s.member), batch)
  assert.deepEqual(new Set(first?.map(({ status }) => status)), new Set(['applied']))
  assert.equal((await s.one(s.member, 'patch', 'documents', 'd', { notes: '' })).status, 'applied')
  const cut = async (who: typeof s.member) => {
    const parts: string[][] = []
    await applyInParts(s.db, new Map(), s.readerOf(who), batch, async part => (parts.push(part.map(m => m.mutationId)), []))
    assert.deepEqual(parts.flat(), batch.map(m => m.mutationId))
    return parts.length
  }
  assert.deepEqual([await cut(s.member) > 1, await cut(s.colleague)], [true, 1])
})

test('a long batch of refused changes sent again is cut by the size of the record its person reads in each answer', async t => {
  const usual = { ...LIMITS }
  t.after(() => void Object.assign(LIMITS, usual))
  const s = await writers(t)
  await s.put('documents', 'd', { owner: s.colleague, visibility: 'Restricted', access: [{ person: s.member, role: 'Can view' }], notes: 'x'.repeat(15_000) })
  Object.assign(LIMITS, { recordBytes: 20_000, partBytes: 500_000, answerBytes: 2_000_000 })
  const batch = s.mutations(Array.from({ length: 40 }, (_, n) => ['patch', 'documents', 'd', { title: `Title ${n}` }] as const))
  const first = await s.records.mutateInParts(s.readerOf(s.member), batch)
  assert.deepEqual(new Set(first?.map(answer => 'reason' in answer && 'record' in answer && answer.reason)), new Set(['forbidden']))
  const parts: string[][] = []
  await applyInParts(s.db, new Map(), s.readerOf(s.member), batch, async part => (parts.push(part.map(m => m.mutationId)), []))
  assert.deepEqual([parts.flat(), parts.length > 1], [batch.map(m => m.mutationId), true])
})

test('a record its module takes in keeps one answer for each person and request id', async t => {
  const s = await writers(t)
  s.records.policy('takenNotes', { owner: 'takers', reads: 'owner' })
  const taken: string[] = []
  const takes: Policy['takes'] = async (tx, workspace, m) => {
    taken.push(m.id)
    const [made] = await s.records.mutate(workspace, 'server:takers', [{ mutationId: `takers:${m.id}`, op: 'put', collection: 'takenNotes', id: m.id, data: { ...m.data } }], { tx })
    if (made?.status !== 'applied') throw new Error('The note was not written.')
    return { status: 'applied', seq: made.seq, record: made.record }
  }
  const rules = new Map<string, Policy>([['takenNotes', { owner: 'takers', reads: 'owner', takes }]])
  const send = async (who: typeof s.member, id: string) => {
    const sent: Mutation = { mutationId: 'one-id', op: 'put', collection: 'takenNotes', id, data: { text: id } }
    const [answer] = await s.db.tx(tx => applyMutations(tx, s.platform.clock, rules, s.people, s.owner, 'browser', [sent], async () => {}, { keyOf: key => replayKey(s.readerOf(who), key).key, rule: async m => ({ m }) }))
    const outcome = answer?.status === 'duplicate' ? answer.first : answer
    return [answer?.status, outcome?.status === 'applied' ? outcome.record.data?.['text'] : outcome?.status === 'refused' && outcome.reason]
  }
  assert.deepEqual([await send(s.member, 'a'), await send(s.colleague, 'b')], [['applied', 'a'], ['applied', 'b']])
  assert.deepEqual([await send(s.member, 'a'), await send(s.colleague, 'b')], [['duplicate', 'a'], ['duplicate', 'b']])
  assert.deepEqual(await send(s.colleague, 'a'), ['refused', 'invalid_mutation'])
  assert.deepEqual(taken, ['a', 'b'])
})
