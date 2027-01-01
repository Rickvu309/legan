import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { testSignIn } from './modules/identity/index.ts'
import type { RunSpec } from './modules/machines/index.ts'
import { hasAsked, wantsToAsk } from './modules/subagents/testing/wishes.ts'
import type { RunId } from './platform/index.ts'
import { eachForItsOwn, holdsNone, listening, secretsOf, twoAccounts, way, type Ask, type At, type Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'

const MARKED = { document: 'Heronsgate', chat: 'Kittiwake', issue: 'Marshwood', file: 'Saltmarsh' }
const OTHER = { document: 'Plain page', chat: 'Plain talk', issue: 'Plain issue', file: 'Plain notes' }
const WORDS = Object.values(MARKED)

const two = await twoAccounts()
const { app, direct, platform, fresh, first, second, send } = two
platform.config.invitesOpenFor = 'all'

const paragraph = (text: string) => [{ id: 'b1', type: 'p', text }]
const notes = (text: string) => {
  const form = new FormData()
  form.set('file', new Blob([text], { type: 'text/plain' }), 'notes.txt')
  return form
}
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const drawing = () => {
  const form = new FormData()
  form.set('file', new Blob([Buffer.from(DOT, 'base64')], { type: 'image/png' }), 'plan.png')
  return form
}

async function draws({ tools }: RunSpec, title: string) {
  assert.ok(tools, 'the run was given no slide tools')
  const headers = { authorization: `Bearer ${tools.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }
  const call = async (name: string, given: object) => {
    const { status, text } = await send('POST', { path: '/decks/tools', headers, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: given } } })
    assert.ok(status === 200 && !text.includes('"isError":true'), text)
    return text
  }
  const deck = /deck\\?":\s*\\?"([^"\\]+)/.exec(await call('airdesign_get_app_state', {}))?.[1]
  await call('airdesign_execute', { deck, script: `update({ target: "s:4", text: ${JSON.stringify(title)} })` })
}

const startsParts = (isOn: boolean) => { platform.config.subagents = { ...platform.config.subagents, mode: isOn ? 'on' : 'off', on: () => isOn } }

async function sample(who: Person, words: typeof MARKED) {
  const { name, ids, ok, put, all } = who
  Object.assign(ids, { slug: `${name}-office`, portal: `${name}-portal`, issue: `${name}-issue`, plan: `${name}-plan`, upload: `${name}-upload`, session: `${name}-session`, second: `${name}-asks`, third: `${name}-record`, request: `${name}-request`, change: `${name}-change` })
  const at = who.at
  await ok('POST', '/auth/workspace', { name: `${name} office`, slug: at('slug') })
  await put('projects', at('portal'), { id: at('portal'), name: `${words.issue} portal` })
  await ok('POST', '/sync/mutations', { mutations: [{ mutationId: at('change'), collection: 'issues', id: at('issue'), op: 'put', data: { title: words.issue, description: words.issue, project: at('portal'), status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [] } }] })
  await put('documents', at('plan'), { title: words.document, body: paragraph(words.document) })
  ids['file'] = (await ok<{ id: string }>('POST', '/files', notes(words.file), { 'idempotency-key': at('upload') })).id
  const registered = await direct.request('/oauth/register', { method: 'POST', body: JSON.stringify({ client_name: 'Agent', redirect_uris: ['https://agent.example.com/cb'] }) })
  const { client_id } = (await registered.json()) as { client_id: string }
  const verifier = 'v'.repeat(43)
  const query = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: 'https://agent.example.com/cb', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' })
  const opened = async () => {
    const { ask } = await ok<{ ask: string }>('POST', '/grants/ask', { query: `${query}` })
    await ok('POST', '/grants/open', { ask })
    return ask
  }
  const { to } = await ok<{ to: string }>('POST', '/grants/answer', { ask: await opened(), choice: { workspace: who.accountId, level: 'act', projects: [at('portal')], repositories: [] } })
  const token = await direct.request('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `${new URLSearchParams({ grant_type: 'authorization_code', client_id, code: new URL(to).searchParams.get('code') ?? '', code_verifier: verifier })}` })
  assert.equal(token.status, 200)
  ids['connection'] = (await ok<{ connections: { id: string }[] }>('GET', '/grants/connections')).connections[0]?.id ?? ''
  ids['ask'] = await opened()
  const rev = (await all('documents')).find(({ id }) => id === at('plan'))?.rev
  await ok('POST', `/documents/${at('plan')}/save`, { requestId: fresh(), baseRev: rev, title: words.document, body: paragraph(`${words.document}, second text`), newVersion: true })

  const picture = (await ok<{ id: string }>('POST', '/files', drawing(), { 'idempotency-key': `${name}-picture` })).id
  const album = { title: words.document, body: [{ type: 'picture', id: 'pic', file: picture, alt: '', width: 1, height: 1 }] }
  Object.assign(ids, { picture, album: `${name}-album`, person: who.accountId })
  await put('documents', at('album'), album)
  await ok('POST', `/documents/${at('album')}/save`, { requestId: fresh(), baseRev: (await all('documents')).find(({ id }) => id === at('album'))?.rev, ...album, newVersion: true })
  await ok('POST', '/members/invitations', { name: 'Guest', address: `${name}-guest@kestrel.example`, role: 'Member' })
  ids['invitation'] = (await ok<{ invitations: { id: string }[] }>('GET', '/members/invitations')).invitations[0]?.id ?? ''

  const computer = await standInComputer(two, who, `${name} desk`)
  ids['computer'] = computer.machineId
  await ok('PUT', `/machines/${computer.machineId}/at-once`, { atOnce: 4 })
  ids['account'] = await computer.connect()
  const start = async (body: object) => {
    const { run } = await ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId: at('session'), message: words.chat, agent: 'claude', model: 'haiku', machineId: computer.machineId, ...body })
    return { id: run.id, spec: await computer.next(({ id }) => id === run.id) }
  }
  const done = await start({ requestId: at('request'), issueId: at('issue'), files: [{ fileId: at('file') }] })
  await computer.report(done.spec, { type: 'started' }, { type: 'text', text: words.chat }, { type: 'done', text: words.chat, files: [] })
  const waits = await start({ sessionId: `${name}-asks` })
  await computer.report(waits.spec, { type: 'started' }, { type: 'question', text: `${words.chat}?` })
  const record = await start({ sessionId: `${name}-record`, issueId: at('issue'), tool: { id: 'meeting-record' } })
  const files = [await computer.upload(record.spec, 'report.md', `# Record\n\n${words.document}.\n`), await computer.upload(record.spec, 'checks.json', JSON.stringify({ checks: [], issues: [{ title: `${words.issue} step` }] }))]
  await computer.report(record.spec, { type: 'started' }, { type: 'done', text: 'Written.', files })
  const drawn = await start({ sessionId: `${name}-slides`, message: 'Make slides' })
  await draws(drawn.spec, words.document)
  await computer.report(drawn.spec, { type: 'started' }, { type: 'done', text: 'Drawn.', files: [] })
  const open = await start({ sessionId: `${name}-workplace`, files: [{ fileId: at('file') }] })
  await computer.report(open.spec, { type: 'started' }, { type: 'text', text: words.chat })
  startsParts(true)
  await put('settings', 'computer', { agent: 'claude', models: {}, subagents: { on: true } })
  const part = await two.subagents.start(who.accountId, { run: open.id as RunId, key: 'part', title: `${words.chat} part`, task: words.chat })
  assert.ok(part.ok, JSON.stringify(part))
  const { run: partRun } = part.subagent
  await computer.report(await computer.next(({ id }) => id === partRun), { type: 'started' }, { type: 'done', text: words.chat, files: [] })
  startsParts(false)
  const { waiting } = await ok<{ waiting: { id: string } }>('POST', '/runs', { requestId: `${name}-later`, sessionId: `${name}-workplace`, message: words.chat, waits: true })
  Object.assign(ids, { waiting: waiting.id, later: `${name}-later` })
  ids['wish'] = `wish_${name}`
  await wantsToAsk(platform, { id: at('wish'), person: who.accountId, main: `${name}-workplace`, asked: at('session'), run: open.id as RunId, message: words.chat })
  ids['talk'] = await hasAsked(platform, { person: who.accountId, main: `${name}-workplace`, asked: at('session'), by: open.id as RunId, run: done.id as RunId })
  Object.assign(ids, { part: part.subagent.session, main: `${name}-workplace`, run: done.id, waits: waits.id, open: open.id, drawn: drawn.id, deck: `deck-${drawn.id}`, report: `doc-${record.id}` })

  platform.clock.advance(61_000)
  await testSignIn(app, platform, `${name}@kestrel.example`)
  const { sessions } = await ok<{ sessions: Array<{ id: string; current: boolean }> }>('GET', '/auth/sessions')
  ids['signIn'] = sessions.find(({ current }) => !current)?.id ?? ''
  return { computer, open: open.spec }
}

const { computer: desk } = await sample(first, MARKED)
const { computer: device, open: lease } = await sample(second, OTHER)
startsParts(true)
for (const computer of [desk, device]) await computer.claim()

const run = (more: object) => ({ path: '/runs', body: { requestId: fresh(), sessionId: fresh(), message: 'Hello', agent: 'claude', model: 'haiku', ...more } })
const choice = (more: object) => ({ path: '/runs/resolve', body: { kind: 'chat', ...more } })
const asking = (own: At, more: object) => ({ path: `/documents/${own('plan')}/ask`, body: { requestId: fresh(), sessionId: fresh(), message: 'Make it shorter.', agent: 'claude', model: 'haiku', ...more } })
const chosen = (of: At) => ({ source: `${of('account')}/1`, machine: of('computer'), model: 'haiku' })
const change = (more: object) => ({ path: '/sync/mutations', body: { mutations: [{ mutationId: fresh(), collection: 'issues', ...more }] } })
const edit = { requestId: 'edit-1', edit: { kind: 'text', node: 'n1', was: 'a', text: 'b' } }

const WAYS = [
  way('GET /api/auth/session', () => ({ path: '/auth/session' })),
  way('GET /api/auth/sessions', () => ({ path: '/auth/sessions' })),
  way('POST /api/auth/confirm', () => ({ path: '/auth/confirm' })),
  way('POST /api/auth/confirm/verify', () => ({ path: '/auth/confirm/verify', body: { code: '000000' } })),
  way('POST /api/auth/workspace', (_at, own) => ({ path: '/auth/workspace', body: { name: `${own('slug').replace('-', ' ')}`, slug: own('slug') } })),
  way('PATCH /api/auth/workspace', (_at, own) => ({ path: '/auth/workspace', body: { name: `${own('slug')} two` } })),
  way('GET /api/auth/workspaces', () => ({ path: '/auth/workspaces' })),
  way('GET /api/auth/invitations', () => ({ path: '/auth/invitations' })),
  way('POST /api/auth/invitations/:id', at => ({ path: `/auth/invitations/${at('invitation')}`, body: { accept: false } })),
  way('GET /api/members/invitations', () => ({ path: '/members/invitations' })),
  way('POST /api/members/invitations', () => ({ path: '/members/invitations', body: { name: 'Another guest', address: 'another-guest@kestrel.example', role: 'Member' } })),
  way('DELETE /api/members/invitations/:id', at => ({ path: `/members/invitations/${at('invitation')}` })),
  way('PATCH /api/members/:person', at => ({ path: `/members/${at('person')}`, body: { role: 'Admin' } })),
  way('DELETE /api/members/:person', at => ({ path: `/members/${at('person')}` })),
  way('POST /api/grants/open', at => ({ path: '/grants/open', body: { ask: at('ask') } })),
  way('POST /api/grants/answer', at => ({ path: '/grants/answer', body: { ask: at('ask'), choice: null } })),
  way('POST /api/grants/answer', at => ({ path: '/grants/answer', body: { ask: at('ask'), choice: { workspace: at('person'), level: 'read', projects: [at('portal')], repositories: [] } } })),
  way('GET /api/grants', () => ({ path: '/grants' })),
  way('GET /api/grants/connections/:id/actions', at => ({ path: `/grants/connections/${at('connection')}/actions` })),
  way('POST /api/grants/connections/:id/undo', at => ({ path: `/grants/connections/${at('connection')}/undo`, body: { target: 'one' } })),
  way('GET /api/grants/connections', () => ({ path: '/grants/connections' })),
  way('PATCH /api/grants/connections/:id', at => ({ path: `/grants/connections/${at('connection')}`, body: { level: 'read', projects: 'all', repositories: 'all', seen: 'any' } })),
  way('DELETE /api/grants/connections/:id', at => ({ path: `/grants/connections/${at('connection')}` })),
  way('GET /api/needs', () => ({ path: '/needs' })),
  way('POST /api/needs/page-error', () => ({ path: '/needs/page-error', body: { page: 'home', whole: false, kind: 'other', build: null, file: null, line: null, column: null } })),
  way('GET /api/sync/snapshot', () => ({ path: '/sync/snapshot' })),
  way('GET /api/sync/project-history', () => ({ path: '/sync/project-history?zone=UTC' })),
  way('POST /api/sync/mutations', at => change({ id: at('issue'), op: 'patch', data: { title: 'Another title' } })),
  way('POST /api/sync/mutations', (at, own) => change({ mutationId: at('change'), id: own('issue'), op: 'patch', data: { title: 'Another title' } })),
  way('POST /api/issues/:id/web', at => ({ path: `/issues/${at('issue')}/web`, body: { requestId: fresh(), allowed: true } })),
  way('GET /api/files/:id', at => ({ path: `/files/${at('file')}` })),
  way('GET /api/files/:id/text', at => ({ path: `/files/${at('file')}/text` })),
  way('POST /api/files', at => ({ path: '/files', body: notes('Another text'), headers: { 'idempotency-key': at('upload') } })),
  way('GET /api/runs/tokens', () => ({ path: '/runs/tokens?from=2026-12-10&days=7&zone=UTC' })),
  way('GET /api/runs/order/accounts', () => ({ path: '/runs/order/accounts' })),
  way('GET /api/runs/:id', at => ({ path: `/runs/${at('run')}` })),
  way('GET /api/runs/:id/events', at => ({ path: `/runs/${at('run')}/events` })),
  way('POST /api/runs/:id/answer', at => ({ path: `/runs/${at('waits')}/answer`, body: { requestId: fresh(), text: 'Yes.' } })),
  way('POST /api/runs/:id/rerun', at => ({ path: `/runs/${at('run')}/rerun`, body: { requestId: fresh() } })),
  way('POST /api/runs/:id/move', at => ({ path: `/runs/${at('open')}/move`, body: { pick: { ...chosen(at), model: 'sonnet' } } })),
  way('POST /api/runs/:id/move/cancel', at => ({ path: `/runs/${at('open')}/move/cancel`, body: {} })),
  way('GET /api/subagents/chats/:id', at => ({ path: `/subagents/chats/${at('main')}` })),
  way('GET /api/subagents/chats/:id', at => ({ path: `/subagents/chats/${at('part')}` })),
  way('POST /api/subagents/chats/:id/stop', at => ({ path: `/subagents/chats/${at('part')}/stop`, body: {} })),
  way('POST /api/subagents/chats/:id/stop-all', at => ({ path: `/subagents/chats/${at('main')}/stop-all`, body: {} })),
  way('POST /api/subagents/chats/:id/wishes/:wish/yes', at => ({ path: `/subagents/chats/${at('main')}/wishes/${at('wish')}/yes` })),
  way('POST /api/subagents/chats/:id/wishes/:wish/yes', (at, own) => ({ path: `/subagents/chats/${own('main')}/wishes/${at('wish')}/yes` })),
  way('POST /api/subagents/chats/:id/wishes/:wish/no', at => ({ path: `/subagents/chats/${at('main')}/wishes/${at('wish')}/no` })),
  way('POST /api/subagents/chats/:id/wishes/:wish/no', (at, own) => ({ path: `/subagents/chats/${own('main')}/wishes/${at('wish')}/no` })),
  way('POST /api/subagents/chats/:id/move-suggestions/:suggestion/dismiss', at => ({ path: `/subagents/chats/${at('main')}/move-suggestions/${at('wish')}/dismiss` })),
  way('POST /api/subagents/chats/:id/move-suggestions/:suggestion/dismiss', (at, own) => ({ path: `/subagents/chats/${own('main')}/move-suggestions/${at('wish')}/dismiss` })),
  way('GET /api/subagents/chats/:id/talks', at => ({ path: `/subagents/chats/${at('main')}/talks` })),
  way('GET /api/subagents/chats/:id/talks', at => ({ path: `/subagents/chats/${at('session')}/talks` })),
  way('POST /api/subagents/chats/:id/talks/:talk/stop', at => ({ path: `/subagents/chats/${at('main')}/talks/${at('talk')}/stop` })),
  way('POST /api/subagents/chats/:id/talks/:talk/stop', (at, own) => ({ path: `/subagents/chats/${own('main')}/talks/${at('talk')}/stop` })),
  way('GET /api/subagents/talks/:talk', at => ({ path: `/subagents/talks/${at('talk')}` })),
  way('GET /api/runs/waiting/:id', at => ({ path: `/runs/waiting/${at('waiting')}` })),
  way('POST /api/runs/waiting/:id/send', at => ({ path: `/runs/waiting/${at('waiting')}/send`, body: {} })),
  way('POST /api/runs/waiting/:id/now', at => ({ path: `/runs/waiting/${at('waiting')}/now`, body: {} })),
  way('POST /api/runs/waiting/:id/remove', at => ({ path: `/runs/waiting/${at('waiting')}/remove`, body: {} })),
  way('POST /api/runs/:id/stop', at => ({ path: `/runs/${at('open')}/stop`, body: {} })),
  way('POST /api/documents/:id/ask', (at, own) => asking(own, { sessionId: at('second') })),
  way('POST /api/runs', at => run({ files: [{ fileId: at('file') }] })),
  way('POST /api/runs', at => run({ issueId: at('issue') })),
  way('POST /api/runs', at => run({ documentId: at('plan') })),
  way('POST /api/runs', at => run({ projectId: at('portal') })),
  way('POST /api/runs', at => ({ path: '/runs', body: { requestId: fresh(), sessionId: fresh(), message: 'Hello', pick: chosen(at) } })),
  way('POST /api/runs', at => run({ sessionId: at('third') })),
  way('POST /api/runs', at => run({ sources: [at('issue')] })),
  way('POST /api/runs', at => run({ quote: { run: at('run'), document: null } })),
  way('POST /api/runs', at => run({ quote: { run: null, document: at('plan') } })),
  way('POST /api/runs', at => run({ sessionId: at('session'), insteadOf: [at('request')] })),
  way('POST /api/runs', at => run({ requestId: at('request') })),
  way('POST /api/runs', at => run({ sessionId: at('main'), waits: true })),
  way('POST /api/runs', at => run({ insteadOf: [at('later')], waits: true })),
  way('POST /api/runs', at => run({ requestId: at('later'), waits: true })),
  way('POST /api/runs/resolve', at => choice({ issueId: at('issue') })),
  way('POST /api/runs/resolve', at => choice({ documentId: at('plan') })),
  way('POST /api/runs/resolve', at => choice({ projectId: at('portal') })),
  way('POST /api/runs/resolve', at => choice({ sessionId: at('session') })),
  way('POST /api/runs/chats/:id/web', at => ({ path: `/runs/chats/${at('session')}/web`, body: { requestId: fresh(), allowed: false } })),
  way('POST /api/runs/resolve', at => choice({ sources: [at('issue')] })),
  way('POST /api/runs/resolve', at => choice({ files: [{ fileId: at('file') }] })),
  way('POST /api/runs/resolve', at => choice({ pick: chosen(at) })),
  way('GET /api/decks/runs/:id', at => ({ path: `/decks/runs/${at('drawn')}` })),
  way('GET /api/documents/:id/versions', at => ({ path: `/documents/${at('plan')}/versions` })),
  way('GET /api/documents/:id/versions/:n', at => ({ path: `/documents/${at('plan')}/versions/1` })),
  way('GET /api/documents/:id/versions/:n/files/:file', at => ({ path: `/documents/${at('album')}/versions/1/files/${at('picture')}` })),
  way('GET /api/documents/:id/versions/:n/slides', at => ({ path: `/documents/${at('deck')}/versions/1/slides` })),
  way('GET /api/documents/:id/slides', at => ({ path: `/documents/${at('deck')}/slides` })),
  way('POST /api/documents/:id/slides/edit', at => ({ path: `/documents/${at('deck')}/slides/edit`, body: edit })),
  way('GET /api/documents/:id/export', at => ({ path: `/documents/${at('plan')}/export` })),
  way('GET /api/documents/:id/export', at => ({ path: `/documents/${at('plan')}/export?format=pdf` })),
  way('POST /api/documents/:id/versions/:n/proposals/:proposal', at => ({ path: `/documents/${at('report')}/versions/1/proposals/p1`, body: { decision: 'decline', person: 'me' } })),
  way('POST /api/documents/:id/ask', (at, own) => ({ ...asking(own, {}), path: `/documents/${at('plan')}/ask` })),
  way('POST /api/documents/:id/ask', (at, own) => asking(own, { issueId: at('issue') })),
  way('POST /api/documents/:id/ask', (at, own) => asking(own, { pick: chosen(at) })),
  way('POST /api/documents/:id/versions/:n/restore', at => ({ path: `/documents/${at('plan')}/versions/1/restore`, body: { requestId: fresh() } })),
  way('POST /api/documents/:id/save', at => ({ path: `/documents/${at('plan')}/save`, body: { requestId: fresh(), baseRev: 1, title: 'Another title', body: paragraph('Another text') } })),
  way('POST /api/documents/:id/web', at => ({ path: `/documents/${at('plan')}/web`, body: { requestId: fresh(), allowed: false, seen: 1 } })),
  way('POST /api/sync/mutations', at => change({ id: at('issue'), op: 'delete' })),
  way('DELETE /api/auth/sessions/:id', at => ({ path: `/auth/sessions/${at('signIn')}` })),
  way('DELETE /api/auth/sessions', () => ({ path: '/auth/sessions' })),
]

test('each address of a run answers the computer that has the run', async () => {
  const id = first.at('open')
  const asks: ReadonlyArray<[method: string, of: (run: string) => Ask]> = [
    ['GET', of => ({ path: `/runner/runs/${of}/inputs/${first.at('file')}` })],
    ...[{}, { leaseToken: lease.leaseToken }].flatMap((held): Array<[string, (run: string) => Ask]> => [
      ['POST', of => ({ path: `/runner/runs/${of}/names`, body: held })],
      ['POST', of => ({ path: `/runner/runs/${of}/code`, body: held })],
      ['POST', of => ({ path: `/runner/runs/${of}/events`, body: { ...held, events: [{ seq: 1000, type: 'text', text: 'Hello' }] } })],
      ['POST', of => {
        const body = notes('Another text')
        for (const [name, value] of Object.entries({ path: 'report.md', ...held })) body.set(name, value)
        return { path: `/runner/runs/${of}/artifacts`, body }
      }],
    ]),
  ]
  const before = await first.ask('GET', { path: `/runs/${id}/events` })
  const secrets = secretsOf(first, WORDS)
  for (const [method, of] of asks) {
    const [theirs, none] = await Promise.all([id, `run_${'0'.repeat(26)}`].map(async each => {
      const answer = await send(method, { ...of(each), headers: device.headers })
      return { ...answer, text: answer.text.replaceAll(each, '<asked>') }
    }))
    assert.ok(theirs && theirs.status >= 400, `${method} ${of('<run>').path}: ${theirs?.status}`)
    assert.deepEqual(theirs, none, of('<run>').path)
    holdsNone(theirs.text, secrets, of('<run>').path)
  }
  assert.deepEqual(await first.ask('GET', { path: `/runs/${id}/events` }), before)
})

test('the address of a workspace is one account’s, and another account is told only that it is taken', async () => {
  const slug = first.at('slug')
  const secrets = secretsOf(first, WORDS)
  const { host } = new URL(platform.config.siteOrigin)
  const { status, text } = await send('PATCH', { path: '/auth/workspace', headers: second.headers, body: { slug } })
  assert.equal(status, 409)
  assert.deepEqual(JSON.parse(text), { error: { code: 'slug_taken', message: `${host}/${slug} is taken. Try ${host}/${slug}-2.`, suggestion: `${slug}-2` } })
  holdsNone(text.replaceAll(slug, ''), secrets, 'PATCH /auth/workspace')
})

test('the stream of changes brings each account its own changes', async () => {
  const said = await listening(two, second, '/sync/stream', async () => {
    await first.put('issues', 'first-later', { title: MARKED.issue, status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [] })
    await second.put('issues', 'second-later', { title: 'Plain later issue', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [] })
  }, 'Plain later issue')
  holdsNone(said, secretsOf(first, [...WORDS, 'first-later']), 'GET /sync/stream')
})

test('each office address answers for its own account', () => eachForItsOwn(two, 'office', WAYS, { words: WORDS, heard: ['GET /api/sync/stream'] }))
