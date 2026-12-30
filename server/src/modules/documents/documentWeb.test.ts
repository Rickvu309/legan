import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { createPictures } from './pictures.ts'
import { png } from './pictures.testkit.ts'
import { createStore } from './store.ts'
import { BODY, outsideSetup, p, REPORT, SLIDES, TAB_A, TAB_B } from './testing/documents.ts'

const documentId = 'doc-1'
const address = `/api/documents/${documentId}/web`
const NO_WEB = 'You cannot use the web in this work, because part of it comes from someone else. If the request needs the web, do what the files allow'
const NOT_USED = [`${NO_WEB} and say in your answer that the web was not used.`]
const NEW_CHAT = [`${NO_WEB}, say in your answer that the web was not used, and tell the person directly: “This chat works without the web. To use the web, open the document in Legan and start a new chat from there.”`]

async function setup() {
  const s = await outsideSetup()
  const read = async (id = documentId) => (await s.records.get<string>(s.accountId, 'documents', id))?.data ?? undefined
  const webOf = async (id = documentId) => (await read(id))?.['web'] ?? null
  const change = async (op: 'patch' | 'put' | 'delete', data?: object, id = documentId) => {
    const [answer] = await s.sync(s.browser, [{ mutationId: randomUUID(), collection: 'documents', id, op, ...(data && { data }) }])
    return answer?.status
  }
  const newest = async () => (await s.versions(s.browser, documentId))[0]?.n ?? 0
  const answer = async (allowed: boolean, { requestId = randomUUID(), seen }: { requestId?: string; seen?: number } = {}) =>
    (await s.call(s.browser, 'POST', address, { requestId, allowed, seen: seen ?? await newest() })).status
  const allow = async (requestId: string = randomUUID()) => assert.equal(await answer(true, { requestId }), 200)
  const marked = (more: Record<string, unknown> = {}) => s.newDocument(s.browser, documentId, { title: 'Brief', body: BODY, outside: true, ...more })
  const keep = async (body: unknown, more: Record<string, unknown> = {}) => {
    const saved = await s.save(s.browser, documentId, { requestId: randomUUID(), baseRev: (await s.doc(s.accountId, documentId)).rev, body, ...more })
    assert.equal(saved.status, 'saved')
    return saved.version.n
  }
  const restore = (n: number) => s.ok(s.browser, 'POST', `/api/documents/${documentId}/versions/${n}/restore`, { requestId: randomUUID() })
  const reach = async (more: Parameters<typeof s.work>[0] = {}) => {
    const { spec } = await s.work({ documentId, ...more }, {})
    return [spec.mode, spec.web]
  }
  const told = async (more: Parameters<typeof s.work>[0] = {}) => (await s.work({ documentId, ...more }, {})).spec.prompt.split('\n').filter(line => line.startsWith('You cannot use the web'))
  const web = { by: s.accountId, at: s.platform.clock.now().toISOString(), covers: [documentId] }
  return { ...s, read, webOf, change, newest, answer, allow, marked, keep, restore, reach, told, web }
}

test('work on a marked document without an issue uses the web after the person allowed it, and not before', async () => {
  const s = await setup()
  await s.marked()
  assert.deepEqual(await s.reach(), ['outside', false])
  await s.allow()
  assert.deepEqual(await s.webOf(), s.web)
  assert.deepEqual(await s.reach(), ['outside', true])
  assert.equal(await s.answer(false), 200)
  assert.equal(await s.webOf(), null)
  assert.deepEqual(await s.reach(), ['outside', false])
})

test('a deck takes the same answer as a document', async () => {
  const s = await setup()
  await s.marked({ kind: 'deck', body: [], slides: SLIDES })
  assert.deepEqual(await s.reach(), ['outside', false])
  await s.allow()
  assert.deepEqual(await s.reach(), ['outside', true])
})

test('work already queued about a document keeps its own decision', async () => {
  const s = await setup()
  await s.marked()
  await s.ask(s.browser, documentId)
  await s.allow()
  const spec = await s.runner.claim()
  assert.deepEqual([spec.mode, spec.web], ['outside', false])
  await s.runner.finish(spec, {})
  assert.deepEqual(await s.reach(), ['outside', true])
})

test('only a marked document without an issue takes an answer', async () => {
  const s = await setup()
  assert.equal(await s.answer(true, { seen: 0 }), 404)
  await s.newDocument(s.browser, documentId, { title: 'Mine', body: BODY })
  assert.equal(await s.answer(true), 409)
  assert.equal(await s.webOf(), null)
  await s.issue('MKT-1')
  assert.equal(await s.change('patch', { outside: true, issue: 'MKT-1' }), 'applied')
  assert.equal(await s.answer(true), 409)
  assert.equal(await s.webOf(), null)
})

test('allowing the web for a document requires a signed-in person', async () => {
  const s = await setup()
  await s.marked()
  const headers = new Headers(s.browser.headers)
  headers.delete('cookie')
  const response = await s.app.request(address, { method: 'POST', headers, body: JSON.stringify({ requestId: 'allow', allowed: true, seen: 0 }) })
  assert.equal(response.status, 401)
  assert.equal(await s.webOf(), null)
})

test('only the person’s answer writes the web decision of a document', async () => {
  const s = await setup()
  await s.marked()
  assert.equal(await s.change('patch', { web: s.web }), 'refused')
  assert.equal(await s.change('put', { ...await s.read(), web: s.web }), 'refused')
  assert.equal(await s.webOf(), null)
})

test('an import holds no web decision', async () => {
  const s = await setup()
  assert.equal(await s.change('put', { title: 'Imported', body: BODY, outside: true, web: s.web }), 'refused')
  assert.equal(await s.read(), undefined)
})

test('a request and its work leave the web decision of their document as it was', async () => {
  const s = await setup()
  await s.marked()
  await s.ask(s.browser, documentId, { web: true, mode: 'work', allowed: true })
  const spec = await s.runner.claim()
  assert.deepEqual([spec.mode, spec.web], ['outside', false])
  await s.runner.finish(spec, REPORT)
  assert.equal((await s.versions(s.browser, documentId))[0]?.reason, 'agent')
  assert.equal(await s.webOf(), null)
  assert.deepEqual(await s.reach(), ['outside', false])
})

test('a copy of a document keeps the mark and has its own web decision', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  const original = await s.read()
  assert.deepEqual(original?.['web'], s.web)
  assert.equal(await s.change('put', original, 'doc-copy'), 'refused')
  await s.newDocument(s.browser, 'doc-copy', { title: 'Brief copy', body: original?.['body'], outside: true })
  assert.equal(await s.webOf('doc-copy'), null)
  assert.deepEqual(await s.reach({ documentId: 'doc-copy' }), ['outside', false])
  assert.deepEqual(await s.webOf(), s.web)
})

test('a restored version leaves the web decision off', async () => {
  const s = await setup()
  await s.marked()
  const first = await s.keep(TAB_A)
  await s.allow()
  assert.equal(await s.answer(false), 200)
  await s.restore(first)
  assert.equal(await s.webOf(), null)
  assert.deepEqual(await s.reach(), ['outside', false])
})

test('undoing deletion brings a document back with the answer it had', async () => {
  const s = await setup()
  await s.marked()
  for (const allowed of [false, true]) {
    if (allowed) await s.allow()
    const original = await s.read()
    assert.deepEqual(original?.['web'] ?? null, allowed ? s.web : null)
    assert.equal(await s.change('delete'), 'applied')
    if (!allowed) assert.equal(await s.change('put', { ...original, web: s.web }), 'refused')
    assert.equal(await s.change('put', original), 'applied')
    assert.deepEqual(await s.webOf(), allowed ? s.web : null)
  }
})

test('what an older page writes keeps the person’s answer about the web', async () => {
  const s = await setup()
  await s.marked()
  assert.equal((await s.call(s.browser, 'POST', address, { requestId: 'old', allowed: true })).status, 400)
  assert.equal(await s.webOf(), null)
  await s.allow()
  const { web: _web, ...older } = await s.read() ?? {}
  assert.equal(await s.change('put', { ...older, starred: true }), 'applied')
  assert.deepEqual(await s.webOf(), s.web)
})

test('the person’s own saves keep the permission, pasted words and a picture included', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  const { id: file } = await s.files.put(s.accountId, { name: 'plan.png', body: png(20, 20), source: 'channel' })
  const saves: Record<string, { body: unknown[]; more?: Record<string, unknown> }> = {
    typed: { body: TAB_A },
    pasted: { body: [...BODY, p('b9', 'Pasted notes from a mail.')] },
    renamed: { body: TAB_B, more: { title: 'Renamed' } },
    kept: { body: TAB_A, more: { newVersion: true } },
    picture: { body: [...BODY, { type: 'picture', id: 'pic', file, alt: 'Plan', width: 20, height: 20 }] },
  }
  for (const [name, { body, more }] of Object.entries(saves)) {
    await s.keep(body, more)
    assert.deepEqual(await s.webOf(), s.web, name)
  }
  assert.deepEqual(await s.reach(), ['outside', true])
})

test('a second text from someone else ends the permission until the person allows it again', async () => {
  const s = await setup()
  await s.marked()
  const request = randomUUID()
  await s.allow(request)
  await s.issue('MKT-1', { outside: true })
  await s.work({ issueId: 'MKT-1', documentId })
  assert.equal((await s.versions(s.browser, documentId))[0]?.reason, 'agent')
  assert.equal(await s.webOf(), null)
  await s.answer(true, { requestId: request })
  assert.equal(await s.webOf(), null)
  assert.deepEqual(await s.reach(), ['outside', false])
  await s.allow()
  assert.deepEqual(await s.reach(), ['outside', true])
})

test('a version written from a file that came through a channel ends the permission', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  const file = await s.files.put(s.accountId, { name: 'brief.txt', body: new TextEncoder().encode('Their words'), source: 'channel' })
  await s.work({ documentId, inputs: [{ fileId: file.id, path: 'inputs/brief.txt' }] })
  assert.equal(await s.webOf(), null)
  assert.deepEqual(await s.reach(), ['outside', false])
})

test('a version Legan writes from the marked document itself ends the permission too', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  const { spec } = await s.work({ documentId })
  assert.equal(spec.web, true)
  assert.equal(await s.webOf(), null)
})

test('a marked version put back ends the permission, and an unmarked one keeps it', async () => {
  const s = await setup()
  await s.newDocument(s.browser, documentId, { title: 'Mine', body: BODY })
  const own = await s.keep(TAB_A)
  assert.equal(await s.change('patch', { outside: true }), 'applied')
  const theirs = await s.keep(TAB_B, { newVersion: true })
  assert.notEqual(own, theirs)
  await s.allow()
  await s.restore(own)
  assert.deepEqual(await s.webOf(), s.web)
  await s.restore(theirs)
  assert.equal(await s.webOf(), null)
})

test('a yes counts for the text the person saw: newer text from someone else asks again, their own does not', async () => {
  const s = await setup()
  await s.marked()
  const before = await s.keep(TAB_A)
  await s.keep(TAB_B, { newVersion: true })
  assert.equal(await s.answer(true, { seen: before }), 200)
  assert.equal(await s.answer(false), 200)
  const seen = await s.newest()
  await s.issue('MKT-1', { outside: true })
  await s.work({ issueId: 'MKT-1', documentId })
  assert.equal(await s.answer(true, { seen }), 409)
  assert.equal(await s.webOf(), null)
  assert.equal(await s.answer(false, { seen }), 200)
  await s.allow()
  assert.deepEqual(await s.webOf(), s.web)
})

test('work on a document goes without the web once the permission has ended', async t => {
  const s = await setup()
  await s.marked()
  const theirs = await s.keep(TAB_A)
  await s.allow()
  const { origins } = s.files
  let ended = false
  t.mock.method(s.files, 'origins', async (...asked: Parameters<typeof origins>) => {
    if (!ended) {
      ended = true
      await s.restore(theirs)
    }
    return origins(...asked)
  })
  assert.deepEqual(await s.reach(), ['outside', false])
  assert.ok(ended)
  assert.equal(await s.webOf(), null)
})

test('a document that lost its mark starts without permission when it is marked again', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  await s.platform.db.tx(tx => s.records.unmarkInPlace(tx, s.accountId, 'documents', async () => [documentId]))
  const { id: file } = await s.files.put(s.accountId, { name: 'plan.png', body: png(20, 20), source: 'channel' })
  await s.keep([...BODY, { type: 'picture', id: 'pic', file, alt: 'Plan', width: 20, height: 20 }])
  assert.equal(await s.markOf(documentId), true)
  assert.equal(await s.webOf(), null)
})

test('work on an issue follows the issue’s answer and never the document’s', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  await s.issue('MKT-1', { document: documentId })
  assert.deepEqual(await s.reach({ issueId: 'MKT-1' }), ['outside', false])
  assert.ok(!(await s.records.get(s.accountId, 'issues', 'MKT-1'))?.data?.web)
  await s.records.allowWeb(s.accountId, 'MKT-1', { requestId: 'issue', allowed: true })
  assert.equal(await s.answer(false), 200)
  assert.deepEqual(await s.reach({ issueId: 'MKT-1' }), ['outside', true])
  assert.equal(await s.webOf(), null)
})

test('a document whose issue is private or deleted works without the web, whatever was allowed before', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  await s.issue('SHUT-1', { importedPrivate: true })
  assert.equal(await s.change('patch', { issue: 'SHUT-1' }), 'applied')
  const { run } = await s.ask(s.browser, documentId)
  assert.deepEqual([run.issueId, run.mode, run.web], [null, 'outside', false])
  await s.runner.finish(await s.runner.claim(), {})
  assert.equal(await s.answer(true), 409)
  const [gone] = await s.sync(s.browser, [{ mutationId: 'gone', collection: 'issues', id: 'SHUT-1', op: 'delete' }])
  assert.equal(gone?.status, 'applied')
  assert.deepEqual(await s.reach(), ['outside', false])
})

test('the permission stays in a chat that is only about its document', async () => {
  const s = await setup()
  await s.marked()
  assert.deepEqual(await s.reach({ sessionId: 'ses-a' }), ['outside', false])
  await s.allow()
  assert.deepEqual(await s.reach({ sessionId: 'ses-a' }), ['outside', true])
  assert.deepEqual(await s.reach({ sessionId: 'ses-a' }), ['outside', true])
})

test('a chat about two documents works without the web, and a new chat about the allowed one uses it', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  await s.newDocument(s.browser, 'doc-b', { title: 'Another brief', body: BODY, outside: true })
  assert.deepEqual(await s.reach({ sessionId: 'ses-b', documentId: 'doc-b' }), ['outside', false])
  assert.deepEqual(await s.reach({ sessionId: 'ses-b' }), ['outside', false])
  assert.deepEqual(await s.reach({ sessionId: 'ses-new' }), ['outside', true])
})

test('a chat that began with a file from a channel works without the web', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  const file = await s.files.put(s.accountId, { name: 'brief.txt', body: new TextEncoder().encode('Their words'), source: 'channel' })
  await s.work({ sessionId: 'ses-file', inputs: [{ fileId: file.id, path: 'inputs/brief.txt' }] }, {})
  assert.deepEqual(await s.reach({ sessionId: 'ses-file' }), ['outside', false])
})

test('a chat that wrote a document from a channel’s file works without the web, and a new chat about the document uses it', async () => {
  const s = await setup()
  const file = await s.files.put(s.accountId, { name: 'brief.txt', body: new TextEncoder().encode('Their words'), source: 'channel' })
  const { run } = await s.work({ sessionId: 'ses-made', inputs: [{ fileId: file.id, path: 'inputs/brief.txt' }] })
  const made = `doc-${run.id}`
  assert.equal(await s.markOf(made), true)
  assert.equal((await s.call(s.browser, 'POST', `/api/documents/${made}/web`, { requestId: 'made', allowed: true, seen: 1 })).status, 200)
  assert.deepEqual(await s.reach({ sessionId: 'ses-made', documentId: made }), ['outside', false])
  assert.deepEqual(await s.reach({ documentId: made }), ['outside', true])
})

test('work in a project uses the web only when it is the document’s own project', async () => {
  const s = await setup()
  const made = await s.sync(s.browser, ['p-own', 'p-other'].map(id => ({ mutationId: id, collection: 'projects', id, op: 'put', data: { name: id } })))
  assert.deepEqual(made.map(({ status }) => status), ['applied', 'applied'])
  await s.marked()
  await s.allow()
  assert.deepEqual(await s.reach({ projectId: 'p-other' }), ['outside', false])
  assert.equal(await s.change('patch', { project: 'p-own' }), 'applied')
  assert.deepEqual(await s.reach({ projectId: 'p-other', sessionId: 'ses-project' }), ['outside', false])
  assert.deepEqual(await s.reach({ sessionId: 'ses-project' }), ['outside', false])
  assert.deepEqual(await s.reach({ projectId: 'p-own' }), ['outside', true])
  assert.deepEqual(await s.reach(), ['outside', true])
})

test('the permission counts while the document is marked', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  await s.platform.db.tx(tx => s.records.unmarkInPlace(tx, s.accountId, 'documents', async () => [documentId]))
  assert.deepEqual(await s.webOf(), s.web)
  const file = await s.files.put(s.accountId, { name: 'brief.txt', body: new TextEncoder().encode('Their words'), source: 'channel' })
  assert.deepEqual(await s.reach({ inputs: [{ fileId: file.id, path: 'inputs/brief.txt' }] }), ['outside', false])
})

test('a change by another person ends the permission', async () => {
  const s = await setup()
  const { accountId: colleague } = await testSignIn(s.app, s.platform)
  await s.nameWorkspace()
  const members = membersFor(s.platform.db, s.accountId)
  await members.allowSeveral()
  await members.join(colleague, 'Member')
  await s.marked({ owner: s.accountId, visibility: 'Workspace', access: [{ person: colleague, role: 'Can edit' }] })
  await s.allow()
  const store = createStore(s.platform, s.records, async () => false, async () => [], createPictures(s.files), s.files, async () => null)
  const saveAs = async (by: AccountId, body: unknown) => (await store.save({ workspace: s.accountId, person: by }, documentId, { requestId: randomUUID(), baseRev: (await s.doc(s.accountId, documentId)).rev, body })).status
  assert.equal(await saveAs(s.accountId, TAB_A), 'saved')
  assert.deepEqual(await s.webOf(), s.web)
  assert.equal(await saveAs(colleague, TAB_B), 'saved')
  assert.equal(await s.webOf(), null)
})

test('a chat that wrote the document tells the person to start a new chat from the document, once the web is allowed there', async () => {
  const s = await setup()
  const file = await s.files.put(s.accountId, { name: 'brief.txt', body: new TextEncoder().encode('Their words'), source: 'channel' })
  const { run } = await s.work({ sessionId: 'ses-made', inputs: [{ fileId: file.id, path: 'inputs/brief.txt' }] })
  const made = `doc-${run.id}`
  assert.deepEqual(await s.told({ sessionId: 'ses-made', documentId: made }), NOT_USED)
  assert.equal((await s.call(s.browser, 'POST', `/api/documents/${made}/web`, { requestId: 'made', allowed: true, seen: 1 })).status, 200)
  assert.deepEqual(await s.told({ sessionId: 'ses-made', documentId: made }), NEW_CHAT)
  assert.deepEqual(await s.told({ documentId: made }), [])
})

test('a chat that is also about another document or project tells the person the same', async () => {
  const s = await setup()
  await s.sync(s.browser, [{ mutationId: 'p-other', collection: 'projects', id: 'p-other', op: 'put', data: { name: 'Other' } }])
  await s.marked()
  await s.allow()
  await s.newDocument(s.browser, 'doc-b', { title: 'Another brief', body: BODY, outside: true })
  assert.deepEqual(await s.told({ sessionId: 'ses-b', documentId: 'doc-b' }), NOT_USED)
  assert.deepEqual(await s.told({ sessionId: 'ses-b' }), NEW_CHAT)
  assert.deepEqual(await s.told({ projectId: 'p-other' }), NEW_CHAT)
})

test('a chat that began on the document uses the web once it is allowed', async () => {
  const s = await setup()
  await s.marked()
  assert.deepEqual(await s.told({ sessionId: 'ses-a' }), NOT_USED)
  await s.allow()
  assert.deepEqual(await s.told({ sessionId: 'ses-a' }), [])
  assert.equal(await s.answer(false), 200)
  assert.deepEqual(await s.told({ sessionId: 'ses-a' }), NOT_USED)
})

test('work on a document has the web when a computer takes it, also in a chat that goes on', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  for (const message of ['Write a memo', 'Continue']) {
    const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-wait', agent: 'claude', documentId, message })
    assert.equal(run.web, true)
    const spec = await s.runner.claim()
    assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'outside', true])
    await s.runner.finish(spec, {})
  }
})

test('waiting work on a document goes without the web once the permission has ended', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-wait', agent: 'claude', documentId, message: 'Write a memo' })
  assert.equal(run.web, true)
  assert.equal(await s.answer(false), 200)
  assert.deepEqual(await s.runner.poll(), [])
  const spec = await s.runner.claim()
  assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'outside', false])
  assert.deepEqual(spec.prompt.split('\n').filter(line => line.startsWith('You cannot use the web')), NOT_USED)
})

test('waiting work on a document keeps the web when another source is deleted', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  await s.newDocument(s.browser, 'doc-b', { title: 'Another brief', body: BODY })
  const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-wait', agent: 'claude', documentId, sources: ['doc-b'], message: 'Write a memo' })
  assert.equal(run.web, true)
  assert.equal(await s.change('delete', undefined, 'doc-b'), 'applied')
  assert.deepEqual(await s.runner.poll(), [])
  const spec = await s.runner.claim()
  assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'outside', true])
  assert.doesNotMatch(spec.prompt, /You cannot use the web/)
})

test('work that is prepared again gives the advice that fits the document then', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  for (const id of ['doc-b', 'doc-c']) await s.newDocument(s.browser, id, { title: 'Another brief', body: BODY, outside: true })
  await s.work({ sessionId: 'ses-b', documentId: 'doc-b' }, {})
  const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-b', agent: 'claude', documentId, sources: ['doc-c'], message: 'Write a memo' })
  const first = await s.runner.claim()
  assert.equal(first.id, run.id)
  assert.deepEqual(first.prompt.split('\n').filter(line => line.startsWith('You cannot use the web')), NEW_CHAT)
  assert.equal(await s.answer(false), 200)
  assert.equal(await s.change('delete', undefined, 'doc-c'), 'applied')
  s.platform.clock.advance(30_000)
  assert.deepEqual(await s.runner.poll(), [])
  const spec = await s.runner.claim()
  assert.deepEqual([spec.id, spec.web], [run.id, false])
  assert.deepEqual(spec.prompt.split('\n').filter(line => line.startsWith('You cannot use the web')), NOT_USED)
})

test('waiting work no longer advises a new chat once the permission has ended, also when the request quotes that advice', async () => {
  const s = await setup()
  await s.marked()
  await s.allow()
  await s.newDocument(s.browser, 'doc-b', { title: 'Another brief', body: BODY, outside: true })
  await s.work({ sessionId: 'ses-b', documentId: 'doc-b' }, {})
  const quote = 'To use the web, open the document in Legan and start a new chat from there.'
  const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-b', agent: 'claude', documentId, message: `You told me: “This chat works without the web. ${quote}” Why?` })
  assert.equal(await s.answer(false), 200)
  assert.deepEqual(await s.runner.poll(), [])
  const spec = await s.runner.claim()
  assert.deepEqual([spec.id, spec.web], [run.id, false])
  assert.deepEqual(spec.prompt.split('\n').filter(line => line.startsWith('You cannot use the web')), NOT_USED)
  assert.match(spec.prompt, /You told me: “This chat works without the web/)
})
