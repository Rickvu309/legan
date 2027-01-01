import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Platform } from '../../platform/index.ts'
import { STORED_DAYS } from './limits.ts'
import { CLAIM_LEASE_MS } from './queue.ts'
import { deleteOldText } from './retention.ts'
import { failsOnce, whilePlaced } from './testing/holding.ts'
import { talking } from './testing/talking.ts'

const HOUR = 61 * 60_000
const WONT = 'Your waiting messages won’t start:'

async function inOneWork(t: TestContext, texts: readonly string[] = ['Write a memo', 'One page']) {
  const c = await talking(t)
  for (const text of texts) await c.write(text)
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
  await turn.done()
  await c.platform.outbox.drain()
  c.platform.clock.advance(5000)
  const remove = async (text: string) => {
    const said = (await c.entries()).find(entry => entry.text === text)
    assert.ok((await c.app.request(`/api/bot/entries/${said?.id}`, { method: 'DELETE', headers: c.headers })).ok)
  }
  const open = async () => (await c.platform.db.query("select 1 from channels_inbound where status = 'accepted'")).rowCount
  const steps = async () => (await c.items()).map(item => item.title)
  return { ...c, remove, open, steps }
}

for (const left of [['One page'], ['One page', 'In French']]) test(`a message deleted right after its first try failed leaves ${left.length} for its work, which starts once and is cleaned up after 30 days`, async t => {
  const c = await inOneWork(t)
  if (left.length === 2) await c.platform.db.query(`insert into channels_inbound (id, channel, source_id, account_id, status, kind, payload, received_at, album) select 'third', channel, 'third', account_id, status, kind, jsonb_set(payload, '{message,text}', '"In French"'), received_at, album from channels_inbound where kind = 'step' order by seq desc limit 1`)
  failsOnce(c)
  await c.settle()
  await c.remove('Write a memo')
  await c.settle()
  assert.deepEqual([await c.steps(), await c.open()], [[], left.length])
  c.platform.clock.advance(CLAIM_LEASE_MS)
  assert.match((await c.settle()).join('\n'), /^Got it\. This is a new issue, ISS-1 \(One page\)/)
  const runs = await c.work()
  assert.equal(runs.length, 1)
  for (const text of left) assert.match(runs[0]?.prompt ?? '', new RegExp(text))
  assert.doesNotMatch(runs[0]?.prompt ?? '', /Write a memo/)
  assert.deepEqual([await c.steps(), await c.open()], [['One page'], 0])
  c.platform.clock.advance((STORED_DAYS + 1) * 24 * HOUR)
  await deleteOldText(c.platform)
  assert.equal((await c.platform.db.query("select 1 from channels_inbound where payload <> '{}'")).rowCount, 0)
})

for (const ends of ['well', 'badly'] as const) test(`a message deleted while its work is being made, which ends ${ends}: the other message is worked on once`, async t => {
  const c = await inOneWork(t)
  whilePlaced(c, async () => {
    await c.remove('Write a memo')
    c.platform.clock.advance(CLAIM_LEASE_MS * 2)
  }, ends)
  await c.settle()
  const runs = async () => (await c.records.list(c.accountId, 'agentRuns')).length
  assert.equal(await runs(), 1)
  c.platform.clock.advance(HOUR)
  await c.settle()
  assert.deepEqual([(await c.items()).length, await runs(), await c.open()], [1, 1, 0])
})

const placing = 'set waits_for = $2, wordless = $3'
const begun = 'set run_id = $2, waits_for = null, step = null'

function onceSaved({ platform: { db } }: { platform: Pick<Platform, 'db'> }, act: () => Promise<unknown>, saving = placing): void {
  const { query, tx } = db
  const go = async () => {
    Object.assign(db, { query, tx })
    await act()
  }
  db.query = (async (sql, params) => {
    const result = await query.call(db, sql, params)
    if (sql.includes(saving)) await go()
    return result
  }) as typeof db.query
  db.tx = async fn => {
    let saves = false
    const done = await tx.call(db, inner => fn({
      ...inner,
      query: async (sql, params) => {
        saves ||= sql.includes(saving)
        return inner.query(sql, params)
      },
    } as Parameters<typeof fn>[0]))
    if (saves) await go()
    return done as Awaited<ReturnType<typeof fn>>
  }
}

test('a message whose work is being made is not made into work a second time when the other message is deleted', async t => {
  const c = await inOneWork(t)
  onceSaved(c, () => c.remove('Write a memo'), begun)
  await c.settle()
  const issue = async () => (await c.items()).map(({ id, title, description }) => [id, title, description])
  const whole = [['ISS-1', 'Write a memo', 'Write a memo\n\nOne page']]
  assert.deepEqual([await issue(), await c.open(), (await c.work()).length], [whole, 0, 1])
  c.platform.clock.advance(HOUR)
  await c.settle()
  assert.deepEqual([await issue(), (await c.records.list(c.accountId, 'agentRuns')).length], [whole, 1])
  assert.equal((await c.entries()).find(entry => entry.text === 'One page')?.itemId, 'ISS-1')
})

test('the server restarts after the run is made and before the messages know it: there is one run', async t => {
  const c = await inOneWork(t)
  const { tx } = c.platform.db
  let cut = 0
  c.platform.db.tx = fn => tx.call(c.platform.db, inner => fn({ ...inner, query: async (sql: string, params?: readonly unknown[]) => {
    if (!cut && sql.includes(begun)) { cut++; throw new Error('No answer.') }
    return inner.query(sql, params)
  } } as Parameters<typeof fn>[0])) as never
  await c.settle().catch((error: Error) => assert.equal(error.message, 'No answer.'))
  assert.equal(cut, 1)
  for (let n = 0; n < 3; n++) {
    c.platform.clock.advance(CLAIM_LEASE_MS + 1000)
    await c.settle()
  }
  assert.deepEqual([(await c.items()).length, (await c.records.list(c.accountId, 'agentRuns')).length, await c.open()], [1, 1, 0])
})

test('a message deleted between its issue and its work: the other message takes over the issue, and its work has only its own words', async t => {
  const c = await inOneWork(t)
  onceSaved(c, () => c.remove('Write a memo'))
  assert.match((await c.settle()).join('\n'), /ISS-1 \(One page\)/)
  const [run, ...others] = await c.work()
  assert.deepEqual([others.length, run?.inputs.length], [0, 0])
  assert.match(run?.prompt ?? '', /One page/)
  assert.doesNotMatch(run?.prompt ?? '', /Write a memo/)
  const items = async () => (await c.items()).map(({ id, title, description }) => [id, title, description])
  assert.deepEqual([await items(), await c.open()], [[['ISS-1', 'One page', 'One page']], 0])
  c.platform.clock.advance(HOUR)
  await c.settle()
  assert.deepEqual([(await c.records.list(c.accountId, 'agentRuns')).length, await items()], [1, [['ISS-1', 'One page', 'One page']]])
})

for (const [field, mine, left] of [['title', 'Board memo', ['Board memo', 'One page']], ['description', 'For the board', ['One page', 'For the board']]] as const) test(`the ${field} the person changed meanwhile stays when the other message takes the issue over, and the rest becomes its own words`, async t => {
  const c = await inOneWork(t)
  onceSaved(c, async () => {
    await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'mine', collection: 'issues', id: 'ISS-1', op: 'patch', data: { [field]: mine } }])
    await c.remove('Write a memo')
  })
  await c.settle()
  const [run, ...others] = await c.work()
  assert.deepEqual([(await c.items()).map(({ title, description }) => [title, description]), others.length], [[left], 0])
  assert.match(run?.prompt ?? '', new RegExp(mine))
  assert.doesNotMatch(run?.prompt ?? '', /Write a memo/)
})

for (const gone of [[], ['One page']]) test(`the first of three messages for one work is deleted between its issue and its work${gone.length ? ', and the second while it waits again' : ''}: what is left starts one run together`, async t => {
  const c = await inOneWork(t, ['Write a memo', 'One page', 'In French'])
  const { claimNextInbound } = c.handle
  onceSaved(c, async () => {
    await c.remove('Write a memo')
    c.handle.claimNextInbound = async () => null
  })
  assert.equal(await c.handle.processNext(), true)
  c.handle.claimNextInbound = claimNextInbound
  assert.equal(await c.open(), 2)
  for (const text of gone) await c.remove(text)
  await c.settle()
  const [run, ...others] = await c.work()
  const texts = ['One page', 'In French'].filter(text => !gone.includes(text))
  assert.deepEqual([others.length, (await c.items()).map(({ id, title, description }) => [id, title, description]), await c.open()], [0, [['ISS-1', texts[0], texts.join('\n\n')]], 0])
  for (const text of ['Write a memo', 'One page', 'In French']) assert.equal(run?.prompt.includes(text), texts.includes(text), text)
  c.platform.clock.advance(HOUR)
  await c.settle()
  assert.equal((await c.records.list(c.accountId, 'agentRuns')).length, 1)
})

for (const when of ['at once', 'while it waits again'] as const) test(`both messages deleted between their issue and their work, the second ${when}: nothing starts and nothing stays open`, async t => {
  const c = await inOneWork(t)
  const { claimNextInbound } = c.handle
  onceSaved(c, async () => {
    await c.remove('Write a memo')
    if (when === 'at once') return c.remove('One page')
    c.handle.claimNextInbound = async () => null
  })
  if (when === 'at once') await c.settle()
  else {
    assert.equal(await c.handle.processNext(), true)
    c.handle.claimNextInbound = claimNextInbound
    assert.equal(await c.open(), 1)
    await c.remove('One page')
  }
  c.platform.clock.advance(HOUR)
  assert.deepEqual([(await c.settle()).filter(text => !text.endsWith('All right.')), await c.work(), await c.open()], [[], [], 0])
})

for (const again of ['the last step is tried again', 'the server restarts before the last step'] as const) test(`the other message takes over once, also when ${again}`, async t => {
  const c = await inOneWork(t)
  onceSaved(c, () => c.remove('Write a memo'))
  const { tx } = c.platform.db
  let cut = false
  c.platform.db.tx = async fn => {
    let last = false
    const done = await tx.call(c.platform.db, async inner => {
      const result = await fn({ ...inner, query: async (sql: string, params?: readonly unknown[]) => {
        const rows = await inner.query(sql, params)
        last ||= !cut && sql.includes('joined_to = $1')
        return rows
      } } as Parameters<typeof fn>[0])
      if (last && again.startsWith('the server')) { cut = true; throw new Error('No answer.') }
      return result
    })
    if (last && !cut) { cut = true; throw new Error('No answer.') }
    return done as Awaited<ReturnType<typeof fn>>
  }
  for (let n = 0; n < 4; n++) {
    await c.settle().catch((error: Error) => assert.equal(error.message, 'No answer.'))
    c.platform.clock.advance(CLAIM_LEASE_MS + 1000)
  }
  assert.ok(cut)
  assert.deepEqual([(await c.records.list(c.accountId, 'agentRuns')).length, (await c.items()).length, await c.open()], [1, 1, 0])
})

test('the other message changes neither the issue’s mark for words of someone else nor the yes to the web', async t => {
  const c = await inOneWork(t)
  onceSaved(c, async () => {
    await c.records.markOutside(c.accountId, 'server:channels', { mutationId: 'channels:mark', id: 'ISS-1' })
    await c.records.allowWeb(c.accountId, 'ISS-1', { requestId: 'yes', allowed: true })
    await c.remove('Write a memo')
  })
  await c.settle()
  const issue = (await c.records.get<string>(c.accountId, 'issues', 'ISS-1'))?.data
  assert.deepEqual([issue?.['title'], issue?.['outside'], (issue?.['web'] as { by?: string } | null)?.by], ['One page', true, c.accountId])
})

test('the issue changes while its words are being replaced: the change stays, the rest becomes the other message’s own words, and the work starts once', async t => {
  const c = await inOneWork(t)
  onceSaved(c, () => c.remove('Write a memo'))
  const { setIssueWords } = c.records
  c.records.setIssueWords = async (...args) => {
    c.records.setIssueWords = setIssueWords
    await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'mine', collection: 'issues', id: 'ISS-1', op: 'patch', data: { title: 'Board memo' } }])
    return setIssueWords(...args)
  }
  await c.settle().catch((error: Error) => assert.match(error.message, /changed while/))
  c.platform.clock.advance(CLAIM_LEASE_MS + 1000)
  await c.settle()
  const [run, ...others] = await c.work()
  assert.deepEqual([(await c.items()).map(({ title, description }) => [title, description]), others.length, await c.open()], [[['Board memo', 'One page']], 0, 0])
  assert.match(run?.prompt ?? '', /One page/)
  assert.doesNotMatch(run?.prompt ?? '', /Write a memo/)
})

for (const became of ['private', 'deleted'] as const) test(`the issue ${became === 'private' ? 'became private' : `was ${became}`} before the other message takes it over: nothing starts`, async t => {
  const c = await inOneWork(t)
  onceSaved(c, async () => {
    const [change] = await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'mine', collection: 'issues', id: 'ISS-1', ...(became === 'deleted' ? { op: 'delete' as const } : { op: 'patch' as const, data: { importedPrivate: true } }) }])
    assert.equal(change?.status, 'applied')
    await c.remove('Write a memo')
  })
  const said = (await c.settle()).join('\n')
  assert.equal(/Its issue is private/.test(said), became === 'private')
  c.platform.clock.advance(HOUR)
  await c.settle()
  assert.deepEqual([await c.work(), await c.open()], [[], 0])
})

for (const tried of ['has failed', 'still runs'] as const) test(`/stop after one of two messages was deleted ends the other one too, when the try ${tried}`, async t => {
  const c = await inOneWork(t)
  const deletedAndStopped = async () => {
    await c.remove('Write a memo')
    await c.write('/stop')
    await c.platform.outbox.drain()
  }
  if (tried === 'has failed') {
    failsOnce(c)
    await c.settle()
    await deletedAndStopped()
  } else whilePlaced(c, deletedAndStopped)
  assert.deepEqual((await c.settle()).filter(text => text.startsWith(WONT)), [`${WONT}\n• “One page”`])
  c.platform.clock.advance(HOUR)
  assert.deepEqual([await c.settle(), await c.work(), await c.open()], [[], [], 0])
})

for (const then of ['right after', 'later', 'right after, and /stop comes'] as const) test(`a message deleted when its work has begun and its try failed, ${then}: the other message stays with that work`, async t => {
  const c = await inOneWork(t)
  const { add } = c.platform.outbox
  c.platform.outbox.add = async (tx, topic, ...rest) => {
    if (topic !== 'channels.notice') return add(tx, topic, ...rest)
    c.platform.outbox.add = add
    throw new Error('No answer.')
  }
  await c.settle()
  if (then === 'later') c.platform.clock.advance(CLAIM_LEASE_MS)
  await c.remove('Write a memo')
  if (then.endsWith('/stop comes')) {
    await c.write('/stop')
    await c.platform.outbox.drain()
    assert.deepEqual(await c.settle(), ['Stopped:\n• ISS-1 Write a memo'])
  }
  c.platform.clock.advance(HOUR)
  assert.deepEqual(await c.settle(), [])
  assert.deepEqual([(await c.steps()).length, (await c.records.list(c.accountId, 'agentRuns')).length, await c.open()], [1, 1, 0])
  assert.equal((await c.entries()).find(entry => entry.text === 'One page')?.itemId, 'ISS-1')
})

test('two messages whose first try failed are still one piece of work in the next try', async t => {
  const c = await inOneWork(t)
  failsOnce(c)
  await c.settle()
  c.platform.clock.advance(CLAIM_LEASE_MS)
  await c.settle()
  const runs = await c.work()
  assert.equal(runs.length, 1)
  assert.match(runs[0]?.prompt ?? '', /Write a memo[\s\S]*One page/)
  assert.deepEqual([await c.steps(), await c.open()], [['Write a memo'], 0])
})

test('when the first message is deleted and only a yes is left, the issue is named after what Legan proposed', async t => {
  const c = await talking(t)
  await c.write('Look at the letter')
  await (await c.turn()).done('The date is old.\nLEGAN_ASKS: Should I change it to Friday?')
  await c.settle()
  c.platform.clock.advance(1000)
  for (const text of ['Look at the year too', 'Yes, change it.']) await c.write(text)
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids.slice(-2) }), /goes with it/)
  await turn.done()
  let first: unknown
  onceSaved(c, async () => {
    first = (await c.items())[0]?.title
    const said = (await c.entries()).find(entry => entry.text === 'Look at the year too')
    assert.ok((await c.app.request(`/api/bot/entries/${said?.id}`, { method: 'DELETE', headers: c.headers })).ok)
  })
  await c.settle()
  assert.equal(first, 'Look at the year too')
  assert.deepEqual((await c.items()).map(({ title, description }) => [title, description]), [['Change it to Friday', 'Yes, change it.']])
})
