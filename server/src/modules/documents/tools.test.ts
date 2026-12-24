import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import JSZip from 'jszip'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { files, type FilesHandle } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../machines/index.ts'
import { runs, type RunView } from '../runs/index.ts'
import { workspace, type MutationResult, type WorkspaceHandle } from '../workspace/index.ts'
import { documents } from './index.ts'
import { LIMITS } from './limits.ts'
import { TOOLS } from './tools.ts'

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }

const MEMO_TEMPLATE = {
  name: 'Consulting memo', standard: 'House style', guidelines: ['answer-first'],
  format: { width: 210, height: 297, margins: { top: 20, bottom: 20, left: 20, right: 20 }, font: 'Georgia', size: 11, line: 1.15, indent: 0, after: 6, align: 'left' },
  fields: [{ id: 'to', label: 'To', required: true }, { id: 'date', label: 'Date' }],
  blocks: [{ type: 'h', level: 1, id: 'a', text: 'Khuyến nghị' }, { type: 'p', id: 'b', text: '' }, { type: 'h', level: 1, id: 'c', text: 'Bước tiếp theo' }],
}
const OFFER = {
  name: 'Client proposal', guidelines: [], format: MEMO_TEMPLATE.format, fields: [{ id: 'client', label: 'Client name' }],
  blocks: [{ type: 'h', level: 1, id: 'a', text: 'Our terms' }, { type: 'p', id: 'b', text: 'Invoices are due in 30 days.' }],
}

async function runOf(res: Response): Promise<RunView> {
  assert.equal(res.status, 200, await res.clone().text())
  return ((await res.json()) as { run: RunView }).run
}

async function setup({ router = true, ...options }: { on?: boolean; router?: boolean } = {}) {
  let handles: { records: WorkspaceHandle; machines: MachinesHandle; files: FilesHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { records: use(workspace), machines: use(machines), files: use(files) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, probe], { decks: options, router })
  if (!handles) throw new Error('the modules did not start')
  const h = handles
  setPollHold(platform, 0)
  const browser = await testSignIn(app, platform)
  const { code } = await h.machines.createPairingCode(browser.accountId)
  const paired = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Laptop', os: 'Ubuntu 24.04' }) })
  const auth = { authorization: `Bearer ${((await paired.json()) as { token: string }).token}` }
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: browser.headers, body: JSON.stringify(body) })
  const get = (path: string) => app.request(path, { headers: browser.headers })
  const put = async (collection: string, id: string, data: Record<string, unknown> | null) => {
    const res = await post('/api/sync/mutations', { mutations: [{ mutationId: crypto.randomUUID(), collection, id, op: data ? 'put' : 'delete', ...(data && { data }) }] })
    assert.deepEqual(((await res.json()) as { results: MutationResult[] }).results.map(r => r.status), ['applied'])
  }
  let asked = 0
  const ask = (tool: unknown, message: string, more: Record<string, unknown> = {}) => {
    const n = ++asked
    return post('/api/runs', { requestId: `tool-${n}`, sessionId: `ses-${n}`, agent: 'claude', tool, message, ...more })
  }
  const start = async (tool: unknown, message: string, more?: Record<string, unknown>) => runOf(await ask(tool, message, more))
  const claim = async (runId: string): Promise<RunSpec> => {
    const res = await app.request('/api/runner/poll', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ agents: [CLAUDE], running: [], version: LATEST_RUNNER_VERSION }) })
    const spec = ((await res.json()) as { commands: RunnerCommand[] }).commands.flatMap(c => (c.type === 'run' ? [c.run] : [])).find(run => run.id === runId)
    if (!spec) throw new Error('the run was not handed out')
    return spec
  }
  const report = async (spec: RunSpec, event: Record<string, unknown>) => {
    const res = await app.request(`/api/runner/runs/${spec.id}/events`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ leaseToken: spec.leaseToken, events: [{ seq: 1, ...event }] }) })
    assert.equal(res.status, 200, await res.clone().text())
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
      assert.equal(res.status, 200, await res.clone().text())
      ids.push(((await res.json()) as { fileId: string }).fileId)
    }
    await report(spec, { type: 'done', text: 'Done.', files: ids })
  }
  const upload = (name: string, text: string) => h.files.put(browser.accountId, { name, body: new TextEncoder().encode(text), source: 'upload' })
  const read = async (spec: RunSpec, path: string) => {
    const file = spec.inputs.find(input => input.path === path)
    return (await app.request(`/api/runner/runs/${spec.id}/inputs/${file?.fileId}`, { headers: auth })).text()
  }
  const documentOf = async (id: string) => (await h.records.get<string>(browser.accountId, 'documents', id))?.data ?? null
  const count = async () => (await h.records.list(browser.accountId, 'agentRuns')).length
  await put('documentGuidelines', 'answer-first', { name: 'Answer first', text: 'State the conclusion first.' })
  await put('documentTemplates', 'consulting-memo', MEMO_TEMPLATE)
  await put('documentTemplates', 'dt-offer', OFFER)
  return { platform, post, get, put, ask, start, claim, report, finish, upload, read, documentOf, count, close: () => platform.close() }
}

const s = await setup()
after(() => s.close())

const parts = (spec: RunSpec) => {
  const [rules = '', ...request] = spec.prompt.split('\n\n---\n\n')
  return { rules, request: request.join('\n\n---\n\n') }
}
const rulesOf = (id: string) => TOOLS.find(tool => tool.id === id)?.rules ?? []
const refused = async (res: Response, status: number, code: string, words: RegExp) => {
  const { error } = (await res.json()) as { error: { code: string; message: string } }
  assert.deepEqual([res.status, error.code], [status, code])
  assert.match(error.message, words)
}

test('the list holds the four tools, each input that must be filled says what is missing, and no deck goes past what Legan stores', () => {
  assert.deepEqual(TOOLS.map(tool => [tool.id, tool.result, tool.kind]), [['client-memo', 'Word', 'document'], ['one-page-brief', 'Word', 'document'], ['proposal', 'Word', 'document'], ['board-deck', 'PowerPoint', 'deck']])
  for (const tool of TOOLS) {
    assert.ok(tool.rules.length > 0 && tool.checks, tool.id)
    for (const input of tool.inputs) assert.equal(input.missing === null, input.optional, `${tool.id} ${input.id}`)
  }
  const slides = TOOLS.flatMap(tool => tool.inputs).filter(input => input.takes.includes('number'))
  assert.equal(slides.length, 1)
  for (const { min = 0, max = Infinity, start = 0, missing } of slides) {
    assert.ok(min >= 1 && start >= min && start <= max && max <= LIMITS.slides)
    assert.ok(missing?.endsWith(`from ${min} to ${max}.`))
  }
})

test('the client memo receives the thread, the reader and what to leave out, and is made from the Consulting memo template', async () => {
  const thread = await s.upload('thread.txt', 'From: Mai, 12 Jan\nWe can deliver by 6 March.')
  const message = 'Email thread: thread.txt\nReader: Finance director\nWhat to leave out: Internal rates'
  const run = await s.start({ id: 'client-memo', extra: 'dropped' }, message, { files: [{ fileId: thread.id }] })
  assert.deepEqual(run.tool, { id: 'client-memo' })
  const spec = await s.claim(run.id)
  const { rules, request } = parts(spec)
  assert.ok(request.endsWith(message))
  assert.match(await s.read(spec, 'inputs/thread.txt'), /deliver by 6 March/)
  for (const rule of rulesOf('client-memo')) assert.ok(rules.includes(rule), rule)
  assert.match(rules, /from the template “Consulting memo” \(House style\)/)
  assert.match(rules, /- "to": To\n- "date": Date\n/)
  assert.match(rules, /~~~\n# Khuyến nghị\n[\s\S]*# Bước tiếp theo\n~~~/)
  assert.match(rules, /- Answer first: State the conclusion first\./)
  assert.doesNotMatch(rules, /This workspace has document templates/)
  await s.finish(spec, { 'report.md': '# Harbor Point\n\nThe handover is on 6 March.\n', 'template.json': JSON.stringify({ fields: { to: 'Finance director' } }) })
  const made = await s.documentOf(`doc-${run.id}`)
  assert.deepEqual([made?.['title'], made?.['template'], made?.['fields']], ['Harbor Point', 'consulting-memo', { to: 'Finance director', date: '' }])
})

test('the one-page brief receives the file, the reader and the decision, and stays a plain page', async () => {
  const source = await s.upload('lease.txt', 'Rent is 4,800 a month.')
  const message = 'Reader: Managing director\nDecision to make: Should we renew the lease?'
  const run = await s.start({ id: 'one-page-brief' }, message, { files: [{ fileId: source.id }] })
  const spec = await s.claim(run.id)
  const { rules, request } = parts(spec)
  assert.ok(request.endsWith(message))
  assert.equal(await s.read(spec, 'inputs/lease.txt'), 'Rent is 4,800 a month.')
  for (const rule of rulesOf('one-page-brief')) assert.ok(rules.includes(rule), rule)
  assert.doesNotMatch(rules, /template/i)
  await s.finish(spec, { 'report.md': '# Renew the lease\n\nYes.\n', 'template.json': JSON.stringify({ template: 'dt-offer' }) })
  assert.equal((await s.documentOf(`doc-${run.id}`))?.['template'], undefined)
})

test('the proposal receives the notes, the scope and the fees, and uses the picked template even when the run leaves no template.json', async () => {
  const message = 'Client notes: Two workshops for the regional teams\nScope and limits: Include training. Exclude travel.\nFees: $4,800 for both workshops'
  const run = await s.start({ id: 'proposal', template: 'dt-offer' }, message)
  assert.deepEqual(run.tool, { id: 'proposal', template: 'dt-offer' })
  const spec = await s.claim(run.id)
  const { rules, request } = parts(spec)
  assert.ok(request.endsWith(message))
  for (const rule of rulesOf('proposal')) assert.ok(rules.includes(rule), rule)
  assert.match(rules, /from the template “Client proposal”/)
  assert.match(rules, /- "client": Client name/)
  assert.match(rules, /~~~\n# Our terms\n\nInvoices are due in 30 days\.\n~~~/)
  await s.finish(spec, { 'report.md': '# Regional training\n\nTwo workshops.\n' })
  const id = `doc-${run.id}`
  const made = await s.documentOf(id)
  assert.deepEqual([made?.['template'], made?.['fields']], ['dt-offer', { client: '' }])
  const word = await JSZip.loadAsync(await (await s.get(`/api/documents/${id}/export`)).arrayBuffer())
  assert.match(await word.file('word/document.xml')?.async('string') ?? '', /Georgia/)
})

test('the board deck receives the chosen Legan document, the number of slides and the decisions, and the deck tools without the word slides', async () => {
  await s.put('documents', 'doc-report', { title: 'Q4 board report', body: [{ type: 'p', id: 'b1', text: 'Occupancy reached 78% against 72%.' }] })
  const message = 'Report: Q4 board report\nDecisions for the board: Approve the budget and opening date'
  const run = await s.start({ id: 'board-deck' }, message, { sources: ['doc-report'] })
  const spec = await s.claim(run.id)
  const { rules, request } = parts(spec)
  assert.ok(request.endsWith(message))
  assert.match(request, /Occupancy reached 78% against 72%/)
  for (const rule of rulesOf('board-deck')) assert.ok(rules.includes(rule), rule)
  assert.match(rules, /mcp__legan__airdesign/)
  assert.ok(spec.tools)
  await s.report(spec, { type: 'stopped' })
})

test('a document tool gets no deck tools, whatever words its inputs hold', async () => {
  const run = await s.start({ id: 'one-page-brief' }, 'Reader: Board\nDecision to make: Which slides go in the deck?')
  const spec = await s.claim(run.id)
  assert.equal(spec.tools, undefined)
  await s.report(spec, { type: 'stopped' })
})

test('where the deck tools are off, the board deck is read back from deck.json', async t => {
  const plain = await setup({ on: false })
  t.after(() => plain.close())
  const run = await plain.start({ id: 'board-deck' }, 'Number of slides: 1')
  const spec = await plain.claim(run.id)
  assert.equal(spec.tools, undefined)
  assert.match(parts(spec).rules, /Save the deck as deck\.json/)
  await plain.finish(spec, { 'deck.json': JSON.stringify({ slides: [{ layout: 'title', title: 'Occupancy beat the target' }] }) })
  const deck = await plain.documentOf(`deck-${run.id}`)
  assert.deepEqual([deck?.['kind'], deck?.['title']], ['deck', 'Occupancy beat the target'])
})

test('an unknown tool, a proposal with no template and one whose template is gone are refused before a run exists', async () => {
  await s.put('documentTemplates', 'dt-old', { ...OFFER, name: 'Old' })
  const kept = await s.start({ id: 'proposal', template: 'dt-old' }, 'Client notes: x')
  await s.report(await s.claim(kept.id), { type: 'failed', error: 'Cut off.' })
  await s.put('documentTemplates', 'dt-old', null)
  const before = await s.count()
  await refused(await s.ask({ id: 'mind-reader' }, 'x'), 422, 'tool_unknown', /no longer in Legan\. Choose another one/)
  await refused(await s.ask({ id: 'proposal' }, 'x'), 422, 'template_missing', /^Choose a document template\.$/)
  await refused(await s.ask({ id: 'proposal', template: 'dt-old' }, 'x'), 422, 'template_gone', /was deleted\. Choose another one\./)
  await refused(await s.post(`/api/runs/${kept.id}/rerun`, { requestId: 'again-gone' }), 422, 'template_gone', /was deleted/)
  assert.equal((await s.ask({ id: 'client-memo', template: 'x'.repeat(129) }, 'x')).status, 400)
  assert.equal(await s.count(), before)
})

test('a rerun and an answer to a question keep the tool; a later message has none', async () => {
  const tool = { id: 'proposal', template: 'dt-offer' }
  const first = await s.start(tool, 'Client notes: Two workshops', { sessionId: 'ses-chain' })
  await s.report(await s.claim(first.id), { type: 'failed', error: 'Cut off.' })
  const again = await runOf(await s.post(`/api/runs/${first.id}/rerun`, { requestId: 'chain-again' }))
  assert.deepEqual(again.tool, tool)
  await s.report(await s.claim(again.id), { type: 'question', text: 'Which start date?' })
  const answered = await runOf(await s.post(`/api/runs/${again.id}/answer`, { requestId: 'chain-answer', text: '10 February' }))
  assert.deepEqual(answered.tool, tool)
  const spec = await s.claim(answered.id)
  assert.match(parts(spec).rules, /from the template “Client proposal”/)
  await s.finish(spec, { 'report.md': '# Proposal\n\nStarts 10 February.\n' })
  assert.equal((await s.documentOf(`doc-${answered.id}`))?.['template'], 'dt-offer')
  const later = await s.start(null, 'Make it shorter', { sessionId: 'ses-chain' })
  assert.equal(later.tool, null)
  const { rules } = parts(await s.claim(later.id))
  assert.doesNotMatch(rules, /started the tool/)
  assert.match(rules, /already has the document “Proposal”/)
})

test('a tool on a work item with a document makes a second one and gives the first to the run only to read', async () => {
  await s.put('documents', 'doc-kept', { title: 'Old memo', issue: 'OPS-1', body: [{ type: 'p', id: 'k1', text: 'Keep me.' }] })
  await s.put('issues', 'OPS-1', { title: 'Lease', document: 'doc-kept' })
  const run = await s.start({ id: 'one-page-brief' }, 'Reader: Board', { issueId: 'OPS-1' })
  const spec = await s.claim(run.id)
  assert.deepEqual(spec.inputs.map(input => input.path), ['reference/Old memo.md'])
  await s.finish(spec, { 'report.md': '# Brief\n\nNew.\n' })
  assert.equal((await s.documentOf(`doc-${run.id}`))?.['title'], 'Brief')
  assert.match(JSON.stringify((await s.documentOf('doc-kept'))?.['body']), /Keep me\./)
})

test('a memo is still made, plain, after its template was deleted, and a template with no outline is told without one', async t => {
  const bare = await setup()
  t.after(() => bare.close())
  const { blocks: _blocks, ...older } = MEMO_TEMPLATE
  await bare.put('documentTemplates', 'consulting-memo', older)
  const first = await bare.start({ id: 'client-memo' }, 'Reader: Board')
  const told = await bare.claim(first.id)
  assert.match(parts(told).rules, /from the template “Consulting memo”/)
  assert.doesNotMatch(parts(told).rules, /outline|undefined/)
  await bare.report(told, { type: 'stopped' })
  await bare.put('documentTemplates', 'consulting-memo', null)
  const run = await bare.start({ id: 'client-memo' }, 'Reader: Board')
  const spec = await bare.claim(run.id)
  for (const rule of rulesOf('client-memo')) assert.ok(parts(spec).rules.includes(rule), rule)
  assert.doesNotMatch(parts(spec).rules, /from the template/)
  await bare.finish(spec, { 'report.md': '# Memo\n\nDone.\n' })
  const made = await bare.documentOf(`doc-${run.id}`)
  assert.deepEqual([made?.['title'], made?.['template']], ['Memo', undefined])
})

for (const router of [true, false]) {
  test(`with the rule on the server ${router ? 'on' : 'off'}, a tool start keeps its tool and gets the tool’s rules`, async () => {
    const routed = await setup({ router })
    try {
      const run = await routed.start({ id: 'client-memo' }, 'Client memo')
      assert.deepEqual([routed.platform.config.router, run.tool], [router, { id: 'client-memo' }])
      const { rules } = parts(await routed.claim(run.id))
      for (const rule of rulesOf('client-memo')) assert.ok(rules.includes(rule), rule)
    } finally {
      await routed.close()
    }
  })
}
