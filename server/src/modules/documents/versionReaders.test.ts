import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { AccountId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks, type DecksHandle } from '../decks/index.ts'
import { files, type FilesHandle } from '../files/index.ts'
import { identity, testSignIn, type IdentityHandle, type TestSignIn } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace, type MutationResult, type WorkspaceHandle } from '../workspace/index.ts'
import { documents, type DocumentsHandle } from './index.ts'
import { png } from './pictures.testkit.ts'

const closers: Array<() => Promise<void>> = []
afterEach(() => Promise.all(closers.splice(0).map(close => close())))

type Role = NonNullable<Awaited<ReturnType<IdentityHandle['membershipIn']>>>['role']

const NOTE = 'note-1'
const DECK = 'deck-1'
const OLD_TITLE = 'Marigold plan'
const OLD_TEXT = 'Saffron paragraph'
const PICTURE = 'Heron by the lake'
const NEW_TITLE = 'Juniper plan'
const NEW_TEXT = 'Cobalt paragraph'
const DECK_TITLE = 'Tamarind deck'
const DECK_TEXT = 'it pays for itself in about 19 months'
const MARKS = [OLD_TITLE, OLD_TEXT, PICTURE, NEW_TITLE, NEW_TEXT, DECK_TITLE, DECK_TEXT]

const NOTE_PATHS = [`/documents/${NOTE}/versions`, `/documents/${NOTE}/versions/1`, `/documents/${NOTE}/versions/2`]
const DECK_PATHS = [`/documents/${DECK}/versions`, `/documents/${DECK}/versions/1`, `/documents/${DECK}/slides`, `/documents/${DECK}/versions/1/slides`]
const PATHS = [...NOTE_PATHS, ...DECK_PATHS]

async function setup() {
  let h: { records: WorkspaceHandle; files: FilesHandle; documents: DocumentsHandle } | undefined
  let home: AccountId | null = null
  let meanwhile: (() => Promise<void>) | null = null
  const members = new Map<AccountId, Role>()
  const visitors = new Set<AccountId>()
  const painting = { asked: 0, held: false, after: null as (() => Promise<void>) | null }
  const once = async (work: 'meanwhile' | 'after') => {
    const next = work === 'after' ? painting.after : meanwhile
    if (work === 'after') painting.after = null
    else meanwhile = null
    await next?.()
  }
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      h = { records: use(workspace), files: use(files), documents: use(documents) }
      const auth = use(identity)
      const { requireReader, membershipIn, membersIn } = auth
      auth.requireReader = async c => {
        const who = await requireReader(c)
        return home && (members.has(who.person) || visitors.has(who.person)) ? { ...who, workspace: home } : who
      }
      auth.membershipIn = async (tx, who) => {
        const stored = await membershipIn(tx, who)
        await once('meanwhile')
        if (who.workspace !== home || !members.size) return stored
        const role = who.person === home ? 'Owner' : members.get(who.person)
        return role ? { role, sole: false, rightsRevision: '0' } : null
      }
      auth.membersIn = async (tx, asked) => {
        const stored = await membersIn(tx, asked)
        if (asked !== home || !members.size) return stored
        return [...stored.map(one => ({ ...one, sole: false })), ...[...members].map(([person, role]) => ({ person, role, sole: false }))]
      }
      const engine: DecksHandle = use(decks)
      const { paint } = engine
      const made = new WeakSet<object>()
      engine.paint = async (...given) => {
        painting.asked++
        const painted = await paint(...given)
        painting.held = made.has(painted)
        made.add(painted)
        await once('after')
        return painted
      }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, probe])
  closers.push(() => platform.close())
  assert.ok(h)
  const { records, files: stored } = h
  const owner = await testSignIn(app, platform)
  home = owner.accountId

  const call = (who: TestSignIn, method: string, path: string, body?: unknown) =>
    app.request(`/api${path}`, { method, headers: who.headers, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const seen = async (who: TestSignIn, path: string) => {
    const res = await call(who, 'GET', path)
    return { status: res.status, headers: Object.fromEntries([...res.headers].filter(([name]) => name !== 'x-request-id')), body: await res.text() }
  }
  const opens = async (who: TestSignIn, path: string) => {
    const answer = await seen(who, path)
    assert.equal(answer.status, 200, `${path}: ${answer.body}`)
    return answer
  }
  const isMissing = async (who: TestSignIn, path: string) => {
    const answer = await seen(who, path)
    assert.equal(answer.status, 404, path)
    assert.deepEqual(answer, await seen(who, path.replace(/^\/documents\/[^/]+/, '/documents/nowhere')), path)
    for (const mark of MARKS) assert.ok(!JSON.stringify(answer).includes(mark), `${path} shows ${mark}`)
  }

  let n = 0
  const write = async (mutation: Record<string, unknown>) => {
    const res = await call(owner, 'POST', '/sync/mutations', { mutations: [{ mutationId: `write-${++n}`, collection: 'documents', ...mutation }] })
    assert.equal(((await res.json()) as { results: MutationResult[] }).results[0]?.status, 'applied')
  }
  const patch = async (id: string, data: object) => write({ op: 'patch', id, data, baseRev: (await records.get(owner.accountId, 'documents', id))?.rev })
  const remove = (id: string) => write({ op: 'delete', id })
  const dataOf = async (id: string) => (await records.get<string>(owner.accountId, 'documents', id))?.data
  const save = async (id: string, change: object) => {
    const baseRev = (await records.get(owner.accountId, 'documents', id))?.rev
    const res = await call(owner, 'POST', `/documents/${id}/save`, { requestId: `save-${++n}`, baseRev, newVersion: true, ...change })
    assert.equal(res.status, 200, await res.clone().text())
  }
  const joins = async (role: Role) => {
    const who = await testSignIn(app, platform)
    members.set(who.accountId, role)
    return who
  }
  const visits = async () => {
    const who = await testSignIn(app, platform)
    visitors.add(who.accountId)
    return who
  }
  const share = async (...access: { who: TestSignIn; role: 'Can view' | 'Can edit' }[]) => {
    for (const id of [NOTE, DECK]) await patch(id, { visibility: 'Restricted', access: access.map(({ who, role }) => ({ person: who.accountId, role })) })
  }

  const named = await call(owner, 'POST', '/auth/workspace', { name: `Corner Bakery ${owner.accountId.replace(/[^a-z0-9]/gi, '').slice(-12)}` })
  assert.equal(named.status, 201)
  const picture = await stored.put(owner.accountId, { name: 'lake.png', body: png(40, 30), source: 'upload' })
  const oldBody = [{ type: 'p', id: 'a', text: OLD_TEXT }, { type: 'picture', id: 'pic', file: picture.id, alt: PICTURE, width: 40, height: 30 }]
  await write({ op: 'put', id: NOTE, data: { title: OLD_TITLE, body: oldBody, visibility: 'Restricted' } })
  await save(NOTE, { title: NEW_TITLE, body: [{ type: 'p', id: 'a', text: NEW_TEXT }] })
  const { sample: _sample, ...copy } = (await dataOf('sample-deck')) ?? {}
  await write({ op: 'put', id: DECK, data: copy })
  await save(DECK, { title: DECK_TITLE })
  return { home: owner.accountId, db: platform.db, hasPicture: h.documents.hasVersionPicture, owner, picture, painting, seen, opens, isMissing, write, patch, remove, dataOf, save, joins, visits, share, during: (work: () => Promise<void>) => { meanwhile = work } }
}

test('one person alone keeps every version of a deleted document, and its present slides are gone', async () => {
  const s = await setup()
  const before = new Map<string, unknown>()
  for (const path of PATHS) before.set(path, await s.opens(s.owner, path))
  await s.write({ op: 'put', id: 'unsaved', data: { title: 'Unsaved', body: [] } })
  assert.equal((await s.opens(s.owner, '/documents/unsaved/versions')).body, '{"versions":[]}')

  s.painting.after = () => s.remove(DECK)
  assert.deepEqual(await s.seen(s.owner, `/documents/${DECK}/slides`), before.get(`/documents/${DECK}/slides`))
  await s.remove(NOTE)
  await s.remove('unsaved')
  for (const path of PATHS.filter(one => one !== `/documents/${DECK}/slides`)) assert.deepEqual(await s.seen(s.owner, path), before.get(path), path)
  await s.isMissing(s.owner, `/documents/${DECK}/slides`)
  await s.isMissing(s.owner, '/documents/unsaved/versions')
})

test('versions and slides open for the people of the document and for nobody else', async () => {
  const s = await setup()
  const [editor, viewer, guest] = [await s.joins('Member'), await s.joins('Member'), await s.joins('Guest')]
  const others = [await s.joins('Admin'), await s.joins('Member'), await s.joins('Guest'), await s.visits()]
  await s.share({ who: editor, role: 'Can edit' }, { who: viewer, role: 'Can view' }, { who: guest, role: 'Can view' })
  let shown = ''
  for (const path of PATHS) {
    const whole = await s.opens(s.owner, path)
    shown += whole.body
    for (const who of [editor, viewer, guest]) assert.deepEqual(await s.seen(who, path), whole, path)
    for (const who of others) await s.isMissing(who, path)
  }
  for (const mark of MARKS) assert.ok(shown.includes(mark), mark)

  for (const id of [NOTE, DECK]) await s.patch(id, { owner: editor.accountId, access: [{ person: editor.accountId, role: 'Owner' }] })
  for (const path of PATHS) {
    await s.opens(editor, path)
    await s.isMissing(s.owner, path)
    await s.isMissing(viewer, path)
  }
})

test('the rights of today decide about every older version', async () => {
  const s = await setup()
  const viewer = await s.joins('Member')
  for (const id of [NOTE, DECK]) await s.patch(id, { visibility: 'Workspace' })
  for (const path of PATHS) await s.opens(viewer, path)
  assert.match((await s.opens(viewer, NOTE_PATHS[1]!)).body, new RegExp(OLD_TITLE))
  await s.share()
  for (const path of PATHS) await s.isMissing(viewer, path)
  await s.share({ who: viewer, role: 'Can view' })
  for (const path of PATHS) await s.opens(viewer, path)
})

test('a deleted document has no versions in a workspace of several people until it is put back', async () => {
  const s = await setup()
  const viewer = await s.joins('Member')
  await s.share({ who: viewer, role: 'Can view' })
  for (const path of PATHS) await s.opens(viewer, path)
  const kept = [[NOTE, await s.dataOf(NOTE)], [DECK, await s.dataOf(DECK)]] as const
  for (const [id] of kept) await s.remove(id)
  for (const path of PATHS) for (const who of [s.owner, viewer]) await s.isMissing(who, path)
  for (const [id, data] of kept) await s.write({ op: 'put', id, data })
  for (const path of PATHS) for (const who of [s.owner, viewer]) await s.opens(who, path)
})

test('a version that is not there answers like a document that is not there', async () => {
  const s = await setup()
  const viewer = await s.joins('Member')
  await s.share({ who: viewer, role: 'Can view' })
  await s.opens(viewer, `/documents/${DECK}/versions/1/slides`)
  const { asked } = s.painting
  for (const who of [s.owner, viewer]) {
    for (const n of ['99', '0', 'x']) for (const path of [`/documents/${NOTE}/versions/${n}`, `/documents/${DECK}/versions/${n}/slides`]) await s.isMissing(who, path)
    for (const path of [`/documents/${NOTE}/slides`, `/documents/${NOTE}/versions/1/slides`]) await s.isMissing(who, path)
  }
  assert.equal(s.painting.asked, asked)
})

test('slides are painted, and kept slides are given, only for a reader of the document', async () => {
  const s = await setup()
  const [viewer, other] = [await s.joins('Member'), await s.joins('Member')]
  await s.share({ who: viewer, role: 'Can view' })
  for (const path of [`/documents/${DECK}/slides`, `/documents/${DECK}/versions/1/slides`]) {
    const { asked } = s.painting
    await s.isMissing(other, path)
    assert.equal(s.painting.asked, asked)
    const first = await s.opens(viewer, path)
    assert.deepEqual([s.painting.asked, s.painting.held], [asked + 1, false])
    assert.deepEqual(await s.opens(viewer, path), first)
    assert.deepEqual([s.painting.asked, s.painting.held], [asked + 2, true])
    await s.isMissing(other, path)
    assert.equal(s.painting.asked, asked + 2)
  }
})

test('slides painted for a reader stay here when the document closes or goes meanwhile', async () => {
  const s = await setup()
  const viewer = await s.joins('Member')
  for (const path of [`/documents/${DECK}/slides`, `/documents/${DECK}/versions/1/slides`]) for (const isKept of [false, true]) {
    await s.share({ who: viewer, role: 'Can view' })
    if (isKept) await s.opens(s.owner, path)
    s.painting.after = () => s.share()
    await s.isMissing(viewer, path)
    assert.deepEqual([s.painting.held, s.painting.after], [isKept, null], path)
  }
  for (const path of [`/documents/${DECK}/slides`, `/documents/${DECK}/versions/1/slides`]) {
    await s.share({ who: viewer, role: 'Can view' })
    const data = await s.dataOf(DECK)
    await s.opens(viewer, path)
    s.painting.after = () => s.remove(DECK)
    await s.isMissing(viewer, path)
    assert.equal(s.painting.after, null, path)
    await s.write({ op: 'put', id: DECK, data })
  }
})

test('the right to read and the versions come from the same moment', async () => {
  const s = await setup()
  const viewer = await s.joins('Member')
  for (const path of NOTE_PATHS.slice(0, 2)) {
    await s.share({ who: viewer, role: 'Can view' })
    const before = await s.opens(viewer, path)
    s.during(async () => {
      await s.share()
      await s.save(NOTE, { title: 'Hazel plan', body: [] })
    })
    assert.deepEqual(await s.seen(viewer, path), before, path)
    await s.isMissing(viewer, path)
  }
})

test('a picture that only an older version holds is named with that version and not at its own address', async () => {
  const s = await setup()
  const [viewer, other] = [await s.joins('Member'), await s.joins('Member')]
  await s.share({ who: viewer, role: 'Can view' })
  assert.match((await s.opens(viewer, NOTE_PATHS[1]!)).body, new RegExp(s.picture.id))
  assert.doesNotMatch((await s.opens(viewer, NOTE_PATHS[2]!)).body, new RegExp(s.picture.id))
  await s.isMissing(other, NOTE_PATHS[1]!)
  for (const who of [s.owner, viewer, other]) assert.equal((await s.seen(who, `/files/${s.picture.id}`)).status, 404)

  const asks = (who: TestSignIn, n = 1, file: string = s.picture.id, id = NOTE) => s.hasPicture({ workspace: s.home, person: who.accountId }, id, n, file)
  assert.deepEqual([await asks(viewer), await asks(s.owner), await asks(other)], [true, true, false])
  assert.deepEqual([await asks(viewer, 2), await asks(viewer, 99), await asks(viewer, 1, 'file_other'), await asks(viewer, 1, s.picture.id, 'nowhere')], [false, false, false, false])
  await s.remove(NOTE)
  assert.deepEqual([await asks(viewer), await asks(s.owner)], [false, false])
})

test('the run and the checks of a version are shown to an Owner who is alone, and its accepted issue to every reader', async () => {
  const s = await setup()
  const checks = { ran: true, entries: [] }
  const proposals = [{ id: 'p1', title: 'Call the landlord', description: '', owner: '', date: '', decision: { kind: 'accepted', issue: 'ISS-7' } }]
  await s.db.query('update documents_versions set run_id = $3, checks = $4, proposals = $5 where account_id = $1 and document_id = $2 and n = 1', [s.home, NOTE, 'run_walnut', JSON.stringify(checks), JSON.stringify(proposals)])
  const given = async (who: TestSignIn) => {
    const { versions } = JSON.parse((await s.opens(who, NOTE_PATHS[0]!)).body) as { versions: Record<string, unknown>[] }
    const { version } = JSON.parse((await s.opens(who, NOTE_PATHS[1]!)).body) as { version: Record<string, unknown> }
    return [versions.find(one => one['n'] === 1), version].map(one => [one?.['run'], one?.['checks'], one?.['proposals']])
  }
  assert.deepEqual(await given(s.owner), [['run_walnut', checks, proposals], ['run_walnut', checks, proposals]])
  const viewer = await s.joins('Member')
  await s.share({ who: viewer, role: 'Can view' })
  for (const who of [s.owner, viewer]) assert.deepEqual(await given(who), [[null, null, proposals], [null, null, proposals]])
})
