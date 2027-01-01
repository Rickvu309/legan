import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { loseMemory } from '../runs/testing/turns.ts'
import { bench, type Bench } from './testing/bench.ts'
import { makes } from './testing/makes.ts'
import { family } from './testing/turns.ts'

const page = (id: string) => ({ title: `Document ${id}`, blocks: [{ id: `${id}-1`, type: 'paragraph', text: 'Own' }] })
const CLOSED = /Its words came from a document or an issue that this chat may no longer read/

const LEFT_OUT = /An answer of a sub-agent is left out here, because this chat may no longer read what it came from\./

const HOW = {
  document: { asks: { sources: ['B'] }, close: async (s: Bench) => { await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null }); await s.write('documents', 'B', { ...page('B'), issue: 'SECRET' }) } },
  issue: { asks: { issueId: 'ISS' }, close: (s: Bench) => s.write('issues', 'ISS', { title: 'An issue', description: 'Own', project: null, importedPrivate: true }) },
}

async function answersFrom(how: keyof typeof HOW) {
  const s = await bench()
  await s.write('documents', 'B', page('B'))
  await s.write('issues', 'ISS', { title: 'An issue', description: 'Own', project: null })
  const f = await family(s, 1)
  await s.done(f.main)
  await s.done(f.specs[0]!, { text: 'Nothing yet.' })
  await s.drain()
  await s.done(await s.works((await f.wakes())[0]!.id))
  await s.drain()
  const sub = f.subs[0]!.session
  const own = await s.runs.start(s.me, { sessionId: sub, requestId: 'read-b', message: 'Read B', startedBy: s.me, ...HOW[how].asks })
  const spec = await s.works(own.id)
  await s.done(spec, { text: 'The PRICE is 5000.', files: [await makes(s, spec, 'copy.md', 'PRICE 5000')] })
  const last = async () => {
    const run = (await f.turns()).at(-1)!
    return { ...run, inputs: (await s.run(run.id)).inputs.map(file => file.path) }
  }
  return { ...f, s, sub, last, close: () => HOW[how].close(s) }
}

for (const how of ['document', 'issue'] as const) {
  test(`an answer from an ${how === 'issue' ? 'issue' : 'own document'} that became private: a message of the person brings no words and no file, and says why`, async () => {
    const { s, write, last, close } = await answersFrom(how)
    await close()
    await write()
    const turn = await last()
    assert.doesNotMatch(turn.prompt, /PRICE/)
    assert.match(turn.prompt, CLOSED)
    assert.deepEqual(turn.inputs, [])
    assert.match(turn.note ?? '', LEFT_OUT)
    await s.done(await s.works(turn.id))
    await write('And now?')
    assert.doesNotMatch((await last()).prompt, /PRICE/)
    assert.doesNotMatch((await last()).note ?? '', LEFT_OUT)
  })

  test(`what a queued turn holds from such an ${how} is taken out before a computer gets it`, async () => {
    const { s, write, last, close } = await answersFrom(how)
    await write()
    const before = await last()
    assert.match(before.prompt, /The PRICE is 5000/)
    assert.deepEqual(before.inputs, ['A1/copy.md'])
    await close()
    let spec: RunSpec | undefined
    for (let pass = 0; pass < 4 && !spec; pass++) {
      s.platform.clock.advance(60_000)
      spec = (await s.poll(s.desk)).find(({ id }) => id === before.id)
    }
    assert.ok(spec)
    assert.doesNotMatch(JSON.stringify(spec), /PRICE|copy\.md/)
    assert.match(spec.prompt, CLOSED)
  })

  test(`a turn that had such words is closed with them, and the chat starts afresh without them`, async () => {
    const { s, write, last, close } = await answersFrom(how)
    await write()
    await s.done(await s.works((await last()).id), { text: 'So the PRICE is 5000.' })
    await close()
    await write('And now?')
    const turn = await last()
    assert.doesNotMatch(turn.prompt, /PRICE/)
    assert.match(turn.note ?? '', /started fresh here/)
  })
}

test('a wake-up brings no words from a document that became private before it, and the chat still goes on', async () => {
  const s = await bench()
  await s.write('documents', 'B', page('B'))
  const f = await family(s, 0, { sources: ['B'] })
  const sub = await s.started(f.main.id, { title: 'Read the PRICE', documents: ['B'] })
  const spec = await s.works(sub.run)
  await s.done(await s.works(f.main.id))
  const files = [await makes(s, spec, 'copy.md', 'PRICE 5000')]
  await HOW.document.close(s)
  await s.done(spec, { text: 'The PRICE is 5000.', files })
  await s.drain()
  const [wake] = await f.wakes()
  assert.ok(wake)
  assert.doesNotMatch(wake.prompt, /PRICE/)
  assert.match(wake.prompt, CLOSED)
  assert.deepEqual((await s.run(wake.id)).inputs, [])
})

test('a queued wake-up loses such words, its title and its files before a computer gets it', async () => {
  const s = await bench()
  await s.write('documents', 'B', page('B'))
  const f = await family(s, 0, { sources: ['B'] })
  const sub = await s.started(f.main.id, { title: 'Read the PRICE', documents: ['B'] })
  const spec = await s.works(sub.run)
  await s.done(await s.works(f.main.id))
  await s.done(spec, { text: 'The PRICE is 5000.', files: [await makes(s, spec, 'copy.md', 'PRICE 5000')] })
  await s.drain()
  const [wake] = await f.wakes()
  assert.match(wake!.prompt, /A1 “Read the PRICE” is done/)
  await HOW.document.close(s)
  let given: RunSpec | undefined
  for (let pass = 0; pass < 4 && !given; pass++) {
    s.platform.clock.advance(60_000)
    given = (await s.poll(s.desk)).find(({ id }) => id === wake!.id)
  }
  assert.ok(given)
  assert.doesNotMatch(JSON.stringify(given), /PRICE|copy\.md/)
  assert.match(given.prompt, /A1 is done\./)
})

test('the title of a sub-agent goes when the document it came from became private, also in a chat that lost its memory', async () => {
  const s = await bench()
  await s.write('documents', 'B', page('B'))
  const f = await family(s, 0, { sources: ['B'] })
  const sub = await s.started(f.main.id, { title: 'The PRICE of Mai' })
  const spec = await s.works(sub.run)
  await s.done(await s.works(f.main.id))
  await s.done(spec)
  await s.drain()
  await s.done(await s.works((await f.wakes())[0]!.id))
  await HOW.document.close(s)
  await loseMemory(s.platform.db)
  await f.write()
  assert.doesNotMatch((await f.turns()).at(-1)!.prompt, /PRICE/)
})

test('a chat that lost its memory is told only of the answers that it may still read', async () => {
  const s = await bench()
  await s.write('documents', 'B', page('B'))
  const f = await family(s, 2)
  await s.done(f.main)
  await s.done(f.specs[1]!, { text: 'Two.' })
  await s.report(f.specs[0]!, [{ type: 'stopped' }])
  const own = await s.runs.start(s.me, { sessionId: f.subs[0]!.session, requestId: 'read-b', message: 'Read B', startedBy: s.me, sources: ['B'] })
  await s.done(await s.works(own.id), { text: 'The PRICE is 5000.' })
  await s.drain()
  await s.done(await s.works((await f.wakes())[0]!.id))
  await HOW.document.close(s)
  await loseMemory(s.platform.db)
  await f.write()
  const { prompt } = (await f.turns()).at(-1)!
  assert.match(prompt, /You already had the answers[\s\S]*- A2/)
  assert.doesNotMatch(prompt, /- A1/)
})

for (const how of ['document', 'issue'] as const) test(`the title of a sub-agent that was started from an ${how} is in no answer of the tools once that is private, and the sub-agent can still be used`, async () => {
  const s = await bench()
  await s.write('documents', 'B', page('B'))
  await s.write('issues', 'ISS', { title: 'An issue', description: 'Own', project: null })
  const old = await s.main(HOW[how].asks)
  await s.done(await s.works((await s.started(old.id, { title: 'PRICE 5000' })).run))
  const said = async (name: string, args: object = {}) => {
    const res = await s.app.request(old.tools!.path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${old.tools!.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    return (await res.json() as { result: { content: { text: string }[] } }).result.content[0]!.text
  }
  const asked = [['check_subagents', {}], ['read_chat', { chat: 'A7' }], ['stop_subagent', { chat: 'A7' }], ['stop_subagent', { chat: 'A1' }]] as const
  for (const [name, args] of asked) assert.match(await said(name, args), /A1 “PRICE 5000”/, name)
  await HOW[how].close(s)
  for (const [name, args] of [...asked, ['read_chat', { chat: 'A1' }], ['message_chat', { messages: [{ chat: 'A1', message: 'Go on' }] }]] as const) {
    const text = await said(name, args)
    assert.match(text, /A1|chat-/, name)
    assert.doesNotMatch(text, /PRICE/, name)
  }
  assert.match(await said('check_subagents'), /^A1: (waits|works)/)
})

test('Legan’s own turn leaves out a title that came from a document which is private now', async () => {
  const s = await bench()
  await s.write('documents', 'B', page('B'))
  const f = await family(s, 1, HOW.document.asks)
  await s.done(f.main)
  await s.done(f.specs[0]!, { text: 'One.' })
  await HOW.document.close(s)
  await s.drain()
  await f.write()
  const { prompt } = (await f.turns()).at(-1)!
  assert.match(prompt, /A1 is done\./)
  assert.doesNotMatch(prompt, /Part 1/)
})

test('a chat on the page of a document keeps the titles it wrote from that document', async () => {
  const s = await bench()
  await s.write('documents', 'B', page('B'))
  const main = await s.main({ documentId: 'B' })
  await s.started(main.id, { title: 'Part 1' })
  await HOW.document.close(s)
  assert.deepEqual((await s.subagents.list(s.me, main.id as RunId)).map(one => one.title), ['Part 1'])
})
