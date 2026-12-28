import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { subscribe } from 'node:diagnostics_channel'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import JSZip from 'jszip'
import { HttpError, type AccountId, type FileId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, holdBack, inThisOrder, outboxMessages, secondIn, testApp } from '../../platform/testing/index.ts'
import { files, type FilesHandle } from '../files/index.ts'
import { identity, testSignIn, type TestSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../machines/index.ts'
import { runs, type RunFile, type RunsHandle, type RunView } from '../runs/index.ts'
import { workspace, WORKSPACE_LIMITS, type MutationResult, type WorkspaceHandle } from '../workspace/index.ts'
import { decks } from '../decks/index.ts'
import { FILE_FOR } from './agent.ts'
import { inTurn } from './convert.ts'
import { readPdf } from './fixtures.testkit.ts'
import { documents, type DocumentsHandle } from './index.ts'
import { CONVERT_LIMITS, CONVERT_TURNS } from './limits.ts'
import { createJudging, judgeOf } from './outside.ts'
import type { SaveResult } from './store.ts'
import { VERSIONS_COLLECTION, versionRecordId, type DocumentVersion, type VersionSummary } from './versions.ts'

const closers: Array<() => Promise<void>> = []
afterEach(() => Promise.all(closers.splice(0).map(close => close())))

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }

const p = (id: string, text: string) => ({ type: 'p', id, text })
const BODY = [{ type: 'h', level: 1, id: 'b1', text: 'Báo cáo thuê văn phòng' }, p('b2', 'Đoạn mở đầu.')]
const TAB_A = [...BODY, p('b3', 'Tab A viết thêm.')]
const TAB_B = [...BODY, p('b4', 'Tab B viết khác.')]
const SLIDES = [{ id: 's1', layout: 'title', title: 'Kế hoạch quý 1', body: 'Nội bộ', notes: '', source: '' }]

async function setup() {
  let h: { records: WorkspaceHandle; runs: RunsHandle; machines: MachinesHandle; documents: DocumentsHandle; files: FilesHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      h = { records: use(workspace), runs: use(runs), machines: use(machines), documents: use(documents), files: use(files) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, probe])
  closers.push(() => platform.close())
  if (!h) throw new Error('documents did not start')
  setPollHold(platform, 0)
  const handles = h
  const call = async (browser: TestSignIn, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: browser.headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const ok = async <T>(browser: TestSignIn, method: string, path: string, body?: unknown): Promise<T> => {
    const res = await call(browser, method, path, body)
    assert.equal(res.status, 200, await res.clone().text())
    return (await res.json()) as T
  }
  const sync = async (browser: TestSignIn, mutations: unknown[]) =>
    (await ok<{ results: MutationResult[] }>(browser, 'POST', '/api/sync/mutations', { mutations })).results
  const doc = async (accountId: AccountId, id: string) => {
    const record = await handles.records.get<string>(accountId, 'documents', id)
    return { rev: record?.rev ?? 0, data: record?.data ?? {} }
  }
  const versions = async (browser: TestSignIn, id: string) => (await ok<{ versions: VersionSummary[] }>(browser, 'GET', `/api/documents/${id}/versions`)).versions
  const version = async (browser: TestSignIn, id: string, n: number) => (await ok<{ version: DocumentVersion }>(browser, 'GET', `/api/documents/${id}/versions/${n}`)).version
  const save = (browser: TestSignIn, id: string, body: Record<string, unknown>) => ok<SaveResult>(browser, 'POST', `/api/documents/${id}/save`, body)
  const newDocument = async (browser: TestSignIn, id: string, data: Record<string, unknown>) => {
    const [result] = await sync(browser, [{ mutationId: `m-${id}`, collection: 'documents', id, op: 'put', data }])
    assert.equal(result?.status, 'applied')
  }
  const isClosed = async (accountId: AccountId, id: string) => (await handles.records.closedDocuments(accountId, [id])).has(id)
  const activity = async (accountId: AccountId) => (await handles.records.list<string>(accountId, 'activity')).map(r => r.data ?? {})

  const pair = async (accountId: AccountId) => {
    const { code } = await handles.machines.createPairingCode(accountId)
    const res = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Laptop', os: 'Ubuntu 24.04' }) })
    assert.equal(res.status, 200)
    return ((await res.json()) as { token: string }).token
  }
  const runner = (token: string) => {
    const auth = { authorization: `Bearer ${token}` }
    const claim = async (runnerVersion = LATEST_RUNNER_VERSION): Promise<RunSpec> => {
      const res = await app.request('/api/runner/poll', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ agents: [CLAUDE], running: [], version: runnerVersion }) })
      const commands = ((await res.json()) as { commands: RunnerCommand[] }).commands
      const run = commands.flatMap(c => (c.type === 'run' ? [c.run] : []))[0]
      if (!run) throw new Error('nothing to claim')
      return run
    }
    const input = async (spec: RunSpec, path: string) => {
      const fileId = spec.inputs.find(i => i.path === path)?.fileId
      const res = await app.request(`/api/runner/runs/${spec.id}/inputs/${fileId}`, { headers: auth })
      assert.equal(res.status, 200)
      return res.text()
    }
    const upload = async (spec: RunSpec, result: Record<string, string>, draft = false) => {
      const fileIds: string[] = []
      for (const [path, text] of Object.entries(result)) {
        const form = new FormData()
        form.set('leaseToken', spec.leaseToken)
        form.set('path', path)
        if (draft) form.set('draft', '1')
        form.set('file', new Blob([text]), path)
        const res = await app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: auth, body: form })
        assert.equal(res.status, 200, await res.clone().text())
        fileIds.push(((await res.json()) as { fileId: string }).fileId)
      }
      return fileIds
    }
    const end = async (spec: RunSpec, event: Record<string, unknown>, settle = true) => {
      const res = await app.request(`/api/runner/runs/${spec.id}/events`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ leaseToken: spec.leaseToken, events: [{ seq: 1, ...event }] }),
      })
      assert.equal(res.status, 200)
      if (settle) await platform.outbox.drain()
    }
    const finish = async (spec: RunSpec, result: Record<string, string>, settle = true) => end(spec, { type: 'done', text: 'Xong.', files: await upload(spec, result) }, settle)
    return { claim, input, upload, end, finish }
  }
  const ask = (browser: TestSignIn, id: string, body: Record<string, unknown> = {}) =>
    ok<{ run: RunView }>(browser, 'POST', `/api/documents/${id}/ask`, { requestId: `ask-${id}-${Math.random().toString(36).slice(2, 8)}`, sessionId: `ses-${Math.random().toString(36).slice(2, 10)}`, message: 'Viết thêm phần chi phí.', agent: 'claude', ...body })

  let deliveries = 0
  const redeliver = async (accountId: AccountId, run: RunView) => {
    const payload = { runId: run.id, accountId, sessionId: run.sessionId, state: 'done', issueId: run.issueId, documentId: run.documentId }
    await platform.db.tx(tx => platform.outbox.add(tx, 'runs.settled.documents', `${run.id}:again-${++deliveries}`, payload))
    return platform.outbox.drain()
  }

  return { isClosed, app, platform, ...handles, redeliver, call, ok, sync, doc, versions, version, save, newDocument, activity, pair, runner, ask }
}

test('the sync routes keep body and slides strict: two saves from the same base, the second is a conflict and nothing is written over', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Kế hoạch', body: [], slides: SLIDES })

  const [first] = await s.sync(browser, [{ mutationId: 'a-1', collection: 'documents', id: 'doc-1', op: 'patch', baseRev: 1, data: { body: TAB_A } }])
  const [second] = await s.sync(browser, [{ mutationId: 'b-1', collection: 'documents', id: 'doc-1', op: 'patch', baseRev: 1, data: { body: TAB_B } }])
  assert.equal(first?.status, 'applied')
  assert.equal(second?.status, 'conflict')
  const [blind] = await s.sync(browser, [{ mutationId: 'c-1', collection: 'documents', id: 'doc-1', op: 'patch', data: { body: TAB_B } }])
  assert.equal(blind?.status, 'conflict')
  const [titleOnly] = await s.sync(browser, [{ mutationId: 'd-1', collection: 'documents', id: 'doc-1', op: 'patch', data: { title: 'Báo cáo mới' } }])
  assert.equal(titleOnly?.status, 'applied')
  assert.deepEqual((await s.doc(browser.accountId, 'doc-1')).data['body'], TAB_A)

  const moved = [{ ...SLIDES[0], title: 'Đổi tên' }]
  const [deckA] = await s.sync(browser, [{ mutationId: 'a-2', collection: 'documents', id: 'deck-1', op: 'patch', baseRev: 1, data: { slides: moved } }])
  const [deckB] = await s.sync(browser, [{ mutationId: 'b-2', collection: 'documents', id: 'deck-1', op: 'patch', baseRev: 1, data: { slides: [] } }])
  assert.deepEqual([deckA?.status, deckB?.status], ['applied', 'conflict'])
  assert.deepEqual((await s.doc(browser.accountId, 'deck-1')).data['slides'], moved)

  const [forged] = await s.sync(browser, [{ mutationId: 'v-1', collection: 'documentVersions', id: 'x', op: 'put', data: { n: 1 } }])
  assert.equal(forged?.status, 'refused')
})

test('two tabs save from the same base: the first wins, the second is kept as a conflict version, and a resent save changes nothing', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })

  const a = await s.save(browser, 'doc-1', { requestId: 'tab-a-1', baseRev: 1, body: TAB_A })
  const b = await s.save(browser, 'doc-1', { requestId: 'tab-b-1', baseRev: 1, body: TAB_B })
  assert.equal(a.status, 'saved')
  assert.equal(a.rev, 2)
  assert.equal(b.status, 'conflict')
  assert.equal(b.rev, 2)
  assert.deepEqual([b.version.reason, b.version.applied, b.version.rev, b.version.by], ['conflict', false, 1, browser.accountId])
  const now = await s.doc(browser.accountId, 'doc-1')
  assert.deepEqual(now.data['body'], TAB_A)
  assert.equal(now.data['updatedBy'], browser.accountId)
  assert.equal(now.data['updatedAt'], s.platform.clock.now().toISOString())

  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.reason, v.rev, v.applied]), [[3, 'conflict', 1, false], [2, 'saved', 2, true], [1, 'saved', 1, true]])
  assert.deepEqual((await s.version(browser, 'doc-1', 3)).body, TAB_B)
  assert.deepEqual((await s.version(browser, 'doc-1', 1)).body, BODY)

  assert.deepEqual(await s.save(browser, 'doc-1', { requestId: 'tab-b-1', baseRev: 1, body: TAB_B }), b)
  assert.deepEqual(await s.save(browser, 'doc-1', { requestId: 'tab-a-1', baseRev: 1, body: TAB_A }), a)
  assert.equal((await s.versions(browser, 'doc-1')).length, 3)
  assert.equal((await s.doc(browser.accountId, 'doc-1')).rev, 2)
  const mirrored = (await s.records.list(browser.accountId, 'documentVersions')).map(r => r.data?.['n']).toSorted()
  assert.deepEqual(mirrored, [1, 2, 3])
  assert.equal((await s.records.list<string>(browser.accountId, 'documentVersions'))[0]?.data?.['body'], undefined)

  const bad = await s.call(browser, 'POST', '/api/documents/doc-1/save', { requestId: 'tab-a-bad', baseRev: 2, body: [{ type: 'p', id: 'x' }] })
  assert.equal(bad.status, 400)
  const wrongKind = await s.call(browser, 'POST', '/api/documents/doc-1/save', { requestId: 'tab-a-deck', baseRev: 2, slides: SLIDES })
  assert.equal(wrongKind.status, 400)
})

test('a save with a title over the limit stores the text and cuts the repaired title, in the document and its version alike', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Memo', body: BODY })
  const title = `${'a'.repeat(498)}\0😀 and more`
  assert.equal((await s.save(browser, 'doc-1', { requestId: 'long-1', baseRev: 1, title, body: TAB_A })).status, 'saved')
  const saved = await s.doc(browser.accountId, 'doc-1')
  assert.deepEqual([saved.data['title'], saved.data['body']], [`${'a'.repeat(498)}😀`, TAB_A])
  assert.equal((await s.versions(browser, 'doc-1'))[0]?.title, saved.data['title'])
  const count = (await s.versions(browser, 'doc-1')).length
  await s.save(browser, 'doc-1', { requestId: 'long-2', baseRev: saved.rev, title, body: TAB_A, newVersion: true })
  assert.deepEqual([(await s.doc(browser.accountId, 'doc-1')).rev, (await s.versions(browser, 'doc-1')).length], [saved.rev, count])
})

test('a longer title that a document already has stays when its text is saved with it', async t => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const title = 'a'.repeat(620)
  const { titleChars } = WORKSPACE_LIMITS
  t.after(() => void (WORKSPACE_LIMITS.titleChars = titleChars))
  WORKSPACE_LIMITS.titleChars = title.length
  await s.newDocument(browser, 'doc-1', { title, body: BODY })
  WORKSPACE_LIMITS.titleChars = titleChars
  assert.equal((await s.save(browser, 'doc-1', { requestId: 'kept-1', baseRev: 1, title, body: TAB_A })).status, 'saved')
  const saved = await s.doc(browser.accountId, 'doc-1')
  assert.deepEqual([saved.data['title'], saved.data['body']], [title, TAB_A])
  assert.equal((await s.versions(browser, 'doc-1'))[0]?.title, title)
})

test('Save version adds a version when something changed since the last one, answers the last one when nothing did, and later saves never fold into it', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Slide', slides: SLIDES })

  await s.save(browser, 'doc-1', { requestId: 'auto-1', baseRev: 1, body: TAB_A })
  s.platform.clock.advance(60_000)
  const clicked = await s.save(browser, 'doc-1', { requestId: 'click-1', baseRev: 2, body: [...TAB_A, p('b8', 'Chốt.')], newVersion: true })
  assert.deepEqual([clicked.status, clicked.version.n, clicked.rev], ['saved', 3, 3])
  s.platform.clock.advance(60_000)
  const later = await s.save(browser, 'doc-1', { requestId: 'auto-2', baseRev: 3, body: TAB_B })
  assert.equal(later.version.n, 4)
  s.platform.clock.advance(60_000)
  const grouped = await s.save(browser, 'doc-1', { requestId: 'auto-3', baseRev: 4, body: [...TAB_B, p('b9', 'Thêm.')] })
  assert.equal(grouped.version.n, 4)
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.rev]), [[4, 5], [3, 3], [2, 2], [1, 1]])

  const same = await s.save(browser, 'doc-1', { requestId: 'click-2', baseRev: 5, body: [...TAB_B, p('b9', 'Thêm.')], newVersion: true })
  const twice = await s.save(browser, 'doc-1', { requestId: 'click-3', baseRev: 5, body: [...TAB_B, p('b9', 'Thêm.')], newVersion: true })
  assert.deepEqual([same.status, same.rev, same.version.n, twice.version.n], ['saved', 5, 4, 4])
  assert.deepEqual(await s.save(browser, 'doc-1', { requestId: 'click-2', baseRev: 5, body: [...TAB_B, p('b9', 'Thêm.')], newVersion: true }), same)
  s.platform.clock.advance(60_000)
  const changedLater = await s.save(browser, 'doc-1', { requestId: 'auto-4', baseRev: 5, body: [p('z', 'Khác hẳn.')] })
  assert.equal(changedLater.version.n, 5)
  assert.deepEqual((await s.version(browser, 'doc-1', 4)).body, [...TAB_B, p('b9', 'Thêm.')])
  assert.equal((await s.versions(browser, 'doc-1')).length, 5)

  const slides = [{ ...SLIDES[0], title: 'Kế hoạch quý 2' }]
  await s.save(browser, 'deck-1', { requestId: 'deck-auto', baseRev: 1, slides })
  const first = await s.save(browser, 'deck-1', { requestId: 'deck-click-1', baseRev: 2, slides, newVersion: true })
  const second = await s.save(browser, 'deck-1', { requestId: 'deck-click-2', baseRev: 2, slides, newVersion: true })
  assert.deepEqual([first.version.n, second.version.n, second.rev], [2, 2, 2])
  assert.equal((await s.versions(browser, 'deck-1')).length, 2)
  assert.equal((await s.call(browser, 'POST', '/api/documents/deck-1/save', { requestId: 'deck-bad', baseRev: 2, slides, newVersion: 'yes' })).status, 400)
})

test('opening a document or touching it without changing content or title keeps no copy; a title change or a content change does', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  const saved = await s.save(browser, 'doc-1', { requestId: 's1', baseRev: 1, body: TAB_A, newVersion: true })
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.reason]), [[2, 'saved'], [1, 'saved']])

  const stamp = async (id: string, data: Record<string, unknown>) => {
    const [result] = await s.sync(browser, [{ mutationId: id, collection: 'documents', id: 'doc-1', op: 'patch', data }])
    assert.equal(result?.status, 'applied')
    return (await s.doc(browser.accountId, 'doc-1')).rev
  }
  await stamp('open-1', { viewed: { [browser.accountId]: s.platform.clock.now().toISOString() } })
  const rev = await stamp('touch-1', { touched: s.platform.clock.now().toISOString() })
  assert.ok(rev > saved.rev)
  s.platform.clock.advance(20 * 60_000)
  const opened = await s.save(browser, 'doc-1', { requestId: 's2', baseRev: rev, body: TAB_A, newVersion: true })
  assert.deepEqual([opened.status, opened.version.n, opened.rev], ['saved', 2, rev])
  const autosave = await s.save(browser, 'doc-1', { requestId: 's3', baseRev: rev, body: TAB_A })
  assert.equal(autosave.version.n, 2)
  assert.equal((await s.versions(browser, 'doc-1')).length, 2)

  const renamed = await s.save(browser, 'doc-1', { requestId: 's4', baseRev: rev, title: 'Báo cáo quý 1', body: TAB_A, newVersion: true })
  assert.deepEqual([renamed.version.n, renamed.version.title], [3, 'Báo cáo quý 1'])
  const syncedRev = await stamp('rename-2', { title: 'Báo cáo cuối' })
  const afterRename = await s.save(browser, 'doc-1', { requestId: 's5', baseRev: syncedRev, body: TAB_A, newVersion: true })
  assert.deepEqual([afterRename.version.n, afterRename.version.title], [4, 'Báo cáo cuối'])
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.title]), [[4, 'Báo cáo cuối'], [3, 'Báo cáo quý 1'], [2, 'Báo cáo'], [1, 'Báo cáo']])

  const viewedRev = await stamp('open-2', { viewed: { [browser.accountId]: s.platform.clock.now().toISOString() } })
  const changed = await s.save(browser, 'doc-1', { requestId: 's6', baseRev: viewedRev, body: TAB_B, newVersion: true })
  assert.deepEqual([changed.version.n, changed.rev > viewedRev], [5, true])
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => v.reason), ['saved', 'saved', 'saved', 'saved', 'saved'])

  const stale = await s.save(browser, 'doc-1', { requestId: 's7', baseRev: viewedRev, body: TAB_B })
  assert.deepEqual([stale.status, stale.version.n, stale.version.reason, stale.version.applied], ['conflict', 6, 'conflict', false])
  assert.deepEqual((await s.version(browser, 'doc-1', 6)).body, TAB_B)
})

test('saves by one person within ten minutes update one version, later saves add one, and a restore keeps what it replaced', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })

  await s.save(browser, 'doc-1', { requestId: 'r1', baseRev: 1, body: TAB_A })
  s.platform.clock.advance(60_000)
  const second = await s.save(browser, 'doc-1', { requestId: 'r2', baseRev: 2, body: [...TAB_A, p('b5', 'Thêm.')] })
  assert.equal(second.version.n, 2)
  s.platform.clock.advance(10 * 60_000)
  const third = await s.save(browser, 'doc-1', { requestId: 'r3', baseRev: 3, body: TAB_B })
  assert.equal(third.version.n, 3)
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.rev]), [[3, 4], [2, 3], [1, 1]])

  const [typed] = await s.sync(browser, [{ mutationId: 'typed', collection: 'documents', id: 'doc-1', op: 'patch', baseRev: 4, data: { body: [p('t', 'Gõ qua sync.')] } }])
  assert.equal(typed?.status, 'applied')
  const restored = await s.ok<{ status: string; rev: number; version: VersionSummary }>(browser, 'POST', '/api/documents/doc-1/versions/1/restore', { requestId: 'restore-1' })
  assert.deepEqual([restored.status, restored.rev, restored.version.reason, restored.version.restoredFrom, restored.version.n], ['restored', 6, 'restore', 1, 5])
  assert.deepEqual((await s.doc(browser.accountId, 'doc-1')).data['body'], BODY)
  const list = await s.versions(browser, 'doc-1')
  assert.deepEqual(list.map(v => [v.n, v.reason, v.rev]), [[5, 'restore', 6], [4, 'saved', 5], [3, 'saved', 4], [2, 'saved', 3], [1, 'saved', 1]])
  assert.deepEqual((await s.version(browser, 'doc-1', 4)).body, [p('t', 'Gõ qua sync.')])

  const again = await s.ok<{ rev: number }>(browser, 'POST', '/api/documents/doc-1/versions/1/restore', { requestId: 'restore-1' })
  assert.equal(again.rev, 6)
  assert.equal((await s.versions(browser, 'doc-1')).length, 5)
  assert.equal((await s.call(browser, 'POST', '/api/documents/doc-1/versions/99/restore', { requestId: 'restore-2' })).status, 404)
})

test('another account gets 404 for every document route', async () => {
  const s = await setup()
  const owner = await testSignIn(s.app, s.platform)
  const other = await testSignIn(s.app, s.platform)
  await s.newDocument(owner, 'doc-1', { title: 'Báo cáo', body: BODY })
  await s.save(owner, 'doc-1', { requestId: 'r1', baseRev: 1, body: TAB_A })
  for (const [method, path, body] of [
    ['POST', '/api/documents/doc-1/save', { requestId: 'x1', baseRev: 2, body: TAB_B }],
    ['GET', '/api/documents/doc-1/versions'],
    ['GET', '/api/documents/doc-1/versions/1'],
    ['POST', '/api/documents/doc-1/versions/1/restore', { requestId: 'x2' }],
    ['POST', '/api/documents/doc-1/ask', { requestId: 'x3', sessionId: 'ses-x', message: 'hi', agent: 'claude' }],
    ['GET', '/api/documents/doc-1/export'],
  ] as const) {
    const res = await s.call(other, method, path, body)
    assert.equal(res.status, 404, `${method} ${path}`)
  }
  assert.equal(await s.documents.exportFor(other.accountId, 'doc-1'), null)
  assert.deepEqual((await s.doc(owner.accountId, 'doc-1')).data['body'], TAB_A)
})

test('asking Legan hands it report.md; a result on an unchanged document is applied and the old text becomes a version', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'issue', collection: 'issues', id: 'MKT-1', op: 'put', data: { title: 'Thuê văn phòng', team: 'mkt' } }])
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY, issue: 'MKT-1' })

  const { run } = await s.ask(browser, 'doc-1')
  assert.equal(run.issueId, 'MKT-1')
  assert.equal(run.documentId, 'doc-1')
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['report.md'])
  const markdown = await runner.input(spec, 'report.md')
  assert.equal(markdown, '# Báo cáo thuê văn phòng\n\nĐoạn mở đầu.\n')
  assert.match(spec.prompt, /Viết thêm phần chi phí\./)
  assert.match(spec.prompt, /Edit that file in place and save it as Markdown/)

  await runner.finish(spec, { 'report.md': `${markdown}\n## Chi phí\n\n- Thuê: **20 triệu**/tháng\n` })
  const now = await s.doc(browser.accountId, 'doc-1')
  assert.equal(now.rev, 2)
  assert.equal(now.data['updatedBy'], 'legan')
  const body = now.data['body'] as Array<{ id: string; type: string; text: string; by?: string }>
  assert.deepEqual(body.map(b => [b.type, b.text]), [['h', 'Báo cáo thuê văn phòng'], ['p', 'Đoạn mở đầu.'], ['h', 'Chi phí'], ['li', 'Thuê: 20 triệu/tháng']])
  assert.deepEqual(body.slice(0, 2).map(b => b.id), ['b1', 'b2'])
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.reason, v.by, v.run]), [[2, 'agent', 'legan', run.id], [1, 'saved', null, null]])
  assert.deepEqual((await s.version(browser, 'doc-1', 1)).body, BODY)
  const said = (await s.activity(browser.accountId)).find(a => a['run'] === run.id && a['document'] === 'doc-1')
  assert.equal(said?.['text'], 'Legan updated “Báo cáo”. The earlier text is kept in the document’s history.')
  assert.equal(said?.['issue'], 'MKT-1')
})

test('a result that arrives after someone edited the document is kept as a version, not applied, and the work item says what to do', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY, issue: 'MKT-2' })
  const { run } = await s.ask(browser, 'doc-1')
  const spec = await runner.claim()
  const saved = await s.save(browser, 'doc-1', { requestId: 'edit-1', baseRev: 1, body: TAB_A })
  assert.equal(saved.status, 'saved')

  await runner.finish(spec, { 'report.md': '# Báo cáo của Legan\n\nNội dung mới.\n' })
  const now = await s.doc(browser.accountId, 'doc-1')
  assert.equal(now.rev, 2)
  assert.deepEqual(now.data['body'], TAB_A)
  const list = await s.versions(browser, 'doc-1')
  assert.deepEqual(list.map(v => [v.n, v.reason, v.rev, v.applied]), [[3, 'agent_not_applied', 1, false], [2, 'saved', 2, true], [1, 'saved', 1, true]])
  assert.deepEqual((await s.version(browser, 'doc-1', 3)).body?.map(b => ('text' in b ? b.text : '')), ['Báo cáo của Legan', 'Nội dung mới.'])
  const said = (await s.activity(browser.accountId)).find(a => a['run'] === run.id && a['document'] === 'doc-1')
  assert.equal(said?.['text'], '“Báo cáo” was edited while Legan worked, so Legan’s version was not applied and nothing was overwritten. It is saved as version 3 in the document’s history: open the history to compare it with the current text and restore it if you want it.')
  assert.equal(said?.['version'], 3)
  assert.equal(list[0]?.why, '“Báo cáo” was edited while Legan worked, so this version was not applied.')
  assert.equal(list[1]?.why, null)

  const restored = await s.ok<{ rev: number }>(browser, 'POST', '/api/documents/doc-1/versions/3/restore', { requestId: 'take-legan' })
  assert.equal(restored.rev, 3)
  assert.deepEqual((await s.doc(browser.accountId, 'doc-1')).data['body'], (await s.version(browser, 'doc-1', 3)).body)
})

test('work on a document that is edited while the work waits gets the text as it was when asked, and its result is kept as a version, not applied', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  const { run } = await s.ask(browser, 'doc-1')
  assert.equal((await s.save(browser, 'doc-1', { requestId: 'edit-1', baseRev: 1, body: TAB_A })).status, 'saved')
  assert.equal((await s.runs.get(browser.accountId, run.id))?.state, 'queued')

  const spec = await runner.claim()
  assert.equal(spec.id, run.id)
  const given = await runner.input(spec, 'report.md')
  assert.match(given, /Đoạn mở đầu\./)
  assert.doesNotMatch(given, /Tab A viết thêm\./)
  await runner.finish(spec, { 'report.md': '# Báo cáo của Legan\n\nNội dung mới.\n' })
  assert.deepEqual((await s.doc(browser.accountId, 'doc-1')).data['body'], TAB_A)
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.reason, v.applied]), [[3, 'agent_not_applied', false], [2, 'saved', true], [1, 'saved', true]])
})

test('a result is applied when only the record changed while Legan worked: a field value, a link, a viewed stamp or the title', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Bản ghi nhớ', body: BODY, template: 'legal-memo', fields: { to: '' } })
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Kế hoạch', body: [], slides: SLIDES })
  for (const [id, data] of [
    ['doc-1', { fields: { to: 'Công ty Bình Minh' } }],
    ['doc-1', { issue: 'MKT-9' }],
    ['doc-1', { viewed: { [browser.accountId]: '2026-12-18T08:00:00.000Z' } }],
    ['doc-1', { title: 'Bản ghi nhớ pháp lý' }],
    ['deck-1', { viewed: { [browser.accountId]: '2026-12-18T08:00:00.000Z' } }],
  ] as const) {
    const { run } = await s.ask(browser, id)
    const spec = await runner.claim()
    const before = await s.doc(browser.accountId, id)
    const [touched] = await s.sync(browser, [{ mutationId: `touch-${run.id}`, collection: 'documents', id, op: 'patch', baseRev: before.rev, data }])
    assert.equal(touched?.status, 'applied')
    const result: Record<string, string> = id === 'deck-1'
      ? { 'deck.json': JSON.stringify({ slides: [...SLIDES, { layout: 'section', title: `Phần ${run.id}` }] }) }
      : { 'report.md': `${await runner.input(spec, 'report.md')}\nĐoạn ${run.id}.\n` }
    await runner.finish(spec, result)
    const now = await s.doc(browser.accountId, id)
    assert.equal(now.data['updatedBy'], 'legan', JSON.stringify(data))
    for (const [key, value] of Object.entries(data)) assert.deepEqual(now.data[key], value)
    const [latest] = await s.versions(browser, id)
    assert.deepEqual([latest?.reason, latest?.run, latest?.applied, latest?.why], ['agent', run.id, true, null])
  }
  const body = (await s.doc(browser.accountId, 'doc-1')).data['body'] as Array<{ text: string }>
  assert.equal(body.filter(b => b.text.startsWith('Đoạn run_')).length, 4)
})

test('a broken deck.json applies nothing and the work item lists its problems; delivering the result twice changes nothing more', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Kế hoạch quý 1', body: [], slides: SLIDES })
  const { run } = await s.ask(browser, 'deck-1', { issueId: 'MKT-3' })
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['deck.json'])
  assert.deepEqual(JSON.parse(await runner.input(spec, 'deck.json')), { slides: SLIDES })
  assert.match(spec.prompt, /The slide deck is the file deck\.json/)

  const broken = { slides: [...SLIDES, { layout: 'chart', title: 'Doanh thu', chart: { label: 'Doanh thu', unit: 'tỷ', series: [] } }, { layout: 'twoColumn' }] }
  await runner.finish(spec, { 'deck.json': JSON.stringify(broken) })
  const now = await s.doc(browser.accountId, 'deck-1')
  assert.equal(now.rev, 1)
  assert.deepEqual(now.data['slides'], SLIDES)
  assert.deepEqual(await s.ok(browser, 'GET', '/api/documents/deck-1/versions'), { versions: [] })
  const said = (await s.activity(browser.accountId)).filter(a => a['run'] === run.id && a['document'] === 'deck-1')
  assert.equal(said.length, 1)
  assert.equal(said[0]?.['text'], [
    'Legan’s changes to “Kế hoạch quý 1” were not applied, because deck.json has problems:',
    '- slide 2: chart series needs at least one point',
    '- slide 3: columns must hold exactly two columns, not 0',
    'Ask Legan to fix deck.json, or make the change yourself. The file is attached.',
  ].join('\n'))
  assert.deepEqual((said[0]?.['attach'] as Array<{ path: string }> | undefined)?.map(f => f.path), ['deck.json'])

  const seq = async () => (await s.records.changesSince(browser.accountId, 0)).resync ? -1 : ((await s.records.changesSince(browser.accountId, 0)) as { seq: number }).seq
  const before = await seq()
  assert.equal(await s.redeliver(browser.accountId, run), 1)
  assert.equal(await seq(), before)
})

type Told = { id: string; runId?: string; type: string; body?: string; attach?: { fileId: string; name: string }[] }
const toldIn = async (s: Awaited<ReturnType<typeof setup>>, accountId: AccountId, sessionId: string, runId: string) =>
  ((await sessionOf(s, accountId, sessionId))['activities'] as Told[]).filter(a => a.runId === runId && a.type === 'response' && a.id.startsWith(`${runId}-document`))
const BROKEN = JSON.stringify({ slides: [...SLIDES, { layout: 'twoColumn' }] })
const BROKEN_WORDS = [
  'Legan’s changes to “Kế hoạch quý 1” were not applied, because deck.json has a problem:',
  '- slide 2: columns must hold exactly two columns, not 0',
  'Ask Legan to fix deck.json, or make the change yourself.',
].join('\n')

async function withDeck() {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Kế hoạch quý 1', body: [], slides: SLIDES })
  return { s, browser, runner }
}

test('without a work item, the conversation says why a deck was not changed and carries the file, once for each run', async () => {
  const { s, browser, runner } = await withDeck()
  const { run } = await s.ask(browser, 'deck-1', { sessionId: 'ses-why' })
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN })
  const told = await toldIn(s, browser.accountId, 'ses-why', run.id)
  assert.deepEqual(told.map(a => [a.body, a.attach?.map(f => f.name)]), [[`${BROKEN_WORDS} The file is attached.`, ['deck.json']]])
  const file = await s.app.request(`/api/files/${told[0]?.attach?.[0]?.fileId}`, { headers: browser.headers })
  assert.equal(await file.text(), BROKEN)
  assert.deepEqual((await s.activity(browser.accountId)).filter(a => a['run'] === run.id), [])

  await s.redeliver(browser.accountId, run)
  assert.deepEqual(await toldIn(s, browser.accountId, 'ses-why', run.id), told)

  const again = (await s.ok<{ run: RunView }>(browser, 'POST', `/api/runs/${run.id}/rerun`, { requestId: 'why-again' })).run
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN })
  assert.deepEqual(await toldIn(s, browser.accountId, 'ses-why', run.id), told)
  assert.equal((await toldIn(s, browser.accountId, 'ses-why', again.id)).length, 1)
})

test('what Legan says about a result is not part of the next prompt', async () => {
  const { s, browser, runner } = await withDeck()
  const { run } = await s.ask(browser, 'deck-1', { sessionId: 'ses-next' })
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN })
  assert.equal((await toldIn(s, browser.accountId, 'ses-next', run.id)).length, 1)
  await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'deck-1', op: 'delete' }])
  await startWork(s, browser, { sessionId: 'ses-next', message: 'Còn gì nữa không?' })
  const { prompt } = await runner.claim()
  assert.match(prompt, /Viết thêm phần chi phí\.[\s\S]*Xong\.[\s\S]*Còn gì nữa không\?/)
  assert.doesNotMatch(prompt, /were not applied|must hold exactly two columns|Kế hoạch quý 1/)
})

test('without a work item, the conversation says why a new deck did not appear', async () => {
  const { s, browser, runner } = await withDeck()
  const run = await startWork(s, browser, { sessionId: 'ses-new', message: 'Tóm tắt kế hoạch' })
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN })
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-new', run.id)).map(a => [a.body?.split('\n')[0], a.attach?.length]), [['Legan’s deck was not created, because deck.json has a problem:', 1]])
})

test('the conversation says that a file is attached only when the file is still there', async () => {
  const { s, browser, runner } = await withDeck()
  const { run } = await s.ask(browser, 'deck-1', { sessionId: 'ses-gone' })
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN }, false)
  const [file] = (await s.runs.get(browser.accountId, run.id))?.files ?? []
  assert.ok(file)
  await s.files.remove(browser.accountId, file.fileId)
  await s.platform.outbox.drain()
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-gone', run.id)).map(a => [a.body, a.attach]), [[[
    'Legan’s changes to “Kế hoạch quý 1” were not applied, because deck.json has a problem:',
    '- deck.json: is gone from the file store',
    'Ask Legan to fix deck.json, or make the change yourself.',
  ].join('\n'), undefined]])
})

test('without a work item, the files a conversation gets are looked up on the connection that writes there', async () => {
  const { s, browser, runner } = await withDeck()
  for (const [sessionId, gone, file] of [['ses-one-broken', false, BROKEN], ['ses-one-deleted', true, JSON.stringify({ slides: SLIDES })]] as const) {
    const { run } = await s.ask(browser, 'deck-1', { sessionId })
    const spec = await runner.claim()
    if (gone) await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'deck-1', op: 'delete' }])
    await runner.finish(spec, { 'deck.json': file }, false)
    assert.deepEqual(await secondIn(s, () => s.platform.outbox.drain()), [])
    assert.deepEqual((await toldIn(s, browser.accountId, sessionId, run.id)).map(a => a.attach?.map(f => f.name)), [['deck.json']])
  }
})

test('without a work item, the conversation says when a text was edited or deleted while Legan worked', async () => {
  const { s, browser, runner } = await withDeck()
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  const edited = (await s.ask(browser, 'doc-1', { sessionId: 'ses-edited' })).run
  const spec = await runner.claim()
  await s.save(browser, 'doc-1', { requestId: 'person', baseRev: 1, body: TAB_A })
  await runner.finish(spec, { 'report.md': '# Khác\n\nLegan viết lại.\n' })
  const kept = (await s.versions(browser, 'doc-1')).find(v => v.reason === 'agent_not_applied')
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-edited', edited.id)).map(a => [a.body, a.attach]), [[
    `“Báo cáo” was edited while Legan worked, so Legan’s version was not applied and nothing was overwritten. It is saved as version ${kept?.n} in the document’s history: open the history to compare it with the current text and restore it if you want it.`, undefined,
  ]])

  const deleted = (await s.ask(browser, 'doc-1', { sessionId: 'ses-deleted' })).run
  const last = await runner.claim()
  await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'doc-1', op: 'delete' }])
  await runner.finish(last, { 'report.md': '# Khác\n' })
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-deleted', deleted.id)).map(a => [a.body, a.attach?.map(f => f.name)]), [[
    'Legan finished, but the document was deleted while it worked, so its changes were not applied. The file is attached.', ['report.md'],
  ]])
})

test('with a work item, the comment and the conversation both say once why a deck was not changed, and a change that was applied is not explained', async () => {
  const { s, browser, runner } = await withDeck()
  const { run } = await s.ask(browser, 'deck-1', { issueId: 'MKT-3', sessionId: 'ses-issue' })
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN })
  const comments = (await s.activity(browser.accountId)).filter(a => a['run'] === run.id && a['document'] === 'deck-1')
  assert.deepEqual(comments.map(a => [a['text'], (a['attach'] as { path: string }[]).map(f => f.path)]), [[`${BROKEN_WORDS} The file is attached.`, ['deck.json']]])
  const told = await toldIn(s, browser.accountId, 'ses-issue', run.id)
  assert.deepEqual(told.map(a => [a.body, a.attach?.map(f => f.name)]), [[`${BROKEN_WORDS} The file is attached.`, ['deck.json']]])
  await s.redeliver(browser.accountId, run)
  assert.deepEqual(await toldIn(s, browser.accountId, 'ses-issue', run.id), told)
  const onItem = (await s.ask(browser, 'deck-1', { issueId: 'MKT-3', sessionId: 'ses-issue' })).run
  await runner.finish(await runner.claim(), { 'deck.json': JSON.stringify({ slides: [{ ...SLIDES[0], title: 'Khác' }] }) })
  assert.deepEqual(await toldIn(s, browser.accountId, 'ses-issue', onItem.id), [])
  const fine = (await s.ask(browser, 'deck-1', { sessionId: 'ses-fine' })).run
  await runner.finish(await runner.claim(), { 'deck.json': JSON.stringify({ slides: [{ ...SLIDES[0], title: 'Mới' }] }) })
  assert.deepEqual(await toldIn(s, browser.accountId, 'ses-fine', fine.id), [])
})

test('with a work item, why a deck was not changed is kept when something else about the same run is written at the same moment', async () => {
  const { s, browser, runner } = await withDeck()
  const { run } = await s.ask(browser, 'deck-1', { issueId: 'MKT-3', sessionId: 'ses-same-moment' })
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN }, false)
  const [, written] = await inThisOrder(s.platform, tx => s.records.mutate(browser.accountId, 'browser', [], { tx }), [
    () => s.platform.outbox.drain(),
    () => s.platform.db.tx(async tx => {
      await s.runs.holdRunning(tx, browser.accountId, run.id)
      await s.records.mutate(browser.accountId, 'browser', [], { tx })
    }).then(() => 'written', (error: { code: string }) => error.code),
  ])
  assert.equal(written, 'written')
  assert.deepEqual(s.platform.logs.filter(entry => entry['event'] === 'outbox.handler_failed'), [])
  assert.equal((await toldIn(s, browser.accountId, 'ses-same-moment', run.id)).length, 1)
})

test('with a work item, the conversation says when a text was edited or deleted while Legan worked', async () => {
  const { s, browser, runner } = await withDeck()
  await s.sync(browser, [{ mutationId: 'i-41', collection: 'issues', id: 'MKT-41', op: 'put', data: { title: 'Báo cáo', team: 'mkt' } }])
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY, issue: 'MKT-41' })
  const commentOf = async (runId: string) => (await s.records.get<string>(browser.accountId, 'activity', `act-${runId}-document`))?.data
  const edited = (await s.ask(browser, 'doc-1', { sessionId: 'ses-edited' })).run
  assert.equal(edited.issueId, 'MKT-41')
  const spec = await runner.claim()
  await s.save(browser, 'doc-1', { requestId: 'person', baseRev: 1, body: TAB_A })
  await runner.finish(spec, { 'report.md': '# Khác\n\nLegan viết lại.\n' })
  const [line, ...more] = await toldIn(s, browser.accountId, 'ses-edited', edited.id)
  assert.match(line?.body ?? '', /^“Báo cáo” was edited while Legan worked, so Legan’s version was not applied/)
  assert.deepEqual([(await commentOf(edited.id))?.['text'], more], [line?.body, []])

  const deleted = (await s.ask(browser, 'doc-1', { sessionId: 'ses-deleted' })).run
  const last = await runner.claim()
  await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'doc-1', op: 'delete' }])
  await runner.finish(last, { 'report.md': '# Khác\n' })
  const words = 'Legan finished, but the document was deleted while it worked, so its changes were not applied. The file is attached.'
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-deleted', deleted.id)).map(a => [a.body, a.attach?.map(f => f.name)]), [[words, ['report.md']]])
  assert.equal((await commentOf(deleted.id))?.['text'], words)
})

const REPORT_MD = 'Giá thuê tăng.\n'
const SAVED_DECK = JSON.stringify({ slides: [{ layout: 'title', title: 'Giá thuê' }] })

async function withBoth(titles: { report: string; deck: string }) {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'i-42', collection: 'issues', id: 'MKT-42', op: 'put', data: { title: 'Quý 1', team: 'mkt', document: 'doc-both' } }])
  await s.newDocument(browser, 'doc-both', { title: titles.report, body: BODY, issue: 'MKT-42' })
  await s.newDocument(browser, 'deck-both', { kind: 'deck', title: titles.deck, body: [], slides: SLIDES, issue: 'MKT-42' })
  const talk = async (on: 'doc-both' | 'deck-both', saved: Record<string, string>, { sessionId = 'ses-both', issueId = 'MKT-42' as string | null } = {}) => {
    const run = await startWork(s, browser, { sessionId, issueId, documentId: on, message: 'Sửa giúp tôi' })
    await runner.finish(await runner.claim(), saved)
    return run
  }
  await talk('doc-both', { 'report.md': 'Bản đầu.\n' })
  await talk('deck-both', { 'deck.json': JSON.stringify({ slides: SLIDES }) })
  assert.deepEqual(((await sessionOf(s, browser.accountId, 'ses-both'))['documents'] as string[]).toSorted(), ['deck-both', 'doc-both'])
  return { s, browser, runner, talk }
}

for (const [saved, on, file, body, words] of [
  ['slides', 'doc-both', 'deck.json', SAVED_DECK, 'Legan saved slides, but could change only “Báo cáo thuê nhà” here. To change “Slide thuê nhà”, open it in Legan and ask there. The file is attached.'],
  ['a report', 'deck-both', 'report.md', REPORT_MD, 'Legan saved a report, but could change only “Slide thuê nhà” here. To change “Báo cáo thuê nhà”, open it in Legan and ask there. The file is attached.'],
] as const) test(`when Legan saved ${saved} but could change only the other document, the work item and the conversation say so, with the file`, async () => {
  const { s, browser, talk } = await withBoth({ report: 'Báo cáo thuê nhà', deck: 'Slide thuê nhà' })
  const before = [await s.doc(browser.accountId, 'doc-both'), await s.doc(browser.accountId, 'deck-both')]
  const run = await talk(on, { [file]: body })
  const comment = (await s.records.get<string>(browser.accountId, 'activity', `act-${run.id}-document`))?.data
  assert.deepEqual([comment?.['text'], comment?.['issue'], (comment?.['attach'] as { path: string }[] | undefined)?.map(f => f.path), comment?.['document']], [words, 'MKT-42', [file], undefined])
  const told = await toldIn(s, browser.accountId, 'ses-both', run.id)
  assert.deepEqual(told.map(a => [a.body, a.attach?.map(f => f.name)]), [[words, [file]]])
  const read = await s.app.request(`/api/files/${told[0]?.attach?.[0]?.fileId}`, { headers: browser.headers })
  assert.equal(await read.text(), body)
  assert.deepEqual([await s.doc(browser.accountId, 'doc-both'), await s.doc(browser.accountId, 'deck-both')], before)
  assert.deepEqual(await s.documents.agentOutcome(browser.accountId, run.id), { document: null, applied: false, results: [{ document: null, version: null, applied: false, file: null, checks: null, why: words }] })

  const all = await s.records.changesSince(browser.accountId, 0)
  await s.redeliver(browser.accountId, run)
  assert.deepEqual(await s.records.changesSince(browser.accountId, 0), all)

  const alone = await talk(on, { [file]: body }, { sessionId: 'ses-both', issueId: null })
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-both', alone.id)).map(a => a.body), [words])
})

for (const [on, results] of [
  ['doc-both', ['report.md', 'deck.json']],
  ['deck-both', ['deck.json', 'report.md']],
] as const) test(`a run that changes ${on === 'doc-both' ? 'the report' : 'the deck'} and also saves the other file says so beside the change`, async () => {
  const { s, browser, talk } = await withBoth({ report: 'Thuê nhà', deck: 'Thuê nhà' })
  const run = await talk(on, { 'report.md': REPORT_MD, 'deck.json': SAVED_DECK })
  const [first, second] = await Promise.all(['', '-new'].map(async slot => (await s.records.get<string>(browser.accountId, 'activity', `act-${run.id}-document${slot}`))?.data))
  assert.match(String(first?.['text']), /^Legan updated “Thuê nhà”\./)
  const words = on === 'doc-both'
    ? 'Legan saved slides, but could change only the document “Thuê nhà” here. To change the deck “Thuê nhà”, open it in Legan and ask there. The file is attached.'
    : 'Legan saved a report, but could change only the deck “Thuê nhà” here. To change the document “Thuê nhà”, open it in Legan and ask there. The file is attached.'
  assert.equal(second?.['text'], words)
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-both', run.id)).map(a => [a.body, a.attach?.map(f => f.name)]), [[words, [results[1]]]])
  assert.deepEqual((await s.documents.agentOutcome(browser.accountId, run.id))?.results.map(r => [r.document, r.applied, r.file]), [[on, true, results[0]], [null, false, results[1]]])
})

for (const [gone, words] of [
  ['doc-both', 'Legan saved slides, but the document it worked on was deleted. To change “Slide thuê nhà”, open it in Legan and ask there. The file is attached.'],
  ['deck-both', 'Legan saved slides, but could change only “Báo cáo thuê nhà” here. The file is attached.'],
] as const) test(`slides saved while ${gone === 'doc-both' ? 'the document Legan worked on' : 'the deck'} was deleted name only what is still there`, async () => {
  const { s, browser, runner } = await withBoth({ report: 'Báo cáo thuê nhà', deck: 'Slide thuê nhà' })
  const run = await startWork(s, browser, { sessionId: 'ses-both', issueId: 'MKT-42', documentId: 'doc-both', message: 'Sửa giúp tôi' })
  const spec = await runner.claim()
  await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: gone, op: 'delete' }])
  await runner.finish(spec, { 'deck.json': SAVED_DECK })
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-both', run.id)).map(a => a.body), [words])
})

test('delivering an applied result twice applies it once', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  const { run } = await s.ask(browser, 'doc-1')
  const spec = await runner.claim()
  await runner.finish(spec, { 'report.md': '# Báo cáo\n\nBản của Legan.\n' })
  assert.equal((await s.doc(browser.accountId, 'doc-1')).rev, 2)
  assert.equal(await s.redeliver(browser.accountId, run), 1)
  assert.equal(await s.redeliver(browser.accountId, run), 1)
  assert.equal((await s.doc(browser.accountId, 'doc-1')).rev, 2)
  assert.equal((await s.versions(browser, 'doc-1')).length, 2)
})

test('a document Legan makes gets the visibility a person’s new document would get in the same place', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 'tm-1', collection: 'teams', id: 'mkt', op: 'put', data: { name: 'Marketing', joined: true } },
    { mutationId: 'tm-2', collection: 'teams', id: 'old', op: 'put', data: { name: 'Old team', joined: true, archived: true } },
    { mutationId: 'p-1', collection: 'projects', id: 'prj-1', op: 'put', data: { name: 'Quý 1', team: 'mkt' } },
    { mutationId: 'p-2', collection: 'projects', id: 'prj-2', op: 'put', data: { name: 'Không nhóm' } },
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-30', op: 'put', data: { title: 'Báo cáo', team: 'mkt' } },
    { mutationId: 'i-2', collection: 'issues', id: 'ME-1', op: 'put', data: { title: 'Ghi chú riêng', assignee: 'mv' } },
  ])
  const made = async (body: Record<string, unknown>) => {
    const run = await startWork(s, browser, { sessionId: `ses-vis-${Math.random().toString(36).slice(2, 8)}`, title: 'Báo cáo', message: 'Viết báo cáo', ...body })
    await runner.finish(await runner.claim(), { 'report.md': '# Báo cáo\n\nNội dung.\n' })
    return (await s.doc(browser.accountId, `doc-${run.id}`)).data
  }
  const setAccess = (access: string) => s.sync(browser, [{ mutationId: `set-${access}`, collection: 'storeValues', id: 'settings', op: 'put', data: { value: { features: { documents: { access } } } } }])

  assert.deepEqual([(await made({}))['visibility'], (await made({}))['draft']], [undefined, false])
  assert.equal((await made({ projectId: 'prj-1' }))['visibility'], 'Marketing')
  assert.equal((await made({ projectId: 'prj-2' }))['visibility'], 'Restricted')
  assert.equal((await made({ issueId: 'MKT-30' }))['visibility'], 'Marketing')
  const mine = await made({ issueId: 'ME-1' })
  assert.deepEqual([mine['visibility'], mine['owner']], ['Only you', 'mv'])
  await setAccess('Workspace')
  assert.equal((await made({}))['visibility'], 'Workspace')
  await setAccess('Team')
  assert.deepEqual([(await made({}))['visibility'], (await made({}))['team']], ['Marketing', 'mkt'])
})

test('a run on a work item with no document that writes report.md or deck.json makes a document linked to the work item', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-4', op: 'put', data: { title: 'Soạn báo cáo', team: 'mkt', project: 'p-1', assignee: 'mv' } },
    { mutationId: 'i-2', collection: 'issues', id: 'MKT-5', op: 'put', data: { title: 'Làm slide', team: 'mkt' } },
  ])
  const report = await s.runs.start(browser.accountId, { sessionId: 'ses-r', issueId: 'MKT-4', agent: 'claude', message: 'Viết báo cáo' })
  await runner.finish(await runner.claim(), { 'report.md': '# Báo cáo thị trường\n\nNội dung.\n', 'notes.txt': 'x' })
  const made = await s.doc(browser.accountId, `doc-${report.id}`)
  assert.deepEqual([made.data['title'], made.data['issue'], made.data['project'], made.data['team'], made.data['owner'], made.data['createdBy']], ['Báo cáo thị trường', 'MKT-4', 'p-1', 'mkt', 'mv', 'legan'])
  assert.equal((await s.records.get(browser.accountId, 'issues', 'MKT-4'))?.data?.['document'], `doc-${report.id}`)
  assert.deepEqual((await s.versions(browser, `doc-${report.id}`)).map(v => [v.n, v.reason]), [[1, 'agent']])
  const said = (await s.activity(browser.accountId)).find(a => a['run'] === report.id && a['document'])
  assert.equal(said?.['text'], 'Legan made the document “Báo cáo thị trường” for this work item.')

  const deck = await s.runs.start(browser.accountId, { sessionId: 'ses-d', issueId: 'MKT-5', agent: 'claude', message: 'Làm slide' })
  await runner.finish(await runner.claim(), { 'deck.json': JSON.stringify({ slides: [{ layout: 'section', title: '' }] }) })
  const madeDeck = await s.doc(browser.accountId, `deck-${deck.id}`)
  assert.deepEqual([madeDeck.data['kind'], madeDeck.data['title'], (madeDeck.data['slides'] as unknown[]).length], ['deck', 'Làm slide', 1])

  const follow = await s.runs.start(browser.accountId, { sessionId: 'ses-r', issueId: 'MKT-4', agent: 'claude', message: 'Thêm một dòng' })
  await runner.finish(await runner.claim(), { 'report.md': '# Báo cáo thị trường\n\nNội dung.\n\nMột dòng nữa.\n' })
  const updated = await s.doc(browser.accountId, `doc-${report.id}`)
  assert.equal(updated.rev, 2)
  assert.deepEqual((await s.versions(browser, `doc-${report.id}`)).map(v => [v.n, v.reason, v.run]), [[2, 'agent', follow.id], [1, 'agent', report.id]])

})

test('a run on a work item that already has a document, in a new session, edits that document through the same no-overwrite path', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-20', op: 'put', data: { title: 'Thuê văn phòng', team: 'mkt', document: 'doc-20' } },
    { mutationId: 'i-2', collection: 'issues', id: 'MKT-21', op: 'put', data: { title: 'Slide', team: 'mkt', document: 'deck-21' } },
  ])
  await s.newDocument(browser, 'doc-20', { title: 'Báo cáo', body: BODY, issue: 'MKT-20' })
  await s.newDocument(browser, 'deck-21', { kind: 'deck', title: 'Kế hoạch', slides: SLIDES, issue: 'MKT-21' })

  const run = await s.runs.start(browser.accountId, { sessionId: 'ses-a', issueId: 'MKT-20', agent: 'claude', message: 'Thêm phần chi phí' })
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['report.md'])
  const markdown = await runner.input(spec, 'report.md')
  assert.equal(markdown, '# Báo cáo thuê văn phòng\n\nĐoạn mở đầu.\n')
  assert.match(spec.prompt, /This work item already has the document “Báo cáo”, and it is the file report\.md in this folder\./)
  assert.match(spec.prompt, /Make only the change the person asks for/)
  assert.ok(spec.prompt.indexOf('already has the document') < spec.prompt.indexOf('---'))
  await runner.finish(spec, { 'report.md': `${markdown}\nChi phí: 20 triệu.\n` })
  const applied = await s.doc(browser.accountId, 'doc-20')
  assert.deepEqual([applied.rev, applied.data['updatedBy']], [2, 'legan'])
  assert.deepEqual((await s.versions(browser, 'doc-20')).map(v => [v.n, v.reason, v.run]), [[2, 'agent', run.id], [1, 'saved', null]])
  assert.equal((await s.activity(browser.accountId)).find(a => a['run'] === run.id && a['document'])?.['text'], 'Legan updated “Báo cáo”. The earlier text is kept in the document’s history.')

  const raced = await s.runs.start(browser.accountId, { sessionId: 'ses-b', issueId: 'MKT-20', agent: 'claude', message: 'Viết lại' })
  const racing = await runner.claim()
  const person = (applied.data['body'] as unknown[]).concat([p('mine', 'Tôi vừa sửa.')])
  assert.equal((await s.save(browser, 'doc-20', { requestId: 'person', baseRev: 2, body: person })).status, 'saved')
  await runner.finish(racing, { 'report.md': '# Khác\n\nLegan viết lại.\n' })
  const kept = await s.doc(browser.accountId, 'doc-20')
  assert.deepEqual([kept.rev, kept.data['body']], [3, person])
  assert.deepEqual((await s.versions(browser, 'doc-20')).slice(0, 2).map(v => [v.reason, v.run, v.applied]), [['agent_not_applied', raced.id, false], ['saved', null, true]])

  await s.runs.start(browser.accountId, { sessionId: 'ses-c', issueId: 'MKT-21', agent: 'claude', message: 'Thêm slide' })
  const deckRun = await runner.claim()
  assert.deepEqual(deckRun.inputs.map(i => i.path), ['deck.json'])
  assert.match(deckRun.prompt, /already has the deck “Kế hoạch”, and it is the file deck\.json/)
  await runner.finish(deckRun, { 'deck.json': JSON.stringify({ slides: [...SLIDES, { layout: 'section', title: 'Phần mới' }] }) })
  assert.equal(((await s.doc(browser.accountId, 'deck-21')).data['slides'] as unknown[]).length, 2)
})

test('a new document drops a first heading that only repeats its title; another first heading stays', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-30', op: 'put', data: { title: 'Báo cáo', team: 'mkt' } },
    { mutationId: 'i-2', collection: 'issues', id: 'MKT-31', op: 'put', data: { title: 'Báo cáo', team: 'mkt' } },
  ])
  const titled = await s.runs.start(browser.accountId, { sessionId: 'ses-t', issueId: 'MKT-30', agent: 'claude', message: 'Viết' })
  await runner.finish(await runner.claim(), { 'report.md': '#   Báo cáo Quý 1  \n\nNội dung.\n\n# Phần hai\n' })
  const made = await s.doc(browser.accountId, `doc-${titled.id}`)
  assert.equal(made.data['title'], 'Báo cáo Quý 1')
  assert.deepEqual((made.data['body'] as Array<{ type: string; text: string }>).map(b => [b.type, b.text]), [['p', 'Nội dung.'], ['h', 'Phần hai']])
  assert.deepEqual((await s.version(browser, `doc-${titled.id}`, 1)).body, made.data['body'])

  const other = await s.runs.start(browser.accountId, { sessionId: 'ses-o', issueId: 'MKT-31', agent: 'claude', message: 'Viết' })
  await runner.finish(await runner.claim(), { 'report.md': '## Tóm tắt\n\nNội dung.\n' })
  const kept = await s.doc(browser.accountId, `doc-${other.id}`)
  assert.deepEqual((kept.data['body'] as Array<{ type: string; text: string }>).map(b => [b.type, b.text]), [['h', 'Tóm tắt'], ['p', 'Nội dung.']])
})

test('a document from an agent whose first heading is over the title limit is made: the title is cut, and the heading stays whole in the text', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'MKT-40', op: 'put', data: { title: 'Memo', team: 'mkt' } }])
  const heading = `${'a'.repeat(499)}😀 and more`
  const run = await s.runs.start(browser.accountId, { sessionId: 'ses-long', issueId: 'MKT-40', agent: 'claude', message: 'Viết' })
  await runner.finish(await runner.claim(), { 'report.md': `# ${heading}\n\nNội dung.\n` })
  const made = await s.doc(browser.accountId, `doc-${run.id}`)
  assert.equal(made.data['title'], 'a'.repeat(499))
  assert.deepEqual((made.data['body'] as Array<{ text: string }>).map(b => b.text), [heading, 'Nội dung.'])
  assert.equal((await s.versions(browser, `doc-${run.id}`))[0]?.title, 'a'.repeat(499))
})

test('export returns DOCX and PPTX with an encoded Vietnamese file name, the platform date, and linked items by their titles', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'MKT-9', op: 'put', data: { title: 'Ký hợp đồng thuê' } }])
  await s.newDocument(browser, 'doc-2', { title: 'Phụ lục giá', body: [p('x', 'Phụ lục')] })
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo "Quý 1" đầy đủ', body: [...BODY, { type: 'issue', id: 'r1', ref: 'MKT-9' }, { type: 'doc', id: 'r2', ref: 'doc-2' }, { type: 'issue', id: 'r3', ref: 'MKT-404' }] })
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Kế hoạch quý 1', body: [], slides: SLIDES })

  const res = await s.call(browser, 'GET', '/api/documents/doc-1/export')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  assert.equal(res.headers.get('content-disposition'), `attachment; filename="Bao cao -Quy 1- day du.docx"; filename*=UTF-8''${encodeURIComponent('Báo cáo -Quý 1- đầy đủ.docx')}`)
  const zip = await JSZip.loadAsync(new Uint8Array(await res.arrayBuffer()))
  const xml = await zip.file('word/document.xml')?.async('string')
  assert.match(xml ?? '', /MKT-9 Ký hợp đồng thuê/)
  assert.match(xml ?? '', /Phụ lục giá/)
  assert.match(xml ?? '', />MKT-404</)
  assert.match((await zip.file('docProps/core.xml')?.async('string')) ?? '', /<dcterms:created[^>]*>2026-01-01T00:00:00Z</)

  const deck = await s.call(browser, 'GET', '/api/documents/deck-1/export')
  assert.equal(deck.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
  assert.match(deck.headers.get('content-disposition') ?? '', /filename="Ke hoach quy 1.pptx"; filename\*=UTF-8''K%E1%BA%BF%20ho%E1%BA%A1ch%20qu%C3%BD%201\.pptx$/)
  const handed = await s.documents.exportFor(browser.accountId, 'deck-1')
  assert.equal(handed?.fileName, 'Kế hoạch quý 1.pptx')
  assert.equal((await s.call(browser, 'GET', '/api/documents/nope/export')).status, 404)
})

const everyPart = async (bytes: Uint8Array) => (await Promise.all(Object.values((await JSZip.loadAsync(bytes)).files).map(f => f.async('string')))).join('\n')

test('export reads linked titles once per collection and checks privacy even for deleted links', async t => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Secret', importedPrivate: true, source: { kind: 'mail' } } },
    { mutationId: 'i-2', collection: 'issues', id: 'GONE-1', op: 'put', data: { title: 'Former secret', importedPrivate: true } },
    { mutationId: 'i-3', collection: 'issues', id: 'GONE-1', op: 'delete' },
  ])
  await s.newDocument(browser, 'SHUT-1', { title: 'Public memo', body: BODY })
  await s.newDocument(browser, 'doc-1', { title: 'Index', body: [
    { type: 'issue', id: 'a', ref: 'SHUT-1' },
    { type: 'doc', id: 'b', ref: 'SHUT-1' },
    { type: 'doc', id: 'c', ref: 'missing' },
    { type: 'issue', id: 'd', ref: 'GONE-1' },
    { type: 'doc', id: 'e', ref: 'SHUT-1' },
  ] })
  const reads = t.mock.method(s.records, 'list')
  const file = await s.documents.exportFor(browser.accountId, 'doc-1')
  assert.ok(file)
  assert.deepEqual(reads.mock.calls.map(({ arguments: [, collection, options] }) => [collection, options?.ids]), [
    ['issues', ['SHUT-1', 'GONE-1']],
    ['documents', ['SHUT-1', 'missing']],
  ])
  const xml = await everyPart(file.bytes)
  assert.match(xml, /A private issue in Legan[\s\S]*Public memo[\s\S]*missing[\s\S]*A private issue in Legan[\s\S]*Public memo/)
  assert.doesNotMatch(xml, /SHUT-1|GONE-1|Secret/)
  assert.equal(file.outside, false)
  await s.sync(browser, [{ mutationId: 'i-4', collection: 'issues', id: 'SHUT-1', op: 'patch', data: { importedPrivate: false } }])
  assert.equal((await s.documents.exportFor(browser.accountId, 'doc-1'))?.outside, true)
})

test('the file a person downloads names its project, and the file handed to a reply channel never does', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [{ mutationId: 'p-1', collection: 'projects', id: 'prj-1', op: 'put', data: { name: 'Dự án Chim Ưng', team: 'mkt' } }])
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo quý 1', project: 'prj-1', body: [p('x', 'Nội dung.')] })

  const res = await s.call(browser, 'GET', '/api/documents/doc-1/export')
  assert.match(await everyPart(new Uint8Array(await res.arrayBuffer())), /Dự án Chim Ưng/)
  const handed = await everyPart((await s.documents.exportFor(browser.accountId, 'doc-1'))?.bytes ?? new Uint8Array())
  assert.match(handed, /Nội dung\./)
  assert.doesNotMatch(handed, /Chim Ưng/)
})

test('the titles of linked issues do not change the language of a memo, so the file has the labels of the page', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const links = Array.from({ length: 6 }, (_, i) => ({ type: 'issue', id: `x${i}`, ref: `OPS-${i}` }))
  await s.sync(browser, [
    ...links.map(({ ref }) => ({ mutationId: ref, collection: 'issues', id: ref, op: 'put', data: { title: 'Gia hạn hợp đồng thuê văn phòng trước cuối tháng' } })),
    { mutationId: 't-1', collection: 'documentTemplates', id: 'consulting-memo', op: 'put', data: { name: 'Client memo', layout: 'consulting-memo' } },
  ])
  await s.newDocument(browser, 'doc-1', { title: 'Open points', template: 'consulting-memo', body: [p('x', 'Please read these before we meet.'), ...links] })
  const file = await everyPart(new Uint8Array(await (await s.call(browser, 'GET', '/api/documents/doc-1/export')).arrayBuffer()))
  assert.match(file, />MEMO<[\s\S]*>To:<[\s\S]*Gia hạn hợp đồng/)
  assert.match(file, /<w:lang w:val="en-US"/)
  assert.doesNotMatch(file, /GHI NHỚ/)
})

const dated = (at: unknown) => `D:${new Date(String(at)).toISOString().replace(/\D/g, '').slice(0, 14)}Z`
const pdfText = async (bytes: Uint8Array) => (await readPdf(bytes)).text

test('the file handed to a reply channel leaves out the number and title of a private issue, and the file a person downloads keeps them', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Salary review', importedPrivate: true } },
    { mutationId: 'i-2', collection: 'issues', id: 'OPEN-1', op: 'put', data: { title: 'Lease' } },
  ])
  await s.newDocument(browser, 'doc-1', { title: 'Memo', body: [{ type: 'issue', id: 'x1', ref: 'SHUT-1' }, { type: 'issue', id: 'x2', ref: 'OPEN-1' }] })
  const handed = async () => everyPart((await s.documents.exportFor(browser.accountId, 'doc-1'))?.bytes ?? new Uint8Array())
  const handedPdf = async () => pdfText((await s.documents.exportFor(browser.accountId, 'doc-1', null, undefined, 'pdf'))?.bytes ?? new Uint8Array())
  const downloadedPdf = async () => pdfText(new Uint8Array(await (await s.call(browser, 'GET', '/api/documents/doc-1/export?format=pdf')).arrayBuffer()))
  assert.match(await handed(), /A private issue in Legan[\s\S]*OPEN-1 Lease/)
  assert.doesNotMatch(await handed(), /SHUT-1|Salary/)
  assert.match(await handedPdf(), /A private issue in Legan[\s\S]*OPEN-1 Lease/)
  assert.doesNotMatch(await handedPdf(), /SHUT-1|Salary/)
  assert.match(await downloadedPdf(), /SHUT-1 Salary review/)
  assert.match(await everyPart(new Uint8Array(await (await s.call(browser, 'GET', '/api/documents/doc-1/export')).arrayBuffer())), /SHUT-1 Salary review/)
  await s.sync(browser, [{ mutationId: 'i-3', collection: 'issues', id: 'SHUT-1', op: 'patch', data: { importedPrivate: false } }])
  assert.match(await handed(), /SHUT-1 Salary review/)
  assert.match(await handedPdf(), /SHUT-1 Salary review/)
})

test('the file handed to a reply channel leaves out the title of a document of a private issue until the issue is shared', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Pay', importedPrivate: true } }])
  await s.newDocument(browser, 'doc-9', { title: 'Salary memo', issue: 'SHUT-1', body: [p('x', 'Secret.')] })
  await s.newDocument(browser, 'doc-2', { title: 'Lease memo', body: [p('x', 'May.')] })
  await s.newDocument(browser, 'copy-9', { title: 'Salary memo copy', copiedFor: ['SHUT-1'], body: [p('x', 'Secret.')] })
  await s.newDocument(browser, 'doc-1', { title: 'Memo', body: [{ type: 'doc', id: 'x1', ref: 'doc-9' }, { type: 'doc', id: 'x2', ref: 'doc-2' }, { type: 'doc', id: 'x3', ref: 'copy-9' }, { type: 'issue', id: 'x4', ref: 'NONE-1' }] })
  const handed = async () => everyPart((await s.documents.exportFor(browser.accountId, 'doc-1'))?.bytes ?? new Uint8Array())
  const handedPdf = async () => pdfText((await s.documents.exportFor(browser.accountId, 'doc-1', null, undefined, 'pdf'))?.bytes ?? new Uint8Array())
  const downloadedPdf = async () => pdfText(new Uint8Array(await (await s.call(browser, 'GET', '/api/documents/doc-1/export?format=pdf')).arrayBuffer()))
  assert.match(await handed(), /A private document in Legan[\s\S]*Lease memo[\s\S]*NONE-1/)
  assert.match(await handedPdf(), /A private document in Legan[\s\S]*Lease memo[\s\S]*NONE-1/)
  assert.doesNotMatch(await handed(), /doc-9|copy-9|Salary/)
  assert.doesNotMatch(await handedPdf(), /doc-9|copy-9|Salary/)
  assert.match(await everyPart(new Uint8Array(await (await s.call(browser, 'GET', '/api/documents/doc-1/export')).arrayBuffer())), /Salary memo/)
  assert.match(await downloadedPdf(), /Salary memo/)
  await s.sync(browser, [{ mutationId: 'i-2', collection: 'issues', id: 'SHUT-1', op: 'patch', data: { importedPrivate: false } }])
  assert.match(await handed(), /Salary memo/)
  assert.match(await handedPdf(), /Salary memo/)
  await s.sync(browser, [{ mutationId: 'i-3', collection: 'issues', id: 'SHUT-1', op: 'patch', data: { importedPrivate: true } }, { mutationId: 'i-4', collection: 'issues', id: 'SHUT-1', op: 'delete' }])
  assert.doesNotMatch(await handed(), /doc-9|copy-9|Salary/)
  assert.doesNotMatch(await handedPdf(), /doc-9|copy-9|Salary/)
})

test('a document and an older version of it export as PDF, with their own words, their date and the mark of outside text', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [
    { mutationId: 'p-1', collection: 'projects', id: 'prj-1', op: 'put', data: { name: 'Dự án Chim Ưng', team: 'mkt' } },
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-9', op: 'put', data: { title: 'Ký hợp đồng thuê' } },
  ])
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo quý 1', project: 'prj-1', body: [...BODY, { type: 'issue', id: 'r1', ref: 'MKT-9' }] })
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Kế hoạch', body: [], slides: SLIDES })
  await s.save(browser, 'doc-1', { requestId: 'save-1', baseRev: 1, body: TAB_B, newVersion: true })
  s.platform.clock.advance(60_000)
  await s.save(browser, 'doc-1', { requestId: 'save-2', baseRev: 2, body: TAB_A, newVersion: true })
  s.platform.clock.advance(60_000)

  const res = await s.call(browser, 'GET', '/api/documents/doc-1/export?format=pdf')
  assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('x-content-type-options')], [200, 'application/pdf', 'nosniff'])
  assert.match(res.headers.get('content-disposition') ?? '', /filename="Bao cao quy 1\.pdf"/)
  const newest = await readPdf(new Uint8Array(await res.arrayBuffer()))
  const now = newest.text
  assert.equal(newest.info['CreationDate'], dated((await s.doc(browser.accountId, 'doc-1')).data['updatedAt']))
  assert.match(now, /Tab A viết thêm\./)
  assert.match(now, /Dự án Chim Ưng/)

  const older = await s.documents.exportFor(browser.accountId, 'doc-1', 1, undefined, 'pdf')
  const first = await readPdf(older?.bytes.slice() ?? new Uint8Array())
  const was = first.text
  const saved = await s.platform.db.query<{ at: Date }>('select at from documents_versions where document_id = $1 and n = 1', ['doc-1'])
  assert.equal(first.info['CreationDate'], dated(saved.rows[0]?.at.toISOString()))
  assert.equal(new Set([first.info['CreationDate'], newest.info['CreationDate'], dated(s.platform.clock.now().toISOString())]).size, 3, 'each version has the time of its own save')
  assert.match(was, /MKT-9 Ký hợp đồng thuê/)
  assert.doesNotMatch(was, /Tab A viết thêm|Chim Ưng/)
  assert.deepEqual((await s.documents.exportFor(browser.accountId, 'doc-1', 1, undefined, 'pdf'))?.bytes, older?.bytes)
  assert.equal(older?.outside, false)
  await s.platform.db.query('update documents_versions set outside = true where document_id = $1 and n = 1', ['doc-1'])
  assert.equal((await s.documents.exportFor(browser.accountId, 'doc-1', 1, undefined, 'pdf'))?.outside, true)

  assert.equal((await s.call(browser, 'GET', '/api/documents/deck-1/export?format=pdf')).status, 404)
  await s.newDocument(browser, 'doc-2', { title: 'Biên bản', body: [p('x', '会议记录')] })
  const refused = await s.call(browser, 'GET', '/api/documents/doc-2/export?format=pdf')
  assert.deepEqual([refused.status, await refused.json()], [422, { error: { code: 'pdf_letters', message: 'No PDF for Chinese' } }])
  assert.equal((await s.call(browser, 'GET', '/api/documents/doc-2/export')).status, 200)
})

test('a document with an unusual page or title gives a PDF, and one that is too large is refused in words', { timeout: 60_000 }, async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const two = [{ type: 'table', id: 't', rows: [['Một', 'Hai'], ['Ba', 'Bốn']] }]
  await s.sync(browser, [{ mutationId: 't-1', collection: 'documentTemplates', id: 'low', op: 'put', data: { name: 'Thấp', layout: 'plain', format: { height: 50 }, fields: [] } }])
  await s.newDocument(browser, 'long', { title: 'Tên rất dài '.repeat(750), body: two })
  await s.newDocument(browser, 'low', { title: 'Thử', body: two, template: 'low' })
  const download = async (id: string) => {
    const started = performance.now()
    const res = await s.call(browser, 'GET', `/api/documents/${id}/export?format=pdf`)
    assert.ok(performance.now() - started < 8_000, id)
    return res
  }
  for (const id of ['long', 'low']) {
    const res = await download(id)
    assert.equal(res.status, 200, id)
    assert.match(await pdfText(new Uint8Array(await res.arrayBuffer())), /Ba Bốn/)
  }
  await s.newDocument(browser, 'large', { title: 'Lớn', body: [{ type: 'table', id: 't', rows: Array.from({ length: 1_000 }, () => Array.from({ length: 50 }, () => '1')) }] })
  const refused = await download('large')
  assert.deepEqual([refused.status, await refused.json()], [422, { error: { code: 'document_too_large', message: 'This document is too large to download. Split it into two documents.' } }])
})

test('a run is asked to check its report only when files are behind it, also when the only one is a companion document', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const file = await s.files.put(browser.accountId, { name: 'so-lieu.csv', body: new TextEncoder().encode('thang,so\n1,10\n'), source: 'upload' })
  const asksForCheck = async (start: () => Promise<unknown>, result: Record<string, string> = {}) => {
    await start()
    const spec = await runner.claim()
    await runner.finish(spec, result)
    return spec.prompt.includes('write .legan-check.md with one line')
  }
  const work = (sessionId: string, inputs: { fileId: typeof file.id; path: string }[] = []) => () => s.runs.start(browser.accountId, { sessionId, agent: 'claude', message: 'Viết báo cáo', inputs })
  assert.equal(await asksForCheck(work('ses-files', [{ fileId: file.id, path: 'so-lieu.csv' }])), true)
  assert.equal(await asksForCheck(work('ses-files')), true, 'files from earlier in the conversation')
  assert.equal(await asksForCheck(work('ses-none')), false)

  await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'MKT-7', op: 'put', data: { title: 'Soạn báo cáo', team: 'mkt' } }])
  const onIssue = () => s.runs.start(browser.accountId, { sessionId: 'ses-pair', issueId: 'MKT-7', agent: 'claude', message: 'Viết' })
  assert.equal(await asksForCheck(onIssue, { 'report.md': '# Báo cáo\n\nNội dung.\n' }), false)
  assert.equal(await asksForCheck(onIssue, { 'deck.json': JSON.stringify({ slides: [{ layout: 'section', title: 'Kế hoạch' }] }) }), false)
  assert.equal(await asksForCheck(onIssue), true, 'the slide deck is a companion the run gets under reference/')
})

const NOT_CHECKED = 'Legan did not finish checking it against your files.'

test('a run stopped during the check of its report still makes the document, marked as not checked; a stop before that makes none', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'MKT-4', op: 'put', data: { title: 'Soạn báo cáo', team: 'mkt' } }])
  const early = await s.runs.start(browser.accountId, { sessionId: 'ses-1', issueId: 'MKT-4', agent: 'claude', message: 'Viết báo cáo' })
  const first = await runner.claim()
  await runner.upload(first, { 'report.md': '# Nửa' })
  await runner.end(first, { type: 'stopped' })
  assert.equal((await s.records.get(browser.accountId, 'documents', `doc-${early.id}`))?.data ?? null, null)

  for (const [event, state] of [[{ type: 'stopped' }, 'stopped'], [{ type: 'failed', error: 'Agent died.' }, 'failed']] as const) {
    const issueId = `MKT-${state}`
    await s.sync(browser, [{ mutationId: `i-${state}`, collection: 'issues', id: issueId, op: 'put', data: { title: 'Soạn báo cáo', team: 'mkt' } }])
    const run = await s.runs.start(browser.accountId, { sessionId: `ses-${state}`, issueId, agent: 'claude', message: 'Viết báo cáo' })
    const spec = await runner.claim()
    await runner.upload(spec, { 'report.md': '# Báo cáo thị trường\n\nNội dung.\n' }, true)
    await runner.end(spec, event)
    const settled = await s.runs.get(browser.accountId, run.id)
    assert.deepEqual([settled?.state, settled?.unchecked], [state, true])
    assert.equal((await s.doc(browser.accountId, `doc-${run.id}`)).data['title'], 'Báo cáo thị trường')
    assert.deepEqual((await s.versions(browser, `doc-${run.id}`)).map(v => [v.n, v.unchecked]), [[1, true]])
    const said = (await s.activity(browser.accountId)).find(a => a['run'] === run.id && a['document'])
    assert.equal(said?.['text'], `Legan made the document “Báo cáo thị trường” for this work item. ${NOT_CHECKED}`)
  }
})

test('a run lost during the check delivers its draft, and the checked report replaces it when the computer comes back', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const run = await s.runs.start(browser.accountId, { sessionId: 'ses-lost', agent: 'claude', message: 'Viết báo cáo' })
  const spec = await runner.claim()
  await runner.upload(spec, { 'report.md': '# Báo cáo\n\nBản nháp.\n' }, true)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.platform.outbox.drain()
  const id = `doc-${run.id}`
  assert.equal((await s.runs.get(browser.accountId, run.id))?.state, 'lost')
  assert.match(JSON.stringify((await s.doc(browser.accountId, id)).data['body']), /Bản nháp/)
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.unchecked]), [[1, true]])

  await runner.finish(spec, { 'report.md': '# Báo cáo\n\nBản đã kiểm tra.\n' })
  const back = await s.runs.get(browser.accountId, run.id)
  assert.deepEqual([back?.state, back?.unchecked], ['done', false])
  assert.match(JSON.stringify((await s.doc(browser.accountId, id)).data['body']), /Bản đã kiểm tra/)
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.unchecked]), [[2, false], [1, true]])
})

test('a draft handled late never touches a report a later run made: it becomes its own document, and the conversation stays on the newer one', async () => {
  for (const ended of ['lost', 'stopped'] as const) {
    const s = await setup()
    const browser = await testSignIn(s.app, s.platform)
    const runner = s.runner(await s.pair(browser.accountId))
    const old = await s.runs.start(browser.accountId, { sessionId: 'ses-retry', agent: 'claude', message: 'Viết báo cáo' })
    const spec = await runner.claim()
    await runner.upload(spec, { 'report.md': '# Báo cáo cũ\n\nBản nháp cũ.\n' }, true)
    if (ended === 'stopped') await runner.end(spec, { type: 'stopped' }, false)
    else {
      s.platform.clock.advance(61_000)
      await s.runs.sweep()
    }
    assert.equal((await s.runs.get(browser.accountId, old.id))?.state, ended)
    const release = await holdBack(s.platform, 'runs.settled.documents', old.id)

    const next = await s.runs.start(browser.accountId, { sessionId: 'ses-retry', agent: 'claude', message: 'Viết báo cáo' })
    await runner.finish(await runner.claim(), { 'report.md': '# Báo cáo mới\n\nBản đã kiểm tra.\n' })
    await release()
    await s.platform.outbox.drain()

    const newer = await s.doc(browser.accountId, `doc-${next.id}`)
    assert.match(JSON.stringify(newer.data['body']), /Bản đã kiểm tra/, ended)
    assert.deepEqual((await s.versions(browser, `doc-${next.id}`)).map(v => [v.n, v.run, v.unchecked]), [[1, next.id, false]])
    assert.match(JSON.stringify((await s.doc(browser.accountId, `doc-${old.id}`)).data['body']), /Bản nháp cũ/)
    assert.deepEqual((await s.versions(browser, `doc-${old.id}`)).map(v => [v.n, v.unchecked]), [[1, true]])
    const session = (await s.records.get(browser.accountId, 'agentSessions', 'ses-retry'))?.data
    assert.equal(session?.['document'], `doc-${next.id}`)
    assert.deepEqual(session?.['documents'], [`doc-${next.id}`, `doc-${old.id}`])
  }
})

test('a finished run handled late never touches what a later run made: it becomes its own document, and the conversation stays on the newer one', async () => {
  for (const [kind, name] of [['doc', 'report.md'], ['deck', 'deck.json']] as const) {
    const text = (title: string) => (kind === 'doc' ? `# ${title}\n\nNội dung ${title}.\n` : JSON.stringify({ slides: [{ layout: 'title', title, body: `Nội dung ${title}.` }] }))
    const s = await setup()
    const browser = await testSignIn(s.app, s.platform)
    const runner = s.runner(await s.pair(browser.accountId))
    const old = await s.runs.start(browser.accountId, { sessionId: 'ses-late', agent: 'claude', message: 'Làm đi' })
    await runner.finish(await runner.claim(), { [name]: text('Bản cũ') }, false)
    const release = await holdBack(s.platform, 'runs.settled.documents', old.id)

    s.platform.clock.advance(1000)
    const next = await s.runs.start(browser.accountId, { sessionId: 'ses-late', agent: 'claude', message: 'Làm lại' })
    await runner.finish(await runner.claim(), { [name]: text('Bản mới') })
    await release()
    await s.platform.outbox.drain()

    assert.equal((await s.doc(browser.accountId, `${kind}-${next.id}`)).data['title'], 'Bản mới')
    assert.deepEqual((await s.versions(browser, `${kind}-${next.id}`)).map(v => [v.n, v.run]), [[1, next.id]])
    assert.equal((await s.doc(browser.accountId, `${kind}-${old.id}`)).data['title'], 'Bản cũ')
    assert.equal((await s.records.get(browser.accountId, 'agentSessions', 'ses-late'))?.data?.['document'], `${kind}-${next.id}`)
  }
})

test('two finished runs of one conversation handled at the same moment leave it on the newer run’s document', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  for (let round = 0; round < 6; round++) {
    const sessionId = `ses-same-moment-${round}`
    const old = await s.runs.start(browser.accountId, { sessionId, agent: 'claude', message: 'Làm đi' })
    await runner.finish(await runner.claim(), { 'report.md': '# Bản cũ\n\nNội dung.\n' }, false)
    const releaseOld = await holdBack(s.platform, 'runs.settled.documents', old.id)
    s.platform.clock.advance(1000)
    const next = await s.runs.start(browser.accountId, { sessionId, agent: 'claude', message: 'Làm lại' })
    await runner.finish(await runner.claim(), { 'report.md': '# Bản mới\n\nNội dung.\n' }, false)
    const releaseNext = await holdBack(s.platform, 'runs.settled.documents', next.id)
    await Promise.all(round % 2 ? [releaseOld(), releaseNext()] : [releaseNext(), releaseOld()])
    await Promise.all([s.platform.outbox.drain(), s.platform.outbox.drain()])
    const session = (await s.records.get(browser.accountId, 'agentSessions', sessionId))?.data
    assert.equal(session?.['document'], `doc-${next.id}`)
    assert.deepEqual((session?.['documents'] as string[] | undefined)?.toSorted(), [`doc-${old.id}`, `doc-${next.id}`].toSorted())
  }
})

test('a lost run’s draft is kept aside, not applied, when its document changed since the run started', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  await s.ask(browser, 'doc-1')
  await runner.upload(await runner.claim(), { 'report.md': '# Báo cáo\n\nBản nháp.\n' }, true)
  await s.save(browser, 'doc-1', { requestId: 'edit-1', baseRev: 1, body: TAB_A })
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.platform.outbox.drain()
  assert.deepEqual((await s.doc(browser.accountId, 'doc-1')).data['body'], TAB_A)
  const [kept] = await s.versions(browser, 'doc-1')
  assert.deepEqual([kept?.applied, kept?.unchecked], [false, true])

  const restored = await s.ok<{ version: VersionSummary }>(browser, 'POST', `/api/documents/doc-1/versions/${kept?.n}/restore`, { requestId: 'take-draft' })
  assert.deepEqual([restored.version.reason, restored.version.unchecked], ['restore', true])
  const back = await s.ok<{ version: VersionSummary }>(browser, 'POST', '/api/documents/doc-1/versions/1/restore', { requestId: 'take-first' })
  assert.equal(back.version.unchecked, false)
})

test('an unfinished check is recorded whatever the reply says, and also when the person had edited the report', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const late = await s.runs.start(browser.accountId, { sessionId: 'ses-late', agent: 'claude', message: 'Viết báo cáo' })
  const spec = await runner.claim()
  const sent = await runner.upload(spec, { 'report.md': '# Báo cáo\n\nNội dung.\n' }, true)
  await runner.end(spec, { type: 'done', text: '', files: sent, unchecked: true })
  assert.deepEqual((await s.versions(browser, `doc-${late.id}`)).map(v => v.unchecked), [true])

  await s.newDocument(browser, 'doc-1', {})
  const { run } = await s.ask(browser, 'doc-1')
  const asked = await runner.claim()
  await s.save(browser, 'doc-1', { requestId: 'edit-1', baseRev: 1, body: TAB_A })
  await runner.upload(asked, { 'report.md': '# Báo cáo của Legan\n\nViết lại.\n' }, true)
  await runner.end(asked, { type: 'stopped' })
  const [kept] = await s.versions(browser, 'doc-1')
  assert.deepEqual([kept?.run, kept?.applied, kept?.unchecked], [run.id, false, true])
})

test('work on a document of a private issue starts without the issue, and says nothing of it', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Salary review', description: 'Secret words', importedPrivate: true } }])
  await s.newDocument(browser, 'doc-1', { issue: 'SHUT-1' })
  assert.equal((await s.ask(browser, 'doc-1')).run.issueId, null)
  assert.doesNotMatch((await runner.claim()).prompt, /SHUT-1|Salary|Secret/)
  await s.sync(browser, [{ mutationId: 'i-2', collection: 'issues', id: 'SHUT-1', op: 'patch', data: { importedPrivate: false } }])
  assert.equal((await s.ask(browser, 'doc-1')).run.issueId, 'SHUT-1')
  assert.match((await runner.claim()).prompt, /Secret words/)
})

for (const [how, importedPrivate] of [['private', true], ['shared', false]] as const) {
  test(`what a run writes after its ${how} issue was deleted ${importedPrivate ? 'stays a document of that issue' : 'belongs to no issue'}`, async () => {
    const s = await setup()
    const browser = await testSignIn(s.app, s.platform)
    const runner = s.runner(await s.pair(browser.accountId))
    await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Pay', team: 'mkt' } }])
    const run = await s.runs.start(browser.accountId, { sessionId: 'ses-1', issueId: 'SHUT-1', agent: 'claude', message: 'Write a memo and slides' })
    const spec = await runner.claim()
    await s.sync(browser, [{ mutationId: 'i-2', collection: 'issues', id: 'SHUT-1', op: 'patch', data: { importedPrivate } }, { mutationId: 'i-3', collection: 'issues', id: 'SHUT-1', op: 'delete' }])
    await runner.finish(spec, { 'report.md': '# Memo\n\nText.\n' })
    assert.equal((await s.doc(browser.accountId, `doc-${run.id}`)).data['issue'], importedPrivate ? 'SHUT-1' : null)
    const next = (await s.ask(browser, `doc-${run.id}`, { message: 'Make slides of it' })).run
    await runner.finish(await runner.claim(), { 'deck.json': DECK_JSON })
    assert.equal((await s.doc(browser.accountId, `deck-${next.id}`)).data['issue'], null)
    assert.deepEqual([await s.isClosed(browser.accountId, `doc-${run.id}`), await s.isClosed(browser.accountId, `deck-${next.id}`)], [importedPrivate, importedPrivate], 'slides made from it follow the same rule')
  })
}

test('what Legan makes from documents of private issues follows every one of those issues, and what it makes from others is open', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    ...['SHUT-1', 'SHUT-2'].map((id, i) => ({ mutationId: `i-${i}`, collection: 'issues', id, op: 'put' as const, data: { title: 'Pay', importedPrivate: true } })),
    { mutationId: 'i-9', collection: 'issues', id: 'OPEN-1', op: 'put', data: { title: 'Lease' } },
  ])
  await s.newDocument(browser, 'doc-1', { title: 'Salary memo', issue: 'SHUT-1', body: [p('x', 'Secret.')] })
  await s.newDocument(browser, 'doc-2', { title: 'Bonus memo', copiedFor: ['SHUT-2', 'OPEN-1'], body: [p('x', 'Secret.')] })
  await s.newDocument(browser, 'doc-3', { title: 'Lease memo', issue: 'OPEN-1', body: [p('x', 'May.')] })
  const deckOf = async (documentId: string, more: Record<string, unknown> = {}) => {
    const { run } = await s.ask(browser, documentId, { message: 'Make slides of it', ...more })
    await runner.finish(await runner.claim(), { 'deck.json': DECK_JSON })
    return `deck-${run.id}`
  }
  const open = async (...ids: string[]) => (await Promise.all(ids.map(async id => !(await s.isClosed(browser.accountId, id)))))
  const place = (id: string, project: string | null) => s.sync(browser, [{ mutationId: crypto.randomUUID(), collection: 'issues', id, op: 'patch', data: { project } }])
  const [first, second, third] = [await deckOf('doc-1', { sessionId: 'ses-1' }), await deckOf('doc-2'), await deckOf('doc-3')]
  assert.deepEqual((await Promise.all([first, second, third].map(async id => (await s.doc(browser.accountId, id)).data['issue']))), [null, null, 'OPEN-1'])
  assert.deepEqual(await open(first, second, third), [false, false, true])
  await place('SHUT-1', 'p-1')
  assert.deepEqual(await open(first, second, third), [true, false, true])
  await place('SHUT-1', null)
  const left = await s.runs.start(browser.accountId, { sessionId: 'ses-left', agent: 'claude', message: 'One memo of both', sources: ['doc-1', 'doc-2', 'doc-3'] })
  await runner.finish(await runner.claim(), { 'report.md': '# May\n\nText.\n' })
  assert.deepEqual(await open(`doc-${left.id}`), [true], 'they were left out from the start')
  await place('SHUT-1', 'p-1')
  await place('SHUT-2', 'p-1')
  const run = await s.runs.start(browser.accountId, { sessionId: 'ses-2', agent: 'claude', message: 'One memo of both', sources: ['doc-1', 'doc-2', 'doc-3'] })
  const spec = await runner.claim()
  await place('SHUT-1', null)
  await place('SHUT-2', null)
  await s.sync(browser, [{ mutationId: 'd-1', collection: 'documents', id: 'doc-1', op: 'delete' }])
  await runner.finish(spec, { 'report.md': '# Both\n\nText.\n' })
  assert.deepEqual(await open(`doc-${run.id}`), [false])
  await place('SHUT-1', 'p-1')
  assert.deepEqual(await open(`doc-${run.id}`), [false], 'the other one is private still')
  await place('SHUT-2', 'p-1')
  assert.deepEqual(await open(`doc-${run.id}`), [true], 'also of one that was deleted meanwhile')
})

test('a templated document exports one Word file, the same from the page and for a channel reply, in its template’s format', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [{ mutationId: 't-1', collection: 'documentTemplates', id: 'legal-memo', op: 'put', data: { id: 'legal-memo', name: 'Legal memo', guidelines: ['confidential'], fields: [{ id: 'to', label: 'To' }], format: { width: 210, height: 297, margins: { top: 25, bottom: 25, left: 30, right: 20 }, font: 'Times New Roman', size: 13, line: 1.3, indent: 0, after: 6, align: 'justify' } } }])
  await s.newDocument(browser, 'doc-memo', { title: 'Bản ghi nhớ', body: [p('m1', 'Kết luận trước.')], template: 'legal-memo', guidelines: ['confidential'], fields: { to: 'Công ty TNHH Bình Minh', from: 'Luật sư An', date: '16/12/2026', re: 'Gia hạn' } })

  const res = await s.call(browser, 'GET', '/api/documents/doc-memo/export')
  assert.equal(res.status, 200)
  const page = new Uint8Array(await res.arrayBuffer())
  const channel = await s.documents.exportFor(browser.accountId, 'doc-memo')
  assert.deepEqual(channel?.bytes, page)
  const zip = await JSZip.loadAsync(page)
  const xml = (await zip.file('word/document.xml')?.async('string')) ?? ''
  for (const piece of ['BẢN GHI NHỚ PHÁP LÝ', 'Bảo mật, đặc quyền luật sư và khách hàng', 'Công ty TNHH Bình Minh', 'V/v:', 'Kết luận trước.']) assert.ok(xml.includes(piece), piece)
  assert.match((await zip.file('word/styles.xml')?.async('string')) ?? '', /w:ascii="Times New Roman"/)

  await s.sync(browser, [{ mutationId: 't-2', collection: 'documentTemplates', id: 'legal-memo', op: 'delete' }])
  const plain = await s.documents.exportFor(browser.accountId, 'doc-memo')
  const plainXml = (await (await JSZip.loadAsync(plain?.bytes ?? new Uint8Array())).file('word/document.xml')?.async('string')) ?? ''
  assert.doesNotMatch(plainXml, /BẢN GHI NHỚ PHÁP LÝ/)
  assert.match(plainXml, /<w:pStyle w:val="Title"\/>/)
})

test('a report.md over the size cap is refused with a plain reason and nothing is applied', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY, issue: 'MKT-6' })
  const { run } = await s.ask(browser, 'doc-1')
  await runner.finish(await runner.claim(), { 'report.md': `# Dài\n\n${'Một đoạn rất dài. '.repeat(40_000)}\n` })
  assert.equal((await s.doc(browser.accountId, 'doc-1')).rev, 1)
  const said = (await s.activity(browser.accountId)).find(a => a['run'] === run.id && a['document'] === 'doc-1')
  assert.match(String(said?.['text']), /because report\.md has a problem:\n- report\.md: is larger than 0\.5 MB\n/)
})

test('a report.md under the size cap that would not fit in a document is refused with a plain reason', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY, issue: 'MKT-7' })
  const { run } = await s.ask(browser, 'doc-1')
  await runner.finish(await runner.claim(), { 'report.md': Array.from({ length: 12_000 }, (_, i) => `- mục ${i} ${'x'.repeat(25)}`).join('\n') })
  assert.equal((await s.doc(browser.accountId, 'doc-1')).rev, 1)
  const said = (await s.activity(browser.accountId)).find(a => a['run'] === run.id && a['document'] === 'doc-1')
  assert.match(String(said?.['text']), /- report\.md: holds more than a document can keep; make it shorter or split it into two\n/)
})

test('a run on a work item with no document tells the agent to write report.md or deck.json in the shapes Legan reads; other runs do not', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-8', op: 'put', data: { title: 'Viết báo cáo quý', team: 'mkt' } },
    { mutationId: 'i-2', collection: 'issues', id: 'MKT-9', op: 'put', data: { title: 'Sửa báo cáo', team: 'mkt', document: 'doc-9' } },
  ])
  await s.newDocument(browser, 'doc-9', { title: 'Báo cáo', body: [{ type: 'p', id: 'p1', text: 'Nội dung.' }], issue: 'MKT-9' })
  const rules = /save it as report\.md in this folder: Legan turns report\.md into the work item’s document\. If they ask for slides, save them as deck\.json/

  await s.runs.start(browser.accountId, { sessionId: 'ses-new', issueId: 'MKT-8', agent: 'claude', message: 'Viết báo cáo' })
  const fresh = await runner.claim()
  assert.match(fresh.prompt, rules)
  assert.match(fresh.prompt, /A "chart" slide needs "chart"/)
  assert.match(fresh.prompt, /Headings with #, ## and ### only/)
  assert.ok(fresh.prompt.indexOf('report.md') < fresh.prompt.indexOf('---'), 'the rules are in the head, before the request')
  await runner.finish(fresh, { 'report.md': '# Báo cáo quý\n\nNội dung.\n' })

  await s.runs.start(browser.accountId, { sessionId: 'ses-new', issueId: 'MKT-8', agent: 'claude', message: 'Thêm một dòng' })
  const next = await runner.claim()
  assert.doesNotMatch(next.prompt, rules)
  assert.deepEqual(next.inputs.map(i => i.path), ['report.md'])
  await runner.finish(next, {})

  for (const start of [
    () => s.runs.start(browser.accountId, { sessionId: 'ses-linked', issueId: 'MKT-9', agent: 'claude', message: 'Sửa' }),
    () => s.runs.start(browser.accountId, { sessionId: 'ses-plain', agent: 'claude', message: 'Chỉ trả lời' }),
  ]) {
    await start()
    const spec = await runner.claim()
    assert.doesNotMatch(spec.prompt, rules)
    await runner.finish(spec, {})
  }
  await s.ask(browser, 'doc-9')
  const asked = await runner.claim()
  assert.doesNotMatch(asked.prompt, rules)
  assert.equal(asked.prompt.split('The document is the file report.md').length, 2)
})

test('asking Legan to edit a document or a deck tells the agent to change only what was asked and keep the person’s text', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-keep', { title: 'Báo cáo', body: BODY })
  await s.newDocument(browser, 'deck-keep', { kind: 'deck', title: 'Slide', slides: [{ id: 's1', layout: 'title', title: 'Mở đầu', body: '', notes: '', source: '' }] })
  await s.ask(browser, 'doc-keep', { message: 'Thêm phần kết luận.' })
  assert.match((await runner.claim()).prompt, /Make only the change the person asks for\. Keep every other part as it is, word for word, including text the person wrote[\s\S]*---[\s\S]*Thêm phần kết luận\./)
  await s.ask(browser, 'deck-keep', { message: 'Thêm một slide cuối.' })
  assert.match((await runner.claim()).prompt, /Make only the change the person asks for\. Keep every other slide and field as it is, word for word/)
})

test('a run on a templated document is told the template, each field with its value, and each guideline as a sentence, from the workspace’s own templates', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  for (const { id } of await s.records.list(browser.accountId, 'computers')) await s.ok(browser, 'PUT', `/api/machines/${id}/at-once`, { atOnce: 4 })
  await s.sync(browser, [
    { mutationId: 't-1', collection: 'documentTemplates', id: 'legal-memo', op: 'put', data: { id: 'legal-memo', name: 'Legal memo', standard: 'House style', guidelines: ['legal-citation', 'answer-first'], fields: [{ id: 'to', label: 'To', required: true }, { id: 'from', label: 'From', required: true }, { id: 're', label: 'Subject' }] } },
    { mutationId: 'g-1', collection: 'documentGuidelines', id: 'legal-citation', op: 'put', data: { id: 'legal-citation', name: 'Cite clauses and laws', text: 'Dẫn chiếu đầy đủ điều, khoản và tên văn bản.' } },
    { mutationId: 'g-2', collection: 'documentGuidelines', id: 'answer-first', op: 'put', data: { id: 'answer-first', name: 'Answer first', text: 'Nêu kết luận ngay đoạn đầu.' } },
  ])
  const memo = [{ type: 'h', level: 1, id: 'm1', text: 'I. Tóm tắt' }, p('m2', '')]
  await s.newDocument(browser, 'doc-memo', { title: 'Legal memo', body: memo, template: 'legal-memo', guidelines: ['legal-citation', 'answer-first'], fields: { to: 'Công ty TNHH Bình Minh, ông Nguyễn Văn An', from: '', re: 'Gia hạn hợp đồng thuê' } })
  await s.newDocument(browser, 'doc-plain', { title: 'Báo cáo', body: BODY })

  await s.ask(browser, 'doc-memo', { message: 'Draft the body from the fields' })
  const spec = await runner.claim()
  const head = spec.prompt.split('---')[0] ?? ''
  assert.match(head, /“Legal memo” is made from the template “Legal memo” \(House style\)\./)
  assert.match(head, /- To: Công ty TNHH Bình Minh, ông Nguyễn Văn An\n- From: not filled in yet\n- Subject: Gia hạn hợp đồng thuê/)
  assert.match(head, /- Cite clauses and laws: Dẫn chiếu đầy đủ điều, khoản và tên văn bản\.\n- Answer first: Nêu kết luận ngay đoạn đầu\./)
  assert.ok(head.indexOf('the file report.md') < head.indexOf('is made from the template'))

  await s.sync(browser, [{ mutationId: 't-2', collection: 'documentTemplates', id: 'legal-memo', op: 'patch', data: { name: 'Our memo', fields: [{ id: 'to', label: 'Client' }, { id: 'from', label: 'From' }, { id: 're', label: 'Subject' }] } }])
  await s.ask(browser, 'doc-memo', { message: 'Viết lại' })
  const renamed = (await runner.claim()).prompt
  assert.match(renamed, /made from the template “Our memo” \(House style\)\./)
  assert.match(renamed, /- Client: Công ty TNHH Bình Minh/)

  await s.sync(browser, [{ mutationId: 't-3', collection: 'documentTemplates', id: 'legal-memo', op: 'delete' }])
  await s.ask(browser, 'doc-memo', { message: 'Viết lại' })
  const gone = (await runner.claim()).prompt
  assert.match(gone, /- to: Công ty TNHH Bình Minh, ông Nguyễn Văn An/)
  assert.match(gone, /- Answer first: Nêu kết luận ngay đoạn đầu\./)

  await s.ask(browser, 'doc-plain')
  assert.doesNotMatch((await runner.claim()).prompt, /template|guideline/i)
})

const startWork = (s: Awaited<ReturnType<typeof setup>>, browser: TestSignIn, body: Record<string, unknown>) =>
  s.ok<{ run: RunView }>(browser, 'POST', '/api/runs', { requestId: `work-${Math.random().toString(36).slice(2, 10)}`, agent: 'claude', issueId: null, documentId: null, ...body }).then(r => r.run)
const sessionOf = async (s: Awaited<ReturnType<typeof setup>>, accountId: AccountId, id: string) => (await s.records.get<string>(accountId, 'agentSessions', id))?.data ?? {}
const liveDocuments = async (s: Awaited<ReturnType<typeof setup>>, accountId: AccountId) => (await s.records.list(accountId, 'documents')).filter(r => !r.deleted).map(r => r.id).toSorted()

const shape = (inputs: ReadonlyArray<{ path: string; document?: string }>) => inputs.map(i => ({ path: i.path, document: i.document }))

test('each input that copies a document names that document on the run view and the synced run; a real file names none', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const first = await startWork(s, browser, { sessionId: 'ses-inputs', title: 'Thị trường', message: 'Viết báo cáo thị trường' })
  await runner.finish(await runner.claim(), { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n' })
  const report = `doc-${first.id}`
  const slides = await startWork(s, browser, { sessionId: 'ses-inputs', documentId: report, message: 'Làm slide từ báo cáo này' })
  await runner.finish(await runner.claim(), { 'deck.json': DECK_JSON })
  const deck = `deck-${slides.id}`
  const notes = await s.files.put(browser.accountId, { name: 'ghi chú.txt', body: new TextEncoder().encode('Giá thuê quý 2.'), source: 'upload' })

  const follow = await startWork(s, browser, { sessionId: 'ses-inputs', message: 'Thêm slide cảm ơn', files: [{ fileId: notes.id }] })
  const spec = await runner.claim()
  const expected = [
    { path: 'inputs/ghi chú.txt', document: undefined },
    { path: 'deck.json', document: deck },
    { path: 'reference/Thị trường văn phòng.md', document: report },
  ]
  assert.deepEqual(spec.inputs.map(i => i.path), expected.map(i => i.path))
  assert.ok(spec.inputs.every(i => !('document' in i)))
  const { run } = await s.ok<{ run: RunView }>(browser, 'GET', `/api/runs/${follow.id}`)
  assert.equal(run.documentId, null)
  assert.deepEqual(shape(run.inputs), expected)
  assert.ok(!('document' in (run.inputs.find(i => i.path === 'inputs/ghi chú.txt') ?? {})))
  const synced = (await s.records.get<string>(browser.accountId, 'agentRuns', follow.id))?.data ?? {}
  assert.deepEqual(shape(synced['inputs'] as Array<{ path: string; document?: string }>), expected)
  assert.deepEqual(synced['inputs'], run.inputs)
})

test('a request in Work that names a template makes a templated document; none named, an unknown id or a broken template.json makes a plain one', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 't-1', collection: 'documentTemplates', id: 'legal-memo', op: 'put', data: { id: 'legal-memo', name: 'Legal memo', summary: 'Privileged advice to a client.', guidelines: ['legal-citation'], fields: [{ id: 'to', label: 'To' }, { id: 'from', label: 'From' }, { id: 're', label: 'Subject' }] } },
    { mutationId: 't-2', collection: 'documentTemplates', id: 'gone', op: 'put', data: { id: 'gone', name: 'Old memo' } },
    { mutationId: 't-3', collection: 'documentTemplates', id: 'gone', op: 'delete' },
  ])
  const memo = '## I. Tóm tắt\n\nGia hạn trước 31/12.\n'

  const named = await startWork(s, browser, { sessionId: 'ses-memo', title: 'Bản ghi nhớ', message: 'Viết Legal memo cho Công ty Bình Minh về gia hạn hợp đồng thuê' })
  const spec = await runner.claim()
  const head = spec.prompt.split('---')[0] ?? ''
  assert.match(head, /Use one only when the person names it or plainly asks for that kind of document; never pick one by guess\./)
  assert.match(head, /- "legal-memo": “Legal memo”, Privileged advice to a client\. Fields: "to" \(To\), "from" \(From\), "re" \(Subject\)\./)
  assert.doesNotMatch(head, /Old memo/)
  await runner.finish(spec, { 'report.md': memo, 'template.json': JSON.stringify({ template: 'legal-memo', fields: { to: '  Công ty Bình Minh ', re: 'Gia hạn', bogus: 'x', from: 5 }, guidelines: ['made-up'] }) })
  const made = await s.doc(browser.accountId, `doc-${named.id}`)
  assert.equal(made.data['template'], 'legal-memo')
  assert.deepEqual(made.data['fields'], { to: 'Công ty Bình Minh', from: '', re: 'Gia hạn' })
  assert.deepEqual(made.data['guidelines'], ['legal-citation'])

  for (const [i, extra] of ([{}, { 'template.json': JSON.stringify({ template: 'gone', fields: { to: 'x' } }) }, { 'template.json': JSON.stringify({ template: 'nope' }) }, { 'template.json': '{ not json' }] as Record<string, string>[]).entries()) {
    const plain = await startWork(s, browser, { sessionId: `ses-plain-${i}`, title: 'Báo cáo', message: 'Viết báo cáo thị trường' })
    await runner.finish(await runner.claim(), { 'report.md': memo, ...extra })
    const doc = await s.doc(browser.accountId, `doc-${plain.id}`)
    assert.equal(doc.data['updatedBy'], 'legan', String(i))
    assert.deepEqual([doc.data['template'], doc.data['fields'], doc.data['guidelines']], [undefined, undefined, undefined], String(i))
  }
})

test('a request typed in Work with no work item turns report.md into a document linked to the conversation, and later requests there edit it as new versions', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'p-1', collection: 'projects', id: 'prj-1', op: 'put', data: { name: 'Quý 1', team: 'mkt' } }])

  const first = await startWork(s, browser, { sessionId: 'ses-work', projectId: 'prj-1', title: 'Báo cáo thị trường', message: 'Viết báo cáo thị trường' })
  assert.equal(first.projectId, 'prj-1')
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs, [])
  const head = spec.prompt.split('---')[0] ?? ''
  assert.match(head, /save it as report\.md in this folder: Legan turns report\.md into a document the person can open and edit in Legan\./)
  assert.match(head, /save them as deck\.json in this folder: Legan turns deck\.json into a slide deck the person can open and edit in Legan\./)
  assert.doesNotMatch(spec.prompt, /the work item’s/)
  assert.match(head, /\nIn your reply, call the result the document or the slides, never report\.md or deck\.json: the person sees it in Legan, not as a file\.\n/)
  await runner.finish(spec, { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n', 'notes.txt': 'x' })

  const id = `doc-${first.id}`
  assert.deepEqual(await liveDocuments(s, browser.accountId), [id])
  const made = await s.doc(browser.accountId, id)
  assert.deepEqual([made.rev, made.data['title'], made.data['issue'], made.data['project'], made.data['team'], made.data['owner'], made.data['createdBy']], [1, 'Thị trường văn phòng', null, 'prj-1', 'mkt', null, 'legan'])
  assert.deepEqual((made.data['body'] as Array<{ text: string }>).map(b => b.text), ['Giá thuê tăng.'])
  assert.equal((await sessionOf(s, browser.accountId, 'ses-work'))['document'], id)
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.reason, v.run]), [[1, 'agent', first.id]])
  assert.equal((await s.activity(browser.accountId)).filter(a => a['run'] === first.id && a['document']).length, 0)

  const second = await startWork(s, browser, { sessionId: 'ses-work', documentId: id, message: 'Thêm phần chi phí' })
  const next = await runner.claim()
  assert.deepEqual(next.inputs.map(i => i.path), ['report.md'])
  const markdown = await runner.input(next, 'report.md')
  assert.equal(markdown, 'Giá thuê tăng.\n')
  const nextHead = next.prompt.split('---')[0] ?? ''
  assert.match(nextHead, /This request is about the document “Thị trường văn phòng”, and it is the file report\.md in this folder\./)
  assert.match(nextHead, /\nIts title “Thị trường văn phòng” is kept apart: report\.md holds only the body, so do not add the title as a heading and do not mention that it is not there\.\n/)
  assert.match(nextHead, /\nIn your reply, call it the document, never report\.md: the person sees it in Legan as a document they can open and edit, not as a file\.\n/)
  await runner.finish(next, { 'report.md': `${markdown}\n## Chi phí\n\n20 triệu một tháng.\n` })
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.reason, v.run]), [[2, 'agent', second.id], [1, 'agent', first.id]])
  assert.equal((await s.doc(browser.accountId, id)).rev, 2)

  const third = await startWork(s, browser, { sessionId: 'ses-work', message: 'Rút gọn phần chi phí' })
  const plain = await runner.claim()
  assert.deepEqual(plain.inputs.map(i => i.path), ['report.md'])
  assert.match(plain.prompt.split('---')[0] ?? '', /This conversation already has the document “Thị trường văn phòng”, and it is the file report\.md in this folder\./)
  await runner.finish(plain, { 'report.md': 'Giá thuê tăng.\n\n## Chi phí\n\n20 triệu.\n' })
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.reason, v.run]).slice(0, 1), [[3, 'agent', third.id]])
  assert.deepEqual(await liveDocuments(s, browser.accountId), [id])

  const racing = await startWork(s, browser, { sessionId: 'ses-work', documentId: id, message: 'Viết lại hết' })
  const raced = await runner.claim()
  const now = await s.doc(browser.accountId, id)
  const person = (now.data['body'] as unknown[]).concat([p('mine', 'Tôi vừa sửa.')])
  assert.equal((await s.save(browser, id, { requestId: 'person-edit', baseRev: now.rev, body: person })).status, 'saved')
  await runner.finish(raced, { 'report.md': '# Khác\n\nLegan viết lại.\n' })
  const kept = await s.doc(browser.accountId, id)
  assert.deepEqual(kept.data['body'], person)
  const [notApplied] = await s.versions(browser, id)
  assert.deepEqual([notApplied?.reason, notApplied?.run, notApplied?.applied], ['agent_not_applied', racing.id, false])
  assert.deepEqual((await s.version(browser, id, notApplied?.n ?? 0)).body?.map(b => ('text' in b ? b.text : '')), ['Khác', 'Legan viết lại.'])

  const count = (await s.versions(browser, id)).length
  const quiet = await startWork(s, browser, { sessionId: 'ses-work', documentId: id, message: 'Trong file này có gì?' })
  await runner.finish(await runner.claim(), { 'answer.txt': 'Một báo cáo.' })
  assert.equal((await s.runs.get(browser.accountId, quiet.id))?.state, 'done')
  assert.deepEqual([(await s.doc(browser.accountId, id)).rev, (await s.versions(browser, id)).length], [kept.rev, count])
  assert.deepEqual(await liveDocuments(s, browser.accountId), [id])
})

test('a request in Work that saves no report.md or deck.json makes no document; a new document takes the conversation title, then Untitled', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const asked = await startWork(s, browser, { sessionId: 'ses-ask', title: 'Hỏi về hợp đồng', message: 'Trong file này có gì?' })
  await runner.finish(await runner.claim(), {})
  await startWork(s, browser, { sessionId: 'ses-ask-2', message: 'Tóm tắt giúp tôi' })
  await runner.finish(await runner.claim(), { 'summary.txt': 'Tóm tắt.' })
  assert.equal((await s.runs.get(browser.accountId, asked.id))?.state, 'done')
  assert.deepEqual(await liveDocuments(s, browser.accountId), [])
  assert.equal((await sessionOf(s, browser.accountId, 'ses-ask'))['document'], null)

  const named = await startWork(s, browser, { sessionId: 'ses-named', title: 'Thư mời khách hàng', message: 'Viết thư mời' })
  await runner.finish(await runner.claim(), { 'report.md': 'Kính gửi quý khách.\n' })
  const untitled = await startWork(s, browser, { sessionId: 'ses-untitled', message: 'Viết một đoạn' })
  await runner.finish(await runner.claim(), { 'report.md': 'Một đoạn.\n' })
  assert.equal((await s.doc(browser.accountId, `doc-${named.id}`)).data['title'], 'Thư mời khách hàng')
  assert.equal((await s.doc(browser.accountId, `doc-${untitled.id}`)).data['title'], 'Untitled')
  assert.equal((await sessionOf(s, browser.accountId, 'ses-untitled'))['document'], `doc-${untitled.id}`)
})

test('a request in Work that saves deck.json makes a deck linked to the conversation, and delivering the finish twice makes one', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const run = await startWork(s, browser, { sessionId: 'ses-deck', title: 'Slide ra mắt', message: 'Làm slide ra mắt' })
  await runner.finish(await runner.claim(), { 'deck.json': JSON.stringify({ slides: [{ layout: 'title', title: 'Ra mắt quý 1' }, { layout: 'section', title: 'Kế hoạch' }] }) })
  const id = `deck-${run.id}`
  const made = await s.doc(browser.accountId, id)
  assert.deepEqual([made.data['kind'], made.data['title'], (made.data['slides'] as unknown[]).length, made.data['issue']], ['deck', 'Ra mắt quý 1', 2, null])
  assert.equal((await sessionOf(s, browser.accountId, 'ses-deck'))['document'], id)

  const before = await s.records.changesSince(browser.accountId, 0)
  assert.equal(await s.redeliver(browser.accountId, run), 1)
  assert.equal(await s.redeliver(browser.accountId, run), 1)
  assert.deepEqual(await s.records.changesSince(browser.accountId, 0), before)
  assert.deepEqual(await liveDocuments(s, browser.accountId), [id])
  assert.equal((await s.versions(browser, id)).length, 1)

  const next = await startWork(s, browser, { sessionId: 'ses-deck', documentId: id, message: 'Thêm slide cuối' })
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['deck.json'])
  assert.match(spec.prompt, /\nIn your reply, call it the slides, never deck\.json: the person sees it in Legan as a deck they can open and edit, not as a file\.\n/)
  assert.doesNotMatch(spec.prompt, /is kept apart/)
  const slides = JSON.parse(await runner.input(spec, 'deck.json')) as { slides: unknown[] }
  await runner.finish(spec, { 'deck.json': JSON.stringify({ slides: [...slides.slides, { layout: 'section', title: 'Cảm ơn' }] }) })
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.reason, v.run]), [[2, 'agent', next.id], [1, 'agent', run.id]])
})

test('a conversation later tied to a work item keeps one document: a work item with none adopts the conversation’s, and one with a document keeps its own', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-40', op: 'put', data: { title: 'Báo cáo thị trường', team: 'mkt' } },
    { mutationId: 'i-2', collection: 'issues', id: 'MKT-41', op: 'put', data: { title: 'Báo cáo thuê', team: 'mkt', document: 'doc-41' } },
  ])
  await s.newDocument(browser, 'doc-41', { title: 'Báo cáo thuê', body: BODY, issue: 'MKT-41' })

  const first = await startWork(s, browser, { sessionId: 'ses-tie', message: 'Viết báo cáo' })
  await runner.finish(await runner.claim(), { 'report.md': '# Báo cáo\n\nBản đầu.\n' })
  const id = `doc-${first.id}`
  const tied = await startWork(s, browser, { sessionId: 'ses-tie', issueId: 'MKT-40', message: 'Thêm một dòng' })
  const spec = await runner.claim()
  assert.match(spec.prompt.split('---')[0] ?? '', /This conversation already has the document “Báo cáo”/)
  await runner.finish(spec, { 'report.md': '# Báo cáo\n\nBản đầu.\n\nMột dòng nữa.\n' })
  assert.equal((await s.records.get(browser.accountId, 'issues', 'MKT-40'))?.data?.['document'], id)
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.run]), [[2, tied.id], [1, first.id]])
  const later = await startWork(s, browser, { sessionId: 'ses-other', issueId: 'MKT-40', message: 'Sửa tiêu đề' })
  assert.match((await runner.claim().then(async c => { await runner.finish(c, { 'report.md': '# Báo cáo mới\n\nBản đầu.\n\nMột dòng nữa.\n' }); return c })).prompt, /This work item already has the document “Báo cáo”/)
  assert.equal((await s.versions(browser, id))[0]?.run, later.id)
  assert.deepEqual(await liveDocuments(s, browser.accountId), ['doc-41', id].toSorted())

  const own = await startWork(s, browser, { sessionId: 'ses-tie', issueId: 'MKT-41', message: 'Thêm phần chi phí' })
  const onIssue = await runner.claim()
  assert.match(onIssue.prompt.split('---')[0] ?? '', /This work item already has the document “Báo cáo thuê”/)
  await runner.finish(onIssue, { 'report.md': `${await runner.input(onIssue, 'report.md')}\nChi phí.\n` })
  assert.equal((await s.versions(browser, 'doc-41'))[0]?.run, own.id)
  assert.equal((await s.records.get(browser.accountId, 'issues', 'MKT-41'))?.data?.['document'], 'doc-41')
  assert.equal((await sessionOf(s, browser.accountId, 'ses-tie'))['document'], 'doc-41')
  assert.deepEqual(await liveDocuments(s, browser.accountId), ['doc-41', id].toSorted())
})

test('versions store content_sha256 for fast matching and still match legacy rows with null content_sha256', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-hash', { title: 'Báo cáo', body: BODY })
  const first = await s.save(browser, 'doc-hash', { requestId: 'h1', baseRev: 1, body: TAB_A, newVersion: true })
  assert.equal(first.status, 'saved')
  const hashed = await s.platform.db.query<{ content_sha256: string | null }>(
    'select content_sha256 from documents_versions where account_id = $1 and document_id = $2 and n = $3',
    [browser.accountId, 'doc-hash', first.version.n],
  )
  assert.match(hashed.rows[0]?.content_sha256 ?? '', /^[0-9a-f]{64}$/)

  const noop = await s.save(browser, 'doc-hash', { requestId: 'h2', baseRev: first.rev, body: TAB_A })
  assert.deepEqual([noop.status, noop.rev, noop.version.n], ['saved', first.rev, first.version.n])

  await s.platform.db.query(
    'update documents_versions set content_sha256 = null where account_id = $1 and document_id = $2 and n = $3',
    [browser.accountId, 'doc-hash', first.version.n],
  )
  const legacyNoop = await s.save(browser, 'doc-hash', { requestId: 'h3', baseRev: first.rev, body: TAB_A })
  assert.deepEqual([legacyNoop.status, legacyNoop.rev, legacyNoop.version.n], ['saved', first.rev, first.version.n])
})

const DECK_JSON = JSON.stringify({ slides: [{ layout: 'title', title: 'Thị trường quý 1' }, { layout: 'action', title: 'Giá thuê', body: 'Tăng 12%.' }] })
const headOf = (spec: RunSpec) => spec.prompt.split('---')[0] ?? ''

async function deletedWithChat() {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const laptop = s.runner(await s.pair(browser.accountId))
  let n = 0
  const change = async (...changes: object[]) => (await s.sync(browser, changes.map(each => ({ mutationId: `gone-${++n}`, ...each })))).map(({ status }) => status)
  const issue = { collection: 'issues', id: 'MKT-9', op: 'put', data: { title: 'Thị trường', description: 'Viết báo cáo.' } }
  assert.deepEqual(await change(issue), ['applied'])
  const start = (message: string) => startWork(s, browser, { sessionId: 'ses-gone', issueId: 'MKT-9', message })
  const chat = () => sessionOf(s, browser.accountId, 'ses-gone')
  const shown = async () => {
    const { document, documents: all } = await chat()
    return [document, all]
  }
  const remove = async () => {
    const held = await chat()
    assert.deepEqual(await change({ collection: 'issues', id: 'MKT-9', op: 'delete' }, { collection: 'agentSessions', id: 'ses-gone', op: 'delete' }), ['applied', 'applied'])
    return async () => assert.deepEqual(await change(issue, { collection: 'agentSessions', id: 'ses-gone', op: 'put', data: held }), ['applied', 'applied'])
  }
  return { ...s, browser, laptop, change, start, shown, remove }
}

test('Undo shows a document that was made while its issue was deleted, and a follow-up changes that document', async () => {
  const s = await deletedWithChat()
  const first = await s.start('Viết báo cáo thị trường')
  const spec = await s.laptop.claim()
  const undo = await s.remove()
  await s.laptop.finish(spec, { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n' })
  const id = `doc-${first.id}`
  assert.deepEqual(await liveDocuments(s, s.browser.accountId), [id])
  await undo()
  assert.deepEqual(await s.shown(), [id, [id]])

  const second = await s.start('Rút gọn')
  const next = await s.laptop.claim()
  assert.deepEqual(next.inputs.map(i => i.path), ['report.md'])
  await s.laptop.finish(next, { 'report.md': 'Giá tăng.\n' })
  assert.deepEqual(await liveDocuments(s, s.browser.accountId), [id])
  assert.deepEqual((await s.versions(s.browser, id)).map(v => v.run), [second.id, first.id])
})

test('Undo puts slides made while the issue was deleted next to the report the chat had, once', async () => {
  const s = await deletedWithChat()
  const first = await s.start('Viết báo cáo thị trường')
  await s.laptop.finish(await s.laptop.claim(), { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n' })
  const report = `doc-${first.id}`
  const second = await s.start('Làm slide')
  const spec = await s.laptop.claim()
  const undo = await s.remove()
  await s.laptop.finish(spec, { 'deck.json': DECK_JSON })
  const deck = `deck-${second.id}`
  assert.deepEqual(await liveDocuments(s, s.browser.accountId), [deck, report].toSorted())
  await undo()
  assert.deepEqual(await s.shown(), [deck, [report, deck]])

  const again = await s.remove()
  await again()
  assert.deepEqual(await s.shown(), [deck, [report, deck]])
})

test('Undo leaves out a document that was made while the issue was deleted and then deleted itself', async () => {
  const s = await deletedWithChat()
  const first = await s.start('Viết báo cáo thị trường')
  const spec = await s.laptop.claim()
  const undo = await s.remove()
  await s.laptop.finish(spec, { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n' })
  assert.deepEqual(await s.change({ collection: 'documents', id: `doc-${first.id}`, op: 'delete' }), ['applied'])
  await undo()
  assert.deepEqual(await s.shown(), [null, []])
})

test('in one conversation a report and then “make slides” makes a deck and keeps the report; each tab then edits its own document with the other to read', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const first = await startWork(s, browser, { sessionId: 'ses-two', title: 'Thị trường', message: 'Viết báo cáo thị trường' })
  await runner.finish(await runner.claim(), { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n' })
  const report = `doc-${first.id}`
  assert.deepEqual([(await sessionOf(s, browser.accountId, 'ses-two'))['document'], (await sessionOf(s, browser.accountId, 'ses-two'))['documents']], [report, [report]])
  const reportBefore = await s.doc(browser.accountId, report)

  const slides = await startWork(s, browser, { sessionId: 'ses-two', documentId: report, message: 'Làm slide từ báo cáo này' })
  const asked = await runner.claim()
  assert.deepEqual(asked.inputs.map(i => i.path), ['report.md'])
  const head = headOf(asked)
  assert.match(head, /This request is about the document “Thị trường văn phòng”, and it is the file report\.md in this folder\./)
  assert.match(head, /\nThis work item has no deck yet\. If the person asks for slides, save them as deck\.json in this folder: Legan turns deck\.json into a new deck in this work item, and “Thị trường văn phòng” stays as it is unless you also change report\.md\. Save at most one new deck, and none when they ask for something else\.\n/)
  assert.match(head, /"layout" is one of "title", "action", "chart", "twoColumn", "table", "section"/)
  assert.match(head, /\nIn your reply, call it the slides, never deck\.json\./)
  await runner.finish(asked, { 'deck.json': DECK_JSON })

  const deck = `deck-${slides.id}`
  const made = await s.doc(browser.accountId, deck)
  assert.deepEqual([made.data['kind'], made.data['title'], (made.data['slides'] as unknown[]).length], ['deck', 'Thị trường quý 1', 2])
  assert.deepEqual(await s.doc(browser.accountId, report), reportBefore)
  assert.deepEqual((await s.versions(browser, report)).length, 1)
  assert.deepEqual([(await sessionOf(s, browser.accountId, 'ses-two'))['document'], (await sessionOf(s, browser.accountId, 'ses-two'))['documents']], [deck, [report, deck]])
  assert.deepEqual((await s.runs.session(browser.accountId, 'ses-two'))?.documentIds, [report, deck])

  const before = await s.records.changesSince(browser.accountId, 0)
  assert.equal(await s.redeliver(browser.accountId, slides), 1)
  assert.equal(await s.redeliver(browser.accountId, slides), 1)
  assert.deepEqual(await s.records.changesSince(browser.accountId, 0), before)
  assert.deepEqual(await liveDocuments(s, browser.accountId), [deck, report].toSorted())

  const onDeck = await startWork(s, browser, { sessionId: 'ses-two', documentId: deck, message: 'Thêm slide cảm ơn' })
  const deckSpec = await runner.claim()
  assert.deepEqual(deckSpec.inputs.map(i => i.path), ['deck.json', 'reference/Thị trường văn phòng.md'])
  assert.equal(await runner.input(deckSpec, 'reference/Thị trường văn phòng.md'), 'Giá thuê tăng.\n')
  const deckHead = headOf(deckSpec)
  assert.match(deckHead, /This request is about the deck “Thị trường quý 1”, and it is the file deck\.json in this folder\./)
  assert.match(deckHead, /\nThe folder reference\/ holds the other documents of this work item, to read and not to edit: reference\/Thị trường văn phòng\.md is the document “Thị trường văn phòng”\. Legan never reads them back, so a change there is lost\.\n/)
  assert.match(deckHead, /\nOnly “Thị trường quý 1” can be changed in this turn\. If the person asks for a change to another document of this work item, change nothing and tell them to open its tab in Legan and ask there\./)
  assert.match(deckHead, /Do not save report\.md: this work item already has a document, so Legan makes no second one\./)
  assert.doesNotMatch(deckHead, /has no document yet/)
  const deckNow = JSON.parse(await runner.input(deckSpec, 'deck.json')) as { slides: unknown[] }
  await runner.finish(deckSpec, { 'deck.json': JSON.stringify({ slides: [...deckNow.slides, { layout: 'section', title: 'Cảm ơn' }] }), 'reference/Thị trường văn phòng.md': 'Sửa nhầm.\n' })
  assert.deepEqual((await s.versions(browser, deck)).map(v => [v.n, v.reason, v.run]), [[2, 'agent', onDeck.id], [1, 'agent', slides.id]])
  assert.deepEqual(await s.doc(browser.accountId, report), reportBefore)
  assert.deepEqual([(await sessionOf(s, browser.accountId, 'ses-two'))['document'], (await sessionOf(s, browser.accountId, 'ses-two'))['documents']], [deck, [report, deck]])

  const deckBefore = await s.doc(browser.accountId, deck)
  const onReport = await startWork(s, browser, { sessionId: 'ses-two', documentId: report, message: 'Thêm phần chi phí' })
  const reportSpec = await runner.claim()
  assert.deepEqual(reportSpec.inputs.map(i => i.path), ['report.md', 'reference/Thị trường quý 1.json'])
  assert.deepEqual((JSON.parse(await runner.input(reportSpec, 'reference/Thị trường quý 1.json')) as { slides: Array<{ title: string }> }).slides.map(x => x.title), ['Thị trường quý 1', 'Giá thuê', 'Cảm ơn'])
  const reportHead = headOf(reportSpec)
  assert.match(reportHead, /reference\/Thị trường quý 1\.json is the deck “Thị trường quý 1”/)
  assert.match(reportHead, /Do not save deck\.json: this work item already has a deck, so Legan makes no second one\./)
  assert.doesNotMatch(reportHead, /has no deck yet/)
  await runner.finish(reportSpec, { 'report.md': 'Giá thuê tăng.\n\n## Chi phí\n\n20 triệu.\n', 'deck.json': DECK_JSON })
  assert.deepEqual((await s.versions(browser, report)).map(v => [v.n, v.reason, v.run]), [[2, 'agent', onReport.id], [1, 'agent', first.id]])
  assert.deepEqual(await s.doc(browser.accountId, deck), deckBefore)
  assert.deepEqual(await liveDocuments(s, browser.accountId), [deck, report].toSorted())
  assert.deepEqual([(await sessionOf(s, browser.accountId, 'ses-two'))['document'], (await sessionOf(s, browser.accountId, 'ses-two'))['documents']], [report, [report, deck]])
})

test('on a work item, an edit by the person during the run keeps Legan’s report as not applied and still makes the new deck; each outcome has its own comment and a second delivery makes nothing more', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'i-90', collection: 'issues', id: 'MKT-90', op: 'put', data: { title: 'Báo cáo quý', team: 'mkt', document: 'doc-90', assignee: 'me' } }])
  await s.newDocument(browser, 'doc-90', { title: 'Báo cáo quý', body: BODY, issue: 'MKT-90' })

  const run = await startWork(s, browser, { sessionId: 'ses-90', issueId: 'MKT-90', message: 'Làm slide và sửa phần mở đầu' })
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['report.md'])
  assert.match(headOf(spec), /This work item already has the document “Báo cáo quý”[\s\S]*This work item has no deck yet\./)
  const now = await s.doc(browser.accountId, 'doc-90')
  const person = [...BODY, p('mine', 'Tôi vừa sửa.')]
  assert.equal((await s.save(browser, 'doc-90', { requestId: 'person-90', baseRev: now.rev, body: person })).status, 'saved')
  await runner.finish(spec, { 'report.md': '# Báo cáo quý\n\nMở đầu mới.\n', 'deck.json': DECK_JSON })

  assert.deepEqual((await s.doc(browser.accountId, 'doc-90')).data['body'], person)
  const [kept] = await s.versions(browser, 'doc-90')
  assert.deepEqual([kept?.reason, kept?.run, kept?.applied], ['agent_not_applied', run.id, false])
  const deck = `deck-${run.id}`
  const made = await s.doc(browser.accountId, deck)
  assert.deepEqual([made.data['kind'], made.data['issue'], made.data['team'], made.data['owner']], ['deck', 'MKT-90', 'mkt', 'me'])
  assert.equal((await s.records.get(browser.accountId, 'issues', 'MKT-90'))?.data?.['document'], 'doc-90')
  assert.deepEqual([(await sessionOf(s, browser.accountId, 'ses-90'))['document'], (await sessionOf(s, browser.accountId, 'ses-90'))['documents']], [deck, ['doc-90', deck]])
  const said = (await s.activity(browser.accountId)).filter(a => a['run'] === run.id && a['document'])
  assert.deepEqual(said.map(a => a['document']).toSorted(), [deck, 'doc-90'].toSorted())
  assert.ok((await s.records.get<string>(browser.accountId, 'activity', `act-${run.id}-document`))?.data?.['text']?.toString().includes('was edited while Legan worked'))
  assert.equal((await s.records.get<string>(browser.accountId, 'activity', `act-${run.id}-document-new`))?.data?.['text'], 'Legan made the deck “Thị trường quý 1” for this work item.')
  assert.deepEqual(await s.documents.agentOutcome(browser.accountId, run.id), { document: 'doc-90', applied: false, results: [{ document: 'doc-90', version: 3, applied: false, file: 'report.md', checks: null }, { document: deck, version: 1, applied: true, file: 'deck.json', checks: null }] })

  const before = await s.records.changesSince(browser.accountId, 0)
  assert.equal(await s.redeliver(browser.accountId, run), 1)
  assert.deepEqual(await s.records.changesSince(browser.accountId, 0), before)
  assert.deepEqual(await liveDocuments(s, browser.accountId), [deck, 'doc-90'].toSorted())
})

test('a deck made while the report stays untouched is the run’s outcome, so a channel reply finds the deck', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'i-91', collection: 'issues', id: 'MKT-91', op: 'put', data: { title: 'Báo cáo', team: 'mkt', document: 'doc-91' } }])
  await s.newDocument(browser, 'doc-91', { title: 'Báo cáo', body: BODY, issue: 'MKT-91' })
  const run = await startWork(s, browser, { sessionId: 'ses-91', issueId: 'MKT-91', message: 'Làm slide' })
  await runner.finish(await runner.claim(), { 'deck.json': DECK_JSON })
  assert.deepEqual(await s.documents.agentOutcome(browser.accountId, run.id), { document: `deck-${run.id}`, applied: true, results: [{ document: `deck-${run.id}`, version: 1, applied: true, file: null, checks: null }] })
  assert.equal(await s.records.get(browser.accountId, 'activity', `act-${run.id}-document-new`), null)
})

test('a new document follows the private issues of what came with any message of its chat, also one that is private only later', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [...['SHUT-1', 'SHUT-2'].map(id => ({ mutationId: id, collection: 'issues', id, op: 'put' as const, data: { title: 'Pay', importedPrivate: true, project: 'p-1' } })), { mutationId: 'p-1', collection: 'projects', id: 'p-1', op: 'put', data: { name: 'Audit' } }])
  await s.newDocument(browser, 'doc-shut', { title: 'Salary memo', issue: 'SHUT-1', body: [p('x', 'Secret.')] })
  const place = (project: string | null) => s.sync(browser, ['SHUT-1', 'SHUT-2'].map(id => ({ mutationId: crypto.randomUUID(), collection: 'issues', id, op: 'patch' as const, data: { project } })))
  const start = (sessionId: string, message: string, more: object = {}) => s.runs.start(browser.accountId, { sessionId, agent: 'claude', message, ...more })
  const closes = async (runId: string) => {
    await runner.finish(await runner.claim(), { 'report.md': '# Memo\n\nText.\n' })
    const before = await s.isClosed(browser.accountId, `doc-${runId}`)
    await place(null)
    const after = await s.isClosed(browser.accountId, `doc-${runId}`)
    await place('p-1')
    return [before, after]
  }

  const asked = await start('ses-asked', 'Write a memo of it', { sources: ['doc-shut'] })
  await runner.end(await runner.claim(), { type: 'question', text: 'How long?' })
  const answered = await s.app.request(`/api/runs/${asked.id}/answer`, { method: 'POST', headers: browser.headers, body: JSON.stringify({ requestId: 'answer-1', text: 'One page' }) })
  assert.deepEqual(await closes(((await answered.json()) as { run: { id: string } }).run.id), [false, true], 'the answer to a question')

  await start('ses-next', 'What does it say?', { sources: ['doc-shut'] })
  await runner.finish(await runner.claim(), {})
  assert.deepEqual(await closes((await start('ses-next', 'Write a memo of it')).id), [false, true], 'the next message')

  assert.deepEqual(await closes((await start('ses-issue', 'Write a memo of it', { sources: ['SHUT-2'] })).id), [false, true], 'an issue that came along')
  assert.deepEqual(await closes((await start('ses-plain', 'Write a memo')).id), [false, false], 'nothing came along')

  const before = await start('ses-deck', 'What do the slides say?')
  await runner.finish(await runner.claim(), {})
  await s.platform.db.query("insert into documents_runs (account_id, run_id, session_id, document_id, kind, base_rev, base_sha256, created_at) values ($1, $2, 'ses-deck', 'doc-shut', 'deck', 1, '', now())", [browser.accountId, before.id])
  const ofSlides = await start('ses-deck', 'Write a memo of the slides')
  assert.deepEqual(await closes(ofSlides.id), [false, true], 'slides that were handed over earlier')
  assert.deepEqual(((await s.doc(browser.accountId, `doc-${ofSlides.id}`)).data['copiedFor'] as string[]).toSorted(), ['SHUT-1', 'doc-shut'], 'with what stands behind them')
})

test('a document that was rewritten or restored from something follows it too, and one that was shared by a move is open', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const change = async (collection: string, id: string, op: 'put' | 'patch' | 'delete', data?: object) => {
    const [result] = await s.sync(browser, [{ mutationId: crypto.randomUUID(), collection, id, op, ...(data && { data }) }])
    assert.equal(result?.status, 'applied')
  }
  const behind = async (id: string) => (await s.doc(browser.accountId, id)).data['copiedFor']
  const isClosed = (id: string) => s.isClosed(browser.accountId, id)
  await change('projects', 'p-1', 'put', { name: 'Audit' })
  await change('issues', 'SHUT-1', 'put', { title: 'Pay', importedPrivate: true, project: 'p-1' })
  await change('issues', 'OPEN-1', 'put', { title: 'Lease' })
  await s.newDocument(browser, 'doc-1', { title: 'Lease memo', issue: 'OPEN-1', body: [p('x', 'May.')] })
  const run = await s.runs.start(browser.accountId, { sessionId: 'ses-1', issueId: 'OPEN-1', documentId: 'doc-1', agent: 'claude', message: 'Add the wage', sources: ['SHUT-1'] })
  await runner.finish(await runner.claim(), { 'report.md': '# Lease memo\n\nMay, nine.\n' })
  assert.deepEqual([await behind('doc-1'), await isClosed('doc-1')], [['SHUT-1'], false])
  await change('issues', 'SHUT-1', 'patch', { project: null })
  assert.equal(await isClosed('doc-1'), true, 'rewritten')

  await change('documents', 'doc-1', 'patch', { copiedFor: [], issue: 'OPEN-1' })
  const { copiedFor: _list, ...plain } = (await s.doc(browser.accountId, 'doc-1')).data
  await change('documents', 'doc-1', 'put', { ...plain })
  assert.deepEqual(await behind('doc-1'), ['SHUT-1'], 'an old tab does not clear the list')
  await change('documents', 'doc-1', 'patch', { issue: null })
  assert.deepEqual(await behind('doc-1'), ['SHUT-1', 'OPEN-1'], 'off every issue')
  await change('issues', 'SHUT-2', 'put', { title: 'Bonus', importedPrivate: true })
  await change('documents', 'doc-1', 'patch', { issue: 'SHUT-2' })
  assert.deepEqual(await behind('doc-1'), ['SHUT-1', 'OPEN-1'], 'moved into another private issue')
  await change('documents', 'doc-1', 'patch', { issue: 'NONE-1' })
  await change('documents', 'doc-1', 'patch', { issue: null, project: null })
  assert.equal(await isClosed('doc-1'), true, 'no place that is open')
  await change('documents', 'doc-1', 'delete')
  await change('documents', 'doc-1', 'put', { ...plain, issue: null })
  assert.equal(await isClosed('doc-1'), true, 'deleted and brought back')
  await change('documents', 'doc-1', 'patch', { issue: 'OPEN-1' })
  assert.equal(await isClosed('doc-1'), true, 'back in the issue it came from')
  await change('issues', 'OPEN-2', 'put', { title: 'Office' })
  await change('documents', 'doc-1', 'patch', { issue: 'OPEN-2', copiedFor: ['SHUT-1'] })
  assert.deepEqual([await behind('doc-1'), await isClosed('doc-1')], [undefined, false], 'moved into an open issue')

  const made = (await s.versions(browser, 'doc-1')).find(version => version.run === run.id)
  await s.ok(browser, 'POST', `/api/documents/doc-1/versions/${made?.n}/restore`, { requestId: 'back-1' })
  assert.equal(await isClosed('doc-1'), true, 'restored')
  await change('documents', 'doc-1', 'patch', { project: 'p-1' })
  assert.equal(await isClosed('doc-1'), false, 'moved into a project')
  await change('documents', 'doc-1', 'patch', { issue: 'SHUT-1' })
  await change('projects', 'p-2', 'put', { name: 'Lunch' })
  await change('documents', 'doc-1', 'patch', { project: 'p-2' })
  assert.equal(await isClosed('doc-1'), true, 'its issue is private, whatever its project')

  await change('documents', 'many', 'put', { title: 'Many', body: [], copiedFor: Array.from({ length: 201 }, () => 'OPEN-1') })
  assert.equal(await isClosed('many'), false)
  await s.records.mutate(browser.accountId, 'browser', Array.from({ length: 201 }, (_, i) => ({ mutationId: `many-${i}`, collection: 'issues', id: `MANY-${i}`, op: 'put', data: { title: 'Lunch' } as never })))
  await change('documents', 'many', 'patch', { copiedFor: Array.from({ length: 201 }, (_, i) => `MANY-${i}`) })
  assert.deepEqual([((await behind('many')) as string[]).length, await isClosed('many')], [201, true], 'more than the list holds')
})

type Change = [collection: string, id: string, op: 'put' | 'patch' | 'delete', data?: object]

const movedTo = (id: string, data: object): Change => ['documents', id, 'patch', data]

for (const closing of ['becomes private', 'is deleted']) test(`what Legan made from a document stays closed when only the document is moved after its issue ${closing}`, async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const change = async (...[collection, id, op, data]: Change) => {
    const [result] = await s.sync(browser, [{ mutationId: crypto.randomUUID(), collection, id, op, ...(data && { data }) }])
    assert.equal(result?.status, 'applied')
  }
  const makes = async (sessionId: string, about: object) => {
    const run = await s.runs.start(browser.accountId, { sessionId, agent: 'claude', message: 'Write a report', ...about })
    await runner.finish(await runner.claim(), { 'report.md': '# Report\n\nNine.\n' })
    return { run: run.id, document: `doc-${run.id}` }
  }
  const [memo, cut] = ['memo-1', 'memo-2']
  await change('projects', 'p-1', 'put', { name: 'Audit' })
  await change('issues', 'SHUT-1', 'put', { title: 'Pay', importedPrivate: true, project: 'p-1' })
  await change('issues', 'OPEN-1', 'put', { title: 'Lease' })
  for (const id of [memo, cut]) await s.newDocument(browser, id, { title: 'Pay memo', issue: 'SHUT-1', body: [p('x', 'Nine.')] })
  const made = [await makes('ses-1', { sources: [memo] }), await makes('ses-2', { sources: [cut] })]
  const second = await makes('ses-3', { sources: [made[0]?.document] })
  const all = [...made, second]
  const closed = async () => [await Promise.all(all.map(one => s.isClosed(browser.accountId, one.document))), all.map(one => one.run).filter(run => closedRuns.has(run)).length]
  let closedRuns = await s.runs.closedRuns(browser.accountId, all.map(one => one.run))
  assert.deepEqual(await closed(), [[false, false, false], 0], 'while its issue is shared')

  await change('issues', 'SHUT-1', 'patch', { project: null })
  assert.deepEqual(await Promise.all(all.map(one => s.isClosed(browser.accountId, one.document))), [true, true, true])
  await change('issues', 'SHUT-1', 'patch', { project: 'p-1' })
  assert.deepEqual(await Promise.all(all.map(one => s.isClosed(browser.accountId, one.document))), [false, false, false], 'shared again')

  await makes('ses-4', { documentId: cut })
  await change('issues', 'SHUT-1', 'patch', { project: null })
  if (closing === 'is deleted') await change('issues', 'SHUT-1', 'delete')
  for (const id of [memo, cut]) await change('documents', id, 'patch', { issue: 'OPEN-1' })
  assert.deepEqual(await Promise.all([memo, cut].map(id => s.isClosed(browser.accountId, id))), [false, false], 'the documents that were moved')
  closedRuns = await s.runs.closedRuns(browser.accountId, all.map(one => one.run))
  assert.deepEqual(await closed(), [[true, true, true], 3], 'what was made from them, and what was said there')

  await change('documents', second.document, 'patch', { issue: 'OPEN-1' })
  assert.deepEqual(await Promise.all(all.map(one => s.isClosed(browser.accountId, one.document))), [true, true, false], 'the report that was moved itself')
})

for (const when of ['after', 'before']) test(`slides that are made on the page of a document of a private issue keep the whole list of that document, which is moved ${when} they are done`, async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const change = (collection: string, id: string, data: object) => s.sync(browser, [{ mutationId: crypto.randomUUID(), collection, id, op: id === 'memo-1' ? 'patch' : 'put', data }])
  await change('issues', 'SHUT-1', { title: 'Pay', importedPrivate: true })
  await change('issues', 'SHUT-2', { title: 'Bonus', importedPrivate: true })
  await change('issues', 'OPEN-1', { title: 'Lease' })
  await s.newDocument(browser, 'memo-1', { title: 'Pay memo', issue: 'SHUT-1', copiedFor: ['SHUT-2', 'unknown'], body: [p('x', 'Nine.')] })
  await s.runs.start(browser.accountId, { sessionId: 'ses-1', documentId: 'memo-1', agent: 'claude', message: 'Make slides of it' })
  const run = await runner.claim()
  if (when === 'before') await change('documents', 'memo-1', { issue: 'OPEN-1' })
  await runner.finish(run, { 'deck.json': DECK_JSON })
  const slides = `deck-${run.id}`
  assert.deepEqual(((await s.doc(browser.accountId, slides)).data['copiedFor'] as string[]).toSorted(), [...(when === 'before' ? ['OPEN-1'] : []), 'SHUT-1', 'SHUT-2', 'memo-1', 'unknown'])
  if (when === 'after') await change('documents', 'memo-1', { issue: 'OPEN-1' })
  assert.deepEqual([await s.isClosed(browser.accountId, 'memo-1'), await s.isClosed(browser.accountId, slides)], [false, true])
})

test('a document that goes back to where it was keeps the list it had there, however it goes back', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const batch = async (...changes: Change[]) => {
    const results = await s.sync(browser, changes.map(([collection, id, op, data]) => ({ mutationId: crypto.randomUUID(), collection, id, op, ...(data && { data }) })))
    assert.deepEqual(results.map(result => result.status), changes.map(() => 'applied'))
  }
  const change = (...one: Change) => batch(one)
  const behind = async (id: string) => (await s.doc(browser.accountId, id)).data['copiedFor']
  const isClosed = (id: string) => s.isClosed(browser.accountId, id)
  await batch(['projects', 'p-1', 'put', { name: 'Audit' }], ['projects', 'p-2', 'put', { name: 'Lunch' }], ['issues', 'SHUT-1', 'put', { title: 'Pay', importedPrivate: true, project: null }], ['issues', 'OPEN-1', 'put', { title: 'Lease' }], ['issues', 'OPEN-2', 'put', { title: 'Office' }])
  const memo = async (id: string, where: object) => {
    await s.newDocument(browser, id, { title: 'Pay memo', copiedFor: ['SHUT-1'], ...where, body: [p('x', 'Nine.')] })
    assert.equal(await isClosed(id), true, id)
  }

  await memo('project-back', { project: 'p-1' })
  await batch(['projects', 'p-1', 'delete'], movedTo('project-back', { project: null }))
  await change('projects', 'p-1', 'put', { name: 'Audit' })
  await change(...movedTo('project-back', { project: 'p-1' }))
  assert.deepEqual([await behind('project-back'), await isClosed('project-back')], [['SHUT-1'], true], 'the project was deleted and brought back')

  await memo('issue-back', { issue: 'OPEN-1' })
  await change('issues', 'OPEN-1', 'delete')
  assert.equal(await isClosed('issue-back'), true, 'its issue was deleted')
  await change('issues', 'OPEN-1', 'put', { title: 'Lease' })
  assert.equal(await isClosed('issue-back'), true, 'its issue was brought back')

  await memo('moved-back', {})
  await change(...movedTo('moved-back', { project: 'p-2' }))
  assert.deepEqual([await behind('moved-back'), await isClosed('moved-back')], [undefined, false], 'moved into a project')
  await change(...movedTo('moved-back', { project: null }))
  assert.deepEqual([await behind('moved-back'), await isClosed('moved-back')], [['SHUT-1'], true], 'the move was undone')
  await change(...movedTo('moved-back', { project: 'p-2' }))
  assert.equal(await isClosed('moved-back'), true, 'back in the project by hand')
  await change(...movedTo('moved-back', { issue: 'OPEN-2' }))
  assert.equal(await isClosed('moved-back'), false, 'moved to a place that is new to it')

  await memo('own-issue', { issue: 'SHUT-1', copiedFor: [] })
  await change(...movedTo('own-issue', { issue: 'OPEN-2' }))
  assert.equal(await isClosed('own-issue'), false, 'moved from its private issue into an open one')
  await change(...movedTo('own-issue', { issue: 'SHUT-1' }))
  await change(...movedTo('own-issue', { issue: null }))
  assert.deepEqual([await behind('own-issue'), await isClosed('own-issue')], [['OPEN-2', 'SHUT-1'], true], 'that move was undone, and then it left the private issue')

  await memo('late', { project: 'p-1' })
  await change(...movedTo('late', { project: null }))
  await change(...movedTo('late', { project: 'p-1', title: 'Pay memo 2' }))
  assert.equal(await isClosed('late'), true, 'a device that was offline sends an old place')

  await batch(['documents', 'batch', 'put', { title: 'Pay memo', project: 'p-1', copiedFor: ['SHUT-1'], body: [] }], movedTo('batch', { project: null }), movedTo('batch', { project: 'p-1' }))
  assert.deepEqual([await behind('batch'), await isClosed('batch')], [['SHUT-1'], true], 'out and in with one request')
  await batch(movedTo('batch', { project: 'p-2' }), movedTo('batch', { project: 'p-1' }), movedTo('batch', { project: 'p-2' }))
  assert.equal(await isClosed('batch'), true, 'there and back with one request')
  await batch(['documents', 'batch', 'delete'], ['documents', 'batch', 'put', { title: 'Pay memo', project: 'p-1', body: [] }])
  assert.equal(await isClosed('batch'), true, 'deleted and brought back with one request')

  await batch(['documents', 'quick', 'put', { title: 'Pay memo', copiedFor: ['SHUT-1'], body: [] }], ['documents', 'quick', 'delete'], ['documents', 'quick', 'put', { title: 'Pay memo', body: [] }])
  assert.deepEqual([await behind('quick'), await isClosed('quick')], [['SHUT-1'], true], 'made, deleted and brought back with one request')

  await s.newDocument(browser, 'restored', { title: 'Pay memo', copiedFor: ['SHUT-1'], body: [p('x', 'Nine.')] })
  const { rev } = await s.doc(browser.accountId, 'restored')
  await s.save(browser, 'restored', { requestId: 'mine-1', baseRev: rev, body: [p('x', 'Nine, by hand.')] })
  await change(...movedTo('restored', { project: 'p-2' }))
  await s.save(browser, 'restored', { requestId: 'mine-2', baseRev: rev + 2, body: [p('x', 'Lunch.')], newVersion: true })
  assert.equal(await isClosed('restored'), false, 'shared, with other words')
  const own = (await s.versions(browser, 'restored')).toSorted((a, b) => a.n - b.n)
  assert.deepEqual(own.map(version => version.run), own.map(() => null))
  await s.ok(browser, 'POST', `/api/documents/restored/versions/${own.at(-1)?.n}/restore`, { requestId: 'mine-3' })
  assert.equal(await isClosed('restored'), false, 'a version from after it was shared')
  await s.ok(browser, 'POST', `/api/documents/restored/versions/${own[0]?.n}/restore`, { requestId: 'mine-4' })
  assert.equal(await isClosed('restored'), true, 'a version that the person saved before it was shared')

  await memo('nowhere', {})
  await change(...movedTo('nowhere', { project: 'p-none' }))
  assert.equal(await isClosed('nowhere'), true, 'a project that is not there')
  await s.newDocument(browser, 'held', { title: 'Lunch', project: 'p-1', body: [] })
  await change('issues', 'SHUT-2', 'put', { title: 'Pay', importedPrivate: true, document: 'held' })
  assert.equal(await isClosed('held'), false, 'its project is its place, whichever issue points at it')
  await change(...movedTo('held', { project: null }))
  assert.equal(await isClosed('held'), true, 'without a place it follows the issue that points at it')
})

test('a document or slides of a private issue that an open issue holds are not handed over, and the person hears that one was left out', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const note = 'Legan left out a private document. To work on it, ask on its own page.'
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Salary review', importedPrivate: true } },
    ...['doc-shut', 'deck-shut'].map(id => ({ mutationId: `i-${id}`, collection: 'issues', id: `OPEN-${id}`, op: 'put' as const, data: { title: 'Lease', document: id } })),
  ])
  await s.newDocument(browser, 'doc-shut', { title: 'Salary memo', issue: 'SHUT-1', body: [p('x', 'Secret.')] })
  await s.newDocument(browser, 'deck-shut', { kind: 'deck', title: 'Salary deck', issue: 'SHUT-1', slides: [] })
  for (const id of ['doc-shut', 'deck-shut']) {
    for (const [message, isTold] of [['Write a memo', true], ['And shorter', false]] as const) {
      const run = await s.runs.start(browser.accountId, { sessionId: `ses-${id}`, issueId: `OPEN-${id}`, agent: 'claude', message })
      const spec = await runner.claim()
      assert.doesNotMatch(JSON.stringify(spec), /Salary|Secret|SHUT-1/)
      assert.match(spec.prompt, /One document here is private and was left out/)
      await runner.finish(spec, {})
      assert.equal((await s.runs.get(browser.accountId, run.id))?.text?.includes(note), isTold, message)
    }
    const before = (await s.doc(browser.accountId, id)).rev
    const made = await s.runs.start(browser.accountId, { sessionId: `ses-${id}`, issueId: `OPEN-${id}`, agent: 'claude', message: 'Now write it' })
    await runner.finish(await runner.claim(), { 'report.md': '# Lease\n\nMay.\n' })
    assert.deepEqual([(await s.doc(browser.accountId, id)).rev, await s.isClosed(browser.accountId, `doc-${made.id}`)], [before, false], 'a result becomes a document of its own')
  }
  const { run } = await s.ask(browser, 'doc-shut')
  const spec = await runner.claim()
  assert.deepEqual([spec.id, spec.inputs.map(i => i.path)], [run.id, ['report.md']], 'on its own page')
  await runner.finish(spec, {})
  await s.ask(browser, 'doc-shut', { sessionId: run.sessionId })
  assert.doesNotMatch((await runner.claim()).prompt, /left out/)
})

const WAITING_WORK = {
  'a message in an open issue that holds it': { lands: true },
  'a request on its own page': { lands: true, own: true },
  '“Start again”': { lands: true, again: 'done' },
  '“Try again”': { lands: true, again: 'failed' },
  'a request for slides with a list of slides': { lands: true, deck: true },
  'a tool that makes a new document': { lands: false, tool: { id: 'client-memo' } },
} as const satisfies Record<string, { lands: boolean; own?: true; again?: 'done' | 'failed'; deck?: true; tool?: { id: string } }>

for (const [kind, how] of Object.entries(WAITING_WORK)) test(`${kind}: work that waits while its source closes writes over nothing`, async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const { lands, own = false, again = null, deck = false, tool = null } = how as { lands: boolean; own?: boolean; again?: string | null; deck?: boolean; tool?: { id: string } | null }
  const name = deck ? 'deck.json' : 'report.md'
  for (const closing of ['nothing', 'private', 'deleted', 'taken away and back'] as const) {
    const id = closing.split(' ')[0]
    const [shut, open, doc] = [`SHUT-${id}`, `OPEN-${id}`, `doc-${id}`]
    await s.sync(browser, [
      { mutationId: `${id}-1`, collection: 'issues', id: shut, op: 'put', data: { title: 'Pay', importedPrivate: true, project: 'p-1' } },
      { mutationId: `${id}-2`, collection: 'issues', id: open, op: 'put', data: { title: 'Lease', document: doc } },
    ])
    await s.newDocument(browser, doc, { title: 'Pay list', issue: shut, ...(deck ? { kind: 'deck', body: [], slides: [{ id: 'one', layout: 'title', title: 'Nine', body: '', notes: '' }] } : { body: [p('x', 'Nine.')] }) })
    const kept = (await s.doc(browser.accountId, doc)).data
    let run = await s.runs.start(browser.accountId, { sessionId: `ses-${id}`, ...(own ? { documentId: doc } : { issueId: open }), agent: 'claude', message: 'Add ten', ...(tool && { tool }) })
    if (again) {
      const first = await runner.claim()
      await runner.end(first, again === 'done' ? { type: 'done', text: 'Done.', files: [] } : { type: 'failed', error: 'It broke.' })
      run = await s.runs.rerun(browser.accountId, run.id)
    }
    if (closing === 'private' || closing === 'deleted') await s.sync(browser, [{ mutationId: `${id}-3`, collection: 'issues', id: shut, op: 'patch', data: { project: null } }])
    if (closing === 'deleted') await s.sync(browser, [{ mutationId: `${id}-4`, collection: 'issues', id: shut, op: 'delete' }])
    if (closing === 'taken away and back') await s.sync(browser, [{ mutationId: `${id}-5`, collection: 'documents', id: doc, op: 'delete' }])
    const spec = await runner.claim()
    if (closing === 'taken away and back') await s.sync(browser, [{ mutationId: `${id}-6`, collection: 'documents', id: doc, op: 'put', data: kept }])
    const given = spec.inputs.some(input => input.path === name) ? await runner.input(spec, name) : null
    const result = deck
      ? JSON.stringify({ slides: [...(given ? (JSON.parse(given) as { slides: object[] }).slides : []), { layout: 'section', title: 'Ten' }] })
      : `${given ?? '# New\n'}\nTen.\n`
    await runner.finish(spec, { [name]: result })
    const now = JSON.stringify((await s.doc(browser.accountId, doc)).data)
    assert.match(now, /Nine/, closing)
    assert.equal(now.includes('Ten'), lands, closing)
    assert.equal(JSON.stringify((await s.doc(browser.accountId, `doc-${run.id}`)).data).includes('Ten'), !lands, closing)
  }
})

test('a document that was gone when its work was asked for is not written over when it is back before the work ends', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Pay list', body: [p('x', 'Nine.')] })
  const start = { sessionId: 'ses-1', documentId: 'doc-1', agent: 'claude' as const, message: 'Add ten' }
  await s.runs.start(browser.accountId, start)
  const first = await runner.claim()
  await runner.finish(first, { 'report.md': `${await runner.input(first, 'report.md')}\nTen.\n` })
  const { data } = await s.doc(browser.accountId, 'doc-1')
  await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'doc-1', op: 'delete' }])
  await s.runs.start(browser.accountId, start)
  const spec = await runner.claim()
  await s.sync(browser, [{ mutationId: 'back', collection: 'documents', id: 'doc-1', op: 'put', data }])
  assert.equal(spec.inputs.some(input => input.path === 'report.md'), false)
  await runner.finish(spec, { 'report.md': '# New\n\nEleven.\n' })
  assert.match(JSON.stringify((await s.doc(browser.accountId, 'doc-1')).data), /Nine.*Ten/)
})

test('starting again hands over only the documents that may be read now', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const place = (project: string | null) => s.sync(browser, [{ mutationId: crypto.randomUUID(), collection: 'issues', id: 'SHUT-1', op: 'patch', data: { project } }])
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Pay', importedPrivate: true, project: 'p-1' } },
    { mutationId: 'i-2', collection: 'issues', id: 'OPEN-1', op: 'put', data: { title: 'Lease', document: 'doc-open' } },
  ])
  await s.newDocument(browser, 'doc-open', { title: 'Lease memo', issue: 'OPEN-1', body: [p('x', 'May.')] })
  await s.newDocument(browser, 'doc-shut', { title: 'Paylist', issue: 'SHUT-1', body: [p('x', 'Nine.')] })
  const start = { sessionId: 'ses-1', issueId: 'OPEN-1', agent: 'claude' as const, message: 'Compare them' }
  await s.runs.start(browser.accountId, start)
  await runner.finish(await runner.claim(), {})
  await s.runs.linkDocument(browser.accountId, 'ses-1', 'doc-shut')
  const mine = await s.files.put(browser.accountId, { name: 'mine.txt', body: Buffer.from('Mine'), source: 'upload' })
  let run = await s.runs.start(browser.accountId, { ...start, inputs: [{ path: 'mine.txt', fileId: mine.id }] })
  const handed = async () => {
    const spec = await runner.claim()
    await runner.finish(spec, {})
    return { spec, paths: spec.inputs.map(input => input.path).toSorted() }
  }
  const all = ['mine.txt', 'reference/Paylist.md', 'report.md']
  assert.deepEqual((await handed()).paths, all)
  run = await s.runs.rerun(browser.accountId, run.id)
  assert.deepEqual((await handed()).paths, all)
  await place(null)
  assert.equal((await s.runs.closedRuns(browser.accountId, [run.id])).size, 1, 'a file that was handed over counts as given')
  run = await s.runs.rerun(browser.accountId, run.id)
  const shut = await handed()
  assert.deepEqual(shut.paths, ['mine.txt', 'report.md'])
  assert.doesNotMatch(JSON.stringify(shut.spec), /Paylist|Nine/)
  assert.equal(await s.runs.closedRuns(browser.accountId, [run.id]).then(closed => closed.size), 0)
})

for (const ends of ['finishes', 'is lost']) test(`what work on a deleted private issue writes belongs to neither when it ${ends} after its number was given to another issue`, async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const issue = (op: 'put' | 'patch' | 'delete', data?: object) => s.sync(browser, [{ mutationId: crypto.randomUUID(), collection: 'issues', id: 'USED-1', op, ...(data && { data }) }])
  await issue('put', { title: 'Pay' })
  const run = await s.runs.start(browser.accountId, { sessionId: 'ses-1', issueId: 'USED-1', agent: 'claude', message: 'Write a memo' })
  const spec = await runner.claim()
  await issue('patch', { importedPrivate: true })
  await issue('delete')
  s.platform.clock.advance(1000)
  await issue('put', { title: 'Lunch' })
  if (ends === 'finishes') await runner.finish(spec, { 'report.md': '# Memo\n\nNine.\n' })
  else {
    await runner.upload(spec, { 'report.md': '# Memo\n\nNine.\n' }, true)
    s.platform.clock.advance(61_000)
    await s.runs.sweep()
    await s.platform.outbox.drain()
  }
  assert.match(JSON.stringify((await s.doc(browser.accountId, `doc-${run.id}`)).data), /Nine/)
  const { issue: place } = (await s.doc(browser.accountId, `doc-${run.id}`)).data
  assert.deepEqual([place, await s.isClosed(browser.accountId, `doc-${run.id}`)], [null, true])
  assert.equal((await s.records.issue(browser.accountId, 'USED-1'))?.document ?? null, null)
  assert.deepEqual((await s.activity(browser.accountId)).filter(a => a['run'] === run.id && a['issue'] === 'USED-1'), [])
  assert.deepEqual((await s.records.list(browser.accountId, 'inbox')).filter(({ data }) => data?.['run'] === run.id).map(({ data }) => data?.['issue'] ?? null), [null])
  await s.runs.start(browser.accountId, { sessionId: 'ses-2', issueId: 'USED-1', agent: 'claude', message: 'Write a menu' })
  assert.doesNotMatch(JSON.stringify(await runner.claim()), /Nine|# Memo|doc-run/)
})

test('a document made for a private issue is not among the other documents, also after that issue is deleted', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const issue = (id: string, op: 'put' | 'delete') => s.sync(browser, [{ mutationId: `${op}-${id}`, collection: 'issues', id, op, ...(op === 'put' && { data: { title: 'Lương', importedPrivate: true, project: null } }) }])
  await issue('SHUT-1', 'put')
  await issue('GONE-1', 'put')
  await s.newDocument(browser, 'doc-main', { title: 'Báo cáo chính', body: BODY })
  await s.newDocument(browser, 'doc-open', { title: 'Thư', body: BODY })
  await s.newDocument(browser, 'doc-shut', { title: 'Lương 1', body: BODY, issue: 'SHUT-1' })
  await s.newDocument(browser, 'doc-gone', { title: 'Lương 2', body: BODY, issue: 'GONE-1' })
  await issue('GONE-1', 'delete')
  await s.sync(browser, [{ mutationId: 'ses-ref', collection: 'agentSessions', id: 'ses-ref', op: 'put', data: { title: 'Tham khảo', document: 'doc-open' } }])
  for (const id of ['doc-open', 'doc-shut', 'doc-gone']) await s.runs.linkDocument(browser.accountId, 'ses-ref', id)
  await startWork(s, browser, { sessionId: 'ses-ref', documentId: 'doc-main', message: 'Tóm tắt' })
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['report.md', 'reference/Thư.md'])
  assert.doesNotMatch(spec.prompt, /Lương/)
})

test('slides that are asked for beside slides of a private issue are made as new ones', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'put-SHUT-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Lương', importedPrivate: true, project: null } }])
  await s.newDocument(browser, 'doc-main', { title: 'Báo cáo chính', body: BODY })
  await s.newDocument(browser, 'deck-shut', { kind: 'deck', title: 'Lương 1', body: [], slides: SLIDES, issue: 'SHUT-1' })
  await s.sync(browser, [{ mutationId: 'ses-ref', collection: 'agentSessions', id: 'ses-ref', op: 'put', data: { title: 'Tham khảo', document: 'deck-shut' } }])
  const run = await startWork(s, browser, { sessionId: 'ses-ref', documentId: 'doc-main', message: 'Làm slide' })
  const spec = await runner.claim()
  assert.doesNotMatch(spec.prompt, /Lương/)
  await runner.finish(spec, { 'deck.json': DECK_JSON })
  assert.equal((await s.doc(browser.accountId, `deck-${run.id}`)).data['kind'], 'deck')
})

test('other documents of the work item go to reference/ under safe distinct names, most recent first and at most five, and the rules say when some were left out', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-main', { title: 'Báo cáo chính', body: BODY })
  const titles = ['Ghi chú', '../Ghi chú', 'Ghi chú', 'Kế hoạch: quý 2?', 'Thư', 'Biên bản']
  for (const [i, title] of titles.entries()) await s.newDocument(browser, `doc-ref-${i}`, { title, body: [p(`r${i}`, `Nội dung ${i}.`)] })
  await s.newDocument(browser, 'doc-gone', { title: 'Đã xoá', body: BODY })
  await s.sync(browser, [{ mutationId: 'ses-ref', collection: 'agentSessions', id: 'ses-ref', op: 'put', data: { title: 'Tham khảo', document: 'doc-ref-0' } }])
  assert.deepEqual((await s.runs.session(browser.accountId, 'ses-ref'))?.documentIds, ['doc-ref-0'])
  for (const id of ['doc-ref-0', 'doc-gone', 'doc-ref-1', 'doc-ref-2', 'doc-ref-3', 'doc-ref-4', 'doc-ref-5']) await s.runs.linkDocument(browser.accountId, 'ses-ref', id)
  await s.runs.linkDocument(browser.accountId, 'ses-ref', 'doc-ref-0')
  assert.deepEqual((await sessionOf(s, browser.accountId, 'ses-ref'))['documents'], ['doc-ref-0', 'doc-gone', 'doc-ref-1', 'doc-ref-2', 'doc-ref-3', 'doc-ref-4', 'doc-ref-5'])
  const [refused] = await s.sync(browser, [{ mutationId: 'ses-ref-2', collection: 'agentSessions', id: 'ses-ref', op: 'patch', data: { documents: [] } }])
  assert.equal(refused?.status, 'refused')
  await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'doc-gone', op: 'delete' }])
  await s.runs.linkDocument(browser.accountId, 'ses-ref', 'doc-ref-5', { live: async id => id !== 'doc-gone' })
  assert.deepEqual((await sessionOf(s, browser.accountId, 'ses-ref'))['documents'], ['doc-ref-0', 'doc-ref-1', 'doc-ref-2', 'doc-ref-3', 'doc-ref-4', 'doc-ref-5'])

  await startWork(s, browser, { sessionId: 'ses-ref', documentId: 'doc-main', message: 'Tóm tắt' })
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['report.md', 'reference/Biên bản.md', 'reference/Thư.md', 'reference/Kế hoạch quý 2.md', 'reference/Ghi chú.md', 'reference/Ghi chú (2).md'])
  assert.equal(await runner.input(spec, 'reference/Biên bản.md'), 'Nội dung 5.\n')
  assert.match(headOf(spec), /\n1 older document of this work item was left out of reference\/ to keep the folder small\.\n/)
  assert.match(headOf(spec), /This work item has no deck yet\./)
})

test('a finished run says it is still saving its results until its document is made and linked, so no screen shows it done with nothing to open', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const run = await startWork(s, browser, { sessionId: 'ses-saving', title: 'Báo cáo', message: 'Viết báo cáo' })
  const summary = async () => ((await sessionOf(s, browser.accountId, 'ses-saving'))['runs'] as Array<Record<string, unknown>>).find(r => r['id'] === run.id)
  const record = async () => (await s.records.get<string>(browser.accountId, 'agentRuns', run.id))?.data ?? {}
  await runner.finish(await runner.claim(), { 'report.md': '# Báo cáo\n\nNội dung.\n' }, false)
  assert.deepEqual([(await record())['state'], (await record())['saving'], (await summary())?.['saving']], ['done', true, true])
  assert.equal((await s.runs.get(browser.accountId, run.id))?.saving, true)
  assert.equal((await sessionOf(s, browser.accountId, 'ses-saving'))['document'], null)

  await s.platform.outbox.drain()
  assert.equal((await sessionOf(s, browser.accountId, 'ses-saving'))['document'], `doc-${run.id}`)
  assert.deepEqual([(await record())['saving'], 'saving' in ((await summary()) ?? {})], [false, false])

  const plain = await startWork(s, browser, { sessionId: 'ses-plain-answer', title: 'Hỏi', message: 'Trả lời ngắn' })
  const spec = await runner.claim()
  await runner.finish(spec, {}, false)
  assert.equal((await s.runs.get(browser.accountId, plain.id))?.saving, false)
})

test('a run whose results are never confirmed stops saying it is saving after five minutes', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const run = await startWork(s, browser, { sessionId: 'ses-stuck', title: 'Báo cáo', message: 'Viết báo cáo' })
  await runner.finish(await runner.claim(), { 'notes.txt': 'x' }, false)
  assert.equal((await s.runs.get(browser.accountId, run.id))?.saving, true)
  s.platform.clock.advance(5 * 60_000 - 1000)
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  assert.equal((await s.runs.get(browser.accountId, run.id))?.saving, true)
  s.platform.clock.advance(2000)
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  assert.equal((await s.runs.get(browser.accountId, run.id))?.saving, false)
})

const keptShape = (v: { n?: unknown; reason?: unknown; kept?: unknown }) => [v.n, v.reason, v.kept]

test('every version summary says whether someone chose to keep it, in the save result, the list and the synced record', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-k', { title: 'Báo cáo', body: BODY })
  const synced = async (n: number) => (await s.records.get(browser.accountId, VERSIONS_COLLECTION, versionRecordId('doc-k', n)))?.data ?? {}

  const auto = await s.save(browser, 'doc-k', { requestId: 'k-auto', baseRev: 1, body: TAB_A })
  s.platform.clock.advance(60_000)
  const chosen = await s.save(browser, 'doc-k', { requestId: 'k-click', baseRev: 2, body: TAB_B, newVersion: true })
  assert.deepEqual(keptShape(auto.version), [2, 'saved', false])
  assert.deepEqual(keptShape(chosen.version), [3, 'saved', true])
  const listed = await s.versions(browser, 'doc-k')
  assert.deepEqual(listed.map(keptShape), [[3, 'saved', true], [2, 'saved', false], [1, 'saved', false]])
  assert.deepEqual(keptShape(await s.version(browser, 'doc-k', 3)), [3, 'saved', true])
  assert.deepEqual(keptShape(await synced(2)), [2, 'saved', false])
  assert.deepEqual(keptShape(await synced(3)), [3, 'saved', true])
})

test('Save version on an autosave that already holds every edit keeps that version and the synced record says so at once', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-m', { title: 'Báo cáo', body: BODY })
  const auto = await s.save(browser, 'doc-m', { requestId: 'm-auto', baseRev: 1, body: TAB_A })
  assert.deepEqual([auto.version.n, auto.version.kept], [2, false])
  const unkept = await s.records.get(browser.accountId, VERSIONS_COLLECTION, versionRecordId('doc-m', 2))
  assert.equal(unkept?.data?.['kept'], false)

  s.platform.clock.advance(60_000)
  const chosen = await s.save(browser, 'doc-m', { requestId: 'm-click', baseRev: 2, body: TAB_A, newVersion: true })
  assert.deepEqual([chosen.status, chosen.rev, chosen.version.n, chosen.version.reason, chosen.version.kept], ['saved', 2, 2, 'saved', true])
  const nowKept = await s.records.get(browser.accountId, VERSIONS_COLLECTION, versionRecordId('doc-m', 2))
  assert.deepEqual([nowKept?.data?.['n'], nowKept?.data?.['reason'], nowKept?.data?.['kept']], [2, 'saved', true])
  assert.deepEqual((await s.versions(browser, 'doc-m')).map(v => [v.n, v.kept]), [[2, true], [1, false]])
  assert.equal((await s.doc(browser.accountId, 'doc-m')).rev, 2)
})

test('a person can save a chart that has no data yet, and the deck keeps it', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'deck-empty', { kind: 'deck', title: 'Slide', slides: SLIDES })
  const empty = { id: 's2', layout: 'chart', title: 'Doanh thu', body: '', notes: '', source: '', chart: { label: '', unit: '', series: [] } }
  const saved = await s.save(browser, 'deck-empty', { requestId: 'empty-chart', baseRev: 1, slides: [...SLIDES, empty] })
  assert.equal(saved.status, 'saved')
  assert.deepEqual((await s.doc(browser.accountId, 'deck-empty')).data['slides'], [...SLIDES, empty])
})

test('Legan can edit a deck that holds a person’s empty chart, but cannot hand back a new or changed empty chart', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const empty = { id: 's2', layout: 'chart', title: 'Doanh thu', body: '', notes: '', source: '', chart: { label: 'Doanh thu', unit: 'tỷ', series: [] } }
  await s.newDocument(browser, 'deck-empty', { kind: 'deck', title: 'Kế hoạch', body: [], slides: [...SLIDES, empty] })

  await s.ask(browser, 'deck-empty')
  const kept = await runner.claim()
  const given = JSON.parse(await runner.input(kept, 'deck.json')) as { slides: unknown[] }
  await runner.finish(kept, { 'deck.json': JSON.stringify({ slides: [...given.slides, { layout: 'section', title: 'Phần mới' }] }) })
  const now = await s.doc(browser.accountId, 'deck-empty')
  assert.equal(now.data['updatedBy'], 'legan')
  assert.deepEqual((now.data['slides'] as Array<{ id: string }>).slice(0, 2), [...SLIDES, empty])

  for (const slides of [
    [...SLIDES, empty, { layout: 'chart', title: 'Mới', chart: { label: 'x', unit: '', series: [] } }],
    [...SLIDES, { ...empty, chart: { label: 'Lợi nhuận', unit: 'tỷ', series: [] } }],
  ]) {
    const rev = (await s.doc(browser.accountId, 'deck-empty')).rev
    await s.ask(browser, 'deck-empty')
    await runner.finish(await runner.claim(), { 'deck.json': JSON.stringify({ slides }) })
    assert.equal((await s.doc(browser.accountId, 'deck-empty')).rev, rev)
  }
})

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

const REPORT = { 'report.md': '# Memo\n\nText of the memo.\n' }

async function outsideSetup() {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const { accountId } = browser
  const runner = s.runner(await s.pair(accountId))
  const issue = async (id: string, more: Record<string, unknown> = {}) =>
    assert.equal((await s.sync(browser, [{ mutationId: `m-${id}-${Math.random()}`, collection: 'issues', id, op: 'put', data: { title: `Work ${id}`, description: 'x', ...more } }]))[0]?.status, 'applied')
  const work = async (extra: Partial<Parameters<RunsHandle['start']>[1]>, result: Record<string, string> = REPORT) => {
    const run = await s.runs.start(accountId, { sessionId: `ses-${Math.random()}`, agent: 'claude', message: 'Write a memo', ...extra })
    const spec = await runner.claim()
    await runner.finish(spec, result)
    return { run, spec }
  }
  const markOf = async (id: string) => (await s.doc(accountId, id)).data['outside']
  const nameWorkspace = async () => assert.equal((await s.call(browser, 'POST', '/api/auth/workspace', { name: `Corner Bakery ${accountId.replace(/[^a-z0-9]/gi, '').slice(-12)}` })).status, 201)
  return { ...s, browser, accountId, runner, issue, work, markOf, nameWorkspace }
}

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
  await s.runs.start(s.accountId, { sessionId: 'ses-1', agent: 'claude', message: 'Change it', issueId: 'MKT-1', documentId: 'doc-1' })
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

const fileOf = ({ spec }: { spec: RunSpec }) => {
  const input = spec.inputs.find(i => i.path === 'report.md')
  assert.ok(input)
  return input.fileId
}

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

async function beforeTexts() {
  const s = await outsideSetup()
  const { db } = s.platform
  const wrote = async (extra: Parameters<typeof s.work>[0], text = 'Text of the memo.') => {
    s.platform.clock.advance(60_000)
    return (await s.work(extra, { 'report.md': `# Memo\n\n${text}\n` })).run
  }
  const stranger = new Set<string>()
  const given = new Map<string, RunFile[]>()
  const withoutNames: Parameters<typeof judgeOf>[3] = {
    async wroteOutside(accountId, runId, { held } = {}) {
      const run = await s.runs.get(accountId, runId)
      if (!run || !held || stranger.has(runId)) return true
      const inputs = await held.named(runId, given.get(runId) ?? run.inputs.map(({ fileId, path }) => ({ fileId, path })))
      const clean = await Promise.all(inputs.map(file => file.document && held.clean(file.document)))
      return !clean.every(Boolean)
    },
  }
  const judgeAgain = async () => {
    await db.query(readFileSync(new URL('./migrations/010_judge_again.sql', import.meta.url), 'utf8'))
    await createJudging(s.platform, s.records, judgeOf(s.platform, s.records, s.files, withoutNames)).judgeAll()
  }
  const before = async () => {
    await db.query('update documents_versions set outside = true where run_id is not null')
    const ids = (await s.records.list<string>(s.accountId, 'documents')).map(doc => doc.id)
    await db.tx(tx => s.records.markInPlace(tx, s.accountId, 'documents', ids))
  }
  const state = async () => ({
    docs: Object.fromEntries((await s.records.list<string>(s.accountId, 'documents')).map(doc => [doc.id, { rev: doc.rev, outside: doc.data?.['outside'] === true }])),
    versions: (await db.query<{ outside: boolean | null }>('select outside from documents_versions where account_id = $1 and run_id is not null order by document_id, n', [s.accountId])).rows.map(row => row.outside),
  })
  const own = (id: string, more: Record<string, unknown> = {}) => s.newDocument(s.browser, id, { title: 'Mine', body: BODY, ...more })
  return { ...s, db, own, wrote, stranger, given, before, judgeAgain, state }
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

const started: ChildProcess[] = []
subscribe('child_process', message => started.push((message as { process: ChildProcess }).process))
const converters = () => started.filter(each => each.spawnargs?.some(arg => /\/convert-process\.(?:ts|built\.js)$/.test(arg)))
const converting = () => converters().filter(each => each.exitCode === null && each.signalCode === null)

async function whileLimited<T>(limits: Partial<typeof CONVERT_LIMITS>, work: () => Promise<T>): Promise<T> {
  const before = { ...CONVERT_LIMITS }
  await Promise.all(converting().map(each => new Promise(done => {
    each.once('exit', done)
    each.kill('SIGKILL')
  })))
  Object.assign(CONVERT_LIMITS, limits)
  try {
    return await work()
  } finally {
    Object.assign(CONVERT_LIMITS, before)
  }
}

const whileTaken = async <T>(work: () => Promise<T>): Promise<T> => {
  const gate = Promise.withResolvers<void>()
  const held = Array.from({ length: CONVERT_LIMITS.concurrent }, () => inTurn(() => gate.promise, { line: 'downloads', account: 'held' }))
  try {
    return await work()
  } finally {
    gate.resolve()
    await Promise.all(held)
  }
}

const TOO_LARGE = { replyBytes: 10 }
const TOO_SLOW = { ms: 1 }
const NOT_STARTING = { dataMb: 1 }
const isLinux = process.platform === 'linux'

async function oneDocument() {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  const download = async ({ as = '', ...init }: RequestInit & { as?: '' | '?format=pdf' } = {}): Promise<Response> => s.app.request(`/api/documents/doc-1/export${as}`, { headers: browser.headers, ...init })
  return { ...s, browser, download }
}

for (const as of ['', '?format=pdf'] as const) {
  const kind = as ? 'PDF' : 'Word'

  test(`a ${kind} download that cannot be made says why, and the same document comes out once it can`, async () => {
    const s = await oneDocument()
    for (const [limits, status, code] of [[TOO_LARGE, 422, 'document_too_large'], [TOO_SLOW, 422, 'document_too_slow'], ...(isLinux ? [[NOT_STARTING, 503, 'file_not_made'] as const] : [])] as const) {
      const res = await whileLimited(limits, () => s.download({ as }))
      assert.equal(res.status, status)
      assert.equal(((await res.json()) as { error: { code: string } }).error.code, code)
    }
    assert.equal((await s.download({ as })).status, 200)
  })

  test(`a ${kind} download waits for a turn, with what the document holds when its turn comes`, async () => {
    const s = await oneDocument()
    let waiting: Promise<Response> | undefined
    await whileTaken(async () => {
      waiting = s.download({ as })
      await sleep(100)
      await s.save(s.browser, 'doc-1', { requestId: 'later', baseRev: 1, body: TAB_A })
    })
    const res = await waiting
    assert.equal(res?.status, 200)
    assert.match(await (as ? pdfText : everyPart)(new Uint8Array(await res.arrayBuffer())), /Tab A viết thêm/)
  })

  test(`a document deleted while its ${kind} download waits does not come out, and a download nobody waits for is dropped`, async () => {
    const s = await oneDocument()
    const page = new AbortController()
    let waiting: Promise<Response> | undefined
    await whileTaken(async () => {
      const left = s.download({ as, signal: page.signal })
      await sleep(100)
      page.abort()
      assert.notEqual((await left).status, 200)
      waiting = s.download({ as })
      await sleep(100)
      await s.sync(s.browser, [{ mutationId: 'gone', collection: 'documents', id: 'doc-1', op: 'delete' }])
    })
    assert.equal((await waiting)?.status, 404)
  })
}

const isBusy = (error: unknown) => error instanceof HttpError && error.code === 'files_busy' && error.status === 503

async function withMessageMs<T>(messageMs: number, work: () => Promise<T>): Promise<T> {
  const { messageMs: before, atStartMs } = CONVERT_TURNS
  Object.assign(CONVERT_TURNS, { messageMs, atStartMs: messageMs })
  try {
    return await work()
  } finally {
    Object.assign(CONVERT_TURNS, { messageMs: before, atStartMs })
  }
}

test('the files of one message wait for one time together, and a file after it is made when a converter is free', async () => {
  const s = await oneDocument()
  const file = (until: number) => s.documents.exportFor(s.browser.accountId, 'doc-1', null, until)
  await withMessageMs(400, async () => {
    const from = performance.now()
    const until = s.documents.messageDeadline()
    await whileTaken(async () => {
      await assert.rejects(file(until), isBusy)
      await assert.rejects(file(until), isBusy)
      const took = performance.now() - from
      assert.ok(took >= 390 && took < 750, `${Math.round(took)} ms`)
    })
    assert.equal((await file(until))?.fileName, 'Báo cáo.docx')
  })
})

async function finishedRun() {
  const s = await oneDocument()
  const runner = s.runner(await s.pair(s.browser.accountId))
  await runner.claim().catch(() => null)
  await s.sync(s.browser, [{ mutationId: 'issue-1', collection: 'issues', id: 'MKT-1', op: 'put', data: { title: 'Thuê nhà', status: 'todo', team: 'mkt' } }])
  await s.ask(s.browser, 'doc-1', { issueId: 'MKT-1' })
  const spec = await runner.claim()
  const uploaded = await runner.upload(spec, { 'report.md': '# Báo cáo\n\nBản mới.\n' })
  const settle = async (times: number, afterMs: number) => {
    for (let time = 0; time < times; time++) {
      await s.platform.outbox.drain()
      s.platform.clock.advance(afterMs)
    }
  }
  const said = async () => (await s.activity(s.browser.accountId)).filter(entry => entry['text'] !== 'Xong.').map(entry => [entry['text'], (entry['attach'] as unknown[]).length])
  return { ...s, runId: spec.id, end: () => runner.end(spec, { type: 'done', text: 'Xong.', files: uploaded }, false), settle, said, body: async () => JSON.stringify((await s.doc(s.browser.accountId, 'doc-1')).data['body']) }
}

async function whileDownloading<T>(work: () => Promise<T>): Promise<T> {
  const over = new AbortController()
  const readers = ['a', 'b', 'c'].flatMap(account => Array.from({ length: 5 }, async () => {
    while (!over.signal.aborted) await inTurn(() => sleep(120), { line: 'downloads', account })
  }))
  try {
    return await work()
  } finally {
    over.abort()
    await Promise.all(readers)
  }
}

test('while downloads of three accounts never stop, a result, a file for a channel and a start each get their turn in a short time', async () => {
  const s = await finishedRun()
  await withMessageMs(500, () => whileDownloading(async () => {
    await s.end()
    await s.settle(1, 5_000)
    assert.match(await s.body(), /Bản mới/)
    for (let time = 0; time < 3; time++) assert.equal((await s.documents.exportFor(s.browser.accountId, 'doc-1'))?.fileName, 'Báo cáo.docx')
    assert.equal((await s.call(s.browser, 'POST', '/api/documents/doc-1/ask', { requestId: 'ask-more', sessionId: 'ses-more', message: 'Viết thêm.', agent: 'claude' })).status, 200)
  }))
})

test('one account fills its places in the line of downloads, another still gets in line, and a cancelled download leaves its place', async () => {
  const s = await oneDocument()
  const other = await testSignIn(s.app, s.platform, 'binh@khachhang.vn')
  await s.newDocument(other, 'doc-9', { title: 'Khác', body: BODY })
  const waiting: Promise<Response>[] = []
  await whileTaken(async () => {
    const page = new AbortController()
    const left = s.download({ signal: page.signal })
    waiting.push(...Array.from({ length: 4 }, () => s.download()))
    await sleep(300)
    const sixth = await s.download()
    assert.deepEqual([sixth.status, ((await sixth.json()) as { error: { code: string } }).error.code], [503, 'files_busy'])
    waiting.push((async () => s.app.request('/api/documents/doc-9/export', { headers: other.headers }))())
    page.abort()
    await left
    waiting.push(s.download())
    await sleep(300)
    assert.equal((await s.download()).status, 503)
  })
  assert.deepEqual((await Promise.all(waiting)).map(({ status }) => status), Array.from({ length: 6 }, () => 200))
})

test('the texts Legan reads and writes for Factory and a chat count as places of their account', async () => {
  const s = await oneDocument()
  const body = [{ type: 'p' as const, id: 'b1', text: 'One' }]
  const other = await testSignIn(s.app, s.platform, 'binh@khachhang.vn')
  const waiting: Promise<unknown>[] = []
  await whileTaken(async () => {
    waiting.push(...Array.from({ length: 3 }, () => s.documents.markdown(s.browser.accountId, [body])), ...Array.from({ length: 2 }, () => s.documents.blocks(s.browser.accountId, 'One', [])))
    await assert.rejects(s.documents.markdown(s.browser.accountId, [body]), { status: 503, code: 'document_not_ready' })
    assert.deepEqual(await s.documents.blocks(s.browser.accountId, 'One', []), { ok: false, problems: ['Legan could not read the text just now. Try again.'] })
    waiting.push(s.documents.markdown(other.accountId, [body]))
  })
  assert.equal((await Promise.all(waiting)).length, 6)
})

test('an old version of a long conversation is restored with one place in line, and a restore without a place asks to try again', async () => {
  const s = await outsideSetup()
  await s.newDocument(s.browser, 'doc-1', { title: 'Mine', body: BODY })
  const given = fileOf(await s.work({ documentId: 'doc-1' }, {}))
  for (let n = 0; n < 8; n++) {
    s.platform.clock.advance(60_000)
    await s.work({ sessionId: 'ses-1', documentId: 'doc-1', inputs: [{ fileId: given, path: 'reference/report.md' }] }, { 'report.md': `# Memo\n\nText ${n}.\n` })
  }
  await s.platform.db.query('update documents_versions set outside = null where run_id is not null')
  const last = (await s.versions(s.browser, 'doc-1')).find(version => version.run)
  assert.ok(last)
  const restore = async (requestId: string) => s.call(s.browser, 'POST', `/api/documents/doc-1/versions/${last.n}/restore`, { requestId })
  const waiting: Promise<unknown>[] = []
  await whileTaken(async () => {
    waiting.push(restore('restore-1').then(({ status }) => status))
    await sleep(300)
    waiting.push(...Array.from({ length: 4 }, () => inTurn(async () => 200, { line: 'downloads', account: s.accountId })))
    const refused = await restore('restore-2')
    assert.deepEqual([refused.status, ((await refused.json()) as { error: { code: string } }).error.code], [503, 'document_not_ready'])
  })
  assert.deepEqual(await Promise.all(waiting), [200, 200, 200, 200, 200])
})

test('a result that finds no free converter is read a little later, and becomes the document', async () => {
  const s = await finishedRun()
  const before = await s.body()
  await withMessageMs(50, () => whileTaken(async () => {
    await s.end()
    await s.settle(5, 5_000)
    assert.equal(await s.body(), before)
  }))
  await s.settle(1, 5_000)
  assert.match(await s.body(), /Bản mới/)
})

test('a result that stays unread leaves the document as it is and ends after a few tries', { skip: !isLinux }, async () => {
  const s = await finishedRun()
  const before = await s.body()
  await whileLimited(NOT_STARTING, async () => {
    await s.end()
    await s.settle(3, 60_000)
    assert.deepEqual(await s.said(), [])
    await s.settle(1, 60_000)
  })
  assert.equal(await s.body(), before)
  const said = await s.said()
  assert.deepEqual(said, [['Legan’s changes to “Báo cáo” were not applied, because Legan could not read report.md just now. The file is attached.', 1]])
  await s.settle(2, 60_000)
  assert.deepEqual([await s.body(), await s.said()], [before, said])
})

test('every file that becomes a document counts as one to convert, and so does a message that does not say', async () => {
  const s = await finishedRun()
  const { needsConverter } = s.documents
  assert.deepEqual([needsConverter({}), needsConverter({ converts: true }), needsConverter({ converts: false })], [['converter'], ['converter'], []])
  await s.end()
  const told = (await outboxMessages(s.platform)).find(({ topic }) => topic === 'runs.settled.documents')?.payload as { converts?: boolean }
  assert.equal(told.converts, true)
  assert.deepEqual(Object.values(FILE_FOR).toSorted(), ['deck.json', 'report.md'])
})

test('a work item hands over text while it or its conversation holds a document, not for slides or without one', async () => {
  const s = await oneDocument()
  const { accountId } = s.browser
  const issue = (id: string, document?: string) => s.sync(s.browser, [{ mutationId: `issue-${id}`, collection: 'issues', id, op: 'put', data: { title: id, status: 'todo', team: 'mkt', ...(document && { document }) } }])
  await issue('MKT-1')
  await issue('MKT-2', 'doc-1')
  await s.newDocument(s.browser, 'deck-1', { kind: 'deck', title: 'Slide', slides: SLIDES })
  await issue('MKT-3', 'deck-1')
  assert.equal(await s.documents.handsText(accountId, 'MKT-1', 'ses-none'), false)
  assert.equal(await s.documents.handsText(accountId, 'MKT-2', 'ses-none'), true)
  assert.equal(await s.documents.handsText(accountId, 'MKT-3', 'ses-none'), false)
})

test('a result that never finds a free converter is given up after 40 tries, and the document stays as it is', async () => {
  const s = await finishedRun()
  const before = await s.body()
  await withMessageMs(20, () => whileTaken(async () => {
    await s.end()
    await s.settle(39, 5_000)
    assert.deepEqual(await s.said(), [])
    await s.settle(1, 5_000)
  }))
  assert.equal(await s.body(), before)
  assert.deepEqual(await s.said(), [['Legan’s changes to “Báo cáo” were not applied, because Legan could not read report.md just now. The file is attached.', 1]])
})

test('how often a result was tried is told only to the account of its run, until the result is taken', async () => {
  const s = await finishedRun()
  const other = await testSignIn(s.app, s.platform, 'binh@khachhang.vn')
  await withMessageMs(20, () => whileTaken(async () => {
    await s.end()
    await s.settle(1, 5_000)
  }))
  assert.deepEqual(await s.documents.resultTries(s.browser.accountId, s.runId), { failures: 0, waits: 1 })
  assert.equal(await s.documents.resultTries(other.accountId, s.runId), null)
  await s.settle(1, 5_000)
  assert.equal(await s.documents.resultTries(s.browser.accountId, s.runId), null)
})

test('a result that waited for its turn before still gets all its tries when the converter ends', { skip: !isLinux }, async () => {
  const s = await finishedRun()
  await withMessageMs(50, () => whileTaken(async () => {
    await s.end()
    await s.settle(6, 5_000)
  }))
  await whileLimited(NOT_STARTING, async () => {
    await s.settle(3, 60_000)
    assert.deepEqual(await s.said(), [])
  })
  await s.settle(1, 60_000)
  assert.match(await s.body(), /Bản mới/)
})

test('work on a document that cannot be handed over does not start, and says why', async () => {
  const s = await oneDocument()
  await s.pair(s.browser.accountId)
  const ask = () => s.call(s.browser, 'POST', '/api/documents/doc-1/ask', { requestId: `ask-${Math.random().toString(36).slice(2, 8)}`, sessionId: 'ses-1', message: 'Viết thêm.', agent: 'claude' })
  for (const [limits, status, code] of [[TOO_LARGE, 422, 'document_over_limit'], ...(isLinux ? [[NOT_STARTING, 503, 'document_not_ready'] as const] : [])] as const) {
    const res = await whileLimited(limits, ask)
    assert.equal(res.status, status)
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, code)
  }
  assert.equal((await ask()).status, 200)
})

test('old work stays unjudged and keeps its mark while the texts cannot be compared, and is judged once they can', async () => {
  const s = await beforeTexts()
  await s.own('doc-1')
  await s.wrote({ documentId: 'doc-1' })
  await s.before()
  const { docs } = await s.state()
  await whileLimited(TOO_LARGE, s.judgeAgain)
  assert.deepEqual(await s.state(), { docs, versions: [null] })
  await s.judgeAgain()
  assert.deepEqual((await s.state()).versions, [false])
})

test('a companion document that cannot be handed over is left out and counted, and the work starts', async () => {
  const s = await oneDocument()
  const runner = s.runner(await s.pair(s.browser.accountId))
  for (const [id, text] of [['doc-2', 'Ngắn.'], ['doc-3', 'dài '.repeat(1_000)]] as const) await s.newDocument(s.browser, id, { title: id, body: [p('x', text)] })
  await s.sync(s.browser, [{ mutationId: 'ses-1', collection: 'agentSessions', id: 'ses-1', op: 'put', data: { title: 'Tham khảo', document: 'doc-2' } }])
  await s.runs.linkDocument(s.browser.accountId, 'ses-1', 'doc-3')
  await whileLimited({ replyBytes: 2_000 }, () => startWork(s, s.browser, { sessionId: 'ses-1', documentId: 'doc-1', message: 'Tóm tắt' }))
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(input => input.path), ['report.md', 'reference/doc-2.md'])
  assert.match(headOf(spec), /1 older document of this work item was left out/)
})

test('two companion documents that cannot be handed over end the search for more, all are counted, and the work starts', async () => {
  const s = await oneDocument()
  const runner = s.runner(await s.pair(s.browser.accountId))
  const ids = ['doc-2', 'doc-3', 'doc-4', 'doc-5']
  for (const id of ids) await s.newDocument(s.browser, id, { title: id, body: [p('x', 'dài '.repeat(1_000))] })
  await s.sync(s.browser, [{ mutationId: 'ses-1', collection: 'agentSessions', id: 'ses-1', op: 'put', data: { title: 'Tham khảo', document: 'doc-2' } }])
  for (const id of ids.slice(1)) await s.runs.linkDocument(s.browser.accountId, 'ses-1', id)
  const before = converters().length
  await whileLimited({ replyBytes: 2_000 }, () => startWork(s, s.browser, { sessionId: 'ses-1', documentId: 'doc-1', message: 'Tóm tắt' }))
  assert.equal(converters().length - before, 3, 'the report of the work, two tries and no more')
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(input => input.path), ['report.md'])
  assert.match(headOf(spec), /4 older documents of this work item were left out/)
})
