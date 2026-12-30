import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { SessionActivity, VersionChecks } from '../../../../shared/index.ts'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../machines/index.ts'
import { runs, type RunsHandle } from '../runs/index.ts'
import { advanceRunRevision } from '../runs/testing/chosen.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { keepGiven } from './given.ts'
import { documents, type DocumentsHandle } from './index.ts'
import { docState } from './store.ts'

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }
const RULES = 'documents/Shop rules.md'
const body = (text: string) => [{ type: 'p' as const, id: 'b1', text: 'Be kind.' }, { type: 'p' as const, id: 'b2', text }]

async function setup(t: TestContext) {
  let handles: { records: WorkspaceHandle; machines: MachinesHandle; runs: RunsHandle; documents: DocumentsHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { records: use(workspace), machines: use(machines), runs: use(runs), documents: use(documents) }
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
  const write = async (collection: string, id: string, op: 'put' | 'patch' | 'delete', data?: Record<string, unknown>) => {
    const [result] = await h.records.mutate<string>(accountId, 'browser', [{ mutationId: crypto.randomUUID(), collection, id, op, ...(data && { data }) } as never])
    assert.equal(result?.status, 'applied')
  }
  const poll = async (): Promise<RunSpec[]> => {
    const res = await app.request('/api/runner/poll', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ agents: [CLAUDE], running: [], version: LATEST_RUNNER_VERSION }) })
    return ((await res.json()) as { commands: RunnerCommand[] }).commands.flatMap(c => (c.type === 'run' ? [c.run] : []))
  }
  const claim = async (): Promise<RunSpec> => {
    const [spec] = await poll()
    assert.ok(spec)
    return spec
  }
  const start = async (more: Partial<Parameters<RunsHandle['start']>[1]> = {}) => {
    const { sources = ['doc-rules'] } = more
    const run = await h.runs.start(accountId, { startedBy: accountId, sessionId: 'ses-1', agent: 'claude', message: 'Open at nine', sources, chosen: sources, ...more })
    return { run, spec: await claim() }
  }
  const read = async (spec: RunSpec, path: string) => {
    const file = spec.inputs.find(input => input.path === path)
    assert.ok(file, path)
    return (await app.request(`/api/runner/runs/${spec.id}/inputs/${file.fileId}`, { headers: auth })).text()
  }
  const end = async (spec: RunSpec, event: Record<string, unknown>) => {
    const res = await app.request(`/api/runner/runs/${spec.id}/events`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ leaseToken: spec.leaseToken, events: [{ seq: 1, ...event }] }) })
    assert.equal(res.status, 200)
    await platform.outbox.drain()
  }
  const finish = async (spec: RunSpec, saved: Record<string, string>) => {
    const ids: string[] = []
    for (const [path, text] of Object.entries(saved)) {
      const form = new FormData()
      form.set('leaseToken', spec.leaseToken)
      form.set('path', path)
      form.set('file', new Blob([text]), path)
      const res = await app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: auth, body: form })
      ids.push(((await res.json()) as { fileId: string }).fileId)
    }
    await end(spec, { type: 'done', text: 'Done.', files: ids })
  }
  const doc = async (id: string) => (await h.records.get<string>(accountId, 'documents', id))?.data ?? {}
  const textOf = async (id: string) => ((await doc(id))['body'] as { text: string }[]).map(block => block.text).join('|')
  const versions = async (id: string) => ((await (await app.request(`/api/documents/${id}/versions`, { headers })).json()) as { versions: { n: number; reason: string; why: string | null; checks: VersionChecks | null }[] }).versions
  const live = async () => (await h.records.list(accountId, 'documents')).filter(record => !record.deleted && !record.data?.['sample']).map(record => record.id).toSorted()
  const session = async (id = 'ses-1') => (await h.records.get<string>(accountId, 'agentSessions', id))?.data as { document: string | null; documents: string[]; activities: SessionActivity[] }
  const told = async (id?: string) => (await session(id)).activities.filter(entry => 'about' in entry && entry.about === 'result').map(entry => entry.body)
  const comments = async (runId: string) => (await h.records.list<string>(accountId, 'activity')).map(record => record.data ?? {}).filter(entry => entry['run'] === runId)
  const outcome = (runId: string) => h.documents.agentOutcome(accountId, runId)
  const settleAgain = async (runId: string) => {
    await platform.db.tx(tx => platform.outbox.add(tx, 'runs.settled.documents', `${runId}:again`, { runId, accountId, state: 'done' }))
    await platform.outbox.drain()
  }
  await write('documents', 'doc-rules', 'put', { title: 'Shop rules', body: body('Open at eight.') })
  return { platform, runs: h.runs, records: h.records, accountId, write, poll, claim, start, read, end, finish, doc, textOf, versions, live, session, told, comments, outcome, settleAgain }
}

const nine = (text: string) => text.replace('eight', 'nine')
const MEMO = '# Memo for staff\n\nWe open at eight.\n'

const documentPdf = [
  'If the person wants one of these documents as a PDF, make no PDF of it yourself, and do not write that a PDF is attached or missing: Legan makes PDFs from its documents.',
  'If they want that PDF and you leave the document as it is, tell them that they can download it as a PDF in Legan.',
  'If they want that PDF and Legan keeps your change as a version, tell them that they can download the document as a PDF in Legan after they choose to use that version.',
]
const slidesPdf = 'Make no PDF of the slides, and do not promise one.'

for (const [what, sources, expected] of [
  ['one document', ['doc-rules'], documentPdf],
  ['slides alone', ['deck-1'], [slidesPdf]],
  ['a document and slides', ['doc-rules', 'deck-1'], [...documentPdf, slidesPdf]],
  ['no documents', [], []],
] as const) {
  test(`the PDF rules for files that came with the request cover ${what}`, async t => {
    const s = await setup(t)
    const slides = [{ id: 's1', layout: 'title', title: 'Open at eight', body: '', notes: '', source: '' }]
    await s.write('documents', 'deck-1', 'put', { title: 'Opening', kind: 'deck', body: [], slides })
    const { spec } = await s.start({ sources: [...sources] })
    const lines = spec.prompt.split('\n')
    const kept = lines.findIndex(line => line.startsWith('If these rules say that part of this work comes from someone else,'))
    assert.equal(kept >= 0, sources.length > 0)
    assert.deepEqual(lines.filter(line => documentPdf.includes(line) || line === slidesPdf), expected)
    if (sources.length) assert.deepEqual(lines.slice(kept + 1, kept + 1 + expected.length), expected)
  })
}

test('work on a document that came with it saves the change as the next version of that document, and makes no second one', async t => {
  const s = await setup(t)
  await s.write('issues', 'ISS-1', 'put', { title: 'Open later' })
  const { run, spec } = await s.start({ issueId: 'ISS-1' })
  assert.deepEqual(spec.inputs.map(input => input.path), [RULES])
  assert.match(spec.prompt, /documents\/Shop rules\.md is the document “Shop rules”/)
  assert.match(spec.prompt, /Say that a document was changed only if you saved the change in its own file here\. In your reply, call each document by its title, never by a file name, an id or a version mark\./)
  assert.match(spec.prompt, /Documents to use\. Their text is below, and each is also a file in this folder\.\n- Shop rules/)
  assert.doesNotMatch(spec.prompt, /they are not in this folder/)
  await s.finish(spec, { [RULES]: nine(await s.read(spec, RULES)) })
  assert.equal(await s.textOf('doc-rules'), 'Be kind.|Open at nine.')
  assert.deepEqual((await s.versions('doc-rules')).map(v => [v.n, v.reason]), [[2, 'agent'], [1, 'saved']])
  assert.deepEqual(await s.live(), ['doc-rules'])
  const comments = await s.comments(run.id)
  assert.deepEqual(comments.map(entry => [entry['text'], entry['document'], entry['attach']]).toSorted(), [
    ['Done.', undefined, []],
    ['Legan updated “Shop rules”. The earlier text is kept in the document’s history.', 'doc-rules', []],
  ])
  assert.deepEqual(await s.told(), [])
  assert.deepEqual(await s.outcome(run.id), { document: 'doc-rules', applied: true, results: [{ document: 'doc-rules', version: 2, applied: true, file: RULES, checks: null }] })
  assert.deepEqual([(await s.session()).document, (await s.session()).documents, (await s.records.issue(s.accountId, 'ISS-1'))?.document ?? null], [null, ['doc-rules'], null])
  await s.settleAgain(run.id)
  assert.equal((await s.versions('doc-rules')).length, 2)
})

test('a memo made from a document is a new document, the old one stays as it was, and Legan says so once', async t => {
  const s = await setup(t)
  await s.write('issues', 'ISS-1', 'put', { title: 'Tell the staff' })
  const { run, spec } = await s.start({ issueId: 'ISS-1', message: 'Write a memo from Shop rules' })
  await s.finish(spec, { 'report.md': MEMO })
  assert.equal(await s.textOf('doc-rules'), 'Be kind.|Open at eight.')
  assert.deepEqual(await s.live(), [`doc-${run.id}`, 'doc-rules'].toSorted())
  assert.deepEqual(await s.told(), ['Legan didn’t change “Shop rules”.'])
  assert.equal((await s.outcome(run.id))?.unchanged, 'Legan didn’t change “Shop rules”.')
  await s.settleAgain(run.id)
  assert.deepEqual(await s.told(), ['Legan didn’t change “Shop rules”.'])
})

test('Legan says that a document was not changed when only another file was saved, and nothing when no file was', async t => {
  const s = await setup(t)
  const first = await s.start()
  await s.finish(first.spec, { 'shop-rules.md': 'Open at nine.\n' })
  assert.deepEqual(await s.told(), ['Legan didn’t change “Shop rules”.'])
  const second = await s.start({ sessionId: 'ses-2', message: 'What does it say?' })
  await s.finish(second.spec, {})
  assert.deepEqual([await s.told('ses-2'), await s.live()], [[], ['doc-rules']])
})

test('a file that is saved again with the same text makes no version', async t => {
  const s = await setup(t)
  const { spec } = await s.start()
  await s.finish(spec, { [RULES]: `${await s.read(spec, RULES)}\n\n` })
  assert.deepEqual((await s.versions('doc-rules')).length, 0)
  assert.deepEqual(await s.told(), ['Legan didn’t change “Shop rules”.'])
})

test('a document that a one-page tool changed has its pages counted, and one that it left as it was has not', async t => {
  const s = await setup(t)
  const uncountable = body('会议')
  await s.write('documents', 'doc-names', 'put', { title: 'Names', body: uncountable })
  await s.write('documents', 'doc-lease', 'put', { title: 'Lease', body: body('Point 1 on the lease.') })
  const { run, spec } = await s.start({ tool: { id: 'one-page-brief' }, message: 'Reader: Board', sources: ['doc-names', 'doc-lease'] })
  const docs = (await Promise.all(['doc-names', 'doc-lease'].map(async id => docState(await s.records.get(s.accountId, 'documents', id))))).filter(doc => doc !== null)
  await keepGiven(s.platform.db, s.accountId, { runId: run.id, sessionId: 'ses-1' }, docs, docs.map(doc => ({ doc, path: `documents/${doc.title}.md` })), s.platform.clock.now())
  const long = Array.from({ length: 50 }, (_, i) => `Point ${i + 1} on the lease.`).join('\n\n')
  await s.finish(spec, { 'documents/Names.md': `${uncountable.map(({ text }) => text).join('\n\n')}\n`, 'documents/Lease.md': `${long}\n` })
  assert.deepEqual(await s.versions('doc-names'), [])
  assert.deepEqual((await s.versions('doc-lease'))[0]?.checks, { ran: false, entries: [{ says: 'The file is 2 pages long, not one. Shorten it before you send it, or ask Legan to.', where: '', source: 'Counted in the PDF that Legan makes', quote: '' }] })
  assert.deepEqual(s.platform.logs.filter(line => line['event'] === 'documents.pages_not_counted'), [])
})

test('an edit by the person during the work is not overwritten, and Legan’s text is kept as a version', async t => {
  const s = await setup(t)
  const { run, spec } = await s.start()
  const given = await s.read(spec, RULES)
  await s.write('documents', 'doc-rules', 'patch', { title: 'House rules' })
  const { rev = 0 } = (await s.records.get(s.accountId, 'documents', 'doc-rules')) ?? {}
  await s.records.mutate(s.accountId, 'server:documents', [{ mutationId: 'documents:person', collection: 'documents', id: 'doc-rules', op: 'patch', baseRev: rev, data: { body: body('Open at ten.') } }])
  await s.finish(spec, { [RULES]: nine(given) })
  assert.equal(await s.textOf('doc-rules'), 'Be kind.|Open at ten.')
  assert.equal((await s.versions('doc-rules'))[0]?.reason, 'agent_not_applied')
  assert.match((await s.told()).join('\n'), /^“House rules” was edited while Legan worked, so Legan’s version was not applied and nothing was overwritten\.[^\n]*$/)
  const outcome = await s.outcome(run.id)
  assert.deepEqual([outcome?.applied, outcome?.results[0]?.why, outcome?.unchanged], [false, '“House rules” was edited while Legan worked, so this version was not applied.', undefined])
})

test('a file that is saved again with only other blank space makes no version, also when the person edited the document during the work', async t => {
  const s = await setup(t)
  const { spec } = await s.start()
  const given = await s.read(spec, RULES)
  const { rev = 0 } = (await s.records.get(s.accountId, 'documents', 'doc-rules')) ?? {}
  await s.records.mutate(s.accountId, 'server:documents', [{ mutationId: 'documents:person', collection: 'documents', id: 'doc-rules', op: 'patch', baseRev: rev, data: { body: body('Open at ten.') } }])
  const before = await s.versions('doc-rules')
  await s.finish(spec, { [RULES]: `\n${given}\n\n` })
  assert.equal(await s.textOf('doc-rules'), 'Be kind.|Open at ten.')
  assert.deepEqual(await s.versions('doc-rules'), before)
  assert.deepEqual(await s.told(), ['Legan didn’t change “Shop rules”.'])
})

for (const [what, text] of [['nothing', ''], ['only blank lines', '\n \n\n'], ['only a hidden note', '<!-- nothing left -->\n']] as const) test(`a file that comes back with ${what} does not empty the document, and Legan says why`, async t => {
  const s = await setup(t)
  const { spec } = await s.start()
  await s.finish(spec, { [RULES]: text })
  assert.equal(await s.textOf('doc-rules'), 'Be kind.|Open at eight.')
  assert.deepEqual(await s.versions('doc-rules'), [])
  assert.deepEqual(await s.told(), ['Legan’s changes to “Shop rules” were not applied, because Shop rules.md has a problem:\n- Shop rules.md: is empty\nAsk Legan to fix Shop rules.md, or make the change yourself. The file is attached.'])
})

test('slides that come back with no slide leave the deck as it was', async t => {
  const s = await setup(t)
  const slides = [{ id: 's1', layout: 'title', title: 'Open at eight', body: '', notes: '', source: '' }]
  await s.write('documents', 'deck-1', 'put', { title: 'Opening', kind: 'deck', body: [], slides })
  const { spec } = await s.start({ sources: ['deck-1'] })
  await s.finish(spec, { 'documents/Opening.json': '{"slides":[]}' })
  assert.deepEqual((await s.doc('deck-1'))['slides'], slides)
  assert.match((await s.told()).join(), /^Legan’s changes to “Opening” were not applied, because Opening\.json has a problem:\n- Opening\.json: is empty\n/)
})

test('a document that is closed to Legan is neither given nor changed, also when it closes during the work', async t => {
  const s = await setup(t)
  await s.write('issues', 'SHUT-1', 'put', { title: 'Pay', importedPrivate: true, project: null })
  await s.write('documents', 'doc-pay', 'put', { title: 'Pay list', body: body('Ann earns eight.'), issue: 'SHUT-1' })
  const { spec } = await s.start({ sources: ['doc-rules', 'doc-pay'] })
  assert.deepEqual(spec.inputs.map(input => input.path), [RULES])
  assert.doesNotMatch(spec.prompt, /Pay list|Ann earns/)
  await s.write('documents', 'doc-rules', 'patch', { issue: 'SHUT-1' })
  await s.finish(spec, { [RULES]: nine(await s.read(spec, RULES)), 'documents/Pay list.md': 'Ann earns nine.\n' })
  assert.deepEqual([await s.textOf('doc-rules'), await s.textOf('doc-pay')], ['Be kind.|Open at eight.', 'Be kind.|Ann earns eight.'])
  assert.deepEqual((await s.versions('doc-rules')).map(v => [v.reason, v.why]), [['agent_not_applied', 'A document became private while Legan worked, so this version was not applied.']])
  const told = (await s.told()).join('\n')
  assert.match(told, /^A document became private while Legan worked, so Legan’s version was not applied and nothing was overwritten\. It is saved as version 1 in that document’s history\. To find it, open the document that became private and select Version history\. There you can compare it with the current text and restore it if you want it\./)
  assert.doesNotMatch(told, /Shop rules/)
})

test('work that holds text from someone else changes no document that came with it, and keeps its text as a version', async t => {
  const s = await setup(t)
  await s.write('issues', 'ISS-1', 'put', { title: 'A mail', outside: true })
  const { spec } = await s.start({ issueId: 'ISS-1' })
  assert.equal(spec.mode, 'outside')
  await s.finish(spec, { [RULES]: nine(await s.read(spec, RULES)) })
  assert.deepEqual([await s.textOf('doc-rules'), (await s.doc('doc-rules'))['outside']], ['Be kind.|Open at eight.', undefined])
  const [version] = await s.versions('doc-rules')
  assert.deepEqual([version?.reason, version?.why], ['agent_not_applied', 'Legan does not change “Shop rules” in work that holds text from someone else, so this version was not applied.'])
})

test('several documents get files of their own under safe names, and only what was changed gets a version', async t => {
  const s = await setup(t)
  const slides = [{ id: 's1', layout: 'title', title: 'Open at eight', body: '', notes: '', source: '' }]
  await s.write('documents', 'doc-two', 'put', { title: 'Shop: rules', body: body('Close at eight.') })
  await s.write('documents', 'doc-three', 'put', { title: 'shop rules', body: body('Rest at eight.') })
  await s.write('documents', 'doc-con', 'put', { title: 'CON', body: body('Eat at eight.') })
  await s.write('documents', 'deck-1', 'put', { title: 'Shop rules', kind: 'deck', body: [], slides })
  const { spec } = await s.start({ sources: ['doc-rules', 'doc-two', 'doc-three', 'doc-con', 'deck-1'] })
  const [third, deck] = ['documents/shop rules (3).md', 'documents/Shop rules.json']
  assert.deepEqual(spec.inputs.map(input => input.path), [RULES, 'documents/Shop rules (2).md', third, 'documents/_CON.md', deck])
  await s.finish(spec, { [third]: nine(await s.read(spec, third)), [deck]: nine(await s.read(spec, deck)) })
  assert.deepEqual([await s.textOf('doc-rules'), await s.textOf('doc-three')], ['Be kind.|Open at eight.', 'Be kind.|Rest at nine.'])
  assert.deepEqual(((await s.doc('deck-1'))['slides'] as { id: string; title: string }[]).map(slide => [slide.id, slide.title]), [['s1', 'Open at nine']])
  assert.deepEqual(await s.told(), ['Legan didn’t change “Shop rules”, “Shop: rules” and “CON”.'])
  assert.equal((await s.live()).length, 5)
})

test('a document that is too large for a file is not given as one, and the rules say that it can’t be changed here', async t => {
  const s = await setup(t)
  const { rev = 0 } = (await s.records.get(s.accountId, 'documents', 'doc-rules')) ?? {}
  await s.records.mutate(s.accountId, 'server:documents', [{ mutationId: 'documents:long', collection: 'documents', id: 'doc-rules', op: 'patch', baseRev: rev, data: { body: Array.from({ length: 6 }, (_, i) => ({ type: 'p' as const, id: `b${i}`, text: 'word '.repeat(18_000).trim() })) } }])
  const { spec } = await s.start()
  assert.deepEqual(spec.inputs, [])
  assert.match(spec.prompt, /Legan can’t change the documents that came with this request in this work\./)
  await s.finish(spec, { 'report.md': MEMO })
  assert.deepEqual(await s.told(), ['Legan didn’t change “Shop rules”.'])
})

test('a changed file that can’t be read, or whose document was deleted, is handed back with the reason', async t => {
  const s = await setup(t)
  const slides = [{ id: 's1', layout: 'title', title: 'Open at eight', body: '', notes: '', source: '' }]
  await s.write('documents', 'deck-1', 'put', { title: 'Opening', kind: 'deck', body: [], slides })
  const { spec } = await s.start({ sources: ['doc-rules', 'deck-1'] })
  const text = await s.read(spec, RULES)
  await s.write('documents', 'doc-rules', 'delete')
  await s.finish(spec, { [RULES]: nine(text), 'documents/Opening.json': '{' })
  const told = await s.told()
  assert.match(told[0] ?? '', /the document was deleted while it worked, so its changes were not applied\. The file is attached\.$/)
  assert.match(told[1] ?? '', /^Legan’s changes to “Opening” were not applied, because Opening\.json has a problem:/)
  assert.equal(told.length, 2)
  assert.deepEqual((await s.doc('deck-1'))['slides'], slides)
})

test('a later message in the same conversation can change the document only when it brings it again, and otherwise reads it as it is then', async t => {
  const s = await setup(t)
  const first = await s.start()
  await s.finish(first.spec, { [RULES]: nine(await s.read(first.spec, RULES)) })
  const second = await s.start({ message: 'And close at five', sources: [] })
  assert.deepEqual(second.spec.inputs, [])
  assert.match(second.spec.prompt, /Open at nine\./)
  assert.match(second.spec.prompt, /Legan can’t change the documents that came with this request in this work\./)
  await s.finish(second.spec, { [RULES]: 'Be kind.\n\nOpen at nine.\n\nClose at five.\n' })
  assert.equal(await s.textOf('doc-rules'), 'Be kind.|Open at nine.')
  const third = await s.start({ message: 'Close at five' })
  await s.finish(third.spec, { [RULES]: `${await s.read(third.spec, RULES)}\nClose at five.\n` })
  assert.equal(await s.textOf('doc-rules'), 'Be kind.|Open at nine.|Close at five.')
  const fourth = await s.start({ message: 'Write a memo from it', sources: [] })
  await s.finish(fourth.spec, { 'report.md': MEMO })
  assert.deepEqual([await s.live(), (await s.versions('doc-rules')).length], [[`doc-${fourth.run.id}`, 'doc-rules'].toSorted(), 3])
  const fifth = await s.start({ message: 'Open at eight again' })
  assert.deepEqual(fifth.spec.inputs.map(input => input.path), ['report.md', RULES])
  assert.match(fifth.spec.prompt, /This conversation already has the document “Memo for staff”/)
})

test('work that fails changes nothing, and trying it again gives the document as it is then', async t => {
  const s = await setup(t)
  const { run, spec } = await s.start()
  await s.end(spec, { type: 'failed', error: 'It broke.' })
  assert.deepEqual([await s.versions('doc-rules'), await s.told()], [[], []])
  await s.runs.rerun(s.accountId, run.id)
  const again = await s.claim()
  await s.finish(again, { [RULES]: nine(await s.read(again, RULES)) })
  assert.equal(await s.textOf('doc-rules'), 'Be kind.|Open at nine.')
})

const ANEW = 'rather than starting over. report.md is the exception: Legan has just saved the document’s current text in it, so what an earlier attempt changed there may be gone. Compare it with the request and make only the changes that are missing.'

for (const end of ['stopped', 'failed'] as const) test(`work on a document that ${end === 'stopped' ? 'was stopped' : 'failed'} is told on the repeat that its file holds the current text`, async t => {
  const s = await setup(t)
  const { run, spec } = await s.start({ sources: [], documentId: 'doc-rules' })
  assert.deepEqual(spec.inputs.map(input => input.path), ['report.md'])
  assert.doesNotMatch(spec.prompt, /is the exception/)
  if (end === 'stopped') await s.runs.stop(s.accountId, run.id)
  await s.end(spec, end === 'stopped' ? { type: 'stopped' } : { type: 'failed', error: 'It broke.' })
  await s.runs.rerun(s.accountId, run.id)
  const again = await s.claim()
  assert.match(await s.read(again, 'report.md'), /Be kind\./)
  assert.ok(again.prompt.includes(ANEW), again.prompt)
})

test('work on slides that failed is told on the repeat that their file holds the current slides', async t => {
  const s = await setup(t)
  const slides = [{ id: 's1', layout: 'title', title: 'Open at eight', body: '', notes: '', source: '' }]
  await s.write('documents', 'deck-1', 'put', { title: 'Opening', kind: 'deck', body: [], slides })
  const { run, spec } = await s.start({ sources: [], documentId: 'deck-1' })
  assert.deepEqual(spec.inputs.map(input => input.path), ['deck.json'])
  assert.doesNotMatch(spec.prompt, /is the exception/)
  await s.end(spec, { type: 'failed', error: 'It broke.' })
  await s.runs.rerun(s.accountId, run.id)
  const again = await s.claim()
  assert.match(await s.read(again, 'deck.json'), /Open at eight/)
  assert.ok(again.prompt.includes('rather than starting over. deck.json is the exception: Legan has just saved the current slides in it, so what an earlier attempt changed there may be gone. Compare it with the request and make only the changes that are missing.'), again.prompt)
})

test('a repeat without a document to change names no file that is written anew', async t => {
  const s = await setup(t)
  const { run, spec } = await s.start({ message: 'Write a memo', sources: [] })
  await s.end(spec, { type: 'failed', error: 'It broke.' })
  await s.runs.rerun(s.accountId, run.id)
  const { prompt } = await s.claim()
  assert.match(prompt, /rather than starting over\.\n/)
  assert.doesNotMatch(prompt, /is the exception/)
})

test('a tool that makes a new document gets no file to change', async t => {
  const s = await setup(t)
  const { spec } = await s.start({ tool: { id: 'client-memo' } })
  assert.deepEqual(spec.inputs, [])
  assert.doesNotMatch(spec.prompt, /documents\/Shop rules/)
})

for (const change of ['deleted', 'closed'] as const) test(`a project document ${change} while work waits leaves the other file and its base intact`, async t => {
  const s = await setup(t)
  await s.write('projects', 'p-1', 'put', { name: 'Opening', resources: ['doc-hours'] })
  await s.write('issues', 'OPEN', 'put', { title: 'Plan', project: 'p-1' })
  await s.write('issues', 'OTHER', 'put', { title: 'Notes', importedPrivate: true, project: 'p-1' })
  await s.write('documents', 'doc-hours', 'put', { title: 'Holiday hours', issue: 'OTHER', body: body('Open on Sunday.') })
  const sources = ['doc-rules', 'doc-hours']
  const run = await s.runs.start(s.accountId, { sessionId: 'ses-1', message: 'Revise', issueId: 'OPEN', sources, chosen: sources })
  const paths = async () => (await s.platform.db.query<{ document_id: string; path: string | null; base_rev: string; base_sha256: string }>('select document_id, path, base_rev, base_sha256 from documents_given where run_id = $1 order by document_id', [run.id])).rows
  const [hours, rules] = await paths()
  assert.ok(hours?.path && rules?.path)
  if (change === 'deleted') await s.write('documents', 'doc-hours', 'delete')
  else await s.write('issues', 'OTHER', 'patch', { project: null })
  assert.deepEqual(await s.poll(), [])
  const spec = await s.claim()
  assert.deepEqual(await paths(), [{ ...hours, path: null }, rules])
  assert.deepEqual(spec.inputs.map(f => [f.path, f.fileId]), run.inputs.filter(f => f.path === RULES).map(f => [f.path, f.fileId]))
  assert.deepEqual((await s.runs.get(s.accountId, run.id))?.chosen, ['doc-rules'])
  assert.match(spec.prompt, /Something attached to this work has since been deleted or closed to Legan/)
  assert.doesNotMatch(JSON.stringify(spec), /Holiday hours|Sunday|doc-hours/)
  if (change === 'closed') await s.write('issues', 'OTHER', 'patch', { project: 'p-1' })
  await s.finish(spec, { [hours.path]: 'Open on Monday.', [RULES]: nine(await s.read(spec, RULES)) })
  assert.equal(await s.textOf('doc-rules'), 'Be kind.|Open at nine.')
  if (change === 'closed') {
    assert.equal(await s.textOf('doc-hours'), 'Be kind.|Open on Sunday.')
    assert.deepEqual(await s.versions('doc-hours'), [])
  }
  assert.doesNotMatch(JSON.stringify([await s.told(), await s.outcome(run.id)]), /Holiday hours|doc-hours/)
})

for (const change of ['deleted', 'closed'] as const) test(`work ends when the document selected by its issue is ${change} while it waits`, async t => {
  const s = await setup(t)
  await s.write('issues', 'OPEN', 'put', { title: 'Plan', document: 'doc-rules' })
  const run = await s.runs.start(s.accountId, { sessionId: 'ses-1', issueId: 'OPEN', message: 'Revise' })
  assert.ok(run.inputs.some(input => input.path === 'report.md'))
  if (change === 'deleted') await s.write('documents', 'doc-rules', 'delete')
  else {
    await s.write('issues', 'OTHER', 'put', { title: 'Notes', importedPrivate: true })
    await s.write('documents', 'doc-rules', 'patch', { issue: 'OTHER' })
  }
  assert.deepEqual(await s.poll(), [])
  assert.equal((await s.runs.get(s.accountId, run.id))?.error, change === 'deleted' ? 'Its document was deleted before the work started. Restore it, then send the work again.' : 'Its document comes from an issue that became private before the work started. Share that issue with Legan, then try again.')
})

test('a newer revision of waiting work keeps the prompt and the path of its document together', async t => {
  const s = await setup(t)
  await s.write('issues', 'OPEN', 'put', { title: 'Plan' })
  const run = await s.runs.start(s.accountId, { sessionId: 'ses-1', issueId: 'OPEN', message: 'Revise', sources: ['doc-rules'], chosen: ['doc-rules'] })
  const path = async () => (await s.platform.db.query<{ path: string }>('select path from documents_given where run_id = $1', [run.id])).rows[0]?.path
  assert.equal(await path(), RULES)
  await s.write('documents', 'doc-rules', 'delete')
  const { get } = s.records
  let changed = false
  t.mock.method(s.records, 'get', async (...args: Parameters<typeof get>) => {
    if (!changed && args[1] === 'issues' && args[2] === 'OPEN' && !args[3]?.tx) {
      changed = true
      await advanceRunRevision(s.platform.db, run.id)
    }
    return get(...args)
  })
  assert.deepEqual(await s.poll(), [])
  assert.ok(changed)
  assert.equal(await path(), RULES)
  assert.deepEqual(await s.poll(), [])
  assert.equal(await path(), null)
  assert.deepEqual((await s.claim()).inputs, [])
})
