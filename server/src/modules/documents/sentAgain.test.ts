import assert from 'node:assert/strict'
import { buffer } from 'node:stream/consumers'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import type { StartInput } from '../runs/index.ts'
import { BODY, p, setup, SLIDES } from './testing/documents.ts'

const EDIT = 'A line written in between'
const slide = (title: string) => ({ layout: 'section', title })
const KINDS = {
  report: {
    file: 'report.md',
    data: { kind: 'document', body: BODY },
    edited: { body: [...BODY, p('b3', EDIT)] },
    result: (text: string) => `${text}\nThe agent’s line.\n`,
  },
  slides: {
    file: 'deck.json',
    data: { kind: 'deck', slides: SLIDES },
    edited: { slides: [...SLIDES, { id: 's2', ...slide(EDIT), body: '', notes: '', source: '' }] },
    result: (text: string) => JSON.stringify({ slides: [...(JSON.parse(text) as { slides: object[] }).slides, slide('The agent’s line.')] }),
  },
}

async function refusedOnce(data: object) {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const { accountId } = browser
  await s.newDocument(browser, 'doc-1', { title: 'Memo', ...data })
  const runner = s.runner(await s.pair(accountId))
  await runner.poll()
  const first = await s.runs.start(accountId, { sessionId: 'talk', message: 'Hello', startedBy: accountId })
  const input = { requestId: 'again', sessionId: 'talk', documentId: 'doc-1', message: 'Change it', startedBy: accountId } satisfies StartInput
  await assert.rejects(s.runs.start(accountId, input), { code: 'session_busy' })
  await s.runs.stop(accountId, first.id)
  return { ...s, browser, accountId, runner, input }
}

for (const [name, { file, data, edited, result }] of Object.entries(KINDS)) test(`${name}: a request sent again works on the newest text, and an edit made in between stays`, async () => {
  const s = await refusedOnce(data)
  const { rev } = await s.doc(s.accountId, 'doc-1')
  const [saved] = await s.sync(s.browser, [{ mutationId: 'edit', collection: 'documents', id: 'doc-1', op: 'patch', baseRev: rev, data: edited }])
  assert.equal(saved?.status, 'applied')
  await s.runs.start(s.accountId, s.input)
  const spec = await s.runner.claim()
  const text = await s.runner.input(spec, file)
  assert.ok(text.includes(EDIT), 'the agent gets the edit')
  await s.runner.finish(spec, { [file]: result(text) })
  const after = JSON.stringify((await s.doc(s.accountId, 'doc-1')).data)
  assert.deepEqual([after.includes(EDIT), after.includes('The agent’s line.')], [true, true])
})

for (const [name, { file, data }] of Object.entries(KINDS)) test(`${name}: a request sent again without an edit starts one piece of work with one file`, async () => {
  const s = await refusedOnce(data)
  const run = await s.runs.start(s.accountId, s.input)
  assert.equal((await s.runs.start(s.accountId, s.input)).id, run.id)
  const commands = await s.runner.poll()
  assert.deepEqual(commands.flatMap(command => (command.type === 'run' ? [command.run.id] : [])), [run.id])
  assert.deepEqual(run.inputs.map(({ path }) => path), [file])
  assert.equal((await s.runs.get(s.accountId, run.id))?.inputs[0]?.fileId, run.inputs[0]?.fileId)
  assert.ok(await s.files.open(s.accountId, run.inputs[0]!.fileId).then(opened => opened && buffer(opened.stream)))
})
