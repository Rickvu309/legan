import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { bench } from './testing/bench.ts'
import { desk } from './testing/desk.ts'
import { makes } from './testing/makes.ts'
import { family } from './testing/turns.ts'

const page = { title: 'Document B', blocks: [{ id: 'b1', type: 'paragraph', text: 'Own' }] }
const ENDS = { stopped: { type: 'stopped' }, failed: { type: 'failed', error: 'Broken' } }
const FROM_CLOSED = { stopped: /Its files came from a document or an issue that this chat may no longer read/, failed: /Its words came from a document or an issue that this chat may no longer read/ }

async function drafted(end: keyof typeof ENDS) {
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
  await makes(s, spec, 'deck.html', 'PRICE', { isDraft: true })
  await s.report(spec, [ENDS[end]])
  const close = async () => {
    await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null })
    await s.write('documents', 'B', { ...page, issue: 'SECRET' })
  }
  const taken = async (run: string): Promise<RunSpec> => {
    for (let pass = 0; pass < 4; pass++) {
      const found = (await s.poll(s.desk)).find(({ id }) => id === run)
      if (found) return found
      s.platform.clock.advance(60_000)
    }
    throw new Error('No computer got it.')
  }
  const pathsOf = async (run: string) => (await s.run(run)).inputs.map(({ path }) => path)
  return { s, ...f, close, taken, pathsOf }
}

for (const end of ['stopped', 'failed'] as const) {
  test(`the file of a sub-agent that ${end} before it was done comes with the next turn`, async () => {
    const { write, taken, pathsOf } = await drafted(end)
    const { id } = await write('Use it')
    assert.match((await taken(id)).prompt, /Files it made are in the folder “A1”/)
    assert.deepEqual(await pathsOf(id), ['A1/deck.html'])
  })

  for (const when of ['before the message', 'while the turn waits', 'before the turn is tried again'] as const) test(`the file of a sub-agent that ${end} stays out when its source became private ${when}, and the turn of the person goes on`, async () => {
    const { s, write, close, taken, pathsOf } = await drafted(end)
    if (when === 'before the message') await close()
    let { id } = await write('Use it')
    if (when === 'while the turn waits') await close()
    if (when === 'before the turn is tried again') {
      await s.report(await taken(id), [{ type: 'failed', error: 'No network' }])
      await close()
      id = (await s.runs.rerun(s.me, id, { requestId: 'again', startedBy: s.me })).id
    }
    const spec = await taken(id)
    assert.deepEqual([await pathsOf(id), spec.inputs ?? []], [[], []])
    assert.match(spec.prompt, FROM_CLOSED[end])
  })

  test(`the file of a sub-agent that ${end} waits for a turn without the web when its source counts as outside`, async () => {
    const { s, write, taken, pathsOf, wakes } = await drafted(end)
    await s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'documents', ['B']))
    const { id } = await write('Use it')
    const own = await taken(id)
    assert.deepEqual([own.web, await pathsOf(id)], [true, []])
    assert.match(own.prompt, /hold text from someone else, and this turn may use the web, so they are not here/)
    await s.done(own)
    await s.drain()
    const next = (await wakes()).at(-1)!
    assert.deepEqual([next.mode, next.web, await pathsOf(next.id)], ['outside', false, ['A1/deck.html']])
  })

  test(`the file of a sub-agent that read another chat and ${end} closes the web for mail`, async () => {
    const s = await desk()
    await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, subagents: { on: true } })
    await s.change('issues', 'OUT-1', 'put', { title: 'Mail', description: 'x', project: null, outside: true })
    await s.allowWeb('OUT-1')
    await s.chat('ses-budget00', [['How much?', 'The budget is 700.']], { title: 'Money' })
    const main = await s.begin('ses-main0000', 'Compare them')
    const answer = await s.subagents.start(s.me, { run: main.id as RunId, key: 'one', title: 'Part', task: 'Make slides' })
    assert.ok(answer.ok)
    const sub = (await s.claim(s.token, [main.id])).find(one => one.id === answer.subagent.run)!
    await s.use(sub, 'read_chat', { chat: 'chat-budget00' })
    await makes(s, sub, 'deck.html', '700', { token: s.token, isDraft: true })
    await s.end(main, 'They work on it.')
    assert.equal((await s.report(sub, [{ type: 'started' }, ENDS[end]])).status, 200)
    const turn = await s.begin('ses-main0000', 'Mail go', { issueId: 'OUT-1', quoted: [[0, 4]] })
    assert.deepEqual([turn.mode, turn.web, turn.inputs?.map(({ path }) => path)], ['outside', false, ['A1/deck.html']])
  })
}

test('a waiting turn that is prepared again without one answer keeps the file of a stopped sub-agent, until its own source is private too', async () => {
  const s = await bench()
  for (const id of ['B', 'C']) await s.write('documents', id, page)
  await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null })
  const { main, subs, specs, turns, write } = await family(s, 3)
  await s.done(main)
  for (const spec of specs) await s.done(spec, { text: 'Nothing yet.' })
  const reads = async (i: number, id: string) => s.works((await s.runs.start(s.me, { sessionId: subs[i]!.session, requestId: `read-${i}`, message: 'Read', startedBy: s.me, sources: [id] })).id)
  const drawn = await reads(0, 'B')
  await makes(s, drawn, 'deck.html', 'PRICE', { isDraft: true })
  await s.report(drawn, [ENDS.stopped])
  await s.done(await reads(1, 'C'), { text: 'RESULT' })
  await s.report(await reads(2, 'B'), [ENDS.stopped])
  const { id } = await write('Use it')
  const hide = (document: string) => s.write('documents', document, { ...page, issue: 'SECRET' })
  await hide('C')
  assert.deepEqual(await s.poll(s.desk), [], 'it is prepared again first')
  const { prompt } = (await turns()).at(-1)!
  assert.deepEqual([(await s.run(id)).inputs.map(({ path }) => path), prompt.includes('RESULT')], [['A1/deck.html'], false])
  assert.doesNotMatch(prompt, /hold text from someone else/)
  await hide('B')
  let spec: RunSpec | undefined
  for (let pass = 0; pass < 4 && !spec; pass++) {
    s.platform.clock.advance(60_000)
    spec = (await s.poll(s.desk)).find(one => one.id === id)
  }
  assert.ok(spec)
  assert.deepEqual(spec.inputs ?? [], [])
})
