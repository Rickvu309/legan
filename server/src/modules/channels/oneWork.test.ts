import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { CLAIM_LEASE_MS } from './queue.ts'
import { talking } from './testing/talking.ts'

const HOUR = 61 * 60_000
const begun = 'set run_id = $2, waits_for = null, step = null'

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

const failsOnce = ({ records }: Pick<Awaited<ReturnType<typeof inOneWork>>, 'records'>) => {
  const { createIssue } = records
  records.createIssue = async () => {
    records.createIssue = createIssue
    throw new Error('No answer.')
  }
}

function onceSaved({ platform: { db } }: Pick<Awaited<ReturnType<typeof inOneWork>>, 'platform'>, act: () => Promise<unknown>, saving: string): void {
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
