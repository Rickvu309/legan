import assert from 'node:assert/strict'
import { after } from 'node:test'
import type { Module } from '../../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../../platform/testing/index.ts'
import { decks } from '../../decks/index.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../../machines/index.ts'
import { runs, type RunsHandle, type RunView } from '../../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { documents, type DocumentsHandle } from '../index.ts'

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }
const CODEX = { id: 'codex', name: 'Codex', version: '1.0.0', model: null }
const ACCOUNTS = [['claude', 'claude.ai', 'c'], ['codex', 'chatgpt', 'e']].map(([agent, method, mark = '']) => ({ agent, method, plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: mark.repeat(64), address: null, expiresAt: null }))

export type Painted = { rev: number; width: number; slides: { id: string; title: string; html: string }[] }
export type Tools = NonNullable<RunSpec['tools']>

export const toolsOf = (spec: RunSpec): Tools => {
  assert.ok(spec.tools, 'the run was given no deck tools')
  return spec.tools
}

export async function setup(engine: { on?: boolean; working?: number } = {}, others: readonly Module[] = []) {
  let h: { records: WorkspaceHandle; machines: MachinesHandle; runs: RunsHandle; documents: DocumentsHandle; files: FilesHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      h = { records: use(workspace), machines: use(machines), runs: use(runs), documents: use(documents), files: use(files) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, ...others, probe], { decks: engine })
  if (!h) throw new Error('the modules did not start')
  setPollHold(platform, 0)
  const handles = h
  const browser = await testSignIn(app, platform)
  const { code } = await handles.machines.createPairingCode(browser.accountId)
  const paired = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Laptop', os: 'Ubuntu 24.04' }) })
  const auth = { authorization: `Bearer ${((await paired.json()) as { token: string }).token}`, 'content-type': 'application/json' }

  const get = (path: string) => app.request(path, { headers: browser.headers })
  const post = async <T>(path: string, body: unknown): Promise<T> => {
    const res = await app.request(path, { method: 'POST', headers: browser.headers, body: JSON.stringify(body) })
    assert.equal(res.status, 200, await res.clone().text())
    return (await res.json()) as T
  }
  let asked = 0
  let newest: string | null = null
  const start = async (message: string, more: Record<string, unknown> = {}) => {
    const { run } = await post<{ run: RunView }>('/api/runs', { requestId: `ask-${++asked}`, sessionId: 'ses-deck', message, agent: 'claude', ...more })
    newest = run.id
    return run
  }
  const again = async (id: string) => {
    const { run } = await post<{ run: RunView }>(`/api/runs/${id}/rerun`, { requestId: `ask-${++asked}` })
    newest = run.id
    return run
  }
  const poll = async ({ version = LATEST_RUNNER_VERSION, agents = [CLAUDE, CODEX] }: { version?: string; agents?: unknown[] } = {}): Promise<RunnerCommand[]> => {
    const res = await app.request('/api/runner/poll', { method: 'POST', headers: auth, body: JSON.stringify({ agents, running: [], version, accounts: ACCOUNTS }) })
    assert.equal(res.status, 200)
    return ((await res.json()) as { commands: RunnerCommand[] }).commands
  }
  const claim = async (options?: Parameters<typeof poll>[0]): Promise<RunSpec> => {
    const given = (await poll(options)).flatMap(c => (c.type === 'run' ? [c.run] : []))
    const run = given.find(({ id }) => id === newest) ?? given[0]
    if (!run) throw new Error('nothing to claim')
    return run
  }
  const report = async (spec: RunSpec, event: Record<string, unknown>, { delivered = true } = {}) => {
    const res = await app.request(`/api/runner/runs/${spec.id}/events`, { method: 'POST', headers: auth, body: JSON.stringify({ leaseToken: spec.leaseToken, events: [{ seq: 1, ...event }] }) })
    assert.equal(res.status, 200, await res.clone().text())
    if (delivered) await platform.outbox.drain()
  }
  const finish = (spec: RunSpec) => report(spec, { type: 'done', text: 'Xong.', files: [] })
  const send = (token: string, name: string, args: Record<string, unknown>, headers: Record<string, string> = {}) =>
    app.request('/api/decks/tools', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    })
  const call = async (tools: Tools, name: string, args: Record<string, unknown> = {}) => {
    const res = await send(tools.token, name, args)
    const text = await res.text()
    assert.equal(res.status, 200, text)
    const reply = JSON.parse(text.startsWith('{') ? text : (/^data: (.*)$/m.exec(text)?.[1] ?? '{}')) as { result?: { isError?: boolean; content: { text?: string }[] } }
    assert.ok(reply.result && !reply.result.isError, text)
    return reply.result.content.map(c => c.text ?? '').join('\n')
  }
  const title = async (tools: Tools, text: string) => {
    const deck = /"deck":\s*"([^"]+)"/.exec(await call(tools, 'airdesign_get_app_state'))?.[1]
    return call(tools, 'airdesign_execute', { deck, script: `update({ target: "s:4", text: ${JSON.stringify(text)} })` })
  }
  const documentOf = async (runId: string) => (await handles.records.list(browser.accountId, 'documents')).find(d => d.id === `deck-${runId}`)
  const painted = async (path: string) => {
    const res = await get(path)
    assert.equal(res.status, 200, await res.clone().text())
    return (await res.json()) as Painted
  }
  return { ...handles, runnerAuth: auth.authorization, app, platform, browser, get, post, start, again, poll, claim, report, finish, send, call, title, documentOf, painted, close: () => platform.close() }
}

export const s = await setup()
after(() => s.close())

export const endedBeforeTake = async (run: RunView, error: string) => {
  assert.deepEqual(await s.poll(), [])
  await s.platform.outbox.drain()
  const result = await s.runs.get(s.browser.accountId, run.id)
  assert.deepEqual([result?.state, result?.error, result?.files], ['failed', error, []])
  assert.equal(await s.documentOf(run.id), undefined)
  assert.equal(await s.records.get(s.browser.accountId, 'documents', `doc-${run.id}`), null)
}

export const ended = async (spec: RunSpec) => s.report(spec, { type: 'stopped' })

export const issue = (id: string, title: string, description: string, document?: string) => s.records.mutate(s.browser.accountId, 'browser', [{ mutationId: `issue-${id}`, collection: 'issues', id, op: 'put', baseRev: 0, data: { title, description, ...(document && { document }), status: 'todo', priority: 'none', team: 'studio', creator: 'me', created: '2026-01-01', assignee: null, labels: [] } }])

export const writeAll = async (...changes: object[]) => assert.deepEqual((await s.records.mutate(s.browser.accountId, 'browser', changes.map((change, i) => ({ mutationId: `applied-${++edits}-${i}`, ...change })) as never)).map(({ status }) => status), changes.map(() => 'applied'))

export const twoSlides = async (sessionId: string): Promise<string> => {
  const made = await s.start('Make slides', { sessionId })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Nine')
  await s.call(toolsOf(spec), 'airdesign_execute', { deck: /"deck":\s*"([^"]+)"/.exec(await s.call(toolsOf(spec), 'airdesign_get_app_state'))?.[1], script: 'insert({ kind: "slide" })' })
  await s.finish(spec)
  return `deck-${made.id}`
}

export const titlesOf = async (deck: string) => (await s.painted(`/api/documents/${deck}/slides`)).slides.map(({ title }) => title)

export const SHUT = { op: 'patch', data: { importedPrivate: true } }

export const upload = async (spec: RunSpec, path: string, text: string, draft = true): Promise<string> => {
  const form = new FormData()
  for (const [name, value] of Object.entries({ leaseToken: spec.leaseToken, path, ...(draft && { draft: '1' }) })) form.set(name, value)
  form.set('file', new Blob([text]), 'result.md')
  const res = await s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: s.runnerAuth }, body: form })
  assert.equal(res.status, 200, await res.clone().text())
  return ((await res.json()) as { fileId: string }).fileId
}

export const note = (spec: RunSpec) => upload(spec, 'legan-check-deck.md', 'The deck is ready, but its check did not finish.\n')

export const deckIdOf = async (tools: Tools) => /"deck":\s*"([^"]+)"/.exec(await s.call(tools, 'airdesign_get_app_state'))?.[1]
export const divider = 'const d = insert({ kind: "slide" }); insert({ parent: d, kind: "text", textStyle: "title", text: "Phần hai", box: { x: 120, y: 400, w: 1600, h: 80 } })'
export const documentsIn = async (sessionId: string) => (await s.records.get(s.browser.accountId, 'agentSessions', sessionId))?.data?.['documents']

type Shown = { rev: number; slides: { title: string; texts?: { node: string; text: string; title?: boolean; over?: boolean }[]; charts?: { node: string; categories: string[]; series: { name: string; values: (number | null)[] }[] }[]; html: string }[] }
let edits = 0
export const edit = async (id: string, change: Record<string, unknown>, requestId = `edit-${++edits}`) => {
  const res = await s.app.request(`/api/documents/${id}/slides/edit`, { method: 'POST', headers: s.browser.headers, body: JSON.stringify({ requestId, edit: change }) })
  return { status: res.status, body: (await res.json()) as { status: string; deck: Shown; error?: { code: string; message: string } } }
}
export const slidesOf = async (id: string) => (await (await s.get(`/api/documents/${id}/slides`)).json()) as Shown

export const held = async (kind: 'slides' | 'text', id: string) => {
  const doc = kind === 'slides' ? await twoSlides(`ses-held-${id}`) : `doc-${id}`
  await writeAll(
    { op: 'put', collection: 'issues', id: `PAY-${id}`, data: { title: 'Salary' } },
    kind === 'slides'
      ? { op: 'patch', collection: 'documents', id: doc, data: { issue: `PAY-${id}` } }
      : { op: 'put', collection: 'documents', id: doc, data: { title: 'Pay list', issue: `PAY-${id}`, body: [{ id: 'x', type: 'p', text: 'Nine.' }] } },
    { op: 'put', collection: 'issues', id: `OPEN-${id}`, data: { title: 'Lunch', document: doc } },
  )
  const { data } = (await s.records.get(s.browser.accountId, 'documents', doc)) ?? {}
  const change = async (spec: RunSpec, { draft = false } = {}) => {
    if (kind === 'text') return [await upload(spec, 'report.md', 'Nine and ten.\n', draft)]
    await s.title(toolsOf(spec), 'Ten')
    if (draft) await note(spec)
    return []
  }
  const work = () => s.start('Change the slides', { sessionId: `ses-${id}`, issueId: `OPEN-${id}` })
  const talk = () => s.start('Change it', { sessionId: `ses-${id}`, documentId: doc })
  const remove = () => writeAll({ op: 'delete', collection: 'documents', id: doc })
  return { doc, data, change, work, talk, remove }
}
