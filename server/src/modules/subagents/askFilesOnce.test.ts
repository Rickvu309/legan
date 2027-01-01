import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { ASKS, askedWith, put, sendWith, untilAsked, withFiles } from './testing/askFiles.ts'
import { asker, FORKS, oldChat } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { makes } from './testing/makes.ts'
import { copyOf } from './testing/reviews.ts'
import { clear, firstThen, holdsIt, settle, sideBySide, type Other } from './testing/sideBySide.ts'
import { TO } from './testing/work.ts'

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
async function askAt({ app }: Pick<Other, 'app'>, { tools }: RunSpec, chat: string, more: Record<string, string> = {}): Promise<string> {
  const res = await app.request(tools!.path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tools!.token}`, 'legan-call-id': 'a1'.repeat(16), ...more }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'message_chat', arguments: { messages: [{ chat, message: ASKS, kind: 'ask', files: ['plan.md'] }] } } }) })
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

test('the answer says that a file is as it was when the turn began, unless the program on the computer sent it just now', async () => {
  for (const [more, says] of [[{}, true], [{ 'legan-files': 'yes' }, true], [{ 'legan-files': 'sent' }, false]] as const) {
    const { s, main } = await withFiles()
    const reply = askAt(s, main, s.runs.search.nameOf(TO), more)
    await s.done(await copyOf(s), { text: 'Yes.' })
    assert.equal(/went along as it was when this turn began/.test(await reply), says)
  }
})
