import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Block, Doc, DocumentVersion } from '../../../../../shared/index.ts'
import type { Reader } from '../../workspace/index.ts'
import type { Sent } from '../answers.ts'
import { MISSING } from '../scope.ts'
import { deskOf, factOf, issue, partsOf, readsOf } from '../testing/office.ts'

type Data = Record<string, unknown>
type Desk = Awaited<ReturnType<typeof desk>>
type Use = Awaited<ReturnType<Desk['connect']>>['use']

const para = (id: string, text: string): Block => ({ id, type: 'p', text })
const page = (title: string, more: Data = {}): Data => ({ title, owner: 'mv', visibility: 'Workspace', body: [para('one', 'Một'), para('two', 'Hai')], ...more })
const textOf = (block: Block | undefined) => (block && 'text' in block ? block.text : undefined)

async function desk(t: TestContext) {
  const b = await deskOf(t)
  const { place, records } = b
  const docOf = async (id: string) => {
    const row = await records.get(place, 'documents', id)
    assert.ok(row)
    return { rev: row.rev, data: row.data as Doc | null }
  }
  const versionsOf = async (reader: Reader, id: string): Promise<DocumentVersion[]> => (await b.c.visit(reader, 'GET', `/documents/${id}/versions`)).body.versions
  const bodyAt = async (reader: Reader, id: string, n: number): Promise<Block[]> => (await b.c.visit(reader, 'GET', `/documents/${id}/versions/${n}`)).body.version.body
  const countOf = async () => (await records.list(place, 'documents')).length
  return { ...b, docOf, versionsOf, bodyAt, countOf }
}

const refused = (sent: Sent, words: RegExp | string) => {
  assert.equal(sent.isError, true, sent.content[0].text)
  if (typeof words === 'string') assert.equal(sent.content[0].text, words)
  else assert.match(sent.content[0].text, words)
}

const readOf = async (use: Use, id: string) => {
  const sent = await use('read', { ids: [id] })
  const [read] = readsOf(sent)
  assert.ok(read)
  return { revision: read.rev, text: partsOf(sent, 'text').map(({ text }) => text).join('') }
}

test('a new document in a project or on an issue holds the Markdown as blocks, has the access of its place, and names the agent and the person', async t => {
  const { owner, place, put, connect, docOf, versionsOf } = await desk(t)
  await put(place, [
    ['issues', 'A-1', issue('Mở trang', { project: 'launch', team: 'crew' })], ['issues', 'A-2', issue('Chọn ảnh', { team: 'quiet' })], ['issues', 'A-3', issue('Tự do')],
  ])
  const { use } = await connect(owner, { level: 'act' })
  const text = '## Kế hoạch\n\n- Một\n- [x] Hai\n\n[A-1](legan:issue/A-1)\n\n| Việc | Ai |\n| --- | --- |\n| **Gọi** | Ann |'
  const made = factOf(await use('save_document', { project: 'launch', title: ' Kế hoạch\nquý 1 ', text }))
  assert.deepEqual([made['change'], made['version'], made['title'], made['outside']], ['created', 1, 'Kế hoạch quý 1', true])
  const id = String(made['id'])
  const { rev, data } = await docOf(id)
  assert.equal(rev, made['rev'])
  assert.deepEqual(data?.body, [
    { id: 'md1', type: 'h', text: 'Kế hoạch' }, { id: 'md2', type: 'li', text: 'Một' }, { id: 'md3', type: 'check', done: true, text: 'Hai' }, { id: 'md4', type: 'issue', ref: 'A-1' },
    { id: 'md5', type: 'table', rows: [['Việc', 'Ai'], ['Gọi', 'Ann']], cellHtml: [[null, null], ['<b>Gọi</b>', null]] },
  ])
  assert.deepEqual([data.title, data.owner, data.project, data.team, data.visibility, data.draft, data.outside], ['Kế hoạch quý 1', 'mv', 'launch', 'crew', 'Crew', false, true])
  assert.deepEqual((await versionsOf(owner, id)).map(({ n, by, agent, kept, reason }) => [n, by, agent?.name, kept, reason]), [[1, owner.person, 'Stand-in', true, 'saved']])
  assert.equal((await readOf(use, id)).text, `${text}\n`)

  const placed = async (on: string) => {
    const { data: doc } = await docOf(String(factOf(await use('save_document', { issue: on, title: 'Ghi chú', text: 'x' }))['id']))
    return [doc?.issue, doc?.project, doc?.team, doc?.visibility, doc?.draft]
  }
  assert.deepEqual(await placed('A-1'), ['A-1', 'launch', 'crew', 'Crew', false])
  assert.deepEqual(await placed('A-2'), ['A-2', undefined, 'quiet', 'Quiet', false])
  assert.deepEqual(await placed('A-3'), ['A-3', undefined, undefined, 'Only you', true])
  await put(place, [['storeValues', 'settings', { value: { features: { documents: { access: 'Workspace' } } } }]])
  assert.deepEqual(await placed('A-3'), ['A-3', undefined, undefined, 'Workspace', false])
})

test('a document is changed by its whole text, by edits or by its title, from the text and the revision that read gave', async t => {
  const { owner, place, put, connect, docOf, bodyAt, versionsOf } = await desk(t)
  await put(place, [['documents', 'doc', page('Trang', { template: 't-1', fields: { from: 'Ann' } })]])
  const { use } = await connect(owner)
  const first = await readOf(use, 'doc')
  const same = factOf(await use('save_document', { id: 'doc', ...first }))
  assert.deepEqual([same['change'], same['rev'], same['version'], (await docOf('doc')).rev], ['unchanged', first.revision, undefined, first.revision])
  const whole = factOf(await use('save_document', { id: 'doc', revision: first.revision, text: `${first.text}\nBa` }))
  assert.deepEqual([whole['change'], whole['rev'], whole['version']], ['changed', (await docOf('doc')).rev, 2])
  const edited = factOf(await use('save_document', { id: 'doc', revision: whole['rev'], edits: [{ find: 'Hai', replace: 'Hai rưỡi' }] }))
  const named = factOf(await use('save_document', { id: 'doc', revision: edited['rev'], title: 'Trang mới' }))
  const { data } = await docOf('doc')
  assert.deepEqual([data?.title, data?.body?.map(block => [block.id, textOf(block)]), data?.fields], ['Trang mới', [['one', 'Một'], ['md2', 'Hai rưỡi'], ['md1', 'Ba']], { from: 'Ann' }])
  assert.deepEqual((await versionsOf(owner, 'doc')).map(({ n, agent }) => [n, agent?.name]), [[4, 'Stand-in'], [3, 'Stand-in'], [2, 'Stand-in'], [1, undefined]])
  assert.deepEqual((await bodyAt(owner, 'doc', 1)).map(textOf), ['Một', 'Hai'])
  refused(await use('save_document', { id: 'doc', revision: edited['rev'], text: 'Cũ' }), `This document has changed: it is at revision ${String(named['rev'])} now, and you read revision ${String(edited['rev'])}. Nothing was saved. Read it again, then make your change in the text it has now.`)
})

test('a deck, a file, a field of a template, too much text and a call that does not say what it wants are refused in a sentence, and nothing changes', async t => {
  const { owner, place, put, upload, connect, docOf, countOf } = await desk(t)
  const file = await upload(place, 'note.txt', 'One')
  await put(place, [['documents', 'deck', { title: 'Slides', kind: 'deck', slides: [], owner: 'mv' }], ['documents', 'doc', page('Trang')]])
  const { use } = await connect(owner)
  const before = [await countOf(), await docOf('doc'), await docOf('deck')]
  const on = { id: 'doc', revision: 1 }
  for (const [given, words] of [
    [{ id: 'deck', revision: 1, text: 'x' }, /^This is a deck\. Only the text of a document can be changed here/],
    [{ id: file, revision: 1, text: 'x' }, /^This is a file\. Only the text of a document can be changed here/],
    [{ ...on, fields: { from: 'Me' } }, /^fields: The fields of a template can only be filled in by a person, on the page of the document/],
    [{ ...on, text: 'ắ'.repeat(70_000) }, /^This text is 210 KB\. A document can take at most 200 KB of Markdown/],
    [{ project: 'launch', title: 'Dài', text: 'a'.repeat(200_001) }, /^This text is 201 KB/],
    [{ ...on, text: 'x', edits: [{ find: 'a', replace: 'b' }] }, /^Give either text or edits, not both/],
    [{ ...on }, /^Give a text, edits or a title/],
    [{ id: 'doc', text: 'x' }, /^Read the document first, then give the revision/],
    [{ ...on, text: 'x', project: 'launch' }, /^A document that is there stays where it is/],
    [{ title: 'Mới', text: 'x' }, /^Say where the new document goes/],
    [{ title: 'Mới', text: 'x', project: 'launch', issue: 'A-1' }, /^Say where the new document goes/],
    [{ project: 'launch', text: 'x' }, /^A new document needs a title and a text/],
    [{ project: 'launch', title: 'Mới', edits: [{ find: 'a', replace: 'b' }] }, /^To change a document, give its id/],
    [{ ...on, text: '[Picture: Một con mèo]' }, /^This text can’t be saved: \[Picture: Một con mèo\] is not in the text you were given.*only a person can add one/],
    [{ ...on, text: `![Ghi chú](picture:${file})` }, /^This text can’t be saved: .*is not in the text you were given.*only a person can add one/],
  ] as const) refused(await use('save_document', given), words)
  assert.deepEqual([await countOf(), await docOf('doc'), await docOf('deck')], before)
})

test('what this person, this connection or Legan can’t open reads as missing: the document, the place of a new one, and a record its text links to', async t => {
  const { c, owner, place, put, connect, docOf, countOf } = await desk(t)
  const member = await c.join(owner, await c.person('Workshop'))
  await put(place, [
    ['issues', 'A-1', issue('Mở', { project: 'launch' })], ['issues', 'A-2', issue('Riêng', { importedPrivate: true })], ['issues', 'A-3', issue('Kín', { team: 'quiet' })], ['issues', 'A-4', issue('Ngoài')],
    ['documents', 'open', page('Mở', { project: 'launch' })], ['documents', 'alone', page('Một mình', { visibility: 'Only you' })], ['documents', 'private', page('Riêng', { issue: 'A-2' })],
    ['documents', 'elsewhere', page('Ngoài')], ['documents', 'viewed', page('Xem', { visibility: 'Restricted', access: [{ person: 'mv', role: 'Owner' }, { person: member.person, role: 'Can view' }] })],
  ])
  const count = await countOf()
  const missing = async (use: Use, given: Data) => refused(await use('save_document', given), MISSING)
  const { use: wide } = await connect(owner)
  const { use: theirs } = await connect(member)
  const { use: narrow } = await connect(owner, { projects: ['launch'] })
  const change = { revision: 1, text: 'x' }
  for (const id of ['private', 'nowhere']) await missing(wide, { id, ...change })
  await missing(wide, { id: 'private', revision: 9, text: 'x' })
  for (const id of ['alone', 'private']) await missing(theirs, { id, ...change })
  await missing(narrow, { id: 'elsewhere', ...change })
  const make = { title: 'Mới', text: 'x' }
  for (const on of [{ project: 'nowhere' }, { issue: 'nowhere' }, { issue: 'A-2' }]) await missing(wide, { ...on, ...make })
  for (const on of [{ project: 'hidden' }, { issue: 'A-3' }]) await missing(theirs, { ...on, ...make })
  for (const on of [{ project: 'hidden' }, { issue: 'A-4' }]) await missing(narrow, { ...on, ...make })
  for (const [use, link] of [[wide, 'issue/A-2'], [wide, 'doc/nowhere'], [theirs, 'doc/alone'], [theirs, 'issue/A-3'], [narrow, 'issue/A-4'], [narrow, 'doc/elsewhere']] as const) {
    const text = `Xem:\n\n[tên](legan:${link})`
    await missing(use, { project: 'launch', title: 'Mới', text })
    await missing(use, { id: 'open', revision: 1, text })
  }
  refused(await theirs('save_document', { id: 'viewed', ...change }), 'You can only view this document.')
  assert.equal(await countOf(), count)
  assert.equal((await docOf('open')).rev, 1)
  assert.equal(factOf(await narrow('save_document', { id: 'open', revision: 1, text: 'Xem:\n\n[A-1](legan:issue/A-1)\n\n[Mở](legan:doc/open)' }))['change'], 'changed')
  const mine = factOf(await theirs('save_document', { project: 'launch', ...make }))
  assert.equal((await docOf(String(mine['id']))).data?.owner, member.person)
  const loose = (await docOf(String(factOf(await theirs('save_document', { issue: 'A-4', ...make }))['id']))).data
  assert.deepEqual([loose?.owner, loose?.issue, loose?.visibility, loose?.draft], [member.person, 'A-4', 'Only you', true])
  await put(place, [['teams', 'quiet', { name: 'Quiet', access: 'invite', members: ['mv', member.person] }]])
  const joined = (await docOf(String(factOf(await theirs('save_document', { issue: 'A-3', ...make }))['id']))).data
  assert.deepEqual([joined?.team, joined?.visibility, joined?.draft], ['quiet', 'Quiet', false])
})

test('a link that this connection can’t open is not shown when the document is read, and is still there after the save', async t => {
  const { owner, place, put, connect, docOf } = await desk(t)
  await put(place, [['issues', 'A-1', issue('Kín', { project: 'hidden' })], ['documents', 'doc', page('Trang', { project: 'launch', body: [para('one', 'Một'), { id: 'shut', type: 'issue', ref: 'A-1' }, para('two', 'Hai')] })]])
  const { use } = await connect(owner, { projects: ['launch'] })
  const read = await readOf(use, 'doc')
  assert.equal(read.text, 'Một\n\nHai\n')
  assert.equal(factOf(await use('save_document', { id: 'doc', ...read }))['change'], 'unchanged')
  const sent = await use('save_document', { id: 'doc', revision: read.revision, text: 'Một\n\nBa' })
  assert.doesNotMatch(JSON.stringify(factOf(sent)), /A-1/)
  assert.deepEqual((await docOf('doc')).data?.body?.map(({ id }) => id), ['one', 'shut', 'md1'])
})

test('a call that is sent again makes one document, and is answered with what is there now', async t => {
  const { owner, place, connect, patch, drop, docOf, countOf } = await desk(t)
  const { use } = await connect(owner)
  const call = { project: 'launch', title: 'Một lần', text: 'x', request_id: 'once' }
  const first = factOf(await use('save_document', call))
  const count = await countOf()
  assert.deepEqual(factOf(await use('save_document', call)), first)
  const id = String(first['id'])
  await patch(place, 'documents', id, { title: 'Tên khác' })
  const again = factOf(await use('save_document', call))
  assert.deepEqual([again['id'], again['rev'], again['title'], again['changed_since']], [id, (await docOf(id)).rev, 'Tên khác', true])
  await drop(place, 'documents', id)
  refused(await use('save_document', call), MISSING)
  assert.equal(await countOf(), count - 1)
})

test('what a document can’t hold is named in the answer, also when the call is sent again, and nothing is named when all of it was taken', async t => {
  const { owner, connect } = await desk(t)
  const { use } = await connect(owner)
  const call = { project: 'launch', title: 'Ghi chú', text: 'Xem ![kho](https://a.vn/kho.png)\n\n---\n\n| a |\n| --- |\n| b | c |\n\nHết', request_id: 'left' }
  const sent = await use('save_document', call)
  const left = ['the address of an image, because only a person can add a picture', 'a line of dashes between two parts, which a document doesn’t have', 'the cells of a table row past its last column']
  assert.deepEqual(factOf(sent)['left_out'], left)
  assert.match(sent.content[0].text, new RegExp(`Not in the document: ${left.join('; ')}\\.`))
  assert.doesNotMatch(sent.content[0].text, /a\.vn/)
  assert.deepEqual(factOf(await use('save_document', call)), factOf(sent))
  assert.equal('left_out' in factOf(await use('save_document', { ...call, text: 'Hết', request_id: 'whole' })), false)
})

test('an agent’s save waits for work that holds the document, before it keeps the workspace from that work', async t => {
  const { c, owner, place, records, put, connect } = await desk(t)
  await put(place, [['documents', 'doc', page('Trang')]])
  const { use } = await connect(owner)
  const { db } = c.platform
  const { saving } = await db.tx(async tx => {
    await tx.query(`select pg_advisory_xact_lock(hashtextextended('documents:' || $1 || ':doc', 0))`, [place])
    const asked = use('save_document', { id: 'doc', revision: 1, text: 'Máy viết' })
    let waiting = 0
    for (let tries = 0; !waiting && tries < 300; tries++) {
      await sleep(20)
      waiting = Number((await db.query<{ n: string }>(`select count(*) as n from pg_locks where not granted and locktype = 'advisory' and database = (select oid from pg_database where datname = current_database())`)).rows[0]?.n)
    }
    assert.ok(waiting)
    await records.mutate(place, 'server:test', [], { tx })
    return { saving: asked }
  })
  assert.equal(factOf(await saving)['change'], 'changed')
})

test('only a connection that may act is offered to save a document', async t => {
  const { owner, connect } = await desk(t)
  for (const [level, isOffered] of [['read', false], ['suggest', false], ['act', true], ['full', true]] as const) {
    assert.equal((await (await connect(owner, { level })).offered()).includes('save_document'), isOffered, level)
  }
})

test('a person who types while an agent saves loses nothing, whoever comes first', async t => {
  const { c, owner, place, put, connect, docOf, versionsOf, bodyAt } = await desk(t)
  await put(place, [['documents', 'doc', page('Trang')]])
  const { use } = await connect(owner)
  const seen = { agent: 0, stale: 0, saved: 0, conflict: 0 }
  const typed: string[] = []
  const written: string[] = []
  const type = async (n: number, baseRev: number, body: readonly Block[]) => {
    const words = `Người ${n}`
    const { status, body: answer } = await c.visit(owner, 'POST', '/documents/doc/save', { requestId: `type-${n}`, baseRev, body: [...body, para(`mine-${n}`, words)] })
    assert.equal(status, 200, JSON.stringify(answer))
    assert.ok(answer.status === 'saved' || answer.status === 'conflict')
    seen[answer.status as 'saved' | 'conflict'] += 1
    typed.push(words)
    return answer.status === 'saved' ? [words] : []
  }
  const save = async (n: number, { revision, text }: Awaited<ReturnType<typeof readOf>>) => {
    const words = `Máy ${n}`
    const sent = await use('save_document', { id: 'doc', revision, text: `${text}\n${words}` })
    if (sent.isError) {
      assert.match(sent.content[0].text, /^This document has changed: it is at revision \d+ now/)
      seen.stale += 1
      return []
    }
    seen.agent += 1
    written.push(words)
    return [words]
  }
  const together = async (n: number, wait: number) => {
    const { rev, data } = await docOf('doc')
    const read = await readOf(use, 'doc')
    assert.equal(read.revision, rev)
    const saved = (await Promise.all([save(n, read), sleep(wait).then(() => type(n, rev, data?.body ?? []))])).flat()
    const now = (await docOf('doc')).data?.body?.map(textOf) ?? []
    assert.equal(saved.length, 1, 'one of the two is told that it saved')
    for (const words of [...(data?.body ?? []).map(textOf), ...saved]) assert.ok(now.includes(words), words)
  }
  for (let n = 0; n < 24; n++) await together(n, (n % 8) * 40)

  const [early, read] = [await docOf('doc'), await readOf(use, 'doc')]
  await type(100, early.rev, early.data?.body ?? [])
  await save(100, read)
  const [late, again] = [await docOf('doc'), await readOf(use, 'doc')]
  await save(101, again)
  await type(101, late.rev, late.data?.body ?? [])

  const kept = new Set<string>()
  for (const { n } of await versionsOf(owner, 'doc')) for (const block of await bodyAt(owner, 'doc', n)) kept.add(textOf(block) ?? '')
  assert.deepEqual([...typed, ...written].filter(words => !kept.has(words)), [])
  assert.equal(typed.length, 26)
  assert.ok(seen.agent > 0 && seen.stale > 0 && seen.saved > 0 && seen.conflict > 0, JSON.stringify(seen))
  t.diagnostic(JSON.stringify(seen))
})
