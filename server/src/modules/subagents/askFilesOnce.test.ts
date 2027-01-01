import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Queryable } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { ASKS, askedWith, mark, put, roundWith, sendWith, untilAsked, withFiles, withMade, type Given } from './testing/askFiles.ts'
import { asker, FORKS, oldChat, refusal, send } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { makes } from './testing/makes.ts'
import { copyOf, points } from './testing/reviews.ts'
import { clear, firstThen, holdsIt, settle, sideBySide, type Other } from './testing/sideBySide.ts'
import { PRICES, TO } from './testing/work.ts'

const plain = (text: string) => text.replaceAll(/id="\w+"/g, 'id')

test('the same message with the same files is one question, also when a file is gone by then', async () => {
  for (const kind of ['ask', 'review'] as const) {
    const { s, main, inputs } = await withFiles()
    const first = sendWith(s, main, ['plan.md'], kind).told()
    await s.done(await copyOf(s), { text: 'Agreed' })
    const { text } = await first
    assert.equal(plain((await sendWith(s, main, ['inputs/plan.md'], kind).told()).text), plain(text))
    await s.files.remove(s.me, inputs[0]!.fileId)
    assert.equal(plain((await sendWith(s, main, ['plan.md'], kind).told()).text), plain(text))
    assert.equal((await askedWith(s, main)).length, 1)
  }
})

test('the same message with other files, or with a new version, is a new question', async () => {
  const { s, main } = await withFiles({ 'a.md': 'Text A', 'b.md': 'Text B' })
  const ask = async (files: string[], words: RegExp) => {
    const reply = sendWith(s, main, files).told()
    const copy = await copyOf(s)
    assert.match(copy.prompt, words)
    await s.done(copy, { text: 'Yes.' })
    await reply
  }
  await ask(['a.md'], /Text A/)
  await ask(['b.md'], /Text B/)
  await ask([], new RegExp(ASKS.replace('?', '\\?')))
  await makes(s, main, 'inputs/a.md', 'Text A, better')
  await ask(['a.md'], /Text A, better/)
  assert.equal((await askedWith(s, main)).length, 4)
})

let n = 0
async function askAt({ app }: Pick<Other, 'app'>, { tools }: RunSpec, chat: string, more: Record<string, string> = {}, its: { message?: string; files?: string[] } = {}): Promise<string> {
  const res = await app.request(tools!.path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tools!.token}`, 'legan-call-id': 'a1'.repeat(16), ...more }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'message_chat', arguments: { messages: [{ chat, message: ASKS, kind: 'ask', files: ['plan.md'], ...its }] } } }) })
  return res.text()
}

const copyIn = async (s: Bench, main: RunSpec): Promise<RunSpec> => s.works(await untilAsked(s, main))

test('two servers that get the same call with files at one moment ask once', async t => {
  await sideBySide(t, ['one question'], async (s, other, want) => {
    await s.poll(s.desk, { agents: FORKS })
    const old = `ses-fil${String(++n).padStart(5, '0')}`
    await oldChat(s, old)
    const main = await asker(s, { sessionId: `main-files-${n}`, requestId: `files-${n}`, inputs: [await put(s, 'plan.md', 'The plan')] })
    const chat = s.runs.search.nameOf(old)
    const both = firstThen(other, holdsIt(s, main.sessionId), () => askAt(other, main, chat), () => askAt(s, main, chat))
    await s.done(await copyIn(s, main), { text: 'Yes, 700.' })
    for (const text of await both) assert.match(text, /Yes, 700/)
    assert.equal((await askedWith(s, main)).length, 1)
    await s.done(main)
    await settle(s, other)
    await clear(s, main.sessionId)
    return want
  })
})

test('the answer says that a file is as Legan last had it, unless the program on the computer sent it just now', async () => {
  for (const [more, says] of [[{}, true], [{ 'legan-files': 'yes' }, true], [{ 'legan-files': 'sent' }, false]] as const) {
    const { s, main } = await withFiles()
    const reply = askAt(s, main, s.runs.search.nameOf(TO), more)
    await s.done(await copyOf(s), { text: 'Yes.' })
    assert.equal(/went along as Legan last had it/.test(await reply), says)
  }
})

test('a repeated call waits for the question that it made, also when the file has a new version by then', async () => {
  for (const isAnswered of [true, false]) {
    const { s, main } = await withFiles()
    const first = askAt(s, main, s.runs.search.nameOf(TO))
    const copy = await copyOf(s)
    if (isAnswered) {
      await s.done(copy, { text: 'The first answer.' })
      await first
    }
    await makes(s, main, 'inputs/plan.md', 'A new plan')
    await makes(s, main, 'other/plan.md', 'Another plan')
    const again = askAt(s, main, s.runs.search.nameOf(TO))
    if (!isAnswered) await s.done(copy, { text: 'The first answer.' })
    for (const text of await Promise.all([first, again])) assert.match(text, /The first answer\.[^]*went along as Legan last had it/)
    assert.equal((await askedWith(s, main)).length, 1)
  }
})

test('a new call after a new version asks anew', async () => {
  const { s, main } = await withFiles()
  for (const [id, text] of [['a1', 'One.'], ['b2', 'Two.']] as const) {
    const reply = askAt(s, main, s.runs.search.nameOf(TO), { 'legan-call-id': id.repeat(16) })
    await s.done(await copyOf(s), { text })
    assert.match(await reply, new RegExp(text))
    await makes(s, main, 'inputs/plan.md', 'A new plan')
  }
  assert.equal((await askedWith(s, main)).length, 2)
})

test('the limits count with the files of earlier rounds before any chat of the call gets anything', async () => {
  for (const [count, size, why] of [[10, 15, /11 files/], [1, 200_000, /limit for one message is 200,000/]] as const) {
    const names = Array.from({ length: count }, (_, i) => `file-${i}.md`)
    const { s, main } = await withFiles({ ...Object.fromEntries(names.map(name => [name, 'a'.repeat(size)])), 'extra.md': 'More' })
    await oldChat(s, 'ses-dates000')
    await roundWith(s, main, names, points(1))
    const text = await refusal(send(s, main, 'message_chat', { messages: [{ chat: 'chat-dates000', kind: 'ask', message: 'When?' }, { chat: PRICES, kind: 'review', message: 'Look again', files: ['extra.md'] }] }))
    assert.match(text, why)
    assert.equal((await askedWith(s, main)).length, 1)
  }
})

test('the sentence about the file comes only when the question went', async () => {
  const ends: readonly ((s: Bench, made: Given) => Promise<unknown>)[] = [
    (s, { fileId }) => s.files.remove(s.me, fileId),
    async s => s.platform.clock.advance(31 * 60_000),
    async (s, made) => {
      await mark(s, made)
      s.runs.asks.plan = async () => ({ refused: { reason: 'not_held', text: 'No AI can take this.' } })
    },
  ]
  for (const end of ends) {
    const { s, main, made } = await withMade('plan.md', 'The plan')
    const reply = sendWith(s, main, ['plan.md']).told()
    const run = await untilAsked(s, main)
    await end(s, made)
    assert.deepEqual((await s.poll(s.desk)).filter(({ id }) => id === run), [])
    assert.doesNotMatch((await reply).text, /went along/)
  }
})

test('a question that still waits says that the file went along once a computer has taken it', async () => {
  for (const isTaken of [false, true]) {
    const { s, main } = await withFiles()
    const isOver = Promise.withResolvers<void>()
    s.runs.asks.wait = () => isOver.promise
    const reply = sendWith(s, main, ['plan.md']).told()
    await untilAsked(s, main)
    if (isTaken) await s.report(await copyOf(s), [])
    isOver.resolve()
    const { text } = await reply
    assert.match(text, /has the question, but no answer yet/)
    assert.equal(/went along as Legan last had it/.test(text), isTaken)
  }
})

const shut = () => assert.fail('a question without files looked at files')

test('a question without files asks nothing about files and writes nothing about its call', async () => {
  const { s, main } = await withFiles({})
  const [{ origins, openIn, text }, { madeIn }] = [s.files, s.runs.chats]
  const { db } = s.platform
  const { tx } = db
  const said: string[] = []
  const noted = new WeakSet<Queryable>()
  const notes = <Q extends Queryable>(q: Q): Q => {
    if (noted.has(q)) return q
    noted.add(q)
    const query = q.query.bind(q)
    q.query = ((sql: string, ...more: unknown[]) => {
      said.push(sql)
      return (query as (...all: unknown[]) => unknown)(sql, ...more)
    }) as Q['query']
    return q
  }
  notes(db)
  db.tx = ((work, ...more) => tx.call(db, held => work(notes(held)), ...more)) as typeof tx
  for (const message of ['How much?', 'And the tax?']) {
    Object.assign(s.files, { origins: shut, openIn: shut, text: shut })
    Object.assign(s.runs.chats, { madeIn: shut })
    said.length = 0
    const reply = askAt(s, main, s.runs.search.nameOf(TO), { 'legan-call-id': message.length.toString(16).padStart(32, '0') }, { message, files: [] })
    await untilAsked(s, main, message === 'How much?' ? 1 : 2)
    assert.equal(said.filter(sql => sql.startsWith('update subagents_runs set calls')).length, 0)
    assert.equal(said.filter(sql => sql.startsWith('select calls')).length, 1)
    assert.equal(said.filter(sql => /from subagents_asks where account_id = \$1 and main_session = \$2 and kind = \$3/.test(sql)).length, 3)
    Object.assign(s.files, { origins, openIn, text })
    Object.assign(s.runs.chats, { madeIn })
    await s.done(await copyOf(s), { text: 'Fine.' })
    assert.match(await reply, /Fine\./)
  }
})

test('another call that found the question already there belongs to it too', async () => {
  const { s, main } = await withFiles()
  const ask = (id: string) => askAt(s, main, s.runs.search.nameOf(TO), { 'legan-call-id': id.repeat(16) })
  const first = ask('a1')
  await s.done(await copyOf(s), { text: 'The first answer.' })
  await first
  assert.match(await ask('b2'), /The first answer/)
  await makes(s, main, 'inputs/plan.md', 'A new plan')
  assert.match(await ask('b2'), /The first answer/)
  assert.equal((await askedWith(s, main)).length, 1)
})
