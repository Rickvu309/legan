import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import { link, picture, studio, type Change } from './testing/studio.ts'

async function setup(t: TestContext) {
  const s = await studio(t)
  await s.together()
  const everHeld = async (file: FileId) => (await s.db.query<{ ever_held: boolean | null }>('select ever_held from files_files where id = $1', [file])).rows[0]?.ever_held
  const bodyOf = async (id: string) => (await s.records.get(s.owner, 'documents', id))?.data?.['body']
  return { ...s, everHeld, bodyOf }
}

const holding = (files: readonly string[]) => ({ body: files.map((file, at) => ({ id: `b${at}`, type: 'picture', file })) })
const AT = '2026-12-16T10:00:00.000Z'
const RECORDS: [string, (file: string, who: string) => Change][] = [
  ['a work item', file => ['patch', 'issues', 'i', { files: [link(file)] }]],
  ['a new work item', file => ['put', 'issues', file, { title: 'New', team: 'open', project: null, files: [link(file)] }]],
  ['a comment', (file, who) => ['put', 'activity', file, { kind: 'comment', issue: 'i', who, at: AT, text: 'Plan', attach: [link(file)] }]],
  ['a reply', (file, who) => ['patch', 'activity', 'a', { replies: [{ id: 'reply', who, at: AT, text: 'Plan', attach: ['name', link(file)] }] }]],
  ['a project', file => ['patch', 'projects', 'p', { files: [{ id: 'f1', ...link(file) }] }]],
  ['a project that lists the file by its own id', file => ['patch', 'projects', 'p', { files: [{ id: file, name: 'plan.txt' }] }]],
]
const PLACES: Change[] = [
  ['put', 'issues', 'i', { title: 'Open', team: 'open', project: null }],
  ['put', 'activity', 'a', { kind: 'comment', issue: 'i', who: 'mv', at: AT, text: 'Plan', attach: [], replies: [] }],
  ['put', 'projects', 'p', { name: 'Open', team: 'open', files: [] }],
]

test('a document takes a file only from a person who may open it, and a closed file answers like none', async t => {
  const { member, colleague, stranger, stored, writes, store, bodyOf, readers } = await setup(t)
  const file = await store('plan')
  const elsewhere = (await stored.put(stranger, { name: 'theirs.txt', body: Buffer.from('theirs'), source: 'upload', uploader: stranger })).id
  for (const id of [file, elsewhere, 'file_nowhere', '']) {
    assert.deepEqual(await writes(colleague, ['put', 'documents', 'new', { owner: colleague, visibility: 'Only you', ...picture(id) }]), ['forbidden'])
    assert.equal(await bodyOf('new'), undefined)
  }
  assert.deepEqual(await writes(colleague, ['put', 'documents', 'd', { owner: colleague, visibility: 'Only you', body: [] }], ['patch', 'documents', 'd', picture(file), { baseRev: 1 }]), ['applied', 'forbidden'])
  assert.deepEqual(await bodyOf('d'), [])
  assert.deepEqual(await readers(file), ['member'])
  assert.deepEqual(await writes(member, ['put', 'documents', 'mine', { owner: member, visibility: 'Studio', team: 'open', ...picture(file) }]), ['applied'])
  assert.deepEqual(await writes(colleague, ['patch', 'documents', 'd', picture(file), { baseRev: 1 }]), ['applied'])
})

for (const [what, change] of RECORDS) {
  test(`${what} takes a file from the workspace owner only when they may open it`, what === 'a reply' ? { todo: 'W3' } : {}, async t => {
    const { owner, member, write, writes, store, readers } = await setup(t)
    await write(...PLACES)
    const [closed, open] = [await store('closed'), await store('open')]
    await writes(member, ['put', 'documents', 'shared', { owner: member, visibility: 'Studio', team: 'open', ...picture(open) }])
    assert.deepEqual(await writes(owner, change(closed, owner)), ['forbidden'])
    assert.deepEqual(await readers(closed), ['member'])
    assert.deepEqual(await writes(owner, change(open, owner)), ['applied'])
  })

  test(`${what} takes a file from a member only when they may open it`, what === 'a reply' ? { todo: 'W3' } : {}, async t => {
    const { owner, member, colleague, write, writes, store } = await setup(t)
    await write(...PLACES)
    const [closed, open] = [await store('closed', { uploader: owner }), await store('open')]
    assert.deepEqual(await writes(member, change(closed, member)), ['forbidden'])
    assert.deepEqual(await writes(colleague, change(open, colleague)), ['forbidden'])
    assert.deepEqual(await writes(member, change(open, member)), ['applied'])
  })
}

test('a file that is on the document stays when somebody who may not open it changes the rest, and a second one is asked about', async t => {
  const { db, member, colleague, write, writes, store, readers, bodyOf } = await setup(t)
  const [original, copy, other] = [await store('scan'), await store('text', { source: 'export' }), await store('other')]
  await db.query('update files_files set made_from = $2 where id = $1', [copy, JSON.stringify({ kind: 'file', id: original })])
  const access = [{ person: member, role: 'Owner' }, { person: colleague, role: 'Can edit' }]
  await write(['put', 'documents', 'd', { owner: member, visibility: 'Restricted', access, title: 'One', ...picture(copy) }])
  assert.deepEqual(await readers(copy), ['member'])
  assert.deepEqual(await writes(colleague, ['patch', 'documents', 'd', { title: 'Two' }]), ['applied'])
  const longer = { body: [...holding([copy]).body, { id: 'p', type: 'p', text: 'More' }] }
  assert.deepEqual(await writes(colleague, ['patch', 'documents', 'd', longer, { baseRev: 2 }]), ['applied'])
  assert.deepEqual(await writes(colleague, ['patch', 'documents', 'd', holding([copy, other]), { baseRev: 3 }]), ['forbidden'])
  assert.deepEqual(await bodyOf('d'), longer.body)
})

test('a change that starts from an older state hears a conflict, also with a closed file in it', async t => {
  const { member, colleague, writes, store, bodyOf, everHeld, readers } = await setup(t)
  const file = await store('plan')
  assert.deepEqual(await writes(colleague, ['put', 'documents', 'd', { owner: colleague, visibility: 'Only you', body: [] }], ['patch', 'documents', 'd', { title: 'Two' }]), ['applied', 'applied'])
  assert.deepEqual(await writes(colleague, ['patch', 'documents', 'd', picture(file), { baseRev: 1 }]), ['conflict'])
  assert.deepEqual(await writes(colleague, ['patch', 'documents', 'd', picture(file), { baseRev: 2, from: picture(file) }]), ['applied'])
  assert.deepEqual([await bodyOf('d'), await everHeld(file), await readers(file)], [[], false, ['member']])
  assert.deepEqual(await writes(member, ['patch', 'documents', 'd', picture(file), { baseRev: 2 }]), ['not_found'])
})

test('a repeated request hears its first refusal also after the file has opened, and a new one attaches it', async t => {
  const { member, colleague, writes, store, bodyOf } = await setup(t)
  const file = await store('plan')
  const asked: Change = ['put', 'documents', 'd', { owner: colleague, visibility: 'Only you', ...picture(file) }, { mutationId: 'one' }]
  assert.deepEqual(await writes(colleague, asked), ['forbidden'])
  assert.deepEqual(await writes(member, ['put', 'documents', 'shared', { owner: member, visibility: 'Studio', team: 'open', ...picture(file) }]), ['applied'])
  assert.deepEqual(await writes(colleague, asked), ['again forbidden'])
  assert.equal(await bodyOf('d'), undefined)
  assert.deepEqual(await writes(colleague, ['put', 'documents', 'd', { owner: colleague, visibility: 'Only you', ...picture(file) }]), ['applied'])
})

test('a deleted document comes back with the file it had', async t => {
  const { member, writes, store, readers } = await setup(t)
  const file = await store('plan')
  const data = { owner: member, visibility: 'Only you', ...picture(file) }
  assert.deepEqual(await writes(member, ['put', 'documents', 'd', data], ['delete', 'documents', 'd']), ['applied', 'applied'])
  assert.deepEqual(await readers(file), [])
  assert.deepEqual(await writes(member, ['put', 'documents', 'd', data]), ['applied'])
  assert.deepEqual(await readers(file), ['member'])
})

test('a file that was once attached closes with the last record that held it, also for who sent it', async t => {
  const { owner, member, records, write, writes, store, old, everHeld, readers } = await setup(t)
  const [mine, theirs, made, before, loose] = [await store('mine'), await store('theirs'), await store('made'), await old('before'), await store('loose')]
  await writes(member, ['put', 'documents', 'd', { owner: member, visibility: 'Only you', ...picture(mine) }])
  await write(['put', 'issues', 'i', { title: 'Open', team: 'open', project: null, files: [link(theirs), link(before)] }])
  await records.mutate(owner, 'server:documents', [{ mutationId: 'documents:one', op: 'put', collection: 'documents', id: 'made', data: { title: 'Made', owner: member, visibility: 'Only you', ...picture(made) } as never }])
  assert.deepEqual(await Promise.all([mine, theirs, made, before, loose].map(everHeld)), [true, true, true, null, false])
  assert.deepEqual([await readers(mine), await readers(theirs), await readers(made)], [['member'], ['owner', 'member', 'colleague'], ['member']])
  await writes(member, ['patch', 'documents', 'd', { body: [] }, { baseRev: 1 }], ['patch', 'documents', 'made', { body: [] }, { baseRev: 1 }])
  await write(['delete', 'issues', 'i'])
  assert.deepEqual([await readers(mine), await readers(theirs), await readers(made), await readers(before), await readers(loose)], [[], [], [], ['owner'], ['member']])
})

test('a person alone attaches as before, and the file notes that it was attached', async t => {
  const { owner, writes, store, db } = await studio(t)
  const file = await store('plan', { uploader: owner })
  assert.deepEqual(await writes(owner, ['put', 'issues', 'i', { title: 'One', files: [link(file), link('file_nowhere'), { name: 'No id' }] }]), ['applied'])
  assert.equal((await db.query<{ ever_held: boolean }>('select ever_held from files_files where id = $1', [file])).rows[0]?.ever_held, true)
})
