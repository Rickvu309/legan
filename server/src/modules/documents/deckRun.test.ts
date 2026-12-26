import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import JSZip from 'jszip'
import type { FileId, Module, RunId } from '../../platform/index.ts'
import { NO_MIGRATIONS, secondIn, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { files, type FilesHandle } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../machines/index.ts'
import { runs, type RunsHandle, type RunView } from '../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { documents, type DocumentsHandle } from './index.ts'

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }
const CODEX = { id: 'codex', name: 'Codex', version: '1.0.0', model: null }
const ACCOUNTS = [['claude', 'claude.ai', 'c'], ['codex', 'chatgpt', 'e']].map(([agent, method, mark = '']) => ({ agent, method, plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: mark.repeat(64), address: null, expiresAt: null }))
const CODEX_SOURCE = `codex/mark/${'e'.repeat(64)}`

type Painted = { rev: number; width: number; slides: { id: string; title: string; html: string }[] }
type Tools = NonNullable<RunSpec['tools']>

const toolsOf = (spec: RunSpec): Tools => {
  assert.ok(spec.tools, 'the run was given no deck tools')
  return spec.tools
}

async function setup(engine: { on?: boolean } = {}) {
  let h: { records: WorkspaceHandle; machines: MachinesHandle; runs: RunsHandle; documents: DocumentsHandle; files: FilesHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      h = { records: use(workspace), machines: use(machines), runs: use(runs), documents: use(documents), files: use(files) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, probe], { decks: engine })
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
  const claim = async ({ version = LATEST_RUNNER_VERSION, agents = [CLAUDE, CODEX] }: { version?: string; agents?: unknown[] } = {}): Promise<RunSpec> => {
    const res = await app.request('/api/runner/poll', { method: 'POST', headers: auth, body: JSON.stringify({ agents, running: [], version, accounts: ACCOUNTS }) })
    const given = ((await res.json()) as { commands: RunnerCommand[] }).commands.flatMap(c => (c.type === 'run' ? [c.run] : []))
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
  return { ...handles, runnerAuth: auth.authorization, app, platform, browser, get, post, start, again, claim, report, finish, send, call, title, documentOf, painted, close: () => platform.close() }
}

const s = await setup()
after(() => s.close())

const ended = async (spec: RunSpec) => s.report(spec, { type: 'stopped' })

test('a run that asks for slides builds them live, and they become a deck with history, slides and both exports', async () => {
  const run = await s.start('Làm bộ slide về kết quả quý 1')
  const spec = await s.claim()
  assert.match(spec.prompt, /never write the slides to a file/)
  const tools = toolsOf(spec)
  assert.equal((await s.get(`/api/decks/runs/${run.id}`)).status, 404)
  await s.title(tools, 'Doanh thu quý 1 vượt kế hoạch 2,6%')
  const live = await s.painted(`/api/decks/runs/${run.id}`)
  assert.equal(live.slides[0]?.title, 'Doanh thu quý 1 vượt kế hoạch 2,6%')

  await s.finish(spec)
  const doc = await s.documentOf(run.id)
  assert.equal(doc?.data?.['title'], 'Doanh thu quý 1 vượt kế hoạch 2,6%')
  assert.equal(doc?.data?.['slides'], undefined)
  const now = await s.painted(`/api/documents/${doc?.id}/slides`)
  assert.match(now.slides[0]?.html ?? '', /Doanh thu quý 1 vượt/)
  assert.match(now.slides[0]?.html ?? '', /Calibri/)

  const pptx = await s.get(`/api/documents/${doc?.id}/export`)
  assert.match(pptx.headers.get('content-disposition') ?? '', /\.pptx/)
  const slide = await (await JSZip.loadAsync(await pptx.arrayBuffer())).file('ppt/slides/slide1.xml')?.async('string')
  assert.match(slide ?? '', /Doanh thu quý 1 vượt/)
  assert.deepEqual([...new Set([...(slide ?? '').matchAll(/latin typeface="([^"]+)"/g)].map(m => m[1]))], ['Calibri'])
  const pdf = await s.get(`/api/documents/${doc?.id}/export?format=pdf`)
  assert.equal(pdf.headers.get('content-type'), 'application/pdf')
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
})

test('a follow-up changes the same deck as its next version, and the first one can be read and restored', async () => {
  const first = await s.start('Make slides about Q1', { sessionId: 'ses-follow' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Q1 beat the target')
  await s.finish(spec)
  const id = `deck-${first.id}`

  await s.start('Change the title', { sessionId: 'ses-follow' })
  const next = await s.claim()
  assert.match(next.prompt, /The deck “Q1 beat the target” is open/)
  assert.ok(!next.inputs.some(input => input.path === 'deck.json'))
  await s.title(toolsOf(next), 'Q1 beat the target by 2.6%')
  await s.finish(next)

  assert.equal((await s.painted(`/api/documents/${id}/slides`)).slides[0]?.title, 'Q1 beat the target by 2.6%')
  assert.equal((await s.painted(`/api/documents/${id}/versions/1/slides`)).slides[0]?.title, 'Q1 beat the target')
  await s.post(`/api/documents/${id}/versions/1/restore`, { requestId: 'restore-1' })
  assert.equal((await s.painted(`/api/documents/${id}/slides`)).slides[0]?.title, 'Q1 beat the target')
})

test('when the deck changed while Legan worked, both sides are kept and nothing is overwritten', async () => {
  const first = await s.start('Make slides about costs', { sessionId: 'ses-both' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Costs, version one')
  await s.finish(spec)
  await s.start('Rename it', { sessionId: 'ses-both' })
  const second = await s.claim()
  await s.title(toolsOf(second), 'Costs, version two')
  await s.finish(second)

  await s.start('Rename it again', { sessionId: 'ses-both' })
  const third = await s.claim()
  await s.title(toolsOf(third), 'Costs, from Legan')
  const id = `deck-${first.id}`
  await s.post(`/api/documents/${id}/versions/1/restore`, { requestId: 'restore-both' })
  await s.finish(third)

  assert.equal((await s.painted(`/api/documents/${id}/slides`)).slides[0]?.title, 'Costs, version one')
  const { versions } = (await (await s.get(`/api/documents/${id}/versions`)).json()) as { versions: { n: number; reason: string }[] }
  assert.equal(versions[0]?.reason, 'agent_not_applied')
  assert.equal((await s.painted(`/api/documents/${id}/versions/${versions[0]?.n}/slides`)).slides[0]?.title, 'Costs, from Legan')
})

const editedDeck = async (sessionId: string) => {
  const first = await s.start('Make slides about costs', { sessionId })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Costs')
  await s.finish(spec)
  await s.start('Add a slide', { sessionId })
  const second = await s.claim()
  await s.call(toolsOf(second), 'airdesign_execute', { deck: await deckIdOf(toolsOf(second)), script: divider })
  await s.finish(second)
  const id = `deck-${first.id}`
  assert.equal((await titlesOf(id)).length, 2)
  return id
}
const restoreFirst = (id: string) => s.post(`/api/documents/${id}/versions/1/restore`, { requestId: `restore-${id}` })
const newestOf = async (id: string) => ((await (await s.get(`/api/documents/${id}/versions`)).json()) as { versions: { n: number; reason: string; applied: boolean }[] }).versions[0]

test('work on a deck that was edited only while the work waited is applied, on top of the edit', async () => {
  const id = await editedDeck('ses-waited')
  await s.start('Rename it', { sessionId: 'ses-waited' })
  await restoreFirst(id)
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Costs, renamed')
  await s.finish(spec)
  assert.deepEqual(await titlesOf(id), ['Costs, renamed'])
  const newest = await newestOf(id)
  assert.deepEqual([newest?.reason, newest?.applied], ['agent', true])
})

test('work on a deck that was edited while it waited and again after it started keeps both sides', async () => {
  const id = await editedDeck('ses-waited-worked')
  await s.start('Rename it', { sessionId: 'ses-waited-worked' })
  await restoreFirst(id)
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Costs, from Legan')
  await s.post(`/api/documents/${id}/versions/2/restore`, { requestId: 'restore-worked' })
  await s.finish(spec)
  assert.equal((await titlesOf(id)).length, 2)
  const newest = await newestOf(id)
  assert.deepEqual([newest?.reason, newest?.applied], ['agent_not_applied', false])
  assert.deepEqual((await s.painted(`/api/documents/${id}/versions/${newest?.n}/slides`)).slides.map(({ title }) => title), ['Costs, from Legan'])
})

test('work given out again is compared with the deck it first opened, not with an edit made in between', async () => {
  const id = await editedDeck('ses-twice')
  await s.start('Rename it', { sessionId: 'ses-twice' })
  const lost = await s.claim()
  await restoreFirst(id)
  s.platform.clock.advance(61_000)
  const spec = await s.claim()
  assert.deepEqual([spec.id, spec.leaseToken === lost.leaseToken], [lost.id, false])
  await s.title(toolsOf(spec), 'Costs, from Legan')
  await s.finish(spec)
  assert.deepEqual(await titlesOf(id), ['Costs'])
  const newest = await newestOf(id)
  assert.deepEqual([newest?.reason, newest?.applied], ['agent_not_applied', false])
})

test('an older deck that Legan was handed as a file keeps both sides when it is edited while the work waits', async () => {
  const id = 'deck-older'
  const slides = [{ id: 's1', layout: 'title', title: 'Older plan', body: '', notes: '', source: '' }]
  await writeAll({ op: 'put', collection: 'documents', id, data: { kind: 'deck', title: 'Older plan', body: [], slides } })
  await s.start('Rename it', { sessionId: 'ses-older', documentId: id })
  const edited = [{ ...slides[0], title: 'Edited by hand' }]
  await writeAll({ op: 'patch', collection: 'documents', id, baseRev: 1, data: { slides: edited } })
  const spec = await s.claim()
  const fileId = await upload(spec, 'deck.json', JSON.stringify({ slides: [{ ...slides[0], title: 'From Legan' }] }), false)
  await s.report(spec, { type: 'done', text: 'Done.', files: [fileId] })
  assert.deepEqual((await s.records.get(s.browser.accountId, 'documents', id))?.data?.['slides'], edited)
  const newest = await newestOf(id)
  assert.deepEqual([newest?.reason, newest?.applied], ['agent_not_applied', false])
})

test('the deck token opens only its own run’s deck, and nothing once the run has ended, is stopped or is given out again', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-token' })
  const spec = await s.claim()
  const tools = toolsOf(spec)
  assert.notEqual(tools.token, spec.leaseToken)
  assert.ok(!spec.prompt.includes(tools.token))
  const status = async (token: string, headers?: Record<string, string>) => (await s.send(token, 'airdesign_get_app_state', {}, headers)).status

  assert.equal(await status(tools.token), 200)
  assert.equal(await status(spec.leaseToken), 401)
  assert.equal(await status(tools.token, { origin: 'https://elsewhere.example' }), 401)
  assert.equal((await s.app.request('/api/runner/me', { headers: { authorization: `Bearer ${tools.token}` } })).status, 401)
  const steal = await s.app.request(`/api/runner/runs/${run.id}/events`, { method: 'POST', headers: { authorization: `Bearer ${tools.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ leaseToken: tools.token, events: [] }) })
  assert.equal(steal.status, 401)
  assert.equal((await s.app.request(`/api/decks/runs/${run.id}`, { headers: { authorization: `Bearer ${tools.token}` } })).status, 401)

  s.platform.clock.advance(1000)
  const again = toolsOf(await s.claim())
  assert.notEqual(again.token, tools.token)
  assert.equal(await status(tools.token), 401)
  assert.equal(await status(again.token), 200)

  await s.runs.stop(s.browser.accountId, run.id as RunId)
  assert.equal(await status(again.token), 401)
})

test('another account cannot see a run’s slides', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-private' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Private numbers')
  const other = await testSignIn(s.app, s.platform)
  assert.equal((await s.app.request(`/api/decks/runs/${run.id}`, { headers: other.headers })).status, 404)
  await s.finish(spec)
  assert.equal((await s.app.request(`/api/documents/deck-${run.id}/slides`, { headers: other.headers })).status, 404)
})

test('work without slides, and Codex, get no deck tools, and can still make a deck the old way', async () => {
  const cases: [string, Record<string, unknown>, Parameters<typeof s.claim>[0]][] = [
    ['Write a report on Q1', {}, {}],
    ['Make slides about Q1', { pick: { source: CODEX_SOURCE, model: null, machine: null } }, {}],
  ]
  for (const [i, [message, more, how]] of cases.entries()) {
    await s.start(message, { sessionId: `ses-plain-${i}`, ...more })
    const spec = await s.claim(how)
    assert.equal(spec.tools, undefined, `case ${i}`)
    assert.match(spec.prompt, /save them as deck\.json/)
    await ended(spec)
  }
})

const issue = (id: string, title: string, description: string, document?: string) => s.records.mutate(s.browser.accountId, 'browser', [{ mutationId: `issue-${id}`, collection: 'issues', id, op: 'put', baseRev: 0, data: { title, description, ...(document && { document }), status: 'todo', priority: 'none', team: 'studio', creator: 'me', created: '2026-01-01', assignee: null, labels: [] } }])

test('an issue asks for slides by its title or its text, also with an empty message, and any other issue gets no deck tools', async () => {
  const cases: [string, string, string, boolean][] = [
    ['ISS-20', 'Lease on Pier Street', 'The landlord wants to end it.\n\nPlease make slides of this.', true],
    ['ISS-21', 'Slides about the lease', '', true],
    ['ISS-22', 'Lease on Pier Street', 'The landlord wants to end it. Please write a report.', false],
  ]
  for (const [id, title, description, wanted] of cases) {
    await issue(id, title, description)
    await s.start('', { sessionId: `ses-${id}`, issueId: id })
    const spec = await s.claim()
    assert.equal(spec.tools !== undefined, wanted, id)
    assert.equal(/never write the slides to a file/.test(spec.prompt), wanted, id)
    await ended(spec)
  }
})

test('an issue that already has a document gets deck tools only when the message asks for slides, whatever its own text says', async () => {
  await s.records.mutate<string>(s.browser.accountId, 'browser', [{ mutationId: 'lease-doc', collection: 'documents', id: 'doc-lease', op: 'put', baseRev: 0, data: { title: 'Lease', kind: 'document', body: [{ type: 'p', id: 'b', text: 'It ends in June.' }] } }])
  await issue('ISS-23', 'Slides about the lease', 'Please make slides of this.', 'doc-lease')
  for (const [message, wanted] of [['Shorten the text', false], ['Make slides of it', true]] as const) {
    await s.start(message, { sessionId: 'ses-ISS-23', issueId: 'ISS-23' })
    const spec = await s.claim()
    assert.equal(spec.tools !== undefined, wanted, message)
    await ended(spec)
  }
})

test('a deck that was never touched makes no document', async () => {
  const run = await s.start('Should this be slides?', { sessionId: 'ses-none' })
  const spec = await s.claim()
  await s.call(toolsOf(spec), 'airdesign_get_app_state')
  await s.finish(spec)
  assert.equal(await s.documentOf(run.id), undefined)
})

test('slides that a failed run had begun are where the next run in that conversation starts', async () => {
  await s.start('Make slides', { sessionId: 'ses-resume' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Half of the work')
  await s.report(spec, { type: 'failed', error: 'The connection dropped.' })
  const next = await s.start('Make the slides, please go on', { sessionId: 'ses-resume' })
  const again = await s.claim()
  assert.match(await s.call(toolsOf(again), 'airdesign_get_app_state'), /deck/)
  await s.call(toolsOf(again), 'airdesign_execute', { deck: /"deck":\s*"([^"]+)"/.exec(await s.call(toolsOf(again), 'airdesign_get_app_state'))?.[1], script: 'insert({ kind: "slide" })' })
  assert.equal((await s.painted(`/api/decks/runs/${next.id}`)).slides[0]?.title, 'Half of the work')
  await ended(again)
})

test('slides begun from a source that is private now are not where the next run starts', async () => {
  const change = async (id: string, op: 'put' | 'patch', data: Record<string, unknown>) => {
    const [result] = await s.records.mutate(s.browser.accountId, 'browser', [{ mutationId: `begun-${id}-${op}`, op, collection: 'issues', id, data } as never])
    assert.equal(result?.status, 'applied')
  }
  await change('PAY-1', 'put', { title: 'Salary' })
  const run = await s.start('Make slides', { sessionId: 'ses-begun', sources: ['PAY-1'] })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Pay goes up by nine')
  await s.report(spec, { type: 'failed', error: 'The connection dropped.' })
  await change('PAY-1', 'patch', { importedPrivate: true })
  assert.deepEqual([...(await s.runs.closedRuns(s.browser.accountId, [run.id]))], [run.id])
  await s.start('Make the slides, please go on', { sessionId: 'ses-begun' })
  const again = await s.claim()
  await s.call(toolsOf(again), 'airdesign_execute', { deck: /"deck":\s*"([^"]+)"/.exec(await s.call(toolsOf(again), 'airdesign_get_app_state'))?.[1], script: 'insert({ kind: "slide" })' })
  assert.doesNotMatch(JSON.stringify(await s.painted(`/api/decks/runs/${again.id}`)), /Pay goes up/)
  await ended(again)
})

test('what a run’s slides start from is read over the connection that hands the run out', async () => {
  await s.records.mutate<string>(s.browser.accountId, 'browser', [{ mutationId: 'one-doc', collection: 'documents', id: 'doc-one', op: 'put', baseRev: 0, data: { title: 'Lease', kind: 'document', body: [{ type: 'p', id: 'b', text: 'It ends in June.' }] } }])
  await issue('ISS-31', 'Lease', '', 'doc-one')
  await issue('ISS-32', 'Slides about the lease', '')
  const cases: [string, string, Record<string, unknown>, boolean][] = [
    ['a new chat', 'Make slides', { sessionId: 'ses-one' }, true],
    ['the same chat again, with its slides', 'Shorter', { sessionId: 'ses-one' }, true],
    ['an issue that holds a text', 'Make slides of it', { sessionId: 'ses-31', issueId: 'ISS-31' }, true],
    ['an issue that holds a text, no slides asked', 'Shorten the text', { sessionId: 'ses-31', issueId: 'ISS-31' }, false],
    ['an issue that holds nothing', '', { sessionId: 'ses-32', issueId: 'ISS-32' }, true],
    ['a tool beside a text', 'Make slides', { sessionId: 'ses-31', issueId: 'ISS-31', tool: { id: 'board-deck' } }, true],
    ['a tool on the page of a text', 'Make slides', { sessionId: 'ses-33', documentId: 'doc-one', tool: { id: 'board-deck' } }, true],
  ]
  for (const [what, message, more, wanted] of cases) {
    await s.start(message, more)
    let spec: RunSpec | undefined
    assert.deepEqual(await secondIn(s, async () => { spec = await s.claim() }), [], what)
    assert.ok(spec)
    assert.equal(spec.tools !== undefined, wanted, what)
    if (what === 'a new chat') {
      await s.title(toolsOf(spec), 'Nine')
      await s.finish(spec)
    } else await ended(spec)
  }
})

test('a run that was handed the slides an issue holds was given them, also when only the issue is named', async () => {
  const made = await s.start('Make slides', { sessionId: 'ses-made' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Pay goes up by nine')
  await s.finish(spec)
  const deck = `deck-${made.id}`
  const accountId = s.browser.accountId
  const statuses = async (...changes: Parameters<WorkspaceHandle['mutate']>[2][number][]) => assert.deepEqual((await s.records.mutate(accountId, 'browser', changes)).map(({ status }) => status), changes.map(() => 'applied'))
  await statuses(
    { mutationId: 'held-1', op: 'put', collection: 'issues', id: 'PAY-2', data: { title: 'Salary' } as never },
    { mutationId: 'held-2', op: 'put', collection: 'issues', id: 'OPEN-2', data: { title: 'Lunch', document: deck } as never },
    { mutationId: 'held-3', op: 'patch', collection: 'documents', id: deck, data: { issue: 'PAY-2' } as never },
  )
  const run = await s.start('Shorter', { sessionId: 'ses-held', issueId: 'OPEN-2' })
  await ended(await s.claim())
  assert.deepEqual((await s.runs.givenTo(accountId, run.id)).toSorted(), ['OPEN-2', 'PAY-2', deck].toSorted())
  assert.deepEqual([...(await s.runs.closedRuns(accountId, [run.id]))], [])
  await statuses({ mutationId: 'held-4', op: 'patch', collection: 'issues', id: 'PAY-2', data: { importedPrivate: true } as never })
  assert.deepEqual([...(await s.runs.closedRuns(accountId, [run.id]))], [run.id])
})

const writeAll = async (...changes: object[]) => assert.deepEqual((await s.records.mutate(s.browser.accountId, 'browser', changes.map((change, i) => ({ mutationId: `applied-${++edits}-${i}`, ...change })) as never)).map(({ status }) => status), changes.map(() => 'applied'))

for (const closing of ['becomes private', 'is deleted']) test(`what was said about slides stays closed when only the slides are moved after their issue ${closing}`, async () => {
  const [pay, open, other] = ['PAY', 'OPEN', 'OTHER'].map(name => `${name}-${closing === 'is deleted' ? 41 : 42}`) as [string, string, string]
  const session = `ses-${pay}`
  await writeAll(...[[pay, { title: 'Salary', importedPrivate: true, project: 'p-1' }], [open, { title: 'Lunch' }], [other, { title: 'Dinner' }]].map(([id, data]) => ({ op: 'put', collection: 'issues', id, data })))
  const made = await s.start('Make slides', { sessionId: `${session}-made`, issueId: pay })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Pay goes up by nine')
  await s.finish(spec)
  const deck = `deck-${made.id}`
  await writeAll({ op: 'patch', collection: 'issues', id: open, data: { document: deck } })
  const first = await s.start('What do they say?', { sessionId: session, issueId: open })
  await s.report(await s.claim(), { type: 'done', text: 'The raise is nine.', files: [] })
  await s.start('Go on', { sessionId: session, issueId: open })
  const next = await s.claim()
  assert.match(next.prompt, /The raise is nine/)
  await ended(next)
  await writeAll({ op: 'patch', collection: 'issues', id: pay, data: { project: null } }, ...(closing === 'is deleted' ? [{ op: 'delete', collection: 'issues', id: pay }] : []), { op: 'patch', collection: 'documents', id: deck, data: { issue: other } })
  assert.equal((await s.runs.closedRuns(s.browser.accountId, [first.id])).has(first.id), true)
  await s.start('And now?', { sessionId: session, issueId: open })
  const last = await s.claim()
  assert.doesNotMatch(last.prompt, /The raise is nine/)
  await ended(last)
})

test('slides that an issue gets while work on it waits are not opened by that work, which makes its own', async () => {
  await writeAll({ op: 'put', collection: 'issues', id: 'PAY-43', data: { title: 'Salary' } }, { op: 'put', collection: 'issues', id: 'OPEN-43', data: { title: 'Lunch' } })
  const made = await s.start('Make slides', { sessionId: 'ses-43-made', issueId: 'PAY-43' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Pay goes up by nine')
  await s.finish(spec)
  const run = await s.start('Make slides', { sessionId: 'ses-43', issueId: 'OPEN-43' })
  await writeAll({ op: 'patch', collection: 'issues', id: 'OPEN-43', data: { document: `deck-${made.id}` } })
  const waited = await s.claim()
  assert.equal(waited.id, run.id)
  const opened = await s.call(toolsOf(waited), 'airdesign_get_app_state')
  assert.match(opened, /Lunch/)
  assert.doesNotMatch(opened, /Salary/)
  await s.title(toolsOf(waited), 'Lunch at noon')
  await s.finish(waited)
  assert.match(JSON.stringify(await s.painted(`/api/documents/deck-${run.id}/slides`)), /Lunch at noon/)
  assert.match(JSON.stringify(await s.painted(`/api/documents/deck-${made.id}/slides`)), /Pay goes up by nine/)
})

const twoSlides = async (sessionId: string): Promise<string> => {
  const made = await s.start('Make slides', { sessionId })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Nine')
  await s.call(toolsOf(spec), 'airdesign_execute', { deck: /"deck":\s*"([^"]+)"/.exec(await s.call(toolsOf(spec), 'airdesign_get_app_state'))?.[1], script: 'insert({ kind: "slide" })' })
  await s.finish(spec)
  return `deck-${made.id}`
}

const titlesOf = async (deck: string) => (await s.painted(`/api/documents/${deck}/slides`)).slides.map(({ title }) => title)

const SHUT = { op: 'patch', data: { importedPrivate: true } }
const GONE = { op: 'delete' }

for (const [how, what, id, changes] of [
  ['a change', 'stays open', 'PAY-open', []],
  ['a change', 'becomes private', 'PAY-shut', [SHUT]],
  ['a change', 'becomes private and is deleted', 'PAY-gone', [SHUT, GONE]],
  ['a change asked on their own page', 'becomes private', 'PAY-own', [SHUT]],
  ['“Start again” on a change', 'becomes private', 'PAY-again', [SHUT]],
  ['“Try again” on a change', 'becomes private and is deleted', 'PAY-retry', [SHUT, GONE]],
] as const) test(`${how} to slides that waits for a computer lands in those slides when their issue ${what} meanwhile`, async () => {
  const deck = await twoSlides(`ses-first-${id}`)
  const [, second] = await titlesOf(deck)
  await writeAll(
    { op: 'put', collection: 'issues', id, data: { title: 'Salary' } },
    { op: 'put', collection: 'issues', id: `OPEN-${id}`, data: { title: 'Lunch', document: deck } },
    { op: 'patch', collection: 'documents', id: deck, data: { issue: id } },
  )
  let run = await s.start('Change the slides', { sessionId: `ses-${id}`, ...(how.endsWith('page') ? { documentId: deck } : { issueId: `OPEN-${id}` }) })
  if (how.startsWith('“')) {
    await s.report(await s.claim(), how.startsWith('“Start') ? { type: 'done', text: 'Done.', files: [] } : { type: 'failed', error: 'It broke.' })
    run = await s.again(run.id)
  }
  for (const change of changes) await writeAll({ collection: 'issues', id, ...change })
  const spec = await s.claim()
  assert.equal(spec.id, run.id)
  await s.title(toolsOf(spec), 'Ten')
  await s.finish(spec)
  assert.deepEqual(await titlesOf(deck), ['Ten', second])
  assert.equal(await s.documentOf(run.id), undefined)
})

test('slides asked for beside a text are made on their own when the issue of that text becomes private meanwhile', async () => {
  await writeAll(
    { op: 'put', collection: 'issues', id: 'PAY-text', data: { title: 'Salary' } },
    { op: 'put', collection: 'documents', id: 'doc-text', data: { title: 'Pay list', issue: 'PAY-text', body: [{ id: 'x', type: 'p', text: 'Nine.' }] } },
    { op: 'put', collection: 'issues', id: 'OPEN-text', data: { title: 'Lunch', document: 'doc-text' } },
  )
  const run = await s.start('Make slides of it', { sessionId: 'ses-text', issueId: 'OPEN-text' })
  await writeAll({ collection: 'issues', id: 'PAY-text', ...SHUT })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Ten')
  await s.finish(spec)
  assert.deepEqual(await titlesOf(`deck-${run.id}`), ['Ten'])
  assert.deepEqual([...(await s.records.closedDocuments(s.browser.accountId, [`deck-${run.id}`, 'doc-text'])).keys()].toSorted(), [`deck-${run.id}`, 'doc-text'].toSorted())
  assert.match(JSON.stringify((await s.records.get(s.browser.accountId, 'documents', 'doc-text'))?.data), /Nine\./)
})

test('slides that work could not be handed are never replaced by what it began itself', async () => {
  const deck = await twoSlides('ses-first-back')
  const before = await titlesOf(deck)
  const kept = (await s.records.get(s.browser.accountId, 'documents', deck))?.data
  await writeAll({ op: 'put', collection: 'issues', id: 'BACK-1', data: { title: 'Lunch', document: deck } })
  const run = await s.start('Change the slides', { sessionId: 'ses-away', issueId: 'BACK-1' })
  await writeAll({ op: 'delete', collection: 'documents', id: deck })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Ten')
  await writeAll({ op: 'put', collection: 'documents', id: deck, data: kept })
  await s.finish(spec)
  assert.deepEqual(await titlesOf(deck), before)
  assert.deepEqual(await titlesOf(`deck-${run.id}`), ['Ten'])
})

const upload = async (spec: RunSpec, path: string, text: string, draft = true): Promise<string> => {
  const form = new FormData()
  for (const [name, value] of Object.entries({ leaseToken: spec.leaseToken, path, ...(draft && { draft: '1' }) })) form.set(name, value)
  form.set('file', new Blob([text]), 'result.md')
  const res = await s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: s.runnerAuth }, body: form })
  assert.equal(res.status, 200, await res.clone().text())
  return ((await res.json()) as { fileId: string }).fileId
}

const note = (spec: RunSpec) => upload(spec, 'legan-check-deck.md', 'The deck is ready, but its check did not finish.\n')

const deckIdOf = async (tools: Tools) => /"deck":\s*"([^"]+)"/.exec(await s.call(tools, 'airdesign_get_app_state'))?.[1]
const divider = 'const d = insert({ kind: "slide" }); insert({ parent: d, kind: "text", textStyle: "title", text: "Phần hai", box: { x: 120, y: 400, w: 1600, h: 80 } })'
const documentsIn = async (sessionId: string) => (await s.records.get(s.browser.accountId, 'agentSessions', sessionId))?.data?.['documents']

test('a report and slides made in one new chat are both kept, and on Stop the slides only if the agent said they are complete', async () => {
  for (const state of ['done', 'complete', 'half'] as const) {
    const sessionId = `ses-both-${state}`
    const run = await s.start('Write the report and make slides', { sessionId })
    const spec = await s.claim()
    await s.title(toolsOf(spec), `Slides ${state}`)
    await s.call(toolsOf(spec), 'airdesign_execute', { deck: await deckIdOf(toolsOf(spec)), script: divider })
    const fileId = await upload(spec, 'report.md', `# Report ${state}\n\nText.\n`, state !== 'done')
    if (state === 'complete') await note(spec)
    await s.report(spec, state === 'done' ? { type: 'done', text: 'Both are ready.', files: [fileId] } : { type: 'stopped' })
    assert.deepEqual(await documentsIn(sessionId), state === 'half' ? [`doc-${run.id}`] : [`doc-${run.id}`, `deck-${run.id}`], state)
  }
})

test('a work item’s answer waits for both the report and the slides, then names both', async () => {
  await s.records.mutate(s.browser.accountId, 'browser', [{ mutationId: 'issue-both', collection: 'issues', id: 'ISS-9', op: 'put', baseRev: 0, data: { title: 'Q1', status: 'todo', priority: 'none', team: 'studio', creator: 'me', created: '2026-01-01', assignee: null, labels: [] } }])
  const run = await s.start('Write the report and make slides', { sessionId: 'ses-both-item', issueId: 'ISS-9' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Slides of the item')
  const fileId = await upload(spec, 'report.md', '# Report\n\nText.\n', false)
  const res = await s.app.request(`/api/runner/runs/${spec.id}/events`, { method: 'POST', headers: { authorization: s.runnerAuth, 'content-type': 'application/json' }, body: JSON.stringify({ leaseToken: spec.leaseToken, events: [{ seq: 1, type: 'done', text: 'Both are ready.', files: [fileId] }] }) })
  assert.equal(res.status, 200)
  assert.equal(await s.documents.agentOutcome(s.browser.accountId, run.id), null)
  await s.platform.outbox.drain()
  const answer = await s.documents.agentOutcome(s.browser.accountId, run.id)
  assert.deepEqual(answer?.results.map(({ document, applied, file }) => [document, applied, file]), [[`doc-${run.id}`, true, 'report.md'], [`deck-${run.id}`, true, 'deck.json']])
})

test('a computer lost while it checks the slides leaves both the report and the slides, and its own later result updates them', async () => {
  const run = await s.start('Write the report and make slides', { sessionId: 'ses-lost-both' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Before the loss')
  await upload(spec, 'report.md', '# Report\n\nDraft.\n')
  await note(spec)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.platform.outbox.drain()
  assert.deepEqual(await documentsIn('ses-lost-both'), [`doc-${run.id}`, `deck-${run.id}`])

  const fileId = await upload(spec, 'report.md', '# Report\n\nCorrected.\n', false)
  await s.report(spec, { type: 'done', text: 'Both are ready.', files: [fileId] })
  assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, 'done')
  assert.deepEqual(await documentsIn('ses-lost-both'), [`doc-${run.id}`, `deck-${run.id}`])
  assert.match(JSON.stringify((await s.records.get(s.browser.accountId, 'documents', `doc-${run.id}`))?.data?.['body']), /Corrected/)
  for (const id of [`doc-${run.id}`, `deck-${run.id}`]) {
    const { versions } = (await (await s.get(`/api/documents/${id}/versions`)).json()) as { versions: { unchecked: boolean; reason: string }[] }
    assert.deepEqual([versions[0]?.unchecked, versions[0]?.reason], [false, 'agent'], id)
  }
  assert.ok(!s.platform.logs.some(entry => entry['event'] === 'outbox.handler_failed' && entry['outboxKey'] === run.id))
})

test('the private note of the slides’ check is not in what the app reads about the run', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-private-note' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Checked')
  await note(spec)
  assert.doesNotMatch(await (await s.get(`/api/runs/${run.id}`)).text(), /legan-check/)
  await ended(spec)
})

test('a deck stopped, failed or lost during its check is kept, marked as not checked, and shows no private note', async () => {
  for (const state of ['stopped', 'failed', 'lost'] as const) {
    const run = await s.start('Make slides', { sessionId: `ses-check-${state}` })
    const spec = await s.claim()
    await s.title(toolsOf(spec), `Deck ${state}`)
    await note(spec)
    if (state === 'lost') {
      s.platform.clock.advance(61_000)
      await s.runs.sweep()
      await s.platform.outbox.drain()
    } else await s.report(spec, state === 'stopped' ? { type: 'stopped' } : { type: 'failed', error: 'Agent died.' })
    const settled = await s.runs.get(s.browser.accountId, run.id as RunId)
    assert.deepEqual([settled?.state, settled?.unchecked, settled?.files], [state, true, []])
    assert.equal((await s.documentOf(run.id))?.data?.['title'], `Deck ${state}`)
    const { versions } = (await (await s.get(`/api/documents/deck-${run.id}/versions`)).json()) as { versions: { unchecked: boolean }[] }
    assert.deepEqual(versions.map(v => v.unchecked), [true])
  }
})

test('a run is told to check its deck only when it has files to check against', async () => {
  await s.start('Make slides', { sessionId: 'ses-no-files' })
  const plain = await s.claim()
  assert.doesNotMatch(plain.prompt, /legan-check-deck/)
  await ended(plain)
  const form = new FormData()
  form.set('file', new Blob(['Revenue 12']), 'numbers.md')
  const { 'content-type': _json, ...headers } = s.browser.headers as Record<string, string>
  const file = (await (await s.app.request('/api/files', { method: 'POST', headers, body: form })).json()) as { id: string }
  await s.start('Make slides', { sessionId: 'ses-files', files: [{ fileId: file.id }] })
  const checked = await s.claim()
  assert.match(checked.prompt, /legan-check-deck/)
  await ended(checked)
})

test('while a deck is built, each slide says whether it is filled or only planned', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-ready' })
  const spec = await s.claim()
  const deck = /"deck":\s*"([^"]+)"/.exec(await s.call(toolsOf(spec), 'airdesign_get_app_state'))?.[1]
  await s.call(toolsOf(spec), 'airdesign_execute', { deck, script: 'const s = insert({ kind: "slide" }); insert({ parent: s, kind: "text", textStyle: "title", text: "Only planned", box: { x: 120, y: 80, w: 1600, h: 80 } })' })
  const live = (await (await s.get(`/api/decks/runs/${run.id}`)).json()) as { slides: { title: string; ready: boolean }[] }
  assert.deepEqual(live.slides.map(slide => slide.ready), [true, false])
  await ended(spec)
})

test('a deck being built survives a deploy: the new server takes over with the same token and the slides made so far', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-deploy' })
  const spec = await s.claim()
  const tools = toolsOf(spec)
  await s.title(tools, 'Made before the deploy')

  const next = await testApp([identity, workspace, files, machines, runs, decks, documents], { database: s.platform.database })
  try {
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await next.app.request('/api/decks/tools', {
        method: 'POST',
        headers: { authorization: `Bearer ${tools.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      })
      assert.equal(res.status, 200)
      return res.text()
    }
    const deck = /deck\\":\s*\\"([\w-]+)/.exec(await call('airdesign_get_app_state', {}))?.[1]
    assert.doesNotMatch(await call('airdesign_execute', { deck, script: 'const s = insert({ kind: "slide" }); insert({ parent: s, kind: "text", textStyle: "title", text: "Made after it", box: { x: 120, y: 80, w: 1600, h: 80 } })' }), /"isError":true/)
    const live = (await (await next.app.request(`/api/decks/runs/${run.id}`, { headers: s.browser.headers })).json()) as Painted
    assert.deepEqual(live.slides.map(slide => slide.title), ['Made before the deploy', 'Made after it'])
  } finally {
    await next.platform.close()
  }
})

test('with the deck engine off, a run that asks for slides gets no deck tools', async () => {
  const off = await setup({ on: false })
  try {
    await off.start('Make slides')
    const spec = await off.claim()
    assert.equal(spec.tools, undefined)
    assert.match(spec.prompt, /save them as deck\.json/)
    assert.doesNotMatch(spec.prompt, /airdesign/)
  } finally {
    await off.close()
  }
})

test('after the engine is turned off, a deck it made still opens, downloads and can be edited by hand, and Legan is told it can’t change it', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-back' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Made before')
  await s.report(spec, { type: 'done', text: 'Ready.', files: [] })
  const engine = s.platform.config.decks as { on: boolean }
  engine.on = false
  try {
    assert.equal((await s.painted(`/api/documents/deck-${run.id}/slides`)).slides[0]?.title, 'Made before')
    for (const format of ['', '?format=pdf']) assert.equal((await s.get(`/api/documents/deck-${run.id}/export${format}`)).status, 200)
    const title = (await slidesOf(`deck-${run.id}`)).slides[0]?.texts?.find(text => text.title)
    assert.ok(title)
    assert.equal((await edit(`deck-${run.id}`, { kind: 'text', node: title.node, was: title.text, text: 'Changed by hand' })).body.status, 'saved')
    await s.start('Change the title', { sessionId: 'ses-back', documentId: `deck-${run.id}` })
    const next = await s.claim()
    assert.equal(next.tools, undefined)
    assert.match(next.prompt, /can’t be changed by Legan right now/)
    assert.doesNotMatch(next.prompt, /airdesign|safe mode/)
    await ended(next)
  } finally {
    engine.on = true
  }
})

const addSlide = (title: string) => `const s = insert({ kind: "slide" }); insert({ parent: s, kind: "text", textStyle: "title", text: ${JSON.stringify(title)}, box: { x: 120, y: 80, w: 1600, h: 80 } })`

async function secondServer() {
  const next = await testApp([identity, workspace, files, machines, runs, decks, documents], { database: s.platform.database })
  const execute = async (tools: Tools, script: string, app = next.app) => {
    const ask = (name: string, args: Record<string, unknown>) => app.request('/api/decks/tools', {
      method: 'POST',
      headers: { authorization: `Bearer ${tools.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    })
    const deck = /deck\\":\s*\\"([\w-]+)/.exec(await (await ask('airdesign_get_app_state', {})).text())?.[1]
    return (await ask('airdesign_execute', { deck, script })).text()
  }
  return { ...next, execute }
}

const liveTitles = async (runId: string) => (await s.painted(`/api/decks/runs/${runId}`)).slides.map(slide => slide.title)

test('two servers during a deploy never write an older copy of a deck over a newer one', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-overlap' })
  const spec = await s.claim()
  const tools = toolsOf(spec)
  await s.title(tools, 'From the old server')
  const next = await secondServer()
  try {
    assert.doesNotMatch(await next.execute(tools, addSlide('From the new server')), /"isError":true/)
    assert.doesNotMatch(await next.execute(tools, addSlide('Old server again'), s.app), /"isError":true/)
    assert.deepEqual(await liveTitles(run.id), ['From the old server', 'From the new server', 'Old server again'])

    const [one, two] = await Promise.all([next.execute(tools, addSlide('Same moment, new')), next.execute(tools, addSlide('Same moment, old'), s.app)])
    const kept = (await liveTitles(run.id)).slice(3)
    for (const [answer, title] of [[one, 'Same moment, new'], [two, 'Same moment, old']] as const) assert.equal(kept.includes(title), !answer.includes('"isError":true'), `${title}: the answer and the deck agree`)
  } finally {
    await next.platform.close()
    await ended(spec)
  }
})

test('a change still being made when the person presses Stop, or the run is given out again, is not saved', async () => {
  for (const how of ['stop', 'again'] as const) {
    const run = await s.start('Make slides', { sessionId: `ses-late-${how}` })
    const spec = await s.claim()
    const tools = toolsOf(spec)
    await s.title(tools, 'Before')
    const deck = /"deck":\s*"([^"]+)"/.exec(await s.call(tools, 'airdesign_get_app_state'))?.[1]
    const late = s.send(tools.token, 'airdesign_execute', { deck, script: `let n = 0; for (let i = 0; i < 2e7; i++) n += i; ${addSlide('Too late')}` })
    await new Promise(resolve => setTimeout(resolve, 100))
    const queued = s.send(tools.token, 'airdesign_execute', { deck, script: addSlide('Queued') })
    await new Promise(resolve => setTimeout(resolve, 30))
    let last = spec
    if (how === 'stop') await s.runs.stop(s.browser.accountId, run.id as RunId)
    else {
      s.platform.clock.advance(1000)
      last = await s.claim()
    }
    assert.deepEqual([(await late).status, (await queued).status], [401, 401], how)
    assert.deepEqual(await liveTitles(run.id), ['Before'], how)
    await ended(last)
  }
})

test('a change that reaches its save while a Stop is being stored waits for it, and is not saved', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-save-stop' })
  const spec = await s.claim()
  const tools = toolsOf(spec)
  await s.title(tools, 'Before')
  const deck = /"deck":\s*"([^"]+)"/.exec(await s.call(tools, 'airdesign_get_app_state'))?.[1]
  const release = Promise.withResolvers<void>()
  const held = Promise.withResolvers<void>()
  const holding = s.platform.db.tx(async tx => {
    assert.equal(await s.runs.holdRunning(tx, s.browser.accountId, run.id as RunId), true)
    held.resolve()
    await release.promise
  })
  await held.promise
  const stop = s.runs.stop(s.browser.accountId, run.id as RunId)
  await new Promise(resolve => setTimeout(resolve, 200))
  const late = s.send(tools.token, 'airdesign_execute', { deck, script: addSlide('Too late') })
  await new Promise(resolve => setTimeout(resolve, 1500))
  release.resolve()
  await Promise.all([holding, stop])
  assert.equal((await late).status, 401)
  assert.deepEqual(await liveTitles(run.id), ['Before'])
  await ended(spec)
})

test('turning the engine off stops the tools of a run in progress and tells the agent to finish without them', async () => {
  await s.start('Make slides', { sessionId: 'ses-switch' })
  const spec = await s.claim()
  const { token } = toolsOf(spec)
  assert.equal((await s.send(token, 'airdesign_get_app_state', {})).status, 200)
  const engine = s.platform.config.decks as { on: boolean }
  engine.on = false
  try {
    const answer = await s.send(token, 'airdesign_get_app_state', {})
    const { result } = (await answer.json()) as { result: { isError: boolean; content: { text: string }[] } }
    assert.deepEqual([answer.status, result.isError], [200, true])
    assert.match(result.content[0]?.text ?? '', /switched off.*deck\.json/s)
    assert.equal((await s.send(`deck_${'x'.repeat(43)}`, 'airdesign_get_app_state', {})).status, 401)
    await ended(spec)
    assert.equal((await s.send(token, 'airdesign_get_app_state', {})).status, 401)
  } finally {
    engine.on = true
  }
})

test('a deck finished as deck.json after the engine was turned off is the one that is kept, not the half-built one', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-off-midway' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Half built')
  const engine = s.platform.config.decks as { on: boolean }
  engine.on = false
  try {
    const fileId = await upload(spec, 'deck.json', JSON.stringify({ slides: [{ layout: 'title', title: 'Finished', body: 'All of it.' }] }), false)
    await s.report(spec, { type: 'done', text: 'The slides are ready.', files: [fileId] })
  } finally {
    engine.on = true
  }
  const { data } = (await s.records.get(s.browser.accountId, 'documents', `deck-${run.id}`)) ?? {}
  assert.deepEqual([data?.['title'], data?.['design'], (data?.['slides'] as { title: string }[] | undefined)?.map(slide => slide.title)], ['Finished', undefined, ['Finished']])
  await s.start('Make the slides again', { sessionId: 'ses-off-midway-2' })
  await ended(await s.claim())
})

test('a designed deck the agent called complete is the one kept, once, although the run saved deck.json too; with the engine off the file is kept', async () => {
  await s.records.mutate(s.browser.accountId, 'browser', [{ mutationId: 'issue-twice', collection: 'issues', id: 'ISS-12', op: 'put', baseRev: 0, data: { title: 'Q4', status: 'todo', priority: 'none', team: 'studio', creator: 'me', created: '2026-01-01', assignee: null, labels: [] } }])
  const engine = s.platform.config.decks as { on: boolean }
  for (const [i, [tool, on]] of ([[{ id: 'board-deck' }, true], [null, true], [null, false]] as const).entries()) {
    const run = await s.start('Make slides', { sessionId: `ses-twice-${i}`, ...(tool && { tool, issueId: 'ISS-12' }) })
    const spec = await s.claim()
    await s.title(toolsOf(spec), 'Designed')
    await note(spec)
    const fileId = await upload(spec, 'deck.json', JSON.stringify({ slides: [{ layout: 'title', title: 'Plain', body: 'Copy.' }] }), false)
    engine.on = on
    try {
      await s.report(spec, { type: 'done', text: 'The slides are ready.', files: [fileId] })
      const data = (await s.documentOf(run.id))?.data
      assert.deepEqual([data?.['title'], data?.['design'] !== undefined, data?.['slides'] !== undefined], on ? ['Designed', true, false] : ['Plain', false, true], `case ${i}`)
      assert.deepEqual(await documentsIn(`ses-twice-${i}`), [`deck-${run.id}`])
      const { versions } = (await (await s.get(`/api/documents/deck-${run.id}/versions`)).json()) as { versions: unknown[] }
      assert.equal(versions.length, 1)
      if (tool) assert.deepEqual((await s.documents.agentOutcome(s.browser.accountId, run.id))?.results.map(({ document, version, applied }) => [document, version, applied]), [[`deck-${run.id}`, 1, true]])
    } finally {
      engine.on = true
    }
  }
})

test('a request over the limit is refused while it is still coming in', async () => {
  await s.start('Make slides', { sessionId: 'ses-large' })
  const spec = await s.claim()
  let sent = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 1_000_000
      controller.enqueue(new Uint8Array(1_000_000).fill(32))
      if (sent >= 60_000_000) controller.close()
    },
  })
  const res = await s.app.request('/api/decks/tools', { method: 'POST', headers: { authorization: `Bearer ${toolsOf(spec).token}`, 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit)
  assert.equal(res.status, 413)
  assert.ok(sent < 8_000_000, `${sent} bytes were read`)
  await ended(spec)
})

test('the agent can look at a slide through the server', async () => {
  await s.start('Make slides', { sessionId: 'ses-look' })
  const spec = await s.claim()
  const tools = toolsOf(spec)
  const missed = () => s.platform.logs.filter(entry => entry['event'] === 'decks.no_picture')
  const deck = /"deck":\s*"([^"]+)"/.exec(await s.call(tools, 'airdesign_get_app_state'))?.[1]
  const seen = await (await s.send(tools.token, 'airdesign_execute', { deck, script: 'screenshot({ target: "s:3" })' })).text()
  assert.match(seen, /"type":"image"/)
  assert.deepEqual(missed(), [])
  await ended(spec)
})

type Shown = { rev: number; slides: { title: string; texts?: { node: string; text: string; title?: boolean; over?: boolean }[]; charts?: { node: string; categories: string[]; series: { name: string; values: (number | null)[] }[] }[]; html: string }[] }
let edits = 0
const edit = async (id: string, change: Record<string, unknown>, requestId = `edit-${++edits}`) => {
  const res = await s.app.request(`/api/documents/${id}/slides/edit`, { method: 'POST', headers: s.browser.headers, body: JSON.stringify({ requestId, edit: change }) })
  return { status: res.status, body: (await res.json()) as { status: string; deck: Shown; error?: { code: string; message: string } } }
}
const slidesOf = async (id: string) => (await (await s.get(`/api/documents/${id}/slides`)).json()) as Shown
const madeDeck = async (sessionId: string, script: string) => {
  const run = await s.start('Make slides', { sessionId })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Doanh thu quý 1')
  const deck = /"deck":\s*"([^"]+)"/.exec(await s.call(toolsOf(spec), 'airdesign_get_app_state'))?.[1]
  assert.match(await s.call(toolsOf(spec), 'airdesign_execute', { deck, script }), /\\?"ok\\?":\s*true/)
  await s.report(spec, { type: 'done', text: 'Ready.', files: [] })
  return `deck-${run.id}`
}
const BODY = 'const p = insert({ kind: "slide" }); insert({ parent: p, kind: "text", textStyle: "title", text: "Kế hoạch", box: { x: 120, y: 80, w: 1600, h: 80 } }); insert({ parent: p, kind: "text", text: "Mở **ba** cửa hàng", box: { x: 120, y: 300, w: 800, h: 60 } }); insert({ parent: p, kind: "text", text: "Giữ giá", box: { x: 120, y: 500, w: 800, h: 60 } })'

test('a person’s change to a text is saved as their version, keeps the bold, undoes, and is what Legan’s next change starts from', async () => {
  const id = await madeDeck('ses-edit', BODY)
  const text = (await slidesOf(id)).slides[1]?.texts?.find(each => each.text.startsWith('Mở'))
  assert.ok(text)
  const saved = await edit(id, { kind: 'text', node: text.node, was: text.text, text: 'Mở ba cửa hàng mới' }, 'same-request')
  assert.deepEqual([saved.status, saved.body.status], [200, 'saved'])
  assert.match(saved.body.deck.slides[1]?.html ?? '', /font-weight:700[^>]*>ba</)
  assert.equal((await edit(id, { kind: 'text', node: text.node, was: text.text, text: 'Mở ba cửa hàng mới' }, 'same-request')).body.status, 'saved')
  const { versions } = (await (await s.get(`/api/documents/${id}/versions`)).json()) as { versions: { by: string | null; reason: string; run: string | null }[] }
  assert.deepEqual(versions.map(v => [v.reason, v.by === s.browser.accountId]), [['saved', true], ['agent', false]])

  await s.start('Đổi trang bìa', { sessionId: 'ses-edit', documentId: id })
  const spec = await s.claim()
  assert.match(await s.call(toolsOf(spec), 'airdesign_execute', { deck: /"deck":\s*"([^"]+)"/.exec(await s.call(toolsOf(spec), 'airdesign_get_app_state'))?.[1], script: 'get({ find: "cửa hàng" })' }), /cửa hàng mới/)
  await ended(spec)

  const undone = await edit(id, { kind: 'text', node: text.node, was: 'Mở ba cửa hàng mới', text: text.text })
  assert.equal(undone.body.deck.slides[1]?.texts?.find(each => each.node === text.node)?.text, text.text)
})

test('two people changing different texts at the same moment both keep their change, and the same text is never overwritten', async () => {
  const id = await madeDeck('ses-edit-two', BODY)
  const texts = (await slidesOf(id)).slides[1]?.texts ?? []
  const [title, open, price] = [texts.find(t => t.title), texts.find(t => t.text.startsWith('Mở')), texts.find(t => t.text === 'Giữ giá')]
  assert.ok(title && open && price)
  const both = await Promise.all([edit(id, { kind: 'text', node: open.node, was: open.text, text: 'Mở bốn cửa hàng' }), edit(id, { kind: 'text', node: price.node, was: price.text, text: 'Giảm giá' })])
  assert.deepEqual(both.map(each => each.body.status), ['saved', 'saved'])
  const late = await edit(id, { kind: 'text', node: price.node, was: price.text, text: 'Tăng giá' })
  assert.deepEqual([late.status, late.body.status], [200, 'changed'])
  assert.deepEqual((late.body.deck.slides[1]?.texts ?? []).map(t => t.text), ['Kế hoạch', 'Mở bốn cửa hàng', 'Giảm giá'])
  const long = await edit(id, { kind: 'text', node: title.node, was: title.text, text: 'Kế hoạch mở cửa hàng '.repeat(12) })
  assert.equal(long.body.deck.slides[1]?.texts?.find(t => t.node === title.node)?.over, true)
  assert.equal((await edit(id, { kind: 'text', node: title.node, was: long.body.deck.slides[1]?.texts?.find(t => t.node === title.node)?.text, text: 'x'.repeat(6000) })).status, 422)
  assert.equal((await edit('deck-none', { kind: 'text', node: 'x', was: 'a', text: 'b' })).status, 404)
})

test('a chart’s numbers change with its bars and labels, and its labels can’t be typed over', async () => {
  const id = await madeDeck('ses-edit-chart', 'const p = insert({ kind: "slide" }); insert({ parent: p, kind: "text", textStyle: "title", text: "Tăng đều", box: { x: 120, y: 80, w: 1600, h: 80 } }); insert({ parent: p, kind: "block", block: "column", rows: [["2025", 158.5], ["2026", 176.4]], title: "", subtitle: "Doanh thu, tỷ đồng", box: { x: 120, y: 220, w: 1000, h: 640 } })')
  const slide = (await slidesOf(id)).slides[1]
  const chart = slide?.charts?.[0]
  assert.ok(slide && chart)
  assert.deepEqual([chart.categories, chart.series[0]?.values], [['2025', '2026'], [158.5, 176.4]])
  assert.ok(!slide.texts?.some(text => /158|176/.test(text.text)))
  const label = /data-node="([^"]+)"(?:(?!data-node).)*158[.,]5/s.exec(slide.html)?.[1]
  assert.equal((await edit(id, { kind: 'text', node: label, was: '158.5', text: '999' })).status, 422)
  const redrawn = await edit(id, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: [{ ...chart.series[0], values: [158.5, 181] }] })
  assert.deepEqual(redrawn.body.deck.slides[1]?.charts?.[0]?.series[0]?.values, [158.5, 181])
  assert.match(redrawn.body.deck.slides[1]?.html ?? '', />181/)
  assert.doesNotMatch(redrawn.body.deck.slides[1]?.html ?? '', /176/)
  assert.equal((await edit(id, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: chart.series })).body.status, 'changed')
})

const chartDeck = (sessionId: string, props: string) => madeDeck(sessionId, `const p = insert({ kind: "slide" }); insert({ parent: p, kind: "text", textStyle: "title", text: "Tăng đều", box: { x: 120, y: 80, w: 1600, h: 80 } }); insert({ parent: p, kind: "block", block: "column", ${props}, box: { x: 120, y: 220, w: 1000, h: 640 } })`)

test('a number typed for one category is never saved under another, when the categories changed meanwhile', async () => {
  const id = await chartDeck('ses-edit-categories', 'rows: [["Quý 1", 10], ["Quý 2", 20]], title: "", subtitle: "Doanh thu"')
  const before = (await slidesOf(id)).slides[1]
  const [chart, label] = [before?.charts?.[0], before?.texts?.find(t => t.text === 'Quý 1')]
  assert.ok(chart && label)
  assert.equal((await edit(id, { kind: 'text', node: label.node, was: 'Quý 1', text: 'Quý 3' })).body.status, 'saved')
  const late = await edit(id, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: [{ ...chart.series[0], values: [15, 20] }] })
  assert.deepEqual([late.body.status, late.body.deck.slides[1]?.charts?.[0]?.series[0]?.values], ['changed', [10, 20]])
})

test('words that stand in more than one place in a chart can’t be changed from one label', async () => {
  const id = await chartDeck('ses-edit-twice', 'rows: [["Tổng", 30], ["Quý 2", 20]], title: "Tổng", subtitle: ""')
  const slide = (await slidesOf(id)).slides[1]
  assert.deepEqual(slide?.texts?.filter(t => t.text === 'Tổng' || t.text === 'Quý 2').map(t => t.text), ['Quý 2'])
  const label = [...(slide?.html ?? '').matchAll(/data-node="([^"]+)"(?:(?!data-node).)*?>Tổng</gs)].at(-1)?.[1]
  const refused = await edit(id, { kind: 'text', node: label, was: 'Tổng', text: 'Cộng' })
  assert.deepEqual([refused.status, /more than one place/.test(refused.body.error?.message ?? '')], [422, true])
})

test('a title that was emptied can be filled again', async () => {
  const id = await madeDeck('ses-edit-empty', BODY)
  const title = (await slidesOf(id)).slides[1]?.texts?.find(t => t.title)
  assert.ok(title)
  const emptied = await edit(id, { kind: 'text', node: title.node, was: title.text, text: '' })
  assert.deepEqual(emptied.body.deck.slides[1]?.texts?.find(t => t.node === title.node), { node: title.node, text: '', title: true })
  const filled = await edit(id, { kind: 'text', node: title.node, was: '', text: 'Kế hoạch mới' })
  assert.equal(filled.body.deck.slides[1]?.texts?.find(t => t.node === title.node)?.text, 'Kế hoạch mới')
})

test('a chat turn that names a deck gets no deck tool and leaves no deck, and marked work that asks for one gets the deck tools and no web', async () => {
  const { accountId } = s.browser
  const claimOf = async (id: string, version?: string): Promise<RunSpec> => {
    for (let i = 0; i < 20; i++) {
      const spec = await s.claim(version ? { version } : {})
      if (spec.id === id) return spec
      await s.finish(spec)
    }
    throw new Error('the run was not given out')
  }
  await s.claim({ version: '1.0.0' }).then(s.finish, () => null)
  const turn = await s.runs.start(accountId, { sessionId: 'ses-bot', message: 'Make the Q4 deck shorter', agent: 'claude', mode: 'chat' })
  const chat = await claimOf(turn.id, '1.0.0')
  assert.deepEqual([chat.mode, chat.tools, chat.web], ['chat', undefined, false])
  await s.finish(chat)
  assert.equal(await s.documentOf(chat.id), undefined)
  const collection: string = 'issues'
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'marked-1', collection, id: 'ISS-1', op: 'put', data: { title: 'From a mail', outside: true } }])
  const work = await s.start('Make a deck from this', { sessionId: 'ses-mail', issueId: 'ISS-1' })
  const marked = await claimOf(work.id)
  assert.deepEqual([marked.mode, marked.web, toolsOf(marked).path], ['outside', false, '/api/decks/tools'])
})

const DROPPED = {
  slides: 'Legan finished, but the deck was deleted while it worked, so its changes were not applied.',
  text: 'Legan finished, but the document was deleted while it worked, so its changes were not applied. The file is attached.',
}

const BOTH = 'Legan finished, but the document was deleted while it worked, so its changes were not applied. The file and its earlier draft are attached.'
const CUT_OFF = {
  slides: 'The deck was deleted while Legan worked, so its changes were not applied.',
  text: 'The document was deleted while Legan worked, so its changes were not applied. The draft is attached.',
}
const attached = (entry: Record<string, unknown> | null | undefined) => ((entry?.['attach'] ?? []) as { fileId: string; name: string }[]).map(({ fileId, name }) => [fileId, name])

const commentsOf = async (runId: string) => (await s.records.list<string>(s.browser.accountId, 'activity')).flatMap(({ id, data }) => (data?.['run'] === runId && id !== `act-${runId}` ? [data] : []))
const commentOf = async (runId: string): Promise<string> => {
  const [one, ...more] = (await s.records.list<string>(s.browser.accountId, 'activity')).filter(({ id, data }) => data?.['run'] === runId && id !== `act-${runId}`)
  assert.ok(one && !more.length)
  return one.id
}
const everyDocument = async () => (await s.records.list(s.browser.accountId, 'documents')).map(({ id }) => id).toSorted()
const historyOf = async (id: string) => ((await (await s.get(`/api/documents/${id}/versions`)).json()) as { versions: { n: number; run: string | null }[] }).versions.map(({ n, run }) => [n, run])
const loses = async () => {
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.platform.outbox.drain()
}

const held = async (kind: 'slides' | 'text', id: string) => {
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

type Line = { id: string; runId?: string; type: string; body?: string; about?: string; at: string; attach?: { fileId: string; name: string }[] }
const linesOf = async (id: string, runId: string) =>
  (((await s.records.get<string>(s.browser.accountId, 'agentSessions', `ses-${id}`))?.data?.['activities'] ?? []) as Line[]).filter(line => line.runId === runId && line.about === 'result')
const says = (entry: Record<string, unknown>) => [entry['text'] ?? entry['body'], attached(entry)]
const sameInTalk = async (id: string, runId: string) => {
  assert.deepEqual((await linesOf(id, runId)).map(says), (await commentsOf(runId)).map(entry => says(entry ?? {})))
}
let deliveries = 0
const settlesAgain = async (run: RunView, state: 'lost' | 'done', times = 1) => {
  const payload = { runId: run.id, accountId: s.browser.accountId, sessionId: run.sessionId, state, issueId: run.issueId, documentId: run.documentId }
  for (let i = 0; i < times; i++) await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.settled.documents', `${run.id}:again-${++deliveries}`, payload))
  await s.platform.outbox.drain()
}

const failures = () => s.platform.logs.filter(entry => entry['event'] === 'outbox.handler_failed').length

for (const [kind, named] of [['slides', 'a deck'], ['text', 'a text']] as const) {
  for (const [what, id, changes] of [
    ['deleted', 'gone', []],
    ['deleted after its issue became private', 'shut', [SHUT]],
    ['deleted with the issue of the work', 'both', []],
  ] as const) test(`${named} ${what} while Legan changes it stays deleted, and the person is told`, async () => {
    const one = await held(kind, `${kind}-${id}`)
    const run = await one.work()
    const spec = await s.claim()
    const sent = await one.change(spec)
    for (const change of changes) await writeAll({ collection: 'issues', id: `PAY-${kind}-${id}`, ...change })
    await one.remove()
    if (id === 'both') await writeAll({ op: 'delete', collection: 'issues', id: `OPEN-${kind}-${id}` })
    const [documentsBefore, failed] = [await everyDocument(), failures()]
    await s.report(spec, { type: 'done', text: 'Done.', files: sent })
    const told = await commentsOf(run.id)
    assert.deepEqual(told.map(entry => [entry['text'], entry['issue']]), [[DROPPED[kind], `OPEN-${kind}-${id}`]])
    assert.deepEqual(((told[0]?.['attach'] ?? []) as { name: string }[]).map(({ name }) => name), kind === 'text' ? ['report.md'] : [])
    await sameInTalk(`${kind}-${id}`, run.id)
    assert.deepEqual([await everyDocument(), failures()], [documentsBefore, failed])
    assert.deepEqual((await s.documents.agentOutcome(s.browser.accountId, run.id))?.results.map(({ document, applied }) => [document, applied]), [[null, false]])
  })

  test(`${named} put back from the recently deleted ones is as it was, with the same history`, async () => {
    const one = await held(kind, `${kind}-back`)
    const before = await historyOf(one.doc)
    const run = await one.work()
    const spec = await s.claim()
    const sent = await one.change(spec)
    await one.remove()
    await s.report(spec, { type: 'done', text: 'Done.', files: sent })
    await writeAll({ op: 'put', collection: 'documents', id: one.doc, data: one.data })
    assert.deepEqual((await s.records.get(s.browser.accountId, 'documents', one.doc))?.data, one.data)
    assert.deepEqual(await historyOf(one.doc), before)
    assert.equal((await commentsOf(run.id)).length, 1)
  })

  test(`${named} deleted while Legan changes it doesn’t come back as a new one when the computer is lost`, async () => {
    const one = await held(kind, `${kind}-lost`)
    const run = await one.work()
    const spec = await s.claim()
    const sent = await one.change(spec, { draft: true })
    await one.remove()
    const before = await everyDocument()
    await loses()
    assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, 'lost')
    assert.deepEqual(await everyDocument(), before)
    const told = await commentsOf(run.id)
    assert.deepEqual(told.map(entry => entry['text']), [CUT_OFF[kind]])
    assert.deepEqual(attached(told[0]), sent.map(fileId => [fileId, 'report.md']))
    await sameInTalk(`${kind}-lost`, run.id)
  })

  test(`${named} deleted while Legan changes it is told in one comment, also when the computer is lost and comes back`, async () => {
    const one = await held(kind, `${kind}-again`)
    const run = await one.work()
    const spec = await s.claim()
    const draft = await one.change(spec, { draft: true })
    await one.remove()
    await loses()
    const id = await commentOf(run.id)
    const replies = [{ id: 'r-1', who: 'me', text: 'What was in it?', time: 'now' }]
    await writeAll({ op: 'patch', collection: 'activity', id, data: { replies } })
    const whole = kind === 'text' ? [await upload(spec, 'report.md', 'Nine, ten and eleven.\n', false)] : []
    const failed = failures()
    await s.report(spec, { type: 'done', text: 'Done.', files: whole })
    assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, 'done')
    const told = await commentsOf(run.id)
    assert.deepEqual(told.map(entry => [entry['text'], entry['replies']]), [[kind === 'text' ? BOTH : DROPPED.slides, replies]])
    assert.deepEqual(attached(told[0]), [...whole.map(fileId => [fileId, 'report.md']), ...draft.map(fileId => [fileId, 'draft of report.md'])])
    await sameInTalk(`${kind}-again`, run.id)
    assert.equal(failures(), failed)
    assert.deepEqual((await s.documents.agentOutcome(s.browser.accountId, run.id))?.results.map(({ document, applied }) => [document, applied]), [[null, false]])
  })

  test(`${named} deleted while Legan changes it is told in one comment when the lost work is stopped`, async () => {
    const one = await held(kind, `${kind}-stopped`)
    const run = await one.work()
    const spec = await s.claim()
    const draft = await one.change(spec, { draft: true })
    await one.remove()
    await loses()
    await s.post(`/api/runs/${run.id}/stop`, {})
    await ended(spec)
    assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, 'stopped')
    const told = await commentsOf(run.id)
    assert.deepEqual(told.map(entry => entry['text']), [CUT_OFF[kind]])
    assert.deepEqual(attached(told[0]), draft.map(fileId => [fileId, 'report.md']))
  })

  for (const later of ['stay', 'are gone'] as const) test(`${named} deleted while Legan changes it without a work item is told in one line of the conversation, also when the computer is lost and comes back and the earlier files ${later}`, async () => {
    const id = `${kind}-talk-${later === 'stay' ? 'stay' : 'gone'}`
    const one = await held(kind, id)
    const run = await one.talk()
    const spec = await s.claim()
    const draft = await one.change(spec, { draft: true })
    await one.remove()
    const [before, failed] = [await everyDocument(), failures()]
    await loses()
    assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, 'lost')
    const [lost, ...beside] = await linesOf(id, run.id)
    assert.deepEqual([lost?.body, attached(lost), beside], [CUT_OFF[kind], draft.map(fileId => [fileId, 'report.md']), []])
    await settlesAgain(run, 'lost')
    assert.deepEqual(await linesOf(id, run.id), [lost])

    if (later === 'are gone') for (const fileId of draft) await s.files.remove(s.browser.accountId, fileId as FileId)
    s.platform.clock.advance(1000)
    const whole = kind === 'text' ? [await upload(spec, 'report.md', 'Nine, ten and eleven.\n', false)] : []
    await s.report(spec, { type: 'done', text: 'Done.', files: whole })
    assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, 'done')
    const [told, ...more] = await linesOf(id, run.id)
    const kept = later === 'stay' ? draft : []
    assert.deepEqual([told?.body, attached(told), more], [kind === 'text' && later === 'stay' ? BOTH : DROPPED[kind], [...whole.map(fileId => [fileId, 'report.md']), ...kept.map(fileId => [fileId, 'draft of report.md'])], []])
    assert.ok(told && lost && told.at > lost.at)
    await settlesAgain(run, 'done', 2)
    assert.deepEqual(await linesOf(id, run.id), [told])
    assert.deepEqual([await everyDocument(), failures(), await commentsOf(run.id)], [before, failed, []])
  })
}

test('a file that only the later result brings is told again when the person deleted the first comment', async () => {
  const one = await held('text', 'removed')
  const run = await one.work()
  const spec = await s.claim()
  await one.change(spec, { draft: true })
  await one.remove()
  await loses()
  await writeAll({ op: 'delete', collection: 'activity', id: await commentOf(run.id) })
  const whole = await upload(spec, 'report.md', 'Nine, ten and eleven.\n', false)
  await s.report(spec, { type: 'done', text: 'Done.', files: [whole] })
  const told = await commentsOf(run.id)
  assert.deepEqual(told.map(entry => entry['text']), [DROPPED.text])
  assert.deepEqual(attached(told[0]), [[whole, 'report.md']])
})

test('a reply the person writes while the later result changes the comment stays', async () => {
  const one = await held('text', 'meanwhile')
  const run = await one.work()
  const spec = await s.claim()
  await one.change(spec, { draft: true })
  await one.remove()
  await loses()
  const id = await commentOf(run.id)
  const whole = await upload(spec, 'report.md', 'Nine, ten and eleven.\n', false)
  await s.report(spec, { type: 'done', text: 'Done.', files: [whole] }, { delivered: false })
  const replies = [{ id: 'r-1', who: 'me', text: 'What was in it?', time: 'now' }]
  let over = false
  const delivery = await s.platform.db.tx(async tx => {
    await s.records.mutate(s.browser.accountId, 'browser', [{ mutationId: 'reply-meanwhile', op: 'patch', collection: 'activity', id, data: { replies } }], { tx })
    const delivering = s.platform.outbox.drain().finally(() => { over = true })
    while (!(await tx.query('select 1 from pg_locks where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))')).rowCount) assert.equal(over, false, 'the later result did not wait')
    return { delivering }
  })
  await delivery.delivering
  assert.deepEqual((await commentsOf(run.id)).map(entry => [entry['text'], entry['replies']]), [[BOTH, replies]])
})

for (const [how, end] of [
  ['done', (spec: RunSpec) => s.finish(spec)],
  ['stopped', ended],
  ['failed', (spec: RunSpec) => s.report(spec, { type: 'failed', error: 'It broke.' })],
  ['lost and then stopped', async (spec: RunSpec) => {
    await loses()
    await s.post(`/api/runs/${spec.id}/stop`, {})
    await s.platform.outbox.drain()
  }],
] as const) test(`new slides never start from slides that were deleted while Legan changed them, when that work is ${how}`, async () => {
  const one = await held('slides', `next-${how}`)
  await one.work()
  const spec = await s.claim()
  await one.change(spec)
  await one.remove()
  await end(spec)
  const next = await s.start('Make the slides again', { sessionId: `ses-next-${how}`, issueId: `OPEN-next-${how}` })
  const again = await s.claim()
  assert.equal(again.id, next.id)
  await s.call(toolsOf(again), 'airdesign_execute', { deck: await deckIdOf(toolsOf(again)), script: 'insert({ kind: "slide" })' })
  assert.doesNotMatch(JSON.stringify(await s.painted(`/api/decks/runs/${next.id}`)), /Ten|Nine/)
  await ended(again)
})

test('slides that Legan began on its own after the old ones were deleted are kept as new ones', async () => {
  const one = await held('slides', 'fresh')
  const run = await one.work()
  await one.remove()
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Fresh')
  await s.finish(spec)
  assert.deepEqual(await titlesOf(`deck-${run.id}`), ['Fresh'])
  assert.equal(await s.records.get(s.browser.accountId, 'documents', one.doc), null)
})

test('when only the slides of a report and slides are deleted after a loss, the person is told about the slides', async () => {
  await writeAll({ op: 'put', collection: 'issues', id: 'OPEN-half', data: { title: 'Lunch' } })
  const run = await s.start('Write the report and make slides', { sessionId: 'ses-half', issueId: 'OPEN-half' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Before the loss')
  await upload(spec, 'report.md', '# Report\n\nDraft.\n')
  await note(spec)
  await loses()
  await writeAll({ op: 'delete', collection: 'documents', id: `deck-${run.id}` })
  await s.report(spec, { type: 'done', text: 'Done.', files: [await upload(spec, 'report.md', '# Report\n\nCorrected.\n', false)] })
  assert.equal(await s.records.get(s.browser.accountId, 'documents', `deck-${run.id}`), null)
  assert.deepEqual((await commentsOf(run.id)).filter(entry => String(entry['text']).startsWith('Legan finished')).map(entry => entry['text']), [DROPPED.slides])
})

const GIVE_UP_MS = 5 * 60_000
const savingOf = async (run: { id: string; sessionId: string }) => {
  const view = await s.runs.get(s.browser.accountId, run.id as RunId)
  const session = (await s.records.get(s.browser.accountId, 'agentSessions', run.sessionId))?.data as { runs: Record<string, unknown>[] } | undefined
  const shown = session?.runs.find(({ id }) => id === run.id)
  assert.deepEqual([shown?.['saving'] ?? false, shown?.['notKept'] ?? false], [view?.saving, view?.notKept])
  return view?.saving ? 'saving' : view?.notKept ? 'not kept' : 'nothing'
}
const later = async (ms: number) => {
  s.platform.clock.advance(ms)
  await s.platform.outbox.drain()
  for (let n = 0; n < 5; n++) await s.runs.sweep()
}
const whileUnsaved = async <T>(isRefused: (id: string) => boolean, work: () => Promise<T>): Promise<T> => {
  const { mutate } = s.records
  s.records.mutate = (async (...given: Parameters<typeof mutate>) => {
    if (given[2].some(one => one.collection === 'documents' && isRefused(one.id))) throw new Error('The document can’t be saved.')
    return mutate(...given)
  }) as typeof mutate
  try {
    return await work()
  } finally {
    s.records.mutate = mutate
  }
}

for (const kind of ['new slides', 'changed slides', 'a report'] as const) test(`${kind} are being saved from the end of the run, are not kept after five minutes, and say neither once they are saved`, async () => {
  const sessionId = `ses-saving-${kind.replace(' ', '-')}`
  const documentId = kind === 'changed slides' ? await twoSlides(sessionId) : null
  const run = await s.start(kind === 'a report' ? 'Write the report' : 'Make slides', { sessionId, ...(documentId && { documentId }) })
  const spec = await s.claim()
  const sent = kind === 'a report' ? [await upload(spec, 'report.md', 'Nine and ten.\n', false)] : []
  if (kind !== 'a report') await s.title(toolsOf(spec), 'Ten')
  await whileUnsaved(() => true, async () => {
    await s.report(spec, { type: 'done', text: 'Done.', files: sent })
    assert.equal(await savingOf(run), 'saving')
    await later(GIVE_UP_MS - 1000)
    assert.equal(await savingOf(run), 'saving')
    await later(1000)
    assert.equal(await savingOf(run), 'not kept')
  })
  await later(10 * 60_000)
  assert.equal(await savingOf(run), 'nothing')
  assert.ok(await s.records.get(s.browser.accountId, 'documents', documentId ?? `${kind === 'a report' ? 'doc' : 'deck'}-${run.id}`))
})

test('slides beside a report are being saved until both are kept', async () => {
  const run = await s.start('Write the report and make slides', { sessionId: 'ses-saving-both' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Ten')
  const fileId = await upload(spec, 'report.md', 'Nine and ten.\n', false)
  await whileUnsaved(id => id === `deck-${run.id}`, async () => {
    await s.report(spec, { type: 'done', text: 'Done.', files: [fileId] })
    assert.deepEqual(await documentsIn(run.sessionId), [`doc-${run.id}`])
    assert.equal(await savingOf(run), 'saving')
  })
  await later(60_000)
  assert.deepEqual(await documentsIn(run.sessionId), [`doc-${run.id}`, `deck-${run.id}`])
  assert.equal(await savingOf(run), 'nothing')
})

for (const [what, work] of [
  ['opened the deck tools and changed nothing', async (spec: RunSpec) => void (await s.call(toolsOf(spec), 'airdesign_get_app_state'))],
  ['never opened the deck tools', async () => {}],
] as const) test(`a run that ${what} never says that it saves slides`, async () => {
  const run = await s.start('Make slides', { sessionId: `ses-no-slides-${what.length}` })
  const spec = await s.claim()
  await work(spec)
  await s.report(spec, { type: 'done', text: 'Done.', files: [] }, { delivered: false })
  assert.equal(await savingOf(run), 'nothing')
  await later(GIVE_UP_MS)
  assert.equal(await savingOf(run), 'nothing')
})

test('slides of a run that was stopped, failed or lost are never said to be saving, and those of a lost run that finishes after all are', async () => {
  for (const [how, event] of [['stopped', { type: 'stopped' }], ['failed', { type: 'failed', error: 'The agent crashed.' }], ['lost', null]] as const) {
    const run = await s.start('Make slides', { sessionId: `ses-saving-${how}` })
    const spec = await s.claim()
    await s.title(toolsOf(spec), 'Ten')
    await note(spec)
    await whileUnsaved(() => true, async () => {
      if (event) await s.report(spec, event)
      else await loses()
      assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, how)
      assert.equal(await savingOf(run), 'nothing')
      if (event) return
      await s.report(spec, { type: 'done', text: 'Done.', files: [] })
      assert.equal(await savingOf(run), 'saving')
    })
    await later(10 * 60_000)
    assert.equal(await savingOf(run), 'nothing')
  }
})

test('changed slides whose deck was deleted meanwhile say neither line once the person is told, also when they were already not kept', async () => {
  for (const isLate of [false, true]) {
    const one = await held('slides', `saving-gone-${isLate}`)
    const run = await one.work()
    const spec = await s.claim()
    await one.change(spec)
    await one.remove()
    await s.report(spec, { type: 'done', text: 'Done.', files: [] }, { delivered: false })
    assert.equal(await savingOf(run), 'saving')
    if (isLate) {
      s.platform.clock.advance(GIVE_UP_MS)
      for (let n = 0; n < 5; n++) await s.runs.sweep()
      assert.equal(await savingOf(run), 'not kept')
    }
    await s.platform.outbox.drain()
    assert.equal(await savingOf(run), 'nothing')
    assert.deepEqual((await commentsOf(run.id)).map(entry => entry['text']), [DROPPED.slides])
    await later(GIVE_UP_MS)
    assert.equal(await savingOf(run), 'nothing')
  }
})

test('a tool whose slides are being saved, or were not kept, never says that no document came; one that changed no slides says only that', async () => {
  const noDocument = async (run: { id: string; sessionId: string }) => {
    const session = (await s.records.get(s.browser.accountId, 'agentSessions', run.sessionId))?.data as { runs: Record<string, unknown>[] } | undefined
    return [session?.runs.find(({ id }) => id === run.id)?.['noDocument'] ?? false, (await s.documents.agentOutcome(s.browser.accountId, run.id))?.noDocument ?? false]
  }
  const run = await s.start('Make slides', { sessionId: 'ses-tool-saving', tool: { id: 'board-deck' } })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Ten')
  await whileUnsaved(() => true, async () => {
    await s.report(spec, { type: 'done', text: 'Done.', files: [] })
    assert.deepEqual([await savingOf(run), await noDocument(run)], ['saving', [false, false]])
    await later(GIVE_UP_MS)
    assert.deepEqual([await savingOf(run), await noDocument(run)], ['not kept', [false, false]])
  })
  await later(10 * 60_000)
  assert.ok(await s.documentOf(run.id))
  assert.deepEqual([await savingOf(run), await noDocument(run)], ['nothing', [false, false]])

  const looked = await s.start('Make slides', { sessionId: 'ses-tool-looked', tool: { id: 'board-deck' } })
  const other = await s.claim()
  await s.call(toolsOf(other), 'airdesign_get_app_state')
  await s.report(other, { type: 'done', text: 'Done.', files: [] }, { delivered: false })
  assert.equal(await savingOf(looked), 'nothing')
  await s.platform.outbox.drain()
  assert.deepEqual([await savingOf(looked), await noDocument(looked)], ['nothing', [true, true]])
})
