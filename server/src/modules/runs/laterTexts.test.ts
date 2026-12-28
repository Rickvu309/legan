import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RunSpec } from '../machines/index.ts'
import type { RunFile, StartInput } from './index.ts'
import { newAccount, setup } from './testing/setup.ts'

type Reading = 'read' | 'held' | 'fails'

const REPORT = readFileSync(new URL('./fixtures/report.docx', import.meta.url))
const READING = 'Reading files.'
const NO_FILES = 'The person gave you no files for this request.'
const COPIES = 'Each file ending in .txt next to a Word, PowerPoint, Excel or PDF file of the same name holds the text Legan read from it, with its page, slide or sheet row in brackets. Read that copy, not the original.'
const notRead = (...paths: string[]) => `Legan could not read the text of these files right now, so they have no text copy: ${paths.join(', ')}. Nothing is known to be wrong with them. Open them yourself.`

async function atOnce<T>(work: Promise<T>): Promise<T> {
  const answered = new AbortController()
  const over = sleep(5_000, undefined, { signal: answered.signal }).then(() => assert.fail('the request waits for its files'))
  over.catch(() => null)
  return Promise.race([work, over]).finally(() => answered.abort())
}

const headLines = (prompt: string | null | undefined) => (prompt ?? '').split('\n\n---\n\n')[0]?.split('\n') ?? []
const fileLines = (prompt: string | null | undefined) => {
  const lines = headLines(prompt)
  const rules = lines.findIndex(line => line.startsWith('If you need information'))
  assert.ok(rules >= 0, 'the prompt has its rules')
  return lines.slice(rules + 1)
}
const timesNamed = (prompt: string, line: string) => headLines(prompt).filter(one => one === line).length
const noted = (files: unknown) => (files as Record<string, unknown>[]).filter(file => 'project' in file).map(file => file['path'])
const pathsOf = (files: readonly { path: string }[] | undefined) => (files ?? []).map(({ path }) => path).toSorted()

async function begin(t: TestContext, { connected = true }: { connected?: boolean } = {}) {
  const s = await setup()
  const accountId = newAccount()
  const token = connected ? (await s.pair(accountId)).token : ''
  if (connected) await s.poll(token)
  const { promise: free, resolve: release } = Promise.withResolvers<void>()
  t.after(() => release())
  const opened = new Set<string>()
  const { open } = s.platform.files
  let next: Reading = 'read'
  t.mock.method(s.platform.files, 'open', (key: string) => {
    const reading = next
    opened.add(key.split('/').at(-1) ?? '')
    return Readable.from((async function* () {
      if (reading === 'held') await free
      if (reading === 'fails') throw new Error('The store is busy.')
      yield* open.call(s.platform.files, key)
    })(), { objectMode: false })
  })
  const file = async (name: string, reading: Reading = 'read', body: Uint8Array = REPORT): Promise<RunFile> => {
    next = reading
    const { id } = await s.files.put(accountId, { name, body, source: 'upload' })
    if (reading === 'held') {
      for (let tries = 0; !opened.has(id); tries++) {
        assert.ok(tries < 500, 'the file is not opened')
        await sleep(10)
      }
    } else assert.equal((await s.files.text(accountId, id))?.status, reading === 'read' ? 'ok' : 'waiting')
    next = 'read'
    return { fileId: id, path: `inputs/${name}` }
  }
  const write = async (collection: string, id: string, data: Record<string, unknown>, op: 'put' | 'patch' = 'put') => {
    const [result] = await s.records.mutate(accountId, 'browser', [{ mutationId: randomUUID(), collection, id, op, data }])
    assert.equal(result?.status, 'applied')
  }
  const project = (files: readonly (RunFile & { usedByLegan?: boolean })[]) =>
    write('projects', 'library', { name: 'Library', files: files.map(({ fileId, path, usedByLegan = true }) => ({ id: fileId, fileId, name: path.replace('inputs/', ''), usedByLegan })) })
  const send = (input: Partial<StartInput>) => atOnce(s.start(accountId, { sessionId: 'ses-files', ...input }))
  const take = async (): Promise<RunSpec> => {
    const [run] = await s.claim(token)
    assert.ok(run, 'nothing was taken')
    return run
  }
  const report = async (run: RunSpec, ...events: object[]) => {
    const listed = events.map((event, i) => ({ seq: i + 1, ...event }))
    assert.equal((await s.report(token, run.id, run.leaseToken, listed)).status, 200)
  }
  const end = (run: RunSpec, event: object) => report(run, { type: 'started', sessionId: 'agent-files' }, event)
  const stored = async (id: string) => {
    const { rows: [row] } = await s.platform.db.query<{ inputs: Record<string, unknown>[]; prompt: string; fresh_prompt: string | null }>('select inputs, prompt, fresh_prompt from runs_runs where id = $1', [id])
    assert.ok(row)
    return row
  }
  return { ...s, accountId, token, release, file, write, project, send, take, end, stored }
}

for (const way of ['message', 'answer', 'retry'] as const) test(`a ${way} is queued and shown while its file is being read`, { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const start = {
    message: async () => s.send({ inputs: [await s.file('lease.docx', 'held')] }),
    answer: async () => {
      const first = await s.send({})
      await s.end(await s.take(), { type: 'question', text: 'Which lease?' })
      return atOnce(s.runs.answer(s.accountId, first.id, { text: 'This one', inputs: [await s.file('lease.docx', 'held')] }))
    },
    retry: async () => {
      const first = await s.send({ inputs: [await s.file('lease.docx', 'held')] })
      await s.runs.stop(s.accountId, first.id)
      return atOnce(s.runs.rerun(s.accountId, first.id))
    },
  }
  const run = await start[way]()
  assert.deepEqual([run.state, run.queuedReason, run.queuedCause], ['queued', READING, null])
  assert.deepEqual(run.inputs.map(file => [file.path, file.text]), [['inputs/lease.docx', 'waiting']])
  const shown = await s.record(s.accountId, 'agentRuns', run.id)
  assert.deepEqual([shown?.['state'], shown?.['queuedReason'], shown?.['queuedCause'], shown?.['inputs']], ['queued', READING, null, run.inputs])
  const session = await s.record(s.accountId, 'agentSessions', 'ses-files')
  assert.ok(JSON.stringify(session?.['runs']).includes(run.id))
})

test('a request sent twice while its file is being read makes one run', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const input = { requestId: 'once', inputs: [await s.file('lease.docx', 'held')] }
  const first = await s.send(input)
  assert.equal((await s.send(input)).id, first.id)
  assert.equal((await s.platform.db.query('select id from runs_runs where account_id = $1', [s.accountId])).rowCount, 1)
})

test('a request that waits for a computer and for its files names the computer', { timeout: 30_000 }, async t => {
  const s = await begin(t, { connected: false })
  const run = await s.send({ inputs: [await s.file('lease.docx', 'held')] })
  assert.equal(run.queuedCause, 'no_computer')
  assert.ok(run.queuedReason)
  assert.notEqual(run.queuedReason, READING)
})

test('a request whose file needs no text copy does not wait for its text', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const run = await s.send({ inputs: [await s.file('orders.csv', 'held', Buffer.from('item,count\npaper,3\n'))] })
  assert.deepEqual([run.state, run.queuedReason], ['queued', null])
  const spec = await s.take()
  assert.deepEqual(pathsOf(spec.inputs), ['inputs/orders.csv'])
  assert.ok(!spec.prompt.includes('right now'))
})

test('a page that knows only waiting work can stop a request whose file is being read', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ inputs: [lease] })
  assert.equal((await s.record(s.accountId, 'agentRuns', run.id))?.['state'], 'queued')
  const stopped = await s.runs.stop(s.accountId, run.id)
  assert.deepEqual([stopped?.state, stopped?.queuedReason], ['stopped', null])
  s.release()
  assert.equal((await s.files.text(s.accountId, lease.fileId))?.status, 'ok')
  assert.deepEqual(await s.claim(s.token), [])
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'stopped')
})

test('a file whose first reading failed is named once, and Legan reads it again later', async t => {
  const s = await begin(t)
  const lease = await s.file('lease.docx', 'fails')
  const run = await s.send({ inputs: [lease] })
  assert.deepEqual(run.inputs.map(file => [file.path, file.text]), [['inputs/lease.docx', 'unread']])
  assert.equal(run.queuedReason, null)
  assert.equal(timesNamed((await s.take()).prompt, notRead('inputs/lease.docx')), 1)
  assert.equal((await s.files.meta(s.accountId, lease.fileId))?.text.status, 'waiting')
  s.platform.clock.advance(60_000)
  assert.equal((await s.files.text(s.accountId, lease.fileId))?.status, 'ok')
})

for (const change of ['removed', 'turned off'] as const) test(`trying again uses the files the project has now, without one that was ${change}`, async t => {
  const s = await begin(t)
  const [plan, old] = [await s.file('plan.docx'), await s.file('old.docx')]
  await s.project([plan, old])
  const first = await s.send({ projectId: 'library' })
  assert.deepEqual(pathsOf(first.inputs), ['inputs/old.docx', 'inputs/old.docx.txt', 'inputs/plan.docx', 'inputs/plan.docx.txt'])
  await s.end(await s.take(), { type: 'failed', error: 'Try again' })
  const added = await s.file('added.docx')
  await s.project(change === 'removed' ? [plan, added] : [plan, { ...old, usedByLegan: false }, added])
  const next = await s.runs.rerun(s.accountId, first.id)
  const now = ['inputs/added.docx', 'inputs/added.docx.txt', 'inputs/plan.docx', 'inputs/plan.docx.txt']
  assert.deepEqual(pathsOf(next.inputs), now)
  assert.deepEqual(pathsOf((await s.take()).inputs), now)
})

test('a file attached to the request stays when it is tried again after the project changed its files', async t => {
  const s = await begin(t)
  const [lease, old] = [await s.file('lease.docx'), await s.file('old.docx')]
  await s.project([lease, old])
  const first = await s.send({ projectId: 'library', inputs: [lease] })
  await s.end(await s.take(), { type: 'failed', error: 'Try again' })
  await s.project([])
  assert.deepEqual(pathsOf((await s.runs.rerun(s.accountId, first.id)).inputs), ['inputs/lease.docx', 'inputs/lease.docx.txt'])
})

test('a request without a note of where its files came from keeps all of them when it is tried again', async t => {
  const s = await begin(t)
  await s.project([await s.file('old.docx')])
  const first = await s.send({ projectId: 'library', inputs: [await s.file('lease.docx')] })
  await s.end(await s.take(), { type: 'failed', error: 'Try again' })
  await s.platform.db.query("update runs_runs set inputs = (select jsonb_agg(item - 'project') from jsonb_array_elements(inputs) item) where id = $1", [first.id])
  await s.project([])
  assert.deepEqual(pathsOf((await s.runs.rerun(s.accountId, first.id)).inputs), pathsOf(first.inputs))
})

test('a run notes which files came from its project, and neither the page nor the computer gets that note', async t => {
  const s = await begin(t)
  await s.project([await s.file('plan.docx')])
  const run = await s.send({ projectId: 'library', inputs: [await s.file('lease.docx')] })
  assert.deepEqual(noted((await s.stored(run.id)).inputs).toSorted(), ['inputs/plan.docx', 'inputs/plan.docx.txt'])
  const read = await s.runs.get(s.accountId, run.id)
  const record = await s.record(s.accountId, 'agentRuns', run.id)
  const spec = await s.take()
  for (const [place, files] of Object.entries({ answer: run.inputs, view: read?.inputs, record: record?.['inputs'], command: spec.inputs })) {
    assert.deepEqual(pathsOf(files as RunFile[]), ['inputs/lease.docx', 'inputs/lease.docx.txt', 'inputs/plan.docx', 'inputs/plan.docx.txt'], place)
    assert.deepEqual(noted(files), [], place)
  }
})

for (const taken of [false, true]) test(`a new message names an earlier file without a text copy after a stop ${taken ? 'during the work' : 'before the work began'}`, async t => {
  const s = await begin(t)
  const first = await s.send({ inputs: [await s.file('lease.docx', 'fails')] })
  const spec = taken ? await s.take() : null
  if (spec) await s.report(s.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-files' }])
  await s.runs.stop(s.accountId, first.id)
  if (spec) await s.report(s.token, spec.id, spec.leaseToken, [{ seq: 2, type: 'stopped' }])
  assert.equal((await s.runs.get(s.accountId, first.id))?.state, 'stopped')
  const run = await s.send({ message: 'Continue' })
  const next = await s.take()
  assert.deepEqual([next.id, next.resumeSessionId], [run.id, taken ? 'agent-files' : undefined])
  assert.equal(timesNamed(next.prompt, notRead('inputs/lease.docx')), 1)
  const { fresh_prompt: fresh } = await s.stored(run.id)
  if (fresh !== null) assert.equal(timesNamed(fresh, notRead('inputs/lease.docx')), 1)
})

for (const from of ['the message', 'the project'] as const) test(`the next message of a chat gets the text of a file from ${from} that was read since`, async t => {
  const s = await begin(t)
  const lease = await s.file('lease.docx', 'fails')
  if (from === 'the project') await s.project([lease])
  await s.send({ projectId: 'library', ...(from === 'the message' && { inputs: [lease] }) })
  await s.end(await s.take(), { type: 'done', text: 'Earlier reply', files: [] })
  s.platform.clock.advance(60_000)
  assert.equal((await s.files.text(s.accountId, lease.fileId))?.status, 'ok')
  await s.poll(s.token)
  await s.send({ projectId: 'library', message: 'Continue' })
  const { prompt, inputs } = await s.take()
  assert.ok(inputs.some(file => file.path === 'inputs/lease.docx.txt'))
  assert.equal(timesNamed(prompt, notRead('inputs/lease.docx')), 0)
})

test('an earlier file without a text copy is not named when the new message brings a file of the same name with its text', async t => {
  const s = await begin(t)
  const first = await s.send({ inputs: [await s.file('lease.docx', 'fails')] })
  await s.runs.stop(s.accountId, first.id)
  await s.send({ message: 'Use this one', inputs: [await s.file('lease.docx')] })
  const { prompt, inputs } = await s.take()
  assert.deepEqual(pathsOf(inputs), ['inputs/lease.docx', 'inputs/lease.docx.txt'])
  assert.ok(!prompt.includes('right now'))
})

test('a chat that starts afresh names no file of the part it leaves out', async t => {
  const s = await begin(t)
  await s.write('projects', 'p-1', { name: 'Project' })
  await s.write('issues', 'NOTE', { title: 'Budget notes', importedPrivate: true, project: 'p-1' })
  await s.write('documents', 'doc-a', { title: 'Cost table', issue: 'NOTE', body: [{ type: 'p', text: 'Draft total' }] })
  await s.send({ sources: ['doc-a'], inputs: [await s.file('lease.docx', 'fails')] })
  await s.end(await s.take(), { type: 'done', text: 'Earlier reply', files: [] })
  await s.write('issues', 'NOTE', { project: null }, 'patch')
  await s.send({ message: 'Continue' })
  const { prompt } = await s.take()
  assert.ok(!prompt.includes('Earlier reply'))
  assert.ok(!prompt.includes('lease.docx'))
})

test('a request without files keeps both of its prompts as they were', async t => {
  const s = await begin(t)
  const alone = await s.send({ sessionId: 'ses-alone' })
  assert.deepEqual(fileLines((await s.stored(alone.id)).prompt), [NO_FILES])
  await s.runs.stop(s.accountId, alone.id)
  await s.send({ inputs: [await s.file('lease.docx')] })
  await s.end(await s.take(), { type: 'done', text: 'Earlier reply', files: [] })
  const run = await s.send({ message: 'Continue' })
  const { prompt, fresh_prompt: fresh } = await s.stored(run.id)
  assert.deepEqual(fileLines(prompt), [])
  assert.deepEqual(fileLines(fresh), [NO_FILES, 'Files from earlier in this conversation are in this folder too: inputs/lease.docx, inputs/lease.docx.txt.', COPIES])
})
