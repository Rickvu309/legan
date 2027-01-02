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

const OWN = 'Its issue became private before the work started. Share it with Legan, then try again.'
const EARLIER = 'An issue from earlier in this chat became private before the work started. Share it with Legan, then try again.'
const DELETED = 'An issue from earlier in this chat was deleted, so Legan can’t go on here. Start a new chat.'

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
    const said = (await res.json()) as { run?: { id: string; state: string; sources: string[] }; error?: { code: string; message: string } }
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

test('running work goes on when its issue becomes private and its question takes an answer once the issue is shared again', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  const sessionId = 'ses-work'
  const asked = await s.send({ issueId: 'SHUT', sessionId })
  const spec = await s.claimed()
  assert.equal(spec.id, asked.run?.id, 'it was started while the issue was shared')
  await s.write('SHUT', { project: null })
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

test('waiting work stops for a deleted private issue, fails for a private issue and starts for an open one', async () => {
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
  assert.deepEqual(started, [others[1]?.run?.id])
  const kept = await s.runs.get(s.accountId, others[0]?.run?.id as RunId)
  assert.deepEqual([kept?.state, kept?.reason, kept?.error], ['failed', 'issue_private', OWN])
  const ended = await s.runs.get(s.accountId, first.run?.id as RunId)
  assert.deepEqual([ended?.state, ended?.interrupted, ended?.reason, ended?.error], ['stopped', true, 'issue_gone', 'Its issue was deleted before the work started.'])
  assert.equal(ended?.stopRequested, false, 'nobody pressed Stop')
  assert.deepEqual((await s.records.list(s.accountId, 'inbox')).filter(({ data }) => JSON.stringify(data).includes('ses-shut') && JSON.stringify(data).includes('interrupted')), [])
})

type Bench = Awaited<ReturnType<typeof bench>>

async function followUp(s: Bench) {
  await s.write('SHUT', { project: 'p-1' })
  await s.send({ issueId: 'SHUT', sessionId: 'ses-both' })
  await s.ends(await s.claimed(), { type: 'done', text: 'Ready.', files: [] })
  const next = await s.send({ issueId: 'OPEN', sessionId: 'ses-both' })
  assert.equal(next.status, 200)
  return next.run?.id as RunId
}

async function failedOnce(s: Bench, id: RunId, error: string) {
  const messages = await s.outbox()
  const run = await s.runs.get(s.accountId, id)
  assert.deepEqual([run?.state, run?.reason, run?.error], ['failed', error === DELETED ? 'earlier_issue_gone' : 'issue_private', error])
  assert.deepEqual(messages.filter(message => message.key === id).map(message => message.topic).toSorted(), ['runs.settled.channels', 'runs.settled.documents'])
  const changes = (await s.changes(s.accountId)).filter(change => change.collection === 'inbox' && change.data?.['run'] === id && change.data['outcome'] === 'failed')
  assert.equal(changes.length, 1)
  const inbox = (await s.records.list(s.accountId, 'inbox')).filter(({ data }) => data?.['run'] === id)
  assert.deepEqual(inbox.map(({ data }) => [data?.['line'], data?.['detail']]), [['Legan couldn’t finish', error]])
  assert.doesNotMatch(JSON.stringify(inbox), /Salary review|Secret words/)
}

for (const when of ['before the first offer', 'before another offer', 'on the deletion notice'] as const)
  test(`waiting work fails once when an earlier private issue was deleted, ${when}`, async () => {
    const s = await bench()
    const id = await followUp(s)
    if (when === 'before another offer') {
      assert.equal((await s.claimed()).id, id)
      s.platform.clock.advance(30_000)
    }
    await s.write('SHUT', { project: null })
    await s.remove('SHUT')
    if (when === 'on the deletion notice') {
      await s.outbox()
      assert.equal((await s.runs.get(s.accountId, id))?.state, 'failed')
    }
    assert.deepEqual(await s.claim(s.computer.token), [])
    await failedOnce(s, id, DELETED)
    assert.deepEqual((await s.post(`/api/runs/${id}/rerun`, { requestId: randomUUID() })).refused, GONE)
    assert.deepEqual((await s.send({ sessionId: 'ses-both', issueId: 'OPEN', message: 'Continue' })).refused, GONE)
    assert.deepEqual(await s.claim(s.computer.token), [])
  })

for (const when of ['before the first offer', 'before another offer'])
for (const which of ['its own issue', 'an earlier issue'])
  test(`waiting work fails when ${which} becomes private ${when} and Try again starts it once shared`, async () => {
    const s = await bench()
    const own = which === 'its own issue'
    await s.write('SHUT', { project: 'p-1' })
    const id = own ? ((await s.send({ issueId: 'SHUT' })).run?.id as RunId) : await followUp(s)
    if (when === 'before another offer') {
      assert.equal((await s.claimed()).id, id)
      s.platform.clock.advance(30_000)
    }
    await s.write('SHUT', { project: null })
    assert.deepEqual(await s.claim(s.computer.token), [])
    await failedOnce(s, id, own ? OWN : EARLIER)
    const again = () => s.post(`/api/runs/${id}/rerun`, { requestId: randomUUID() })
    assert.deepEqual((await again()).refused, REFUSED)
    await s.write('SHUT', { project: 'p-1' })
    assert.deepEqual(await s.claim(s.computer.token), [])
    assert.equal((await s.runs.get(s.accountId, id))?.state, 'failed')
    const retried = await again()
    assert.equal(retried.status, 200)
    assert.equal((await s.claimed()).id, retried.run?.id)
  })

for (const first of ['the poll', 'the deletion notice'])
  test(`the work’s own private issue comes first when an earlier issue was deleted and ${first} reaches it first`, async () => {
    const s = await bench()
    const id = await followUp(s)
    await s.write('OPEN', { importedPrivate: true, project: null })
    await s.write('SHUT', { project: null })
    await s.remove('SHUT')
    if (first === 'the deletion notice') await s.outbox()
    assert.deepEqual(await s.claim(s.computer.token), [])
    await failedOnce(s, id, OWN)
  })

test('work starts with the issue’s words when it is shared again before the computer asks', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  const sent = await s.send({ issueId: 'SHUT' })
  await s.write('SHUT', { project: null })
  await s.write('SHUT', { project: 'p-1' })
  const spec = await s.claimed()
  assert.equal(spec.id, sent.run?.id)
  assert.match(spec.prompt, /Secret words/)
})

test('waiting factory work fails when its issue becomes private', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-factory', agent: 'claude', message: 'Go', issueId: 'SHUT', factory: { record: null } })
  await s.write('SHUT', { project: null })
  assert.deepEqual(await s.claim(s.computer.token), [])
  await failedOnce(s, run.id, OWN)
})

test('a chat forgets what Legan said and made from a source once that source is private, and keeps the person’s words and what came after', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  const ask = async (message: string, more: object = {}) => {
    assert.equal((await s.send({ sessionId: 'ses-1', issueId: 'OPEN', message, ...more })).status, 200)
    return s.claimed()
  }
  const says = async (spec: Awaited<ReturnType<typeof ask>>, text: string, agentSession: string, files: { path: string; content: string }[] = []) => {
    const sent = await Promise.all(files.map(async ({ path, content }) => ({ path, fileId: (await s.files.put(s.accountId, { name: path, body: Buffer.from(content), source: 'run' })).id })))
    assert.equal((await s.report(s.computer.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: agentSession }, { seq: 2, type: 'done', text, files: [] }])).status, 200)
    if (sent.length) await s.platform.db.query('update runs_runs set result_files = $2 where id = $1', [spec.id, JSON.stringify(sent)])
  }
  const first = await ask('What is the wage?', { sources: ['SHUT'] })
  await says(first, 'The wage is nine.', 'agent-session-1', [{ path: 'wage.txt', content: 'nine' }])
  const open = await ask('And in short?')
  assert.deepEqual([open.resumeSessionId, open.folder], ['agent-session-1', first.folder])
  await says(open, 'Nine.', 'agent-session-1')
  await s.write('SHUT', { project: null })
  const shut = await ask('And lunch?')
  assert.equal(shut.resumeSessionId, undefined)
  assert.notEqual(shut.folder, first.folder, 'the folder of before still holds its files')
  assert.match(shut.prompt, /What is the wage\?[\s\S]*And in short\?[\s\S]*And lunch\?/)
  assert.doesNotMatch(JSON.stringify(shut), /The wage is nine|Nine\.|wage\.txt/)
  await says(shut, 'Soup.', 'agent-session-2')
  assert.equal((await s.runs.get(s.accountId, shut.id))?.text, 'Soup.\n\nLegan started fresh here, because this chat used something that is private now.')
  const next = await ask('Thanks')
  assert.deepEqual([next.resumeSessionId, next.folder], ['agent-session-2', shut.folder], 'what came after goes on')
  await says(next, 'Fine.', 'agent-session-2', [{ path: 'soup.txt', content: 'hot' }])
  await s.write('SHUT', { project: 'p-1' })
  const again = await ask('And now?')
  assert.deepEqual([again.resumeSessionId, again.folder], [undefined, first.folder], 'the first session never heard what was said since')
  assert.match(again.prompt, /The wage is nine\.[\s\S]*Soup\.[\s\S]*Fine\./)
  assert.ok(again.inputs.some(({ path }) => path === 'soup.txt'), 'a file made in the other folder comes along')
  await says(again, 'Both.', 'agent-session-3')
  assert.equal((await ask('Good')).resumeSessionId, 'agent-session-3')
})

test('a chat that only reads starts fresh too, and the person hears it when files they attached stay behind', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  const says = async (sessionId: string, text: string, more: object = {}) => {
    const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId, agent: 'claude', message: 'Go', ...more })
    const [command] = await s.poll(s.computer.token, [], [CLAUDE], { version: LATEST_RUNNER_VERSION, closes: true })
    assert.ok(command?.type === 'run')
    const spec = command.run
    await s.ends(spec, { type: 'done', text, files: [] })
    return { spec, said: (await s.runs.get(s.accountId, run.id))?.text }
  }
  const file = await s.files.put(s.accountId, { name: 'mine.txt', body: Buffer.from('Mine'), source: 'upload' })
  await says('ses-chat', 'The wage is nine.', { mode: 'chat', sources: ['SHUT'] })
  await says('ses-factory', 'The wage is nine.', { factory: { record: null }, sources: ['SHUT'] })
  await says('ses-files', 'The wage is nine.', { ask: true, sources: ['SHUT'], inputs: [{ path: 'mine.txt', fileId: file.id }] })
  await s.write('SHUT', { project: null })
  const chat = await says('ses-chat', 'Soup.', { mode: 'chat' })
  const factory = await says('ses-factory', 'Soup.', { factory: { record: null } })
  const filed = await says('ses-files', 'Soup.')
  assert.doesNotMatch(JSON.stringify([chat.spec, factory.spec, filed.spec]), /nine|mine\.txt/)
  const fresh = 'Soup.\n\nLegan started fresh here, because this chat used something that is private now.'
  assert.deepEqual([chat.said, factory.said, filed.said], [fresh, fresh, `${fresh} Attach your earlier files again if you need them.`])
  assert.deepEqual([...(await s.runs.closedRuns(s.accountId, ['run_nobody_knows']))], ['run_nobody_knows'])
})

const FRESH = 'Legan started fresh here, because this chat used something that is private now.'

async function talk(sessionId: string) {
  const s = await bench()
  await s.put('issues', 'TWO', { title: 'Bonus', description: 'Bonus words', importedPrivate: true, project: 'p-1' })
  let asked = 0
  const says = async (text: string, more: object = {}, end: object = { type: 'done', files: [] }) => {
    const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId, issueId: 'OPEN', agent: 'claude', message: `Question ${++asked}`, ...more })
    const spec = await s.claimed()
    assert.equal((await s.report(s.computer.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: `agent-${sessionId}-${spec.folder}` }, { seq: 2, text, ...end }])).status, 200)
    return { id: run.id, spec, said: (await s.runs.get(s.accountId, run.id))?.text }
  }
  const isClosed = async (id: string) => (await s.runs.closedRuns(s.accountId, [id])).has(id)
  return { ...s, says, isClosed }
}

test('a source that is private from the start is left out and never counts against its chat, until it is given', async () => {
  const s = await talk('ses-1')
  const first = await s.says('One.', { sources: ['SHUT'] })
  assert.match(first.spec.prompt, /One linked work item is private and was left out/)
  assert.deepEqual([await s.isClosed(first.id), await s.runs.givenTo(s.accountId, first.id)], [false, ['OPEN']])
  const second = await s.says('Two.')
  assert.deepEqual([second.spec.resumeSessionId, second.spec.folder, second.said], [`agent-ses-1-${first.spec.folder}`, first.spec.folder, 'Two.'])
  await s.write('SHUT', { project: 'p-1' })
  const third = await s.says('Three.')
  assert.match(third.spec.prompt, /Secret words/)
  assert.deepEqual((await s.runs.givenTo(s.accountId, third.id)).toSorted(), ['OPEN', 'SHUT'])
  await s.write('SHUT', { project: null })
  assert.deepEqual([await s.isClosed(second.id), await s.isClosed(third.id)], [false, true])
  assert.doesNotMatch(JSON.stringify((await s.says('Four.')).spec), /Three\.|Secret/)
})

test('a source that is given again after a fresh start counts, and closes the chat again when it becomes private later', async () => {
  const s = await talk('ses-1')
  await s.write('SHUT', { project: 'p-1' })
  await s.says('Nine and two.', { sources: ['SHUT', 'TWO'] })
  await s.write('SHUT', { project: null })
  const second = await s.says('The bonus is two.')
  assert.match(second.spec.prompt, /Bonus words/)
  assert.doesNotMatch(second.spec.prompt, /Nine and two|Secret words/)
  assert.deepEqual((await s.runs.givenTo(s.accountId, second.id)).toSorted(), ['OPEN', 'TWO'])
  assert.equal(await s.isClosed(second.id), false)
  await s.write('TWO', { project: null })
  assert.equal(await s.isClosed(second.id), true)
  const third = await s.says('Soup.')
  assert.equal(third.spec.resumeSessionId, undefined)
  assert.notEqual(third.spec.folder, second.spec.folder)
  assert.doesNotMatch(JSON.stringify(third.spec), /The bonus is two|Bonus words/)
  assert.equal(third.said, `Soup.\n\n${FRESH}`)
})

test('a chat that starts fresh leaves out all it said until then, and says so once, also when the first try fails', async () => {
  const s = await talk('ses-1')
  await s.write('SHUT', { project: 'p-1' })
  await s.says('Blue.')
  await s.says('Nine.', { sources: ['SHUT'] })
  await s.write('SHUT', { project: null })
  const failed = await s.says('', {}, { type: 'failed', error: 'It broke.' })
  assert.doesNotMatch(JSON.stringify(failed.spec), /Blue|Nine/)
  assert.match(failed.spec.prompt, /Question 1[\s\S]*Question 2/)
  const told = await s.says('Soup.')
  assert.deepEqual([told.said, told.spec.folder], [`Soup.\n\n${FRESH}`, failed.spec.folder])
  assert.equal((await s.says('Tea.')).said, 'Tea.')
})

test('a result may go out while every source that was given can be read', async () => {
  const s = await talk('ses-1')
  await s.write('SHUT', { project: 'p-1' })
  const { id } = await s.says('Nine.', { sources: ['SHUT'] })
  const steps: [string, () => Promise<void>, boolean][] = [
    ['open', async () => {}, false],
    ['closed', () => s.write('SHUT', { project: null }), true],
    ['shared again', () => s.write('SHUT', { project: 'p-1' }), false],
    ['closed and deleted', async () => { await s.write('SHUT', { project: null }); await s.remove('SHUT') }, true],
    ['its number given to an open issue', () => s.put('issues', 'SHUT', { title: 'Lunch' }), true],
  ]
  for (const [what, change, closed] of steps) {
    s.platform.clock.advance(1000)
    await change()
    assert.equal(await s.isClosed(id), closed, what)
  }
  const next = await s.says('Soup.')
  assert.doesNotMatch(JSON.stringify(next.spec), /Nine|Secret/)
  const again = await s.runs.rerun(s.accountId, next.id, { startedBy: s.accountId })
  assert.doesNotMatch(JSON.stringify(await s.claimed()), /Nine|Secret/)
  assert.equal(await s.isClosed(again.id), false)
})

test('starting again passes on the person’s own files, never a document that was handed over then', async () => {
  const s = await talk('ses-1')
  const files = await Promise.all(['mine.txt', 'reference/Pay.docx', 'reference/Pay.docx.txt'].map(async path => ({ path, fileId: (await s.files.put(s.accountId, { name: path.replace('/', '-'), body: Buffer.from(path), source: 'upload' })).id })))
  const first = await s.says('Nine.', { inputs: files.slice(0, 1) })
  await s.platform.db.query('update runs_runs set inputs = $2 where id = $1', [first.id, JSON.stringify(files.map(file => (file.path.endsWith('.docx') ? { ...file, document: 'doc-shut' } : file)))])
  const again = await s.runs.rerun(s.accountId, first.id, { startedBy: s.accountId })
  assert.deepEqual((await s.claimed()).inputs.map(input => input.path), ['mine.txt'])
  assert.deepEqual(await s.runs.givenTo(s.accountId, again.id), ['OPEN'])
})

test('a chat about a document of a private issue goes on on that document’s own page', async () => {
  const s = await bench()
  await s.put('documents', 'doc-shut', { ...memoOf('Secret'), issue: 'SHUT' })
  await s.send({ sessionId: 'ses-doc', documentId: 'doc-shut', message: 'Shorter' })
  await s.ends(await s.claimed(), { type: 'done', text: 'It is one page now.', files: [] })
  const { run } = await s.send({ sessionId: 'ses-doc', documentId: 'doc-shut', message: 'Shorter still' })
  assert.match((await s.claimed()).prompt, /It is one page now/)
  assert.deepEqual((await s.runs.givenTo(s.accountId, [run?.id ?? ''])).toSorted(), ['SHUT', 'doc-shut'], 'what is made there has the whole list')
})

for (const how of ['on that page', 'before it was about that document']) test(`a chat starts fresh on a document’s own page when a source it was given ${how} is private now, also when the document was made from it too`, async () => {
  const s = await bench()
  await s.put('issues', 'PAY', { title: 'Pay', importedPrivate: true, project: 'p-1' })
  await s.put('documents', 'doc-source', { ...memoOf('Nine'), issue: 'PAY' })
  await s.put('documents', 'doc-page', { ...memoOf('Lunch'), issue: null, copiedFor: ['PAY'] })
  await s.send({ sessionId: 'ses-page', message: 'Shorter', ...(how === 'on that page' ? { documentId: 'doc-page', sources: ['PAY'] } : { sources: ['doc-source'] }) })
  await s.ends(await s.claimed(), { type: 'done', text: 'It says nine now.', files: [] })
  await s.write('PAY', { project: null })
  await s.put('documents', 'doc-source', { ...memoOf('Lunch'), issue: 'OPEN' })
  await s.send({ sessionId: 'ses-page', documentId: 'doc-page', message: 'Longer' })
  assert.doesNotMatch((await s.claimed()).prompt, /It says nine now/)
})

test('a chat on a document’s own page starts fresh once the document was moved and what it was made from is private', async () => {
  const s = await bench()
  await s.put('documents', 'doc-moved', { ...memoOf('Nine'), issue: 'SHUT' })
  await s.send({ sessionId: 'ses-moved', documentId: 'doc-moved', message: 'Shorter' })
  await s.ends(await s.claimed(), { type: 'done', text: 'It says nine now.', files: [] })
  await s.put('documents', 'doc-moved', { ...memoOf('Lunch'), issue: 'OPEN' })
  await s.send({ sessionId: 'ses-moved', documentId: 'doc-moved', message: 'Longer' })
  assert.doesNotMatch((await s.claimed()).prompt, /It says nine now/)
})

test('the number of a deleted private issue starts nothing of the old issue when a new one gets it, and the new one works', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  await s.send({ issueId: 'SHUT', sessionId: 'ses-old' })
  await s.ends(await s.claimed(), { type: 'done', text: 'Ready.', files: [] })
  const waits = await s.send({ issueId: 'SHUT', sessionId: 'ses-old', message: 'And more' })
  await s.write('SHUT', { project: null })
  s.platform.clock.advance(1000)
  await s.remove('SHUT')
  await s.put('issues', 'SHUT', { title: 'Lunch', description: 'Soup' })
  s.platform.clock.advance(1000)
  assert.deepEqual(await s.claim(s.computer.token), [])
  assert.equal((await s.runs.get(s.accountId, waits.run?.id as RunId))?.reason, 'issue_gone')
  assert.deepEqual((await s.send({ sessionId: 'ses-old', issueId: 'SHUT', message: 'Go on' })).refused, GONE)
  assert.equal(await s.runs.latestForIssue(s.accountId, 'SHUT'), null, 'the new issue has no chat yet')
  assert.equal((await s.send({ sessionId: 'ses-new', issueId: 'SHUT' })).status, 200)
  await s.ends(await s.claimed(), { type: 'done', text: 'Soup.', files: [] })
  assert.equal((await s.send({ sessionId: 'ses-new', issueId: 'SHUT' })).status, 200)
  assert.match((await s.claimed()).prompt, /Soup/)
})

test('what work on a deleted private issue wrote does not land on the new issue with its number', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  await s.send({ issueId: 'SHUT' })
  const late = await s.claimed()
  await s.write('SHUT', { project: null })
  await s.remove('SHUT')
  s.platform.clock.advance(1000)
  await s.put('issues', 'SHUT', { title: 'Lunch' })
  await s.ends(late, { type: 'done', text: 'Nine.', files: [] })
  await s.send({ issueId: 'SHUT' })
  await s.ends(await s.claimed(), { type: 'done', text: 'Soup.', files: [] })
  const comments = (await s.records.list(s.accountId, 'activity')).map(({ data }) => data as { issue?: string; kind?: string; text?: string }).filter(said => said.issue === 'SHUT' && said.kind === 'comment').map(said => said.text)
  assert.deepEqual(comments, ['Soup.'])
})

test('work that was offered to a computer and never confirmed is not offered again after its private issue is deleted', async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  await s.send({ issueId: 'SHUT' })
  const spec = await s.claimed()
  await s.write('SHUT', { project: null })
  await s.remove('SHUT')
  s.platform.clock.advance(30_000)
  assert.deepEqual(await s.claim(s.computer.token), [])
  const run = await s.runs.get(s.accountId, spec.id)
  assert.deepEqual([run?.state, run?.reason], ['stopped', 'issue_gone'])
  assert.notEqual((await s.report(s.computer.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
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
  const accountId = (await testSignIn(s.app, s.platform)).accountId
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
    const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId, agent: 'claude', message: 'Go', ...more })
    await s.ends(await s.claimed(), { type: 'done', text: 'Ready.', files: [] })
    return run.id
  }
  await start('ses-other', { sources: ['doc-other'] })
  const theirs = newAccount()
  await s.start(theirs, { sessionId: 'ses-1', sources: ['doc-theirs'] })
  await start('ses-1', { sources: ['doc-1', 'OPEN'] })
  await start('ses-1', { documentId: 'doc-2' })
  const filed = await start('ses-1', {})
  await s.platform.db.query('update runs_runs set inputs = $2, given = null where id = $1', [filed, JSON.stringify([{ fileId: 'file_1', path: 'report.md', document: 'doc-3' }, { fileId: 'file_2', path: 'plain.txt' }])])
  const last = await start('ses-1', { issueId: 'OPEN' })
  await start('ses-1', { sources: ['doc-later'] })
  assert.deepEqual((await s.runs.givenTo(s.accountId, last)).toSorted(), ['OPEN', 'doc-1', 'doc-2', 'doc-3'])
  assert.deepEqual(await s.runs.givenTo(newAccount(), last), [])
})

test('starting again a run from before the note hands over what the person attached and no old copy', async () => {
  const s = await bench()
  const inputs = await Promise.all(['inputs/mine.txt', 'reference/Pay list.md', 'report.md'].map(async path => ({ path, fileId: (await s.files.put(s.accountId, { name: path, body: Buffer.from(path), source: 'upload' })).id })))
  const run = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-1', issueId: 'OPEN', agent: 'claude', message: 'Compare them', inputs })
  await s.ends(await s.claimed(), { type: 'done', text: 'Done.', files: [] })
  await s.platform.db.query('update runs_runs set given = null where id = $1', [run.id])
  await s.runs.rerun(s.accountId, run.id, { startedBy: s.accountId })
  assert.deepEqual((await s.claimed()).inputs.map(input => input.path), ['inputs/mine.txt'])
})

for (const closing of ['private', 'deleted', null] as const) test(`work on a document ${closing ? `is not started again once its issue is ${closing}, but starts when the person asks on its page` : 'starts again while its issue is shared'}`, async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  await s.put('documents', 'doc-shut', { title: 'Pay list', issue: 'SHUT', body: [{ id: 'x', type: 'p', text: 'Secret words' }] })
  const sessionId = `ses-${randomUUID()}`
  await s.send({ sessionId, documentId: 'doc-shut', message: 'Shorter' })
  const first = await s.claimed()
  await s.ends(first, { type: 'failed', error: 'It broke.' })
  if (closing) await s.write('SHUT', { project: null })
  if (closing === 'deleted') await s.remove('SHUT')
  const again = await s.post(`/api/runs/${first.id}/rerun`, { requestId: randomUUID() })
  assert.deepEqual(again.refused, closing ? closing === 'deleted' ? GONE : REFUSED : [200, undefined])
  if (!closing) return assert.match((await s.claimed()).prompt, /Pay list/)
  await assert.rejects(s.runs.rerun(s.accountId, first.id, { startedBy: s.accountId, requestId: 'tap:1', unlessMoved: true }), { code: 'issue_private' })
  assert.deepEqual(await s.claim(s.computer.token), [])
  await s.send({ sessionId, documentId: 'doc-shut', message: 'Shorter, please' })
  assert.match((await s.claimed()).prompt, /Pay list/)
})

for (const [closing, refused] of [['private', REFUSED], ['deleted', GONE]] as const) test(`a message is not started again once the issue of any document it quotes is ${closing}`, async () => {
  const message = '> **Shared memo**\n> Shared words\n\nCompare\n\n> **Secret memo**\n> Secret words\n\nin a table'
  for (const [name, quote, closes] of [['last', [{ document: 'doc-open' }, { document: 'doc-shut' }], true], ['alone', { document: 'doc-shut' }, true], ['not named', [{ document: 'doc-open' }, {}], false]] as const) {
    const s = await bench()
    await s.write('SHUT', { project: 'p-1' })
    await s.put('documents', 'doc-shut', { ...memoOf('Secret'), issue: 'SHUT' })
    await s.put('documents', 'doc-open', { ...memoOf('Shared'), issue: 'OPEN' })
    const first = await s.send({ message, quote })
    await s.ends(await s.claimed(), { type: 'failed', error: 'It broke.' })
    const shared = await s.post(`/api/runs/${first.run?.id}/rerun`, { requestId: randomUUID() })
    assert.equal(shared.status, 200, name)
    await s.ends(await s.claimed(), { type: 'failed', error: 'It broke.' })
    await s.write('SHUT', { project: null })
    if (closing === 'deleted') await s.remove('SHUT')
    const again = await s.post(`/api/runs/${shared.run?.id}/rerun`, { requestId: randomUUID() })
    assert.deepEqual(again.refused, closes ? refused : [200, undefined], name)
    assert.equal((await s.claim(s.computer.token)).length, closes ? 0 : 1, name)
  }
})

for (const on of ['a chat', 'the page of a document made from it'] as const) test(`${on} leaves out what it quoted from a document once that is private, and keeps the person’s own words`, async () => {
  const s = await bench()
  await s.write('SHUT', { project: 'p-1' })
  await s.put('documents', 'doc-shut', { ...memoOf('Secret'), issue: 'SHUT' })
  await s.put('documents', 'doc-page', { ...memoOf('Lunch'), issue: null, copiedFor: ['doc-shut'] })
  const about = { sessionId: 'ses-1', ...(on !== 'a chat' && { documentId: 'doc-page' }) }
  await s.send({ ...about, message: 'Look at this\n\n> **Secret memo**\n> Secret words\n\nand shorten it', quote: { document: 'doc-shut' } })
  await s.ends(await s.claimed(), { type: 'done', text: 'It says nine now.', files: [] })
  await s.write('SHUT', { project: null })
  await s.send({ ...about, message: 'Longer' })
  const { prompt } = await s.claimed()
  assert.match(prompt, /Look at this\s+and shorten it[\s\S]*Longer/)
  assert.doesNotMatch(prompt, /Secret|It says nine now/)
})

for (const [what, about, closes, outcome] of [
  ['the work is on an issue that became private', { issueId: 'SHUT' }, async s => s.write('SHUT', { project: null }), 'refused'],
  ['the issue of the work became private and was deleted', { issueId: 'SHUT' }, async s => {
    await s.write('SHUT', { project: null })
    await s.remove('SHUT')
  }, 'refused'],
  ['a document that the work was given has a private issue now', { issueId: 'OPEN', sources: ['doc-shut'] }, async s => s.write('SHUT', { project: null }), 'without it'],
] as Array<[string, object, (s: Awaited<ReturnType<typeof bench>>) => Promise<void>, 'refused' | 'without it']>) test(`a file handed with an answer meets the same check as one handed with a start: ${what}`, async () => {
  const outcomes = []
  for (const way of ['answer', 'start'] as const) {
    const s = await bench()
    await s.write('SHUT', { project: 'p-1' })
    await s.put('documents', 'doc-shut', { title: 'Pay list', issue: 'SHUT', body: [{ id: 'x', type: 'p', text: 'Secret words' }] })
    const sessionId = `ses-${randomUUID()}`
    await s.send({ sessionId, message: 'Compare them', ...about })
    const first = await s.claimed()
    await s.ends(first, { type: 'question', text: 'Which floor?' })
    await closes(s)
    const inputs = [{ fileId: (await s.files.put(s.accountId, { name: 'lease.txt', body: Buffer.from('Clause 4'), source: 'upload' })).id, path: 'inputs/lease.txt' }]
    const said = { message: 'See the lease', inputs }
    const tried = way === 'answer' ? s.runs.answer(s.accountId, first.id, { startedBy: s.accountId, text: said.message, inputs }) : s.runs.start(s.accountId, { startedBy: s.accountId, sessionId, ...about, ...said })
    const refused = await tried.then(() => null, (error: { status: number; code: string; message: string }) => [error.status, { code: error.code, message: error.message }])
    const [next] = await s.claim(s.computer.token)
    outcomes.push({ refused, files: next?.inputs.map(input => input.path) ?? null, secret: next?.prompt.includes('Pay list') ?? null })
  }
  assert.deepEqual(outcomes[0], outcomes[1])
  assert.deepEqual(outcomes[0], outcome === 'refused' ? { refused: what.includes('deleted') ? GONE : REFUSED, files: null, secret: null } : { refused: null, files: ['inputs/lease.txt'], secret: false })
})

test('documents and issues sent with an answer are read by the same rule as with any other message', async () => {
  const s = await bench()
  const other = await testSignIn(s.app, s.platform, 'binh@khachhang.vn')
  await s.put('documents', 'theirs', { title: 'Their plan', body: [{ id: 'b1', type: 'p', text: 'Their words' }] }, other.accountId)
  await s.put('issues', 'GONE', { title: 'Old', description: 'Gone words' })
  await s.remove('GONE')
  await s.put('issues', 'WORK', { title: 'Annual report' })
  const waits = async (sessionId: string) => {
    await s.send({ sessionId, issueId: 'WORK', message: 'Write it' })
    const asked = await s.claimed()
    await s.ends(asked, { type: 'question', text: 'Which year?' })
    return asked
  }
  let n = 0
  const heard = async (sources: string[]) => {
    const at = ++n
    const told = []
    for (const way of ['answer', 'message']) {
      const sessionId = `ses-${way}-${at}`
      const asked = await waits(sessionId)
      const { status, refused, run } = way === 'answer' ? await s.post(`/api/runs/${asked.id}/answer`, { requestId: randomUUID(), text: '2025', sources }) : await s.send({ sessionId, issueId: 'WORK', message: '2025', sources })
      const spec = await s.claimed()
      await s.ends(spec, { type: 'done', text: 'Ready.', files: [] })
      told.push({ status, refused, sources: run?.sources, prompt: spec.prompt, text: (await s.runs.get(s.accountId, spec.id))?.text })
    }
    assert.deepEqual(told[0], told[1], sources.join())
    return told[0]!
  }
  const open = await heard(['OPEN'])
  assert.deepEqual([open.status, open.sources], [200, ['OPEN']])
  assert.match(open.prompt, /Open words/)
  assert.equal(open.text, 'Ready.')
  const note = 'Ready.\n\nLegan couldn’t open something you mentioned, so this work went ahead without it.'
  const shut = await heard(['SHUT'])
  assert.equal(shut.text, note)
  assert.match(shut.prompt, /One linked work item is private and was left out\./)
  assert.doesNotMatch(shut.prompt, /Salary|Secret/)
  const none = await heard(['no-such-id'])
  assert.equal(none.text, note)
  for (const id of ['theirs', 'GONE']) {
    const { status, prompt, text } = await heard([id])
    assert.equal(text, note)
    assert.deepEqual([status, prompt], [none.status, none.prompt])
    assert.doesNotMatch(prompt, /Their|Gone words/)
  }
})

test('work mentions only the sources missing on this try', async () => {
  const s = await bench()
  await s.write('OPEN', { project: 'p-1', document: 'auto' })
  await s.send({ issueId: 'OPEN', sources: ['auto', 'SHUT'] })
  const first = await s.claimed()
  await s.ends(first, { type: 'done', text: 'Ready.' })
  const note = 'Ready.\n\nLegan couldn’t open something you mentioned, so this work went ahead without it.'
  assert.equal((await s.runs.get(s.accountId, first.id))?.text, note)
  await s.write('SHUT', { importedPrivate: false })
  await s.post(`/api/runs/${first.id}/rerun`, { requestId: randomUUID() })
  const next = await s.claimed()
  await s.ends(next, { type: 'done', text: 'Ready.' })
  assert.equal((await s.runs.get(s.accountId, next.id))?.text, 'Ready.')
  await s.remove('SHUT')
  await s.post(`/api/runs/${next.id}/rerun`, { requestId: randomUUID() })
  const again = await s.claimed()
  await s.ends(again, { type: 'done', text: 'Ready.' })
  assert.equal((await s.runs.get(s.accountId, again.id))?.text, note)
})

for (const [what, sources] of [['the document of its issue', ['doc-gone']], ['a resource of its project', ['res-gone']]] as const) test(`work says nothing about ${what}, which comes along by itself`, async () => {
  const s = await bench()
  await s.put('projects', 'p-1', { name: 'Audit', resources: ['res-gone'] })
  await s.write('OPEN', { project: 'p-1', document: 'doc-gone' })
  await s.send({ issueId: 'OPEN', sources })
  const spec = await s.claimed()
  await s.ends(spec, { type: 'done', text: 'Ready.' })
  assert.equal((await s.runs.get(s.accountId, spec.id))?.text, 'Ready.')
})

test('work says nothing about a source that the person did not choose', async () => {
  const s = await bench()
  await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-1', issueId: 'OPEN', message: 'Go', sources: ['SHUT', 'no-such-id'] })
  const spec = await s.claimed()
  await s.ends(spec, { type: 'done', text: 'Ready.' })
  assert.equal((await s.runs.get(s.accountId, spec.id))?.text, 'Ready.')
})

test('work with a list of what the person chose says so for a missing one on it, and nothing about the others', async () => {
  const s = await bench()
  const said = async (chosen: string[]) => {
    await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: `ses-${randomUUID()}`, issueId: 'OPEN', message: 'Go', sources: ['SHUT', 'no-such-id'], chosen })
    const spec = await s.claimed()
    await s.ends(spec, { type: 'done', text: 'Ready.' })
    return (await s.runs.get(s.accountId, spec.id))?.text
  }
  assert.equal(await said(['SHUT']), 'Ready.\n\nLegan couldn’t open something you mentioned, so this work went ahead without it.')
  assert.equal(await said([]), 'Ready.')
})
