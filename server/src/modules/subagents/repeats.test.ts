import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId, RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { waitFor } from '../../platform/testing/index.ts'
import { SOUND_PDF } from '../files/testing/pdfs.ts'
import { turnsIn } from '../runs/testing/turns.ts'
import { bench, type Bench } from './testing/bench.ts'
import { makes } from './testing/makes.ts'
import { family } from './testing/turns.ts'

const page = { title: 'Document B', blocks: [{ id: 'b1', type: 'paragraph', text: 'Own' }] }
const CLOSED = /Its words came from a document or an issue that this chat may no longer read/

async function copies(s: Bench, spec: RunSpec): Promise<string> {
  const id = await makes(s, spec, 'copy.pdf', SOUND_PDF)
  await waitFor('the text of the file', async () => {
    await s.drain()
    return (await s.files.meta(s.me, id as FileId))?.text.status === 'ok'
  })
  return id
}

async function brought() {
  const s = await bench()
  await s.write('documents', 'B', page)
  const f = await family(s, 1)
  await s.done(f.main)
  await s.done(f.specs[0]!, { text: 'Nothing yet.' })
  await s.drain()
  await s.done(await s.works((await f.wakes())[0]!.id))
  await s.drain()
  const read = await s.runs.start(s.me, { sessionId: f.subs[0]!.session, requestId: 'read', message: 'Read B', startedBy: s.me, sources: ['B'] })
  const spec = await s.works(read.id)
  await s.done(spec, { text: 'The PRICE is 5000.', files: [await copies(s, spec)] })
  const own = await s.file('own.md')
  const taken = async (run: string): Promise<RunSpec> => {
    for (let pass = 0; pass < 4; pass++) {
      await s.drain()
      const found = (await s.poll(s.desk)).find(({ id }) => id === run)
      if (found) return found
      s.platform.clock.advance(60_000)
    }
    throw new Error('No computer got it.')
  }
  const turn = await f.write('Use it', { inputs: [own] })
  const given = await taken(turn.id)
  assert.match(given.prompt, /The PRICE is 5000/)
  assert.deepEqual((await s.run(turn.id)).inputs.map(({ path }) => path).toSorted(), ['A1/copy.pdf', 'A1/copy.pdf.txt', 'inputs/own.md'])
  const close = async () => {
    await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null })
    await s.write('documents', 'B', { ...page, issue: 'SECRET' })
  }
  const again = (run: RunId) => s.runs.rerun(s.me, run, { requestId: `again-${run}`, startedBy: s.me })
  const fetched = async (run: string, fileId: string) => (await s.app.request(`/api/runner/runs/${run}/inputs/${fileId}`, { headers: { authorization: `Bearer ${s.desk.token}` } })).status
  const shown = async (run: string) => (await turnsIn(s.platform.db, s.me, f.session)).find(({ id }) => id === run)!
  return { s, ...f, shown, turn, given, close, again, taken, fetched }
}

const ENDS = {
  'failed': { type: 'failed', error: 'No network' },
  'was stopped': { type: 'stopped' },
  'is done': { type: 'done', text: 'So 5000.' },
}

for (const [name, event] of Object.entries(ENDS)) {
  test(`a turn that ${name}, tried again after the document became private, has neither the words nor the file of the sub-agent, and keeps the person’s own file`, async () => {
    const { s, turn, given, close, again, taken, shown } = await brought()
    await s.report(given, [event])
    await close()
    const repeat = await again(turn.id)
    const spec = await taken(repeat.id)
    assert.doesNotMatch(JSON.stringify(spec), /PRICE|copy\.pdf/)
    assert.match(spec.prompt, CLOSED)
    const run = await s.run(repeat.id)
    assert.deepEqual(run.inputs.map(({ path }) => path), ['inputs/own.md'])
    assert.match((await shown(repeat.id)).note ?? '', /An answer of a sub-agent is left out here/)
  })
}

test('a turn tried again while the document is open has the words and the file, once', async () => {
  const { s, turn, given, again, taken } = await brought()
  await s.report(given, [ENDS.failed])
  const repeat = await again(turn.id)
  const spec = await taken(repeat.id)
  assert.equal(spec.prompt.split('The PRICE is 5000').length, 2)
  assert.deepEqual((await s.run(repeat.id)).inputs.map(({ path }) => path).toSorted(), ['A1/copy.pdf', 'A1/copy.pdf.txt', 'inputs/own.md'])
})

test('a repeated turn that waits when the document becomes private goes on without the words and the file', async () => {
  const { s, turn, given, close, again, taken, shown } = await brought()
  await s.report(given, [ENDS.failed])
  const repeat = await again(turn.id)
  assert.match((await shown(repeat.id)).prompt, /The PRICE is 5000/)
  await close()
  const spec = await taken(repeat.id)
  assert.doesNotMatch(JSON.stringify(spec), /PRICE|copy\.pdf/)
  assert.match(spec.prompt, CLOSED)
})

test('a computer that works on the turn gets no brought file after its document became private, and still gets the others', async () => {
  const { s, turn, close, fetched } = await brought()
  const { inputs } = await s.run(turn.id)
  const ids = ['A1/copy.pdf', 'A1/copy.pdf.txt', 'inputs/own.md'].map(path => inputs.find(input => input.path === path)!.fileId)
  const all = () => Promise.all(ids.map(id => fetched(turn.id, id)))
  assert.deepEqual(await all(), [200, 200, 200])
  await close()
  assert.deepEqual(await all(), [404, 404, 200])
})

test('a wake-up that failed, tried again after the document became private, has neither the words nor the file', async () => {
  const s = await bench()
  await s.write('documents', 'B', page)
  const f = await family(s, 0, { sources: ['B'] })
  const sub = await s.started(f.main.id, { documents: ['B'] })
  const spec = await s.works(sub.run)
  await s.done(await s.works(f.main.id))
  await s.done(spec, { text: 'The PRICE is 5000.', files: [await copies(s, spec)] })
  await s.drain()
  const [wake] = await f.wakes()
  await s.report(await s.works(wake!.id), [ENDS.failed])
  await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null })
  await s.write('documents', 'B', { ...page, issue: 'SECRET' })
  const repeat = await s.runs.rerun(s.me, wake!.id, { requestId: 'again', startedBy: s.me })
  const { prompt } = (await f.turns()).at(-1)!
  assert.doesNotMatch(prompt, /PRICE/)
  assert.match(prompt, CLOSED)
  assert.deepEqual(repeat.inputs, [])
})
