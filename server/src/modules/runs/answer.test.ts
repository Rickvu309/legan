import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunFile, StartInput } from './index.ts'
import { newAccount } from './testing/setup.ts'
import { bench } from './testing/router.ts'

const KINDS: Record<'message' | 'document' | 'factory_chat', Partial<StartInput>> = { message: { kind: 'message', issueId: 'iss-1' }, document: { documentId: 'doc-1' }, factory_chat: { factory: { record: null } } }

async function waiting(input: Partial<StartInput>) {
  const base = await bench()
  const s = { ...base, accountId: base.person.accountId }
  const desk = await s.computer('Desk')
  const asked = await s.start({ sessionId: 'talk', ...input })
  const [spec] = await s.claim(desk)
  await s.finish(desk, asked.id, spec!.leaseToken, { type: 'question', text: 'Which floor?' })
  const file = async (name: string, accountId = s.accountId): Promise<RunFile> => ({ fileId: (await s.files.put(accountId, { name, body: new TextEncoder().encode(name), source: 'channel' })).id, path: `inputs/${name}` })
  return { ...s, desk, asked, file }
}

for (const [kind, input] of Object.entries(KINDS)) test(`${kind}: files with an answer reach the work, which goes on as the same kind of work`, async () => {
  const s = await waiting(input)
  const inputs = [await s.file('lease.txt'), await s.file('plan.txt')]
  const run = await s.runs.answer(s.accountId, s.asked.id, { startedBy: s.accountId, text: 'See the lease', inputs })
  assert.equal(run.choice?.kind, kind)
  assert.deepEqual([run.sessionId, run.agent, run.issueId, run.documentId, run.factory], [s.asked.sessionId, s.asked.agent, s.asked.issueId, s.asked.documentId, s.asked.factory])
  const [spec] = await s.claim(s.desk)
  assert.equal(spec?.id, run.id)
  assert.deepEqual(spec?.inputs.map(given => given.path), ['inputs/lease.txt', 'inputs/plan.txt'])
})

test('an answer takes only files of its own workspace, and nothing when a newer run has started', async () => {
  const s = await waiting(KINDS.message)
  const theirs = await s.file('theirs.txt', newAccount())
  await assert.rejects(s.runs.answer(s.accountId, s.asked.id, { startedBy: s.accountId, text: 'This', inputs: [theirs] }), { code: 'file_not_found' })
  assert.equal((await s.runs.get(s.accountId, s.asked.id))?.state, 'waiting_input')
  assert.deepEqual(await s.claim(s.desk), [])
  const mine = await s.file('lease.txt')
  const newer = await s.start({ sessionId: 'talk', ...KINDS.message })
  const [spec] = await s.claim(s.desk)
  await s.finish(s.desk, newer.id, spec!.leaseToken)
  await assert.rejects(s.runs.answer(s.accountId, s.asked.id, { startedBy: s.accountId, text: 'This', inputs: [mine] }), { code: 'run_superseded' })
  assert.deepEqual(await s.claim(s.desk), [])
})

test('files sent with an answer from the app reach the work, a repeat of the answer changes nothing, and one without files is taken as before', async () => {
  const s = await waiting({})
  const path = `/api/runs/${s.asked.id}/answer`
  const [lease, plan] = [await s.file('lease.txt'), await s.file('plan.txt')]
  const files = [{ fileId: lease.fileId }]
  const first = await s.post(path, { requestId: 'one', text: 'See the lease', files })
  assert.equal(first.status, 200)
  const again = await s.post(path, { requestId: 'one', text: 'See the plan', files: [{ fileId: plan.fileId }], sources: ['doc-1'] })
  assert.deepEqual([again.status, again.body.run.id, again.body.run.message, again.body.run.sources], [200, first.body.run.id, 'See the lease', []])
  const specs = await s.claim(s.desk)
  assert.deepEqual(specs.map(spec => [spec.id, spec.inputs.map(given => given.path)]), [[first.body.run.id, ['inputs/lease.txt']]])

  const older = await waiting({})
  const plain = await older.post(`/api/runs/${older.asked.id}/answer`, { text: 'The third' })
  assert.deepEqual([plain.status, plain.body.run.message, plain.body.run.inputs, plain.body.run.sources], [200, 'The third', [], []])
})

for (const [whose, isOwn] of [['this chat', true], ['another chat', false]] as const) test(`an answer from the app with a file and words quoted from ${whose} brings the file and the words to the work, ${isOwn ? 'as Legan’s own words' : 'marked as text from elsewhere'}`, async () => {
  const s = await waiting({})
  const lease = await s.file('lease.txt')
  const wrote = isOwn ? s.asked : await s.start({ sessionId: 'elsewhere' })
  const [quoted, own] = ['> **Which floor?**', 'The one in the lease']
  const sent = await s.post(`/api/runs/${s.asked.id}/answer`, { text: `${quoted}\n\n${own}`, quote: { run: wrote.id }, files: [{ fileId: lease.fileId }] })
  assert.equal(sent.status, 200)
  const spec = (await s.claim(s.desk)).find(({ id }) => id === sent.body.run.id)
  assert.deepEqual(spec?.inputs.map(given => given.path), ['inputs/lease.txt'])
  const request = spec!.prompt.slice(spec!.prompt.lastIndexOf('\n\n---\n\n'))
  assert.match(request, isOwn ? /(?<!>>>)\n\n> \*\*Which floor\?\*\*\n\nThe one in the lease$/ : /<<<TEXT_FROM_OUTSIDE id="(\w+)">>>\n> \*\*Which floor\?\*\*\n<<<END_TEXT_FROM_OUTSIDE id="\1">>>\n\nThe one in the lease$/)
})

test('an answer from the app with a file that is gone or belongs to someone else is not taken, as a message is not', async () => {
  const s = await waiting({})
  const theirs = await s.file('theirs.txt', newAccount())
  for (const id of [theirs.fileId, `${theirs.fileId.slice(0, -4)}0000`]) {
    const answers = []
    for (const [path, body] of [[`/api/runs/${s.asked.id}/answer`, { text: 'This' }], ['/api/runs', { sessionId: 'talk', message: 'This' }]] as const) {
      const { status, body: { error } } = await s.post(path, { ...body, files: [{ fileId: id }] })
      answers.push([status, error?.code, error?.message])
    }
    assert.deepEqual(answers[0], [404, 'file_not_found', 'One of the files is gone. Attach it again.'])
    assert.deepEqual(answers[1], answers[0])
  }
  const many = Array.from({ length: 51 }, () => ({ fileId: theirs.fileId }))
  for (const more of [{ files: many }, { sources: many.map((_, i) => `doc-${i}`) }]) assert.equal((await s.post(`/api/runs/${s.asked.id}/answer`, { text: 'This', ...more })).status, 400)
  assert.equal((await s.run(s.asked.id)).state, 'waiting_input')
  assert.deepEqual(await s.claim(s.desk), [])
})
