import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { giveRecord } from '../runs/testing/turns.ts'
import { askRun, FORKS, question } from './testing/asks.ts'
import { building, evidence, type Building } from './testing/builds.ts'

const CHAT = 'chat-factory0'
const WORDS = /quagga/
const MAIL = { issueId: 'OUT-1', message: 'Mail: what was built?', quoted: [[0, 5]] as [number, number][] }
const HOW = ['with check_builds', 'when it is woken'] as const

async function told(how: (typeof HOW)[number], source: string | null) {
  const s = await building()
  await s.write('issues', 'OUT-1', { title: 'Mail', description: 'x', project: null, outside: true })
  await s.write('issues', 'OWN-1', { title: 'Own', description: 'x', project: null })
  await s.write('documents', 'doc-own', { title: 'Own', body: [] })
  const order = await s.add()
  const first = await s.chat({ sessionId: 'ses-factory0' })
  await s.says(first, 'start_build', { order: order.key })
  const build = await s.specOf(order)
  if (source) await giveRecord(s.platform.db, build.id, source)
  const ends = () => s.ends(build, [{ type: 'done', text: 'The quagga is built.', evidence: evidence('legan/wo-1-attempt-1') }])
  let main: RunSpec = first
  if (how === 'with check_builds') {
    await ends()
    assert.match(await s.says(main, 'check_builds', { order: order.key }), WORDS)
  } else {
    await s.done(first)
    await ends()
    const [wake] = await s.wakes(first)
    assert.match(wake!.prompt, WORDS)
    main = await s.works(wake!.id)
  }
  return { ...s, order, asked: main }
}

const ONLY_LINE = /You get only this line/

for (const how of HOW) for (const source of ['OUT-1', 'OWN-1', null]) test(`what a build ${source === 'OUT-1' ? 'with text from someone else' : source === 'OWN-1' ? 'with an issue of the person' : 'with nothing else'} brought to a Factory chat ${how} never reaches a chat that can use the web`, async () => {
  const s = await told(how, source)
  assert.equal(s.asked.web, false)
  await s.done(s.asked, { text: 'It says that the quagga is built.' })
  const reader = await s.main({ message: `Read @${CHAT}` })
  await s.report(reader, [])
  assert.deepEqual([reader.mode, reader.web], ['work', true])
  assert.match(reader.prompt, ONLY_LINE)
  const texts = [reader.prompt, await s.says(reader, 'read_chat', { chat: CHAT }), await s.says(reader, 'find_chats', { words: 'quagga' }), await s.says(reader, 'find_chats', {})]
  for (const text of texts) assert.doesNotMatch(text, /quagga is built/)
  assert.match(texts[1]!, ONLY_LINE)
  await s.poll(s.desk, { agents: FORKS })
  const sent = question(s, reader, CHAT)
  const copy = await askRun(s)
  assert.deepEqual([copy.mode, copy.web], ['outside', false])
  await s.done(copy, { text: 'The quagga is built.' })
  const { text } = await sent.told()
  assert.match(text, /holds text from someone else, and this turn may use the web/)
  assert.doesNotMatch(text, WORDS)
})

for (const how of HOW) test(`a chat with text from someone else and no web reads what a build brought to a Factory chat ${how}, between marks`, async () => {
  const s = await told(how, 'OUT-1')
  await s.done(s.asked, { text: 'It says that the quagga is built.' })
  const reader = await s.main(MAIL)
  assert.deepEqual([reader.mode, reader.web], ['outside', false])
  assert.match(await s.says(reader, 'read_chat', { chat: CHAT }), /<<<([A-Z_]+) id="([0-9a-f]+)">>>[^]*quagga is built[^]*<<<END_\1 id="\2">>>/)
})

const GOES = [
  { what: 'an issue is closed to Legan', id: 'OWN-1', isLeftOut: true, go: (s: Pick<Building, 'write'>) => s.write('issues', 'OWN-1', { title: 'Own', project: null, importedPrivate: true }) },
  { what: 'a document is deleted', id: 'doc-own', isLeftOut: false, go: (s: Pick<Building, 'write'>) => s.write('documents', 'doc-own', null) },
  { what: 'an issue is deleted', id: 'OWN-1', isLeftOut: false, go: (s: Pick<Building, 'write'>) => s.write('issues', 'OWN-1', null) },
] as const

for (const how of HOW) for (const { what, id, isLeftOut, go } of GOES) test(`when ${what}, what a build with it brought to a Factory chat ${how} is ${isLeftOut ? 'left out' : 'still there'}, like the words of any chat with it`, async () => {
  const s = await told(how, id)
  await s.done(s.asked, { text: 'It says that the quagga is built.' })
  const other = await s.main({ sessionId: 'ses-ordinary', message: 'What is it?', ...(id === 'doc-own' ? { documentId: id } : { issueId: id }) })
  await s.done(other, { text: 'It is about the quagga.' })
  await go(s)
  const next = await s.chat({ sessionId: 'ses-factory0', message: 'And now?' })
  const read = await s.use(next, 'check_builds', { order: s.order.key })
  assert.equal(WORDS.test(read.text), !isLeftOut, read.text)
  if (isLeftOut) {
    assert.doesNotMatch(next.prompt, WORDS)
    assert.equal(next.resumeSessionId, undefined)
  }
  const reader = await s.main(MAIL)
  for (const chat of [CHAT, 'chat-ordinary']) {
    const text = await s.says(reader, 'read_chat', { chat })
    assert.equal(WORDS.test(text), !isLeftOut, text)
    assert.equal(/Left out: something it was based on is deleted or closed to Legan/.test(text), isLeftOut, text)
  }
})
