import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Collection, SyncedKey } from '../../shared/index.ts'
import type { RunSpec } from './modules/machines/index.ts'
import { LINES, listening, twoAccounts, type Person, type Two } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'

type Data = Record<string, unknown>
type Told = Map<string, string>

const KINDS = Object.keys({
  people: 0, teams: 0, labels: 0, projects: 0, initiatives: 0, issues: 0, documents: 0, savedViews: 0,
  inbox: 0, runs: 0, agentSessions: 0, invites: 0, orgViews: 0, automations: 0, computers: 0, agentRuns: 0,
  documentVersions: 0, channelMessages: 0, reviews: 0, sessions: 0, connections: 0, labelGroups: 0, templates: 0, invoices: 0,
  auditLog: 0, documentTemplates: 0, documentGuidelines: 0, deckTemplates: 0, deletedDocuments: 0, library: 0, updates: 0, requirements: 0,
  blueprints: 0, factoryRevisions: 0, workOrders: 0, workAttempts: 0, workReviews: 0, specProposals: 0, guidanceNotes: 0, workDeliveries: 0,
  checkTries: 0, agentAccounts: 0, hubs: 0, aiSources: 0, hubUses: 0, hubPlans: 0, factoryPhases: 0, factoryComments: 0, factorySuggestions: 0,
  testCases: 0, testRuns: 0, testResults: 0, feedback: 0, feedbackThemes: 0, workspace: 0, agent: 0, favorites: 0,
  issuesList: 0, inboxView: 0, searchView: 0, projectsView: 0, initiativesView: 0, viewsView: 0, recents: 0, workView: 0,
  documentView: 0, agentModel: 0, agentStarred: 0, sidebar: 0, computer: 0, channels: 0, reviewsPending: 0, settings: 0,
  importJob: 0, pins: 0, factoryViews: 0, activity: 0, homeDocumentViews: 0, orgPeople: 0, accessRequests: 0, automationRuns: 0,
  teamActivity: 0, labelMeta: 0, drafts: 0, storeValues: 0, storeOrder: 0,
} satisfies Record<Collection | SyncedKey, 0>)
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const NAME = { name: 'Alone', slug: 'alone' }
const SAMPLES = ['sample-memo', 'sample-deck']
const QUERIES: Readonly<Record<string, string>> = { '/runs/tokens': '?from=2026-12-10&days=7&zone=UTC', '/sync/project-history': '?zone=UTC' }
const LISTED = LINES.filter(({ route, who }) => who === 'signed-in' && route.startsWith('GET ') && !route.includes(':') && !route.endsWith('/stream')).map(({ route }) => route.replace('GET /api', ''))
const paragraph = (text: string) => ({ id: 'b1', type: 'p', text })
const picture = (file: string) => ({ id: 'b2', type: 'picture', file, alt: '', width: 20, height: 20 })

const masked = (text: string) => text
  .replace(/"text":"(ok|waiting)",(?="(document|fileId)")/g, '')
  .replace(/\b([a-z]+)_[0-9A-HJKMNP-TV-Z]{26}\b/g, '$1_<id>')
  .replace(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g, '<uuid>')
  .replace(/\bsess_[0-9a-f]{32}\b/g, 'sess_<id>')
  .replace(/"person":"[0-9a-f]{32}"/g, '"person":"<mark>"')
  .replace(/task\+v-[a-z2-7]+/g, 'task+v-<id>')
  .replace(/(TEXT_FROM_OUTSIDE id=\\*")[0-9a-f]{16}/g, '$1<mark>')
  .replace(/(?<=MATERIAL mark:|END mark:)[0-9a-f]{16}/g, '<mark>')
  .replace(/"sha256":"[0-9a-f]{64}"/g, '"sha256":"<mark>"')
  .replace(/\bruns:document:[0-9a-f]{40}/g, 'runs:document:<mark>')
  .replace(/\bver_[0-9a-f]{24}/g, 'ver_<id>')
  .replace(/\bch-inb-[0-9a-z]{26}-[0-9a-f]{8}/g, 'ch-inb-<id>')

const isSample = (value: unknown) => {
  if (!value || typeof value !== 'object') return false
  const { id, data } = value as { id?: unknown; data?: { document?: unknown } | null }
  return SAMPLES.includes(String(id)) || SAMPLES.includes(String(data?.document))
}
const isRecord = (value: unknown) => !!value && typeof value === 'object' && 'collection' in value
const withoutSamples = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    const kept = value.filter(one => !isSample(one)).map(withoutSamples)
    return kept.every(isRecord) ? kept.map(one => ({ one, said: masked(JSON.stringify(one)) })).toSorted((a, b) => (a.said < b.said ? -1 : 1)).map(({ one }) => one) : kept
  }
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, key === 'seq' ? 0 : withoutSamples(one)])) : value
}

function plain(text: string): string {
  if (!text.startsWith('{') && !text.startsWith('[')) return text
  return JSON.stringify(withoutSamples(JSON.parse(text)))
}

async function changesOf(two: Two, who: Person, path = '/sync/stream?after=0'): Promise<Data[]> {
  const said = await listening(two, who, path, async () => {}, 'event: ready')
  return said.split('\n').flatMap(line => (line.startsWith('data: ') ? [JSON.parse(line.slice(6)) as Data] : [])).filter(isRecord)
}

async function lives(isNamed: boolean) {
  const two = await twoAccounts()
  const { platform, records, bot, channels, first: who, fresh, send } = two
  const told: Told = new Map()
  const keep = (name: string, answer: { status: number; text: string; named?: string | null }) => {
    assert.ok(!told.has(name), name)
    told.set(name, masked(`${answer.status} ${answer.named ?? ''} ${plain(answer.text)}`))
  }
  const asks = async (name: string, method: string, path: string, body?: unknown) => {
    platform.clock.advance(1000)
    const answer = await who.ask(method, { path, body })
    keep(name, answer)
    return answer
  }
  const does = async <T>(name: string, method: string, path: string, body?: unknown): Promise<T> => {
    const { status, text } = await asks(name, method, path, body)
    assert.ok(status < 300, `${name} answered ${status}: ${text}`)
    return (text ? JSON.parse(text) : null) as T
  }
  const change = (name: string, collection: string, id: string, op: string, data?: Data) =>
    asks(name, 'POST', '/sync/mutations', { mutations: [{ mutationId: fresh(), collection, id, op, ...(data && { data }) }] })

  const patched = async (name: string, collection: string, id: string, data: Data) => assert.match((await change(name, collection, id, 'patch', data)).text, /"status":"applied"/, name)

  if (isNamed) await who.ok('POST', '/auth/workspace', NAME)
  const me = who.accountId

  await who.put('teams', 'studio', { id: 'studio', name: 'Studio', access: 'open', members: [me] })
  await who.put('teams', 'quiet', { id: 'quiet', name: 'Quiet', access: 'invite', members: ['somebody'] })
  await who.put('projects', 'launch', { id: 'launch', name: 'Launch', team: 'quiet', members: ['somebody'] })
  await who.put('issues', 'STU-1', { title: 'Plan it', status: 'todo', team: 'quiet', project: 'launch', priority: 'none', assignee: 'somebody', creator: 'somebody', labels: [] })
  const documents: Readonly<Record<string, Data>> = {
    mine: { owner: me, visibility: 'Only you' },
    draft: { owner: 'mv', visibility: 'Workspace', draft: true },
    theirs: { owner: 'somebody', visibility: 'Restricted', access: [] },
    private: { owner: 'somebody', visibility: 'Quiet', team: 'quiet' },
    lost: { owner: 'somebody', visibility: 'Studio', team: 'gone' },
  }
  for (const [id, data] of Object.entries(documents)) await who.put('documents', id, { title: `Title ${id}`, body: [paragraph(`Text ${id}`)], ...data })

  for (const collection of [...KINDS, 'kindWithoutReader']) {
    await change(`${collection}: put`, collection, 'one', 'put', { id: 'one', name: 'One', title: 'One', team: 'quiet' })
    await change(`${collection}: patch`, collection, 'one', 'patch', { name: 'Two' })
    await change(`${collection}: delete`, collection, 'one', 'delete')
    await change(`${collection}: put again`, collection, 'two', 'put', { id: 'two', name: 'Two', title: 'Two', team: 'quiet' })
  }

  const revOf = async (id: string) => (await who.all('documents')).find(one => one.id === id)?.rev
  for (const id of ['theirs', 'private']) {
    await does(`save ${id}`, 'POST', `/documents/${id}/save`, { requestId: fresh(), baseRev: await revOf(id), title: `Title ${id}`, body: [paragraph(`Later ${id}`)], newVersion: true })
    await does(`restore ${id}`, 'POST', `/documents/${id}/versions/1/restore`, { requestId: fresh() })
  }

  const sends = async (name: string, file: Blob) => {
    const form = new FormData()
    form.set('file', file, name)
    return (await does<{ id: string }>(`${name} is sent`, 'POST', '/files', form)).id
  }
  const fileId = await sends('notes.txt', new Blob(['Words of a file'], { type: 'text/plain' }))
  const drawn = await sends('dot.png', new Blob([Buffer.from(DOT, 'base64')], { type: 'image/png' }))
  const opens = async (name: string, path: string) => assert.equal((await asks(name, 'GET', path)).status, 200, name)
  const readsFile = async (when: string) => {
    for (const part of ['', '/text']) await opens(`${when}: the file${part}`, `/files/${fileId}${part}`)
  }
  await readsFile('before it is held')
  await does('a document holds it', 'POST', '/documents/theirs/save', { requestId: fresh(), baseRev: await revOf('theirs'), title: 'Title theirs', body: [paragraph('Holds'), picture(drawn)], newVersion: true })
  await patched('a work item holds it', 'issues', 'STU-1', { files: [{ fileId, name: 'notes.txt', size: 15, text: '', lineCount: null, truncated: false }] })
  await readsFile('held by the work item of somebody else')
  await opens('held by the document of somebody else', `/files/${drawn}`)

  const desk = await standInComputer(two, who, 'Desk')
  await desk.connect()
  await who.ok('PUT', `/machines/${desk.machineId}/at-once`, { atOnce: 4 })
  await who.put('settings', 'computer', { agent: 'claude', models: {}, machine: desk.machineId })
  const work = { agent: 'claude', model: 'haiku', machineId: desk.machineId }
  const takes = async (name: string, id: string) => {
    const spec = await desk.next(one => one.id === id)
    keep(`${name}: the prompt`, { status: 200, text: spec.prompt })
    keep(`${name}: what the computer is given`, { status: 200, text: JSON.stringify({ ...spec, tools: undefined, leaseToken: undefined }) })
    for (const [n, input] of spec.inputs.entries()) if (input.fileId) keep(`${name}: the text of file ${n}`, await send('GET', { path: `/runner/runs/${spec.id}/inputs/${input.fileId}`, headers: desk.headers }))
    await desk.report(spec, { type: 'started' })
    return spec
  }
  const writes = async (spec: RunSpec, words: string) => {
    const file = await desk.upload(spec, 'report.md', `# Record\n\n${words}\n`)
    await desk.report(spec, { type: 'done', text: 'Written.', files: [file] })
    return file
  }

  const { run: making } = await does<{ run: { id: string } }>('a run for a work item', 'POST', '/runs', { requestId: fresh(), sessionId: 'agent-session-one', message: 'Write the record', issueId: 'STU-1', sources: ['theirs', 'private', 'mine'], files: [{ fileId }], ...work })
  const result = await writes(await takes('the first run', making.id), 'Bembridge')
  const made = `doc-${making.id}`
  assert.ok((await who.all('documents')).some(({ id, data }) => id === made && JSON.stringify(data).includes('Bembridge')), 'the run made no document')
  await opens('the result of the run', `/files/${result}/text`)

  const { run: again } = await does<{ run: { id: string } }>('a run for a document', 'POST', `/documents/${made}/ask`, { requestId: fresh(), sessionId: 'agent-session-one', message: 'Write it again', ...work })
  const changing = await takes('the second run', again.id)
  await writes(changing, 'Freshwater')
  assert.ok((await who.all('documents')).some(({ id, data }) => id === made && JSON.stringify(data).includes('Freshwater')), 'the run changed no document')

  const { run: free } = await does<{ run: { id: string } }>('a run in a project', 'POST', '/runs', { requestId: fresh(), sessionId: 'agent-session-two', message: 'Write a note', projectId: 'launch', sources: ['theirs'], ...work })
  const asking = await takes('the third run', free.id)
  await desk.report(asking, { type: 'question', text: 'Which year?' })
  const { run: answered } = await does<{ run: { id: string } }>('an answer', 'POST', `/runs/${free.id}/answer`, { requestId: fresh(), text: 'This one' })
  await writes(await takes('the answered run', answered.id), 'Niton')

  for (const [n, [collection, name]] of ([['issues', 'work item'], ['documents', 'document']] as const).entries()) {
    const [issueId, documentId, sessionId] = [`STU-${n + 2}`, `beside-${n}`, `agent-session-gone-${n}`]
    await who.put('documents', documentId, { title: `Beside ${n}`, body: [paragraph('Beside')], owner: 'somebody', visibility: 'Restricted' })
    await who.put('issues', issueId, { title: 'Ends early', status: 'todo', team: null, project: null, priority: 'none', assignee: null, creator: null, labels: [], document: documentId })
    const { run } = await does<{ run: { id: string } }>(`a run whose ${name} is deleted`, 'POST', '/runs', { requestId: fresh(), sessionId, message: 'Write it again', issueId, documentId, ...work })
    const spec = await takes(`the run whose ${name} is deleted`, run.id)
    await change(`the ${name} is deleted`, collection, collection === 'issues' ? issueId : documentId, 'delete')
    await writes(spec, 'Shorwell')
    keep(`what is said when the ${name} is deleted`, { status: 200, text: JSON.stringify((await who.all('activity')).filter(({ data }) => data['issue'] === issueId)) })
  }

  await bot.lookAtNotices()
  const settle = async () => {
    platform.clock.advance(2100)
    while (await channels.processNext()) {}
    await platform.outbox.drain()
  }
  await does('a message with the file', 'POST', '/channels/app/messages', { id: 'message-one', text: 'Look at this plan', seen: null, files: [fileId] })
  await settle()
  const [newest] = JSON.parse((await who.ask('GET', { path: '/bot/history' })).text).entries as Array<{ id: string }>
  await does('a question', 'POST', '/channels/app/messages', { id: 'message-two', text: 'What is new?', seen: newest?.id ?? null })
  await settle()
  platform.clock.advance(1500)
  const heard = async () => (await desk.claim()).find(({ mode }) => mode === 'chat')
  const first = await heard()
  await bot.look()
  const turn = first ?? await heard()
  assert.ok(turn, (await who.ask('GET', { path: '/bot/history' })).text)
  keep('the answer: the prompt', { status: 200, text: turn.prompt })
  const { path = '', token = '' } = turn.tools ?? {}
  for (const [name, given] of [['find_work', { words: 'Title' }], ['read_work', { id: 'theirs' }], ['read_work', { id: 'STU-1' }], ['find_messages', { words: 'plan' }]] as const) {
    keep(`${name} ${JSON.stringify(given)}`, await send('POST', { path: path.replace(/^\/api/, ''), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: given } } }))
  }
  await desk.report(turn, { type: 'started' }, { type: 'done', text: 'Nothing is new.', files: [] })
  await settle()
  await bot.lookAtNotices()

  const { entries } = JSON.parse((await who.ask('GET', { path: '/bot/history' })).text) as { entries: Array<{ id: string; text: string | null }> }
  const message = entries.find(({ text }) => text === 'Look at this plan')
  assert.ok(message)
  assert.ok(entries.some(({ text }) => text === 'Nothing is new.'))

  const reads = async (hasName: boolean) => {
    const answers = new Map<string, Awaited<ReturnType<Person['ask']>>>()
    const paths = [
      ...LISTED.map(one => one + (QUERIES[one] ?? '')),
      ...['theirs', 'private', made].flatMap(id => [`/documents/${id}/versions`, `/documents/${id}/versions/1`, `/documents/${id}/versions/2`]),
      ...[making.id, again.id, free.id, answered.id].flatMap(id => [`/runs/${id}`, `/runs/${id}/events`]),
      ...[fileId, result].flatMap(id => [`/files/${id}`, `/files/${id}/text`]),
      `/files/${drawn}`,
      ...['', '/text'].map(part => `/bot/entries/${message.id}/files/${fileId}${part}`),
    ]
    for (const one of paths) answers.set(one, await who.ask('GET', { path: one }))
    answers.set('/bot/search', await who.ask('POST', { path: '/bot/search', body: { words: 'plan' } }))
    for (const id of [...Object.keys(documents), made]) {
      const { status, named, headers: { 'content-type': type } } = await who.ask('GET', { path: `/documents/${id}/export` })
      answers.set(`/documents/${id}/export`, { status, named, text: String(type), headers: {} })
    }
    const check = (address: string, status: number, body: Data) => {
      const answer = answers.get(address)
      assert.ok(answer, address)
      assert.equal(answer.status, status, address)
      assert.equal(answer.named, null, address)
      assert.deepEqual(JSON.parse(answer.text), body, address)
      answers.delete(address)
    }
    const own = { id: me, ...NAME, role: 'Owner', factory: true, own: true, oldSlugs: [] }
    check('/auth/workspaces', 200, { person: me, workspaces: hasName ? [own] : [] })
    if (hasName) check('/members/invitations', 200, { invitations: [] })
    else check('/members/invitations', 404, { error: { code: 'not_found', message: 'Nothing is here.' } })
    return answers
  }

  const asReader = async () => {
    const reader = { workspace: me, person: me }
    const shown: Data = {}
    for (const collection of KINDS) shown[collection] = withoutSamples(await records.list(reader, collection))
    shown['ids'] = (await records.everyId(reader, 'documents')).filter(id => !SAMPLES.includes(id)).toSorted()
    shown['one'] = await records.get(reader, 'documents', 'theirs')
    shown['known'] = await records.known(reader, ['STU-1', 'theirs', 'lost', 'nowhere'])
    shown['past'] = await records.past(reader, 'documents', 'theirs', ['title', 'body'])
    return shown
  }

  return { two, who, told, reads, asReader, changes: () => changesOf(two, who) }
}

type Life = Awaited<ReturnType<typeof lives>>

const [named, unnamed] = await Promise.all([lives(true), lives(false)])
const told = ({ told: said }: Life) => Object.fromEntries(said)
const answersOf = async ({ reads }: Life, hasName: boolean) => Object.fromEntries([...await reads(hasName)].map(([path, { status, text, named: file }]) => [masked(path), masked(`${status} ${file ?? ''} ${plain(text)}`)]))
const changesTo = async ({ changes }: Life) => (await changes()).filter(one => !isSample(one)).map(one => masked(JSON.stringify(withoutSamples(one)))).join('\n')
const recordsTo = async ({ asReader }: Life) => Object.fromEntries(Object.entries(await asReader()).map(([kind, rows]) => [kind, masked(JSON.stringify(rows))]))
const apart = (a: string, b: string) => {
  const at = Math.max(0, [...a].findIndex((letter, n) => letter !== b[n]) - 60)
  return [a.slice(at, at + 160), b.slice(at, at + 160)]
}
const same = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>, except: readonly string[] = []) => {
  assert.deepEqual(Object.keys(b), Object.keys(a))
  const differs = Object.keys(a).filter(name => a[name] !== b[name] && !except.includes(name))
  assert.deepEqual(differs.map(name => [name, ...apart(a[name] ?? '', b[name] ?? '')]), [])
}

test('a person who has not named their workspace is answered like one who has, for each write, file and run', () => {
  same(told(named), told(unnamed))
})

test('a person who has not named their workspace reads at each address what one who has reads', async () => {
  const answers = await Promise.all([answersOf(named, true), answersOf(unnamed, false)])
  for (const said of answers) for (const word of ['Holds', 'Text lost', 'Freshwater', 'Niton']) assert.ok(said['/sync/snapshot']?.includes(word), word)
  same(...answers, ['/auth/session'])
})

test('a person who has not named their workspace is sent the same changes as one who has', async () => {
  const [a, b] = [await changesTo(named), await changesTo(unnamed)]
  assert.ok(a.includes('Freshwater'))
  same({ changes: a }, { changes: b })
})

test('a person who has not named their workspace reads each kind of record as a person of it like one who has', async () => {
  same(await recordsTo(named), await recordsTo(unnamed))
})

test('naming the workspace keeps and opens everything that was made before', async () => {
  const { two, who, reads, asReader } = unnamed
  const kept = async (hasName: boolean) => Object.fromEntries([...await reads(hasName)].map(([path, { status, text }]) => [path, `${status} ${plain(text)}`]))
  const { seq } = await who.ok<{ seq: number }>('GET', '/sync/snapshot')
  const before = [await kept(false), JSON.stringify(await asReader())] as const
  const { status } = await who.ask('POST', { path: '/auth/workspace', body: NAME })
  assert.equal(status, 201)
  same(before[0], await kept(true), ['/auth/session'])
  assert.equal(JSON.stringify(await asReader()), before[1])
  const added = await changesOf(two, who, `/sync/stream?after=${seq}`)
  assert.deepEqual(added.filter(one => !isSample(one)), [])
  assert.deepEqual(added.flatMap(({ collection, id }) => (collection === 'documents' ? [id] : [])).toSorted(), SAMPLES.toSorted())
  await who.put('documents', 'after', { owner: who.accountId, title: 'After', body: [paragraph('After')] })
  same(await answersOf(named, true), await answersOf(unnamed, true), ['/sync/snapshot', '/auth/session'])
})
