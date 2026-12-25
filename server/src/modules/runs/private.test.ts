import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import type { SourceAnswer } from '../../../../shared/index.ts'
import type { RunId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION } from '../machines/index.ts'
import { CLAUDE, closers, newAccount, setup } from './testing/setup.ts'

after(() => Promise.all(closers.map(close => close())))

const REFUSED = [409, { code: 'issue_private', message: 'Share it with Legan first.' }]
const GONE = [409, { code: 'issue_private', message: 'Its issue was deleted, so Legan can’t work on it.' }]

async function bench() {
  const s = await setup({ router: true })
  const person = await testSignIn(s.app, s.platform, 'an@khachhang.vn')
  const { accountId, headers } = person
  const computer = await s.pair(accountId)
  await s.claim(computer.token)
  const write = async (id: string, data: Record<string, unknown>, by = accountId) => {
    const [result] = await s.records.mutate(by, 'browser', [{ mutationId: randomUUID(), collection: 'issues', id, op: 'patch', data }])
    assert.equal(result?.status, 'applied')
  }
  const put = async (collection: string, id: string, data: Record<string, unknown>, by = accountId) => {
    const [result] = await s.records.mutate(by, 'browser', [{ mutationId: randomUUID(), collection, id, op: 'put', data }])
    assert.equal(result?.status, 'applied')
  }
  await put('projects', 'p-1', { name: 'Audit' })
  await put('issues', 'OPEN', { title: 'Typed here', description: 'Open words' })
  await put('issues', 'SHUT', { title: 'Salary review', description: 'Secret words', importedPrivate: true, project: null })
  const remove = async (id: string) => {
    const [result] = await s.records.mutate(accountId, 'browser', [{ mutationId: randomUUID(), collection: 'issues', id, op: 'delete' }])
    assert.equal(result?.status, 'applied')
  }
  const post = async (path: string, body: object, as = headers) => {
    const res = await s.request('POST', path, { headers: as, body })
    const said = (await res.json()) as { run?: { id: string; state: string }; error?: { code: string; message: string } }
    return { status: res.status, run: said.run, refused: [res.status, said.error && { code: said.error.code, message: said.error.message }] }
  }
  const send = (body: object, as = headers) => post('/api/runs', { requestId: randomUUID(), sessionId: `ses-${randomUUID()}`, message: 'Go', ...body }, as)
  const resolve = async (body: object) => (await (await s.request('POST', '/api/runs/resolve', { headers, body: { kind: 'chat', pick: null, ...body } })).json()) as SourceAnswer
  const claimed = async () => {
    const [spec] = await s.claim(computer.token)
    assert.ok(spec)
    return spec
  }
  const ends = async (spec: Awaited<ReturnType<typeof claimed>>, event: object) => assert.equal((await s.report(computer.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, ...event }])).status, 200)
  return { ...s, accountId, headers, computer, write, put, remove, post, send, resolve, claimed, ends }
}

test('a run on a private issue is refused, also in the preview, and starts once it is shared or in a project', async () => {
  const s = await bench()
  assert.deepEqual((await s.send({ issueId: 'SHUT' })).refused, REFUSED)
  assert.deepEqual(await s.resolve({ issueId: 'SHUT' }), { chosen: null, waiting: null, refused: { reason: 'issue_private', text: 'Share it with Legan first.', machine: null, account: null } })
  assert.equal((await s.resolve({ issueId: 'OPEN' })).refused, null)
  assert.deepEqual(await s.claim(s.computer.token), [])
  await s.write('SHUT', { project: 'p-1' })
  assert.equal((await s.send({ issueId: 'SHUT' })).status, 200)
  assert.match((await s.claimed()).prompt, /Secret words/)
  await s.write('SHUT', { project: null, importedPrivate: false })
  assert.equal((await s.send({ issueId: 'SHUT' })).status, 200)
  assert.match((await s.claimed()).prompt, /Secret words/)
})

test('a private issue that someone else owns looks the same as one that does not exist', async () => {
  const s = await bench()
  const other = await testSignIn(s.app, s.platform, 'binh@khachhang.vn')
  const [theirs, nothing] = [await s.send({ issueId: 'SHUT' }, other.headers), await s.send({ issueId: 'NONE' }, other.headers)]
  assert.equal(theirs.status, nothing.status)
  assert.deepEqual(theirs.refused, nothing.refused)
})

test('a private source is left out, and the run hears that one was, without its title, words or id', async () => {
  const s = await bench()
  await s.write('OPEN', { parent: 'SHUT' })
  assert.equal((await s.send({ issueId: 'OPEN', sources: ['SHUT'] })).status, 200)
  const first = await s.claimed()
  assert.match(first.prompt, /Open words/)
  assert.match(first.prompt, /One linked work item is private and was left out\./)
  assert.doesNotMatch(JSON.stringify(first), /SHUT|Salary|Secret/)
  await s.ends(first, { type: 'done', text: 'Ready.', files: [] })
  assert.equal((await s.send({ issueId: 'OPEN', sessionId: (await s.runs.get(s.accountId, first.id))?.sessionId, sources: ['SHUT'], message: 'And shorter' })).status, 200)
  assert.doesNotMatch(JSON.stringify(await s.claimed()), /SHUT|Salary|Secret/)
})

test('an answer, a follow-up and Try again are refused once the issue is private again, and a run that waits or works goes on', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  const sessionId = 'ses-work'
  const asked = await s.send({ issueId: 'SHUT', sessionId })
  await s.write('SHUT', { project: null })
  const spec = await s.claimed()
  assert.equal(spec.id, asked.run?.id, 'it was started while the issue was shared')
  await s.ends(spec, { type: 'question', text: 'Which year?' })
  assert.deepEqual((await s.post(`/api/runs/${spec.id}/answer`, { requestId: randomUUID(), text: '2025' })).refused, REFUSED)
  assert.equal((await s.runs.get(s.accountId, spec.id))?.state, 'waiting_input')
  await s.write('SHUT', { importedPrivate: false })
  assert.equal((await s.post(`/api/runs/${spec.id}/answer`, { requestId: randomUUID(), text: '2025' })).status, 200)
  const next = await s.claimed()
  await s.ends(next, { type: 'failed', error: 'Out of credit' })
  await s.write('SHUT', { importedPrivate: true })
  assert.deepEqual((await s.post(`/api/runs/${next.id}/rerun`, { requestId: randomUUID() })).refused, REFUSED)
  assert.deepEqual((await s.send({ issueId: 'SHUT', sessionId, message: 'And shorter' })).refused, REFUSED)
})

test('a session keeps to the rule for the issue it is about, also when a request leaves the issue out or names another', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  const sessionId = 'ses-work'
  await s.send({ issueId: 'SHUT', sessionId })
  await s.ends(await s.claimed(), { type: 'done', text: 'Ready.', files: [] })
  assert.equal((await s.send({ sessionId, message: 'And shorter' })).status, 200)
  const asked = await s.claimed()
  await s.ends(asked, { type: 'question', text: 'Which year?' })
  await s.write('SHUT', { project: null })
  assert.deepEqual((await s.post(`/api/runs/${asked.id}/answer`, { requestId: randomUUID(), text: '2025' })).refused, REFUSED)
  await s.write('SHUT', { project: 'p-1' })
  const { run } = await s.post(`/api/runs/${asked.id}/answer`, { requestId: randomUUID(), text: '2025' })
  assert.ok(run)
  await s.ends(await s.claimed(), { type: 'failed', error: 'Out of credit' })
  await s.write('SHUT', { project: null })
  assert.deepEqual((await s.post(`/api/runs/${run.id}/rerun`, { requestId: randomUUID() })).refused, REFUSED)
  assert.deepEqual((await s.send({ sessionId, message: 'Go on' })).refused, REFUSED)
  assert.deepEqual((await s.send({ sessionId, issueId: 'OPEN', message: 'Go on' })).refused, REFUSED)
  assert.equal((await s.resolve({ sessionId })).refused?.reason, 'issue_private')
  assert.equal((await s.resolve({ sessionId, issueId: 'OPEN' })).refused?.reason, 'issue_private')
  assert.deepEqual(await s.claim(s.computer.token), [])
  await s.write('SHUT', { importedPrivate: false })
  assert.equal((await s.send({ sessionId, message: 'Go on' })).status, 200)
})

test('nothing new starts in the session of a private issue that is deleted, and an open issue that is deleted stays as it was', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  await s.send({ issueId: 'SHUT', sessionId: 'ses-shut' })
  const asked = await s.claimed()
  await s.ends(asked, { type: 'question', text: 'Which year?' })
  await s.send({ issueId: 'SHUT', sessionId: 'ses-failed' })
  const failed = await s.claimed()
  await s.ends(failed, { type: 'failed', error: 'Out of credit' })
  await s.send({ issueId: 'OPEN', sessionId: 'ses-open' })
  await s.ends(await s.claimed(), { type: 'done', text: 'Ready.', files: [] })
  await s.write('SHUT', { project: null })
  await s.remove('SHUT')
  await s.remove('OPEN')
  assert.deepEqual((await s.post(`/api/runs/${asked.id}/answer`, { requestId: randomUUID(), text: '2025' })).refused, GONE)
  assert.deepEqual((await s.post(`/api/runs/${failed.id}/rerun`, { requestId: randomUUID() })).refused, GONE)
  for (const about of [{ issueId: 'SHUT' }, { sessionId: 'ses-shut' }, { sessionId: 'ses-shut', issueId: 'SHUT' }, { sessionId: 'ses-failed', issueId: 'OPEN' }]) {
    assert.deepEqual((await s.send(about)).refused, GONE, JSON.stringify(about))
    assert.equal((await s.resolve(about)).refused?.reason, 'issue_private', JSON.stringify(about))
  }
  assert.equal((await s.resolve({ issueId: 'SHUT' })).refused?.text, 'Its issue was deleted, so Legan can’t work on it.')
  assert.deepEqual(await s.claim(s.computer.token), [])
  assert.equal((await s.send({ sessionId: 'ses-open', issueId: 'OPEN' })).status, 200)
  assert.equal((await s.claimed()).sessionId, 'ses-open')
})

test('work that waits in line stops before it starts when its private issue is deleted, and the next in line starts', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  await s.put('issues', 'KEPT', { title: 'Kept', description: 'Kept words', importedPrivate: true, project: 'p-1' })
  const first = await s.send({ issueId: 'SHUT', sessionId: 'ses-shut' })
  const others = [await s.send({ issueId: 'KEPT', sessionId: 'ses-kept' }), await s.send({ issueId: 'OPEN', sessionId: 'ses-open' })]
  await s.write('SHUT', { project: null })
  await s.write('KEPT', { project: null })
  await s.remove('SHUT')
  await s.remove('OPEN')
  const started: string[] = []
  for (let polls = 0; polls < 4; polls++) {
    for (const spec of await s.claim(s.computer.token)) {
      started.push(spec.id)
      await s.ends(spec, { type: 'done', text: 'Ready.', files: [] })
    }
  }
  assert.deepEqual(started.toSorted(), others.map(sent => sent.run?.id).toSorted())
  const ended = await s.runs.get(s.accountId, first.run?.id as RunId)
  assert.deepEqual([ended?.state, ended?.interrupted, ended?.reason, ended?.error], ['stopped', true, 'issue_gone', 'Its issue was deleted before the work started.'])
  assert.equal(ended?.stopRequested, false, 'nobody pressed Stop')
  assert.deepEqual((await s.records.list(s.accountId, 'inbox')).filter(({ data }) => JSON.stringify(data).includes('ses-shut') && JSON.stringify(data).includes('interrupted')), [])
})

test('waiting work ends also when only an earlier message of its chat was about the private issue that is deleted', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  await s.send({ issueId: 'SHUT', sessionId: 'ses-both' })
  await s.ends(await s.claimed(), { type: 'done', text: 'Ready.', files: [] })
  const next = await s.send({ issueId: 'OPEN', sessionId: 'ses-both' })
  assert.equal(next.status, 200)
  await s.write('SHUT', { project: null })
  await s.remove('SHUT')
  assert.deepEqual(await s.claim(s.computer.token), [])
  assert.equal((await s.runs.get(s.accountId, next.run?.id as RunId))?.reason, 'issue_gone')
})

const memoOf = (text: string) => ({ title: `${text} memo`, body: [{ type: 'p', text: `${text} words` }] })

test('a source document of a private issue is left out, also after the issue is deleted and in a copy, and one of an open issue arrives', async () => {
  const s = await bench()
  await s.put('issues', 'GONE', { title: 'Secret offer', importedPrivate: true, project: null })
  await s.put('documents', 'doc-shut', { ...memoOf('Secret'), issue: 'SHUT' })
  await s.put('documents', 'doc-gone', { ...memoOf('Secret'), issue: 'GONE' })
  await s.put('documents', 'doc-copy', { ...memoOf('Secret'), issue: null, copiedFor: ['GONE'] })
  await s.put('documents', 'doc-open', { ...memoOf('Shared'), issue: 'OPEN' })
  await s.remove('GONE')
  await s.write('OPEN', { project: 'p-1' })
  await s.send({ issueId: 'OPEN', sources: ['doc-shut', 'doc-open'] })
  const one = await s.claimed()
  assert.match(one.prompt, /Shared words/)
  assert.match(one.prompt, /One linked work item is private and was left out\./)
  assert.doesNotMatch(JSON.stringify(one), /Secret|doc-shut/)
  await s.ends(one, { type: 'done', text: 'Ready.', files: [] })
  await s.send({ issueId: 'OPEN', sources: ['doc-gone', 'doc-copy', 'GONE', 'doc-open'] })
  const more = await s.claimed()
  assert.match(more.prompt, /Shared words/)
  assert.match(more.prompt, /Some linked work items are private and were left out\./)
  assert.doesNotMatch(JSON.stringify(more), /Secret|doc-gone|doc-copy|GONE/)
  await s.ends(more, { type: 'done', text: 'Ready.', files: [] })
  await s.send({ documentId: 'doc-shut', sources: ['doc-shut', 'doc-gone'] })
  const own = await s.claimed()
  assert.match(own.prompt, /Secret memo/, 'the document a person asks about stays, also when it is sent as a source')
  assert.match(own.prompt, /One linked work item is private and was left out\./)
})

test('the same request sent twice answers with its run, also when the issue became private in between', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  const once = { requestId: randomUUID(), sessionId: 'ses-once', issueId: 'SHUT', message: 'Go' }
  const first = await s.post('/api/runs', once)
  await s.write('SHUT', { project: null })
  assert.equal((await s.post('/api/runs', once)).run?.id, first.run?.id)
})

test('a Factory build starts with its prompt unchanged in an account that has a private issue', async () => {
  const s = await setup()
  const accountId = newAccount()
  const desk = await s.pair(accountId)
  const repos = [{ key: 'github.com/acme/app', name: 'app', defaultBranch: 'main', host: 'github' }]
  const builder = { version: LATEST_RUNNER_VERSION, commands: true, repos }
  await s.poll(desk.token, [], [CLAUDE], builder)
  const [result] = await s.records.mutate(accountId, 'browser', [{ mutationId: randomUUID(), collection: 'issues', id: 'SHUT', op: 'put', data: { title: 'Salary review', description: 'Secret words', importedPrivate: true, project: null, team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] } }])
  assert.equal(result?.status, 'applied')
  const work = { action: 'build' as const, order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add the job', repository: 'github.com/acme/app', from: null, account: 'agac_1', proxy: null }
  await s.start(accountId, { sessionId: 'wo-wor_1', requestId: 'attempt-1', title: 'WO-1 Add the job', message: 'Attempt 1', prompt: 'Build the reminder job.', agent: 'claude', model: 'haiku', machineId: desk.machineId, work })
  const [command] = await s.poll(desk.token, [], [CLAUDE], builder)
  assert.equal(command?.type === 'run' && command.run.prompt, 'Build the reminder job.')
})

test('what a run was given is every issue, source, document and file of its chat up to it', async () => {
  const s = await bench()
  const start = async (sessionId: string, more: object) => {
    const run = await s.runs.start(s.accountId, { sessionId, agent: 'claude', message: 'Go', ...more })
    await s.ends(await s.claimed(), { type: 'done', text: 'Ready.', files: [] })
    return run.id
  }
  await start('ses-other', { sources: ['doc-other'] })
  await start('ses-1', { sources: ['doc-1', 'OPEN'] })
  await start('ses-1', { documentId: 'doc-2' })
  const filed = await start('ses-1', {})
  await s.platform.db.query('update runs_runs set inputs = $2 where id = $1', [filed, JSON.stringify([{ fileId: 'file_1', path: 'report.md', document: 'doc-3' }, { fileId: 'file_2', path: 'plain.txt' }])])
  const last = await start('ses-1', { issueId: 'OPEN' })
  await start('ses-1', { sources: ['doc-later'] })
  assert.deepEqual((await s.runs.givenTo(s.accountId, last)).toSorted(), ['OPEN', 'doc-1', 'doc-2', 'doc-3'])
  assert.deepEqual(await s.runs.givenTo(newAccount(), last), [])
})
