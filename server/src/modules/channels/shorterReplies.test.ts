import assert from 'node:assert/strict'
import { test } from 'node:test'
import { settleAll, texts } from './testing/chatting.ts'
import { atWork } from './testing/working.ts'

const STOPPED = [{ seq: 1, type: 'stopped' }]

test('/stop answers with its list alone, also when a computer needs a moment to stop', async t => {
  const { s, computer, claimed, write } = await atWork(t)
  await write('/new Write a memo')
  const run = await claimed()
  await write('/new Plan the lunch')
  s.telegramCalls.length = 0
  await write('/stop')
  await computer.events(run, STOPPED)
  await settleAll(s)
  assert.deepEqual(texts(s), ['Stopped:\n• ISS-2 Plan the lunch\n• ISS-1 Write a memo'])
})

test('work that is stopped in Legan is still told, and so is work that ends before /stop reaches it', async t => {
  const { s, accountId, computer, claimed, write } = await atWork(t)
  await write('/new Write a memo')
  let run = await claimed()
  s.telegramCalls.length = 0
  await s.runs.stop(accountId, run.id)
  await computer.events(run, STOPPED)
  await settleAll(s)
  assert.deepEqual(texts(s), ['The work on ISS-1 (Write a memo) was stopped. Reply to this message to start it again.\n\nOpen ISS-1 in Legan: https://legan.test/khach-hang/issue/ISS-1'])
  await write('/new Plan the lunch')
  run = await claimed()
  s.telegramCalls.length = 0
  await write('/stop')
  await computer.finish(run, 'Lunch is planned.')
  await settleAll(s)
  assert.deepEqual(texts(s), ['Stopped:\n• ISS-2 Plan the lunch', 'Lunch is planned.\n\nOpen ISS-2 in Legan: https://legan.test/khach-hang/issue/ISS-2'])
})

test('a message that follows /stop is still told about', async t => {
  const { s, computer, claimed, write } = await atWork(t)
  await write('/new Write a memo')
  const run = await claimed()
  await write('/stop')
  await write('Make it shorter')
  s.telegramCalls.length = 0
  await computer.events(run, STOPPED)
  await settleAll(s)
  assert.match(texts(s)[0] ?? '', /^The work on ISS-1 \(Write a memo\) was stopped\./)
})

test('a second try of the same /stop names what the first one stopped, and a later /stop does not', async t => {
  const { s, write } = await atWork(t)
  await write('/new Write a memo')
  s.telegramCalls.length = 0
  const unread = t.mock.method(s.records, 'closedIssues', async () => { throw new Error('No answer.') })
  await write('/stop')
  assert.deepEqual(texts(s), [])
  assert.ok(unread.mock.callCount() > 0)
  unread.mock.restore()
  s.platform.clock.advance(60_000)
  await settleAll(s)
  assert.deepEqual(texts(s), ['Stopped:\n• ISS-1 Write a memo'])
  await write('/stop')
  assert.deepEqual(texts(s).slice(1), ['Nothing I can stop from here was running. Send /now to see all your work.'])
})

test('work belongs to the first /stop that ends it', async t => {
  const { s, computer, claimed, write } = await atWork(t)
  await write('/new Write a memo')
  const run = await claimed()
  await write('/stop')
  const { rows: first } = await s.platform.db.query<{ id: string }>('select id from channels_inbound order by seq desc limit 1')
  await write('/stop')
  await computer.events(run, STOPPED)
  await settleAll(s)
  assert.deepEqual((await s.platform.db.query<{ id: string }>('select stopped_by as id from channels_runs')).rows, first)
})

test('/stop leaves the word about a file that was already written', async t => {
  const { s, computer, claimed, write } = await atWork(t)
  await write('/new Write a memo')
  const run = await claimed()
  await computer.upload(run, 'report.md', '# The memo\n\nIt is short.\n', true)
  await write('/stop')
  s.telegramCalls.length = 0
  await computer.events(run, STOPPED)
  await settleAll(s)
  assert.match(texts(s)[0] ?? '', /^The work on ISS-1 \(Write a memo\) was stopped, but the file was already written\./)
})

test('a title over two lines stays in one line, and a long list of files ends after five', async t => {
  const { s, accountId, computer, claimed, write } = await atWork(t)
  await write('/new Write a memo')
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'title', collection: 'issues', id: 'ISS-1', op: 'patch', data: { title: 'Write\na memo' } }])
  const run = await claimed()
  s.telegramCalls.length = 0
  await computer.finish(run, '', Array.from({ length: 7 }, (_, i) => ({ path: `page ${i + 1}.txt`, content: 'x' })))
  await settleAll(s)
  assert.deepEqual(texts(s), ['Done: ISS-1 (Write a memo).\n\nAttached: page 1.txt, page 2.txt, page 3.txt, page 4.txt, page 5.txt and 2 more.\n\nOpen ISS-1 in Legan: https://legan.test/khach-hang/issue/ISS-1'])
  assert.equal(s.telegramCalls.filter(call => call.method === 'sendDocument').length, 7)
})

test('a long list of files that are too large to send ends after five', async t => {
  const { s, computer, claimed, write } = await atWork(t)
  await write('/new Write a memo')
  const run = await claimed()
  const meta = s.files.meta
  t.mock.method(s.files, 'meta', async (...of: Parameters<typeof meta>) => {
    const file = await meta(...of)
    return file && { ...file, size: 60 * 1024 * 1024 }
  })
  s.telegramCalls.length = 0
  await computer.finish(run, 'Here they are.', Array.from({ length: 7 }, (_, i) => ({ path: `page ${i + 1}.txt`, content: 'x' })))
  await settleAll(s)
  assert.match(texts(s).join('\n'), /Too large to attach here: page 1\.txt, page 2\.txt, page 3\.txt, page 4\.txt, page 5\.txt and 2 more\. Open the work item in Legan to download them\./)
})
