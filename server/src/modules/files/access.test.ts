import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, FileId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type Mutation } from '../workspace/index.ts'
import { files, type PutInput } from './index.ts'

type Data = Record<string, unknown>

async function setup(t: TestContext) {
  const { app, platform } = await testApp([identity, workspace, files])
  t.after(() => platform.close())
  const { db } = platform
  const people = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const records = workspace.start(platform, <H extends object>() => people as unknown as H)
  const stored = files.start(platform, (module => (module.name === 'identity' ? people : records)) as Parameters<typeof files.start>[1])
  const { accountId: owner, headers } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const [member, colleague, stranger] = [(await testSignIn(app, platform)).accountId, (await testSignIn(app, platform)).accountId, (await testSignIn(app, platform)).accountId]
  const members = membersFor(db, owner)
  const together = async () => {
    await members.allowSeveral()
    for (const person of [member, colleague]) await members.join(person, 'Member')
  }
  let n = 0
  const write = async (...changes: [op: Mutation['op'], collection: string, id: string, data?: Data][]) => {
    const results = await records.mutate(owner, 'browser', changes.map(([op, collection, id, data]) => ({ mutationId: `m${n++}`, op, collection, id, ...(data && { data }) }) as Mutation))
    assert.deepEqual(results.map(({ status }) => status), changes.map(() => 'applied'))
  }
  const names = new Map([[owner, 'owner'], [member, 'member'], [colleague, 'colleague'], [stranger, 'stranger']])
  const store = async (name: string, more: Partial<PutInput> = {}) => (await stored.put(owner, { name: `${name}.txt`, body: Buffer.from(name), source: 'upload', uploader: member, ...more })).id
  const old = async (name: string) => {
    const id = await store(name)
    await db.query('update files_files set uploader = null, ever_held = null where id = $1', [id])
    return id
  }
  const readers = async (file: FileId) => {
    const read: string[] = []
    for (const [person, name] of names) if ((await db.tx(tx => stored.openIn(tx, { workspace: owner, person }, [file]))).has(file)) read.push(name)
    return read
  }
  const openTo = (person: AccountId, asked: readonly FileId[]) => db.tx(tx => stored.openIn(tx, { workspace: owner, person }, asked))
  await write(
    ['put', 'teams', 'open', { access: 'open', members: ['mv'] }],
    ['put', 'teams', 'quiet', { access: 'invite', members: [member] }],
    ['put', 'projects', 'closed', { name: 'Closed', team: 'quiet', members: [member] }],
  )
  return { db, stored, records, members, owner, member, colleague, together, write, store, old, readers, openTo }
}

const link = (fileId: string) => ({ fileId, name: 'plan.txt', size: 4 })
const picture = (file: string) => ({ body: [{ id: 'b1', type: 'picture', file }] })

test('a file that nothing holds opens for the person who sent it', async t => {
  const { together, store, readers } = await setup(t)
  await together()
  assert.deepEqual(await readers(await store('draft')), ['member'])
  assert.deepEqual(await readers(await store('made', { source: 'run' })), [])
})

const PLACES: [string, (file: string, member: string) => Parameters<Awaited<ReturnType<typeof setup>>['write']>][] = [
  ['a work item of a private team', file => [['put', 'issues', 'i', { title: 'Inside', team: 'quiet', project: null, files: [link(file)] }]]],
  ['a comment on such a work item', file => [['put', 'issues', 'i', { title: 'Inside', team: 'quiet', project: null }], ['put', 'activity', 'a', { kind: 'comment', issue: 'i', attach: [link(file)] }]]],
  ['a reply under such a comment', file => [['put', 'issues', 'i', { title: 'Inside', team: 'quiet', project: null }], ['put', 'activity', 'a', { kind: 'comment', issue: 'i', attach: [], replies: [{ attach: ['name', link(file)] }] }]]],
  ['a document of only its owner', (file, member) => [['put', 'documents', 'd', { owner: member, visibility: 'Only you', ...picture(file) }]]],
  ['a project of a private team', file => [['patch', 'projects', 'closed', { files: [{ id: 'f1', ...link(file) }] }]]],
  ['a project that lists the file by its own id', file => [['patch', 'projects', 'closed', { files: [{ id: file, name: 'plan.txt' }] }]]],
]

for (const [what, holds] of PLACES) test(`a file on ${what} opens for the people who read that, also when it was stored before`, async t => {
  const { together, write, store, old, readers, member } = await setup(t)
  await together()
  for (const make of [store, old]) {
    const file = await make('plan')
    await write(...holds(file, member))
    assert.deepEqual(await readers(file), ['member'])
  }
})

test('a file on two records follows the one that is open, and closes with it', async t => {
  const { together, write, store, readers, member } = await setup(t)
  await together()
  const file = await store('plan')
  await write(['put', 'issues', 'i', { title: 'Open', team: 'open', project: null, files: [link(file)] }], ['put', 'documents', 'd', { owner: member, visibility: 'Only you', ...picture(file) }])
  assert.deepEqual(await readers(file), ['owner', 'member', 'colleague'])
  await write(['delete', 'issues', 'i'])
  assert.deepEqual(await readers(file), ['member'])
})

test('a file closes at the next question when its place closes', async t => {
  const { together, write, store, readers, member, colleague } = await setup(t)
  await together()
  const [plan, sketch] = [await store('plan'), await store('sketch')]
  await write(['patch', 'teams', 'quiet', { members: [member, colleague] }], ['put', 'issues', 'i', { title: 'Inside', team: 'quiet', project: null, files: [link(plan)] }], ['put', 'documents', 'd', { owner: member, visibility: 'Studio', team: 'open', ...picture(sketch) }])
  assert.deepEqual([await readers(plan), await readers(sketch)], [['member', 'colleague'], ['owner', 'member', 'colleague']])
  await write(['patch', 'teams', 'quiet', { members: [member] }], ['patch', 'documents', 'd', { visibility: 'Only you' }])
  assert.deepEqual([await readers(plan), await readers(sketch)], [['member'], ['member']])
})

test('text made from a file opens for who may open that file, and belongs to nobody when the file is gone', async t => {
  const { db, stored, owner, together, store, readers } = await setup(t)
  await together()
  const file = await store('scan')
  const [text, again] = [await store('text', { source: 'export', idempotencyKey: `runs:text:${file}` }), await store('second', { source: 'export' })]
  await db.query('update files_files set made_from = $2 where id = $1', [again, JSON.stringify({ kind: 'file', id: text })])
  assert.deepEqual([await readers(file), await readers(text), await readers(again)], [['member'], ['member'], ['member']])
  await stored.remove(owner, file)
  assert.deepEqual([await readers(text), await readers(again)], [[], []])
  await db.query('update files_files set made_from = $2 where id = $1', [text, JSON.stringify({ kind: 'file', id: again })])
  assert.deepEqual([await readers(text), await readers(again)], [[], []])
})

test('a file from before that nothing living holds stays with the workspace owner', async t => {
  const { together, write, old, readers } = await setup(t)
  await together()
  const file = await old('plan')
  assert.deepEqual(await readers(file), ['owner'])
  await write(['put', 'issues', 'i', { title: 'Open', team: 'open', project: null, files: [link(file)] }])
  assert.deepEqual(await readers(file), ['owner', 'member', 'colleague'])
  await write(['delete', 'issues', 'i'])
  assert.deepEqual(await readers(file), ['owner'])
})

test('a file named in a field where its kind of record keeps none is not held by that record', async t => {
  const { together, write, store, readers, colleague } = await setup(t)
  await together()
  const file = await store('plan')
  await write(['put', 'documents', 'd', { owner: colleague, visibility: 'Only you', files: [link(file)], attach: [link(file)] }], ['put', 'issues', 'i', { title: 'Open', team: 'open', project: null, attach: [link(file)], files: [{ id: file, name: 'plan.txt' }], ...picture(file) }])
  assert.deepEqual(await readers(file), ['member'])
})

test('a person alone opens every file with one question, and a list of many files asks as often as one of a few', async t => {
  const { db, stored, owner, member, together, write, store } = await setup(t)
  const list = await Promise.all(Array.from({ length: 40 }, (_, at) => store(`file ${at}`)))
  await write(...list.map((file, at) => ['put', 'issues', `i${at}`, { title: 'Open', team: at % 2 ? 'open' : 'quiet', project: null, files: [link(file)] }] as [Mutation['op'], string, string, Data]))
  const asked = async (person: AccountId, some: readonly FileId[]) => db.tx(async tx => {
    const queries = t.mock.method(tx, 'query')
    const open = await stored.openIn(tx, { workspace: owner, person }, some)
    queries.mock.restore()
    return [open.size, queries.mock.callCount()] as const
  })
  assert.deepEqual(await asked(owner, list), [40, 1])
  await together()
  const [few, many] = [await asked(member, list.slice(0, 3)), await asked(member, list)]
  assert.deepEqual([few[0], many[0], (await asked(owner, list))[0]], [3, 40, 20])
  assert.equal(many[1], few[1])
  t.diagnostic(`${many[1]} questions for 40 files`)
})
