import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'
import { own } from './testing/ownLine.ts'

const ALLOWED = ['outside', true]
const HELD = ['outside', false]
const HELD_BACK = /may use the web, so they are not here/
const mail = (title: string) => ({ title, description: 'Please read this', project: null, outside: true })

async function chat(more: object = {}) {
  const s = await bench()
  await s.write('issues', 'MAIL', mail('From a mail'))
  await s.write('issues', 'OTHER', mail('From another mail'))
  await s.write('documents', 'B', { title: 'Document B', blocks: [{ id: 'b-1', type: 'paragraph', text: 'Own' }] })
  const f = await family(s, 2, more)
  await s.done(f.specs[0]!, { text: 'Own words.' })
  await s.done(f.main)
  const session = async () => (await s.records.get<string>(s.me, 'agentSessions', f.session))?.data ?? {}
  const allow = async () => {
    const { status } = await s.app.request(`/api/runs/chats/${f.session}/web`, { method: 'POST', headers: s.person.headers, body: JSON.stringify({ requestId: randomUUID(), allowed: true }) })
    assert.equal(status, 200)
    s.platform.clock.advance(1_000)
  }
  const last = async () => {
    const turn = (await f.turns()).at(-1)!
    return { prompt: turn.prompt, reach: [turn.mode, turn.web] }
  }
  const says = async (message: string, extra: object = {}) => {
    const run = await f.write(message, extra)
    const turn = await last()
    await s.done(await s.works(run.id))
    return turn
  }
  const goesOn = async () => {
    const before = (await f.wakes()).length
    await s.drain()
    await s.drain()
    const wakes = await f.wakes()
    assert.equal(wakes.length, before + 1, 'the chat goes on by itself')
    const turn = await last()
    await s.done(await s.works(wakes.at(-1)!.id))
    return turn
  }
  const asksPart = async (about: object, text: string) => {
    const run = await s.runs.start(s.me, { sessionId: f.subs[0]!.session, requestId: randomUUID(), message: 'Read it', startedBy: s.me, pick: { agent: 'claude', chosen: true }, ...about })
    await s.done(await s.works(run.id), { text })
  }
  const mark = (id: string) => s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'documents', [id]))
  return { ...s, ...f, sessionNow: session, allow, last, says, goesOn, asksPart, mark }
}

const withMail = async () => {
  const s = await chat()
  assert.deepEqual((await s.says('Read the mail', { sources: ['MAIL'] })).reach, HELD)
  return s
}

const TEXTS = {
  'text from outside': { about: { issueId: 'OTHER' }, words: 'Words of the other mail.', isClean: false },
  'clean text': { about: { sources: ['B'] }, words: 'Words of B.', isClean: true },
}

for (const [name, { about, words, isClean }] of Object.entries(TEXTS)) for (const when of ['before', 'after'] as const) test(`${name} of a sub-agent, with the permission of the person given ${when} it`, async () => {
  const s = await withMail()
  if (when === 'before') await s.allow()
  await s.asksPart(about, words)
  const asked = await s.says('What did it say?')
  if (when === 'after') {
    assert.deepEqual(asked.reach, HELD)
    assert.ok(asked.prompt.includes(words))
    await s.allow()
  } else {
    assert.deepEqual(asked.reach, ALLOWED)
    assert.equal(asked.prompt.includes(words), isClean)
    assert.equal(HELD_BACK.test(asked.prompt), !isClean)
    assert.ok((await s.sessionNow())['web'], 'the permission stands while the text is held back')
    if (!isClean) {
      const alone = await s.goesOn()
      assert.deepEqual(alone.reach, HELD)
      assert.ok(alone.prompt.includes(words))
      assert.equal((await s.sessionNow())['web'], null)
      assert.deepEqual((await s.says('And now?')).reach, HELD)
      await s.allow()
    }
  }
  assert.deepEqual((await s.says('Go on')).reach, ALLOWED)
  assert.ok((await s.sessionNow())['web'])
})

test('a chat with a permission goes on by itself with clean text and keeps the web', async () => {
  const s = await withMail()
  await s.allow()
  await s.done(s.specs[1]!, { text: 'Own words too.' })
  const alone = await s.goesOn()
  assert.deepEqual(alone.reach, ALLOWED)
  assert.match(alone.prompt, /Own words too\./)
  assert.ok((await s.sessionNow())['web'])
})

test('clean text of a sub-agent that counts as from outside later ends the permission, and the person can allow the web again', async () => {
  const s = await withMail()
  await s.allow()
  await s.asksPart({ sources: ['B'] }, 'Words of B.')
  assert.deepEqual((await s.says('What did it say?')).reach, ALLOWED)
  await s.mark('B')
  assert.deepEqual((await s.says('And now?')).reach, HELD)
  assert.equal((await s.sessionNow())['web'], null)
  await s.allow()
  assert.deepEqual((await s.says('Go on')).reach, ALLOWED)
})

test('a turn that waits with clean text is written again without the web when that text counts as from outside by then', async () => {
  const s = await withMail()
  await s.allow()
  await s.asksPart({ sources: ['B'] }, 'Words of B.')
  const waiting = await s.write('What did it say?')
  assert.deepEqual((await s.last()).reach, ALLOWED)
  await s.mark('B')
  await s.poll(s.desk)
  const spec = await s.works(waiting.id)
  assert.deepEqual([spec.mode, spec.web], HELD)
  await s.done(spec)
  assert.deepEqual((await s.says('And now?')).reach, HELD)
  assert.equal((await s.sessionNow())['web'], null)
})

test('a chat about a document loses the web of that document with text from outside, says so, and has a permission of its own', async () => {
  const s = await chat({ documentId: 'B' })
  await s.mark('B')
  s.records.policy('documents', { owner: 'documents', reads: 'document' })
  await s.records.mutate<string>(s.me, 'server:documents', [{ mutationId: 'documents:web', collection: 'documents', id: 'B', op: 'patch', data: { web: { by: s.me, at: s.platform.clock.now().toISOString(), covers: ['B'] } } }])
  assert.deepEqual((await s.says('Look it up', { documentId: 'B' })).reach, ALLOWED)
  assert.equal((await s.sessionNow())['brought'], undefined)
  await s.asksPart({ issueId: 'OTHER' }, 'Words of the other mail.')
  assert.deepEqual((await s.says('What did it say?', { documentId: 'B' })).reach, ALLOWED)
  assert.deepEqual((await s.goesOn()).reach, HELD)
  assert.equal((await s.sessionNow())['brought'], true)
  assert.deepEqual((await s.says('And now?', { documentId: 'B' })).reach, HELD)
  await s.allow()
  assert.deepEqual((await s.says('Go on', { documentId: 'B' })).reach, ALLOWED)
})

async function changeIssue(s: Pick<Awaited<ReturnType<typeof bench>>, 'records' | 'me'>, id: string) {
  const issue = await s.records.get(s.me, 'issues', id)
  const [answer] = await s.records.mutate(s.me, 'browser', [{ mutationId: randomUUID(), collection: 'issues', id, op: 'patch', baseRev: issue!.rev, data: { title: 'New words' } }], { agent: { id: 'grant', name: 'Writer' } })
  assert.equal(answer?.status, 'applied')
}

test('a waiting message counts an agent edit to its source before it starts', async () => {
  const s = await own()
  await s.write('issues', 'PLAN', { title: 'Plan', project: null })
  await s.working()
  await s.waits('Read it', { sources: ['PLAN'] })
  await changeIssue(s, 'PLAN')
  await s.ends()
  const spec = await s.newest()
  assert.deepEqual([spec.mode, spec.web], HELD)
})

test('a chat counts new words of an agent on the issue its sub-agent read', async () => {
  const s = await withMail()
  await s.asksPart({ sources: ['OTHER'] }, 'Words from the plan.')
  assert.match((await s.says('What did it say?')).prompt, /Words from the plan/)
  await s.allow()
  await changeIssue(s, 'OTHER')
  assert.deepEqual((await s.says('And now?')).reach, HELD)
})
