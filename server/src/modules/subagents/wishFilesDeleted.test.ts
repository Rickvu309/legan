import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import { sendWith } from './testing/askFiles.ts'
import { agreeing } from './testing/consent.ts'
import { makes } from './testing/makes.ts'
import { copyOf } from './testing/reviews.ts'
import { pageOf } from './testing/talks.ts'
import { calm, newsTurn } from './testing/work.ts'

async function scene() {
  const t = await agreeing()
  const sub = await t.s.started(t.main.id)
  const spec = await t.s.works(sub.run)
  const id = await makes(t.s, spec, 'part.md', 'Text of the part') as FileId
  await t.s.done(spec, { text: 'Done.', files: [id] })
  await t.s.done(t.main)
  const main = await newsTurn(t.s, t.main)
  const { text } = await sendWith(t.s, main, main.inputs.map(({ path }) => path)).told()
  assert.match(text, /The person has to agree first/, JSON.stringify(main.inputs))
  const remove = async () => {
    await t.s.write('agentSessions', sub.session, null)
    await calm(t.s)
  }
  const isThere = () => t.s.platform.db.tx(async tx => (await t.s.files.openIn(tx, { workspace: t.s.me, person: t.s.me }, [id])).has(id))
  return { ...t, main, id, name: main.inputs[0]!.path, remove, isThere }
}

test('a request with a file of a sub-agent that the person deletes still shows the file, and both answers work', async () => {
  for (const answer of ['yes', 'no'] as const) {
    const t = await scene()
    const files = [{ id: t.id, name: t.name, outside: false }]
    assert.deepEqual((await t.open())[0]!.files, files)
    await t.remove()
    assert.ok(await t.isThere())
    assert.deepEqual((await t.open())[0]!.files, files)
    assert.deepEqual(await t.press(answer), { state: answer === 'yes' ? 'sent' : 'no' })
    assert.deepEqual(await t.open(), [])
  }
})

test('a question with such a file that is on its way still arrives with it, and ends', async () => {
  const t = await scene()
  await t.press('yes')
  await t.remove()
  const copy = await copyOf(t.s)
  assert.match(copy.prompt, /Text of the part/)
  await t.s.done(copy, { text: 'Fine.' })
  await calm(t.s)
  const { state, mayStop } = await pageOf(t.s).talk(t.main.sessionId)
  assert.deepEqual([state, mayStop], ['answered', false])
})
