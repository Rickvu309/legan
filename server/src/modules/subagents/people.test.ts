import assert from 'node:assert/strict'
import { test } from 'node:test'
import { membersFor } from '../identity/testing/members.ts'
import { testSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { markRun } from '../runs/testing/chosen.ts'
import { loseMemory } from '../runs/testing/turns.ts'
import { bench, type Bench } from './testing/bench.ts'
import { makes } from './testing/makes.ts'
import { family } from './testing/turns.ts'

const CLOSED = /Its words came from a document or an issue that this chat may no longer read/

async function shared() {
  const s = await bench()
  const other = await testSignIn(s.app, s.platform)
  const named = await s.app.request('/api/auth/workspace', { method: 'POST', headers: { ...s.person.headers, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(named.status, 201)
  const members = membersFor(s.platform.db, s.me)
  await members.allowSeveral()
  await members.join(other.accountId, 'Member')
  const put = (visibility: 'Workspace' | 'Restricted') => s.write('documents', 'THEIRS', { title: 'The PRICE list', blocks: [{ id: 'b1', type: 'paragraph', text: 'Own' }], owner: other.accountId, visibility, draft: false, access: [] })
  await put('Workspace')
  const f = await family(s, 2)
  await s.done(f.main)
  const read = async (more: string[] = []) => {
    const own = await s.runs.start(s.me, { sessionId: f.subs[0]!.session, requestId: 'read', message: 'Read it', startedBy: s.me, sources: ['THEIRS', ...more] })
    const spec = await s.works(own.id)
    await s.done(spec, { text: 'The PRICE is 5000.', files: [await makes(s, spec, 'copy.md', 'PRICE 5000')] })
  }
  return { ...f, s, other: other.accountId, read, restrict: () => put('Restricted') }
}

async function taken(s: Bench, run: string): Promise<RunSpec> {
  for (let pass = 0; pass < 4; pass++) {
    s.platform.clock.advance(60_000)
    const spec = (await s.poll(s.desk)).find(({ id }) => id === run)
    if (spec) return spec
  }
  throw new Error('No computer got it.')
}

test('an answer from a document of another person comes while the document is open to the person who asks', async () => {
  const { s, specs, read, wakes } = await shared()
  await s.done(specs[0]!, { text: 'Nothing yet.' })
  await read()
  await s.done(specs[1]!, { text: 'Two.' })
  await s.drain()
  const [wake] = await wakes()
  assert.match(wake!.prompt, /The PRICE is 5000/)
  assert.match(wake!.prompt, /Two\./)
})

test('an answer from a document that the person can no longer open is left out before the turn starts, with its file, and the others come', async () => {
  const { s, specs, read, wakes, restrict } = await shared()
  await s.done(specs[0]!, { text: 'Nothing yet.' })
  await read()
  await restrict()
  await s.done(specs[1]!, { text: 'Two.' })
  await s.drain()
  const [wake] = await wakes()
  assert.doesNotMatch(wake!.prompt, /PRICE/)
  assert.match(wake!.prompt, CLOSED)
  assert.match(wake!.prompt, /Two\./)
  assert.deepEqual((await s.run(wake!.id)).inputs, [])
  assert.equal((await s.works(wake!.id)).id, wake!.id)
})

for (const by of ['Legan', 'the person'] as const) {
  test(`a turn of ${by} that waits goes on without what the person can no longer open`, async () => {
    const { s, specs, read, turns, write, restrict } = await shared()
    await s.done(specs[0]!, { text: 'Nothing yet.' })
    await read()
    await s.done(specs[1]!, { text: 'Two.' })
    if (by === 'Legan') await s.drain()
    else await write('What did they find?', { chosen: 'by the person in the app' })
    const waits = (await turns()).at(-1)!
    assert.match(waits.prompt, /The PRICE is 5000/)
    await restrict()
    const spec = await taken(s, waits.id)
    assert.doesNotMatch(JSON.stringify(spec), /PRICE|copy\.md/)
    assert.match(spec.prompt, CLOSED)
    assert.match(spec.prompt, /Two\./)
  })
}

test('the chat of an invited person doesn’t go on by itself', async () => {
  const { s, main, other, session, specs, wakes } = await shared()
  for (const { id } of [main, ...specs]) await markRun(s.platform.db, id, { startedBy: other })
  await s.platform.db.query('update subagents_starts set started_by = $1', [other])
  await s.done(specs[0]!)
  await s.done(specs[1]!)
  s.platform.clock.advance(60_000)
  await s.drain()
  assert.equal((await wakes()).length, 0)
  assert.deepEqual([(await s.subagents.waits(s.me, other, session))?.ready, (await s.subagents.waits(s.me, other, session))?.goesOn], [2, 'with_your_message'])
})

test('a computer that works on the turn gets no brought file after the person can no longer open its document', async () => {
  const { s, specs, read, wakes, restrict } = await shared()
  await s.done(specs[0]!, { text: 'Nothing yet.' })
  await read()
  await s.done(specs[1]!, { text: 'Two.' })
  await s.drain()
  const { id } = await s.works((await wakes())[0]!.id)
  const [copy] = (await s.run(id)).inputs
  assert.equal(copy!.path, 'A1/copy.md')
  const fetched = async () => (await s.app.request(`/api/runner/runs/${id}/inputs/${copy!.fileId}`, { headers: { authorization: `Bearer ${s.desk.token}` } })).status
  assert.equal(await fetched(), 200)
  await restrict()
  assert.equal(await fetched(), 404)
})

test('a document that the person attached stays when the answer of a sub-agent that read it too is left out', async () => {
  const { s, specs, read, turns, write, restrict } = await shared()
  await s.write('documents', 'MINE', { title: 'My plan', blocks: [{ id: 'b1', type: 'paragraph', text: 'Paint it GREEN' }], draft: false })
  await s.done(specs[0]!, { text: 'Nothing yet.' })
  await read(['MINE'])
  await s.done(specs[1]!, { text: 'Two.' })
  const { id } = await write('Use my plan', { chosen: 'by the person in the app', sources: ['MINE'] })
  assert.match((await turns()).at(-1)!.prompt, /The PRICE is 5000/)
  await restrict()
  const spec = await taken(s, id)
  assert.doesNotMatch(JSON.stringify(spec), /PRICE/)
  assert.match(JSON.stringify(spec), /My plan/)
})

async function twoAnswers() {
  const all = await shared()
  const { s, specs, subs, other } = all
  const put = (id: string, visibility: 'Workspace' | 'Restricted') => s.write('documents', id, { title: `The list ${id}`, blocks: [{ id: 'b1', type: 'paragraph', text: 'Own' }], owner: other, visibility, draft: false, access: [] })
  for (const id of ['FIRST', 'BOTH']) await put(id, 'Workspace')
  for (const [i, sources] of [['FIRST', 'BOTH'], ['BOTH']].entries()) {
    await s.done(specs[i]!, { text: 'Nothing yet.' })
    const run = await s.runs.start(s.me, { sessionId: subs[i]!.session, requestId: `read-${i}`, message: 'Read', startedBy: s.me, sources })
    const spec = await s.works(run.id)
    await s.done(spec, { text: `RESULT${i}`, files: [await makes(s, spec, `made${i}.md`)] })
  }
  return { ...all, put }
}

const hides = async (s: Bench, close: string, put: (id: string, visibility: 'Restricted') => Promise<void>) => {
  if (close === 'restricted') return put('BOTH', 'Restricted')
  if (close === 'deleted') return s.write('documents', 'BOTH', null)
  await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null })
  return s.write('documents', 'BOTH', { title: 'The list BOTH', blocks: [{ id: 'b1', type: 'paragraph', text: 'Own' }], issue: 'SECRET' })
}

for (const by of ['Legan', 'the person'] as const) for (const close of ['restricted', 'private', 'deleted']) {
  test(`two answers share a source, in a turn of ${by}: one goes, the other stays until its source is ${close} too`, async () => {
    const { s, turns, write, put } = await twoAnswers()
    if (by === 'Legan') await s.drain()
    else await write('Use it', { chosen: 'by the person in the app' })
    const { id } = (await turns()).at(-1)!
    await put('FIRST', 'Restricted')
    s.platform.clock.advance(60_000)
    assert.deepEqual(await s.poll(s.desk), [], 'it is prepared again first')
    const waits = (await turns()).at(-1)!
    assert.deepEqual([waits.prompt.includes('RESULT0'), waits.prompt.includes('RESULT1')], [false, true])
    await hides(s, close, put)
    const spec = await taken(s, id)
    assert.doesNotMatch(JSON.stringify(spec), /RESULT[01]|made[01]/)
  })
}

test('two answers share a source: when it is closed after the turn ran, the next turn of the chat repeats neither', async () => {
  for (const isClosed of [false, true]) {
    const { s, turns, write, put } = await twoAnswers()
    const chosen = { chosen: 'by the person in the app' } as const
    const { id } = await write('Use it', chosen)
    await put('FIRST', 'Restricted')
    await s.done(await taken(s, id), { text: 'So RESULT1.' })
    if (isClosed) await put('BOTH', 'Restricted')
    await loseMemory(s.platform.db)
    await write('And now?', chosen)
    assert.equal((await turns()).at(-1)!.prompt.includes('RESULT1'), !isClosed)
  }
})
