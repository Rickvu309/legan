import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { writePrompt } from './context.ts'
import { AT, chat, CLAUDE } from './testing/chat.ts'

const HOUR = 60 * 60_000
const STRANGE = 'The mail is about blue elephants.'
const LEFT_OUT = 'Older lines are left out here'
const GOES = /^Noted, and what you proposed goes with it\./
const HELD = /^The person’s short answer/

async function noted(t: TestContext) {
  const c = await chat(t, { ownRuns: true })
  const computer = await c.computer('Office Mac', [CLAUDE], '1.0.0')
  c.handle.connect({ takeWork: async () => true })
  const claim = async () => {
    c.at(1000)
    await computer.beat()
    await c.handle.look()
    const [run] = await computer.poll()
    assert.ok(run, 'nothing was claimed')
    const { rows } = await c.db.query<{ own_only: boolean }>("select own_only from bot_turns where account_id = $1 and state = 'running'", [c.accountId])
    const use = async (name: string, args: object): Promise<string> => {
      const res = await c.app.request(run.tools?.path ?? '', { method: 'POST', headers: { authorization: `Bearer ${run.tools?.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
      return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]?.text ?? ''
    }
    const reply = async (words: string) => {
      assert.equal(await computer.report(run, [{ type: 'started' }, { type: 'done', text: words, files: [] }]), 200)
      await c.said()
      c.at(1000)
    }
    return { prompt: run.prompt, ownOnly: rows[0]?.own_only, use, reply }
  }
  const turn = async (text: string, repliesTo?: string) => {
    const id = await c.write(text, { ...(repliesTo && { repliesTo }) })
    return { id, ...(await claim()) }
  }
  const ask = async (look?: (one: Awaited<ReturnType<typeof turn>>) => Promise<unknown>) => {
    const one = await turn('Look at the memo. Ask me first.')
    await look?.(one)
    await one.reply('It is long.\nLEGAN_ASKS: Should I cut the history?')
    return one
  }
  const agree = async () => {
    const yes = await turn('Yes, do that')
    const told = await yes.use('start_work', { messages: [yes.id] })
    await yes.reply('All right.')
    if (HELD.test(told)) assert.equal((await c.db.query("select 1 from bot_steps where state = 'taken' and turn_id in (select turn_id from bot_turn_entries where entry_id = $1)", [yes.id])).rowCount, 0)
    return { ...yes, told }
  }
  const item = (id: string, title: string) => c.records.createIssue(c.accountId, 'server:channels', { mutationId: `channels:${id}`, id, issue: { team: null, title, description: '', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null, parent: null, subscribed: true, createdAt: AT.toISOString(), source: { kind: 'telegram', from: '@an_vn', name: null, message: id, at: AT.toISOString() }, outside: true } })
  const card = (id: string) => c.handle.record(c.db, c.accountId, { key: `card:${id}`, channel: 'telegram', kind: 'message', author: 'legan', origin: 'outside', itemId: id, text: 'About a letter', content: { files: [], behind: [] }, at: c.platform.clock.now() })
  await c.write('A mail about blue elephants', { origin: 'outside' })
  c.at(6000)
  const first = await turn('What does it say?')
  await first.reply(STRANGE)
  await c.db.query("update bot_entries set own_only = false where author = 'legan' and text = $1", [STRANGE])
  const { rows } = await c.db.query<{ id: string; own_only: boolean }>("select id, own_only from bot_entries where author = 'legan' and text = $1", [STRANGE])
  assert.equal(rows[0]?.own_only, false)
  return { ...c, claim, turn, ask, agree, item, card, strange: rows[0]?.id ?? '' }
}

type Setup = Awaited<ReturnType<typeof noted>>

for (const [what, before] of [
  ['a noted answer', async () => {}],
  ['a noted answer from before the notes were kept that way', c => c.db.query("update bot_entries set at = at - interval '30 days', sent_at = sent_at - interval '30 days'")],
  ['more noted answers, the last of them right before the pause', async c => (await c.turn('And what else?')).reply('More blue elephants.')],
  ['a mail and a card of someone else', async c => {
    await c.item('ISS-1', 'Blue elephants for sale')
    await c.card('ISS-1')
    await c.write('Another mail about blue elephants', { origin: 'outside' })
    c.at(6000)
    await (await c.turn('What day is it?')).reply('Friday.')
  }],
] satisfies [string, (c: Setup) => Promise<unknown>][]) test(`after a pause of six hours nothing of ${what} is given to Legan, and a plain yes takes the new proposal`, async t => {
  const c = await noted(t)
  await before(c)
  c.at(6 * HOUR)
  const one = await c.ask()
  const yes = await c.agree()
  const later = await c.turn('What day is it?')
  for (const { prompt, ownOnly } of [one, yes, later]) {
    assert.doesNotMatch(prompt, /elephant/i)
    assert.ok(prompt.includes(LEFT_OUT))
    assert.equal(ownOnly, true)
  }
  assert.match(one.prompt, /What does it say\?/)
  assert.match(yes.told, GOES)
})

for (const [what, before] of [
  ['work of someone else under “Now”', async c => {
    await c.item('ISS-1', 'Letter of a stranger')
    c.at(7 * HOUR)
    c.work.needs = [{ id: 'due:ISS-1', reason: 'due', title: 'Letter of a stranger', key: 'ISS-1', step: 'Finish it', issue: 'ISS-1' }]
  }],
  ['a card of someone else’s work that came during the pause', async c => {
    await c.item('ISS-1', 'Letter of a stranger')
    c.at(4 * HOUR)
    await c.card('ISS-1')
    c.at(4 * HOUR)
  }],
] satisfies [string, (c: Setup) => Promise<unknown>][]) test(`after a pause a plain yes takes the new proposal beside ${what}, whose name is left out`, async t => {
  const c = await noted(t)
  await before(c)
  const one = await c.ask()
  const yes = await c.agree()
  for (const { prompt } of [one, yes]) {
    assert.match(prompt, /ISS-1[^\n]*name left out/)
    assert.doesNotMatch(prompt, /stranger|elephant/)
  }
  assert.match(yes.told, GOES)
})

test('a question that is only the person’s own takes a plain yes after a pause', async t => {
  const c = await noted(t)
  c.at(7 * HOUR)
  await c.ask()
  c.at(7 * HOUR)
  assert.match((await c.agree()).told, GOES)
})

for (const [what, before, look] of [
  ['without a pause', async () => {}],
  ['after less than six hours', async c => c.at(5.9 * HOUR)],
  ['after a pause that only lines of others make', async c => {
    for (const n of [1, 2]) {
      c.at(3.5 * HOUR)
      await (await c.turn(`Is it ${n}?`)).reply('No.')
      await c.write('Hello', { origin: 'outside' })
      c.at(6000)
    }
  }],
  ['when the person replies to a noted line after a pause', async c => {
    c.at(7 * HOUR)
    const reply = await c.turn('And this one?', c.strange)
    assert.match(reply.prompt, /blue elephants/)
    assert.equal(reply.ownOnly, false)
    await reply.reply('It is a mail.')
  }],
  ['when Legan finds a noted line by searching after a pause', async c => c.at(7 * HOUR), async one => assert.match(await one.use('find_messages', { words: 'elephants' }), /elephants/)],
  ['when the pause can’t be seen in the last hundred lines', async c => {
    const one = await c.turn('And what else?')
    for (let n = 0; n < 100; n++) await c.handle.record(c.db, c.accountId, { key: `line:${n}`, channel: 'telegram', kind: 'message', author: 'legan', origin: 'legan', text: 'Fine.', content: { files: [], behind: [] }, ownOnly: true, at: c.platform.clock.now() })
    await one.reply('More blue elephants.')
    c.at(7 * HOUR)
  }],
] satisfies [string, (c: Setup) => unknown, ((one: Awaited<ReturnType<Setup['turn']>>) => Promise<unknown>)?][]) test(`a proposal stays held ${what}`, async t => {
  const c = await noted(t)
  await before(c)
  await c.ask(look)
  assert.match((await c.agree()).told, HELD)
})

test('a plain yes to a noted question stays held after a pause, and nothing is left out for it', async t => {
  const c = await noted(t)
  await c.ask()
  c.at(7 * HOUR)
  const yes = await c.agree()
  assert.match(yes.told, HELD)
  assert.match(yes.prompt, /blue elephants/)
  assert.ok(!yes.prompt.includes(LEFT_OUT))
})

test('an answer that comes hours late makes no pause', async t => {
  const c = await noted(t)
  const id = await c.write('Is there more?')
  c.at(7 * HOUR)
  const late = await c.claim()
  assert.ok(late.prompt.includes(id))
  await late.reply('No more.')
  const next = await c.turn('And now?')
  assert.match(next.prompt, /blue elephants/)
  assert.equal(next.ownOnly, false)
})

test('two messages with six hours between them that are answered together are not split', async t => {
  const c = await noted(t)
  await c.write('Is there more?')
  c.at(7 * HOUR)
  const both = await c.turn('And now?')
  assert.match(both.prompt, /blue elephants/)
  assert.equal(both.ownOnly, false)
})

test('nothing is left out for a yes to a question from before the pause, also when the message behind that question has a file', async t => {
  const c = await noted(t)
  const { id } = await c.ask()
  await c.db.query(`update bot_entries set content = '{"files": [{"id": "file_1", "name": "memo.txt"}]}' where id = $1`, [id])
  c.at(7 * HOUR)
  const yes = await c.agree()
  assert.match(yes.told, HELD)
  assert.match(yes.prompt, /blue elephants/)
  assert.ok(!yes.prompt.includes(LEFT_OUT))
})

test('nothing is left out when a message that is carried in stands above the last hundred lines', async t => {
  const c = await noted(t)
  const { id: carried } = await c.ask()
  const line = (key: string, more: object) => c.handle.record(c.db, c.accountId, { key, channel: 'telegram', kind: 'message', author: 'legan', origin: 'legan', text: 'Fine.', content: { files: [], behind: [] }, at: c.platform.clock.now(), ...more })
  for (let n = 0; n < 100; n++) await line(`line:${n}`, { ownOnly: true })
  await line('noted', { ownOnly: false, text: 'Letter of a stranger' })
  c.at(1000)
  await line('own', { author: 'person', origin: 'own', text: 'Wait.' })
  c.at(7 * HOUR)
  const id = await c.write('And now?')
  const given = (more: string[]) => c.db.tx(tx => writePrompt(tx, { records: c.records, work: c.runs, documents: { unjudged: async () => [] } }, c.accountId, { at: c.platform.clock.now(), zone: null, mayRead: true, answering: [{ is: 'own', id, at: c.platform.clock.now(), text: 'And now?' }], carried: more, now: null, questionPrefix: 'LEGAN_ASKS:' }))
  const [without, withIt] = [await given([]), await given([carried])]
  assert.doesNotMatch(without.prompt, /Letter of a stranger/)
  assert.match(withIt.prompt, /Letter of a stranger/)
  assert.deepEqual([without.ownOnly, withIt.ownOnly, withIt.prompt.includes(LEFT_OUT)], [true, false, false])
})
