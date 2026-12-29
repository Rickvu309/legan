import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { DECK_JSON, headOf, liveDocuments, setup, startWork } from './testing/documents.ts'

for (const { made, file, title, where, only } of [
  { made: { 'report.md': '# Office rules\n\nLock the door.\n' }, file: 'report.md', title: 'Office rules', where: 'at the top of the document', only: '' },
  { made: { 'deck.json': DECK_JSON }, file: 'deck.json', title: 'Thị trường quý 1', where: 'in the title above the slides', only: ' This is about the deck’s name only: a title that stands on a slide, also on the cover, is not the name, and a change to it is a change like any other on the slides.' },
]) test(`asked for a new name in the chat, the agent is told to leave ${file} as it is and to say where the person changes the name`, async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await startWork(s, browser, { sessionId: 'ses-name', message: 'Make it' })
  await runner.finish(await runner.claim(), made)
  const [id] = await liveDocuments(s, browser.accountId)
  assert.ok(id)
  const before = await s.doc(browser.accountId, id)
  assert.equal(before.data['title'], title)

  await startWork(s, browser, { sessionId: 'ses-name', documentId: id, message: 'Call it House rules instead.' })
  const spec = await runner.claim()
  assert.ok(headOf(spec).includes(`\nYou can’t change the name “${title}” from here. If the person asks for a new name, don’t change ${file} for that and don’t say that it was renamed. Say that they can change it themselves, ${where} in Legan.${only}\n`), headOf(spec))
  await runner.finish(spec, { [file]: await runner.input(spec, file) })
  assert.deepEqual((await s.doc(browser.accountId, id)).data, before.data)
})
