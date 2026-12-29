import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError } from '../../platform/index.ts'
import { holdBack } from '../../platform/testing/index.ts'
import { untilWaiting } from './testing/holding.ts'
import { setup } from './testing/support.ts'
import { talking } from './testing/talking.ts'
import { createUndo } from './undo.ts'

const A = 'Add a page on apples'
const B = 'Add a page on pears'
const C = 'Add a page on plums'
const FILE = 'Use this file'
const YES = 'Yes'
const PAGE = 'Make it one page'
const OFFER = 'I would cut the first rule.'

async function waiting(t: TestContext, texts = [A, B], app = false, withFile = false) {
  const c = await talking(t)
  const { clock, db } = c.platform
  await c.asked('Write a memo')
  await c.settle()
  const [first] = await c.work()
  assert.ok(first)
  const { claim } = c.computer
  const busy: string[] = [first.id]
  c.computer.claim = running => claim([...busy, ...(running ?? [])])
  clock.advance(withFile ? 60_000 : 5000)
  if (texts.includes(YES)) {
    await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: 'rules', collection: 'documents', id: 'doc-rules1', op: 'put', data: { title: 'Rules', body: [{ type: 'p', text: 'Open at eight.' }] } }])
    await c.write('Read my rules and suggest a cut')
    const ask = await c.turn()
    assert.match(await ask.use('read_work', { id: 'doc-rules1' }), /Open at eight/)
    await ask.done(`${OFFER}\nLEGAN_ASKS: Is that fine?`)
    await c.settle()
    clock.advance(1000)
  }
  const sent = withFile ? [A, FILE, B] : texts
  for (const [i, text] of sent.entries()) {
    if (withFile) clock.advance(5000)
    if (!app) await c.write(text, text === FILE ? { document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'a.txt', file_size: 10 } } : {})
    else {
      clock.advance(1000)
      const files = text === FILE ? [(await c.files.put(c.accountId, { name: 'a.txt', body: Buffer.from('An'), source: 'upload' })).id] : []
      const seen = (await c.entries()).at(-1)?.id ?? null
      assert.equal((await c.app.request('/api/channels/app/messages', { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ id: `message-${i}`, text, files, seen }) })).status, 201)
    }
  }
  const turn = await c.turn()
  let ids = turn.ids.slice(-texts.length)
  if (withFile) {
    const entries = await c.entries()
    const [firstId, fileId, lastId] = sent.map(text => entries.find(entry => entry.text === text)?.id)
    assert.ok(firstId && fileId && lastId)
    const refused = await turn.use('continue_work', { item: 'ISS-1', messages: [firstId, fileId, lastId] })
    assert.ok(refused.startsWith(`REFUSED: ${fileId} can’t be used`))
    ids = [firstId, lastId]
  }
  assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: ids }), texts.includes(YES) ? /goes with it/ : /^Noted\./)
  await turn.done()
  await c.settle()
  const rows = async () => (await db.query<{ id: string; waits_for: string | null; joined_to: string | null }>("select id, waits_for, joined_to from channels_inbound where kind = 'step' order by seq")).rows.slice(-texts.length)
  const comments = async () => (await c.records.list<string>(c.accountId, 'activity')).filter(row => row.data?.['issue'] === 'ISS-1' && row.data['kind'] === 'comment' && row.data['source'])
  const words = async () => (await comments()).map(row => row.data?.['text']).toSorted()
  assert.deepEqual(await words(), [texts.join('\n\n')])
  assert.equal((await rows())[0]?.waits_for, 'ISS-1')
  if (withFile) {
    const [file] = await c.work()
    assert.ok(file)
    busy.push(file.id)
    const view = await c.runs.get(c.accountId, file.id)
    assert.equal(view?.issueId, 'ISS-2')
    assert.equal(view?.inputs.length, 1)
  }
  const remove = async (text: string) => {
    const entry = (await c.entries()).find(one => one.text === text)
    assert.ok(entry)
    assert.ok((await c.app.request(`/api/bot/entries/${entry.id}`, { method: 'DELETE', headers: c.headers })).ok)
  }
  const finish = async () => {
    await c.computer.finish(first, 'The memo.')
    busy.shift()
    await c.settle()
    return c.work()
  }
  const started = async (message: string) => {
    const runs = await finish()
    assert.equal(runs.length, 1)
    const run = runs[0]!
    assert.ok(run.prompt.includes(message))
    const view = await c.s.runs.get(c.accountId, run.id)
    assert.equal(view?.message, message)
    return { run, view }
  }
  return { ...c, first, rows, comments, words, remove, finish, started }
}

for (const app of [false, true]) for (const gone of [A, B]) test(`on ${app ? 'the page' : 'Telegram'} only the ${gone === A ? 'second' : 'first'} message starts and both stay on the issue`, async t => {
  const c = await waiting(t, [A, B], app)
  await c.remove(gone)
  const kept = gone === A ? B : A
  const { run } = await c.started(kept)
  assert.doesNotMatch(run.prompt.split(kept).at(-1) ?? '', new RegExp(gone))
  assert.deepEqual(await c.words(), [A, B])
  for (const { data } of await c.comments()) {
    assert.equal(data?.['unsent'], data?.['text'] === gone ? true : null)
    assert.equal(data?.['run'] ?? null, data?.['text'] === gone ? null : run.id)
  }
})

for (const order of [[A, B], [B, A]]) test(`both messages stay on the issue and neither starts when the ${order[0] === A ? 'first' : 'second'} goes first`, async t => {
  const c = await waiting(t)
  for (const text of order) await c.remove(text)
  assert.deepEqual(await c.finish(), [])
  assert.deepEqual(await c.words(), [A, B])
})

test('the second of three messages takes the third along', async t => {
  const c = await waiting(t, [A, B, C])
  await c.remove(A)
  const [, second, third] = await c.rows()
  assert.equal(third?.joined_to, second?.id)
  const rest = [B, C].join('\n\n')
  await c.started(rest)
  assert.deepEqual(await c.words(), [A, rest])
})

for (const gone of [YES, PAGE]) test(`a proposal and its document ${gone === YES ? 'stay behind with the deleted yes' : 'go with the remaining yes'}`, async t => {
  const c = await waiting(t, [YES, PAGE])
  await c.remove(gone)
  const { run, view } = await c.started(gone === YES ? PAGE : YES)
  assert.equal(run.prompt.includes(OFFER), gone !== YES)
  assert.deepEqual(view?.sources, gone === YES ? [] : ['doc-rules1'])
  assert.deepEqual(view?.chosen, gone === YES ? [] : ['doc-rules1'])
  assert.deepEqual(await c.words(), [PAGE, YES])
})

test('a full day leaves the shared comment and no waiting work', async t => {
  const c = await waiting(t)
  const day = c.platform.clock.now().toISOString().slice(0, 10)
  assert.ok((await c.app.request(`/api/bot/days/${day}?zone=UTC`, { method: 'DELETE', headers: c.headers })).ok)
  assert.deepEqual(await c.finish(), [])
  assert.deepEqual(await c.words(), [[A, B].join('\n\n')])
})

test('a shared request starts once and stays together after it starts', async t => {
  const c = await waiting(t)
  const message = [A, B].join('\n\n')
  const { run } = await c.started(message)
  await c.remove(A)
  assert.deepEqual(await c.words(), [message])
  await c.computer.finish(run, 'Done.')
  await c.settle()
  assert.deepEqual(await c.work(), [])
})

for (const gone of [A, B]) test(`the person’s edit stays on the first comment when the ${gone === A ? 'first' : 'second'} message goes`, async t => {
  const c = await waiting(t)
  const edited = 'Use a table instead.'
  const id = (await c.comments())[0]!.id
  await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'edit', collection: 'activity', id, op: 'patch', data: { text: edited, edited: true } }])
  await c.remove(gone)
  await c.started(gone === A ? B : edited)
  assert.deepEqual(await c.words(), gone === A ? [B, edited] : [edited])
})

test('a reply and reaction added during deletion stay on the original comment', async t => {
  const c = await waiting(t)
  const id = (await c.comments())[0]!.id
  const replies = [{ id: 'r-1', text: 'Friday is fine', at: c.platform.clock.now().toISOString(), who: 'them', time: 'now' }]
  const reactions = { up: ['them'] }
  const { setActivityWords } = c.records
  c.records.setActivityWords = async (...args) => {
    c.records.setActivityWords = setActivityWords
    await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'reply', collection: 'activity', id, op: 'patch', data: { replies, reactions } }])
    return setActivityWords(...args)
  }
  await c.remove(A)
  await c.started(B)
  const data = (await c.comments()).find(row => row.id === id)?.data
  assert.deepEqual([data?.['text'], data?.['replies'], data?.['reactions']], [A, replies, reactions])
})

test('the stop command ends the waiting of the remaining message', async t => {
  const c = await waiting(t)
  await c.remove(A)
  await c.write('/stop')
  await c.settle()
  assert.ok((await c.rows()).every(row => !row.waits_for))
  assert.deepEqual(await c.words(), [A, B])
})

test('the button goes with the answer and undo can still stop the remaining message by its key', async t => {
  const c = await waiting(t)
  const button = (await c.entries()).findLast(entry => entry.content['undo'])
  assert.ok(button)
  await c.remove(A)
  assert.ok(!(await c.entries()).some(entry => entry.id === button.id))
  const key = (await c.rows())[1]!.id
  const undo = createUndo({ ...c.platform, conversation: c.conversation, channels: { of: () => assert.fail(), all: () => [] }, records: c.records, work: c.runs })
  const done = await c.platform.db.tx(tx => undo(tx, c.accountId, [{ keys: [key], item: 'ISS-1' }]))
  assert.deepEqual(done?.map(one => [one.is, one.message]), [['stopped', 'off']])
  assert.deepEqual(await c.finish(), [])
  assert.deepEqual(await c.words(), [A])
})

for (const app of [false, true]) for (const gone of [A, B]) test(`on ${app ? 'the page' : 'Telegram'} a file between messages stays on its own issue when the ${gone === A ? 'first' : 'last'} message goes`, async t => {
  const c = await waiting(t, [A, B], app, true)
  const [first, last] = await c.rows()
  assert.equal(last?.joined_to, first?.id)
  const attached = async () => (await c.records.list<string>(c.accountId, 'activity')).flatMap(({ data }) => data?.['issue'] === 'ISS-2' && Array.isArray(data['attach']) ? data['attach'] : [])
  const before = await attached()
  assert.equal(before.length, 1)
  await c.remove(gone)
  assert.ok(!c.telegramCalls.some(call => call.method === 'getFile'))
  assert.deepEqual(await attached(), before)
  const { view } = await c.started(gone === A ? B : A)
  assert.deepEqual(view?.inputs, [])
})

for (const gone of [A, B]) test(`the ${gone === A ? 'second' : 'first'} message waits for new words after its issue is shared again`, async t => {
  const c = await waiting(t)
  const privacy = async (importedPrivate: boolean) => {
    const [result] = await c.records.mutate(c.accountId, 'browser', [{ mutationId: `private-${importedPrivate}`, collection: 'issues', id: 'ISS-1', op: 'patch', data: { importedPrivate } }])
    assert.equal(result?.status, 'applied')
  }
  await privacy(true)
  assert.deepEqual(await c.finish(), [])
  await c.remove(gone)
  await privacy(false)
  await c.settle()
  assert.deepEqual(await c.work(), [])
  await c.asked(C, 'ISS-1')
  await c.settle()
  const runs = await c.work()
  assert.equal(runs.length, 1)
  const request = [gone === A ? B : A, C].join('\n\n')
  assert.equal((await c.runs.get(c.accountId, runs[0]!.id))?.message, request)
  assert.ok(runs[0]!.prompt.includes(request))
  assert.deepEqual(await c.words(), [A, B, C])
})

for (const gone of [A, B]) test(`the ${gone === A ? 'second' : 'first'} message goes with the next request after a busy start`, async t => {
  const c = await waiting(t)
  const { start } = c.runs
  let removed = false
  c.runs.start = async () => {
    c.runs.start = start
    await c.remove(gone)
    removed = true
    throw new HttpError(409, 'session_busy', 'Busy.')
  }
  assert.deepEqual(await c.finish(), [])
  assert.ok(removed)
  await c.asked(C, 'ISS-1')
  await c.settle()
  const runs = await c.work()
  assert.equal(runs.length, 1)
  const request = [gone === A ? B : A, C].join('\n\n')
  assert.equal((await c.runs.get(c.accountId, runs[0]!.id))?.message, request)
  assert.ok(runs[0]!.prompt.includes(request))
  assert.deepEqual(await c.words(), [A, B, C])
})

test('a private start waits for deletion and leaves the remaining message for the next request', async t => {
  const c = await waiting(t)
  const { start } = c.runs
  const { setActivityWords } = c.records
  const splitting = Promise.withResolvers<void>()
  let deletion: Promise<void> | undefined
  let waited = false
  c.records.setActivityWords = async (...args) => {
    c.records.setActivityWords = setActivityWords
    splitting.resolve()
    await untilWaiting(c.platform, 1)
    waited = true
    return setActivityWords(...args)
  }
  c.runs.start = async () => {
    c.runs.start = start
    deletion = c.remove(A)
    await Promise.race([splitting.promise, deletion])
    throw new HttpError(409, 'issue_private', 'Private.')
  }
  assert.deepEqual(await c.finish(), [])
  await deletion
  assert.ok(waited)
  const { rows } = await c.platform.db.query("select step, wordless from channels_inbound where waits_for = 'ISS-1'")
  assert.deepEqual(rows, [{ step: null, wordless: true }])
  await c.asked(C, 'ISS-1')
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  assert.equal((await c.runs.get(c.accountId, run.id))?.message, [B, C].join('\n\n'))
})

test('a successful start links the remaining message once when the first is deleted during the start', async t => {
  const c = await waiting(t)
  const { start } = c.runs
  c.runs.start = async (...args) => {
    c.runs.start = start
    const run = await start(...args)
    await c.remove(A)
    return run
  }
  const { run } = await c.started([A, B].join('\n\n'))
  const comment = (await c.comments()).find(row => row.data?.['text'] === B)
  assert.equal(comment?.data?.['run'], run.id)
  assert.equal(comment?.data?.['unsent'], null)
  await c.computer.finish(run, 'Done.')
  await c.settle()
  assert.deepEqual(await c.work(), [])
  assert.equal((await c.records.list(c.accountId, 'agentRuns')).length, 2)
})

test('/stop on the remaining message stops work being started for both messages', async t => {
  const c = await waiting(t)
  const { start } = c.runs
  let id: Awaited<ReturnType<typeof start>>['id'] | undefined
  c.runs.start = async (...args) => {
    c.runs.start = start
    await c.remove(A)
    await c.write('/stop')
    const other = await setup(t, { database: c.platform.database, thread: 'on' })
    other.platform.clock.advance(c.platform.clock.now().getTime() - other.platform.clock.now().getTime() + 2100)
    const release = await holdBack(c.platform, 'channels.next', '')
    await other.platform.outbox.drain()
    await release()
    assert.ok((await c.rows()).every(row => !row.waits_for))
    const run = await start(...args)
    id = run.id
    return run
  }
  assert.deepEqual(await c.finish(), [])
  assert.ok(id)
  assert.equal((await c.runs.get(c.accountId, id))?.state, 'stopped')
  await c.settle()
  assert.deepEqual(await c.work(), [])
  assert.equal((await c.records.list(c.accountId, 'agentRuns')).length, 2)
})

test('a refusal covers the remaining message when the first goes during the start', async t => {
  const c = await waiting(t)
  const { start } = c.runs
  let tries = 0
  c.runs.start = async (...args) => {
    if (++tries > 1) return start(...args)
    await c.remove(A)
    throw new HttpError(409, 'document_over_limit', 'Too large.')
  }
  const runs = await c.finish()
  await c.settle()
  assert.equal(tries, 1)
  assert.deepEqual(runs, [])
  assert.ok((await c.rows()).every(row => !row.waits_for))
  assert.deepEqual(await c.work(), [])
})

for (const gone of [A, B]) for (const hidden of [false, true]) test(`after the ${gone === A ? 'first' : 'second'} message goes, the other hears once that ${hidden ? 'its issue is private' : 'the person stopped the work'} just as it would alone`, async t => {
  const kept = gone === A ? B : A
  const notice = async (joined: boolean) => {
    const c = await waiting(t, joined ? [A, B] : [kept])
    if (hidden) {
      const { start } = c.runs
      c.runs.start = async (...args) => {
        c.runs.start = start
        if (joined) await c.remove(gone)
        await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'private', collection: 'issues', id: 'ISS-1', op: 'patch', data: { importedPrivate: true } }])
        return start(...args)
      }
      await c.computer.finish(c.first, 'The memo.')
    } else {
      if (joined) await c.remove(gone)
      await c.computer.ask(c.first, 'Which year?')
      await c.platform.db.tx(tx => c.runs.stopTogether(tx, c.accountId, [c.first.id], () => true))
    }
    const said = await c.settle()
    const replies = [...c.replies]
    assert.deepEqual(await c.settle(), [])
    assert.deepEqual(await c.work(), [])
    assert.equal((await c.records.list(c.accountId, 'agentRuns')).length, 1)
    if (!hidden) assert.equal((await c.runs.get(c.accountId, c.first.id))?.state, 'stopped')
    return said.flatMap((text, i) => text.includes(hidden ? 'Its issue is private' : 'You stopped this work') ? [{ text, toRemaining: replies[i] === (joined && gone === A ? 103 : 102) }] : [])
  }
  const alone = await notice(false)
  assert.equal(alone.length, 1)
  assert.ok(alone[0]?.toRemaining)
  assert.deepEqual(await notice(true), alone)
})

test('a refusal during processing leaves the notice to the original attempt', async t => {
  const c = await waiting(t)
  const [head, kept] = await c.rows()
  assert.ok(head && kept)
  await c.platform.db.query("update channels_inbound set outcome = outcome - 'workItemId' where id = $1", [head.id])
  await c.remove(A)
  await c.computer.ask(c.first, 'Which year?')
  await c.platform.db.tx(tx => c.runs.stopTogether(tx, c.accountId, [c.first.id], () => true))
  const said = await c.settle()
  const { rows } = await c.platform.db.query("select outcome->>'why' as why, outcome ? 'workItemId' as finished from channels_inbound where id = $1", [kept.id])
  assert.deepEqual(rows.map(row => [String(row['why']).includes('You stopped this work'), row['finished']]), [[true, false]])
  assert.ok(!said.some(text => text.includes('You stopped this work')))
  assert.deepEqual(await c.work(), [])
})

for (const newer of [true, false]) test(`a Telegram reply follows ${newer ? 'a newer message' : 'the same message number in another chat'} when a waiting message goes`, async t => {
  const c = await waiting(t)
  const { db } = c.platform
  if (newer) {
    await c.asked(C, 'ISS-1')
    await c.settle()
  } else await db.query("update channels_threads set chat_id = chat_id + 1 where work_item_id = 'ISS-1'")
  const target = async () => (await db.query("select chat_id, person_message_id from channels_threads where work_item_id = 'ISS-1'")).rows
  const before = await target()
  assert.equal(Number(before[0]?.['person_message_id']), newer ? 104 : 103)
  await c.remove(B)
  assert.deepEqual(await target(), before)
})

for (const write of ['createIssue', 'setIssueWords'] as const) test(`a retry waits for a deletion on the same thread before ${write === 'createIssue' ? 'creating the issue again' : 'updating the issue words'}`, async t => {
  const c = await waiting(t)
  const { db } = c.platform
  const words = write === 'setIssueWords'
  const retried = await db.query(
    `update channels_inbound set status = 'accepted', work_item_id = null, run_id = null, processed_at = null, claimed_until = null,
       continues_item_id = case when $1 then planned_item_id end,
       payload = case when $1 then jsonb_set(payload, '{message,text}', '"Write a short memo"') else payload end
     where planned_item_id = 'ISS-1'`, [words])
  assert.equal(retried.rowCount, 1)
  const placed = t.mock.method(c.records, write)
  const { setActivityWords } = c.records
  let retry: Promise<boolean> | undefined
  let before: number | undefined
  c.records.setActivityWords = async (...args) => {
    const result = await setActivityWords(...args)
    retry = c.handle.processNext()
    await untilWaiting(c.platform, 1)
    before = placed.mock.callCount()
    return result
  }
  await c.remove(B)
  assert.equal(await retry, true)
  assert.ok(!c.platform.logs.some(line => line['event'] === 'channels.process_failed'))
  assert.equal(placed.mock.callCount(), 1)
  assert.equal(before, 0)
  assert.deepEqual(await c.words(), [A, B])
})
