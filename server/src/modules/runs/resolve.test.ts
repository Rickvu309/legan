import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { SourceAnswer, SourcePick } from '../../../../shared/index.ts'
import { newId, type Tx } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { NOT_HELD } from './reach.ts'
import { account, bench, OTHER, REPO } from './testing/router.ts'

type Work = { sessionId?: string; issueId?: string; documentId?: string; projectId?: string; sources?: string[]; files?: { fileId: string }[] }

async function asking() {
  const s = await bench()
  const { person } = s
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  const write = async (collection: string, id: string, data: Record<string, unknown>, by = person.accountId) => {
    const [result] = await s.records.mutate(by, 'browser', [{ mutationId: randomUUID(), collection, id, op: 'put', data }])
    assert.equal(result?.status, 'applied')
  }
  const file = async (by = person.accountId) => {
    const { id } = await s.files.put(by, { name: 'brief.txt', body: new TextEncoder().encode(randomUUID()), source: 'upload' })
    await s.files.text(by, id)
    return { fileId: String(id) }
  }
  const ask = async (work: Work, pick: SourcePick | null = null, kind = work.documentId ? 'document' : 'chat') => {
    const res = await s.request('POST', '/api/runs/resolve', { headers: person.headers, body: { kind, pick, ...work } })
    assert.equal(res.status, 200)
    return (await res.json()) as SourceAnswer
  }
  await write('issues', 'OWN', { title: 'Typed here' })
  await write('issues', 'MAIL', { title: 'From a client', outside: true })
  await write('documents', 'doc-own', { title: 'Notes', body: [] })
  await write('documents', 'doc-mail', { title: 'From a client', body: [], outside: true })
  await write('issues', 'HOLDS', { title: 'Its document came by mail', document: 'doc-mail' })
  const upload = await file()
  await write('projects', 'p-1', { name: 'Audit', files: [{ id: upload.fileId, fileId: upload.fileId, name: 'brief.txt', usedByLegan: true }] })
  const talked = async (sessionId: string, work: Work) => {
    const { body } = await s.post('/api/runs', { sessionId, message: 'First', ...work })
    const [spec] = [...await s.claim(desk), ...await s.claim(laptop)]
    assert.equal(spec?.id, body.run.id)
    for (const on of [desk, laptop]) if (body.run.id && (await s.run(body.run.id)).machineId === on.machineId) await s.finish(on, spec.id, spec.leaseToken)
    return sessionId
  }
  return { ...s, desk, laptop, write, file, ask, upload, talked }
}

type Asking = Awaited<ReturnType<typeof asking>>

const HELD: Record<string, { stranger: boolean; work: (s: Asking) => Promise<Work> | Work }> = {
  'typed words': { stranger: false, work: () => ({}) },
  'an issue typed here': { stranger: false, work: () => ({ issueId: 'OWN' }) },
  'a document written here': { stranger: false, work: () => ({ documentId: 'doc-own' }) },
  'a file the person put in the project': { stranger: false, work: s => ({ projectId: 'p-1', files: [s.upload] }) },
  'an issue from outside': { stranger: true, work: () => ({ issueId: 'MAIL' }) },
  'a document from outside': { stranger: true, work: () => ({ documentId: 'doc-mail' }) },
  'an issue that holds a document from outside': { stranger: true, work: () => ({ issueId: 'HOLDS' }) },
  'a source from outside': { stranger: true, work: () => ({ issueId: 'OWN', sources: ['MAIL'] }) },
  'an attached file': { stranger: true, work: async s => ({ files: [await s.file()] }) },
  'a conversation about words typed here': { stranger: false, work: async s => ({ sessionId: await s.talked('ses-own', {}) }) },
  'a conversation that began with a text from outside': { stranger: true, work: async s => ({ sessionId: await s.talked('ses-mail', { documentId: 'doc-mail' }) }) },
}

const WAYS: Record<string, { settings: Record<string, unknown>; pick: SourcePick | null }> = {
  'nothing picked': { settings: {}, pick: null },
  'Codex as the default agent': { settings: { agent: 'codex' }, pick: null },
  'a Codex account set for this work': { settings: { routes: Object.fromEntries(['chat', 'document'].map(kind => [kind, { agent: 'codex', source: null, model: null }])) }, pick: null },
  'Codex picked': { settings: {}, pick: { agent: 'codex' } },
  'Claude Code picked': { settings: { agent: 'codex' }, pick: { agent: 'claude' } },
}

for (const [name, { stranger, work }] of Object.entries(HELD)) {
  test(`the answer before sending is what the start then does: ${name}`, async () => {
    const s = await asking()
    const { source: codex } = await s.keyOf(s.desk, 'codex')
    const about = await work(s)
    const seen: Record<string, string | null> = {}
    for (const [way, { settings, pick }] of Object.entries(WAYS)) {
      const routes = settings['routes'] ? { routes: Object.fromEntries(Object.entries(settings['routes']).map(([kind, one]) => [kind, { ...one, source: codex }])) } : {}
      await s.set({ machine: s.laptop.machineId, ...settings, ...routes })
      const { chosen, refused } = await s.ask(about, pick)
      const { status, body } = await s.post('/api/runs', { sessionId: `ses-${randomUUID()}`, message: 'Do it', ...about, pick })
      assert.equal(status, 200, way)
      if (refused) assert.deepEqual([body.run.state, body.run.reason, body.run.error], ['failed', refused.reason, refused.text], way)
      else assert.deepEqual([body.run.state, body.run.agent, body.run.choice?.source, body.run.choice?.reason, body.run.choice?.computer], ['queued', chosen?.agent, chosen?.source, chosen?.reason, chosen?.because], way)
      seen[way] = chosen?.agent ?? refused?.reason ?? null
      if (body.run.state !== 'queued') continue
      const [onDesk, onLaptop] = [await s.claim(s.desk), await s.claim(s.laptop)]
      const [spec] = [...onDesk, ...onLaptop]
      const on = onDesk.length ? s.desk : s.laptop
      assert.deepEqual([spec?.id, on.machineId], [body.run.id, chosen?.machine], way)
      await s.finish(on, body.run.id, spec!.leaseToken)
    }
    if (about.sessionId) return assert.equal(seen['nothing picked'], 'claude')
    assert.deepEqual(Object.values(seen), stranger ? ['claude', 'claude', NOT_HELD.reason, NOT_HELD.reason, 'claude'] : ['claude', 'codex', 'codex', 'codex', 'claude'])
  })
}

test('the answer before sending is what a turn of the conversation with Legan then does', async () => {
  const s = await asking()
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  const row = async () => (await s.platform.db.query('select agent, source, source_reason, computer_reason, model from runs_runs where turn is not null order by n desc limit 1')).rows[0]
  const { source: codex } = await s.keyOf(s.desk, 'codex')
  for (const [at, settings] of [{}, { agent: 'codex' }, { machine: s.laptop.machineId, models: { claude: 'opus' } }, { routes: { thread: { agent: 'codex', source: codex, model: null } } }].entries()) {
    await s.set({ machine: s.desk.machineId, ...settings })
    const { chosen } = await s.ask({}, null, 'thread')
    assert.equal(await turns.queue(s.person.accountId, `turn_${at}`), null)
    assert.deepEqual(await row(), { agent: 'claude', source: chosen?.source, source_reason: chosen?.reason, computer_reason: chosen?.because, model: chosen?.model }, `settings ${at}`)
    const [onDesk, onLaptop] = [await s.claim(s.desk), await s.claim(s.laptop)]
    assert.deepEqual([[...onDesk, ...onLaptop].map(run => run.sessionId), (onDesk.length ? s.desk : s.laptop).machineId], [[`turn_${at}`], chosen?.machine], `settings ${at}`)
    for (const run of [...onDesk, ...onLaptop]) await s.finish(onDesk.length ? s.desk : s.laptop, run.id, run.leaseToken)
  }
})

test('a conversation that Codex holds is refused before sending once it has a text from outside', async () => {
  const s = await asking()
  await s.set({ agent: 'codex', machine: s.desk.machineId })
  const sessionId = await s.talked('ses-codex', { issueId: 'OWN' })
  assert.equal((await s.ask({ sessionId })).chosen?.agent, 'codex')
  assert.deepEqual((await s.ask({ sessionId, sources: ['MAIL'] })).refused, { reason: NOT_HELD.reason, text: NOT_HELD.error, machine: null, account: null })
  await s.write('issues', 'OWN', { title: 'Typed here', outside: true })
  assert.equal((await s.ask({ sessionId })).refused?.reason, NOT_HELD.reason)
})

test('a document from outside that a conversation holds counts before sending', async () => {
  const s = await asking()
  await s.set({ agent: 'codex', machine: s.desk.machineId })
  const sessionId = await s.talked('ses-holds', {})
  assert.equal((await s.ask({ sessionId })).chosen?.agent, 'codex')
  await s.runs.linkDocument(s.person.accountId, sessionId, 'doc-mail')
  assert.equal((await s.ask({ sessionId })).refused?.reason, NOT_HELD.reason)
})

test('a build whose setting names an account never moves to another one, also when that account asks or is off', async () => {
  const s = await asking()
  const spare = await s.computer('Spare', [account('claude', OTHER)])
  const { source } = await s.keyOf(s.desk, 'claude')
  await s.set({ machine: spare.machineId, routes: { build: { agent: 'claude', source, model: null } } })
  const build = async () => {
    const { chosen, refused } = await (await s.request('POST', '/api/runs/resolve', { headers: s.person.headers, body: { kind: 'build', repository: REPO } })).json() as SourceAnswer
    return chosen ? chosen.source : refused?.reason
  }
  assert.equal(await build(), source)
  for (const on of [s.desk, s.laptop]) await s.poll(on, [account('claude', 'f'.repeat(64), { fingerprint: 'f'.repeat(64) })])
  assert.equal(await build(), 'cannot_start')
  for (const on of [s.desk, s.laptop]) {
    await s.poll(on, [account('claude', 'c'.repeat(64))])
    assert.equal((await s.request('DELETE', '/api/runner/accounts/claude', { token: on.token })).status, 204)
  }
  assert.equal(await build(), 'cannot_start')
  assert.deepEqual(await s.claim(spare), [])
})

test('a page can’t say itself that work holds nothing from outside', async () => {
  const s = await asking()
  await s.set({ agent: 'codex', machine: s.desk.machineId })
  const lie = { issueId: 'MAIL', outside: false, mode: 'work' }
  assert.equal((await s.ask(lie)).chosen?.agent, 'claude')
})

test('an id from another workspace gets the same answer as an id that never was', async () => {
  const s = await asking()
  await s.set({ agent: 'codex', machine: s.desk.machineId })
  const other = await testSignIn(s.app, s.platform)
  assert.notEqual(other.accountId, s.person.accountId)
  for (const collection of ['issues', 'documents', 'projects']) await s.write(collection, 'THEIRS', { title: 'Private', name: 'Private', outside: true }, other.accountId)
  const theirs = await s.file(other.accountId)
  await s.runs.start(other.accountId, { startedBy: other.accountId, sessionId: 'ses-theirs', message: 'Private', issueId: 'THEIRS' })
  const never = { fileId: newId('file', s.platform.clock.now().getTime()) }
  for (const key of ['issueId', 'documentId', 'projectId', 'sessionId']) {
    const known = await s.ask({ [key]: key === 'sessionId' ? 'ses-theirs' : 'THEIRS' })
    assert.deepEqual(known, await s.ask({ [key]: 'NEVER' }), key)
    assert.equal(known.chosen?.agent, 'codex', key)
  }
  assert.deepEqual(await s.ask({ sources: ['THEIRS'] }), await s.ask({ sources: ['NEVER'] }))
  assert.deepEqual(await s.ask({ files: [theirs] }), await s.ask({ files: [never] }))
})

test('asking writes nothing and takes no lock', async t => {
  const s = await asking()
  const sessionId = await s.talked('ses-read', { issueId: 'HOLDS' })
  const about = { sessionId, issueId: 'MAIL', documentId: 'doc-own', projectId: 'p-1', sources: ['OWN', 'doc-mail'], files: [await s.file()] }
  const reads = [t.mock.method(s.files, 'meta'), t.mock.method(s.files, 'text'), t.mock.method(s.files, 'open')]
  const said: string[] = []
  const { query, tx } = s.platform.db
  t.mock.method(s.platform.db, 'query', (...args: Parameters<typeof query>) => { said.push(args[0]); return query.apply(s.platform.db, args) })
  const inside: string[][] = []
  t.mock.method(s.platform.db, 'tx', <T>(work: (current: Tx) => Promise<T>) => tx.call(s.platform.db, async (current: Tx) => {
    const own: string[] = []
    inside.push(own)
    const ask = current.query
    t.mock.method(current, 'query', (...args: Parameters<typeof ask>) => { own.push(args[0]); return ask.apply(current, args) })
    return work(current)
  }))
  assert.equal((await s.ask(about)).chosen?.agent, 'claude')
  assert.ok(said.length > 0)
  assert.deepEqual(inside.map(([first]) => first), ['set transaction isolation level repeatable read, read only'])
  assert.deepEqual(reads.map(read => read.mock.callCount()), [0, 0, 0])
  assert.deepEqual([...said, ...inside.flatMap(([, ...rest]) => rest)].filter(sql => !/^\s*(select|with)\b/i.test(sql) || /\b(for (no key )?(update|share)|insert into|update \w+ set|delete from|pg_advisory\w*)\b/i.test(sql)), [])
})
