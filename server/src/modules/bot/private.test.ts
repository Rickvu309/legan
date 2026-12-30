import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Need } from '../../../../shared/index.ts'
import { AT, chat, CLAUDE } from './testing/chat.ts'
import { hiddenAmong } from './hidden.ts'
import { nowText, readNeeds } from './needs.ts'
import { createReader } from './reading.ts'
import { CANT_SEND, idsIn, NOTHING_STOPPED, QUESTION_DROPPED } from './words.ts'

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
      await c.handle.record(tx, c.accountId, { ...said, key: 'b', author: 'legan', origin: 'legan', text: 'Got it. Added to SHUT-1 (Salary review).', content: { files: [], behind: [] } }),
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
    assert.doesNotMatch(shut.run.prompt, /Salary|salary|SHUT-1|Secret|Sunny/)
    assert.match(shut.run.prompt, /What is new\?[\s\S]*And the weather\?/)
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
  const made = await c.runs.start(c.accountId, { startedBy: c.accountId, sessionId: 'ses-1', issueId: 'OPEN-1', agent: 'claude', message: 'Go' })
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
  const reader = createReader({ db: c.db, records: c.records, documents: { slideWords: () => '', markedProposal: async () => false, usedWeb: async () => new Map(), unjudged: async () => [], markdown: async () => [''] }, decks: { outline: async () => [] }, files: c.files, work: c.runs })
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

test('a slide is read with the numbers and the source of its chart', async t => {
  const c = await bench(t)
  await c.put('documents', 'deck-1', { title: 'Year', kind: 'deck', slides: [{ id: 's', layout: 'chart', title: 'Sales', body: 'Up', notes: '', source: 'The books', chart: { label: 'Revenue', unit: 'EUR', series: [{ label: 'Q1', value: 12 }] } }] })
  assert.match(await (await c.turn('How were sales?')).use('read_work', { id: 'deck-1' }), /Slide 1: Sales\n+Up\n+Revenue \| EUR\nQ1 \| 12\n+Source: The books/)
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
    const run = await c.runs.start(c.accountId, { startedBy: c.accountId, sessionId, issueId: 'OPEN-1', agent: 'claude', message: 'Go', ...more })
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
  await c.runs.start(c.accountId, { startedBy: c.accountId, sessionId: 'ses-1', issueId: 'SHUT-1', agent: 'claude', message: 'Go' })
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

const SHARED = { importedPrivate: true, project: 'p-1' }

test('an answer that follows an earlier one goes with what that one was made from, also when it found it by searching', async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', { ...SHARED, description: 'Nine' })
  const first = await c.turn('What does it say?')
  await first.use('read_work', { id: 'SHUT-1' })
  await first.reply('The raise is nine.')
  await (await c.turn('Shorter please')).reply('Nine.')
  const old = await c.turn('Something else')
  await old.reply('Fine.')
  await c.db.query('update bot_entries set apart = true')
  const search = await c.turn('What was the raise?')
  assert.doesNotMatch(search.run.prompt, /nine/i)
  await c.db.query('update bot_entries set apart = false')
  assert.match(await search.use('find_messages', { words: 'raise' }), /raise is nine/)
  await c.db.query('update bot_entries set apart = true')
  await search.reply('It was IX.')
  await c.db.query('update bot_entries set apart = false')
  const thanks = await c.turn('Thanks')
  assert.match(thanks.run.prompt, /raise is nine[\s\S]*Nine\.[\s\S]*It was IX/)
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  await thanks.reply('Welcome.')
  const shut = await c.turn('And now?')
  assert.doesNotMatch(shut.run.prompt, /nine|IX/i)
  assert.match(shut.run.prompt, /What does it say\?[\s\S]*Shorter please/)
  assert.doesNotMatch(await shut.use('find_messages', { words: 'nine' }), /raise is/)
})

const forget = (c: Awaited<ReturnType<typeof bench>>, words: string, given: string[] | null = null) => c.db.query("update bot_entries set content = content - 'behind' || $2 where text like $1", [`${words}%`, given ? { given } : {}])

for (const [what, prepare] of [
  ['from before answers had a list', (c: Awaited<ReturnType<typeof bench>>) => forget(c, 'An older answer')],
  ['with more behind it than a list holds', (c: Awaited<ReturnType<typeof bench>>) => c.db.query("update bot_entries set content = content || '{\"behind\": [\"unknown\"]}' where text like 'An older answer%'")],
] as const) test(`an answer ${what} follows the rule for its account, and later answers keep their own list`, async t => {
  const c = await bench(t)
  await (await c.turn('What is new?')).reply('An older answer.')
  await prepare(c)
  const open = await c.turn('Shorter')
  assert.match(open.run.prompt, /An older answer/)
  assert.match(await open.use('find_messages', { words: 'older answer' }), /An older answer/)
  await open.reply('Built on it.')
  await c.item('SHUT-1', 'Pay review', SHARED)
  const shut = await c.turn('And now?')
  assert.doesNotMatch(shut.run.prompt, /An older answer|Built on it/)
  assert.doesNotMatch(await shut.use('find_messages', { words: 'older answer' }), /An older answer/)
  await shut.reply('A newer answer.')
  assert.match((await c.turn('Go on')).run.prompt, /A newer answer/)
})

for (const id of ['ISS-1', 'ISS-2']) test(`an answer that follows a receipt goes with the issue it is about and with one it names: ${id}`, async t => {
  const c = await bench(t)
  await c.item('ISS-1', 'Pay review', SHARED)
  await c.item('ISS-2', 'Lease', SHARED)
  await c.db.tx(tx => c.handle.record(tx, c.accountId, { key: 'receipt', kind: 'message', channel: 'telegram', author: 'legan', origin: 'legan', itemId: 'ISS-1', text: 'Got it. To add this to ISS-2 instead, reply to my last message about it.', content: { files: [] }, at: c.platform.clock.now() }))
  const first = await c.turn('What did you do?')
  assert.match(first.run.prompt, /Got it\. To add this/)
  await first.reply('I made a new one.')
  const open = await c.turn('And now?')
  assert.match(open.run.prompt, /I made a new one/)
  await open.reply('Fine.')
  await c.put('issues', id, { project: null }, 'patch')
  assert.doesNotMatch((await c.turn('And then?')).run.prompt, /Got it|I made a new one/)
})

test('an answer notes only what the messages it was given were made from, not what was left out for its length', async t => {
  const c = await bench(t)
  await c.item('OPEN-1', 'Lease')
  const first = await c.turn('What about the lease?')
  await first.use('read_work', { id: 'OPEN-1' })
  await first.reply('It ends in May.')
  const behind = async () => (await c.db.query<{ behind: string[] }>("select behind from bot_turns where state = 'running'")).rows[0]?.behind
  const near = await c.turn('And now?')
  assert.deepEqual([near.run.prompt.includes('It ends in May.'), await behind()], [true, ['OPEN-1']])
  await near.reply('Nothing new.')
  await c.item('OPEN-2', 'Lunch')
  for (let i = 0; i < 6; i++) await (await c.turn(`Write ${i}`)).reply(`${'A long text about nothing. '.repeat(300)}${i}`)
  const far = await c.turn('And now?')
  assert.deepEqual([far.run.prompt.includes('It ends in May.'), (await behind())?.length], [false, 1], 'what the long texts were made from still counts')
  await c.db.query("update bot_entries set content = jsonb_set(content, '{behind}', '[]') where text like 'A long text%'")
  await far.reply('Fine.')
  await c.db.query("update bot_entries set content = jsonb_set(content, '{behind}', '[]') where text = 'Fine.'")
  await c.turn('And today?')
  assert.deepEqual(await behind(), [])
})

for (const closes of [false, true]) test(`an answer that began in one version and used the tools of another counts as one without a list, and ${closes ? 'stays in Legan once what it read is closed' : 'goes out'}`, async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  await c.item('OPEN-1', 'Lease')
  const sent: string[] = []
  c.handle.connect({ speak: async said => void sent.push(said.text) })
  const turn = await c.turn('What does it say?')
  await c.db.query("update bot_turns set given = '{OPEN-1,SHUT-1}' where state = 'running'")
  if (closes) await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  await turn.reply('It is about May.')
  assert.deepEqual(sent, [closes ? CANT_SEND : 'It is about May.'])
  assert.doesNotMatch((await c.turn('And now?')).run.prompt, /It is about May/)
})

for (const [what, error, shows] of [['work under “Now” that was given it', 'It broke at nine.', true], ['its number', 'SHUT-1 broke at nine.', false]] as const) test(`what Legan says about an answer that failed goes with an issue that it knew only by ${what}`, async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  const { id: run } = await c.runs.start(c.accountId, { startedBy: c.accountId, sessionId: 'ses-1', agent: 'claude', message: 'Go', sources: ['SHUT-1'] })
  const [spec] = await c.poll()
  assert.ok(spec)
  await c.report(spec, [{ type: 'started' }, { type: 'done', text: 'Ready.', files: [] }])
  if (shows) c.work.needs = [{ ...row('OPEN-1', 'finished'), key: null, issue: null, title: 'Raise', behind: { issues: [], documents: [], runs: [run] } }]
  const turn = await c.turn('What is new?')
  assert.doesNotMatch(turn.run.prompt, /Raise/)
  assert.equal(turn.run.prompt.includes('no id, name left out: finished, ready to check'), shows)
  await c.report(turn.run, [{ type: 'started' }, { type: 'failed', error }])
  await c.platform.outbox.drain()
  c.work.needs = []
  const open = await c.turn('Try again')
  assert.match(open.run.prompt, /broke at nine/)
  await open.reply('I tried again.')
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  assert.doesNotMatch((await c.turn('And now?')).run.prompt, /broke at nine|I tried again/)
})

test('what Legan says about an answer that failed goes with what that answer was given', async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  const turn = await c.turn('What does it say?')
  await turn.use('read_work', { id: 'SHUT-1' })
  assert.equal(await c.report(turn.run, [{ type: 'started' }, { type: 'failed', error: 'The raise of nine is too long.' }]), 200)
  await c.platform.outbox.drain()
  const open = await c.turn('Try again')
  assert.match(open.run.prompt, /I could not answer this\. The raise of nine/)
  await open.reply('All right.')
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  assert.doesNotMatch((await c.turn('And now?')).run.prompt, /raise of nine/)
})

test('an answer about an issue keeps its rule when its number belongs to another one', async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  const first = await c.turn('What does it say?')
  await first.use('read_work', { id: 'SHUT-1' })
  await first.reply('The raise is nine.')
  await c.handle.record(c.db, c.accountId, { key: 'card', channel: 'telegram', kind: 'message', author: 'legan', origin: 'outside', itemId: 'SHUT-1', text: 'x', content: { files: [] }, at: c.platform.clock.now() })
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  await c.remove('issues', 'SHUT-1')
  c.at(1000)
  await c.item('SHUT-1', 'Lunch')
  const next = await c.turn('And now?')
  assert.doesNotMatch(next.run.prompt, /nine|SHUT-1|Lunch/)
  assert.doesNotMatch(await next.use('find_messages', { words: 'raise' }), /nine/)
  assert.match(await next.use('read_work', { id: 'SHUT-1' }), /Lunch/)
  await next.reply('Lunch is at noon.')
  assert.match((await c.turn('Thanks')).run.prompt, /Lunch is at noon/)
})

test('an open issue is read without the number of a document that may not be read, and an answer goes with what stands behind Legan’s comments', async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  await c.put('documents', 'doc-9', { title: 'Pay memo', issue: 'SHUT-1', body: body('Nine') })
  await c.item('OPEN-1', 'Lease', { document: 'doc-9' })
  const { id: run } = await c.runs.start(c.accountId, { startedBy: c.accountId, sessionId: 'ses-1', issueId: 'OPEN-1', agent: 'claude', message: 'Go', sources: ['SHUT-1'] })
  const [spec] = await c.poll()
  assert.ok(spec)
  await c.report(spec, [{ type: 'started' }, { type: 'done', text: 'Ready.', files: [] }])
  await c.records.addActivity(c.accountId, 'server:documents', { mutationId: 'documents:said', id: 'act-1', entry: { issue: 'OPEN-1', kind: 'comment', who: 'legan', text: 'The raise is nine.', at: AT.toISOString(), replies: [], attach: [], run } })
  const first = await c.turn('What about the lease?')
  assert.match(await first.use('read_work', { id: 'OPEN-1' }), /Document: doc-9[\s\S]*The raise is nine/)
  await first.reply('It speaks of nine.')
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  const shut = await c.turn('And now?')
  assert.doesNotMatch(shut.run.prompt, /of nine/)
  assert.doesNotMatch(await shut.use('read_work', { id: 'OPEN-1' }), /doc-9|nine/)
})

for (const how of ['read', 'named', 'was told of under “Now”', 'read a comment about']) for (const when of ['later', 'while Legan answers']) if (how !== 'named' || when === 'later') test(`an answer about a document that Legan ${how} stays away when only the document is moved to an open issue ${when}`, async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  await c.item('OPEN-1', 'Lease')
  await c.item('OPEN-2', 'Lunch')
  await c.put('documents', 'doc-9', { title: 'Pay memo', issue: 'SHUT-1', body: body('Nine') })
  if (how === 'was told of under “Now”') c.work.needs = [{ ...row('OPEN-2'), key: null, issue: null, title: 'Pay memo', behind: { issues: [], documents: ['doc-9'] } }]
  if (how === 'read a comment about') {
    const { id: run } = await c.runs.start(c.accountId, { startedBy: c.accountId, sessionId: 'ses-1', issueId: 'OPEN-1', agent: 'claude', message: 'Go', sources: ['doc-9'] })
    const [spec] = await c.poll()
    assert.ok(spec)
    await c.report(spec, [{ type: 'started' }, { type: 'done', text: 'Ready.', files: [] }])
    await c.records.addActivity(c.accountId, 'server:documents', { mutationId: 'documents:said', id: 'act-1', entry: { issue: 'OPEN-1', kind: 'comment', who: 'legan', text: 'The raise is nine.', at: AT.toISOString(), replies: [], attach: [], run } })
  }
  const first = await c.turn('What does the memo say?')
  if (how === 'read') assert.match(await first.use('read_work', { id: 'doc-9' }), /Nine/)
  if (how === 'read a comment about') assert.match(await first.use('read_work', { id: 'OPEN-1' }), /nine/)
  if (when !== 'later') await c.put('documents', 'doc-9', { issue: 'OPEN-2' }, 'patch')
  await first.reply(how === 'named' ? 'It says nine in doc-9.' : 'It says nine.')
  c.work.needs = []
  const open = await c.turn('And the weather?')
  assert.match(open.run.prompt, /It says nine/)
  await open.reply('Sunny.')
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  if (when === 'later') await c.put('documents', 'doc-9', { issue: 'OPEN-2' }, 'patch')
  const shut = await c.turn('And now?')
  assert.match(await shut.use('read_work', { id: 'doc-9' }), /Nine/)
  assert.doesNotMatch(shut.run.prompt, /It says nine/)
  assert.doesNotMatch(await shut.use('find_messages', { words: 'says nine' }), /It says nine/)
  assert.doesNotMatch(await shut.use('read_work', { id: 'OPEN-1' }), /nine/)
})

test('an answer goes with what a comment by Legan was made from', async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  await c.item('OPEN-1', 'Lease')
  const { id: run } = await c.runs.start(c.accountId, { startedBy: c.accountId, sessionId: 'ses-1', issueId: 'OPEN-1', agent: 'claude', message: 'Go', sources: ['SHUT-1'] })
  const [spec] = await c.poll()
  assert.ok(spec)
  await c.report(spec, [{ type: 'started' }, { type: 'done', text: 'Ready.', files: [] }])
  await c.records.addActivity(c.accountId, 'server:documents', { mutationId: 'documents:said', id: 'act-1', entry: { issue: 'OPEN-1', kind: 'comment', who: 'legan', text: 'The raise is nine.', at: AT.toISOString(), replies: [], attach: [], run } })
  const first = await c.turn('What about the lease?')
  assert.match(await first.use('read_work', { id: 'OPEN-1' }), /The raise is nine/)
  await first.reply('It speaks of nine.')
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  assert.doesNotMatch((await c.turn('And now?')).run.prompt, /of nine/)
})

for (const had of [false, true]) test(`an answer with more behind it than a list holds ${had ? 'goes out in the fixed words where an issue was private once' : 'goes out as usual where no issue was ever private'}`, async t => {
  const c = await bench(t)
  const sent: string[] = []
  c.handle.connect({ speak: async said => void sent.push(said.text) })
  if (had) await c.item('SHUT-1', 'Pay review', SHARED)
  for (const [most, words] of [[10_000, 'whole'], [10_001, 'cut']] as const) {
    const turn = await c.turn('What is new?')
    await c.db.query("update bot_turns set behind = array(select 'OLD-' || n from generate_series(1, $1::int) n) where state = 'running'", [most])
    await turn.reply(`All of it, ${words}.`)
  }
  assert.deepEqual(sent, ['All of it, whole.', had ? CANT_SEND : 'All of it, cut.'])
  assert.equal((await c.history()).find(entry => entry.text === 'All of it, cut.')?.heldBack, had ? 'not_readable' : null)
})

test('work in “Now” goes by what it was given, before the question and after the answer', async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  const work = async (sessionId: string, sources: string[]) => {
    const { id } = await c.runs.start(c.accountId, { startedBy: c.accountId, sessionId, title: sessionId, agent: 'claude', message: 'Go', sources })
    const [spec] = await c.poll()
    assert.ok(spec)
    await c.report(spec, [{ type: 'started' }, { type: 'done', text: 'Ready.', files: [] }])
    return { ...row(sessionId, 'finished'), title: `Raise in ${sessionId}`, key: null, issue: null, session: sessionId, run: id }
  }
  const rows = [await work('ses-pay', ['SHUT-1']), await work('ses-lunch', [])]
  const read = () => readNeeds({ zone: async () => null, list: async () => rows }, c.records, c.runs).list(c.accountId)
  c.work.needs = await read()
  const first = await c.turn('What is new?')
  assert.match(first.run.prompt, /Raise in ses-pay[\s\S]*Raise in ses-lunch/)
  await first.reply('One is about nine.')
  await c.write('And now?')
  await c.handle.look()
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  c.at(1000)
  await c.handle.look()
  const [next] = await c.poll()
  assert.match(next?.prompt ?? '', /Raise in ses-lunch[\s\S]*1 more in Legan/)
  assert.doesNotMatch(next?.prompt ?? '', /ses-pay|about nine/)
  assert.equal(nowText(await read()), 'To check\n• Raise in ses-lunch: Answer Legan\n\n1 more in Legan')
  await c.remove('issues', 'SHUT-1')
  c.at(1000)
  await c.item('SHUT-1', 'Lunch')
  assert.equal(nowText(await read()), 'To check\n• Raise in ses-lunch: Answer Legan\n\n1 more in Legan', 'its number belongs to another issue now')
})

for (const asks of ['in its own words', 'before it adds to an issue'] as const) for (const closes of [false, true]) test(`a question Legan asks ${asks} that could not be sent yet is ${closes ? 'closed and starts nothing when what stands behind it can’t be read any more' : 'sent when it can go'}`, async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  await c.item('OUT-1', 'Mail', { outside: true })
  const sent: string[] = []
  let refuses = true
  c.handle.connect({ speak: async said => {
    if (refuses) throw new Error('Not now')
    sent.push(said.text)
  } })
  const turn = await c.turn('Plan it')
  if (asks === 'in its own words') await turn.use('read_work', { id: 'SHUT-1' })
  else {
    await turn.use('find_work', { words: '' })
    await turn.use('continue_work', { item: 'SHUT-1', messages: [turn.message] })
  }
  await turn.reply(asks === 'in its own words' ? 'It is nine.\nLEGAN_ASKS: Shall I raise it?' : '')
  if (closes) await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  refuses = false
  c.at(10 * 60_000)
  await c.platform.outbox.drain()
  const question = (await c.history()).findLast(entry => entry.kind === 'question')
  assert.ok(question?.expiresAt)
  const isOpen = question.answer === null && new Date(question.expiresAt) > c.platform.clock.now()
  assert.deepEqual([sent.length, sent[0] === QUESTION_DROPPED, isOpen, question.heldBack], closes ? [1, true, false, 'not_readable'] : [1, false, true, null])
  const { rows } = await c.db.query<{ state: string }>('select state from bot_steps')
  assert.deepEqual(rows.map(({ state }) => state), asks === 'in its own words' ? [] : [closes ? 'dropped' : 'asked'])
})

test('an answer that could not be sent yet stays in Legan when what stands behind it can’t be read any more', async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  const sent: string[] = []
  let refuses = true
  c.handle.connect({ speak: async said => {
    if (refuses) throw new Error('Not now')
    sent.push(said.text)
  } })
  const turn = await c.turn('What does it say?')
  await turn.use('read_work', { id: 'SHUT-1' })
  await turn.reply('It is nine.')
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  refuses = false
  c.at(10 * 60_000)
  await c.platform.outbox.drain()
  assert.deepEqual([sent, (await c.history()).findLast(entry => entry.author === 'legan')], [[CANT_SEND], { ...(await c.history()).findLast(entry => entry.text === 'It is nine.'), heldBack: 'not_readable' }])
})

test('what /stop says is not taken as Legan’s own words when it quotes a message', async t => {
  const c = await bench(t)
  const said = async () => {
    await c.write('/stop')
    await c.platform.outbox.drain()
    const { rows } = await c.db.query<{ text: string; origin: string; own_only: boolean }>("select text, origin, own_only from bot_entries where author = 'legan' order by at desc, seq desc limit 1")
    return rows[0]
  }
  assert.deepEqual(await said(), { text: NOTHING_STOPPED, origin: 'legan', own_only: true })
  await c.write('Forwarded: pay the rent today')
  assert.deepEqual(await said(), { text: 'Stopped:\n• My answer to “Forwarded: pay the rent today”', origin: 'outside', own_only: false })
  const next = await c.turn('What is new?')
  assert.doesNotMatch(next.run.prompt, /My answer to/)
  assert.doesNotMatch(await next.use('find_messages', { words: 'answer rent' }), /My answer to/)
})

for (const closes of ['no', 'before /stop', 'before it is sent'] as const) test(`/stop ${closes === 'before /stop' ? 'only counts' : 'quotes'} a message for an issue: the issue is closed ${closes}`, async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  await c.item('OUT-1', 'Mail', { outside: true })
  const sent: string[] = []
  let refuses = false
  c.handle.connect({ speak: async said => {
    if (refuses) throw new Error('Not now')
    sent.push(said.text)
  } })
  const turn = await c.turn('Plan it')
  await turn.use('find_work', { words: '' })
  await turn.use('continue_work', { item: 'SHUT-1', messages: [turn.message] })
  await turn.reply('')
  sent.length = 0
  if (closes === 'before /stop') await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  refuses = true
  await c.write('/stop')
  await c.platform.outbox.drain()
  if (closes === 'before it is sent') await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  refuses = false
  c.at(10 * 60_000)
  await c.platform.outbox.drain()
  assert.deepEqual(sent, { no: ['Your waiting messages won’t start:\n• “Plan it”'], 'before /stop': ['Your waiting messages won’t start:\n• 1 more in Legan'], 'before it is sent': [CANT_SEND] }[closes])
  assert.deepEqual((await c.db.query<{ state: string }>('select state from bot_steps')).rows, [{ state: 'dropped' }])
})

for (const [name, hidden] of [['none hidden', 0], ['two hidden', 2]] as const) test(`/stop counts quoted messages and issues together in its eight lines: ${name}`, async t => {
  const c = await bench(t)
  await c.item('OUT-1', 'Mail', { outside: true })
  const sent: string[] = []
  c.handle.connect({
    speak: async said => void sent.push(said.text),
    stopWork: async () => ({ stopped: [], letGo: [...Array.from({ length: hidden }, () => ({ id: null, title: '', hidden: true as const })), ...Array.from({ length: 8 }, (_, i) => ({ id: `ABC-${i + 1}`, title: 'Deck' }))] }),
  })
  const turn = await c.turn('Plan it')
  await turn.use('find_work', { words: '' })
  await turn.use('continue_work', { item: 'OUT-1', messages: [turn.message] })
  await turn.reply('')
  sent.length = 0
  await c.write('/stop')
  await c.platform.outbox.drain()
  assert.deepEqual(sent, [['Your waiting messages won’t start:', '“Plan it”', ...Array.from({ length: 7 }, (_, i) => `ABC-${i + 1} Deck`), `${1 + hidden} more in Legan`].join('\n• ')])
})

test('what /now says stays in Legan when it could not be sent yet and an issue it names can’t be read any more', async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  const sent: string[] = []
  let refuses = true
  c.handle.connect({
    needs: { zone: async () => null, list: async () => [{ id: 'a', reason: 'waiting', title: 'Pay review', key: 'SHUT-1', step: 'Answer', issue: 'SHUT-1' }] },
    speak: async said => {
      if (refuses) throw new Error('Not now')
      sent.push(said.text)
    },
  })
  await c.write('/now')
  await c.platform.outbox.drain()
  assert.match((await c.history()).at(-1)?.text ?? '', /Pay review/)
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  refuses = false
  c.at(10 * 60_000)
  await c.platform.outbox.drain()
  assert.deepEqual([sent, (await c.history()).at(-1)?.heldBack], [[CANT_SEND], 'not_readable'])
})

test('an answer and a question go out in the fixed words, also the first time, once what stands behind them can’t be read any more', async t => {
  for (const [words, fixed] of [['It is nine.', CANT_SEND], ['It is nine.\nLEGAN_ASKS: Shall I raise SHUT-1?', QUESTION_DROPPED]] as const) {
    const c = await bench(t)
    await c.item('SHUT-1', 'Pay review', SHARED)
    const sent: string[] = []
    c.handle.connect({ speak: async said => void sent.push(said.text) })
    const turn = await c.turn('What does it say?')
    await turn.use('read_work', { id: 'SHUT-1' })
    assert.equal(await c.report(turn.run, [{ type: 'started' }, { type: 'done', text: words, files: [] }]), 200)
    await c.put('issues', 'SHUT-1', { project: null }, 'patch')
    await c.platform.outbox.drain()
    const said = (await c.history()).findLast(entry => entry.author === 'legan')
    assert.deepEqual([sent, said?.heldBack], [[fixed], 'not_readable'])
    assert.match(said?.text ?? '', /nine|raise/)
  }
})

test('a question that was dropped is closed also when the server stops right after it said so', async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  const sent: string[] = []
  const { tx } = c.platform.db
  c.handle.connect({ speak: async said => {
    sent.push(said.text)
    await c.handle.sent(c.db, c.accountId, said.key, 'telegram:1:1:1')
    c.platform.db.tx = async () => {
      throw new Error('Stopped')
    }
  } })
  const turn = await c.turn('What does it say?')
  await turn.use('read_work', { id: 'SHUT-1' })
  assert.equal(await c.report(turn.run, [{ type: 'started' }, { type: 'done', text: 'LEGAN_ASKS: Shall I raise it?', files: [] }]), 200)
  await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  await c.platform.outbox.drain()
  c.platform.db.tx = tx
  c.at(10 * 60_000)
  await c.platform.outbox.drain()
  const question = (await c.history()).findLast(entry => entry.kind === 'question')
  assert.deepEqual([sent, question?.heldBack], [[QUESTION_DROPPED], 'not_readable'])
  assert.ok(new Date(question?.expiresAt ?? '2100-01-01') <= c.platform.clock.now())
})

for (const then of ['stays open', 'is closed', 'gives its number to another one']) test(`the message of an answered question about an issue that ${then} keeps the rule of that issue`, async t => {
  const c = await bench(t)
  await c.item('SHUT-1', 'Pay review', SHARED)
  await c.item('OUT-1', 'Mail', { outside: true })
  const shown: (string | null)[] = []
  c.handle.connect({
    speak: async said => {
      await said.buttons?.()
      await c.handle.sent(c.db, c.accountId, said.key, `telegram:${said.key}`)
    },
    showChoice: async ({ choice }) => void shown.push(choice),
  })
  const turn = await c.turn('Plan it')
  await turn.use('find_work', { words: '' })
  await turn.use('continue_work', { item: 'SHUT-1', messages: [turn.message] })
  assert.match((await turn.reply(''))?.text ?? '', /SHUT-1 Pay review/)
  c.at(1000)
  if (then !== 'stays open') await c.put('issues', 'SHUT-1', { project: null }, 'patch')
  if (then === 'gives its number to another one') {
    await c.remove('issues', 'SHUT-1')
    await c.item('SHUT-1', 'Lunch')
  }
  c.at(1000)
  await c.write('no')
  await c.platform.outbox.drain()
  assert.deepEqual(shown, [then === 'stays open' ? 'Leave it' : null])
})
