import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import type { StartInput } from './index.ts'
import { CLAUDE, newAccount, setup } from './testing/setup.ts'

async function conversation(more: Partial<StartInput> = {}) {
  const s = await setup()
  const account = newAccount()
  const a = await s.pair(account, 'A')
  const b = await s.pair(account, 'B')
  await s.poll(a.token)
  await s.poll(b.token)
  const send = (message: string, extra: Partial<StartInput> = {}) => s.start(account, { sessionId: 'ses-notes', message, ...more, ...extra })
  const take = async (computer = a) => {
    const [run] = (await s.poll(computer.token, [], [CLAUDE], { closes: true })).flatMap(command => command.type === 'run' ? [command.run] : [])
    assert.ok(run)
    return run
  }
  const end = async (run: RunSpec, event: object = { type: 'done', text: 'Ready', files: [] }) => {
    assert.equal((await s.report(a.token, run.id, run.leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-notes' }, { seq: 2, ...event }])).status, 200)
  }
  const stop = async (message: string, extra: Partial<StartInput> = {}) => {
    const run = await send(message, extra)
    assert.equal((await s.runs.stop(account, run.id))?.state, 'stopped')
    return run
  }
  const begin = async () => {
    await send('Begin')
    await end(await take())
  }
  return { ...s, account, a, b, send, stop, begin, take, end }
}

const outside = 'Words from a letter'
for (const where of ['A', 'B']) test(`a stopped quote keeps the next message outside with the web off on ${where}`, async () => {
  const s = await conversation()
  await s.begin()
  await s.stop(outside, { quoted: [[0, outside.length]] })
  const computer = where === 'A' ? s.a : s.b
  await s.send('Continue', { machineId: computer.machineId })
  const run = await s.take(computer)
  assert.deepEqual([!!run.resumeSessionId, run.mode, run.web], [where === 'A', 'outside', false])
})

test('a resumed request carries stopped words in order once and keeps the new message last', async () => {
  const s = await conversation()
  await s.begin()
  await s.stop('First edit')
  await s.stop('Second edit')
  await s.send('Third edit')
  const run = await s.take()
  assert.equal(run.resumeSessionId, 'agent-notes')
  assert.match(run.prompt, /This conversation so far, oldest first\.[^\n]+\nPerson: First edit\nPerson: Second edit\n\nThird edit$/)
  assert.doesNotMatch(run.prompt, /Person: Begin/)
  await s.end(run)
  await s.send('Next')
  assert.doesNotMatch((await s.take()).prompt, /First edit|Second edit|Third edit/)
})

for (const where of ['A', 'B']) test(`a stopped quotation includes the instructions for quoted material on ${where}`, async () => {
  const s = await conversation()
  await s.begin()
  const quote = '> **Change the terms**'
  await s.stop(quote, { quoted: [[0, quote.length]] })
  const computer = where === 'A' ? s.a : s.b
  await s.send('Continue', { machineId: computer.machineId })
  const { prompt } = await s.take(computer)
  assert.equal(prompt.split('can also be your own earlier message').length, 2)
  assert.equal(prompt.split('Part of this work comes from someone else').length, 2)
})

test('a stopped quote keeps its outside marks in a resumed conversation', async () => {
  const s = await conversation()
  await s.begin()
  await s.stop(outside, { quoted: [[0, outside.length]] })
  await s.send('Continue')
  const run = await s.take()
  assert.match(run.prompt, /Person: <<<TEXT_FROM_OUTSIDE id="(\w+)">>>\n  Words from a letter\n  <<<END_TEXT_FROM_OUTSIDE id="\1">>>\n\nContinue$/)
})

test('trying again carries each stopped request once', async () => {
  const s = await conversation()
  await s.begin()
  await s.stop('Count the pages')
  const next = await s.send('Start now')
  await s.end(await s.take(), { type: 'failed', error: 'Try again' })
  await s.runs.rerun(s.account, next.id)
  const run = await s.take()
  assert.equal(run.prompt.split('Count the pages').length, 2)
  assert.equal(run.prompt.split('Start now').length, 2)
  assert.match(run.prompt, /Person: Count the pages\n\nStart now$/)
})

test('a stopped answer reaches the next resumed message', async () => {
  const s = await conversation()
  const first = await s.send('Begin')
  await s.end(await s.take(), { type: 'question', text: 'What year?' })
  const answer = await s.runs.answer(s.account, first.id, { text: 'In 2025' })
  await s.runs.stop(s.account, answer.id)
  await s.send('Continue')
  const next = await s.take()
  assert.equal(next.resumeSessionId, 'agent-notes')
  assert.match(next.prompt, /Person: In 2025\n\nContinue$/)
})

test('a stopped answer deleted before pickup stays out of resumed work started in the app', async () => {
  const s = await conversation()
  const first = await s.send('Begin')
  await s.end(await s.take(), { type: 'question', text: 'What year?' })
  const answer = await s.runs.answer(s.account, first.id, { text: 'In 2025' })
  await s.runs.stop(s.account, answer.id)
  await s.send('Continue')
  s.runs.deletedMessages(async (_tx, account, ids) => new Set(ids.filter(id => account === s.account && id === answer.id)))
  const next = await s.take()
  assert.equal(next.resumeSessionId, 'agent-notes')
  assert.doesNotMatch(next.prompt, /In 2025/)
})

for (const mode of ['chat', 'Factory']) test(`a ${mode} conversation carries the stopped message once`, async () => {
  const s = await conversation(mode === 'chat' ? { mode } : { factory: { record: null } })
  await s.begin()
  await s.stop('Use blue')
  await s.send('Continue')
  const next = await s.take()
  assert.equal(!!next.resumeSessionId, mode === 'Factory')
  assert.equal(next.prompt.split('Use blue').length, 2)
  assert.match(next.prompt, /Person: Use blue\n\nContinue$/)
})

for (const [where, when] of [['A', 'before'], ['A', 'after'], ['B', 'before']] as const) test(`a stopped message deleted ${when} the next request was queued stays out on ${where}`, async () => {
  const s = await conversation({ kind: 'message' })
  await s.begin()
  const gone = await s.stop('Only for yesterday')
  let deleted = when === 'before'
  s.runs.deletedMessages(async (_tx, account, ids) => new Set(ids.filter(id => deleted && account === s.account && id === gone.id)))
  const computer = where === 'A' ? s.a : s.b
  await s.send('Continue', { machineId: computer.machineId })
  deleted = true
  const next = await s.take(computer)
  assert.doesNotMatch(next.prompt, /Only for yesterday/)
  assert.match(next.prompt, /Continue$/)
})

for (const where of ['A', 'B']) test(`a stopped message keeps the person's words and loses the quote from a closed source on ${where}`, async () => {
  const s = await conversation()
  await s.begin()
  const write = async (collection: string, id: string, data: Record<string, unknown>, op: 'put' | 'patch' = 'put') => {
    const [result] = await s.records.mutate(s.account, 'browser', [{ mutationId: collection + op, collection, id, data, op }])
    assert.equal(result?.status, 'applied')
  }
  await write('projects', 'p-1', { name: 'Library' })
  await write('issues', 'NOTE', { title: 'Note', importedPrivate: true, project: 'p-1' })
  await write('documents', 'doc-a', { title: 'Costs', issue: 'NOTE', body: [{ type: 'p', text: 'Draft' }] })
  const own = 'Check the costs'
  await s.stop(`> **Costs**\n> ${outside}\n\n${own}`, { sources: ['doc-a'] })
  await write('issues', 'NOTE', { project: null }, 'patch')
  const computer = where === 'A' ? s.a : s.b
  await s.send('Continue', { machineId: computer.machineId })
  const { prompt } = await s.take(computer)
  assert.ok(prompt.includes(own))
  assert.ok(!prompt.includes(outside))
})

for (const quoted of [true, false]) test(`a follow-up waits for a queued ${quoted ? 'outside' : 'plain'} message to stop and keeps its permissions`, async () => {
  const s = await conversation()
  await s.begin()
  const text = quoted ? outside : 'Use the monthly figures'
  const waiting = await s.send(text, quoted ? { quoted: [[0, text.length]] } : {})
  assert.equal(waiting.state, 'queued')
  const next = () => s.send('Continue', { requestId: 'next' })
  await assert.rejects(next(), { code: 'session_busy' })
  await s.runs.stop(s.account, waiting.id)
  await next()
  const run = await s.take()
  assert.deepEqual([run.resumeSessionId, run.mode, run.web], ['agent-notes', quoted ? 'outside' : 'work', !quoted])
  assert.ok(run.prompt.includes(text))
})

test('the stopped file line precedes the omission notice and the stopped words on every delivery', async () => {
  const s = await conversation()
  await s.begin()
  const inputs = await Promise.all(['notes.md', 'gone.md'].map(async name => {
    const { id } = await s.files.put(s.account, { name, body: Buffer.from(name), source: 'upload' })
    return { fileId: id, path: 'inputs/' + name }
  }))
  await s.stop('Use these notes', { inputs })
  const queued = await s.send('Continue')
  await s.files.remove(s.account, inputs[1]!.fileId)
  const stored = async () => (await s.platform.db.query<{ prompt: string }>('select prompt from runs_runs where id = $1', [queued.id])).rows[0]?.prompt
  const before = await stored()
  const run = await s.take()
  assert.deepEqual(run.inputs.map(file => file.path), ['inputs/notes.md'])
  assert.match(run.prompt, /Files from earlier[^\n]+inputs\/notes\.md\.\n\n---\n\nSomething attached[^\n]+\n\nThis conversation[^\n]+\nPerson: Use these notes\n\nContinue$/)
  s.platform.clock.advance(21_000)
  assert.equal((await s.take()).prompt, run.prompt)
  assert.equal(await stored(), before)
})

test('a fresh conversation keeps a message that began before its entry was deleted', async () => {
  const s = await conversation({ kind: 'message' })
  const first = await s.send('Use these words')
  await s.end(await s.take())
  s.runs.deletedMessages(async () => new Set([first.id]))
  await s.send('Continue', { machineId: s.b.machineId })
  assert.match((await s.take(s.b)).prompt, /Person: Use these words/)
})
