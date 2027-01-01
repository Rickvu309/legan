import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { BODY, outsideSetup, REPORT, TAB_A } from './testing/documents.ts'

const issueId = 'MKT-1'
const documentId = 'doc-1'

async function setup() {
  const s = await outsideSetup()
  const read = async (id = issueId) => (await s.records.get(s.accountId, 'issues', id))?.data
  const change = async (op: 'patch' | 'put' | 'delete', data?: object, id = issueId) => {
    const [answer] = await s.sync(s.browser, [{ mutationId: randomUUID(), collection: 'issues', id, op, ...(data && { data }) }])
    return answer?.status
  }
  const allow = async (requestId = randomUUID()) => s.ok(s.browser, 'POST', `/api/issues/${issueId}/web`, { requestId, allowed: true })
  const file = async (source: 'channel' | 'upload', name: string) => {
    const ref = await s.files.put(s.accountId, { name, body: new TextEncoder().encode(name), source })
    return { fileId: ref.id, name, size: ref.size, text: 'ok', lineCount: 1, truncated: false }
  }
  const projectWith = async (attachment: Awaited<ReturnType<typeof file>>, flags: { usedByLegan: boolean; outside?: boolean }) => {
    const files = [{ ...attachment, id: attachment.fileId, ...flags }]
    const [project] = await s.sync(s.browser, [{ mutationId: 'project', collection: 'projects', id: 'p-1', op: 'put', data: { name: 'Notes', files } }])
    assert.equal(project?.status, 'applied')
  }
  const web = { by: s.accountId, at: s.platform.clock.now().toISOString() }
  return { ...s, read, change, allow, file, projectWith, web }
}

test('a person can allow the web before the first run with a marked document', async () => {
  const s = await setup()
  await s.issue(issueId, { document: documentId })
  await s.newDocument(s.browser, documentId, { title: 'Brief', body: BODY, outside: true })
  const before = await s.records.snapshot(s.accountId)
  await s.allow()
  const after = await s.records.changesSince(s.accountId, before.seq)
  assert.ok(!after.resync)
  const changes = after.changes.filter(c => c.collection === 'issues' && c.id === issueId)
  assert.deepEqual(changes.map(c => [c.data?.['outside'], c.data?.['web']]), [[true, s.web]])
  const { spec } = await s.work({ issueId }, {})
  assert.deepEqual([spec.mode, spec.web, (await s.read())?.web], ['outside', true, s.web])
})

test('allowing the web with a file marks the issue and the first run keeps the answer', async () => {
  const s = await setup()
  const file = await s.file('channel', 'brief.txt')
  await s.issue(issueId, { files: [file] })
  assert.ok(!(await s.read())?.outside)
  await s.allow()
  const allowed = await s.read()
  assert.deepEqual([allowed?.outside, allowed?.web], [true, s.web])
  const { spec } = await s.work({ issueId, inputs: [{ fileId: file.fileId, path: 'inputs/brief.txt' }] }, {})
  assert.deepEqual([spec.mode, spec.web, (await s.read())?.web], ['outside', true, s.web])
})

test('an unmarked document and a personal project file leave the issue unmarked', async () => {
  const s = await setup()
  const file = await s.file('upload', 'notes.txt')
  await s.newDocument(s.browser, documentId, { title: 'Brief', body: BODY })
  await s.projectWith(file, { usedByLegan: true })
  await s.issue(issueId, { project: 'p-1', document: documentId, files: [file] })
  assert.ok(!(await s.read())?.outside)
  assert.equal((await s.call(s.browser, 'POST', `/api/issues/${issueId}/web`, { requestId: 'allow', allowed: true })).status, 409)
  assert.ok(!(await s.read())?.web)
})

test('a marked project file still counts when attached to the issue', async () => {
  const s = await setup()
  const file = await s.file('channel', 'brief.txt')
  await s.projectWith(file, { usedByLegan: true, outside: true })
  await s.issue(issueId, { project: 'p-1', files: [file] })
  await s.allow()
  const issue = await s.read()
  assert.deepEqual([issue?.outside, issue?.web], [true, s.web])
})

test('a project file excluded from project work still counts when attached to the issue', async () => {
  const s = await setup()
  const file = await s.file('upload', 'notes.txt')
  await s.projectWith(file, { usedByLegan: false })
  await s.issue(issueId, { project: 'p-1', files: [file] })
  await s.allow()
  assert.deepEqual((await s.read())?.web, s.web)
})

test('a file name without a file id does not give an issue a web choice', async () => {
  const s = await setup()
  await s.issue(issueId, { files: [{ name: 'notes.txt' }] })
  assert.equal((await s.call(s.browser, 'POST', `/api/issues/${issueId}/web`, { requestId: 'allow', allowed: true })).status, 409)
  assert.ok(!(await s.read())?.web)
})

test('a personal upload outside the project lets the person allow the web before work', async () => {
  const s = await setup()
  await s.issue(issueId, { files: [await s.file('upload', 'brief.txt')] })
  assert.ok(!(await s.read())?.outside)
  assert.ok(!(await s.read())?.web)
  await s.allow()
  assert.deepEqual((await s.read())?.web, s.web)
})

test('removing the only file before work leaves the first run free to use the web', async () => {
  const s = await setup()
  await s.issue(issueId, { files: [await s.file('upload', 'brief.txt')] })
  assert.equal(await s.change('patch', { files: [] }), 'applied')
  assert.equal((await s.call(s.browser, 'POST', `/api/issues/${issueId}/web`, { requestId: 'allow', allowed: true })).status, 409)
  assert.ok(!(await s.read())?.outside)
  const { spec } = await s.work({ issueId }, {})
  assert.deepEqual([spec.mode, spec.web], ['work', true])
})

test('removing the only file and allowing the web end in one matching answer', async () => {
  const s = await setup()
  await s.issue(issueId, { files: [await s.file('upload', 'brief.txt')] })
  const [removed, answer] = await Promise.all([
    s.change('patch', { files: [] }),
    s.call(s.browser, 'POST', `/api/issues/${issueId}/web`, { requestId: 'allow', allowed: true }),
  ])
  assert.equal(removed, 'applied')
  const issue = await s.read()
  assert.deepEqual(issue?.files, [])
  if (answer.status === 409) assert.ok(!issue?.outside && !issue?.web)
  else {
    assert.equal(answer.status, 200)
    assert.deepEqual([issue?.outside, issue?.web], [true, s.web])
  }
})

test('allowing the web requires a signed-in person', async () => {
  const s = await setup()
  await s.issue(issueId, { outside: true })
  const headers = new Headers(s.browser.headers)
  headers.delete('cookie')
  const response = await s.app.request(`/api/issues/${issueId}/web`, { method: 'POST', headers, body: JSON.stringify({ requestId: 'allow', allowed: true }) })
  assert.equal(response.status, 401)
  assert.ok(!(await s.read())?.web)
})

test('sync cannot give an issue permission to use the web', async () => {
  const s = await setup()
  await s.issue(issueId, { outside: true })
  assert.equal(await s.change('patch', { web: s.web }), 'refused')
  assert.ok(!(await s.read())?.web)
})

test('an imported issue cannot bring permission to use the web', async () => {
  const s = await setup()
  assert.equal(await s.change('put', { title: 'Imported', importedPrivate: true, outside: true, web: s.web }), 'refused')
  assert.ok(!(await s.read())?.web)
})

test('a tool request cannot allow the web for its issue', async () => {
  const s = await setup()
  await s.issue(issueId, { outside: true })
  await s.ok(s.browser, 'POST', '/api/runs', { requestId: 'memo', sessionId: 'ses-memo', agent: 'claude', issueId, tool: { id: 'client-memo', web: true }, web: true, message: 'Write a memo' })
  const spec = await s.runner.claim()
  assert.deepEqual([spec.mode, spec.web], ['outside', false])
  await s.runner.finish(spec, REPORT)
  assert.ok(!(await s.read())?.web)
})

test('a copy of an issue keeps the mark and has its own web decision', async () => {
  const s = await setup()
  await s.issue(issueId, { outside: true })
  await s.allow()
  const original = await s.read()
  assert.ok(original?.web)
  assert.equal(await s.change('put', original, 'MKT-2'), 'refused')
  await s.issue('MKT-2', { outside: original.outside })
  assert.ok(!(await s.read('MKT-2'))?.web)
  assert.deepEqual((await s.read())?.web, s.web)
})

test('copying a document from an issue with web access does not give another issue permission', async () => {
  const s = await setup()
  await s.newDocument(s.browser, documentId, { title: 'Brief', body: BODY, outside: true })
  await s.issue(issueId, { document: documentId, outside: true })
  await s.allow()
  const original = await s.doc(s.accountId, documentId)
  await s.newDocument(s.browser, 'doc-copy', { title: 'Brief copy', body: original.data['body'], outside: original.data['outside'], copiedFor: [issueId] })
  await s.issue('MKT-2', { document: 'doc-copy' })
  assert.equal((await s.work({ issueId: 'MKT-2' }, {})).spec.web, false)
  assert.ok(!(await s.read('MKT-2'))?.web)
  assert.deepEqual((await s.read())?.web, s.web)
})

test('restoring a document version does not give its issue permission to use the web', async () => {
  const s = await setup()
  await s.newDocument(s.browser, documentId, { title: 'Brief', body: BODY, outside: true })
  await s.issue(issueId, { document: documentId })
  await s.save(s.browser, documentId, { requestId: 'edit', baseRev: 1, body: TAB_A })
  await s.ok(s.browser, 'POST', `/api/documents/${documentId}/versions/1/restore`, { requestId: 'restore' })
  assert.deepEqual((await s.doc(s.accountId, documentId)).data['body'], BODY)
  assert.ok(!(await s.read())?.web)
  assert.equal((await s.work({ issueId }, {})).spec.web, false)
})

test('undoing deletion brings the issue back as it was, with the web off', async () => {
  const s = await setup()
  await s.issue(issueId, { outside: true })
  for (const turnedOff of [false, true]) {
    if (turnedOff) {
      await s.allow()
      assert.deepEqual((await s.read())?.web, s.web)
      await s.ok(s.browser, 'POST', `/api/issues/${issueId}/web`, { requestId: 'off', allowed: false })
    }
    const original = await s.read()
    assert.ok(original?.outside && !original.web)
    assert.equal(await s.change('delete'), 'applied')
    assert.equal(await s.change('put', { ...original, web: s.web }), 'refused')
    assert.equal(await s.change('put', original), 'applied')
    assert.deepEqual(await s.read(), original)
  }
})

test('edits, pasted words and a personal file keep the person’s permission', async () => {
  const s = await setup()
  await s.issue(issueId, { outside: true })
  await s.allow()
  const file = await s.file('upload', 'notes.txt')
  for (const edit of [{ title: 'Updated' }, { description: 'Pasted notes' }, { files: [file] }]) {
    assert.equal(await s.change('patch', edit), 'applied')
    assert.deepEqual((await s.read())?.web, s.web)
  }
  assert.equal((await s.work({ issueId, inputs: [{ fileId: file.fileId, path: 'inputs/notes.txt' }] }, {})).spec.web, true)
})

test('a second message from someone else ends permission before the next run', async () => {
  const s = await setup()
  await s.issue(issueId, { outside: true })
  const request = randomUUID()
  await s.allow(request)
  const result = await s.records.markOutside(s.accountId, 'server:channels', { mutationId: 'channels:second', id: issueId })
  assert.equal(result.status, 'applied')
  assert.ok(!(await s.read())?.web)
  await s.allow(request)
  assert.ok(!(await s.read())?.web)
  assert.equal((await s.work({ issueId }, {})).spec.web, false)
})

async function allowedWhileQueued(t: TestContext) {
  const s = await setup()
  await s.newDocument(s.browser, documentId, { title: 'Brief', body: BODY, outside: true })
  await s.issue(issueId, { document: documentId })
  const { origins } = s.files
  let answered = false
  t.mock.method(s.files, 'origins', async (...asked: Parameters<typeof origins>) => {
    if (!answered) {
      answered = true
      await s.allow()
    }
    return origins(...asked)
  })
  const { spec } = await s.work({ issueId }, {})
  assert.ok(answered)
  return { ...s, spec }
}

test('work on an issue keeps its own decision when the person allows the web, and the next work follows the person', async t => {
  const s = await allowedWhileQueued(t)
  assert.deepEqual([s.spec.mode, s.spec.web], ['outside', false])
  const issue = await s.read()
  assert.deepEqual([issue?.outside, issue?.web], [true, s.web])
  assert.equal((await s.work({ issueId }, {})).spec.web, true)
})

test('new words from someone else end the permission on an issue', async t => {
  const s = await allowedWhileQueued(t)
  assert.deepEqual((await s.read())?.web, s.web)
  const result = await s.records.markOutside(s.accountId, 'server:channels', { mutationId: 'channels:later', id: issueId })
  assert.equal(result.status, 'applied')
  assert.ok(!(await s.read())?.web)
  assert.equal((await s.work({ issueId }, {})).spec.web, false)
})

test('work on an issue goes without the web once the permission has ended', async t => {
  const s = await setup()
  await s.issue(issueId, { outside: true })
  await s.allow()
  const { origins } = s.files
  let ended = false
  t.mock.method(s.files, 'origins', async (...asked: Parameters<typeof origins>) => {
    if (!ended) {
      ended = true
      await s.records.markOutside(s.accountId, 'server:channels', { mutationId: 'channels:meanwhile', id: issueId })
    }
    return origins(...asked)
  })
  const { spec } = await s.work({ issueId }, {})
  assert.ok(ended)
  assert.deepEqual([spec.mode, spec.web], ['outside', false])
  assert.ok(!(await s.read())?.web)
})
