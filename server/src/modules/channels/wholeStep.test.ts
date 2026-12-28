import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { LockKind } from '../../platform/testing/index.ts'
import { CLAIM_LEASE_MS, MAX_CLAIM_ATTEMPTS } from './queue.ts'
import { sendEmail } from './testing/support.ts'
import { MAIL, talking } from './testing/talking.ts'

const FIRST = 'Write a memo'
const SECOND = 'One page'
const THIRD = 'In French'
const HOUR = 61 * 60_000
const TAKEN = 'attempts = attempts + 1'
const PLACED = 'set waits_for = $2, wordless = $3'
const WHERE = ['page', 'Telegram'] as const

type Where = (typeof WHERE)[number]
type Talking = Awaited<ReturnType<typeof talking>>

async function once({ handle, platform: { db } }: Pick<Talking, 'handle' | 'platform'>, saving: string, act: () => Promise<unknown>): Promise<void> {
  const { query, tx } = db
  let acted = false
  const go = async () => {
    Object.assign(db, { query, tx })
    acted = true
    await act()
  }
  db.query = (async (sql, params) => {
    const result = await query.call(db, sql, params)
    if (sql.includes(saving)) await go()
    return result
  }) as typeof db.query
  db.tx = async fn => {
    let saves = false
    const done = await tx.call(db, inner => fn({ ...inner, query: async (sql, params) => {
      saves ||= sql.includes(saving)
      return inner.query(sql, params)
    } } as Parameters<typeof fn>[0]))
    if (saves) await go()
    return done as Awaited<ReturnType<typeof fn>>
  }
  assert.equal(await handle.processNext(), true)
  assert.ok(acted)
}

async function step(t: TestContext, where: Where, texts: readonly string[] = [FIRST, SECOND], { item, asked }: { item?: string; asked?: string } = {}) {
  const c = await talking(t)
  const { platform, records, accountId, headers } = c
  const { db, clock } = platform
  const failed = () => platform.logs.filter(line => line['event'] === 'channels.process_failed').map(line => line['error'])
  const open = async () => (await db.query("select 1 from channels_inbound where status = 'accepted'")).rowCount
  const issues = async () => (await c.items()).map(({ id, title, description }) => [id, title, description])
  const runs = async () => (await records.list(accountId, 'agentRuns')).length
  const remove = async (text: string) => {
    const said = (await c.entries()).find(entry => entry.text === text)
    assert.ok((await c.app.request(`/api/bot/entries/${said?.id}`, { method: 'DELETE', headers })).ok)
  }
  const failsToStart = async () => {
    const { latestForIssue } = c.s.runs
    c.s.runs.latestForIssue = async () => {
      c.s.runs.latestForIssue = latestForIssue
      throw new Error('No answer.')
    }
    assert.equal(await c.handle.processNext(), true)
    assert.deepEqual(failed(), ['No answer.'])
    clock.advance(CLAIM_LEASE_MS + 1000)
  }
  if (item) {
    await records.createIssue(accountId, 'server:workspace', { mutationId: 'workspace:before', id: item, issue: { team: null, title: 'Board', description: 'For the board', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null, parent: null, subscribed: true, createdAt: clock.now().toISOString(), outside: false } })
  }
  const say = async (id: string, text: string) => {
    clock.advance(1000)
    if (where === 'Telegram') await c.write(text)
    else assert.equal((await c.app.request('/api/channels/app/messages', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ id, text, files: [], seen: (await c.entries()).at(-1)?.id ?? null }) })).status, 201)
  }
  if (asked) {
    await say('message-before', 'Look at the letter')
    await (await c.turn()).done(`The date is old.\nLEGAN_ASKS: ${asked}`)
    await c.settle()
  }
  for (const [n, text] of texts.entries()) await say(`message-${n}`, text)
  const turn = await c.turn()
  assert.match(await turn.use(item ? 'continue_work' : 'start_work', { ...(item && { item }), messages: turn.ids.slice(-texts.length) }), asked ? /goes with it/ : /^Noted\./)
  await turn.done()
  await platform.outbox.drain()
  clock.advance(5000)
  const onceTaken = (act: () => Promise<unknown>) => once(c, TAKEN, act)
  const oncePlaced = (act: () => Promise<unknown>) => once(c, PLACED, act)
  return { ...c, db, clock, failed, open, issues, runs, remove, onceTaken, oncePlaced, failsToStart }
}

for (const where of WHERE) for (const [which, gone, left] of [['first', FIRST, SECOND], ['second', SECOND, FIRST]] as const) test(`${where}: the ${which} of two messages is deleted while their work is taken up: the other one is its work, at once and alone`, async t => {
  const c = await step(t, where)
  await c.onceTaken(() => c.remove(gone))
  assert.deepEqual([await c.issues(), await c.runs()], [[], 0])
  await c.settle()
  const [run, ...others] = await c.work()
  assert.deepEqual([await c.issues(), others.length, await c.open(), c.failed()], [[['ISS-1', left, left]], 0, 0, []])
  assert.deepEqual([run?.prompt.includes(left), run?.prompt.includes(gone)], [true, false])
  c.clock.advance(HOUR)
  await c.settle()
  assert.deepEqual([await c.issues(), await c.runs()], [[['ISS-1', left, left]], 1])
  assert.equal((await c.entries()).find(entry => entry.text === left)?.itemId, 'ISS-1')
})

for (const where of WHERE) for (const when of ['before', 'while'] as const) test(`${where}: the first message is deleted ${when} the work is taken up and only a yes is left: the issue is named after the question`, async t => {
  const yes = 'Yes, change it.'
  const c = await step(t, where, [FIRST, yes], { asked: 'Should I move the date to Friday?' })
  if (when === 'before') await c.remove(FIRST)
  else await c.onceTaken(() => c.remove(FIRST))
  assert.deepEqual(await c.issues(), [])
  await c.settle()
  const [run, ...others] = await c.work()
  assert.deepEqual([await c.issues(), others.length, await c.open(), c.failed()], [[['ISS-1', 'Move the date to Friday', yes]], 0, 0, []])
  assert.deepEqual([run?.prompt.includes(yes), run?.prompt.includes(FIRST)], [true, false])
})

for (const where of WHERE) test(`${where}: every message of a step is deleted while its work is taken up: nothing is made`, async t => {
  const c = await step(t, where)
  await c.onceTaken(async () => {
    await c.remove(FIRST)
    await c.remove(SECOND)
  })
  c.clock.advance(HOUR)
  await c.settle()
  assert.deepEqual([await c.issues(), await c.runs(), await c.open(), c.failed()], [[], 0, 0, []])
})

for (const where of WHERE) test(`${where}: a message alone is deleted while its work is taken up: nothing is made`, async t => {
  const c = await step(t, where, [FIRST])
  await c.onceTaken(() => c.remove(FIRST))
  c.clock.advance(HOUR)
  await c.settle()
  assert.deepEqual([await c.issues(), await c.runs(), await c.open(), c.failed()], [[], 0, 0, []])
})

test('a mail is deleted while its work is taken up: nothing is made', async t => {
  const c = await talking(t)
  await sendEmail(c.s, MAIL)
  const mail = (await c.entries()).find(entry => entry.channel === 'email')
  await once(c, TAKEN, async () => assert.ok((await c.app.request(`/api/bot/entries/${mail?.id}`, { method: 'DELETE', headers: c.headers })).ok))
  c.platform.clock.advance(HOUR)
  await c.settle()
  assert.deepEqual([await c.items(), await c.work(), c.platform.logs.filter(line => line['event'] === 'channels.process_failed')], [[], [], []])
})

for (const where of WHERE) test(`${where}: one of the messages that take an issue over is deleted while they are taken up: the issue gets only the words of the other`, async t => {
  const c = await step(t, where, [FIRST, SECOND, THIRD])
  await c.oncePlaced(() => c.remove(FIRST))
  assert.equal(await c.open(), 2)
  await c.onceTaken(() => c.remove(THIRD))
  await c.settle()
  const [run, ...others] = await c.work()
  assert.deepEqual([await c.issues(), others.length, await c.open(), c.failed()], [[['ISS-1', SECOND, SECOND]], 0, 0, []])
  for (const text of [FIRST, THIRD]) assert.equal(run?.prompt.includes(text), false, text)
})

for (const where of WHERE) test(`${where}: a message is deleted during the last try: the other one still becomes work`, async t => {
  const c = await step(t, where)
  await c.db.query("update channels_inbound set attempts = $1 where status = 'accepted'", [MAX_CLAIM_ATTEMPTS - 1])
  await c.db.query("update channels_inbound set joined_to = first.id from (select id, album from channels_inbound where status = 'accepted' order by seq limit 1) first where channels_inbound.album = first.album and channels_inbound.id <> first.id")
  await c.onceTaken(() => c.remove(SECOND))
  await c.settle()
  assert.deepEqual([await c.issues(), await c.runs(), await c.open(), c.failed()], [[['ISS-1', FIRST, FIRST]], 1, 0, []])
})

const DELETED = {
  'between two tries': async c => {
    await c.failsToStart()
    return c.remove
  },
  'during the next try': async c => {
    await c.failsToStart()
    return text => c.onceTaken(() => c.remove(text))
  },
  'right before its work starts': async c => text => c.oncePlaced(() => c.remove(text)),
} satisfies Record<string, (c: Awaited<ReturnType<typeof step>>) => Promise<(text: string) => Promise<void>>>

for (const where of WHERE) for (const [when, deleting] of Object.entries(DELETED)) for (const [which, gone, left] of [['first', FIRST, SECOND], ['second', SECOND, FIRST]] as const) test(`${where}: the ${which} of two messages is deleted ${when}, with their issue there: it stays one issue, with the words of the other`, async t => {
  const c = await step(t, where)
  await (await deleting(c))(gone)
  await c.settle()
  c.clock.advance(HOUR)
  await c.settle()
  const [run, ...others] = await c.work()
  assert.deepEqual([await c.issues(), await c.runs(), others.length, await c.open()], [[['ISS-1', left, left]], 1, 0, 0])
  assert.deepEqual([run?.prompt.includes(left), run?.prompt.includes(gone)], [true, false])
  assert.equal((await c.entries()).find(entry => entry.text === left)?.itemId, 'ISS-1')
})

for (const where of WHERE) test(`${where}: two of three messages are deleted one after the other, each right before the work starts: the issue has only the words of the last one`, async t => {
  const c = await step(t, where, [FIRST, SECOND, THIRD])
  await c.oncePlaced(() => c.remove(FIRST))
  await c.oncePlaced(() => c.remove(SECOND))
  await c.settle()
  const [run, ...others] = await c.work()
  assert.deepEqual([await c.issues(), others.length, await c.open(), c.failed()], [[['ISS-1', THIRD, THIRD]], 0, 0, []])
  for (const text of [FIRST, SECOND]) assert.equal(run?.prompt.includes(text), false, text)
})

for (const where of WHERE) test(`${where}: what the person wrote in the issue stays when a message is deleted before the next try`, async t => {
  const c = await step(t, where)
  await c.failsToStart()
  await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'mine', collection: 'issues', id: 'ISS-1', op: 'patch', data: { title: 'Board memo' } }])
  await c.remove(SECOND)
  await c.settle()
  assert.deepEqual([await c.issues(), await c.runs()], [[['ISS-1', 'Board memo', FIRST]], 1])
})

for (const where of WHERE) test(`${where}: the second of two messages is deleted when their work has begun and its last step failed: the issue and the work stay as they are`, async t => {
  const c = await step(t, where)
  const { add } = c.platform.outbox
  c.platform.outbox.add = async (tx, topic, ...rest) => {
    if (topic !== 'channels.notice') return add(tx, topic, ...rest)
    c.platform.outbox.add = add
    throw new Error('No answer.')
  }
  assert.equal(await c.handle.processNext(), true)
  c.clock.advance(CLAIM_LEASE_MS + 1000)
  await c.remove(SECOND)
  await c.settle()
  assert.deepEqual([await c.issues(), await c.runs(), await c.open()], [[['ISS-1', FIRST, `${FIRST}\n\n${SECOND}`]], 1, 0])
})

for (const where of WHERE) for (const [what, texts] of [['the second of two messages that go on with an issue is', [FIRST, SECOND]], ['two of three messages that go on with an issue are, one after the other,', [FIRST, SECOND, THIRD]]] as const) test(`${where}: ${what} deleted right before the work starts: the issue gets only the first`, async t => {
  const c = await step(t, where, texts, { item: 'ISS-7' })
  const gone = texts.slice(1).toReversed()
  for (const text of gone) await c.oncePlaced(() => c.remove(text))
  await c.settle()
  const [run, ...others] = await c.work()
  const comments = (await c.records.list<string>(c.accountId, 'activity')).flatMap(({ data }) => (data?.['kind'] === 'comment' && data['source'] ? [data['text']] : []))
  assert.deepEqual([await c.issues(), comments, others.length, await c.open(), c.failed()], [[['ISS-7', 'Board', 'For the board']], [FIRST], 0, 0, []])
  for (const text of texts) assert.equal(run?.prompt.includes(text), text === FIRST, text)
})

const ORDER: readonly LockKind[] = [
  { kind: 'chat', sql: /pg_advisory_xact_lock\(hashtextextended\(\$1, 0\)\)/ },
  { kind: 'messages', sql: /channels_inbound[^]*for update|update channels_inbound/ },
  { kind: 'workspace', sql: /pg_advisory_xact_lock\(hashtextextended\('workspace:'/ },
]

for (const where of WHERE) test(`${where}: a step that nobody deletes from is one work with all its words, made in one go, and takes its locks in one order`, async t => {
  const c = await step(t, where, [FIRST, SECOND, THIRD])
  const stop = c.platform.recordLocks(ORDER)
  assert.equal(await c.handle.processNext(), true)
  const making = stop().filter(({ kinds }) => kinds.includes('workspace') && kinds.includes('messages'))
  assert.deepEqual(making[0]?.kinds, where === 'page' ? ['messages', 'workspace'] : ['chat', 'messages', 'workspace'])
  for (const { locks, sorted } of making) assert.deepEqual(locks, sorted)
  const whole = [['ISS-1', FIRST, [FIRST, SECOND, THIRD].join('\n\n')]]
  assert.deepEqual([await c.issues(), await c.runs(), await c.open()], [whole, 1, 0])
  c.clock.advance(CLAIM_LEASE_MS * 2)
  await c.settle()
  const [run, ...others] = await c.work()
  assert.deepEqual([await c.issues(), await c.runs(), others.length, c.failed()], [whole, 1, 0, []])
  for (const text of [FIRST, SECOND, THIRD]) assert.ok(run?.prompt.includes(text), text)
})
