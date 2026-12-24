import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Need } from '../../../../shared/index.ts'
import { AT, chat, CLAUDE } from './testing/chat.ts'
import { nowText, readNeeds } from './needs.ts'
import { idsIn } from './words.ts'

async function bench(t: TestContext) {
  const c = await chat(t, { ownRuns: true })
  const computer = await c.computer('Office Mac', [CLAUDE], '1.0.0')
  let n = 0
  const put = async (collection: string, id: string, data: Record<string, unknown>, op: 'put' | 'patch' = 'put') => {
    const [result] = await c.records.mutate(c.accountId, collection === 'documents' || collection === 'projects' ? 'browser' : 'server:workspace', [{ mutationId: `workspace:m${++n}`, op, collection, id, data }])
    assert.notEqual(result?.status, 'refused', JSON.stringify(result))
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
  return { ...c, put, item, turn, poll: () => computer.poll() }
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
  const list = () => readNeeds({ zone: async () => null, list: async () => [row('OPEN-1'), row('SHUT-1'), row('SHUT-1', 'waiting'), row('SHUT-1', 'finished')] }, c.records).list(c.accountId)
  assert.equal(nowText(await list()), 'Needs you\n• OPEN-1 Lease: Finish it\n\n3 more in Legan')
  await c.put('issues', 'OPEN-1', { importedPrivate: true }, 'patch')
  assert.equal(nowText(await list()), '4 more in Legan')
  await c.put('issues', 'OPEN-1', { importedPrivate: false }, 'patch')
  assert.doesNotMatch(JSON.stringify(await list()), SECRET)
  await c.put('issues', 'SHUT-1', { importedPrivate: false }, 'patch')
  assert.match(nowText(await list()), /SHUT-1 Salary review: Finish it\n• SHUT-1 Salary review: Answer Legan/)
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
