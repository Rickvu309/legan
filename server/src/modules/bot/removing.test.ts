import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDb } from '../../platform/index.ts'
import { answered, chat } from './testing/chat.ts'

async function removing(t: Parameters<typeof chat>[0]) {
  const c = await chat(t)
  await c.computer('Office Mac')
  const remove = async (id: string) => assert.ok((await c.app.request(`/api/bot/entries/${id}`, { method: 'DELETE', headers: c.headers })).ok)
  const texts = async () => (await c.history()).map(entry => entry.text)
  const ask = async (text: string) => {
    await c.write(text)
    c.at(1000)
    const turn = await c.next()
    assert.ok(turn)
    return turn
  }
  return { ...c, remove, texts, ask }
}

for (const linked of [true, false]) {
  test(`a reply to /stop goes with the message it names and not with another, and the next prompt has no word of it: ${linked ? 'linked' : 'stored before replies kept the link'}`, async t => {
    const c = await removing(t)
    const other = await c.write('Remember: pears')
    const apples = await c.write('The secret word is apples, nothing else')
    c.at(1000)
    await c.write('/stop')
    await c.said()
    assert.deepEqual((await c.texts()).slice(-2), ['/stop', 'Stopped:\n• My answer to “The secret word is apples, nothing else”'])
    if (!linked) await c.db.query("update bot_entries set content = content - 'quotes' where author = 'legan'")
    await c.remove(other)
    assert.equal((await c.texts()).length, 3)
    await c.remove(apples)
    assert.deepEqual(await c.texts(), ['/stop'])
    assert.doesNotMatch((await c.ask('What is new?')).prompt, /apples/)
  })
}

test('a stored reply to /stop goes with the message it names, however it shortened the words', async t => {
  const c = await removing(t)
  const text = `The secret word is apples 👨‍👩‍👧 ${'x'.repeat(40)} and nothing else at all`
  for (const shown of [`The secret word is apples 👨 👩 👧 ${'x'.repeat(40)} and…`, `The secret word is apples 👨‍👩‍👧 ${'x'.repeat(40)} and…`]) {
    const apples = await c.write(text)
    c.at(1000)
    await c.write('/stop')
    await c.said()
    await c.db.query("update bot_entries set text = $1, content = content - 'quotes' where author = 'legan'", [`Stopped:\n• My answer to “${shown}”`])
    await c.remove(apples)
    assert.deepEqual((await c.texts()).filter(said => said !== '/stop'), [])
  }
})

test('a reply to a reply goes too, however deep, and no message of the person does', async t => {
  const c = await removing(t)
  const turn = await c.ask('The secret word is apples')
  await c.end(turn.id, answered('Noted, apples.'))
  const answer = (await c.history()).at(-1)
  assert.ok(answer)
  const say = (key: string, author: 'person' | 'legan', text: string, belongsTo: string) =>
    c.handle.record(c.db, c.accountId, { key, kind: 'message', channel: 'app', text, content: { files: [] }, belongsTo, at: c.platform.clock.now(), ...(author === 'legan' ? { author, origin: 'legan' as const } : { author, origin: 'own' as const }) })
  const under = await say('under', 'legan', 'About apples', answer.id)
  await say('deeper', 'legan', 'And about apples', under)
  await say('mine', 'person', 'My own words', answer.id)
  await c.remove(answer.belongsTo ?? '')
  assert.deepEqual(await c.texts(), ['My own words'])
})

test('a question before work, stored before it kept its links, goes with the message it names', async t => {
  const c = await removing(t)
  const apples = await c.write('Buy apples')
  const pears = await c.write('And pears')
  await c.handle.record(c.db, c.accountId, {
    key: 'turn:old:steps', kind: 'question', author: 'legan', origin: 'legan', channel: 'app', text: 'Start “Buy apples And pears”?', reason: 'step',
    content: { answers: [{ id: 'yes', label: 'Do it' }], replies: [] }, belongsTo: pears, expiresAt: new Date(c.platform.clock.now().getTime() + 60_000), at: c.platform.clock.now(),
  })
  await c.remove(apples)
  assert.deepEqual(await c.texts(), ['And pears'])
})

test('a held question goes with one of its messages, and Legan asks again for the others', async t => {
  const c = await chat(t)
  const apples = await c.write('About apples')
  await c.write('About pears')
  c.at(25 * 60 * 60_000)
  const mac = await c.computer('Office Mac')
  await c.handle.look()
  assert.deepEqual((await c.said()).at(-1), 'Still want these answered? Answer yes or no.')
  assert.ok((await c.app.request(`/api/bot/entries/${apples}`, { method: 'DELETE', headers: c.headers })).ok)
  assert.deepEqual((await c.history()).map(entry => entry.text).filter(text => text !== 'About pears'), [])
  c.at(6000)
  await mac.beat()
  await c.handle.look()
  assert.deepEqual(await c.said(), ['Still want these answered? Answer yes or no.'])
  assert.deepEqual(await c.states(), ['waiting'])
})

test('an answer that ends while its message is being deleted goes too', async t => {
  const c = await removing(t)
  const turn = await c.ask('The secret word is apples')
  const { id } = (await c.history()).at(-1) ?? {}
  assert.ok(id)
  let going: Promise<void> | undefined
  await c.db.tx(async tx => {
    await c.handle.ended(tx, c.accountId, turn.id, answered('Noted, apples.'))
    going = c.remove(id)
    await new Promise(resolve => setTimeout(resolve, 300))
  })
  await going
  assert.deepEqual(await c.texts(), [])
})

test('deleting a day or the conversation may take longer than an ordinary query, and deleting one message may not', async t => {
  const c = await chat(t)
  const { db } = c.platform
  const entry = await c.write('What is waiting?')
  const day = `/api/bot/days/${c.platform.clock.now().toISOString().slice(0, 10)}?zone=UTC`
  const ordinary = createDb(c.platform.config.databaseUrl, c.platform.log, { queryMs: 200 })
  t.after(() => ordinary.close())
  await db.query("create function slow_delete() returns trigger language plpgsql as 'begin perform pg_sleep(0.4); return null; end'")
  await db.query('create trigger slow_delete before delete on bot_entries for each statement execute function slow_delete()')
  const asked: unknown[] = []
  t.mock.method(db, 'tx', (async (fn, limits) => {
    asked.push(limits?.queryMs)
    return ordinary.tx(fn, limits)
  }) as typeof db.tx)
  const remove = async (path: string) => (await c.app.request(path, { method: 'DELETE', headers: c.headers })).status
  assert.equal(await remove(`/api/bot/entries/${entry}`), 503)
  assert.equal((await c.history()).some(({ id }) => id === entry), true)
  asked.length = 0
  const shown = await c.app.request(day, { headers: c.headers })
  assert.equal(((await shown.json()) as { messages: number }).messages, 1)
  assert.deepEqual(asked, [120_000])
  assert.equal(await remove(day), 200)
  assert.equal((await c.history()).some(({ id }) => id === entry), false)
  await c.write('And the memo?')
  assert.equal(await remove('/api/bot/entries'), 204)
  assert.deepEqual(await c.history(), [])
})
