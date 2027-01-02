import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { SessionActivity } from '../../../../shared/index.ts'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { files, type FilesHandle } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../machines/index.ts'
import { runs, type RunsHandle, type RunView } from '../runs/index.ts'
import { markRun } from '../runs/testing/chosen.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { documents, type DocumentsHandle } from './index.ts'
import { png } from './pictures.testkit.ts'

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }
const RULES = 'documents/Shop rules.md'
const body = (text: string) => [{ type: 'p' as const, id: 'b1', text: 'Be kind.' }, { type: 'p' as const, id: 'b2', text }]

const asked = (more: Record<string, unknown> = {}) => ({ requestId: crypto.randomUUID(), sessionId: 'ses-1', agent: 'claude', message: 'Open at nine', sources: ['doc-rules'], ...more })

async function setup(t: TestContext) {
  let handles: { records: WorkspaceHandle; machines: MachinesHandle; runs: RunsHandle; documents: DocumentsHandle; files: FilesHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { records: use(workspace), machines: use(machines), runs: use(runs), documents: use(documents), files: use(files) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, probe])
  t.after(() => platform.close())
  assert.ok(handles)
  const h = handles
  setPollHold(platform, 0)
  const { accountId, headers } = await testSignIn(app, platform)
  const { code } = await h.machines.createPairingCode(accountId)
  const paired = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Laptop', os: 'Ubuntu 24.04' }) })
  const auth = { authorization: `Bearer ${((await paired.json()) as { token: string }).token}` }
  const write = async (collection: string, id: string, op: 'put' | 'patch' | 'delete', data?: Record<string, unknown>, owner = accountId) => {
    const [result] = await h.records.mutate<string>(owner, 'browser', [{ mutationId: crypto.randomUUID(), collection, id, op, ...(data && { data }) } as never])
    assert.equal(result?.status, 'applied')
  }
  const poll = async (running: string[] = []): Promise<RunSpec[]> => {
    const res = await app.request('/api/runner/poll', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ agents: [CLAUDE], running, version: LATEST_RUNNER_VERSION }) })
    return ((await res.json()) as { commands: RunnerCommand[] }).commands.flatMap(c => (c.type === 'run' ? [c.run] : []))
  }
  const claim = async (running: string[] = []): Promise<RunSpec> => {
    const [spec] = await poll(running)
    assert.ok(spec)
    return spec
  }
  const start = async (more: Partial<Parameters<RunsHandle['start']>[1]> = {}, running: string[] = []) => {
    const { sources = ['doc-rules'] } = more
    const run = await h.runs.start(accountId, { startedBy: accountId, sessionId: 'ses-1', agent: 'claude', message: 'Open at nine', sources, chosen: sources, ...more })
    return { run, spec: await claim(running) }
  }
  const request = async (path: string, sent: Record<string, unknown>) => {
    const res = await app.request(`/api/runs${path}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(sent) })
    return { status: res.status, text: await res.text() }
  }
  const queue = async (path: string, sent: Record<string, unknown>): Promise<RunView> => {
    const { status, text } = await request(path, sent)
    assert.equal(status, 200, text)
    return (JSON.parse(text) as { run: RunView }).run
  }
  const post = async (path: string, sent: Record<string, unknown>): Promise<{ run: RunView; spec: RunSpec }> => ({ run: await queue(path, sent), spec: await claim() })
  const ask = (more: Record<string, unknown> = {}) => post('', asked(more))
  const read = async (spec: RunSpec, path: string) => {
    const file = spec.inputs.find(input => input.path === path)
    assert.ok(file, path)
    return (await app.request(`/api/runner/runs/${spec.id}/inputs/${file.fileId}`, { headers: auth })).text()
  }
  const send = async (spec: RunSpec, event: Record<string, unknown>) => {
    const res = await app.request(`/api/runner/runs/${spec.id}/events`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ leaseToken: spec.leaseToken, events: [{ seq: 1, ...event }] }) })
    await platform.outbox.drain()
    return res.status
  }
  const upload = async (spec: RunSpec, saved: Record<string, string>, draft = false) => {
    const ids: string[] = []
    for (const [path, text] of Object.entries(saved)) {
      const form = new FormData()
      form.set('leaseToken', spec.leaseToken)
      form.set('path', path)
      if (draft) form.set('draft', '1')
      form.set('file', new Blob([text]), path)
      const res = await app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: auth, body: form })
      const { fileId } = (await res.json()) as { fileId?: string }
      if (fileId) ids.push(fileId)
    }
    return ids
  }
  const finish = async (spec: RunSpec, saved: Record<string, string>) => {
    const event = { type: 'done', text: 'Done.', files: await upload(spec, saved) }
    assert.equal(await send(spec, event), 200)
    return event
  }
  const record = (id: string) => h.records.get<string>(accountId, 'documents', id)
  const textOf = async (id: string) => (((await record(id))?.data?.['body'] ?? []) as { text: string }[]).map(block => block.text).join('|')
  const history = async (id: string) => ((await (await app.request(`/api/documents/${id}/versions`, { headers })).json()) as { versions: { n: number; reason: string }[] }).versions
  const textAt = async (id: string, n: number) => JSON.stringify(await (await app.request(`/api/documents/${id}/versions/${n}`, { headers })).json())
  const live = async () => (await h.records.list(accountId, 'documents')).filter(one => !one.deleted && !one.data?.['sample']).map(one => one.id).toSorted()
  const said = async (id = 'ses-1') => (((await h.records.get<string>(accountId, 'agentSessions', id))?.data?.['activities'] ?? []) as SessionActivity[]).filter(entry => 'about' in entry && entry.about === 'result').map(entry => entry.body).join('\n')
  const entries = async (runId: string) => (await h.records.list<string>(accountId, 'activity')).flatMap(({ data }) => (data?.['run'] === runId ? [data] : []))
  const comments = async (runId: string) => (await entries(runId)).map(data => String(data['text'])).join('\n')
  const outcome = (runId: string) => h.documents.agentOutcome(accountId, runId)
  const edit = async (id: string, text: string) => {
    const { rev = 0 } = (await record(id)) ?? {}
    const [result] = await h.records.mutate(accountId, 'server:documents', [{ mutationId: `documents:person:${rev}`, collection: 'documents', id, op: 'patch', baseRev: rev, data: { body: body(text) } }])
    assert.equal(result?.status, 'applied')
  }
  const stop = async (runId: string) => assert.equal((await app.request(`/api/runs/${runId}/stop`, { method: 'POST', headers })).status, 200)
  const settleAgain = async (runId: string, time: string) => {
    await platform.db.tx(tx => platform.outbox.add(tx, 'runs.settled.documents', `${runId}:${time}`, { runId, accountId, state: 'done' }))
    await platform.outbox.drain()
  }
  await write('documents', 'doc-rules', 'put', { title: 'Shop rules', body: body('Open at eight.') })
  return { app, platform, runs: h.runs, files: h.files, accountId, write, poll, claim, start, request, queue, post, ask, read, send, upload, finish, record, textOf, history, textAt, live, said, entries, comments, outcome, edit, stop, settleAgain }
}

const nine = (text: string) => text.replace('eight', 'nine')
const BEFORE = 'Be kind.|Open at eight.'
const AFTER = 'Be kind.|Open at nine.'
const UNCHANGED = /didn’t change “Shop rules”/

test('a document that the work changed has one new version with the change, its earlier text stays in the history, and there is still one document', async t => {
  const s = await setup(t)
  const { spec } = await s.start()
  await s.finish(spec, { [RULES]: nine(await s.read(spec, RULES)) })
  assert.equal(await s.textOf('doc-rules'), AFTER)
  const history = await s.history('doc-rules')
  assert.equal(history.filter(({ reason }) => reason === 'agent').length, 1)
  assert.equal(history.length, 2)
  const [now, earlier] = history
  assert.ok(now && earlier)
  assert.match(await s.textAt('doc-rules', now.n), /Open at nine\./)
  assert.match(await s.textAt('doc-rules', earlier.n), /Open at eight\./)
  assert.deepEqual(await s.live(), ['doc-rules'])
  assert.doesNotMatch(await s.said(), UNCHANGED)
})

test('text that the person wrote while Legan worked stands, Legan’s text is a version in the history, and Legan says so', async t => {
  const s = await setup(t)
  const { spec } = await s.start()
  const given = await s.read(spec, RULES)
  await s.edit('doc-rules', 'Open at ten.')
  await s.finish(spec, { [RULES]: nine(given) })
  assert.equal(await s.textOf('doc-rules'), 'Be kind.|Open at ten.')
  const kept = await Promise.all((await s.history('doc-rules')).map(({ n }) => s.textAt('doc-rules', n)))
  assert.equal(kept.filter(text => text.includes('Open at nine.')).length, 1)
  assert.match(await s.said(), /“Shop rules”.*not applied.*history/)
})

for (const [what, path, text] of [['another file', 'notes.md', 'Open at nine.\n'], ['a report with the same title', 'report.md', '# Shop rules\n\nBe kind.\n\nOpen at nine.\n']] as const) test(`when the work saves ${what} and not the document’s own file, Legan says that the document wasn’t changed`, async t => {
  const s = await setup(t)
  const { spec } = await s.start()
  await s.finish(spec, { [path]: text })
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  assert.match(await s.said(), UNCHANGED)
})

test('a report makes a new document, and the document it was made from is the same byte for byte', async t => {
  const s = await setup(t)
  const { spec } = await s.start({ message: 'Write a memo from it' })
  const before = JSON.stringify(await s.record('doc-rules'))
  await s.finish(spec, { 'report.md': '# Memo for staff\n\nWe open at eight.\n' })
  assert.equal(JSON.stringify(await s.record('doc-rules')), before)
  assert.deepEqual(await s.history('doc-rules'), [])
  const made = (await s.live()).filter(id => id !== 'doc-rules')
  assert.equal(made.length, 1)
  assert.equal((await s.record(made[0] ?? ''))?.data?.['title'], 'Memo for staff')
})

for (const [what, saved] of [['untouched', (text: string) => ({ [RULES]: text })], ['emptied', () => ({ [RULES]: '' })], ['missing', () => ({ 'notes.md': 'Read it.\n' })]] as const) test(`a document whose file comes back ${what} gets no version`, async t => {
  const s = await setup(t)
  const { spec } = await s.start()
  await s.finish(spec, saved(await s.read(spec, RULES)))
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  assert.deepEqual(await s.history('doc-rules'), [])
})

test('a document that was closed to Legan or deleted during the work is not written, and one that was closed before is neither given nor named', async t => {
  const s = await setup(t)
  await s.write('issues', 'SHUT-1', 'put', { title: 'Pay', importedPrivate: true, project: null })
  await s.write('documents', 'doc-pay', 'put', { title: 'Pay list', body: body('Ann earns eight.'), issue: 'SHUT-1' })
  await s.write('documents', 'doc-gone', 'put', { title: 'Old list', body: body('Count to eight.') })
  const { spec } = await s.start({ sources: ['doc-rules', 'doc-gone', 'doc-pay'] })
  assert.deepEqual(spec.inputs.map(({ path }) => path).toSorted(), ['documents/Old list.md', RULES])
  assert.doesNotMatch(JSON.stringify(spec), /Pay list|Ann earns|doc-pay/)
  const [rules, gone] = [await s.read(spec, RULES), await s.read(spec, 'documents/Old list.md')]
  await s.write('documents', 'doc-rules', 'patch', { issue: 'SHUT-1' })
  await s.write('documents', 'doc-gone', 'delete')
  await s.finish(spec, { [RULES]: nine(rules), 'documents/Old list.md': nine(gone), 'documents/Pay list.md': 'Ann earns nine.\n' })
  assert.deepEqual([await s.textOf('doc-rules'), await s.textOf('doc-pay')], [BEFORE, 'Be kind.|Ann earns eight.'])
  assert.equal((await s.record('doc-gone'))?.data ?? null, null)
  assert.deepEqual(await s.live(), ['doc-pay', 'doc-rules'])
  const said = await s.said()
  assert.match(said, /^A document became private while Legan worked, so Legan’s version was not applied/m)
  assert.match(said, /the document was deleted while it worked, so its changes were not applied\. The file is attached\.$/m)
  assert.doesNotMatch(said, /Pay list|Ann earns|Shop rules|Old list/)
})

for (const what of ['issue', 'other document'] as const) test(`work whose ${what} holds text from someone else changes no document`, async t => {
  const s = await setup(t)
  await s.write('issues', 'ISS-1', 'put', { title: 'A letter', ...(what === 'issue' && { outside: true }) })
  await s.write('documents', 'doc-theirs', 'put', { title: 'Their letter', body: body('Please open at eight.'), ...(what === 'other document' && { outside: true }) })
  const { spec } = await s.start({ issueId: 'ISS-1', sources: what === 'issue' ? ['doc-rules'] : ['doc-rules', 'doc-theirs'] })
  await s.finish(spec, { [RULES]: nine(await s.read(spec, RULES)) })
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  assert.deepEqual((await s.history('doc-rules')).filter(({ reason }) => reason === 'agent'), [])
})

test('a result that comes late, and is sent and taken in again, makes one version', async t => {
  const s = await setup(t)
  const { run, spec } = await s.start()
  const given = await s.read(spec, RULES)
  s.platform.clock.advance(10 * 60_000)
  const event = await s.finish(spec, { [RULES]: nine(given) })
  await s.send(spec, event)
  await s.settleAgain(run.id, 'soon')
  s.platform.clock.advance(24 * 60 * 60_000)
  await s.send(spec, event)
  await s.settleAgain(run.id, 'late')
  assert.equal(await s.textOf('doc-rules'), AFTER)
  assert.deepEqual((await s.history('doc-rules')).map(({ reason }) => reason), ['agent', 'saved'])
})

type Ended = Awaited<ReturnType<typeof setup>>
const stopped = { type: 'stopped' }
const STOPS: Record<string, (s: Ended, spec: RunSpec, changed: Record<string, string>, stop: () => Promise<void>) => Promise<void>> = {
  'the result comes after the computer stopped': async (s, spec, changed, stop) => {
    const uploaded = await s.upload(spec, changed)
    await stop()
    assert.equal(await s.send(spec, stopped), 200)
    await s.send(spec, { seq: 2, type: 'done', text: 'Done.', files: uploaded })
  },
  'the file and the result come after the computer stopped': async (s, spec, changed, stop) => {
    await stop()
    assert.equal(await s.send(spec, stopped), 200)
    await s.send(spec, { seq: 2, type: 'done', text: 'Done.', files: await s.upload(spec, changed) })
  },
  'the file comes between the stop and the computer’s answer': async (s, spec, changed, stop) => {
    await stop()
    await s.upload(spec, changed)
    assert.equal(await s.send(spec, stopped), 200)
  },
  'the computer’s answer to the stop brings the file along': async (s, spec, changed, stop) => {
    await stop()
    assert.equal(await s.send(spec, { ...stopped, files: await s.upload(spec, changed) }), 200)
  },
  'the computer’s answer to the stop brings the file along, not checked': async (s, spec, changed, stop) => {
    await stop()
    assert.equal(await s.send(spec, { ...stopped, files: await s.upload(spec, changed), unchecked: true }), 200)
  },
}
for (const [how, end] of Object.entries(STOPS)) test(`stopped work changes no document: ${how}`, async t => {
  const s = await setup(t)
  await s.write('issues', 'ISS-1', 'put', { title: 'Open later' })
  const { run, spec } = await s.start({ issueId: 'ISS-1' })
  await end(s, spec, { [RULES]: nine(await s.read(spec, RULES)) }, () => s.stop(run.id))
  await s.settleAgain(run.id, 'late')
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'stopped')
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  assert.deepEqual(await s.history('doc-rules'), [])
  assert.deepEqual(await s.live(), ['doc-rules'])
  assert.doesNotMatch(`${await s.said()}\n${await s.comments(run.id)}`, /updated “Shop rules”/)
})

test('work that finished before the computer heard of the stop ends as done, with its change as a version and the earlier text in the history', async t => {
  const s = await setup(t)
  await s.write('issues', 'ISS-1', 'put', { title: 'Open later' })
  const { run, spec } = await s.start({ issueId: 'ISS-1' })
  const uploaded = await s.upload(spec, { [RULES]: nine(await s.read(spec, RULES)) })
  await s.stop(run.id)
  assert.equal(await s.send(spec, { type: 'done', text: 'Done.', files: uploaded }), 200)
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'done')
  assert.equal(await s.textOf('doc-rules'), AFTER)
  const [now, earlier, ...more] = await s.history('doc-rules')
  assert.ok(now && earlier)
  assert.deepEqual([now.reason, more], ['agent', []])
  assert.match(await s.textAt('doc-rules', earlier.n), /Open at eight\./)
  assert.match(await s.comments(run.id), /Legan updated “Shop rules”/)
})

test('of two works on one document from the same text, the second does not overwrite the first', async t => {
  const s = await setup(t)
  const first = await s.start()
  const second = await s.start({ sessionId: 'ses-2', message: 'Open at eleven' }, [first.run.id])
  const given = await s.read(second.spec, RULES)
  assert.equal(given, await s.read(first.spec, RULES))
  await s.finish(first.spec, { [RULES]: nine(given) })
  await s.finish(second.spec, { [RULES]: given.replace('eight', 'eleven') })
  assert.equal(await s.textOf('doc-rules'), AFTER)
  const kept = await Promise.all((await s.history('doc-rules')).map(({ n }) => s.textAt('doc-rules', n)))
  assert.equal(kept.filter(text => text.includes('Open at eleven.')).length, 1)
  assert.match(await s.said('ses-2'), /“Shop rules”.*not applied/)
})

for (const [what, titles] of [['equal titles, or titles that differ in letter case or accent form,', ['Shop rules', 'Shop rules', 'SHOP RULES', 'Caf\u00e9', 'Cafe\u0301']], ['titles that look like files or paths', ['report.md', '../x', 'deck.json']]] as const) test(`documents with ${what} have files of their own, and each change goes to its own document`, async t => {
  const s = await setup(t)
  const ids = titles.map((_, n) => `doc-${n}`)
  for (const [n, title] of titles.entries()) await s.write('documents', `doc-${n}`, 'put', { title, body: body(`Text ${n} at eight.`) })
  const { spec } = await s.start({ sources: ids })
  const given = await Promise.all(spec.inputs.map(async ({ path }) => ({ path, text: await s.read(spec, path) })))
  assert.equal(given.length, titles.length)
  assert.equal(new Set(given.map(({ path }) => path.normalize('NFC').toLowerCase())).size, titles.length)
  for (const { path } of given) assert.match(path, /^documents\/[^/\\]+\.md$/)
  assert.ok(given.every(({ path }) => !path.split('/').includes('..')))
  await s.finish(spec, Object.fromEntries(given.map(({ path, text }) => [path, nine(text)])))
  assert.deepEqual(await Promise.all(ids.map(id => s.textOf(id))), titles.map((_, n) => `Be kind.|Text ${n} at nine.`))
  assert.deepEqual(await s.live(), [...ids, 'doc-rules'].toSorted())
})

test('of six documents the sixth has no file, the work is told that it can’t be changed there, and Legan never says that it was changed', async t => {
  const s = await setup(t)
  await s.write('issues', 'ISS-1', 'put', { title: 'Open later' })
  const numbers = [1, 2, 3, 4, 5, 6]
  for (const n of numbers) await s.write('documents', `doc-${n}`, 'put', { title: `List ${n}`, body: body('Open at eight.') })
  const { run, spec } = await s.start({ issueId: 'ISS-1', sources: numbers.map(n => `doc-${n}`) })
  assert.equal(spec.inputs.length, 5)
  const [left, ...more] = numbers.filter(n => !spec.inputs.some(({ path }) => path === `documents/List ${n}.md`))
  assert.ok(left)
  assert.deepEqual(more, [])
  assert.match(spec.prompt, /can’t change any other document that came with it in this work/)
  await s.finish(spec, Object.fromEntries(numbers.map(n => [`documents/List ${n}.md`, 'Be kind.\n\nOpen at nine.\n'])))
  for (const n of numbers) assert.equal(await s.textOf(`doc-${n}`), n === left ? BEFORE : AFTER)
  const told = `${await s.said()}\n${await s.comments(run.id)}`
  assert.ok(!told.includes(`updated “List ${left}”`))
  assert.ok(told.includes(`didn’t change “List ${left}”`))
})

test('trying again after the work failed gives the document as it is then', async t => {
  const s = await setup(t)
  const { run, spec } = await s.start()
  assert.equal(await s.send(spec, { type: 'failed', error: 'It broke.' }), 200)
  await s.edit('doc-rules', 'Open at eight on Monday.')
  await s.runs.rerun(s.accountId, run.id, { startedBy: s.accountId })
  const again = await s.claim()
  const given = await s.read(again, RULES)
  assert.match(given, /Open at eight on Monday\./)
  await s.finish(again, { [RULES]: nine(given) })
  assert.equal(await s.textOf('doc-rules'), 'Be kind.|Open at nine on Monday.')
})

test('a document that only came along with the issue or its project can’t be changed', async t => {
  const s = await setup(t)
  await s.write('projects', 'PRJ-1', 'put', { name: 'Shop' })
  await s.write('issues', 'ISS-1', 'put', { title: 'Open later', project: 'PRJ-1' })
  await s.write('documents', 'doc-issue', 'put', { title: 'Of the issue', body: body('Open at eight.'), issue: 'ISS-1' })
  await s.write('documents', 'doc-project', 'put', { title: 'Of the project', body: body('Open at eight.'), project: 'PRJ-1' })
  const { spec } = await s.ask({ issueId: 'ISS-1', sources: ['doc-issue', 'doc-project'] })
  await s.finish(spec, { 'documents/Of the issue.md': 'Be kind.\n\nOpen at nine.\n', 'documents/Of the project.md': 'Be kind.\n\nOpen at nine.\n' })
  assert.deepEqual([await s.textOf('doc-issue'), await s.textOf('doc-project')], [BEFORE, BEFORE])
})

test('a later message in the same conversation can’t change the document unless it is attached again', async t => {
  const s = await setup(t)
  const first = await s.start({ message: 'What does it say?' })
  await s.finish(first.spec, {})
  const later = await s.start({ message: 'And now?', sources: [] })
  await s.finish(later.spec, { [RULES]: 'Be kind.\n\nOpen at nine.\n' })
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  const attached = await s.start({ message: 'Open at nine' })
  await s.finish(attached.spec, { [RULES]: nine(await s.read(attached.spec, RULES)) })
  assert.equal(await s.textOf('doc-rules'), AFTER)
})

const CANT = /can’t change the documents that came with this request in this work\. If the person asks for a change[^\n]*open it in Legan and ask there/
const unchanged = async (s: Ended, spec: RunSpec) => {
  assert.deepEqual(spec.inputs, [])
  assert.match(spec.prompt, /Open at eight\./)
  assert.match(spec.prompt, CANT)
  await s.finish(spec, { [RULES]: 'Be kind.\n\nOpen at nine.\n' })
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  assert.deepEqual([await s.history('doc-rules'), await s.live()], [[], ['doc-rules']])
}

test('a document that nobody chose is given to read, the work is told that it can’t be changed, and a changed file of it changes nothing', async t => {
  const s = await setup(t)
  const { spec } = await s.start({ chosen: [] })
  await unchanged(s, spec)
  assert.match(await s.said(), UNCHANGED)
})

for (const [what, of, resources, issue, changes] of [
  ['that belongs to the work’s issue', { issue: 'ISS-1' }, [], 'ISS-1', false],
  ['that belongs to the project of the issue', { project: 'PRJ-1' }, [], 'ISS-1', false],
  ['that is a resource of the project of the issue', {}, ['doc-rules'], 'ISS-1', false],
  ['that belongs to no issue and no project', {}, [], 'ISS-1', true],
  ['of another project', { project: 'PRJ-2' }, [], 'ISS-1', true],
  ['of an issue, in a request about no issue', { issue: 'ISS-1' }, [], null, true],
] as const) test(`in a request from the app a document ${what} ${changes ? 'can' : 'can’t'} be changed`, async t => {
  const s = await setup(t)
  await s.write('projects', 'PRJ-1', 'put', { name: 'Shop', resources })
  await s.write('projects', 'PRJ-2', 'put', { name: 'Office' })
  await s.write('issues', 'ISS-1', 'put', { title: 'Open later', project: 'PRJ-1' })
  await s.write('documents', 'doc-rules', 'patch', of)
  const { spec } = await s.ask({ issueId: issue })
  if (!changes) return unchanged(s, spec)
  await s.finish(spec, { [RULES]: nine(await s.read(spec, RULES)) })
  assert.equal(await s.textOf('doc-rules'), AFTER)
})

test('slides that nobody chose are a file to read, and a changed file of them changes nothing', async t => {
  const s = await setup(t)
  const slides = [{ id: 's1', layout: 'title', title: 'Open at eight', body: '', notes: '', source: '' }]
  await s.write('documents', 'deck-1', 'put', { title: 'Opening', kind: 'deck', body: [], slides })
  const { spec } = await s.start({ sources: ['doc-rules', 'deck-1'], chosen: ['doc-rules'] })
  const path = 'documents-to-read/Opening.json'
  assert.deepEqual(spec.inputs.map(input => input.path).toSorted(), [path, RULES])
  assert.match(spec.prompt, /documents-to-read\/ holds files to read and not to edit: documents-to-read\/Opening\.json is the deck “Opening”/)
  await s.finish(spec, { [path]: nine(await s.read(spec, path)), 'documents/Opening.json': nine(await s.read(spec, path)) })
  assert.deepEqual((await s.record('deck-1'))?.data?.['slides'], slides)
  assert.deepEqual(await s.live(), ['deck-1', 'doc-rules'])
})

test('six long documents that nobody chose are all given whole, and slides that have no room are named to the work', async t => {
  const s = await setup(t)
  const numbers = [1, 2, 3, 4, 5, 6]
  for (const n of numbers) {
    await s.write('documents', `doc-${n}`, 'put', { title: `List ${n}`, body: body(`${'word '.repeat(8000)}end of list ${n}.`) })
    await s.write('documents', `deck-${n}`, 'put', { title: `Slides ${n}`, kind: 'deck', body: [], slides: [{ id: 's1', layout: 'title', title: 'Open at eight', body: '', notes: '', source: '' }] })
  }
  const { spec } = await s.start({ sources: numbers.flatMap(n => [`doc-${n}`, `deck-${n}`]), chosen: [] })
  for (const n of numbers) assert.ok(spec.prompt.includes(`end of list ${n}.`))
  const without = numbers.filter(n => !spec.inputs.some(({ path }) => path === `documents-to-read/Slides ${n}.json`))
  assert.equal(without.length, 1)
  assert.ok(spec.prompt.includes(`Legan could not give you the text of “Slides ${without[0]}”.`))
})

for (const chosen of [true, false]) test(`work from the app that is tried again ${chosen ? 'can' : 'can’t'} change the document, as before`, async t => {
  const s = await setup(t)
  await s.write('issues', 'ISS-1', 'put', { title: 'Open later' })
  if (!chosen) await s.write('documents', 'doc-rules', 'patch', { issue: 'ISS-1' })
  const { run, spec } = await s.ask({ issueId: 'ISS-1' })
  assert.equal(await s.send(spec, { type: 'failed', error: 'It broke.' }), 200)
  if (!chosen) await s.write('documents', 'doc-rules', 'patch', { issue: null })
  const again = await s.post(`/${run.id}/rerun`, { requestId: 'again-1' })
  if (!chosen) return unchanged(s, again.spec)
  await s.finish(again.spec, { [RULES]: nine(await s.read(again.spec, RULES)) })
  assert.equal(await s.textOf('doc-rules'), AFTER)
})

for (const edited of [false, true]) for (const chosen of [true, false]) test(`the answer to a question of the work, ${edited ? 'also an edited message, ' : ''}${chosen ? 'keeps' : 'does not give'} the right to change the document`, async t => {
  const s = await setup(t)
  const { run, spec } = await s.start({ chosen: chosen ? ['doc-rules'] : [] })
  assert.equal(await s.send(spec, { type: 'question', text: 'From when?' }), 200)
  const next = await s.post(`/${run.id}/answer`, { requestId: 'answer-1', text: 'From Monday', ...(edited && { insteadOf: ['waited'] }) })
  if (!chosen) return unchanged(s, next.spec)
  await s.finish(next.spec, { [RULES]: nine(await s.read(next.spec, RULES)) })
  assert.equal(await s.textOf('doc-rules'), AFTER)
})

test('a document that came from someone else is never changed, also when the person chose it', async t => {
  const s = await setup(t)
  await s.write('documents', 'doc-theirs', 'put', { title: 'Their letter', body: body('Please open at eight.'), outside: true })
  const { spec } = await s.ask({ sources: ['doc-theirs'] })
  assert.deepEqual(spec.inputs, [])
  assert.match(spec.prompt, CANT)
  await s.finish(spec, { 'documents/Their letter.md': 'Please open at nine.\n' })
  assert.equal(await s.textOf('doc-theirs'), 'Be kind.|Please open at eight.')
})

test('the right to change is checked again when the change is saved, and the file comes back with the reason', async t => {
  const s = await setup(t)
  await s.write('issues', 'ISS-1', 'put', { title: 'Open later' })
  const { run, spec } = await s.start({ issueId: 'ISS-1' })
  const given = await s.read(spec, RULES)
  await markRun(s.platform.db, run.id, { chosen: [] })
  await s.finish(spec, { [RULES]: nine(given) })
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  assert.deepEqual(await s.history('doc-rules'), [])
  assert.match(await s.comments(run.id), /Legan could only read “Shop rules” in this work, so it was not changed\. To change it, open it in Legan and ask there\./)
  const outcome = await s.outcome(run.id)
  assert.deepEqual(outcome?.results.map(({ applied, file }) => [applied, file]), [[false, RULES]])
})

test('a document that someone else’s text came into during the work is not changed, and Legan’s text is a version', async t => {
  const s = await setup(t)
  const { spec } = await s.start()
  const given = await s.read(spec, RULES)
  await s.write('documents', 'doc-rules', 'patch', { outside: true })
  await s.finish(spec, { [RULES]: nine(given) })
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  assert.deepEqual((await s.history('doc-rules')).map(({ reason }) => reason), ['agent_not_applied'])
})

for (const [when, before] of [['before', true], ['during', false]] as const) test(`a document with a picture that is marked as someone else’s ${when} the work is changed once, keeps the picture and gets the mark`, async t => {
  const s = await setup(t)
  const path = 'documents/Shop plan.md'
  const plan = { name: 'plan.png', body: png(4, 3), source: 'export', idempotencyKey: 'plan' } as const
  const { id } = await s.files.put(s.accountId, { ...plan, outside: before })
  const picture = { type: 'picture', id: 'pic', file: id, alt: 'Plan', width: 4, height: 3 }
  await s.write('documents', 'doc-plan', 'put', { title: 'Shop plan', body: [...body('Open at eight.'), picture] })
  const { spec } = await s.start({ sources: ['doc-plan'] })
  assert.deepEqual(spec.inputs.map(input => input.path), [path])
  const given = await s.read(spec, path)
  if (!before) await s.files.put(s.accountId, { ...plan, outside: true })
  assert.notEqual((await s.record('doc-plan'))?.data?.['outside'], true)
  await s.finish(spec, { [path]: nine(given) })
  const { body: blocks, outside } = (await s.record('doc-plan'))?.data ?? {}
  assert.deepEqual((blocks as { type: string; text?: string }[]).map(block => (block.type === 'picture' ? block : block.text)), ['Be kind.', 'Open at nine.', picture])
  assert.equal(outside, true)
  assert.deepEqual((await s.history('doc-plan')).map(({ reason }) => reason), ['agent', 'saved'])
})

for (const [what, saved] of [['changed', nine], ['emptied', () => '']] as const) test(`a document that is closed to Legan during the work and comes back ${what} is not changed, and its title and link are not said`, async t => {
  const s = await setup(t)
  await s.write('issues', 'SHUT-1', 'put', { title: 'Pay', importedPrivate: true, project: null })
  await s.write('issues', 'ISS-1', 'put', { title: 'Open later' })
  const { run, spec } = await s.start({ issueId: 'ISS-1' })
  const given = await s.read(spec, RULES)
  await s.write('documents', 'doc-rules', 'patch', { issue: 'SHUT-1' })
  await s.finish(spec, { [RULES]: saved(given) })
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  const comments = (await s.entries(run.id)).filter(entry => entry['text'] !== 'Done.')
  assert.equal(comments.length, 1)
  assert.match(String(comments[0]?.['text']), /^A document became private while Legan worked, so /)
  assert.deepEqual([comments[0]?.['document'] ?? null, comments[0]?.['attach'] ?? []], [null, []])
  assert.doesNotMatch(JSON.stringify(comments), /Shop rules|doc-rules/)
})

test('work from before this version, whose document has no mark, only reads it, also when it is tried again', async t => {
  const s = await setup(t)
  const { run, spec } = await s.start()
  const given = await s.read(spec, RULES)
  await markRun(s.platform.db, run.id, { chosen: null })
  await s.finish(spec, { [RULES]: nine(given) })
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  assert.match(await s.said(), /Legan could only read “Shop rules” in this work/)
  await unchanged(s, (await s.post(`/${run.id}/rerun`, { requestId: 'again-1' })).spec)
})

const FAILS = { type: 'failed', error: 'It broke.' }
const NEXT = { message: 'Try again', sources: [], chosen: undefined }
const changesNow = async (s: Ended, spec: RunSpec) => {
  await s.finish(spec, { [RULES]: nine(await s.read(spec, RULES)) })
  assert.match(await s.textOf('doc-rules'), /Open at nine/)
}

test('after work that failed, the person’s next message can change the same document, as it is then', async t => {
  const s = await setup(t)
  await s.send((await s.start()).spec, FAILS)
  await s.edit('doc-rules', 'Open at eight on Monday.')
  const { spec } = await s.start(NEXT)
  assert.match(await s.read(spec, RULES), /Open at eight on Monday\./)
  await changesNow(s, spec)
})

test('after work from the app that failed, the next message in the app can change the same document', async t => {
  const s = await setup(t)
  await s.send((await s.ask()).spec, FAILS)
  await changesNow(s, (await s.ask({ message: 'Try again', sources: [] })).spec)
})

test('when the next work fails too, the message after it can still change the document', async t => {
  const s = await setup(t)
  await s.send((await s.start()).spec, FAILS)
  await s.send((await s.start(NEXT)).spec, FAILS)
  await changesNow(s, (await s.start(NEXT)).spec)
})

for (const [what, end, next] of [
  ['the person stopped the work', async (s, spec) => {
    await s.stop(spec.id)
    await s.send(spec, stopped)
  }, {}],
  ['the work was done', (s, spec) => s.finish(spec, {}), {}],
  ['the work failed and other work was done since', async (s, spec) => {
    await s.send(spec, FAILS)
    await s.finish((await s.start({ message: 'What does it say?', sources: [], chosen: [] })).spec, {})
  }, {}],
  ['the work failed and work without the right failed since', async (s, spec) => {
    await s.send(spec, FAILS)
    await s.send((await s.start({ message: 'What does it say?', sources: [], chosen: [] })).spec, FAILS)
  }, {}],
  ['the work failed and the message holds text from someone else', (s, spec) => s.send(spec, FAILS), { quoted: [[0, 3]] }],
  ['the work failed and another person had started it', async (s, spec) => {
    await s.send(spec, FAILS)
    const other = await testSignIn(s.app, s.platform)
    await markRun(s.platform.db, spec.id, { startedBy: other.accountId })
    await assert.rejects(s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-1', agent: 'claude', ...NEXT }), { status: 404, code: 'not_found' })
  }, { sessionId: 'ses-2' }],
  ['the work failed and the message is about another issue', (s, spec) => s.send(spec, FAILS), { issueId: 'ISS-1' }],
  ['the work failed and the message brings the document along itself', (s, spec) => s.send(spec, FAILS), { sources: ['doc-rules'] }],
  ['the work failed and a new proposal was agreed to', (s, spec) => s.send(spec, FAILS), { chosen: [] }],
] satisfies [string, (s: Ended, spec: RunSpec) => Promise<unknown>, Partial<Parameters<RunsHandle['start']>[1]>][]) test(`the next message gets no right to change the document when ${what}`, async t => {
  const s = await setup(t)
  await s.write('issues', 'ISS-1', 'put', { title: 'Open later' })
  await end(s, (await s.start()).spec)
  const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-1', agent: 'claude', ...NEXT, ...next })
  assert.deepEqual(run.chosen, [])
})

test('the next message with a file from someone else gets no right to change the document', async t => {
  const s = await setup(t)
  await s.send((await s.start()).spec, FAILS)
  const file = await s.files.put(s.accountId, { name: 'letter.txt', body: Buffer.from('Open at nine.'), source: 'channel', outside: true })
  const { run } = await s.start({ ...NEXT, inputs: [{ fileId: file.id, path: 'inputs/letter.txt' }] })
  assert.deepEqual(run.chosen, [])
})

test('the next message after work that failed can change the documents of that work and no others', async t => {
  const s = await setup(t)
  await s.write('documents', 'doc-hours', 'put', { title: 'Hours', body: body('Close at eight.') })
  await s.send((await s.start()).spec, FAILS)
  const { run } = await s.start({ ...NEXT, sources: ['doc-hours'] })
  assert.deepEqual(run.chosen, ['doc-rules'])
})

test('after a new agreed proposal only its document can be changed, also when that work fails', async t => {
  const s = await setup(t)
  await s.write('documents', 'doc-hours', 'put', { title: 'Hours', body: body('Close at eight.') })
  await s.send((await s.start()).spec, FAILS)
  const agreed = await s.start({ sources: ['doc-hours'], chosen: ['doc-hours'] })
  assert.deepEqual(agreed.run.chosen, ['doc-hours'])
  await s.send(agreed.spec, FAILS)
  assert.deepEqual((await s.start(NEXT)).run.chosen, ['doc-hours'])
})

for (const [what, change] of [['closed to Legan', s => s.write('documents', 'doc-rules', 'patch', { issue: 'SHUT-1' })], ['deleted', s => s.write('documents', 'doc-rules', 'delete')]] satisfies [string, (s: Ended) => Promise<void>][]) test(`a document that was ${what} since the work failed is not given to the next work`, async t => {
  const s = await setup(t)
  await s.write('issues', 'SHUT-1', 'put', { title: 'Pay', importedPrivate: true, project: null })
  await s.send((await s.start()).spec, FAILS)
  await change(s)
  const { spec } = await s.start(NEXT)
  assert.deepEqual(spec.inputs, [])
  assert.doesNotMatch(spec.prompt, /Open at eight/)
})

test('of two messages at once after work that failed, one gets the right to change the document', async t => {
  const s = await setup(t)
  await s.send((await s.start()).spec, FAILS)
  const both = await Promise.allSettled(['one', 'two'].map(requestId => s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-1', requestId, agent: 'claude', ...NEXT })))
  assert.deepEqual(both.flatMap(one => (one.status === 'fulfilled' ? one.value.chosen : [])), ['doc-rules'])
  assert.equal(both.filter(({ status }) => status === 'rejected').length, 1)
})

test('a late result of work whose computer went away does not write over what the next work changed', async t => {
  const s = await setup(t)
  const first = await s.start()
  const given = await s.read(first.spec, RULES)
  await s.send(first.spec, { type: 'started' })
  const uploaded = await s.upload(first.spec, { [RULES]: given.replace('eight', 'eleven') })
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(s.accountId, first.run.id))?.state, 'lost')
  await changesNow(s, (await s.start(NEXT)).spec)
  await s.send(first.spec, { seq: 2, type: 'done', text: 'Done.', files: uploaded })
  await s.settleAgain(first.run.id, 'late')
  assert.equal(await s.textOf('doc-rules'), AFTER)
})

const ENDS: Record<string, (s: Ended, spec: RunSpec, changed: Record<string, string>) => Promise<unknown>> = {
  'stopped with a draft that is not checked yet': async (s, spec, changed) => {
    await s.upload(spec, changed, true)
    await s.stop(spec.id)
    await s.send(spec, stopped)
  },
  'failed with a draft that is not checked yet': async (s, spec, changed) => {
    await s.upload(spec, changed, true)
    await s.send(spec, FAILS)
  },
  'done with a result that is not checked': async (s, spec, changed) => s.send(spec, { type: 'done', text: 'Done.', files: await s.upload(spec, changed), unchecked: true }),
}
for (const [how, end] of Object.entries(ENDS)) test(`work changes no document when it is ${how}`, async t => {
  const s = await setup(t)
  const { run, spec } = await s.start()
  await end(s, spec, { [RULES]: nine(await s.read(spec, RULES)) })
  await s.settleAgain(run.id, 'late')
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  assert.deepEqual(await s.history('doc-rules'), [])
  assert.doesNotMatch(await s.said(), /updated “Shop rules”/)
})

const HOURS = 'documents/Opening hours.md'
const byHand = async (t: TestContext, place: Record<string, unknown> = { issue: 'ISS-1' }, resources: string[] = []) => {
  const s = await setup(t)
  await s.write('projects', 'PRJ-1', 'put', { name: 'Shop', resources })
  await s.write('issues', 'ISS-1', 'put', { title: 'Open later', project: 'PRJ-1' })
  await s.write('issues', 'SHUT-1', 'put', { title: 'Pay', importedPrivate: true, project: null })
  await s.write('documents', 'doc-rules', 'patch', place)
  await s.write('documents', 'doc-hours', 'put', { title: 'Opening hours', body: body('Open at eight.'), ...place })
  return s
}
const BOTH = { issueId: 'ISS-1', sources: ['doc-rules', 'doc-hours'] }
const PICKED = { ...BOTH, addedByHand: ['doc-rules'] }
const onlyRulesChange = async (s: Ended, spec: RunSpec) => {
  assert.deepEqual(spec.inputs.map(({ path }) => path), [RULES])
  await s.finish(spec, { [RULES]: nine(await s.read(spec, RULES)), [HOURS]: 'Be kind.\n\nOpen at nine.\n' })
  assert.deepEqual([await s.textOf('doc-rules'), await s.textOf('doc-hours')], [AFTER, BEFORE])
  assert.deepEqual((await s.history('doc-rules')).map(({ reason }) => reason), ['agent', 'saved'])
  assert.deepEqual([await s.history('doc-hours'), await s.live()], [[], ['doc-hours', 'doc-rules']])
}

for (const [what, place, resources] of [
  ['of the project', { project: 'PRJ-1' }, []],
  ['among the resources of the project', {}, ['doc-rules', 'doc-hours']],
  ['of the issue', { issue: 'ISS-1' }, []],
] satisfies [string, Record<string, unknown>, string[]][]) test(`of two documents ${what}, the one that the person added by hand gets the change as its next version and the other stays as it was`, async t => {
  const s = await byHand(t, place, resources)
  await onlyRulesChange(s, (await s.ask(PICKED)).spec)
})

test('a document of the issue that the person added by hand can be changed when the project of the issue is deleted', async t => {
  const s = await byHand(t)
  await s.write('projects', 'PRJ-1', 'delete')
  await onlyRulesChange(s, (await s.ask(PICKED)).spec)
})

for (const [what, sent, chosen] of [
  ['no list of documents added by hand', {}, ['doc-loose']],
  ['an empty list of documents added by hand', { addedByHand: [] }, ['doc-loose']],
  ['a list with one document of the issue', { addedByHand: ['doc-rules'] }, ['doc-rules', 'doc-loose']],
  ['a list with an issue', { addedByHand: ['ISS-2'] }, ['doc-loose']],
  ['a list with a document that is not among the sources', { addedByHand: ['doc-other'] }, ['doc-loose']],
] satisfies [string, Record<string, unknown>, string[]][]) test(`in a request with ${what}, the work can change ${chosen.length > 1 ? 'that document and the one' : 'only the document'} outside the issue`, async t => {
  const s = await byHand(t)
  await s.write('issues', 'ISS-2', 'put', { title: 'Close later' })
  for (const [id, place] of [['doc-loose', {}], ['doc-other', { issue: 'ISS-1' }]] as const) await s.write('documents', id, 'put', { title: id, body: body('Open at eight.'), ...place })
  const { run, spec } = await s.ask({ issueId: 'ISS-1', sources: ['doc-rules', 'doc-hours', 'doc-loose', 'ISS-2'], ...sent })
  assert.deepEqual(run.chosen, chosen)
  assert.deepEqual(run.sources, ['doc-rules', 'doc-hours', 'doc-loose', 'ISS-2'])
  assert.equal(spec.inputs.length, chosen.length)
  assert.doesNotMatch(JSON.stringify(spec), /doc-other/)
})

for (const way of ['a start', 'an answer'] as const) test(`${way} takes only documents that the person can read`, async t => {
  const s = await byHand(t)
  const other = await testSignIn(s.app, s.platform)
  await s.write('documents', 'doc-theirs', 'put', { title: 'Their list', body: body('Count to eight.') }, other.accountId)
  await s.write('documents', 'doc-shut', 'put', { title: 'Pay list', body: body('Ann earns eight.'), issue: 'SHUT-1' })
  await s.write('documents', 'doc-gone', 'put', { title: 'Old list', body: body('Count to eight.'), issue: 'ISS-1' })
  await s.write('documents', 'doc-gone', 'delete')
  const replyFor = async (id: string, listed: boolean) => {
    const [requestId, sessionId] = [crypto.randomUUID(), crypto.randomUUID()]
    const carried = { requestId, sources: [id], ...(listed && { addedByHand: [id] }) }
    let path = ''
    if (way === 'an answer') {
      const { run, spec } = await s.ask({ issueId: 'ISS-1', sessionId, sources: [] })
      assert.equal(await s.send(spec, { type: 'question', text: 'From when?' }), 200)
      path = `/${run.id}/answer`
    }
    const { status, text } = await s.request(path, path ? { ...carried, text: 'From Monday' } : asked({ issueId: 'ISS-1', sessionId, ...carried }))
    assert.equal(status, 200, text)
    const { run } = JSON.parse(text) as { run: RunView }
    assert.deepEqual([run.sources, run.chosen, run.inputs], [[id], [], []])
    await s.stop(run.id)
    return [[run.id, 'RUN'], [requestId, 'REQUEST'], [sessionId, 'SESSION'], [id, 'DOCUMENT']].reduce((said, [from = '', to = '']) => said.replaceAll(from, to), text)
  }
  const expected = await replyFor('doc-none', false)
  for (const id of ['doc-none', 'doc-gone', 'doc-shut', 'doc-theirs']) assert.equal(await replyFor(id, true), expected, id)
})

test('work that is tried again can still change the document that the person added by hand', async t => {
  const s = await byHand(t)
  const { run, spec } = await s.ask(PICKED)
  assert.equal(await s.send(spec, FAILS), 200)
  await onlyRulesChange(s, (await s.post(`/${run.id}/rerun`, { requestId: 'again-1' })).spec)
})

test('work that starts anew begins with its own list of documents added by hand', async t => {
  const s = await byHand(t)
  const { run, spec } = await s.ask(PICKED)
  assert.deepEqual(run.chosen, ['doc-rules'])
  assert.equal(await s.send(spec, FAILS), 200)
  await markRun(s.platform.db, run.id, { startedBy: 'acc_another' })
  const again = await s.post(`/${run.id}/rerun`, { requestId: 'again-1' })
  assert.notEqual(again.run.sessionId, run.sessionId)
  assert.deepEqual([again.run.sources, again.run.chosen, again.spec.inputs], [[], [], []])
  await s.finish(again.spec, { [RULES]: 'Be kind.\n\nOpen at nine.\n' })
  assert.deepEqual([await s.textOf('doc-rules'), await s.history('doc-rules')], [BEFORE, []])
})

test('the answer to a question keeps the right to change the document that the person added by hand', async t => {
  const s = await byHand(t)
  const { run, spec } = await s.ask(PICKED)
  assert.equal(await s.send(spec, { type: 'question', text: 'From when?' }), 200)
  await onlyRulesChange(s, (await s.post(`/${run.id}/answer`, { requestId: 'answer-1', text: 'From Monday' })).spec)
})

test('a document of the issue that the person adds by hand to an answer can be changed, and one that comes along with the answer stays as it was', async t => {
  const s = await byHand(t)
  const { run, spec } = await s.ask({ ...BOTH, sources: [] })
  assert.equal(await s.send(spec, { type: 'question', text: 'Which one?' }), 200)
  const { sources, addedByHand } = PICKED
  await onlyRulesChange(s, (await s.post(`/${run.id}/answer`, { requestId: 'answer-1', text: 'These rules', sources, addedByHand })).spec)
})

for (const what of ['document', 'issue'] as const) test(`a document that the person added by hand stays as it was when the ${what} holds text from someone else`, async t => {
  const s = await byHand(t)
  if (what === 'document') await s.write('documents', 'doc-rules', 'patch', { outside: true })
  else await s.write('issues', 'ISS-1', 'patch', { outside: true })
  const { spec } = await s.ask(PICKED)
  assert.deepEqual(spec.inputs.map(({ path }) => path), what === 'document' ? [] : [RULES])
  await s.finish(spec, { [RULES]: 'Be kind.\n\nOpen at nine.\n' })
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  assert.deepEqual((await s.history('doc-rules')).filter(({ reason }) => reason === 'agent'), [])
})

test('a document that the person added by hand stays as it was once it is closed to Legan', async t => {
  const s = await byHand(t)
  const { run, spec } = await s.ask(PICKED)
  const given = await s.read(spec, RULES)
  await s.write('documents', 'doc-rules', 'patch', { issue: 'SHUT-1' })
  await s.finish(spec, { [RULES]: nine(given) })
  assert.equal(await s.textOf('doc-rules'), BEFORE)
  const comments = await s.comments(run.id)
  assert.match(comments, /^A document became private while Legan worked, so /m)
  assert.doesNotMatch(comments, /Shop rules|doc-rules/)
})

test('of two documents added by hand, the work can change the one that is still there', async t => {
  const s = await byHand(t)
  await s.write('documents', 'doc-old', 'put', { title: 'Old list', body: body('Count to eight.'), issue: 'ISS-1' })
  const run = await s.queue('', asked({ issueId: 'ISS-1', sources: ['doc-rules', 'doc-old', 'doc-hours'], addedByHand: ['doc-rules', 'doc-old'] }))
  assert.deepEqual(run.chosen, ['doc-rules', 'doc-old'])
  await s.write('documents', 'doc-old', 'delete')
  assert.deepEqual(await s.poll(), [])
  const spec = await s.claim()
  const taken = await s.runs.get(s.accountId, run.id)
  assert.deepEqual([taken?.sources, taken?.chosen], [['doc-rules', 'doc-hours'], ['doc-rules']])
  await onlyRulesChange(s, spec)
  assert.equal((await s.record('doc-old'))?.data ?? null, null)
})
