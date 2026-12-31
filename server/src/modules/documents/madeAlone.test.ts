import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { copiesIn, keepCopy } from './copies.ts'
import { LIMITS } from './model.ts'
import { outsideSetup } from './testing/documents.ts'

type Data = Record<string, unknown>

test('a private copy with a digest starting in underscore can be found without storing the person’s id', async () => {
  const { accountId: workspace, records, platform: { db, clock } } = await outsideSetup()
  const person = newId('acct')
  const session = 'copy-session'
  const document = 'page-49'
  await db.tx(tx => keepCopy(tx, records, { workspace, person }, session, document, 'private-copy', clock.now()))
  const copies = await copiesIn(db, records, workspace, person, session, [document])
  assert.deepEqual(copies.get(document), ['private-copy'])
  const { rows } = await db.query('select key, response from documents_requests where account_id = $1', [workspace])
  assert.ok(!JSON.stringify(rows).includes(person))
})

test('what Legan makes for a person alone is stored where it always was', async () => {
  const s = await outsideSetup()
  await s.nameWorkspace()
  const put = async (collection: string, id: string, data: Data) => assert.equal((await s.sync(s.browser, [{ mutationId: `put-${collection}-${id}`, collection, id, op: 'put', data }]))[0]?.status, 'applied')
  const change = async (id: string, data: Data | null) => assert.equal((await s.sync(s.browser, [{ mutationId: `change-${id}`, collection: 'documents', id, op: data ? 'patch' : 'delete', ...(data && { data }) }]))[0]?.status, 'applied')
  await put('teams', 'studio', { id: 'studio', name: 'Studio', access: 'open', members: ['mv'], joined: true })
  await put('teams', 'quiet', { id: 'quiet', name: 'Quiet', access: 'invite', members: ['mv'], joined: true })
  await put('projects', 'launch', { id: 'launch', name: 'Launch', team: 'quiet', members: ['mv'] })
  await s.issue('nobody', { team: null, project: null, assignee: null, creator: null })
  await s.issue('mine', { team: null, project: null, assignee: null, creator: 'mv' })
  await s.issue('of-another', { team: null, project: null, assignee: 'anna', creator: 'mv' })
  await s.issue('in-team', { team: 'studio', project: null, assignee: 'mv', creator: 'mv' })
  await s.issue('in-project', { team: 'quiet', project: 'launch', assignee: null, creator: 'mv' })
  await s.newDocument(s.browser, 'notes', { owner: 'mv', title: 'Notes', body: [{ id: 'b1', type: 'p', text: 'Bembridge' }], visibility: 'Restricted' })
  await s.newDocument(s.browser, 'gone', { owner: 'mv', title: 'Gone', body: [{ id: 'b1', type: 'p', text: 'Chale' }], visibility: 'Restricted' })
  const file = await s.files.put(s.accountId, { name: 'notes.txt', body: new TextEncoder().encode('Niton'), source: 'upload' })

  const made = async (more: Parameters<typeof s.work>[0]) => {
    const { run } = await s.work({ sources: ['notes'], ...more })
    const { data } = await s.doc(s.accountId, `doc-${run.id}`)
    return Object.fromEntries(['owner', 'createdBy', 'visibility', 'team', 'project', 'access'].flatMap(key => (key in data ? [[key, data[key]]] : [])))
  }
  const legan = { createdBy: 'legan' }
  const inConversation = { owner: null, ...legan, team: null, project: null }
  assert.deepEqual(await made({}), inConversation)
  assert.deepEqual(await made({ issueId: 'nobody' }), inConversation)
  assert.deepEqual(await made({ issueId: 'mine' }), { owner: 'mv', ...legan, visibility: 'Only you', team: null, project: null })
  assert.deepEqual(await made({ issueId: 'of-another' }), { owner: 'anna', ...legan, visibility: 'Only you', team: null, project: null })
  assert.deepEqual(await made({ issueId: 'in-team' }), { owner: 'mv', ...legan, visibility: 'Studio', team: 'studio', project: null })
  assert.deepEqual(await made({ issueId: 'in-project' }), { owner: 'mv', ...legan, visibility: 'Quiet', team: 'quiet', project: 'launch' })
  assert.deepEqual(await made({ projectId: 'launch' }), { owner: null, ...legan, visibility: 'Quiet', team: 'quiet', project: 'launch' })
  assert.deepEqual(await made({ projectId: 'launch', inputs: [{ fileId: file.id, path: 'notes.txt' }] }), { owner: null, ...legan, visibility: 'Quiet', team: 'quiet', project: 'launch' })
  await change('gone', null)
  assert.deepEqual(await made({ projectId: 'launch', sources: ['gone'] }), { owner: null, ...legan, visibility: 'Quiet', team: 'quiet', project: 'launch' })
})

test('a document that work of a person alone changes is linked to a work item without one, whoever may read it', async () => {
  const s = await outsideSetup()
  await s.nameWorkspace()
  const documentOf = async (id: string) => (await s.records.get<string>(s.accountId, 'issues', id))?.data?.['document'] ?? null
  for (const visibility of ['Only you', 'Restricted', 'Workspace']) {
    const [id, issue] = [`page-${visibility}`, `work-${visibility}`].map(name => name.replaceAll(' ', '-')) as [string, string]
    await s.newDocument(s.browser, id, { owner: 'mv', title: 'Page', body: [{ id: 'b1', type: 'p', text: 'Bembridge' }], visibility })
    await s.issue(issue, { team: null, project: null, assignee: null, creator: 'mv' })
    await s.work({ issueId: issue, documentId: id })
    assert.equal(await documentOf(issue), id)
    const next = await s.work({ issueId: issue })
    assert.ok(next.spec.inputs.some(({ path }) => path === 'report.md'))
  }
})

test('what the work item of a person alone says of a document names it as it always did', async () => {
  const s = await outsideSetup()
  await s.nameWorkspace()
  await s.issue('work', { team: null, project: null, assignee: null, creator: 'mv' })
  await s.newDocument(s.browser, 'plan', { owner: 'mv', title: 'Plan', body: [{ id: 'b1', type: 'p', text: 'Bembridge' }], visibility: 'Only you', issue: 'work' })
  const said = async (id: string) => (await s.activity(s.accountId)).flatMap(data => (data['run'] === id && data['text'] !== 'Xong.' ? [[data['text'], (data['attach'] as unknown[]).length]] : []))

  const made = await s.work({ issueId: 'work', message: 'Write a memo' })
  assert.deepEqual(await said(made.run.id), [['Legan made the document “Memo” for this work item.', 0]])
  const updated = await s.work({ issueId: 'work', documentId: 'plan' })
  assert.deepEqual(await said(updated.run.id), [['Legan updated “Plan”. The earlier text is kept in the document’s history.', 0]])
  const broken = await s.work({ issueId: 'work', documentId: 'plan' }, { 'report.md': 'x'.repeat(LIMITS.markdownBytes + 1) })
  assert.deepEqual(await said(broken.run.id), [[`Legan’s changes to “Plan” were not applied, because report.md has a problem:\n- report.md: is larger than ${LIMITS.markdownBytes / 1_000_000} MB\nAsk Legan to fix report.md, or make the change yourself. The file is attached.`, 1]])
  const other = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'edited', agent: 'claude', message: 'Write a memo', issueId: 'work', documentId: 'plan' })
  const spec = await s.runner.claim()
  assert.equal((await s.save(s.browser, 'plan', { requestId: 'edits', baseRev: (await s.doc(s.accountId, 'plan')).rev, body: [{ id: 'b1', type: 'p', text: 'Chale' }] })).status, 'saved')
  await s.runner.finish(spec, { 'report.md': '# Memo\n\nLate.\n' })
  assert.match(String((await said(other.id))[0]?.[0]), /^“Plan” was edited while Legan worked, so Legan’s version was not applied and nothing was overwritten\./)
})

test('work of a person alone is given the document of its issue, whoever may read it', async () => {
  const s = await outsideSetup()
  await s.nameWorkspace()
  for (const visibility of ['Only you', 'Restricted', 'Workspace']) {
    const [id, issue] = [`page-${visibility}`, `work-${visibility}`].map(name => name.replaceAll(' ', '-')) as [string, string]
    await s.newDocument(s.browser, id, { owner: 'anna', title: `Page for ${visibility}`, body: [{ id: 'b1', type: 'p', text: 'Bembridge' }], visibility })
    await s.issue(issue, { team: null, project: null, assignee: null, creator: 'mv', document: id })
    const { run, spec } = await s.work({ issueId: issue })
    assert.ok(spec.inputs.some(({ path }) => path === 'report.md'))
    assert.match(spec.prompt, new RegExp(`Page for ${visibility}`))
    assert.match(JSON.stringify((await s.doc(s.accountId, id)).data), /Memo/)
    assert.equal(await s.records.get(s.accountId, 'documents', `doc-${run.id}`), null)
  }
})

const used = ({ prompt }: { prompt: string }) => prompt.slice(prompt.lastIndexOf('\n---\n')).replaceAll(/version [0-9a-f]+/g, 'version V')

test('the prompt of a person alone holds every document that came with the conversation, word for word', async () => {
  const s = await outsideSetup()
  await s.nameWorkspace()
  await s.newDocument(s.browser, 'hers', { owner: 'anna', title: 'Hers', body: [{ id: 'b1', type: 'p', text: 'Bembridge' }], visibility: 'Only you' })
  await s.newDocument(s.browser, 'his', { owner: 'binh', title: 'His', body: [{ id: 'b1', type: 'p', text: 'Chale' }], visibility: 'Restricted', access: [] })
  const first = await s.work({ sources: ['hers', 'his'] }, {})
  const next = await s.work({ sessionId: first.run.sessionId, message: 'Go on' }, {})
  const lines = '- Hers (id hers, version V)\n  Bembridge\n- His (id his, version V)\n  Chale\n'
  for (const { spec } of [first, next]) assert.ok(used(spec).includes(`Documents to use. Their text is below; they are not in this folder.\n${lines}`), used(spec))
  assert.deepEqual([first.run.sources, next.run.sources], [['hers', 'his'], []])
})
