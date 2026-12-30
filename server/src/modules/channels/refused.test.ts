import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError, type FileId } from '../../platform/index.ts'
import { an, buttonsOn, settleAll, texts } from './testing/chatting.ts'
import { BOT_TOKEN, linkBot, postUpdate, privateMessage, runner, setup, signIn } from './testing/support.ts'

const GONE = 'The document template you chose was deleted. Choose another one. Your message is kept in the issue.'
const FILE_GONE = 'One of the files is gone. Send your message again with the file. Your message is kept in the issue.'
const PRIVATE = /^Your message is saved, and Legan has not started on it\. Its issue is private\. Share the issue with Legan first, then send your message again to go on\.$/
const FILE = { document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'lease.txt', file_size: 12 } }
const TOO_LARGE = { document: { ...FILE.document, file_size: 30 * 1024 * 1024 } }

async function working(t: TestContext) {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@example.test')
  await linkBot(s, accountId, an)
  const computer = await runner(s, accountId)
  await computer.claim()
  let date = 1797400000
  const post = (fields: Record<string, unknown>, seconds = 60) => postUpdate(s, privateMessage(an, { date: (date += seconds), reply_to_message: { message_id: 9001 }, ...fields }))
  const settle = async () => {
    for (let look = 0; look < 2; look++) {
      await settleAll(s)
      s.platform.clock.advance(2100)
    }
    await settleAll(s)
    return texts(s).splice(0).map(text => text.split('\n\nOpen ')[0] ?? '')
  }
  const refusals: ReturnType<typeof buttonsOn>[] = []
  const said = async () => {
    const all = await settle()
    refusals.push(...s.telegramCalls.filter(call => / kept in the issue\.|send your message again/.test(String(call.body['text']))).map(buttonsOn))
    s.telegramCalls.length = 0
    return all
  }
  await post({ text: 'Write a memo', reply_to_message: undefined })
  await settleAll(s)
  const [memo] = await computer.claim()
  assert.ok(memo)
  await s.handle.recordSent(accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
  await said()
  const loseFile = async (text: string) => {
    const kept = (await s.records.list<string>(accountId, 'activity')).find(entry => entry.data?.['text'] === text)
    const [file] = (kept?.data?.['attach'] ?? []) as { fileId: FileId }[]
    assert.ok(file)
    await s.files.remove(accountId, file.fileId)
  }
  const share = (shared: boolean) => s.records.mutate(accountId, 'browser', [{ mutationId: `shared-${shared}`, op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: !shared } }])
  const next = (key: string) => s.platform.db.tx(tx => s.platform.outbox.add(tx, 'channels.next', key, { accountId, workItemId: 'ISS-1' }))
  const refuse = (before: () => Promise<unknown> = async () => {}) => t.mock.method(s.runs, 'answer', async () => {
    await before()
    throw new HttpError(422, 'template_gone', 'internal words')
  })
  const stored = async () => (await s.platform.db.query<{ outcome: Record<string, unknown> | null }>('select outcome from channels_inbound order by seq desc limit 1')).rows[0]?.outcome ?? {}
  return { s, accountId, computer, memo, post, said, refusals, loseFile, share, next, refuse, stored }
}

for (const [how, other, large] of [['', false, false], [', also when this server starts another message', true, false], [', with the note about a file that was too large', false, true]] as const) test(`a message another server let go a moment ago is told as refused and never as begun${how}`, async t => {
  const c = await working(t)
  await c.computer.finish(c.memo, 'Done.')
  await c.said()
  await c.post({ caption: 'Use this', ...FILE, ...(large && { media_group_id: 'album' }) })
  if (large) await c.post({ document: { ...TOO_LARGE.document, file_name: 'plans.txt' }, media_group_id: 'album' }, 0)
  c.s.platform.clock.advance(2100)
  const { query } = c.s.platform.db
  let raced = false
  t.mock.method(c.s.platform.db, 'query', async (...args: Parameters<typeof query>) => {
    const result = await query.apply(c.s.platform.db, args)
    if (!raced && String(args[0]).startsWith('select run_id')) {
      raced = true
      await c.loseFile('Use this')
      await c.next('other-server')
      await c.s.platform.outbox.drain()
      if (other) {
        await c.post({ text: 'Add the deposit' })
        assert.equal(await c.s.handle.processNext(), true)
      }
    }
    return result
  })
  const said = await c.said()
  assert.ok(raced)
  const [told] = said.filter(text => text.startsWith(FILE_GONE))
  if (large) assert.match(told ?? '', /plans\.txt/)
  else assert.equal(told, FILE_GONE)
  assert.equal(said.length, other ? 2 : 1, said.join('\n'))
  assert.equal((await c.computer.claim()).length, other ? 1 : 0)
})

const SECOND = { document: { ...FILE.document, file_id: 'F2', file_unique_id: 'U2', file_name: 'plans.txt' } }

async function album(t: TestContext, late: boolean) {
  const c = await working(t)
  await c.post({ caption: 'Use this', ...FILE, media_group_id: 'album' })
  if (late) await c.said()
  await c.post({ caption: 'And this', ...SECOND, media_group_id: 'album' }, 0)
  await c.said()
  const answers = async () => {
    await c.computer.finish(c.memo, 'Done.')
    const said: string[] = []
    for (let look = 0; look < 6; look++) {
      said.push(...await c.said())
      c.s.platform.clock.advance(61_000)
    }
    assert.deepEqual(await c.computer.claim(), [])
    return said.filter(text => /kept in the issue/.test(text))
  }
  return { ...c, answers }
}

for (const [code, status, one] of [
  ['document_over_limit', 422, 'This document is too large for Legan to work on. Split it into two documents. Your message is kept in the issue.'],
  ['document_not_ready', 503, 'Legan could not open the document just now. Send your message again. Your message is kept in the issue.'],
] as const) for (const late of [false, true]) test(`two files of one album${late ? ', the second one late,' : ''} get one answer when their work can’t start because of ${code}`, async t => {
  const c = await album(t, late)
  t.mock.method(c.s.runs, 'start', async () => {
    throw new HttpError(status, code, 'internal words')
  })
  const answers = await c.answers()
  assert.equal(answers.length, 1, answers.join('\n'))
  if (late) assert.match(answers[0] ?? '', /your messages/i)
  else assert.deepEqual(answers, [one])
})

test('two files of one album, the second one late, get one answer that counts both when the two files are gone', async t => {
  const c = await album(t, true)
  await c.loseFile('Use this')
  await c.loseFile('And this')
  assert.deepEqual(await c.answers(), ['Files in 2 of your messages are gone. Send those messages again with their files. They are kept in the issue.'])
})

test('a message refused right after it was promised a start still hears why', async t => {
  const c = await working(t)
  await c.post({ caption: 'Use this', ...FILE })
  const { outbox, db } = c.s.platform
  const { add } = outbox
  const { tx } = db
  let promised = false
  let raced = false
  t.mock.method(outbox, 'add', async (...args: Parameters<typeof add>) => {
    if (args[1] === 'channels.notice') promised = true
    return add(...args)
  })
  t.mock.method(db, 'tx', async (...args: Parameters<typeof tx>) => {
    const result = await tx.apply(db, args)
    if (promised && !raced) {
      raced = true
      await c.loseFile('Use this')
      await c.computer.finish(c.memo, 'Done.')
      await outbox.drain()
    }
    return result
  })
  const said = await c.said()
  assert.ok(raced)
  assert.equal(said.filter(text => text === FILE_GONE).length, 1, said.join('\n'))
  assert.deepEqual(await c.computer.claim(), [])
})

test('when no file is missing, one look tries the start once, and it is tried again later', async t => {
  const c = await working(t)
  await c.post({ caption: 'Use this', ...FILE })
  await c.said()
  const { start } = c.s.runs
  let tries = 0
  t.mock.method(c.s.runs, 'start', async (...args: Parameters<typeof start>) => {
    if (++tries === 1 || tries === 2) throw new HttpError(404, 'file_not_found', 'internal words')
    return start(...args)
  })
  await c.computer.finish(c.memo, 'Done.')
  await c.s.platform.outbox.drain()
  assert.equal(tries, 1)
  for (let look = 0; look < 3; look++) {
    c.s.platform.clock.advance(61_000)
    await c.s.platform.outbox.drain()
  }
  assert.equal(tries, 3)
  assert.match((await c.computer.claim())[0]?.prompt ?? '', /Use this/)
})

test('a refused message also hears what Legan could not take from it', async t => {
  const c = await working(t)
  await c.computer.ask(c.memo, 'Which year?')
  await c.said()
  c.refuse()
  await c.post({ caption: 'The year 2026', ...TOO_LARGE })
  const [told, ...more] = await c.said()
  assert.deepEqual(more, [])
  assert.ok(told?.startsWith(GONE), told)
  assert.ok(told?.includes('lease.txt is over 20 MB, which Telegram does not let bots download. Upload it in Legan instead.'), told)
  assert.deepEqual(c.refusals, [[]], 'no button that starts or answers anything')
})

test('a server that stops after a refusal and can start on the next try says that it started, and not the old reason', async t => {
  const c = await working(t)
  await c.computer.ask(c.memo, 'Which year?')
  await c.said()
  const refused = c.refuse()
  const { add } = c.s.platform.outbox
  const stops = t.mock.method(c.s.platform.outbox, 'add', async (...args: Parameters<typeof add>) => {
    if (args[1] === 'channels.notice') throw new Error('the server stopped here')
    return add(...args)
  })
  await c.post({ text: 'The year 2026' })
  assert.deepEqual(await c.said(), [])
  assert.ok(stops.mock.callCount() > 0)
  refused.mock.restore()
  stops.mock.restore()
  c.s.platform.clock.advance(6 * 60_000)
  const [told, ...more] = await c.said()
  assert.deepEqual(more, [])
  assert.match(told ?? '', /^Got it\. Added to ISS-1/)
  assert.match((await c.computer.claim())[0]?.prompt ?? '', /The year 2026$/)
})

test('a forward held only by a message whose file is gone gets its question once that message is let go', async t => {
  const c = await working(t)
  await c.post({ caption: 'Give them ten percent off', ...FILE })
  await c.said()
  await c.computer.ask(c.memo, 'Which year?')
  await c.said()
  const refused = c.refuse()
  await c.post({ text: 'The year 2026' })
  await c.post({ text: 'Please send the lease back.', reply_to_message: undefined, forward_origin: { type: 'hidden_user', sender_user_name: 'Mara', date: 1 } }, 0)
  const said = await c.said()
  refused.mock.restore()
  assert.deepEqual(said.filter(text => /What should Legan do/.test(text)), [])
  await c.loseFile('Give them ten percent off')
  const session = (await c.s.runs.latestForIssue(c.accountId, 'ISS-1'))?.sessionId
  assert.ok(session)
  await c.s.runs.start(c.accountId, { startedBy: c.accountId, sessionId: session, issueId: 'ISS-1', message: 'Start again', agent: 'claude' })
  const [again] = await c.computer.claim()
  assert.ok(again)
  await c.computer.finish(again, 'Done.')
  const after = await c.said()
  assert.equal(after.filter(text => text === FILE_GONE).length, 1, after.join('\n'))
  assert.equal(after.filter(text => /What should Legan do/.test(text)).length, 1, after.join('\n'))
  assert.deepEqual(await c.computer.claim(), [])
})

test('a refused message deleted before its reply leaves no words behind and gets no reply', async t => {
  const c = await working(t)
  await c.computer.ask(c.memo, 'Which year?')
  await c.said()
  c.refuse(() => c.s.platform.db.query("update channels_inbound set text_deleted_at = $1 where status = 'accepted'", [c.s.platform.clock.now()]))
  await c.post({ caption: 'The year 2026', ...TOO_LARGE })
  assert.deepEqual(await c.said(), [])
  const outcome = await c.stored()
  assert.ok('workItemId' in outcome)
  assert.ok(!('why' in outcome) && !('notes' in outcome), JSON.stringify(outcome))
})

for (const cause of ['template', 'file'] as const) test(`an issue that turns private between the refusal and the reply: only the private words, and sharing it and sending the message again goes on, a ${cause} gone`, async t => {
  const c = await working(t)
  const { add } = c.s.platform.outbox
  const shut = t.mock.method(c.s.platform.outbox, 'add', async (...args: Parameters<typeof add>) => {
    await add(...args)
    if (args[1] === 'channels.notice' && (args[3] as { refused?: true }).refused) await c.share(false)
  })
  if (cause === 'template') {
    await c.computer.ask(c.memo, 'Which year?')
    await c.said()
    c.refuse()
    await c.post({ text: 'The year 2026' })
  } else {
    await c.post({ caption: 'Use this', ...FILE })
    await c.said()
    await c.loseFile('Use this')
    await c.computer.finish(c.memo, 'Done.')
  }
  const said = await c.said()
  shut.mock.restore()
  assert.equal(said.filter(text => PRIVATE.test(text)).length, 1, said.join('\n'))
  assert.doesNotMatch(said.join('\n'), /gone|deleted|template|file|kept in the issue/i)
  assert.deepEqual(c.refusals, [[]], 'no button that starts or answers anything')
  await c.share(true)
  await c.post(cause === 'template' ? { text: 'The year 2026' } : { caption: 'Use this', ...FILE })
  const again = await c.said()
  const runs = await c.computer.claim()
  if (cause === 'template') return assert.deepEqual([again, runs], [[GONE], []])
  assert.equal(runs.length, 1)
  assert.match(runs[0]?.prompt ?? '', /Use this/)
  assert.deepEqual(runs[0]?.inputs.map(input => input.path), ['inputs/lease.txt'])
})
