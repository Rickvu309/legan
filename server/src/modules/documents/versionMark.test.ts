import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { migrate, type RunId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import type { StartInput } from '../runs/index.ts'
import { BODY, outsideSetup, p, TAB_A, TAB_B } from './testing/documents.ts'
import type { VersionSummary } from './versions.ts'

type Mark = boolean | null

const YES = true
const NO = false
const UNKNOWN = null
const MARKS: readonly Mark[] = [YES, NO, UNKNOWN]
const SIGNED_IN = [{ agent: 'claude', method: 'claude.ai', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: 'c'.repeat(64), address: null, expiresAt: null }]
const HIDDEN = /used_?web/i
const given = (mark: Mark) => (mark === null ? {} : { usedWeb: mark })
const done = (mark: Mark) => ({ type: 'done', text: 'Done.', ...given(mark) })
const memo = (text: string) => ({ 'report.md': `# Memo\n\n${text}\n` })

async function desk(accounts?: object[]) {
  const s = await outsideSetup(accounts)
  const { accountId, browser, runner } = s
  const start = (sessionId = `ses-${randomUUID()}`) => s.runs.start(accountId, { startedBy: accountId, sessionId, agent: 'claude', message: 'Write a memo' })
  const make = async (mark: Mark, sessionId?: string) => {
    const run = await start(sessionId)
    const spec = await runner.claim()
    await runner.end(spec, { ...done(mark), files: await runner.upload(spec, memo('The first text.')) })
    return `doc-${run.id}`
  }
  const change = async (id: string, mark: Mark, text: string, meanwhile: () => Promise<unknown> = async () => {}) => {
    await s.ask(browser, id)
    const spec = await runner.claim()
    await meanwhile()
    await runner.end(spec, { ...done(mark), files: await runner.upload(spec, memo(text)) })
  }
  const talk = async (sessionId: string, mark: Mark) => {
    await start(sessionId)
    await runner.end(await runner.claim(), done(mark))
  }
  const marks = async (id: string) =>
    (await s.platform.db.query<{ n: number; reason: string; used_web: Mark }>('select n, reason, used_web from documents_versions where account_id = $1 and document_id = $2 order by n', [accountId, id])).rows.map(row => [row.n, row.reason, row.used_web])
  const revOf = async (id: string) => (await s.doc(accountId, id)).rev
  let n = 0
  const save = async (id: string, body: object[], more: { baseRev?: number; newVersion?: boolean } = {}) =>
    s.save(browser, id, { requestId: `save-${++n}`, baseRev: await revOf(id), body, ...more })
  const restore = (id: string, version: number) =>
    s.ok<{ version: VersionSummary }>(browser, 'POST', `/api/documents/${id}/versions/${version}/restore`, { requestId: `restore-${++n}` })
  return { ...s, start, make, change, talk, marks, save, restore }
}

test('a document that Legan makes keeps the mark of the run in its first version', async () => {
  const s = await desk()
  for (const mark of MARKS) assert.deepEqual(await s.marks(await s.make(mark)), [[1, 'agent', mark]])
})

test('a draft of a run that failed or was stopped keeps the mark of that run', async () => {
  const s = await desk()
  for (const event of [{ type: 'failed', error: 'The agent ended.' }, { type: 'stopped' }]) {
    for (const mark of MARKS) {
      const run = await s.start()
      const spec = await s.runner.claim()
      await s.runner.upload(spec, memo('A draft.'), true)
      await s.runner.end(spec, { ...event, ...given(mark) })
      assert.deepEqual(await s.marks(`doc-${run.id}`), [[1, 'agent', mark]], `${event.type} ${mark}`)
    }
  }
})

test('a document made later in a conversation has the strongest mark of its runs', async () => {
  const s = await desk()
  const cases: [Mark[], Mark, Mark][] = [
    [[YES], NO, YES],
    [[UNKNOWN], NO, UNKNOWN],
    [[NO], NO, NO],
    [[NO], YES, YES],
    [[YES, UNKNOWN], NO, YES],
    [[YES], UNKNOWN, YES],
  ]
  for (const [earlier, last, wanted] of cases) {
    const sessionId = `ses-${randomUUID()}`
    for (const mark of earlier) await s.talk(sessionId, mark)
    assert.deepEqual(await s.marks(await s.make(last, sessionId)), [[1, 'agent', wanted]], JSON.stringify([earlier, last]))
  }
})

test('a change by Legan has the stronger mark of the run and of the version it changed', async () => {
  const s = await desk()
  const cases: [Mark, Mark, Mark][] = [
    [YES, NO, YES],
    [YES, UNKNOWN, YES],
    [NO, YES, YES],
    [NO, NO, NO],
    [NO, UNKNOWN, UNKNOWN],
    [UNKNOWN, NO, UNKNOWN],
    [UNKNOWN, YES, YES],
  ]
  for (const [first, second, wanted] of cases) {
    const id = await s.make(first)
    await s.change(id, second, 'The second text.')
    assert.deepEqual(await s.marks(id), [[1, 'agent', first], [2, 'agent', wanted]], JSON.stringify([first, second]))
  }
})

test('a save by a person keeps the mark of the version it changed, also when saves are grouped', async () => {
  const s = await desk()
  for (const mark of MARKS) {
    const id = await s.make(mark)
    await s.save(id, TAB_A)
    assert.deepEqual(await s.marks(id), [[1, 'agent', mark], [2, 'saved', mark]])
    await s.save(id, TAB_B)
    assert.deepEqual(await s.marks(id), [[1, 'agent', mark], [2, 'saved', mark]])
    s.platform.clock.advance(10 * 60_000)
    await s.save(id, TAB_A)
    await s.save(id, TAB_B, { newVersion: true })
    assert.deepEqual(await s.marks(id), [[1, 'agent', mark], [2, 'saved', mark], [3, 'saved', mark], [4, 'saved', mark]])
  }
})

test('text that was typed without a version of its own gets one with the mark of the version before it', async () => {
  const s = await desk()
  for (const mark of MARKS) {
    const id = await s.make(mark)
    const [typed] = await s.sync(s.browser, [{ mutationId: `typed-${id}`, collection: 'documents', id, op: 'patch', baseRev: 1, data: { body: [p('t', 'Typed.')] } }])
    assert.equal(typed?.status, 'applied')
    await s.save(id, TAB_A, { newVersion: true })
    assert.deepEqual((await s.marks(id)).map(([, , kept]) => kept), [mark, mark, mark])
  }
})

test('a document that a person wrote has no mark', async () => {
  const s = await desk()
  await s.newDocument(s.browser, 'doc-1', { title: 'Mine', body: BODY })
  await s.save('doc-1', TAB_A)
  assert.deepEqual(await s.marks('doc-1'), [[1, 'saved', UNKNOWN], [2, 'saved', UNKNOWN]])
})

test('a save kept beside a newer text has the mark of the version it began from', async () => {
  const s = await desk()
  const id = await s.make(NO)
  await s.change(id, YES, 'The second text.')
  assert.equal((await s.save(id, TAB_A, { baseRev: 1 })).status, 'conflict')
  await s.save(id, TAB_B)
  assert.equal((await s.save(id, TAB_A, { baseRev: 2 })).status, 'conflict')
  assert.deepEqual(await s.marks(id), [[1, 'agent', NO], [2, 'agent', YES], [3, 'conflict', NO], [4, 'saved', YES], [5, 'conflict', YES]])
})

test('a change by Legan that was not applied has the stronger mark of the run and of the version it began from, and the document keeps its own', async () => {
  const s = await desk()
  for (const [first, second, wanted] of [[NO, YES, YES], [YES, NO, YES], [UNKNOWN, NO, UNKNOWN]] as const) {
    const id = await s.make(first)
    await s.change(id, second, 'The second text.', () => s.save(id, TAB_A))
    await s.save(id, TAB_B, { newVersion: true })
    assert.deepEqual(await s.marks(id), [[1, 'agent', first], [2, 'saved', first], [3, 'agent_not_applied', wanted], [4, 'saved', first]])
  }
})

test('a restored version has exactly the mark of the version that was chosen', async () => {
  const s = await desk()
  for (const mark of MARKS) {
    const id = await s.make(mark)
    await s.change(id, YES, 'The second text.')
    await s.restore(id, 1)
    await s.save(id, TAB_A)
    await s.restore(id, 2)
    assert.deepEqual(await s.marks(id), [[1, 'agent', mark], [2, 'agent', YES], [3, 'restore', mark], [4, 'saved', mark], [5, 'restore', YES]])
  }
})

test('one read answers for many documents over all their applied versions', async () => {
  const s = await desk()
  const cases: [Mark[], Mark][] = [
    [[YES], YES],
    [[NO], NO],
    [[UNKNOWN], UNKNOWN],
    [[NO, NO], NO],
    [[NO, YES], YES],
    [[YES, NO], YES],
    [[UNKNOWN, NO], UNKNOWN],
    [[UNKNOWN, YES], YES],
  ]
  const wanted = new Map<string, Mark>()
  for (const [[first = null, ...later], answer] of cases) {
    const id = await s.make(first)
    for (const mark of later) await s.change(id, mark, 'The second text.')
    wanted.set(id, answer)
  }
  await s.newDocument(s.browser, 'doc-typed', { title: 'Mine', body: BODY })
  wanted.set('doc-typed', UNKNOWN).set('doc-nowhere', UNKNOWN)
  assert.deepEqual(await s.documents.usedWeb(s.accountId, [...wanted.keys()]), wanted)
  assert.deepEqual(await s.documents.usedWeb(s.accountId, []), new Map())
  const other = [...wanted.keys()][0]!
  assert.deepEqual(await s.documents.usedWeb('acct_other' as typeof s.accountId, [other]), new Map([[other, UNKNOWN]]))
})

test('a version that was not applied counts only once it is restored', async () => {
  const s = await desk()
  const read = async (id: string) => (await s.documents.usedWeb(s.accountId, [id])).get(id)
  const id = await s.make(NO)
  await s.change(id, YES, 'The second text.', () => s.save(id, TAB_A))
  assert.deepEqual((await s.marks(id)).at(-1), [3, 'agent_not_applied', YES])
  assert.equal(await read(id), NO)
  await s.restore(id, 3)
  assert.equal(await read(id), YES)
})

test('a restored version takes the history of its choice, and the versions before it still count for the document', async () => {
  const s = await desk()
  const read = async (id: string) => (await s.documents.usedWeb(s.accountId, [id])).get(id)
  for (const [first, second, wanted] of [[NO, YES, YES], [NO, NO, NO], [UNKNOWN, YES, YES]] as const) {
    const id = await s.make(first)
    await s.change(id, second, 'The second text.')
    await s.restore(id, 1)
    assert.deepEqual((await s.marks(id)).at(-1), [3, 'restore', first])
    assert.equal(await read(id), wanted)
  }
})

test('the read for 50 documents is one query, as for one, and sees what its transaction wrote', async () => {
  const s = await desk()
  const { db } = s.platform
  const id = await s.make(NO)
  const ids = [id, ...Array.from({ length: 49 }, (_, i) => `copy-${i}`)]
  await db.tx(async tx => {
    await tx.query(
      `insert into documents_versions (account_id, document_id, n, kind, reason, title, content, bytes, opened_at, at, used_web)
       select account_id, copy, 1, kind, reason, title, content, bytes, opened_at, at, true from documents_versions, unnest($3::text[]) as copy where account_id = $1 and document_id = $2`,
      [s.accountId, id, ids.slice(1)],
    )
    let asked = 0
    const counted = { ...tx, query: ((...args: Parameters<typeof tx.query>) => (asked++, tx.query(...args))) as typeof tx.query }
    for (const some of [ids.slice(0, 1), ids]) {
      asked = 0
      assert.deepEqual(await s.documents.usedWeb(s.accountId, some, { tx: counted }), new Map(some.map(one => [one, one !== id])))
      assert.equal(asked, 1, `${some.length} documents`)
    }
  })
})

test('the mark of a version is in no answer to a browser and in no record', async () => {
  const s = await desk()
  const id = await s.make(YES)
  const saved = await s.save(id, TAB_A)
  const same = await s.save(id, TAB_A, { newVersion: true })
  const conflict = await s.save(id, TAB_B, { baseRev: 1 })
  const restored = await s.restore(id, 1)
  assert.deepEqual((await s.marks(id)).map(([, , mark]) => mark), [YES, YES, YES, YES])
  const shown = [saved, same, conflict, restored, await s.versions(s.browser, id), await s.version(s.browser, id, 1), (await s.records.snapshot(s.accountId)).records]
  for (const answer of shown) assert.doesNotMatch(JSON.stringify(answer), HIDDEN)
})

test('the versions that are stored before the new column stay as they are and have no mark', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const all = new URL('./migrations/', import.meta.url)
  const dir = mkdtempSync(join(tmpdir(), 'legan-documents-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(all, dir, { recursive: true, filter: from => !(from.endsWith('.sql') && HIDDEN.test(readFileSync(from, 'utf8'))) })
  await migrate(platform.db, [{ name: 'documents', migrations: pathToFileURL(`${dir}/`) }])
  const insert = (ids: string[]) => platform.db.query(
    `insert into documents_versions (account_id, document_id, n, kind, reason, title, content, bytes, opened_at, at)
     select 'acct', id, 1, 'document', 'saved', 'Memo', '{"body": []}', 12, now(), now() from unnest($1::text[]) as id`,
    [ids],
  )
  await insert(['old-1', 'old-2'])
  const rows = async (like: string) => (await platform.db.query<Record<string, unknown>>('select * from documents_versions where document_id like $1 order by document_id', [like])).rows
  const before = await rows('old%')
  await migrate(platform.db, [{ name: 'documents', migrations: all }])
  assert.deepEqual(await rows('old%'), before.map(row => ({ ...row, used_web: null })))
  await insert(['new-1'])
  assert.equal((await rows('new%'))[0]?.['used_web'], null, 'a server that does not know the column can still write')
})

test('a web mark carries through two more conversations', async () => {
  const s = await desk()
  for (const mark of MARKS) {
    let source = await s.make(mark)
    for (let step = 0; step < 2; step++) {
      const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-' + randomUUID(), agent: 'claude', sources: [source], message: 'Write a new memo' })
      const spec = await s.runner.claim()
      assert.match(spec.prompt, /first text/)
      await s.runner.end(spec, { ...done(NO), files: await s.runner.upload(spec, memo('From the first text.')) })
      source = 'doc-' + run.id
      assert.deepEqual(await s.marks(source), [[1, 'agent', mark === YES]])
    }
  }
})

test('work keeps the mark of the source it was handed', async () => {
  const s = await desk()
  for (const mark of [YES, NO]) {
    const source = await s.make(mark)
    const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-' + randomUUID(), agent: 'claude', sources: [source], message: 'Summarize' })
    await s.platform.db.query('update documents_versions set used_web = $2 where document_id = $1', [source, !mark])
    const spec = await s.runner.claim()
    assert.match(spec.prompt, /first text/)
    await s.runner.end(spec, done(NO))
    assert.equal((await s.runs.usedWeb(s.accountId, [run.id])).get(run.id), mark)
  }
})

test('the file handed over to change a document carries its mark into the answer', async () => {
  const s = await desk()
  const source = await s.make(YES)
  await s.ask(s.browser, source)
  const spec = await s.runner.claim()
  assert.equal(spec.inputs[0]?.path, 'report.md')
  await s.runner.end(spec, done(NO))
  assert.equal((await s.runs.usedWeb(s.accountId, [spec.id])).get(spec.id), YES)
})

const CARRIERS = ['document quote', 'run quote', 'result file'] as const

async function webResult(s: Awaited<ReturnType<typeof desk>>, kind: typeof CARRIERS[number]) {
  const source = await s.start()
  const spec = await s.runner.claim()
  const files = await s.runner.upload(spec, { ...memo('Count chairs.'), 'count.txt': 'Count chairs.' })
  await s.runner.end(spec, { type: 'done', text: 'Count chairs.', files, usedWeb: true })
  const file = (await s.runs.get(s.accountId, source.id))?.files.find(one => one.path === 'count.txt')
  assert.ok(file)
  return kind === 'result file' ? { message: 'Read it', inputs: [{ fileId: file.fileId, path: 'inputs/count.txt' }] } : {
    message: '> **Count chairs.**\n\nSummarize',
    quote: [{ run: kind === 'run quote' ? source.id : null, document: kind === 'document quote' ? 'doc-' + source.id : null }],
  }
}

for (const kind of CARRIERS) test(`a ${kind} carries a web mark across conversations`, async () => {
  const s = await desk()
  const next = await s.runs.start(s.accountId, { sessionId: 'ses-' + randomUUID(), startedBy: s.accountId, agent: 'claude', ...await webResult(s, kind) })
  await s.runner.end(await s.runner.claim(), done(NO))
  assert.equal((await s.runs.usedWeb(s.accountId, [next.id])).get(next.id), YES)
})

for (const kind of CARRIERS) test(`a request continued on another computer after a stop keeps the web mark of its ${kind}, and so does a quote of its answer`, async () => {
  const s = await desk(SIGNED_IN)
  const request = await webResult(s, kind)
  const markOf = async (id: RunId) => (await s.runs.usedWeb(s.accountId, [id])).get(id)
  const ask = (sessionId: string, more: Partial<StartInput>) => s.runs.start(s.accountId, { sessionId, startedBy: s.accountId, agent: 'claude', message: 'Begin', ...more })
  const sessionId = 'ses-' + randomUUID()
  await s.talk(sessionId, NO)
  const stopped = await ask(sessionId, request)
  assert.equal((await s.runs.stop(s.accountId, stopped.id))?.state, 'stopped')
  const [first] = await s.machines.list(s.accountId)
  const next = await s.another()
  await next.poll()
  const second = (await s.machines.list(s.accountId)).find(computer => computer.id !== first?.id)
  assert.ok(second)
  const pick = { source: `claude/mark/${'c'.repeat(64)}`, model: null, machine: second.id }
  const run = await ask(sessionId, { message: 'Continue', pick })
  const spec = await next.claim()
  assert.equal(spec.id, run.id)
  assert.ok(!spec.resumeSessionId)
  assert.ok(spec.prompt.includes(kind === 'result file' ? 'Read it' : 'Count chairs.'))
  assert.equal(spec.inputs.some(file => file.path === 'inputs/count.txt'), kind === 'result file')
  assert.equal(await markOf(run.id), YES)
  await next.end(spec, done(NO))
  assert.equal(await markOf(run.id), YES)
  const quoting = await ask('ses-' + randomUUID(), { pick, message: '> **Done.**\n\nExplain', quote: [{ run: run.id, document: null }] })
  await next.end(await next.claim(), done(NO))
  assert.equal(await markOf(quoting.id), YES)
})

for (const kind of [...CARRIERS, null]) test(`a request continued on the same computer after a stop ${kind ? `keeps the web mark of its ${kind}` : 'has no web mark when the stopped one had none'}`, async () => {
  const s = await desk()
  const request = kind ? await webResult(s, kind) : { message: 'Read it' }
  const markOf = async (id: RunId) => (await s.runs.usedWeb(s.accountId, [id])).get(id)
  const ask = (more: Partial<StartInput>) => s.runs.start(s.accountId, { sessionId: 'ses-same', startedBy: s.accountId, agent: 'claude', message: 'Begin', ...more })
  await ask({})
  const first = await s.runner.claim()
  await s.runner.end(first, { type: 'started', sessionId: 'agent-same' }, false)
  await s.runner.end(first, { seq: 2, ...done(NO) })
  assert.equal((await s.runs.stop(s.accountId, (await ask(request)).id))?.state, 'stopped')
  const run = await ask({ message: 'Continue' })
  const spec = await s.runner.claim()
  assert.equal(spec.id, run.id)
  assert.equal(spec.resumeSessionId, 'agent-same')
  assert.ok(spec.prompt.includes(kind?.endsWith('quote') ? 'Count chairs.' : 'Read it'))
  assert.equal(spec.inputs.some(file => file.path === 'inputs/count.txt'), kind === 'result file')
  assert.equal(await markOf(run.id), kind ? YES : UNKNOWN)
  await s.runner.end(spec, done(NO))
  assert.equal(await markOf(run.id), kind ? YES : NO)
})

test('work handed to another computer keeps the source mark in its answer and the version it writes', async () => {
  const s = await desk(SIGNED_IN)
  const source = await s.make(YES)
  const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-' + randomUUID(), agent: 'claude', sources: [source], message: 'Write a memo' })
  assert.equal((await s.runner.claim()).id, run.id)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  const next = await s.another()
  const spec = await next.claim()
  assert.equal(spec.id, run.id)
  await next.end(spec, { ...done(NO), files: await next.upload(spec, memo('The next text.')) })
  assert.equal((await s.runs.usedWeb(s.accountId, [run.id])).get(run.id), YES)
  assert.deepEqual(await s.marks('doc-' + run.id), [[1, 'agent', YES]])
})
