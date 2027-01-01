import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { talking } from './testing/talking.ts'

const NOTICE = /Its issue is private\. Share the issue with Legan first/

async function sharedAgain(t: TestContext) {
  const c = await talking(t)
  const share = async (importedPrivate: boolean) => {
    const [result] = await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: `private-${importedPrivate}`, collection: 'issues', id: 'ISS-1', op: 'patch', data: { importedPrivate } }])
    assert.equal(result?.status, 'applied')
  }
  const lastSent = async () => Number((await c.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound')).rows[0]?.id)
  const reply = async (text: string, to: number) => c.write(text, { reply_to_message: { message_id: to } })
  await c.write('/new Plan the garden')
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  await c.computer.finish(run, 'The garden is planned.')
  await c.settle()
  const result = await lastSent()
  await share(true)
  await reply('Add two apple trees', result)
  assert.match((await c.settle()).join(' '), NOTICE)
  await share(false)
  return { ...c, reply, notice: await lastSent() }
}

test('once an issue is shared again, Legan reads what the person wrote there', async t => {
  const c = await sharedAgain(t)
  await c.write('Please add the apple trees now')
  const { run, use } = await c.turn()
  assert.match(run.prompt, /Add two apple trees/)
  assert.match(run.prompt, /Please add the apple trees now/)
  assert.doesNotMatch(run.prompt, NOTICE)
  assert.match(await use('find_messages', { words: 'apple' }), /Add two apple trees/)
  assert.doesNotMatch(await use('find_messages', { words: 'private' }), NOTICE)
  const seen = (await c.entries()).map(entry => entry.text ?? '')
  assert.ok(seen.includes('Add two apple trees') && seen.some(text => NOTICE.test(text)))
})

test('a reply to the notice about a private issue goes on with that issue once it is shared again', async t => {
  const c = await sharedAgain(t)
  await c.reply('Go on with the trees', c.notice)
  await c.settle()
  assert.deepEqual(await c.reach(await c.work()).then(rows => rows.map(([issue]) => issue)), ['ISS-1'])
})

async function sentLater(t: TestContext, readableAtFirst: boolean) {
  const c = await talking(t)
  let isReadable = readableAtFirst
  const { closedRuns } = c.s.runs
  t.mock.method(c.s.runs, 'closedRuns', async (...asked: Parameters<typeof closedRuns>) => isReadable ? closedRuns(...asked) : new Set(asked[1]))
  await c.write('/new Plan the garden')
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  c.telegramAnswer.next = () => {
    c.telegramAnswer.next = null
    c.telegramCalls.length = 0
    return { status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 1 } } }
  }
  await c.computer.finish(run, 'The garden is planned.')
  assert.deepEqual(await c.settle(), [])
  isReadable = !readableAtFirst
  c.platform.clock.advance(11 * 60_000)
  const sent = (await c.settle()).join(' ')
  isReadable = true
  await c.write('What did you just tell me?')
  return { sent, isTold: /\nISS-1 \| \w+ \| Plan the garden\n/.test((await c.turn()).run.prompt) }
}

test('a sentence sent in place of a reply that may not be shown stays out of what Legan reads later', async t => {
  const { sent, isTold } = await sentLater(t, true)
  assert.match(sent, /Work on one of your issues is done/)
  assert.equal(isTold, false)
})

test('a reply sent in place of the sentence, once it may be shown, is part of what Legan reads later', async t => {
  const { sent, isTold } = await sentLater(t, false)
  assert.match(sent, /The garden is planned\./)
  assert.equal(isTold, true)
})
