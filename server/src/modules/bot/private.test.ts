import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Need } from '../../../../shared/index.ts'
import { AT, chat, CLAUDE } from './testing/chat.ts'
import { hiddenAmong } from './hidden.ts'
import { nowText, readNeeds } from './needs.ts'
import { createReader } from './reading.ts'
import { idsIn } from './words.ts'

async function bench(t: TestContext) {
  const c = await chat(t, { ownRuns: true })
  const computer = await c.computer('Office Mac', [CLAUDE], '1.0.0')
  let n = 0
  const put = async (collection: string, id: string, data: Record<string, unknown>, op: 'put' | 'patch' = 'put') => {
    const [result] = await c.records.mutate(c.accountId, collection === 'documents' || collection === 'projects' ? 'browser' : 'server:workspace', [{ mutationId: `workspace:m${++n}`, op, collection, id, data }])
    assert.notEqual(result?.status, 'refused', JSON.stringify(result))
  }
  const remove = async (collection: string, id: string) => {
    const [result] = await c.records.mutate(c.accountId, 'browser', [{ mutationId: `gone-${++n}`, op: 'delete', collection, id }])
    assert.equal(result?.status, 'applied')
  }
  const item = (id: string, title: string, more: Record<string, unknown> = {}) =>
    put('issues', id, { team: null, title, description: '', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: null, createdAt: AT.toISOString(), ...more })
  const turn = async (text: string) => {
    const message = await c.write(text)
    c.at(1000)
    await c.handle.look()
    const [run] = await computer.poll()
    assert.ok(run, 'nothing was claimed')
    const use = async (name: string, args: object): Promise<string> => {
      const res = await c.app.request(run.tools?.path ?? '', { method: 'POST', headers: { authorization: `Bearer ${run.tools?.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
      const { result } = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } }
      return `${result.isError ? 'REFUSED: ' : ''}${result.content[0]?.text}`
    }
    const reply = async (words: string) => {
      assert.equal(await computer.report(run, [{ type: 'started' }, { type: 'done', text: words, files: [] }]), 200)
      await c.platform.outbox.drain()
      return (await c.history()).at(-1)
    }
    return { run, use, reply, message }
  }
  return { ...c, put, item, remove, turn, poll: () => computer.poll(), report: computer.report }
}

type Use = (name: string, args: object) => Promise<string>

const SECRET = /Salary|SHUT-1|Secret/

const row = (id: string, reason: Need['reason'] = 'due'): Need => ({ id: `${reason}:${id}`, since: AT.toISOString(), reason, product: 'office', title: id === 'SHUT-1' ? 'Salary review' : 'Lease', key: id, project: null, path: '/', step: reason === 'due' ? 'Finish it' : 'Answer Legan', count: 1, issue: id, session: null, run: null })

test('a private issue is not found, counted or opened, nor its files and comments, until it is shared or in a project', async t => {
  const c = await bench(t)
  const file = await c.files.put(c.accountId, { name: 'pay.txt', body: Buffer.from('Secret pay'), source: 'upload' })
  await c.item('OPEN-1', 'Review of the lease')
  await c.item('SHUT-1', 'Salary review', { description: 'Secret words', importedPrivate: true, files: [{ fileId: file.id, name: 'pay.txt', size: 1, text: 'done', lineCount: 1, truncated: false }] })
  await c.put('activity', 'c1', { issue: 'SHUT-1', kind: 'comment', who: c.accountId, text: 'Secret comment', at: AT.toISOString(), replies: [], attach: [] })
  const turn = await c.turn('What is in review?')
  for (const words of ['', 'review']) {
    const found = await turn.use('find_work', { words })
    assert.match(found, /^1 found/)
    assert.doesNotMatch(found, SECRET)
  }
  assert.match(await turn.use('find_work', { words: 'SHUT-1' }), /^Nothing has all these words/)
  assert.equal(await turn.use('read_work', { id: 'SHUT-1' }), (await turn.use('read_work', { id: 'NONE-1' })).replace('NONE-1', 'SHUT-1'))
  assert.match(await turn.use('read_work', { id: 'SHUT-1', file: file.id }), /^REFUSED: .* is not here/)
  assert.equal(await turn.use('continue_work', { item: 'SHUT-1', messages: [turn.message] }), (await turn.use('continue_work', { item: 'NONE-1', messages: [turn.message] })).replace('NONE-1', 'SHUT-1'))
  await c.put('issues', 'SHUT-1', { project: 'p-1' }, 'patch')
  assert.match(await turn.use('read_work', { id: 'SHUT-1' }), /Secret words[\s\S]*Secret comment/)
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  assert.match(await turn.use('read_work', { id: 'SHUT-1' }), /^REFUSED: /)
  await c.put('issues', 'SHUT-1', { importedPrivate: false }, 'patch')
  assert.match(await turn.use('find_work', { words: 'review' }), /^2 found/)
  assert.match(await turn.use('read_work', { id: 'SHUT-1', file: file.id }), /Secret pay/)
})

test('a private issue that an answer names is not kept as work it named, and its card, notices and place leave the prompt', async t => {
  const c = await bench(t)
  await c.item('OPEN-1', 'Mail about the lease', { outside: true })
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true, project: 'p-1' })
  const first = await c.turn('What is new?')
  await first.use('find_work', { words: '' })
  assert.deepEqual((await first.reply('SHUT-1 first, then OPEN-1.'))?.content['items'], ['SHUT-1', 'OPEN-1'])
  await c.db.tx(async tx => {
    const said = { kind: 'message' as const, channel: 'telegram', content: { files: [] }, refs: [], at: c.platform.clock.now() }
    const ids = [
      await c.handle.record(tx, c.accountId, { ...said, key: 'a', author: 'person', origin: 'outside', text: 'A forward' }),
      await c.handle.record(tx, c.accountId, { ...said, key: 'b', author: 'legan', origin: 'legan', text: 'Got it. Added to SHUT-1 (Salary review).' }),
    ]
    await tx.query("update bot_entries set item_id = 'SHUT-1' where id = any($1)", [ids])
  })
  const shared = await c.turn('Go on')
  assert.match(shared.run.prompt, /1\. SHUT-1 \| todo \| Salary review\n2\. OPEN-1/)
  assert.match(await shared.use('find_messages', { words: 'added' }), /Salary review/)
  await shared.reply('Fine.')
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  const shut = await c.turn('And now?')
  assert.match(shut.run.prompt, /1\. OPEN-1 \| todo/)
  assert.doesNotMatch(shut.run.prompt, SECRET)
  assert.match(await shut.use('find_messages', { words: 'added' }), /^No earlier message/)
  await shut.use('find_work', { words: '' })
  assert.deepEqual((await shut.reply('SHUT-1 and OPEN-1.'))?.content['items'], ['OPEN-1'])
})

test('what needs the person only counts what a private issue adds, and never says that nothing waits', async t => {
  const c = await bench(t)
  await c.item('OPEN-1', 'Lease', { dueDate: '2026-12-15' })
  await c.item('SHUT-1', 'Salary review', { dueDate: '2026-12-15', importedPrivate: true })
  const list = () => readNeeds({ zone: async () => null, list: async () => [row('OPEN-1'), row('SHUT-1'), row('SHUT-1', 'waiting'), row('SHUT-1', 'finished')] }, c.records, c.runs).list(c.accountId)
  assert.equal(nowText(await list()), 'Needs you\n• OPEN-1 Lease: Finish it\n\n3 more in Legan')
  await c.put('issues', 'OPEN-1', { importedPrivate: true }, 'patch')
  assert.equal(nowText(await list()), '4 more in Legan')
  await c.put('issues', 'OPEN-1', { importedPrivate: false }, 'patch')
  assert.doesNotMatch(JSON.stringify(await list()), SECRET)
  await c.put('issues', 'SHUT-1', { importedPrivate: false }, 'patch')
  assert.match(nowText(await list()), /SHUT-1 Salary review: Finish it\n• SHUT-1 Salary review: Answer Legan/)
})

test('a chat about an issue that is gone, or about a document of one that is not shared, is only counted', async t => {
  const c = await bench(t)
  await c.item('OPEN-1', 'Lease')
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true })
  await c.put('documents', 'doc-open', { title: 'Lease memo', issue: 'OPEN-1', body: [] })
  await c.put('documents', 'doc-shut', { title: 'Salary memo', issue: 'SHUT-1', body: [] })
  const about: [string, Record<string, unknown>][] = [['ses-open', { document: 'doc-open', documents: ['doc-open'] }], ['ses-gone', { issue: 'GONE-1' }], ['ses-shut', { document: 'doc-shut' }], ['ses-more', { documents: ['doc-open', 'doc-shut'] }], ['ses-plain', {}]]
  const session = { issue: null, document: null, project: null, agent: 'claude' as const, createdAt: AT.toISOString(), activities: [], runs: [], plan: null, sessionId: null }
  for (const [id, data] of about) await c.records.mutate(c.accountId, 'server:runs', [{ mutationId: `runs:${id}`, op: 'put', collection: 'agentSessions', id, data: { ...session, title: id, ...data } }])
  const rows = about.map(([id]) => ({ ...row(id, 'waiting'), title: id, key: null, issue: null, session: id }))
  const list = async () => nowText(await readNeeds({ zone: async () => null, list: async () => rows }, c.records, c.runs).list(c.accountId))
  assert.equal(await list(), 'Needs you\n• ses-open: Answer Legan\n• ses-plain: Answer Legan\n\n3 more in Legan')
  await c.put('issues', 'SHUT-1', { importedPrivate: false }, 'patch')
  assert.match(await list(), /ses-shut: Answer Legan\n• ses-more: Answer Legan[\s\S]*1 more in Legan/)
  await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'gone', op: 'delete', collection: 'issues', id: 'OPEN-1' }])
  assert.match(await list(), /ses-open: Answer Legan/, 'an open issue that was deleted stays as it was')
})

test('a chat about a deleted private issue, or about a document made for a private one, is only counted', async t => {
  const c = await bench(t)
  await c.item('OPEN-1', 'Lease')
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true })
  await c.item('GONE-1', 'Salary offer', { importedPrivate: true })
  await c.put('documents', 'doc-open', { title: 'Lease memo', issue: 'OPEN-1', body: [] })
  await c.put('documents', 'doc-copy', { title: 'Salary memo', issue: null, copiedFor: ['GONE-1'], body: [] })
  await c.remove('issues', 'GONE-1')
  const about: [string, Record<string, unknown>][] = [['ses-open', { document: 'doc-open', documents: ['doc-open'] }], ['ses-gone', { issue: 'GONE-1' }], ['ses-shut', { issue: null, documents: ['doc-open', 'doc-copy'] }], ['ses-plain', {}]]
  const session = { issue: null, document: null, project: null, agent: 'claude' as const, createdAt: AT.toISOString(), activities: [], runs: [], plan: null, sessionId: null }
  for (const [id, data] of about) await c.records.mutate(c.accountId, 'server:runs', [{ mutationId: `runs:${id}`, op: 'put', collection: 'agentSessions', id, data: { ...session, title: id, ...data } }])
  const rows = about.map(([id]) => ({ ...row(id, 'waiting'), title: id, key: null, issue: null, session: id }))
  assert.equal(nowText(await readNeeds({ zone: async () => null, list: async () => rows }, c.records, c.runs).list(c.accountId)), 'Needs you\n• ses-open: Answer Legan\n• ses-plain: Answer Legan\n\n2 more in Legan')
})

test('a list of what needs the person that was read before an issue became private only counts it', async t => {
  const c = await bench(t)
  await c.item('OPEN-1', 'Lease')
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true, project: 'p-1' })
  c.work.needs = [row('OPEN-1'), row('SHUT-1')]
  await c.write('What now?')
  c.at(1000)
  await c.handle.look()
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  const [run] = await c.poll()
  assert.match(run?.prompt ?? '', /OPEN-1 Lease: Finish it\n1 more in Legan/)
  assert.doesNotMatch(run?.prompt ?? '', SECRET)
})

for (const [how, prepare, words] of [
  ['read', async (use: Use) => { await use('read_work', { id: 'SHUT-1' }) }, 'The salary review asks for a decision.'],
  ['found', async (use: Use) => { await use('find_work', { words: '' }) }, 'Your salary review is still to do.'],
  ['had listed as waiting', async () => {}, 'Your salary review is due.'],
  ['named by its number', async () => {}, 'SHUT-1 is next.'],
] as const) {
  test(`an answer about an issue that Legan ${how} is not given to Legan again while the issue is private, and stays for the person`, async t => {
    const c = await bench(t)
    await c.item('SHUT-1', 'Salary review', { description: 'Secret words', importedPrivate: true, project: 'p-1' })
    c.work.needs = how === 'had listed as waiting' ? [row('SHUT-1')] : []
    const first = await c.turn('What is new?')
    await prepare(first.use)
    await first.reply(words)
    c.work.needs = []
    const plain = await c.turn('And the weather?')
    assert.ok(plain.run.prompt.includes(words))
    await plain.reply('Sunny, next to nothing to do.')
    await c.put('issues', 'SHUT-1', { project: null }, 'patch')
    const shut = await c.turn('And now?')
    assert.doesNotMatch(shut.run.prompt, /Salary|salary|SHUT-1|Secret/)
    assert.match(shut.run.prompt, /What is new\?[\s\S]*Sunny/)
    const word = how === 'named by its number' ? 'next' : 'salary'
    assert.doesNotMatch(await shut.use('find_messages', { words: word }), /Salary|salary|SHUT-1/)
    assert.ok((await c.history()).some(entry => entry.text === words))
    await c.put('issues', 'SHUT-1', { importedPrivate: false }, 'patch')
    assert.match(await shut.use('find_messages', { words: word }), /salary|SHUT-1/)
  })
}

test('a document of a private issue and an issue that becomes private before the question are not named', async t => {
  const c = await bench(t)
  await c.item('OUT-1', 'Mail', { outside: true })
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true, project: 'p-1' })
  await c.put('documents', 'doc-9', { title: 'Memo', issue: 'SHUT-1', body: [] })
  const turn = await c.turn('Go on with the memo')
  assert.match(await turn.use('continue_work', { item: 'doc-9', messages: [turn.message] }), /Continue its item SHUT-1/)
  await turn.use('find_work', { words: '' })
  await turn.use('continue_work', { item: 'SHUT-1', messages: [turn.message] })
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  assert.match(await turn.use('continue_work', { item: 'doc-9', messages: [turn.message] }), /^REFUSED: doc-9 is not an open item/)
  assert.match((await turn.reply('I will.'))?.text ?? '', /^Add “Go on with the memo” to its issue\?/)
})

test('an issue’s number is found in italics, in a longer word and at the end of a sentence', () => {
  assert.deepEqual(['_SHUT-1_ is next.', 'The SHUT-1-related work.', 'See SHUT-1.', '**SHUT-1**: done', 'doc_a1b2-'].map(text => idsIn(text).filter(id => /^(SHUT-1|doc_a1b2)$/.test(id)).length), [1, 1, 1, 1, 1])
  assert.deepEqual(idsIn('No number here, only words.'), [])
})

const body = (text: string) => [{ type: 'p', id: 'b1', text }]

test('an open issue is read without what Legan said about a document it may not read', async t => {
  const c = await bench(t)
  await c.item('OPEN-1', 'Lease')
  await c.item('SHUT-1', 'Pay', { importedPrivate: true })
  await c.put('documents', 'doc-1', { title: 'Lease memo', issue: 'OPEN-1', body: [] })
  await c.put('documents', 'doc-9', { title: 'Salary memo', issue: 'OPEN-1', copiedFor: ['SHUT-1'], body: [] })
  const made = await c.runs.start(c.accountId, { sessionId: 'ses-1', issueId: 'OPEN-1', agent: 'claude', message: 'Go' })
  const [spec] = await c.poll()
  assert.ok(spec)
  await c.report(spec, [{ type: 'started' }, { type: 'done', text: 'Ready.', files: [] }])
  for (const [id, title] of [['doc-1', 'Lease memo'], ['doc-9', 'Salary memo']] as const) await c.records.addActivity(c.accountId, 'server:documents', { mutationId: `documents:${id}`, id: `act-${id}`, entry: { issue: 'OPEN-1', kind: 'comment', who: 'legan', text: `Legan made the document “${title}” for this work item.`, at: AT.toISOString(), replies: [], attach: [], document: id, run: made.id } })
  const turn = await c.turn('What about the lease?')
  const read = await turn.use('read_work', { id: 'OPEN-1' })
  assert.match(read, /Lease memo/)
  assert.doesNotMatch(read, /Salary/)
})

test('a document of a private issue is not found, opened or named until the issue is shared', async t => {
  const c = await bench(t)
  await c.item('OPEN-1', 'Review of the lease')
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true })
  await c.put('documents', 'doc-1', { title: 'Lease memo', kind: 'document', issue: 'OPEN-1', body: body('The lease ends in May') })
  await c.put('documents', 'doc-2', { title: 'Plain memo', kind: 'document', body: body('About lunch') })
  await c.put('documents', 'doc-3', { title: 'Orphan memo', kind: 'document', issue: 'GONE-1', body: body('About tea') })
  await c.item('GONE-1', 'Tea')
  await c.remove('issues', 'GONE-1')
  await c.put('documents', 'doc-4', { title: 'Own notes', kind: 'document', body: [{ type: 'issue', id: 'b1', ref: 'SHUT-1' }, { type: 'p', id: 'b2', text: 'Mine' }] })
  await c.put('documents', 'doc-9', { title: 'Salary memo', kind: 'document', issue: 'SHUT-1', body: body('Secret pay') })
  const turn = await c.turn('Which memos are there?')
  const found = await turn.use('find_work', { words: 'memo' })
  assert.match(found, /^3 found/)
  for (const id of ['doc-1', 'doc-2', 'doc-3']) assert.match(found, new RegExp(id))
  assert.doesNotMatch(found, /doc-9|Salary/)
  assert.equal(await turn.use('read_work', { id: 'doc-9' }), (await turn.use('read_work', { id: 'NONE-1' })).replace('NONE-1', 'doc-9'))
  assert.match(await turn.use('read_work', { id: 'doc-3' }), /About tea/)
  const notes = await turn.use('read_work', { id: 'doc-4' })
  assert.match(notes, /Own notes[\s\S]*Mine/, 'a link in the text does not hide a document')
  assert.doesNotMatch(notes, /Salary/)
  const reader = createReader({ db: c.db, records: c.records, documents: { unjudged: async () => [], markdown: async () => '' }, decks: { outline: async () => [] }, files: c.files, work: c.runs })
  const named = (text: string) => c.db.tx(tx => reader.named(tx, c.accountId, text))
  assert.deepEqual(await named('See doc-1 and doc-9.'), ['doc-1'])

  await c.put('issues', 'SHUT-1', { importedPrivate: false }, 'patch')
  assert.match(await turn.use('find_work', { words: 'memo' }), /^4 found[\s\S]*doc-9/)
  assert.match(await turn.use('read_work', { id: 'doc-9' }), /Secret pay/)
  assert.deepEqual(await named('See doc-1 and doc-9.'), ['doc-1', 'doc-9'])

  await c.put('issues', 'SHUT-1', { importedPrivate: true }, 'patch')
  assert.match(await turn.use('find_work', { words: 'memo' }), /^3 found/)
  assert.match(await turn.use('read_work', { id: 'doc-9' }), /^REFUSED: /)
  assert.deepEqual(await named('See doc-1 and doc-9.'), ['doc-1'])
})

test('what Legan said about a document is left out while the document’s issue is private, and a card or a list does not name it', async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true, project: 'p-1' })
  await c.put('documents', 'doc-9', { title: 'Salary memo', kind: 'document', issue: 'SHUT-1', body: body('Secret pay') })
  const first = await c.turn('What does the memo say?')
  await first.use('read_work', { id: 'doc-9' })
  await first.reply('It says that the pay goes up.')
  await c.handle.record(c.db, c.accountId, { key: 'card', channel: 'telegram', kind: 'message', author: 'legan', origin: 'outside', itemId: 'doc-9', text: 'x', content: { files: [] }, at: c.platform.clock.now() })
  await c.handle.record(c.db, c.accountId, { key: 'list', channel: 'telegram', kind: 'message', author: 'legan', origin: 'outside', text: 'x', content: { files: [], items: ['doc-9'] }, at: c.platform.clock.now() })
  const open = await c.turn('And the weather?')
  assert.match(open.run.prompt, /the pay goes up/)
  assert.match(open.run.prompt, /doc-9 \| document \| Salary memo/)
  await open.reply('Sunny.')
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  const shut = await c.turn('And now?')
  assert.doesNotMatch(shut.run.prompt, /the pay goes up|doc-9|Salary/)
  assert.match(shut.run.prompt, /What does the memo say\?[\s\S]*And the weather\?/)
  assert.doesNotMatch(await shut.use('find_messages', { words: 'pay' }), /goes up/)
  await c.put('issues', 'SHUT-1', { importedPrivate: false }, 'patch')
  assert.match(await shut.use('find_messages', { words: 'pay' }), /goes up/)
})

test('a document of a private issue stays unread after the issue is deleted, also when it is saved again, until the issue is back and shared', async t => {
  const c = await bench(t)
  const issue = { importedPrivate: true, project: 'p-1' }
  await c.item('SHUT-1', 'Salary review', issue)
  await c.put('documents', 'doc-9', { title: 'Salary memo', kind: 'document', issue: 'SHUT-1', body: body('Secret pay') })
  const first = await c.turn('What does the memo say?')
  await first.use('read_work', { id: 'doc-9' })
  await first.reply('It says that the wage goes up.')
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  await c.remove('issues', 'SHUT-1')
  const turn = await c.turn('And now?')
  const closed = async (when: string) => {
    assert.doesNotMatch(await turn.use('find_work', { words: 'memo' }), /doc-9|Salary/, when)
    assert.match(await turn.use('read_work', { id: 'doc-9' }), /^REFUSED: /, when)
    assert.doesNotMatch(await turn.use('find_messages', { words: 'wage' }), /goes up/, when)
  }
  assert.doesNotMatch(turn.run.prompt, /wage goes up|doc-9|SHUT-1|Salary/)
  await closed('deleted')
  await c.put('documents', 'doc-9', { title: 'Salary memo, again' }, 'patch')
  await closed('saved again')
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true })
  await closed('brought back unshared')
  await c.put('issues', 'SHUT-1', { importedPrivate: false }, 'patch')
  assert.match(await turn.use('find_work', { words: 'memo' }), /doc-9/)
  assert.match(await turn.use('read_work', { id: 'doc-9' }), /Secret pay/)
  assert.match(await turn.use('find_messages', { words: 'wage' }), /goes up/)
  await c.remove('issues', 'SHUT-1')
  assert.match(await turn.use('read_work', { id: 'doc-9' }), /Secret pay/, 'deleted while shared')
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true })
  await c.remove('documents', 'doc-9')
  await closed('the document is deleted too')
  await c.remove('issues', 'SHUT-1')
  await closed('both are deleted')
})

test('a document whose issue has not arrived is not read, and is once the issue is there', async t => {
  const c = await bench(t)
  await c.put('documents', 'doc-1', { title: 'Lease memo for 2026', kind: 'document', issue: 'NEW-1', body: body('May') })
  const turn = await c.turn('Which memos are there?')
  assert.match(await turn.use('read_work', { id: 'doc-1' }), /^REFUSED: /)
  await c.item('NEW-1', 'Lease')
  assert.match(await turn.use('read_work', { id: 'doc-1' }), /May/)
  await turn.reply('One for 2026, in UTF-8.')
  assert.match((await c.turn('Thanks')).run.prompt, /One for 2026, in UTF-8\./)
})

test('a copy of a document is read by the same rule as the document it came from', async t => {
  const c = await bench(t)
  await c.item('OPEN-1', 'Lease')
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true })
  await c.put('documents', 'copy-1', { title: 'Salary memo copy', copiedFor: ['SHUT-1'], body: body('Secret pay') })
  await c.put('documents', 'copy-2', { title: 'Salary deck copy', kind: 'deck', copiedFor: ['OPEN-1', 'SHUT-1'], slides: [] })
  await c.put('documents', 'copy-3', { title: 'Salary memo, placed', issue: 'OPEN-1', copiedFor: ['SHUT-1'], body: body('Secret pay') })
  await c.put('documents', 'copy-4', { title: 'Lease memo copy', copiedFor: ['OPEN-1'], body: body('May') })
  await c.put('documents', 'copy-5', { title: 'Plain memo copy', copiedFor: 'SHUT-1', body: body('Lunch') })
  const turn = await c.turn('What do I have?')
  const closed = async (when: string) => {
    const found = await turn.use('find_work', { words: 'copy' })
    assert.match(found, /copy-4[\s\S]*copy-5|copy-5[\s\S]*copy-4/, when)
    assert.doesNotMatch(await turn.use('find_work', { words: '' }), /Salary/, when)
    for (const id of ['copy-1', 'copy-2', 'copy-3']) assert.match(await turn.use('read_work', { id }), /^REFUSED: /, `${id}, ${when}`)
  }
  await closed('private')
  await c.db.tx(async tx => {
    await c.records.mutate(c.accountId, 'server:workspace', [{ mutationId: 'workspace:within', op: 'patch', collection: 'issues', id: 'OPEN-1', data: { importedPrivate: true } }], { tx })
    assert.deepEqual([...(await hiddenAmong(c.records, c.accountId, ['copy-4', 'OPEN-1'], tx))].toSorted(), ['OPEN-1', 'copy-4'], 'it sees what the same transaction wrote')
    await c.records.mutate(c.accountId, 'server:workspace', [{ mutationId: 'workspace:back', op: 'patch', collection: 'issues', id: 'OPEN-1', data: { importedPrivate: false } }], { tx })
  })
  await c.remove('issues', 'SHUT-1')
  await closed('deleted')
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true })
  await c.put('issues', 'SHUT-1', { importedPrivate: false }, 'patch')
  for (const id of ['copy-1', 'copy-2', 'copy-3']) assert.match(await turn.use('read_work', { id }), /Salary/, id)
})

test('an open issue is read without what Legan wrote there from a private source, and with what the person wrote', async t => {
  const c = await bench(t)
  await c.item('OPEN-1', 'Lease', { parent: 'SHUT-1' })
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true, project: 'p-1' })
  await c.put('documents', 'doc-9', { title: 'Salary memo', issue: 'SHUT-1', body: body('Secret pay') })
  const work = async (sessionId: string, text: string, more: object = {}) => {
    const run = await c.runs.start(c.accountId, { sessionId, issueId: 'OPEN-1', agent: 'claude', message: 'Go', ...more })
    const [spec] = await c.poll()
    assert.equal(spec?.id, run.id)
    await c.report(spec, [{ type: 'started' }, { type: 'done', text, files: [] }])
    return run
  }
  const made = await work('ses-1', 'The wage goes up by nine.', { sources: ['doc-9'] })
  await work('ses-1', 'Nine, in short.')
  await work('ses-2', 'The lease ends in May.')
  await c.put('activity', 'own', { issue: 'OPEN-1', kind: 'comment', who: null, text: 'My own words', at: AT.toISOString(), replies: [{ id: 'r-1', who: 'legan', text: 'Legan’s reply: nine', at: AT.toISOString() }, { id: 'r-2', who: null, text: 'My own reply', at: AT.toISOString() }], attach: [], run: made.id })
  for (const [id, run] of [['nobody', 'run_nobody'], ['none', undefined]]) await c.put('activity', `by-${id}`, { issue: 'OPEN-1', kind: 'comment', who: 'legan', text: `Unknown ${id}`, at: AT.toISOString(), replies: [], attach: [], ...(run && { run }) })
  await c.put('activity', 'mine', { issue: 'OPEN-1', kind: 'comment', who: null, text: 'Another of mine', at: AT.toISOString(), replies: [{ id: 'r-3', who: 'legan', text: 'Unknown reply', at: AT.toISOString() }], attach: [] })
  await c.put('activity', 'line', { issue: 'OPEN-1', kind: 'event', who: null, text: 'moved it under Salary review', at: AT.toISOString(), attach: [] })
  const turn = await c.turn('What about the lease?')
  const read = () => turn.use('read_work', { id: 'OPEN-1' })
  const before = await read()
  assert.match(before, /Another of mine/)
  assert.doesNotMatch(before, /Unknown/)
  for (const words of [/goes up by nine/, /Nine, in short/, /ends in May/, /My own words/, /Legan’s reply/, /My own reply/]) assert.match(before, words)
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  for (const when of ['private', 'deleted']) {
    if (when === 'deleted') await c.remove('issues', 'SHUT-1')
    const shut = await read()
    assert.match(shut, /My own words[\s\S]*My own reply/, when)
    assert.match(shut, /ends in May/, when)
    assert.doesNotMatch(shut, /nine|Nine|Salary|SHUT-1/, when)
  }
})

test('a new issue with the number of a deleted private one is read without the comments of the old one, also one that comes late', async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Salary review', { importedPrivate: true, project: 'p-1' })
  const comment = (id: string, text: string) => c.put('activity', id, { issue: 'SHUT-1', kind: 'comment', who: c.accountId, text, at: c.platform.clock.now().toISOString(), replies: [], attach: [] })
  await comment('old', 'Secret comment')
  await c.runs.start(c.accountId, { sessionId: 'ses-1', issueId: 'SHUT-1', agent: 'claude', message: 'Go' })
  const [spec] = await c.poll()
  assert.ok(spec)
  await c.report(spec, [{ type: 'started' }])
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  c.at(1000)
  await c.remove('issues', 'SHUT-1')
  await c.item('SHUT-1', 'Lunch')
  c.at(2000)
  await comment('new', 'Soup')
  await c.report(spec, [{ type: 'done', text: 'Secret result', files: [] }], 2)
  const read = await (await c.turn('What is for lunch?')).use('read_work', { id: 'SHUT-1' })
  assert.match(read, /Lunch[\s\S]*Soup/)
  assert.doesNotMatch(read, /Secret/)
})

test('the subject and the file names of a mail are in no prompt and no search', async t => {
  const c = await bench(t)
  await c.db.query("insert into bot_entries (id, account_id, key, kind, subkind, author, origin, channel, content, at, changed_at) values ('ent_mail', $1, 'mail', 'card', 'mail', 'legan', 'outside', 'email', $2, $3, $3)", [c.accountId, JSON.stringify({ subject: 'Salary offer', files: ['Salary.pdf'] }), AT])
  const turn = await c.turn('What is new?')
  assert.doesNotMatch(turn.run.prompt, SECRET)
  assert.match(await turn.use('find_messages', { words: 'salary' }), /^No earlier message/)
})
