import { fixtureMember, membersFor } from '../identity/testing/members.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import JSZip from 'jszip'
import { waitFor } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import { setPollHold, type RunSpec } from '../machines/index.ts'
import type { RunFile, StartInput } from './index.ts'
import { CLAUDE, closers, newAccount, setup, type Setup } from './testing/setup.ts'

type Server = Pick<Setup, 'platform' | 'poll'>
type Reading = 'read' | 'held' | 'fails'

const REPORT = readFileSync(new URL('./fixtures/report.docx', import.meta.url))
const READING = 'Reading files.'
const LOOK_MS = 1000
const LIMIT_MS = 10 * 60_000
const PAUSE_MS = 10_000
const OMITTED = 'Something attached to this work has since been deleted or closed to Legan, so it isn’t here. If your answer may depend on it, say so.'
const LEFT_OUT = 'Something attached to this work was deleted or is private now, so Legan worked without it.'
const LEASE = ['inputs/lease.docx', 'inputs/lease.docx.txt']
const MARKED = /<<<TEXT_FROM_OUTSIDE id="[a-f0-9]{16}">>>\n\s*([\s\S]*?)\n\s*<<<END_TEXT_FROM_OUTSIDE id="[a-f0-9]{16}">>>/g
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
const partLines = (prompt: string) => headLines(prompt).filter(line => /could not read a part of these files|kept only the start of the text/.test(line))
const talkOf = (prompt: string) => prompt.slice(prompt.indexOf('\n\n---\n\n')).replaceAll(/id="[a-f0-9]{16}"/g, 'id')
const markedIn = (prompt: string) => [...prompt.slice(prompt.indexOf('\n\n---\n\n')).matchAll(MARKED)].map(found => found[1])
const partlyRead = () => new JSZip().file('word/document.xml', '<w:document><w:body><w:p><w:t>first</w:t></w:p><w:p><w:t>words').generateAsync({ type: 'uint8array' })
const pathsOf = (files: readonly { path: string }[] | undefined) => (files ?? []).map(({ path }) => path).toSorted()

async function begin(t: TestContext, { connected = true }: { connected?: boolean } = {}) {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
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
  const file = async (name: string, reading: Reading = 'read', body: Uint8Array = REPORT, more: Partial<Parameters<typeof s.files.put>[1]> = {}): Promise<RunFile> => {
    next = reading
    const { id } = await s.files.put(accountId, { name, body, source: 'upload', ...more })
    if (reading === 'held') {
      for (let tries = 0; !opened.has(id); tries++) {
        assert.ok(tries < 500, 'the file is not opened')
        await sleep(10)
      }
    } else assert.equal((await s.files.text(accountId, id))?.status, reading === 'read' ? 'ok' : 'waiting')
    next = 'read'
    return { fileId: id, path: `inputs/${name}` }
  }
  const write = async (collection: string, id: string, data: Record<string, unknown> | null, op: 'put' | 'patch' = 'put') => {
    const [result] = await s.records.mutate(accountId, 'browser', [{ mutationId: randomUUID(), collection, id, ...(data ? { op, data } : { op: 'delete' as const }) }])
    assert.equal(result?.status, 'applied')
  }
  const project = (files: readonly (RunFile & { usedByLegan?: boolean })[]) =>
    write('projects', 'library', { name: 'Library', files: files.map(({ fileId, path, usedByLegan = true }) => ({ id: fileId, fileId, name: path.replace('inputs/', ''), usedByLegan })) })
  const send = (input: Partial<StartInput>) => atOnce(s.start(accountId, { sessionId: 'ses-files', ...input }))
  const claim = async (by = token, from: Server = s): Promise<RunSpec[]> =>
    (await from.poll(by, [], [CLAUDE], { closes: true })).flatMap(command => (command.type === 'run' ? [command.run] : []))
  const read = async (...files: RunFile[]) => {
    release()
    for (const { fileId } of files) assert.equal((await s.files.text(accountId, fileId))?.status, 'ok')
  }
  const look = async (by = token, from: Server = s) => {
    from.platform.clock.advance(LOOK_MS)
    assert.deepEqual(await claim(by, from), [])
  }
  const take = async (by = token, from: Server = s): Promise<RunSpec> => {
    const [run] = await claim(by, from)
    assert.ok(run, 'nothing was taken')
    return run
  }
  const report = async (run: RunSpec, ...events: object[]) => {
    const listed = events.map((event, i) => ({ seq: i + 1, ...event }))
    assert.equal((await s.report(token, run.id, run.leaseToken, listed)).status, 200)
  }
  const end = (run: RunSpec, event: object) => report(run, { type: 'started', sessionId: 'agent-files' }, event)
  const stored = async (id: string) => {
    const { rows: [row] } = await s.platform.db.query<{ inputs: Record<string, unknown>[]; prompt: string; fresh_prompt: string | null; n: string; mode: string; rev: number }>('select inputs, prompt, fresh_prompt, n, mode, rev from runs_runs where id = $1', [id])
    assert.ok(row)
    return row
  }
  return { ...s, accountId, token, release, file, write, project, send, claim, read, look, take, end, stored }
}

async function restarted(s: Awaited<ReturnType<typeof begin>>): Promise<Setup> {
  const earlier = closers.splice(0)
  const next = await setup({ database: s.platform.database, start: s.platform.clock.now() })
  closers.push(...earlier)
  return next
}

for (const way of ['message', 'answer', 'retry'] as const) test(`a ${way} is queued and shown while its file is being read`, { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const start = {
    message: async () => s.send({ inputs: [await s.file('lease.docx', 'held')] }),
    answer: async () => {
      const first = await s.send({})
      await s.end(await s.take(), { type: 'question', text: 'Which lease?' })
      return atOnce(s.runs.answer(s.accountId, first.id, { startedBy: s.accountId, text: 'This one', inputs: [await s.file('lease.docx', 'held')] }))
    },
    retry: async () => {
      const first = await s.send({ inputs: [await s.file('lease.docx', 'held')] })
      await s.runs.stop(s.accountId, first.id)
      return atOnce(s.runs.rerun(s.accountId, first.id, { startedBy: s.accountId }))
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
  assert.equal(run.queuedReason, READING)
  const shown = await s.record(s.accountId, 'agentRuns', run.id)
  assert.deepEqual([shown?.['state'], shown?.['queuedReason']], ['queued', READING])
  const stopped = await s.runs.stop(s.accountId, run.id)
  assert.deepEqual([stopped?.state, stopped?.queuedReason], ['stopped', null])
  s.release()
  assert.equal((await s.files.text(s.accountId, lease.fileId))?.status, 'ok')
  assert.deepEqual(await s.claim(s.token), [])
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'stopped')
})

test('a request stopped while its file is being read stays stopped on a server that starts later and reads the file', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ inputs: [lease] })
  await s.look()
  assert.equal((await s.runs.get(s.accountId, run.id))?.queuedReason, READING)
  assert.equal((await s.runs.stop(s.accountId, run.id))?.state, 'stopped')
  const before = await s.stored(run.id)
  const next = await restarted(s)
  await s.look(s.token, next)
  next.platform.clock.advance(61_000)
  t.mock.method(next.platform.files, 'open', () => Readable.from([REPORT], { objectMode: false }))
  assert.equal((await next.files.text(s.accountId, lease.fileId))?.status, 'ok')
  for (let looks = 0; looks < 3; looks++) await s.look(s.token, next)
  assert.equal((await next.runs.get(s.accountId, run.id))?.state, 'stopped')
  assert.deepEqual(await s.stored(run.id), before)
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
  const next = await s.runs.rerun(s.accountId, first.id, { startedBy: s.accountId })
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
  assert.deepEqual(pathsOf((await s.runs.rerun(s.accountId, first.id, { startedBy: s.accountId })).inputs), ['inputs/lease.docx', 'inputs/lease.docx.txt'])
})

test('a request without a note of where its files came from keeps all of them when it is tried again', async t => {
  const s = await begin(t)
  await s.project([await s.file('old.docx')])
  const first = await s.send({ projectId: 'library', inputs: [await s.file('lease.docx')] })
  await s.end(await s.take(), { type: 'failed', error: 'Try again' })
  await s.platform.db.query("update runs_runs set inputs = (select jsonb_agg(item - 'project') from jsonb_array_elements(inputs) item) where id = $1", [first.id])
  await s.project([])
  assert.deepEqual(pathsOf((await s.runs.rerun(s.accountId, first.id, { startedBy: s.accountId })).inputs), pathsOf(first.inputs))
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

test('a run appears before its files finish and the first computer gets their texts together', { timeout: 30_000 }, async t => {
  const s = await begin(t, { connected: false })
  const [lease, plan] = [await s.file('lease.docx', 'held'), await s.file('plan.docx')]
  const run = await s.send({ inputs: [lease, plan] })
  assert.equal(run.state, 'queued')
  const { token } = await s.pair(s.accountId)
  await s.look(token)
  await s.read(lease)
  await s.look(token)
  const spec = await s.take(token)
  assert.equal(spec.id, run.id)
  assert.deepEqual(pathsOf(spec.inputs), [...LEASE, 'inputs/plan.docx', 'inputs/plan.docx.txt'])
  assert.equal(timesNamed(spec.prompt, COPIES), 1)
  assert.ok(!spec.prompt.includes('right now'))
  assert.deepEqual((await s.runs.get(s.accountId, run.id))?.inputs.map(file => [file.path, file.text]), [['inputs/lease.docx', 'ok'], ['inputs/plan.docx', 'ok'], ['inputs/plan.docx.txt', undefined], ['inputs/lease.docx.txt', undefined]])
})

test('a request whose file is read after it was sent goes out with the text copy', async t => {
  const s = await begin(t)
  const lease = await s.file('lease.docx', 'fails')
  await s.send({ inputs: [lease] })
  s.platform.clock.advance(60_000)
  await s.read(lease)
  await s.look()
  const { prompt, inputs } = await s.take()
  assert.deepEqual(pathsOf(inputs), LEASE)
  assert.ok(!prompt.includes('right now'))
})

test('a computer that was offered a request before its files were read is offered it again with their texts', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const run = await s.send({})
  const first = await s.take()
  const lease = await s.file('lease.docx', 'held')
  await s.platform.db.query('update runs_runs set inputs = $2 where id = $1', [run.id, JSON.stringify([{ ...lease, text: 'waiting' }])])
  s.platform.clock.advance(30_000)
  assert.deepEqual(await s.claim(), [])
  const waits = await s.runs.get(s.accountId, run.id)
  assert.deepEqual([waits?.state, waits?.queuedReason], ['queued', READING])
  await s.read(lease)
  await s.look()
  const again = await s.take()
  assert.equal(again.id, first.id)
  assert.notEqual(again.leaseToken, first.leaseToken)
  assert.deepEqual(pathsOf(again.inputs), LEASE)
})

test('two computers that ask together get one run between them after its file is read', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const { token: other } = await s.pair(s.accountId, 'Desk')
  await s.poll(other)
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ inputs: [lease] })
  const both = async () => (await Promise.all([s.claim(), s.claim(other)])).flat()
  assert.deepEqual(await both(), [])
  await s.read(lease)
  s.platform.clock.advance(LOOK_MS)
  const taken: RunSpec[] = []
  for (let round = 0; round < 3; round++) taken.push(...await both())
  assert.deepEqual(taken.map(spec => spec.id), [run.id])
  assert.deepEqual(pathsOf(taken[0]?.inputs), LEASE)
})

test('a request stopped while its text copies are made stays stopped', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ inputs: [lease] })
  const before = await s.stored(run.id)
  await s.read(lease)
  const { put } = s.files
  const copies = t.mock.method(s.files, 'put', async (...given: Parameters<typeof put>) => {
    await s.runs.stop(s.accountId, run.id)
    return put(...given)
  })
  await s.look()
  assert.equal(copies.mock.callCount(), 1)
  s.platform.clock.advance(PAUSE_MS)
  assert.deepEqual(await s.claim(), [])
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'stopped')
  const { inputs, prompt } = await s.stored(run.id)
  assert.deepEqual([inputs, prompt], [before.inputs, before.prompt])
})

for (const when of ['while its file is being read', 'after its file is read'] as const) test(`a request goes out with the text copy when the server restarts ${when}`, { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ inputs: [lease] })
  await s.look()
  if (when === 'after its file is read') await s.read(lease)
  const next = await restarted(s)
  if (when === 'while its file is being read') {
    await s.look(s.token, next)
    next.platform.clock.advance(61_000)
    t.mock.method(next.platform.files, 'open', () => Readable.from([REPORT], { objectMode: false }))
    assert.equal((await next.files.text(s.accountId, lease.fileId))?.status, 'ok')
  }
  await s.look(s.token, next)
  const spec = await s.take(s.token, next)
  assert.equal(spec.id, run.id)
  assert.deepEqual(pathsOf(spec.inputs), LEASE)
})

test('a request that an older server queued while its file was being read goes out with the text copy, and keeps its other files', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const [plan, lease] = [await s.file('plan.docx'), await s.file('lease.docx', 'held')]
  await s.project([plan])
  const run = await s.send({ projectId: 'library', inputs: [lease] })
  const rows = (await s.stored(run.id)).inputs
  const older = rows.map(({ fileId, path, sha256, size, text }) => ({ path, size, ...(text !== undefined && { text }), fileId, sha256 }))
  assert.deepEqual(older.map(file => Object.keys(file)), [['path', 'size', 'text', 'fileId', 'sha256'], ['path', 'size', 'text', 'fileId', 'sha256'], ['path', 'size', 'fileId', 'sha256']])
  assert.deepEqual(older.map(({ path, text }) => [path, text]), [['inputs/lease.docx', 'waiting'], ['inputs/plan.docx', 'ok'], ['inputs/plan.docx.txt', undefined]])
  await s.platform.db.query('update runs_runs set inputs = $2 where id = $1', [run.id, JSON.stringify(older)])
  await s.project([])
  const next = await restarted(s)
  assert.equal((await next.runs.get(s.accountId, run.id))?.queuedReason, READING)
  await s.look(s.token, next)
  next.platform.clock.advance(61_000)
  t.mock.method(next.platform.files, 'open', () => Readable.from([REPORT], { objectMode: false }))
  assert.equal((await next.files.text(s.accountId, lease.fileId))?.status, 'ok')
  await s.look(s.token, next)
  const spec = await s.take(s.token, next)
  assert.equal(spec.id, run.id)
  assert.deepEqual(pathsOf(spec.inputs), [...LEASE, 'inputs/plan.docx', 'inputs/plan.docx.txt'])
  assert.ok(!spec.prompt.includes('right now'))
})

test('five ready requests pass one whose file is being read, and it keeps its place before later ones', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const lease = await s.file('lease.docx', 'held')
  const waits = await s.send({ inputs: [lease] })
  const { n } = await s.stored(waits.id)
  const ready = []
  for (let i = 1; i <= 5; i++) ready.push((await s.send({ sessionId: `ses-ready-${i}` })).id)
  const taken: string[] = []
  for (let round = 0; round < 5 && taken.length < 5; round++) {
    const specs = await s.claim()
    for (const spec of specs) await s.end(spec, { type: 'done', text: 'Done.', files: [] })
    taken.push(...specs.map(spec => spec.id))
  }
  assert.deepEqual(taken, ready)
  await s.read(lease)
  await s.look()
  await s.send({ sessionId: 'ses-later' })
  assert.equal((await s.take()).id, waits.id)
  assert.equal((await s.stored(waits.id)).n, n)
})

test('a file that is being read is looked at once a second, however often the computer asks', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  await s.send({ inputs: [await s.file('lease.docx', 'held')] })
  const looks = t.mock.method(s.files, 'firstRead')
  for (const count of [1, 2]) {
    for (let asked = 0; asked < 3; asked++) assert.deepEqual(await s.claim(), [])
    assert.equal(looks.mock.callCount(), count)
    s.platform.clock.advance(LOOK_MS)
  }
})

test('a long poll ends once a file is read, and the next one gets the request', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ inputs: [lease] })
  const looks = t.mock.method(s.files, 'firstRead')
  setPollHold(s.platform, 20_000, 30_000)
  let isOver = false
  const poll = s.claim().finally(() => { isOver = true })
  await waitFor('the first look at the file', () => looks.mock.callCount() > 0, { during: poll })
  await s.read(lease)
  assert.equal(isOver, false)
  s.platform.clock.advance(LOOK_MS)
  assert.deepEqual(await poll, [])
  const spec = await s.take()
  assert.equal(spec.id, run.id)
  assert.deepEqual(pathsOf(spec.inputs), LEASE)
})

test('a reply with a file goes out with the text copy of that file', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const first = await s.send({})
  await s.end(await s.take(), { type: 'question', text: 'Which lease?' })
  const lease = await s.file('lease.docx', 'held')
  const run = await s.runs.answer(s.accountId, first.id, { startedBy: s.accountId, text: 'This one', inputs: [lease] })
  await s.look()
  await s.read(lease)
  await s.look()
  const spec = await s.take()
  assert.deepEqual([spec.id, spec.resumeSessionId], [run.id, 'agent-files'])
  assert.deepEqual(pathsOf(spec.inputs), LEASE)
  assert.ok(spec.prompt.endsWith('This one'))
})

for (const change of ['removed', 'turned off'] as const) test(`a project file that was ${change} while another file is read stays out with its copy, and an attached one stays`, { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const [plan, old, note, lease] = [await s.file('plan.docx'), await s.file('old.docx'), await s.file('note.docx'), await s.file('lease.docx', 'held')]
  await s.project([plan, old, note])
  await s.send({ projectId: 'library', inputs: [note, lease] })
  const added = await s.file('added.docx')
  await s.project(change === 'removed' ? [plan, added] : [plan, { ...old, usedByLegan: false }, { ...note, usedByLegan: false }, added])
  await s.read(lease)
  await s.look()
  const { prompt, inputs } = await s.take()
  assert.deepEqual(pathsOf(inputs), [...LEASE, 'inputs/note.docx', 'inputs/note.docx.txt', 'inputs/plan.docx', 'inputs/plan.docx.txt'])
  assert.ok(!prompt.includes('old.docx'))
})

for (const now of ['whole', 'missing', 'shortened'] as const) test(`a quoted message that is ${now} in its chat ${now === 'whole' ? 'keeps its quoted words' : 'is quoted in full'} when its file is read, also after the same words without a quote`, { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const message = 'Shorten this:\n\nTheir words'
  await s.send({ message })
  await s.end(await s.take(), { type: 'done', text: 'Earlier reply', files: [] })
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ message, quoted: [[15, message.length]], inputs: [lease] })
  const before = await s.stored(run.id)
  assert.equal(markedIn(before.prompt).at(-1), 'Their words')
  const { rows: [chat] } = await s.platform.db.query<{ activities: { runId: string; type: string; body?: string }[] }>("select activities from runs_sessions where session_id = 'ses-files'")
  const kept = chat?.activities.flatMap(activity => (activity.runId !== run.id || now === 'whole' ? [activity] : now === 'missing' ? [] : [{ ...activity, body: 'Shorten…' }]))
  await s.platform.db.query("update runs_sessions set activities = $1 where session_id = 'ses-files'", [JSON.stringify(kept)])
  await s.read(lease)
  await s.look()
  const spec = await s.take()
  assert.deepEqual([spec.id, pathsOf(spec.inputs)], [run.id, LEASE])
  if (now === 'whole') assert.equal(talkOf((await s.stored(run.id)).prompt), talkOf(before.prompt))
  else assert.deepEqual(markedIn(spec.prompt).at(-1)?.split(/\s+/), message.split(/\s+/))
})

for (const gone of [false, true]) test(`a Factory chat ${gone ? 'whose private issue was deleted ends when' : 'goes out with the text copy once'} its file is read`, { timeout: 30_000 }, async t => {
  const s = await begin(t)
  await s.write('projects', 'p-1', { name: 'Project' })
  await s.write('issues', 'NOTE', { title: 'Budget notes', importedPrivate: true, project: 'p-1' })
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ factory: { record: null }, issueId: 'NOTE', inputs: [lease] })
  await s.look()
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'queued')
  if (gone) {
    await s.write('issues', 'NOTE', { project: null }, 'patch')
    await s.write('issues', 'NOTE', null)
  }
  await s.read(lease)
  await s.look()
  if (gone) {
    assert.deepEqual(await s.claim(), [])
    assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'stopped')
  } else assert.deepEqual(pathsOf((await s.take()).inputs), LEASE)
})

test('a source closed and a file marked while another file is read keep the narrower permissions together, and the copy has the mark', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  await s.write('projects', 'p-1', { name: 'Project' })
  await s.write('issues', 'NOTE', { title: 'Budget notes', importedPrivate: true, project: 'p-1' })
  await s.write('documents', 'doc-a', { title: 'Cost table', issue: 'NOTE', body: [{ type: 'p', text: 'Draft total' }] })
  const letter = { source: 'export', idempotencyKey: 'letter' } as const
  const lease = await s.file('lease.docx', 'held', REPORT, { ...letter, outside: false })
  const run = await s.send({ sources: ['doc-a'], inputs: [lease] })
  assert.deepEqual([run.mode, run.web], ['work', true])
  await s.write('issues', 'NOTE', { project: null }, 'patch')
  await s.files.put(s.accountId, { name: 'lease.docx', body: REPORT, ...letter, outside: true })
  await s.read(lease)
  await s.look()
  const spec = await s.take()
  assert.deepEqual([spec.mode, spec.web, pathsOf(spec.inputs)], ['outside', false, LEASE])
  assert.ok(spec.prompt.includes(OMITTED))
  assert.doesNotMatch(spec.prompt, /Cost table|Draft total/)
  const copy = spec.inputs.find(file => file.path === 'inputs/lease.docx.txt')
  assert.ok(copy)
  assert.equal((await s.files.meta(s.accountId, copy.fileId))?.outside, true)
})

test('a request whose file is marked while its text copy is made is prepared again with the narrower permissions', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const letter = { name: 'lease.docx', source: 'export', idempotencyKey: 'letter' } as const
  const lease = await s.file('lease.docx', 'held', REPORT, { ...letter, outside: false })
  const run = await s.send({ inputs: [lease] })
  await s.read(lease)
  const { put } = s.files
  const copies = t.mock.method(s.files, 'put', async (...given: Parameters<typeof put>) => {
    const copy = await put(...given)
    await put(s.accountId, { ...letter, body: REPORT, outside: true })
    return copy
  })
  await s.look()
  copies.mock.restore()
  assert.deepEqual((await s.stored(run.id)).inputs.map(file => [file['path'], file['text']]), [['inputs/lease.docx', 'waiting']])
  assert.deepEqual(await s.claim(), [])
  assert.equal((await s.stored(run.id)).mode, 'outside')
  const spec = await s.take()
  assert.deepEqual([spec.mode, spec.web, pathsOf(spec.inputs)], ['outside', false, LEASE])
})

for (const again of [false, true]) test(`a file still being read ten minutes after the request is named, and the request goes out${again ? ', also when the server restarted meanwhile' : ''}`, { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const run = await s.send({ inputs: [await s.file('lease.docx', 'held'), await s.file('plan.docx')] })
  await s.look()
  s.platform.clock.advance(LIMIT_MS - 2 * LOOK_MS)
  assert.deepEqual(await s.claim(), [])
  const now = again ? await restarted(s) : s
  await s.look(s.token, now)
  const spec = await s.take(s.token, now)
  assert.equal(spec.id, run.id)
  assert.deepEqual(pathsOf(spec.inputs), ['inputs/lease.docx', 'inputs/plan.docx', 'inputs/plan.docx.txt'])
  assert.equal(timesNamed(spec.prompt, notRead('inputs/lease.docx')), 1)
  assert.equal((await now.runs.get(s.accountId, run.id))?.inputs[0]?.text, 'unread')
})

test('other work goes out while a text copy that could not be made is tried again', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ inputs: [lease] })
  await s.look()
  s.platform.clock.advance(2 * LIMIT_MS)
  await s.read(lease)
  const { put } = s.files
  let isBusy = true
  const copies = t.mock.method(s.files, 'put', (...given: Parameters<typeof put>) => (isBusy ? Promise.reject(new Error('Try later')) : put(...given)))
  await s.look()
  assert.equal(copies.mock.callCount(), 1)
  const ready = await s.send({ sessionId: 'ses-ready' })
  assert.deepEqual((await s.claim()).map(spec => spec.id), [ready.id])
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'queued')
  isBusy = false
  s.platform.clock.advance(PAUSE_MS)
  assert.ok(!(await s.claim()).some(spec => spec.id === run.id))
  const spec = (await s.claim()).find(one => one.id === run.id)
  assert.deepEqual(pathsOf(spec?.inputs), LEASE)
})

test('a request sent long before a computer connects goes out with the texts that are ready', { timeout: 30_000 }, async t => {
  const s = await begin(t, { connected: false })
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ inputs: [lease] })
  await s.read(lease)
  s.platform.clock.advance(12 * 60 * 60_000)
  const { token } = await s.pair(s.accountId)
  await s.look(token)
  const { id, prompt, inputs } = await s.take(token)
  assert.equal(id, run.id)
  assert.deepEqual(pathsOf(inputs), LEASE)
  assert.ok(!prompt.includes('right now'))
})

test('a file deleted while it is being read does not hold the request, which is prepared once, and is not named as one to read later', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ inputs: [lease] })
  await s.look()
  await s.files.remove(s.accountId, lease.fileId)
  const { rev } = await s.stored(run.id)
  await s.look()
  assert.equal((await s.stored(run.id)).rev, rev + 1)
  const spec = await s.take()
  assert.equal(spec.id, run.id)
  assert.ok(!spec.prompt.includes('right now'))
  assert.deepEqual((await s.runs.get(s.accountId, run.id))?.inputs, [{ ...lease }])
  const taken = await s.stored(run.id)
  for (let looks = 0; looks < 3; looks++) {
    s.platform.clock.advance(LOOK_MS)
    await s.poll(s.token, [run.id], [CLAUDE], { closes: true })
  }
  assert.deepEqual(await s.stored(run.id), taken)
})

test('the lines about a damaged file and a cut one stay when another file is read later', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const [part, long] = [await s.file('part.docx', 'read', await partlyRead()), await s.file('long.docx')]
  const { text, readyUploads } = s.files
  t.mock.method(s.files, 'text', async (...asked: Parameters<typeof text>) => {
    const found = await text(...asked)
    return found && asked[1] === long.fileId ? { ...found, truncated: true } : found
  })
  t.mock.method(s.files, 'readyUploads', async (...asked: Parameters<typeof readyUploads>) =>
    new Map([...await readyUploads(...asked)].map(([id, meta]) => [id, id === long.fileId ? { ...meta, text: { ...meta.text, truncated: true } } : meta])))
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ inputs: [part, long, lease] })
  const before = partLines((await s.stored(run.id)).prompt)
  assert.equal(before.length, 2)
  await s.read(lease)
  await s.look()
  assert.deepEqual(partLines((await s.take()).prompt), before)
})

test('a request goes only to a computer of the person who sent it after its file is read', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const colleague = newAccount()
  await membersFor(s.platform.db, s.accountId).allowSeveral()
  await fixtureMember(s.platform.db, s.accountId, colleague)
  const { token: theirs } = await s.pair(s.accountId, 'Theirs', undefined, colleague)
  await s.poll(theirs)
  const lease = await s.file('lease.docx', 'held')
  const run = await s.send({ startedBy: colleague, inputs: [lease] })
  await s.look(theirs)
  await s.read(lease)
  await s.look(theirs)
  assert.deepEqual(await s.claim(), [])
  const spec = await s.take(theirs)
  assert.equal(spec.id, run.id)
  assert.deepEqual(pathsOf(spec.inputs), LEASE)
})

for (const [whose, own] of [['another chat', true], ['another workspace', false]] as const) test(`a message sent to another computer names and brings no file of ${whose}`, { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const elsewhere = own ? s.accountId : newAccount()
  const { id } = await s.files.put(elsewhere, { name: 'secret.docx', body: REPORT, source: 'upload' })
  await s.files.text(elsewhere, id)
  await s.start(elsewhere, { sessionId: own ? 'ses-other' : 'ses-files', inputs: [{ fileId: id, path: 'inputs/secret.docx' }] })
  const lease = await s.file('lease.docx')
  const first = await s.send({ inputs: [lease] })
  await s.end((await s.claim()).find(run => run.id === first.id)!, { type: 'done', text: 'Earlier reply', files: [] })
  const desk = await s.pair(s.accountId, 'Desk')
  await s.send({ message: 'Continue', machineId: desk.machineId })
  const { prompt, inputs } = await s.take(desk.token)
  assert.deepEqual(pathsOf(inputs), LEASE)
  assert.ok(!prompt.includes('secret.docx'))
})

for (const when of ['before', 'after'] as const) test(`a message goes to another computer without an earlier file deleted ${when} it was sent, and says that something is gone`, { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const [lease, plan] = [await s.file('lease.docx'), await s.file('plan.docx')]
  await s.send({ inputs: [lease, plan] })
  await s.end(await s.take(), { type: 'done', text: 'Earlier reply', files: [] })
  const desk = await s.pair(s.accountId, 'Desk')
  if (when === 'before') await s.files.remove(s.accountId, plan.fileId)
  const run = await s.send({ message: 'Continue', machineId: desk.machineId })
  if (when === 'after') await s.files.remove(s.accountId, plan.fileId)
  const spec = await s.take(desk.token)
  assert.equal(spec.id, run.id)
  assert.deepEqual(pathsOf(spec.inputs), LEASE)
  assert.equal(spec.prompt.split(OMITTED).length, 2)
  if (when === 'before') assert.ok(!spec.prompt.includes('plan.docx'))
  s.platform.clock.advance(21_000)
  const again = await s.take(desk.token)
  assert.deepEqual([again.id, again.inputs, again.prompt], [run.id, spec.inputs, spec.prompt])
  const events = [{ seq: 1, type: 'started', sessionId: 'agent-desk' }, { seq: 2, type: 'done', text: 'Done.', files: [] }]
  assert.equal((await s.report(desk.token, run.id, again.leaseToken, events)).status, 200)
  const { rows: [last] } = await s.platform.db.query<{ text: string }>("select data->>'text' as text from runs_events where run_id = $1 and type = 'done'", [run.id])
  assert.equal(last?.text, `Done.\n\n${LEFT_OUT}`)
})

test('a person reads once that something is gone, however often the chat goes to another computer', { timeout: 30_000 }, async t => {
  const s = await begin(t)
  const plan = await s.file('plan.docx')
  await s.send({ inputs: [plan] })
  await s.end(await s.take(), { type: 'done', text: 'Earlier reply', files: [] })
  await s.files.remove(s.accountId, plan.fileId)
  const answers: (string | undefined)[] = []
  for (const name of ['Desk', 'Shop']) {
    const { machineId, token } = await s.pair(s.accountId, name)
    const run = await s.send({ message: `Continue on ${name}`, machineId })
    const spec = await s.take(token)
    assert.equal(spec.prompt.split(OMITTED).length, 2)
    const events = [{ seq: 1, type: 'started', sessionId: `agent-${name}` }, { seq: 2, type: 'done', text: 'Done.', files: [] }]
    assert.equal((await s.report(token, run.id, spec.leaseToken, events)).status, 200)
    const { rows: [last] } = await s.platform.db.query<{ text: string }>("select data->>'text' as text from runs_events where run_id = $1 and type = 'done'", [run.id])
    answers.push(last?.text)
  }
  assert.deepEqual(answers, [`Done.\n\n${LEFT_OUT}`, 'Done.'])
})
