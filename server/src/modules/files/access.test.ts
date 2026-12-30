import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, FileId } from '../../platform/index.ts'
import { eraseAccount } from '../../platform/testing/index.ts'
import { link, picture, studio, type Change } from './testing/studio.ts'

test('a file that nothing holds opens for the person who sent it', async t => {
  const { together, store, readers } = await studio(t)
  await together()
  assert.deepEqual(await readers(await store('draft')), ['member'])
  assert.deepEqual(await readers(await store('made', { source: 'run' })), [])
})

test('a file that nothing holds opens for nobody when the person who sent it is erased or not named', async t => {
  const { platform, db, handles, member, together, store, readers } = await studio(t)
  await together()
  const [draft, unnamed] = [await store('draft'), await store('unnamed')]
  await db.query('update files_files set uploader = null where id = $1', [unnamed])
  assert.deepEqual([await readers(draft), await readers(unnamed)], [['member'], []])
  await eraseAccount(platform, handles, member, { settleMs: 0, stopMs: 0 })
  assert.deepEqual(await readers(draft), [])
})

const PLACES: [string, (file: string, member: string) => Change[]][] = [
  ['a work item of a private team', file => [['put', 'issues', 'i', { title: 'Inside', team: 'quiet', project: null, files: [link(file)] }]]],
  ['a comment on such a work item', file => [['put', 'issues', 'i', { title: 'Inside', team: 'quiet', project: null }], ['put', 'activity', 'a', { kind: 'comment', issue: 'i', attach: [link(file)] }]]],
  ['a reply under such a comment', file => [['put', 'issues', 'i', { title: 'Inside', team: 'quiet', project: null }], ['put', 'activity', 'a', { kind: 'comment', issue: 'i', attach: [], replies: [{ attach: ['name', link(file)] }] }]]],
  ['a document of only its owner', (file, member) => [['put', 'documents', 'd', { owner: member, visibility: 'Only you', ...picture(file) }]]],
  ['a project of a private team', file => [['patch', 'projects', 'closed', { files: [{ id: 'f1', ...link(file) }] }]]],
  ['a project that lists the file by its own id', file => [['patch', 'projects', 'closed', { files: [{ id: file, name: 'plan.txt' }] }]]],
]

for (const [what, holds] of PLACES) test(`a file on ${what} opens for the people who read that, also when it was stored before`, async t => {
  const { together, write, store, old, readers, member } = await studio(t)
  await together()
  for (const make of [store, old]) {
    const file = await make('plan')
    await write(...holds(file, member))
    assert.deepEqual(await readers(file), ['member'])
  }
})

test('a file on two records follows the one that is open, and closes with it', async t => {
  const { together, write, store, readers, member } = await studio(t)
  await together()
  const file = await store('plan')
  await write(['put', 'issues', 'i', { title: 'Open', team: 'open', project: null, files: [link(file)] }], ['put', 'documents', 'd', { owner: member, visibility: 'Only you', ...picture(file) }])
  assert.deepEqual(await readers(file), ['owner', 'member', 'colleague'])
  await write(['delete', 'issues', 'i'])
  assert.deepEqual(await readers(file), ['member'])
})

test('a file closes at the next question when its place closes', async t => {
  const { together, write, store, readers, member, colleague } = await studio(t)
  await together()
  const [plan, sketch] = [await store('plan'), await store('sketch')]
  await write(['patch', 'teams', 'quiet', { members: [member, colleague] }], ['put', 'issues', 'i', { title: 'Inside', team: 'quiet', project: null, files: [link(plan)] }], ['put', 'documents', 'd', { owner: member, visibility: 'Studio', team: 'open', ...picture(sketch) }])
  assert.deepEqual([await readers(plan), await readers(sketch)], [['member', 'colleague'], ['owner', 'member', 'colleague']])
  await write(['patch', 'teams', 'quiet', { members: [member] }], ['patch', 'documents', 'd', { visibility: 'Only you' }])
  assert.deepEqual([await readers(plan), await readers(sketch)], [['member'], ['member']])
})

test('text made from a file opens for who may open that file, and belongs to nobody when the file is gone', async t => {
  const { db, stored, owner, together, store, readers } = await studio(t)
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
  const { together, write, old, readers } = await studio(t)
  await together()
  const file = await old('plan')
  assert.deepEqual(await readers(file), ['owner'])
  await write(['put', 'issues', 'i', { title: 'Open', team: 'open', project: null, files: [link(file)] }])
  assert.deepEqual(await readers(file), ['owner', 'member', 'colleague'])
  await write(['delete', 'issues', 'i'])
  assert.deepEqual(await readers(file), ['owner'])
})

test('a file named in a field where its kind of record keeps none is not held by that record', async t => {
  const { together, write, store, readers, colleague } = await studio(t)
  await together()
  const file = await store('plan')
  await write(['put', 'documents', 'd', { owner: colleague, visibility: 'Only you', files: [link(file)], attach: [link(file)] }], ['put', 'issues', 'i', { title: 'Open', team: 'open', project: null, attach: [link(file)], files: [{ id: file, name: 'plan.txt' }], ...picture(file) }])
  assert.deepEqual(await readers(file), ['member'])
})

test('a person alone opens every file with one question, and a list of many files asks as often as one of a few', async t => {
  const { db, stored, owner, member, together, write, store } = await studio(t)
  const list = await Promise.all(Array.from({ length: 40 }, (_, at) => store(`file ${at}`)))
  await write(...list.map((file, at) => ['put', 'issues', `i${at}`, { title: 'Open', team: at % 2 ? 'open' : 'quiet', project: null, files: [link(file)] }] as Change))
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

const CHANNEL_FILES = { 'before files knew their person': 'uploader = null, ever_held = null', 'after that, still without a person': 'uploader = null' }

for (const [when, set] of Object.entries(CHANNEL_FILES)) test(`a file from Telegram or mail stored ${when} opens through an open record that holds it, and otherwise for the workspace owner`, async t => {
  const { db, owner, member, together, write, store, readers } = await studio(t)
  await together()
  const sent = async (name: string) => {
    const file = await store(name, { source: 'channel', uploader: owner })
    await db.query(`update files_files set ${set} where id = $1`, [file])
    return file
  }
  const [file, inside] = [await sent('plan'), await sent('sketch')]
  assert.deepEqual(await readers(file), ['owner'])
  await write(['put', 'documents', 'd', { owner: member, visibility: 'Studio', team: 'open', ...picture(file) }], ['put', 'issues', 'closed', { title: 'Inside', team: 'quiet', project: null, files: [link(file), link(inside)] }])
  assert.deepEqual([await readers(file), await readers(inside)], [['owner', 'member', 'colleague'], ['member']])
  await write(['patch', 'documents', 'd', { visibility: 'Only you' }])
  assert.deepEqual(await readers(file), ['member'])
  await write(['delete', 'documents', 'd'], ['delete', 'issues', 'closed'])
  assert.deepEqual([await readers(file), await readers(inside)], [['owner'], ['owner']])
})

for (const [when, set] of Object.entries({ ...CHANNEL_FILES, 'with its person': null })) test(`a file held from a mail, stored ${when}, opens for the workspace owner until something a colleague reads shows it`, async t => {
  const { db, owner, together, write, store, readers } = await studio(t)
  await together()
  const sent = async (name: string) => {
    const file = await store(name, { source: 'channel', uploader: owner })
    if (set) await db.query(`update files_files set ${set} where id = $1`, [file])
    return file
  }
  const [listed, said, both] = [await sent('lease'), await sent('annex'), await sent('floor')]
  const source = { kind: 'email', from: 'visitor@example.test', name: 'Visitor' }
  await write(
    ['put', 'issues', 'mail', { title: 'The lease', description: 'Read this', team: 'open', project: null, source, files: [link(listed)] }],
    ['put', 'activity', 'a', { kind: 'comment', issue: 'mail', text: 'And this', source, attach: [link(said), link(both)], replies: [{ attach: [link(both)] }] }],
  )
  const open = async () => [await readers(listed), await readers(said), await readers(both)]
  const everyone = ['owner', 'member', 'colleague']
  assert.deepEqual(await open(), [['owner'], ['owner'], everyone])
  await write(['put', 'documents', 'd', { owner, visibility: 'Studio', team: 'open', ...picture(listed) }])
  assert.deepEqual(await open(), [everyone, ['owner'], everyone])
})
