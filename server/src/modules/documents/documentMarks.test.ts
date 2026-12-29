import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import JSZip from 'jszip'
import type { FileId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { type RunView } from '../runs/index.ts'
import { pdfPictures } from './fixtures.testkit.ts'
import { createJudging, judgeOf } from './outside.ts'
import { png } from './pictures.testkit.ts'
import { beforeTexts, BODY, CLAUDE, fileOf, outsideSetup, p, pdfText, REPORT, setup, SLIDES, TAB_A, TAB_B } from './testing/documents.ts'

const signIn = (agent: string, mark: string) => ({ agent, method: agent === 'claude' ? 'claude.ai' : 'chatgpt', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: mark.repeat(64), address: null, expiresAt: null })

test('work asked about a document follows the rule: an old page’s agent and model do not count, and a pick does', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  const token = await s.pair(browser.accountId)
  const polled = await s.app.request('/api/runner/poll', {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ agents: [CLAUDE, { id: 'codex', name: 'Codex', version: '0.177.3' }], running: [], accounts: [signIn('claude', 'c'), signIn('codex', 'e')] }),
  })
  assert.equal(polled.status, 200)
  const old = (await s.ask(browser, 'doc-1', { agent: 'codex', model: 'gpt-5' })).run
  assert.deepEqual([old.agent, old.model, old.choice?.kind, old.choice?.reason], ['claude', null, 'document', 'default_agent'])
  const picked = (await s.ask(browser, 'doc-1', { agent: undefined, pick: { source: `codex/mark/${'e'.repeat(64)}`, model: 'gpt-5', machine: null } })).run
  assert.deepEqual([picked.agent, picked.model, picked.choice?.kind, picked.choice?.reason], ['codex', 'gpt-5', 'document', 'picked'])
  const res = await s.call(browser, 'POST', '/api/documents/doc-1/ask', { requestId: 'gone', sessionId: 'ses-gone', message: 'Hi', pick: { source: 'codex/mark/none', model: null, machine: null } })
  assert.equal(res.status, 422)
})

test('a document that marked work writes or changes carries the mark, and work with it has no web until the person allows it', async () => {
  const s = await outsideSetup()
  await s.issue('MKT-1', { outside: true })
  await s.issue('MKT-2')
  const made = await s.work({ issueId: 'MKT-1' })
  assert.equal(await s.markOf(`doc-${made.run.id}`), true)
  const plain = await s.work({ issueId: 'MKT-2' })
  assert.equal(await s.markOf(`doc-${plain.run.id}`), undefined)

  await s.newDocument(s.browser, 'doc-own', { title: 'Mine', body: BODY })
  await s.work({ issueId: 'MKT-1', documentId: 'doc-own' })
  assert.equal(await s.markOf('doc-own'), true)

  const deck = await s.work({ sessionId: 'ses-deck', message: 'Make a deck from this', sources: [`doc-${made.run.id}`] }, {})
  assert.deepEqual([deck.spec.mode, deck.spec.web], ['outside', false])
  await s.issue('MKT-3', { document: `doc-${made.run.id}` })
  await s.work({ sessionId: 'ses-3', issueId: 'MKT-3' }, {})
  const tool = await s.work({ sessionId: 'ses-tool', issueId: 'MKT-3', tool: { id: 'client-memo' } })
  assert.deepEqual([tool.spec.mode, tool.spec.web, await s.markOf(`doc-${tool.run.id}`)], ['outside', false, true])
  await s.records.allowWeb(s.accountId, 'MKT-3', { requestId: 'allow-1', allowed: true })
  const allowed = await s.work({ sessionId: 'ses-3', issueId: 'MKT-3' }, {})
  assert.deepEqual([allowed.spec.mode, allowed.spec.web], ['outside', true])
})

test('a person can copy the mark of a document but never clear it, by a save, a sync or making it again', async () => {
  const s = await outsideSetup()
  await s.newDocument(s.browser, 'doc-1', { title: 'Copy', body: BODY, outside: true })
  await s.save(s.browser, 'doc-1', { requestId: 'edit-1', baseRev: 1, body: TAB_A })
  assert.equal(await s.markOf('doc-1'), true)
  const write = async (op: string, data?: object) => {
    const [result] = await s.sync(s.browser, [{ mutationId: `m-${Math.random()}`, collection: 'documents', id: 'doc-1', op, ...(data && { data }) }])
    return result?.status
  }
  assert.equal(await write('patch', { outside: false }), 'refused')
  assert.equal(await write('delete'), 'applied')
  assert.equal(await write('put', { title: 'Again', body: BODY }), 'applied')
  assert.equal(await s.markOf('doc-1'), true)
})

test('restoring a version that marked work wrote marks the document', async () => {
  const s = await outsideSetup()
  await s.issue('MKT-1', { outside: true })
  await s.newDocument(s.browser, 'doc-1', { title: 'Mine', body: BODY })
  await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-1', agent: 'claude', message: 'Change it', issueId: 'MKT-1', documentId: 'doc-1' })
  const spec = await s.runner.claim()
  await s.save(s.browser, 'doc-1', { requestId: 'edit-1', baseRev: 1, body: TAB_A })
  await s.runner.finish(spec, REPORT)
  const kept = (await s.versions(s.browser, 'doc-1')).find(v => v.reason === 'agent_not_applied')
  assert.equal(await s.markOf('doc-1'), undefined)
  const restore = (n: number | undefined, requestId: string) => s.ok(s.browser, 'POST', `/api/documents/doc-1/versions/${n}/restore`, { requestId })
  await restore(1, 'own')
  assert.equal(await s.markOf('doc-1'), undefined)
  await s.platform.db.query('update documents_versions set outside = null where document_id = $1 and n = $2', ['doc-1', kept?.n])
  await restore(kept?.n, 'theirs')
  assert.equal(await s.markOf('doc-1'), true)
})

test('a picture from outside marks the text an agent replaced, and a text of its own that shows it and was not applied', async () => {
  const s = await outsideSetup()
  const { id } = await s.files.put(s.accountId, { name: 'plan.png', body: png(20, 20), source: 'channel' })
  const withPicture = [...BODY, { type: 'picture', id: 'pic', file: id, alt: 'Plan', width: 20, height: 20 }]
  const marks = async (document: string) => (await s.platform.db.query<{ reason: string; outside: boolean }>('select reason, outside from documents_versions where document_id = $1 order by n', [document])).rows.map(({ reason, outside }) => [reason, outside])
  await s.newDocument(s.browser, 'doc-1', { title: 'Mine', body: withPicture })
  await s.ask(s.browser, 'doc-1')
  await s.runner.finish(await s.runner.claim(), REPORT)
  assert.deepEqual((await marks('doc-1'))[0], ['saved', true])

  await s.newDocument(s.browser, 'doc-2', { title: 'Mine too', body: BODY })
  await s.ask(s.browser, 'doc-2')
  const spec = await s.runner.claim()
  const [added] = await s.sync(s.browser, [{ mutationId: 'added', collection: 'documents', id: 'doc-2', op: 'patch', baseRev: 1, data: { body: withPicture } }])
  assert.equal(added?.status, 'applied')
  await s.runner.finish(spec, { 'report.md': `# Plan\n\n![Plan](picture:${id})\n` })
  assert.deepEqual((await marks('doc-2')).at(-1), ['agent_not_applied', true])
})

test('a picture stays in a document through a save, the work of an agent and a restore, and after each the page, the files and the next work have it', async () => {
  const s = await outsideSetup()
  const { id } = await s.files.put(s.accountId, { name: 'plan.png', body: png(20, 10), source: 'upload' })
  const picture = { type: 'picture', id: 'pic', file: id, alt: 'Sơ đồ tầng 2', width: 20, height: 10 }
  const bytesOf = async (format: string) => {
    const res = await s.call(s.browser, 'GET', `/api/documents/doc-1/export${format}`)
    assert.equal(res.status, 200, `export${format}`)
    return Buffer.from(await res.arrayBuffer())
  }
  const hold = async (after: string) => {
    const { data } = await s.doc(s.accountId, 'doc-1')
    const at = (await s.versions(s.browser, 'doc-1'))[0]?.n ?? 0
    for (const body of [data['body'], (await s.version(s.browser, 'doc-1', at)).body]) assert.deepEqual((body as { type: string }[]).filter(({ type }) => type === 'picture'), [picture], after)
    const word = await JSZip.loadAsync(await bytesOf(''))
    assert.equal(Object.keys(word.files).filter(path => /^word\/media\/./.test(path)).length, 1, after)
    const pdf = await bytesOf('?format=pdf')
    assert.deepEqual([(await pdfPictures(Buffer.from(pdf))).map(({ width, height }) => [width, height]), (await pdfText(pdf)).includes('Sơ đồ tầng 2')], [[[20, 10]], true], after)
    await s.ask(s.browser, 'doc-1')
    const spec = await s.runner.claim()
    const given = await s.runner.input(spec, 'report.md')
    assert.match(given, /^!\[Sơ đồ tầng 2\]\(picture:/m, after)
    assert.doesNotMatch(given + spec.prompt + await word.file('word/document.xml')!.async('string'), /undefined/, after)
    return { spec, given, at }
  }
  await s.newDocument(s.browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  await s.save(s.browser, 'doc-1', { requestId: 'edit-1', baseRev: 1, body: [...BODY, picture] })
  const saved = await hold('a save')
  await s.runner.finish(saved.spec, { 'report.md': `${saved.given}\n## Chi phí\n` })
  const worked = await hold('work')
  assert.match(worked.given, /^## Chi phí$/m)
  await s.runner.finish(worked.spec, { 'report.md': worked.given.replace(/^!\[.*\n/m, '') })
  assert.doesNotMatch(JSON.stringify((await s.doc(s.accountId, 'doc-1')).data['body']), /picture/)
  await s.ok(s.browser, 'POST', `/api/documents/doc-1/versions/${worked.at}/restore`, { requestId: 'back' })
  const restored = await hold('a restore')
  await s.runner.finish(restored.spec, { 'report.md': restored.given })
  const { spec } = await s.work({ message: 'Read this', sources: ['doc-1'] }, {})
  assert.match(spec.prompt, /\[Picture: Sơ đồ tầng 2\]/)
  assert.doesNotMatch(spec.prompt, /undefined/)
})

test('a follow-up on a person’s own document keeps the web, and the files Legan makes of a document carry its mark', async () => {
  const s = await outsideSetup()
  await s.issue('MKT-1', { outside: true, title: 'Their words' })
  await s.newDocument(s.browser, 'doc-1', { title: 'Mine', body: BODY })
  const mark = async (id: FileId) => (await s.files.meta(s.accountId, id))?.outside
  await s.work({ sessionId: 'ses-1', documentId: 'doc-1' })
  const own = await s.work({ sessionId: 'ses-1', documentId: 'doc-1', message: 'Shorter' })
  assert.deepEqual([own.spec.mode, own.spec.web, await mark(fileOf(own))], ['work', true, false])
  const alone = await s.work({ inputs: [{ fileId: fileOf(own), path: 'inputs/report.md' }] }, {})
  assert.deepEqual([alone.spec.mode, alone.spec.web], ['work', true])
  assert.equal((await s.documents.exportFor(s.accountId, 'doc-1'))?.outside, false)

  await s.newDocument(s.browser, 'doc-2', { title: 'Also mine', body: [...BODY, { type: 'issue', id: 'ref', ref: 'MKT-1' }] })
  assert.equal((await s.documents.exportFor(s.accountId, 'doc-2'))?.outside, true)

  await s.work({ issueId: 'MKT-1', documentId: 'doc-1' })
  assert.equal((await s.documents.exportFor(s.accountId, 'doc-1'))?.outside, true)
  assert.equal((await s.documents.exportFor(s.accountId, 'doc-1', 1))?.outside, true)
  const theirs = await s.work({ documentId: 'doc-1' })
  assert.deepEqual([theirs.spec.mode, theirs.spec.web, await mark(fileOf(theirs))], ['outside', false, true])
})

test('a conversation that reaches a document marked since has no web', async () => {
  const s = await outsideSetup()
  await s.issue('MKT-1', { outside: true })
  await s.newDocument(s.browser, 'doc-1', { title: 'Mine', body: BODY })
  assert.equal((await s.work({ sessionId: 'ses-1', documentId: 'doc-1' }, {})).spec.web, true)
  await s.work({ sessionId: 'ses-2', issueId: 'MKT-1', documentId: 'doc-1' })
  const next = await s.work({ sessionId: 'ses-1', message: 'And now?' }, {})
  assert.deepEqual([next.spec.mode, next.spec.web], ['outside', false])
})

const writtenBy = ({ run }: { run: RunView }) => `doc-${run.id}`

test('documents from before are marked by what their runs were, without a new version number, and a second pass changes nothing', async () => {
  const s = await outsideSetup()
  const { db } = s.platform
  await s.issue('MKT-1', { outside: true })
  await s.issue('MKT-2')
  await s.issue('MKT-3')
  const marked = await s.work({ issueId: 'MKT-1' })
  const plain = await s.work({ issueId: 'MKT-2' })
  const gone = await s.work({ issueId: 'MKT-3' })
  await s.newDocument(s.browser, 'doc-own', { title: 'Mine', body: BODY })
  await s.work({ issueId: 'MKT-1', documentId: 'doc-own' })
  await s.save(s.browser, 'doc-own', { requestId: 'edit-own', baseRev: 2, body: TAB_A })
  await s.newDocument(s.browser, 'doc-typed', { title: 'Typed', body: BODY })
  await s.save(s.browser, 'doc-typed', { requestId: 'edit-typed', baseRev: 1, body: TAB_A })
  const docs = async () => (await s.records.list<string>(s.accountId, 'documents')).toSorted((a, b) => a.id.localeCompare(b.id))
  for (const { id } of await docs()) await s.records.mutate(s.accountId, 'server:documents', [{ mutationId: `documents:clear:${id}`, collection: 'documents', id, op: 'patch', data: { outside: false } }])
  await db.query('update documents_versions set outside = null where run_id is not null')
  await db.query('update documents_versions set run_id = $2 where run_id = $1', [gone.run.id, 'run_gone'])
  const before = await docs()

  const unjudged = async () => (await s.documents.unjudged(db, s.accountId, before.map(doc => doc.id))).toSorted()
  assert.deepEqual(await unjudged(), before.map(doc => doc.id).filter(id => id !== 'doc-typed'))

  const { judgeAll } = createJudging(s.platform, s.records, judgeOf(s.platform, s.records, s.files, s.runs))
  await judgeAll()
  const after = await docs()
  assert.deepEqual(await unjudged(), [])
  const marks = Object.fromEntries(after.map(doc => [doc.id, doc.data?.['outside'] === true]))
  assert.deepEqual(marks, { [writtenBy(marked)]: true, [writtenBy(plain)]: false, [writtenBy(gone)]: true, 'doc-own': true, 'doc-typed': false })
  assert.deepEqual(after.map(doc => doc.rev), before.map(doc => doc.rev))
  assert.deepEqual((await db.query('select 1 from documents_versions where outside is null')).rows, [])
  await judgeAll()
  assert.deepEqual(await docs(), after)
  const open = after.find(doc => doc.id === 'doc-own')?.rev
  assert.equal((await s.save(s.browser, 'doc-own', { requestId: 'edit-open', baseRev: open, body: TAB_B })).status, 'saved')
  assert.equal(await s.markOf('doc-own'), true)
})

for (const [how, middle] of [['a source', false], ['the document of its issue', true]] as const) {
  test(`a chain of documents from before is marked to its end, when the middle work had the first one as ${how}`, async () => {
    const s = await outsideSetup()
    const { db } = s.platform
    let cleared = 0
    const clear = async (id: string) => s.records.mutate(s.accountId, 'server:documents', [{ mutationId: `documents:clear:${++cleared}`, collection: 'documents', id, op: 'patch', data: { outside: false } }])
    await s.issue('MKT-1', { outside: true })
    const first = writtenBy(await s.work({ issueId: 'MKT-1' }))
    await clear(first)
    if (middle) await s.issue('MKT-2', { document: first })
    s.platform.clock.advance(1000)
    const second = await s.work(middle ? { issueId: 'MKT-2' } : { sources: [first] }, middle ? { 'deck.json': JSON.stringify({ slides: SLIDES }) } : REPORT)
    const secondId = `${middle ? 'deck' : 'doc'}-${second.run.id}`
    s.platform.clock.advance(1000)
    const third = await s.work({ sources: [secondId] })
    s.platform.clock.advance(1000)
    const plain = await s.work({})
    assert.deepEqual([second, third, plain].map(work => work.run.mode), ['work', 'work', 'work'])
    assert.deepEqual(await Promise.all([first, secondId, writtenBy(third), writtenBy(plain)].map(async id => (await s.markOf(id)) === true)), [false, false, false, false])
    await db.query(`update documents_versions set outside = null, at = now() - (n || ' days')::interval - case when run_id = $1 then interval '0' else interval '9 days' end`, [first.slice('doc-'.length)])
    await createJudging(s.platform, s.records, judgeOf(s.platform, s.records, s.files, s.runs)).judgeAll()
    assert.deepEqual(await Promise.all([first, secondId, writtenBy(third), writtenBy(plain)].map(async id => (await s.markOf(id)) === true)), [true, true, true, false])
  })
}

test('old work on a person’s own document loses a mark that came only from that document’s own text, once and for all', async () => {
  const s = await beforeTexts()
  await s.own('doc-1')
  await s.wrote({ documentId: 'doc-1' })
  await s.wrote({ documentId: 'doc-1' }, 'A second text.')
  await s.before()
  const { docs } = await s.state()
  assert.deepEqual(docs, { 'doc-1': { rev: 3, outside: true } })

  await s.judgeAgain()
  const after = await s.state()
  assert.deepEqual(after, { docs: { 'doc-1': { rev: 3, outside: false } }, versions: [false, false] })
  await s.judgeAgain()
  assert.deepEqual(await s.state(), after)
  assert.equal((await s.work({ sessionId: 'ses-new', documentId: 'doc-1' }, {})).spec.web, true)
})

type OldWork = Awaited<ReturnType<typeof beforeTexts>>
const unproved: Array<[string, (s: OldWork) => Promise<unknown>]> = [
  ['the file is not the text of the document', s => s.db.query(`update documents_versions set content = jsonb_set(content, '{body,1,text}', '"Other words"') where n = 1`)],
  ['only its own result has the text of the file', s => s.db.query('update documents_versions v set content = o.content from documents_versions o where v.n + o.n = 3')],
  ['no version of the document is from before the work', s => s.db.query('delete from documents_versions where n = 1')],
  ['nothing says which document the file was', s => s.db.query('delete from documents_runs')],
  ['the work was given another file', s => s.db.query("update documents_runs set file_id = 'file_other'")],
  ['a person’s version holds the mark too', s => s.db.query('update documents_versions set outside = true where n = 1')],
  ['the document is gone', s => s.sync(s.browser, [{ mutationId: 'gone', collection: 'documents', id: 'doc-1', op: 'delete' }])],
  ['the work had a stranger’s text', async s => {
    for (const { run_id: id } of (await s.db.query<{ run_id: string }>('select run_id from documents_runs')).rows) s.stranger.add(id)
  }],
]
for (const [why, change] of unproved) {
  test(`old work on a document keeps its mark when ${why}`, async () => {
    const s = await beforeTexts()
    await s.own('doc-1')
    await s.wrote({ documentId: 'doc-1' })
    await s.before()
    await change(s)
    await s.judgeAgain()
    const { docs, versions } = await s.state()
    assert.deepEqual(versions, [true])
    assert.notEqual(docs['doc-1']?.outside, false)
  })
}

test('an upload with the name and the words of the working copy or of a reference copy is no proof', async () => {
  for (const path of ['report.md', 'reference/Mine.md']) {
    for (const source of ['export', 'upload'] as const) {
      const s = await beforeTexts()
      await s.own('doc-1')
      await s.wrote({ documentId: 'doc-1' })
      const run = await s.wrote({ documentId: 'doc-1' }, 'A second text.')
      const [copy] = (await s.runs.get(s.accountId, run.id))?.inputs ?? []
      const opened = copy && (await s.files.open(s.accountId, copy.fileId))
      assert.ok(opened)
      const { id: fileId } = await s.files.put(s.accountId, { name: 'report.md', body: opened.stream, source })
      assert.equal((await s.files.meta(s.accountId, fileId))?.sha256, opened.meta.sha256)
      s.given.set(run.id, [{ fileId, path }])
      if (path === 'report.md') await s.db.query('update documents_runs set file_id = $1 where run_id = $2', [fileId, run.id])
      await s.before()
      await s.judgeAgain()
      assert.deepEqual((await s.state()).versions, [false, source === 'upload'], `${source} as ${path}`)
    }
  }
})

const references: Array<[string, boolean, (s: OldWork) => Promise<unknown>]> = [
  ['is the text of a clean document from before', false, async () => {}],
  ['is the text of no document', true, s => s.db.query(`update documents_versions set content = jsonb_set(content, '{body,1,text}', '"Other words"') where document_id = 'doc-2' and run_id is not null`)],
  ['is the text of a document only from later', true, s => s.db.query("update documents_versions set at = $1 where document_id = 'doc-2' and run_id is not null", [s.platform.clock.now()])],
  ['is the text of a clean document and of a marked one', true, async s => {
    const words = { title: 'Theirs', body: [{ type: 'h', level: 1, id: 'c1', text: 'Memo' }, p('c2', 'Text of the second memo.')] }
    await s.own('doc-3', { ...words, outside: true })
    await s.db.query("insert into documents_versions select account_id, 'doc-3', n, kind, reason, by, null, restored_from, doc_rev, title, content, bytes, opened_at, at, kept, content_sha256, why, unchecked, checks, true from documents_versions where document_id = 'doc-2' and run_id is not null")
  }],
]
for (const [what, outside, change] of references) {
  test(`old work ${outside ? 'keeps' : 'loses'} its mark when the reference copy it was given ${what}`, async () => {
    const s = await beforeTexts()
    await s.own('doc-1')
    await s.own('doc-2')
    await s.wrote({ sessionId: 'ses-1', documentId: 'doc-2' }, 'Text of the second memo.')
    const run = await s.wrote({ sessionId: 'ses-1', documentId: 'doc-1' })
    assert.ok((await s.runs.get(s.accountId, run.id))?.inputs.some(file => file.path.startsWith('reference/')))
    await s.before()
    await change(s)
    await s.judgeAgain()
    assert.equal((await s.state()).docs['doc-1']?.outside, outside)
  })
}

test('a marked copy that a person made keeps its mark through old work on it', async () => {
  const s = await beforeTexts()
  await s.own('doc-1', { outside: true })
  await s.wrote({ documentId: 'doc-1' })
  await s.before()
  await s.judgeAgain()
  assert.deepEqual(await s.state(), { docs: { 'doc-1': { rev: 2, outside: true } }, versions: [true] })
})

test('old work after a stranger’s version stays marked, and the work before it does not', async () => {
  const s = await beforeTexts()
  await s.own('doc-1')
  await s.wrote({ documentId: 'doc-1' })
  s.stranger.add((await s.wrote({ documentId: 'doc-1' }, 'Their words.')).id)
  await s.wrote({ documentId: 'doc-1' }, 'Three.')
  await s.before()
  await s.judgeAgain()
  assert.deepEqual(await s.state(), { docs: { 'doc-1': { rev: 4, outside: true } }, versions: [false, true, true] })
})

test('an account whose old versions can’t be judged now does not stop the others, and is tried again', async () => {
  const s = await outsideSetup()
  const other = await testSignIn(s.app, s.platform)
  await s.newDocument(other, 'doc-1', { title: 'Theirs', body: BODY })
  await s.newDocument(s.browser, 'doc-1', { title: 'Mine', body: BODY })
  for (const browser of [s.browser, other]) await s.save(browser, 'doc-1', { requestId: 'edit-1', baseRev: 1, body: TAB_A })
  const { db } = s.platform
  await db.query(`update documents_versions set outside = null, run_id = 'run_x'`)
  for (const failing of [s.accountId, other.accountId]) {
    await db.query('update documents_versions set outside = null')
    let down = true
    const { judgeAll } = createJudging(s.platform, s.records, async accountId => {
      if (down && accountId === failing) throw new Error('down')
      return true
    })
    await judgeAll()
    const left = async () => (await db.query<{ account_id: string }>('select distinct account_id from documents_versions where outside is null')).rows.map(row => row.account_id)
    assert.deepEqual(await left(), [failing])
    down = false
    await judgeAll()
    assert.deepEqual(await left(), [])
  }
})

test('the samples of a new workspace are nobody else’s text, and one that marked work changes carries the mark', async () => {
  const s = await outsideSetup()
  await s.nameWorkspace()
  assert.deepEqual([await s.markOf('sample-memo'), await s.markOf('sample-deck')], [undefined, undefined])
  await createJudging(s.platform, s.records, judgeOf(s.platform, s.records, s.files, s.runs)).judgeAll()
  const own = await s.work({ sessionId: 'ses-memo', documentId: 'sample-memo' }, {})
  assert.deepEqual([own.spec.mode, own.spec.web], ['work', true])
  const deck = await s.work({ sessionId: 'ses-deck', message: 'Make a deck from this', sources: ['sample-deck'] }, {})
  assert.deepEqual([deck.spec.mode, deck.spec.web], ['work', true])

  await s.issue('MKT-1', { outside: true })
  await s.work({ sessionId: 'ses-1', issueId: 'MKT-1', documentId: 'sample-memo' })
  assert.equal(await s.markOf('sample-memo'), true)
  const next = await s.work({ sessionId: 'ses-memo-2', documentId: 'sample-memo' }, {})
  assert.deepEqual([next.spec.mode, next.spec.web], ['outside', false])
})

test('samples from before are covered once by who wrote them, and a sample or a name that marked work wrote into is not', async () => {
  const s = await outsideSetup()
  const { db } = s.platform
  await s.nameWorkspace()
  await s.issue('MKT-1', { outside: true })
  await s.work({ issueId: 'MKT-1', documentId: 'sample-memo', sessionId: 'ses-1' })
  const other = await testSignIn(s.app, s.platform)
  await s.newDocument(other, 'sample-memo', { title: 'Same name', body: BODY })
  await s.save(other, 'sample-memo', { requestId: 'edit-same', baseRev: 1, body: TAB_A })
  await db.query('update documents_versions set outside = null')
  await db.query("update documents_versions set run_id = 'run_gone', reason = 'agent' where account_id = $1", [other.accountId])
  await s.records.mutate(s.accountId, 'server:documents', [{ mutationId: 'documents:clear', collection: 'documents', id: 'sample-memo', op: 'patch', data: { outside: false } }])

  const fill = readFileSync(new URL('./migrations/009_outside.sql', import.meta.url), 'utf8').split(';').filter(part => part.trim().startsWith('update '))
  for (const part of fill) await db.query(part)
  const sampleRows = await db.query<{ document_id: string; n: number; outside: boolean | null }>('select document_id, n, outside from documents_versions where account_id = $1 and document_id like \'sample-%\' order by document_id, n', [s.accountId])
  assert.deepEqual(sampleRows.rows.filter(row => row.n === 1).map(row => row.outside), [false, false])
  assert.ok(sampleRows.rows.some(row => row.document_id === 'sample-memo' && row.outside === null))

  await createJudging(s.platform, s.records, judgeOf(s.platform, s.records, s.files, s.runs)).judgeAll()
  assert.deepEqual([(await s.markOf('sample-deck')) === true, await s.markOf('sample-memo')], [false, true])
  assert.equal((await s.doc(other.accountId, 'sample-memo')).data['outside'], true)
})
