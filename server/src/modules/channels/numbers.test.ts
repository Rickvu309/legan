import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { an, settleAll, texts } from './testing/chatting.ts'
import { untilWaiting } from './testing/holding.ts'
import { linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

const mail = (id: string, text: string) =>
  `From: An <an@khachhang.vn>\r\nTo: task@in.legan.app\r\nSubject: ${text.slice(0, 40)}\r\nMessage-ID: <${id}@khachhang.vn>\r\nAuthentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn\r\nContent-Type: text/plain\r\n\r\n${text}\r\n`

async function bench(t: TestContext, channel: 'telegram' | 'email') {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  if (channel === 'telegram') await linkBot(s, accountId, an)
  await settleAll(s)
  let n = 0
  const post = async (text: string) => {
    s.platform.clock.advance(1000)
    n++
    if (channel === 'telegram') await postUpdate(s, privateMessage(an, { text }))
    else await sendEmail(s, mail(`m${n}`, text))
  }
  const said = async () => {
    s.telegramCalls.length = 0
    s.platform.mail.sent.length = 0
    await settleAll(s)
    return channel === 'telegram' ? texts(s) : s.platform.mail.sent.map(sent => sent.text)
  }
  const issues = async () => (await s.records.list(accountId, 'issues')).map(({ id, data }) => [id, String(data?.description ?? '').trim()])
  const typed = (id: string) => s.records.mutate(accountId, 'browser', [{ mutationId: `typed-${id}`, op: 'put', collection: 'issues', id, data: { title: 'Typed', description: 'Typed', team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] } }])
  const gone = (...ids: string[]) => s.records.mutate(accountId, 'browser', ids.map(id => ({ mutationId: `gone-${id}`, op: 'delete' as const, collection: 'issues', id })))
  const breaksBeforeWork = async () => {
    const { latestForIssue } = s.runs
    s.runs.latestForIssue = async () => {
      throw new Error('The server stopped here.')
    }
    assert.equal(await s.handle.processNext(), true)
    s.runs.latestForIssue = latestForIssue
    s.platform.clock.advance(61_000)
  }
  return { s, accountId, computer, post, said, issues, typed, gone, breaksBeforeWork }
}

for (const channel of ['telegram', 'email'] as const) {
  test(`${channel}: after the newest issues are deleted, the next message gets the next higher number and its work has its text`, async t => {
    const c = await bench(t, channel)
    for (const id of ['ISS-1', 'ISS-2', 'ISS-3', 'ISS-4', 'ISS-5', 'ISS-6', 'ISS-7']) await c.typed(id)
    await c.gone('ISS-1', 'ISS-2', 'ISS-3', 'ISS-4', 'ISS-5', 'ISS-6', 'ISS-7')
    await c.post('Summarise the lease')
    await c.said()
    assert.deepEqual(await c.issues(), [['ISS-8', 'Summarise the lease']])
    const [run] = await c.computer.claim()
    assert.match(run?.prompt ?? '', /Summarise the lease/)
  })

  test(`${channel}: when someone takes the number in the same second, the message gets another one and both issues stay`, async t => {
    const c = await bench(t, channel)
    await c.post('Summarise the lease')
    await c.typed('ISS-1')
    await c.s.platform.db.query("update channels_inbound set planned_item_id = 'ISS-1' where status = 'accepted'")
    await c.said()
    assert.deepEqual(await c.issues(), [['ISS-1', 'Typed'], ['ISS-2', 'Summarise the lease']])
    assert.match((await c.computer.claim())[0]?.prompt ?? '', /Summarise the lease/)
  })

  test(`${channel}: a message whose issue can’t be made fails, is told so, and is never called work`, async t => {
    const c = await bench(t, channel)
    c.s.records.createIssue = async (_accountId, _origin, write) => ({ mutationId: write.mutationId, status: 'duplicate', first: { status: 'conflict', record: null } })
    await c.post('Summarise the lease')
    const said: string[] = []
    for (let n = 0; n < 6; n++) {
      said.push(...(await c.said()))
      c.s.platform.clock.advance(61_000)
    }
    assert.deepEqual(await c.issues(), [])
    assert.deepEqual(await c.computer.claim(), [])
    assert.equal(said.length, 1)
    assert.match(said[0] ?? '', /could not read your message .*Please send it again\./)
    const { rows } = await c.s.platform.db.query<{ status: string }>("select status from channels_inbound where kind <> 'start'")
    assert.deepEqual(rows, [{ status: 'failed' }])
  })
}

test('a number too large to count on from is passed over', async t => {
  const c = await bench(t, 'telegram')
  await c.typed('ISS-3')
  await c.typed('ISS-9007199254740992')
  await c.typed('ISS-9007199254740991')
  await c.post('Summarise the lease')
  await c.said()
  assert.deepEqual((await c.issues()).filter(([, text]) => text !== 'Typed'), [['ISS-4', 'Summarise the lease']])
})

test('one mail that two servers work on at the same time becomes one issue', async t => {
  const c = await bench(t, 'email')
  await c.post('Summarise the lease')
  const { nextIssueId } = c.s.records
  let other: Promise<boolean> | undefined
  c.s.records.nextIssueId = async (...args) => {
    const id = await nextIssueId(...args)
    if (!other) {
      other = c.s.platform.db.query("update channels_inbound set claimed_until = null where status = 'accepted'").then(() => c.s.handle.processNext())
      await Promise.race([other, untilWaiting(c.s.platform, 1).catch(() => {})])
    }
    return id
  }
  await c.said()
  assert.notEqual(await other, undefined)
  assert.deepEqual(await c.issues(), [['ISS-1', 'Summarise the lease']])
  assert.equal((await c.computer.claim()).length, 1)
})

test('a message that comes while another issue is being made waits, and gets the number after it at once', async t => {
  const c = await bench(t, 'email')
  await c.post('Summarise the lease')
  let said: Promise<unknown> | undefined
  const { records, platform } = c.s
  const other = await platform.db.tx(async tx => {
    const id = await records.nextIssueId(tx, c.accountId, null)
    said = c.said()
    await untilWaiting(c.s.platform, 1)
    const [made] = await records.mutate<string>(c.accountId, 'browser', [{ mutationId: 'other', op: 'put', collection: 'issues', id, data: { title: 'Other', description: 'Other', team: null } }], { tx })
    assert.equal(made?.status, 'applied')
    return id
  })
  await said
  assert.deepEqual([other, await c.issues()], ['ISS-1', [['ISS-1', 'Other'], ['ISS-2', 'Summarise the lease']]])
  assert.deepEqual(platform.logs.filter(line => line['event'] === 'channels.item_id_taken'), [])
})

const FILE = { document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'lease.txt', file_size: 12 } }

test('a message whose issue is deleted before it was finished gets a new one, with its file and where it came from', async t => {
  const c = await bench(t, 'telegram')
  await postUpdate(c.s, privateMessage(an, { ...FILE, caption: 'Summarise the lease' }))
  await c.breaksBeforeWork()
  assert.deepEqual(await c.issues(), [['ISS-1', 'Summarise the lease']])
  await c.gone('ISS-1')
  await c.said()
  assert.deepEqual(await c.issues(), [['ISS-2', 'Summarise the lease']])
  const entries = (await c.s.records.list<string>(c.accountId, 'activity')).filter(entry => entry.data?.['source'])
  assert.deepEqual(entries.map(({ data }) => [data?.['issue'], data?.['text'], (data?.['attach'] as { name: string }[] | undefined)?.map(file => file.name)]), [['ISS-2', 'created the issue from a Telegram message', ['lease.txt']]])
  const [next] = await c.computer.claim()
  assert.match(next?.prompt ?? '', /Summarise the lease/)
  assert.equal(next?.inputs.length, 1)
})

test('a comment whose issue is deleted before it was finished becomes an issue of its own, with its file', async t => {
  const c = await bench(t, 'telegram')
  await c.post('Write a memo')
  await c.said()
  await postUpdate(c.s, privateMessage(an, { ...FILE, caption: 'Use this lease' }))
  await c.breaksBeforeWork()
  await c.gone('ISS-1')
  await c.said()
  assert.deepEqual(await c.issues(), [['ISS-2', 'Use this lease']])
  const entries = (await c.s.records.list<string>(c.accountId, 'activity')).filter(entry => entry.data?.['issue'] === 'ISS-2')
  assert.deepEqual(entries.filter(({ data }) => data?.['source']).map(({ data }) => [data?.['kind'], (data?.['attach'] as { name: string }[] | undefined)?.map(file => file.name)]), [['event', ['lease.txt']]])
  assert.equal((await c.computer.claim()).find(run => run.prompt.includes('Use this lease'))?.inputs.length, 1)
})
