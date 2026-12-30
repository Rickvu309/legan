import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import { subscribe } from 'node:diagnostics_channel'
import { readFileSync } from 'node:fs'
import { afterEach } from 'node:test'
import JSZip from 'jszip'
import { type AccountId, type Module } from '../../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../../platform/testing/index.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { identity, testSignIn, type TestSignIn } from '../../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../../machines/index.ts'
import { runs, type RunFile, type RunsHandle, type RunView } from '../../runs/index.ts'
import { workspace, type MutationResult, type WorkspaceHandle } from '../../workspace/index.ts'
import { decks } from '../../decks/index.ts'
import { readPdf } from '../fixtures.testkit.ts'
import { documents, type DocumentsHandle } from '../index.ts'
import { createJudging, judgeOf } from '../outside.ts'
import type { SaveResult } from '../store.ts'
import { type DocumentVersion, type VersionSummary } from '../versions.ts'

const closers: Array<() => Promise<void>> = []
afterEach(() => Promise.all(closers.splice(0).map(close => close())))

export const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }

export const p = (id: string, text: string) => ({ type: 'p', id, text })
export const BODY = [{ type: 'h', level: 1, id: 'b1', text: 'Báo cáo thuê văn phòng' }, p('b2', 'Đoạn mở đầu.')]
export const TAB_A = [...BODY, p('b3', 'Tab A viết thêm.')]
export const TAB_B = [...BODY, p('b4', 'Tab B viết khác.')]
export const SLIDES = [{ id: 's1', layout: 'title', title: 'Kế hoạch quý 1', body: 'Nội bộ', notes: '', source: '' }]

export async function setup(options: { grokBuild?: 'open' } = {}, modules: readonly Module[] = []) {
  let h: { records: WorkspaceHandle; runs: RunsHandle; machines: MachinesHandle; documents: DocumentsHandle; files: FilesHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      h = { records: use(workspace), runs: use(runs), machines: use(machines), documents: use(documents), files: use(files) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, probe, ...modules], options)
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

  const pair = async (accountId: AccountId, person?: AccountId) => {
    const { code } = await handles.machines.createPairingCode(accountId, person)
    const res = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Laptop', os: 'Ubuntu 24.04' }) })
    assert.equal(res.status, 200)
    return ((await res.json()) as { token: string }).token
  }
  const runner = (token: string, accounts?: object[]) => {
    const auth = { authorization: `Bearer ${token}` }
    const poll = async (runnerVersion = LATEST_RUNNER_VERSION): Promise<RunnerCommand[]> => {
      const res = await app.request('/api/runner/poll', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ agents: [CLAUDE], running: [], version: runnerVersion, accounts }) })
      assert.equal(res.status, 200)
      return ((await res.json()) as { commands: RunnerCommand[] }).commands
    }
    const claim = async (runnerVersion = LATEST_RUNNER_VERSION): Promise<RunSpec> => {
      const commands = await poll(runnerVersion)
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
    return { poll, claim, input, upload, end, finish }
  }
  const ask = (browser: TestSignIn, id: string, body: Record<string, unknown> = {}) =>
    ok<{ run: RunView }>(browser, 'POST', `/api/documents/${id}/ask`, { requestId: `ask-${id}-${randomUUID()}`, sessionId: `ses-${randomUUID()}`, message: 'Viết thêm phần chi phí.', agent: 'claude', ...body })

  let deliveries = 0
  const redeliver = async (accountId: AccountId, run: RunView) => {
    const payload = { runId: run.id, accountId, sessionId: run.sessionId, state: 'done', issueId: run.issueId, documentId: run.documentId }
    await platform.db.tx(tx => platform.outbox.add(tx, 'runs.settled.documents', `${run.id}:again-${++deliveries}`, payload))
    return platform.outbox.drain()
  }

  return { isClosed, app, platform, ...handles, redeliver, call, ok, sync, doc, versions, version, save, newDocument, activity, pair, runner, ask }
}

export const everyPart = async (bytes: Uint8Array) => (await Promise.all(Object.values((await JSZip.loadAsync(bytes)).files).map(f => f.async('string')))).join('\n')

export const pdfText = async (bytes: Uint8Array) => (await readPdf(bytes)).text

export const startWork = (s: Awaited<ReturnType<typeof setup>>, browser: TestSignIn, body: Record<string, unknown>) =>
  s.ok<{ run: RunView }>(browser, 'POST', '/api/runs', { requestId: `work-${randomUUID()}`, agent: 'claude', issueId: null, documentId: null, ...body }).then(r => r.run)
export const sessionOf = async (s: Awaited<ReturnType<typeof setup>>, accountId: AccountId, id: string) => (await s.records.get<string>(accountId, 'agentSessions', id))?.data ?? {}
export const liveDocuments = async (s: Awaited<ReturnType<typeof setup>>, accountId: AccountId) => (await s.records.list(accountId, 'documents')).filter(r => !r.deleted).map(r => r.id).toSorted()

export const DECK_JSON = JSON.stringify({ slides: [{ layout: 'title', title: 'Thị trường quý 1' }, { layout: 'action', title: 'Giá thuê', body: 'Tăng 12%.' }] })
export const headOf = (spec: RunSpec) => spec.prompt.split('---')[0] ?? ''

export const REPORT = { 'report.md': '# Memo\n\nText of the memo.\n' }

export async function outsideSetup(accounts?: object[], modules: readonly Module[] = []) {
  const s = await setup({}, modules)
  const browser = await testSignIn(s.app, s.platform)
  const { accountId } = browser
  const runnerFor = async (person: AccountId) => s.runner(await s.pair(accountId, person), accounts)
  const runner = s.runner(await s.pair(accountId), accounts)
  const issue = async (id: string, more: Record<string, unknown> = {}) =>
    assert.equal((await s.sync(browser, [{ mutationId: `m-${id}-${randomUUID()}`, collection: 'issues', id, op: 'put', data: { title: `Work ${id}`, description: 'x', ...more } }]))[0]?.status, 'applied')
  const work = async (extra: Partial<Parameters<RunsHandle['start']>[1]>, result: Record<string, string> = REPORT) => {
    const run = await s.runs.start(accountId, { startedBy: accountId, sessionId: `ses-${randomUUID()}`, agent: 'claude', message: 'Write a memo', ...extra })
    const spec = await runner.claim()
    await runner.finish(spec, result)
    return { run, spec }
  }
  const markOf = async (id: string) => (await s.doc(accountId, id)).data['outside']
  const nameWorkspace = async () => assert.equal((await s.call(browser, 'POST', '/api/auth/workspace', { name: `Corner Bakery ${accountId.replace(/[^a-z0-9]/gi, '').slice(-12)}` })).status, 201)
  return { ...s, browser, accountId, runner, another: () => runnerFor(accountId), runnerFor, issue, work, markOf, nameWorkspace }
}

export const fileOf = ({ spec }: { spec: RunSpec }) => {
  const input = spec.inputs.find(i => i.path === 'report.md')
  assert.ok(input)
  return input.fileId
}

export async function beforeTexts() {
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
    await db.query(readFileSync(new URL('../migrations/010_judge_again.sql', import.meta.url), 'utf8'))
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

export const started: ChildProcess[] = []
subscribe('child_process', message => started.push((message as { process: ChildProcess }).process))
