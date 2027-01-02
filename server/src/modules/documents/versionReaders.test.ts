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
        return role ? { role, sole: false, rightsRevision: '0', factory: false } : null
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
  return { call, stored, oldBody, records, home: owner.accountId, db: platform.db, hasPicture: h.documents.hasVersionPicture, owner, picture, painting, seen, opens, isMissing, write, patch, remove, dataOf, save, joins, visits, share, during: (work: () => Promise<void>) => { meanwhile = work } }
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

test('the run and the checks of a version are shown to an Owner who is alone, and only readers of the issue see its accepted proposal', async () => {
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
  for (const who of [s.owner, viewer]) assert.deepEqual(await given(who), [[null, null, null], [null, null, null]])
  await s.share({ who: viewer, role: 'Can edit' })
  const path = `${NOTE_PATHS[1]}/proposals/p1`
  for (const decision of ['decline', 'reopen', 'accept']) assert.equal((await s.call(viewer, 'POST', path, { decision, person: 'mv' })).status, 404)
  await s.write({ collection: 'issues', id: 'ISS-7', op: 'put', data: { title: 'Rent', team: null, project: null, creator: s.owner.accountId } })
  assert.deepEqual(await given(viewer), [[null, null, proposals], [null, null, proposals]])
  await s.write({ collection: 'issues', id: 'ISS-7', op: 'delete' })
  assert.deepEqual(await given(viewer), [[null, null, null], [null, null, null]])
})

const longest = '0' + 'Aa9_.:-'.repeat(14) + 'zZ'
const savePath = `/documents/${NOTE}/save`
const slidePath = `/documents/${DECK}/slides/edit`
const change = { requestId: longest, baseRev: 1, body: [], title: 'Walnut' }

test('one person alone keeps the shortest and longest save keys and their answers', async () => {
  const s = await setup()
  for (const requestId of ['A', longest]) {
    const save = () => s.call(s.owner, 'POST', savePath, { ...change, requestId })
    const result = await save()
    assert.equal(result.status, 200)
    assert.deepEqual(await result.json(), await (await save()).json())
    assert.equal((await s.db.query('select key from documents_requests where key = $1', [`save:${requestId}`])).rows.length, 1)
  }
})

test('two writers save under the same key and each gets their own answer only while allowed to write', async () => {
  const s = await setup()
  const who = await s.joins('Member')
  await s.share({ who, role: 'Can edit' })
  const send = (person: TestSignIn) => s.call(person, 'POST', savePath, { ...change, title: person.accountId })
  for (const writer of [s.owner, who]) {
    const first = await send(writer)
    assert.equal(first.status, 200)
    const answer = await first.json() as { version: { by: string; title: string } }
    assert.deepEqual([answer.version.by, answer.version.title], [writer.accountId, writer.accountId])
    assert.deepEqual(await (await send(writer)).json(), answer)
  }
  await s.share({ who, role: 'Can view' })
  assert.equal((await send(who)).status, 403)
  await s.share()
  assert.equal((await send(who)).status, 404)
})

test('save and slide edit ask before reading a form, even when it is incomplete', async () => {
  const s = await setup()
  const who = await s.joins('Member')
  for (const path of [savePath, slidePath]) {
    await s.share({ who, role: 'Can view' })
    assert.equal((await s.call(who, 'POST', path, {})).status, 403)
    await s.share()
    assert.equal((await s.call(who, 'POST', path, {})).status, 404)
  }
})

test('a save cannot bring a closed picture back from an old version', async () => {
  const s = await setup()
  const who = await s.joins('Member')
  await s.share({ who, role: 'Can edit' })
  const save = (file: string) => s.call(who, 'POST', savePath, { ...change, body: [{ ...s.oldBody[1], file }] })
  const denied = await save(s.picture.id)
  assert.equal(denied.status, 400)
  assert.deepEqual(await denied.json(), await (await save('file_missing')).json())
})

test('losing the right while a picture is measured leaves no conflict version or saved answer', async () => {
  const s = await setup()
  const who = await s.joins('Member')
  await s.share({ who, role: 'Can edit' })
  const pic = await s.stored.put(s.home, { name: 'ridge.png', body: png(50, 30), source: 'upload', uploader: who.accountId })
  let measured = false
  const { open } = s.stored
  s.stored.open = async (...args) => {
    measured = true
    await s.share()
    return open(...args)
  }
  const versions = () => s.opens(s.owner, NOTE_PATHS[0]!)
  const before = await versions()
  const result = await s.call(who, 'POST', savePath, { ...change, body: [{ ...s.oldBody[1], file: pic.id }] })
  assert.ok(measured)
  assert.equal(result.status, 404)
  assert.deepEqual(await versions(), before)
  assert.equal((await s.db.query('select key from documents_requests where key like $1', ['save:@%'])).rows.length, 0)
})

test('two writers edit a slide with the same key and the slide stays closed if access ends while painting', async () => {
  const s = await setup()
  const who = await s.joins('Member')
  await s.share({ who, role: 'Can edit' })
  const deck = JSON.parse((await s.opens(s.owner, DECK_PATHS[2]!)).body) as { slides: { texts: { node: string; text: string }[] }[] }
  const { node, text } = deck.slides[0]!.texts[0]!
  const edit = (writer: TestSignIn, was: string, next: string) => s.call(writer, 'POST', slidePath, { requestId: longest, edit: { kind: 'text', node, was, text: next } })
  assert.equal((await edit(s.owner, text, 'April')).status, 200)
  assert.equal((await edit(who, 'April', 'May')).status, 200)
  assert.equal((await s.dataOf(DECK))?.['updatedBy'], who.accountId)
  s.painting.after = () => s.share()
  assert.equal((await edit(who, 'April', 'May')).status, 404)
})

test('restores belong to the writer and a viewer cannot replay a restore or decide a proposal', async () => {
  const s = await setup()
  const who = await s.joins('Member')
  const restore = (writer: TestSignIn) => s.call(writer, 'POST', `${NOTE_PATHS[1]}/restore`, { requestId: longest })
  await s.share({ who, role: 'Can edit' })
  for (const writer of [s.owner, who]) {
    const result = await restore(writer)
    assert.equal(result.status, 200)
    const body = await result.json() as { version: { by: string } }
    assert.equal(body.version.by, writer.accountId)
    assert.deepEqual(await (await restore(writer)).json(), body)
  }
  const decide = () => s.call(who, 'POST', `${NOTE_PATHS[1]}/proposals/p1`, { decision: 'decline', person: 'mv' })
  await s.share({ who, role: 'Can view' })
  assert.equal((await restore(who)).status, 403)
  assert.equal((await decide()).status, 403)
  await s.share()
  assert.equal((await restore(who)).status, 404)
  assert.equal((await decide()).status, 404)
})

test('a picture opens only through the version that names it and only while that version stays open', async () => {
  const s = await setup()
  const path = `${NOTE_PATHS[1]}/files/${s.picture.id}`
  const raw = await s.opens(s.owner, `/files/${s.picture.id}`)
  assert.deepEqual(await s.opens(s.owner, path), raw)
  const who = await s.joins('Member')
  await s.share({ who, role: 'Can view' })
  assert.deepEqual(await s.opens(who, path), raw)
  const { open } = s.stored
  let tried = false
  s.stored.open = async () => { tried = true; return null }
  for (const wrong of [path.replace('/1/', '/2/'), path.replace('/1/', '/99/'), path.replace(s.picture.id, 'file_other')]) await s.isMissing(who, wrong)
  assert.equal(tried, false)
  s.stored.open = async (...args) => {
    const file = await open(...args)
    await s.share()
    return file
  }
  await s.isMissing(who, path)
  await s.isMissing(who, path)
})

test('a repeated key for another document cannot bring back the first document’s title', async () => {
  const s = await setup()
  const who = await s.joins('Member')
  await s.share({ who, role: 'Can edit' })
  assert.equal((await s.call(who, 'POST', savePath, change)).status, 200)
  await s.patch(NOTE, { access: [] })
  const other = await s.call(who, 'POST', `/documents/${DECK}/save`, { requestId: longest, baseRev: 1, title: 'Other' })
  assert.equal(other.status, 404)
  assert.doesNotMatch(await other.text(), /Walnut/)
})

test('a new picture must still be open after measurement and an existing one needs no new grant', async () => {
  const s = await setup()
  const who = await s.joins('Member')
  await s.share({ who, role: 'Can edit' })
  const pic = await s.stored.put(s.home, { name: 'hill.png', body: png(40, 40), source: 'upload', uploader: who.accountId })
  const { open, openIn } = s.stored
  s.stored.open = async (...args) => {
    s.stored.openIn = async () => new Set()
    return open(...args)
  }
  const save = () => s.call(who, 'POST', savePath, { ...change, body: [{ ...s.oldBody[1], file: pic.id }] })
  assert.equal((await save()).status, 400)
  s.stored.openIn = openIn
  s.stored.open = open
  const restore = await s.call(who, 'POST', `${NOTE_PATHS[1]}/restore`, { requestId: longest })
  assert.equal(restore.status, 200)
  const { rev } = await restore.json() as { rev: number }
  s.stored.openIn = async () => new Set()
  const saved = await s.call(who, 'POST', savePath, { ...change, baseRev: rev, body: s.oldBody })
  assert.equal(saved.status, 200)
})

test('a closed picture is refused before the server opens it to learn its size', async () => {
  const s = await setup()
  const who = await s.joins('Member')
  await s.share({ who, role: 'Can edit' })
  let opened = false
  s.stored.open = async () => { opened = true; return null }
  const answer = await s.call(who, 'POST', savePath, { ...change, body: s.oldBody })
  assert.equal(answer.status, 400)
  assert.equal(opened, false)
})

test('all request id lengths and characters for saves, restores and slide edits have replay keys', async () => {
  const s = await setup()
  const other = await s.joins('Member')
  const first = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const rest = first + '_.:-'
  for (const id of [...first, ...Array.from({ length: 101 }, (_, n) => '0' + rest.repeat(2).slice(0, n))]) {
    assert.equal(s.records.replayKey({ workspace: s.home, person: s.home }, id), id)
    assert.notEqual(s.records.replayKey({ workspace: s.home, person: other.accountId }, id), id)
  }
})

test('a saved answer loses private checks, the run and a closed accepted proposal when the writer shares', async () => {
  const s = await setup()
  const save = () => s.call(s.owner, 'POST', savePath, change)
  const first = await (await save()).json() as { version: Record<string, unknown> }
  const privateFields = { checks: { ran: true, entries: [] }, run: 'run_old', proposals: [{ id: 'p1', decision: { kind: 'accepted', issue: 'ISS-7' } }] }
  const kept = { ...first, version: { ...first.version, ...privateFields } }
  await s.db.query('update documents_requests set response = $1 where account_id = $2 and key = $3', [JSON.stringify(kept), s.home, `save:${longest}`])
  assert.deepEqual(await (await save()).json(), kept)
  await s.joins('Member')
  assert.deepEqual(await (await save()).json(), first)
})

async function reply(send: () => Response | Promise<Response>) {
  const response = await send()
  assert.equal(response.status, 200)
  return response.text()
}

test('an Owner alone keeps the same save and restore replies after deletion', async () => {
  const s = await setup()
  const rev = (await s.records.get(s.home, 'documents', NOTE))?.rev
  const save = () => s.call(s.owner, 'POST', savePath, { ...change, baseRev: rev })
  const restore = () => s.call(s.owner, 'POST', `${NOTE_PATHS[1]}/restore`, { requestId: longest })
  await reply(save)
  await reply(restore)
  const before = [await reply(save), await reply(restore)]
  await s.remove(NOTE)
  assert.deepEqual([await reply(save), await reply(restore)], before)
})

test('an Owner alone cannot repeat a slide edit after deletion', async () => {
  const s = await setup()
  const deck = JSON.parse((await s.opens(s.owner, DECK_PATHS[2]!)).body) as { slides: { texts: { node: string; text: string }[] }[] }
  const { node, text } = deck.slides[0]!.texts[0]!
  const edit = () => s.call(s.owner, 'POST', slidePath, { requestId: longest, edit: { kind: 'text', node, was: text, text: 'May' } })
  assert.equal((await edit()).status, 200)
  await s.remove(DECK)
  const answer = await edit()
  assert.equal(answer.status, 404)
  assert.equal(await answer.text(), '{"error":{"code":"not_found","message":"Nothing is here."}}')
})

test('the first writer check takes no advisory locks and the save takes both', async () => {
  const s = await setup()
  const who = await s.joins('Member')
  await s.share({ who, role: 'Can edit' })
  const { documentWriter } = s.records
  const checks: number[] = []
  s.records.documentWriter = async (tx, ...args) => {
    const role = await documentWriter(tx, ...args)
    const { rows } = await tx.query<{ held: number }>("select count(*)::int as held from pg_locks where pid = pg_backend_pid() and locktype = 'advisory' and granted")
    checks.push(rows[0]!.held)
    return role
  }
  assert.equal((await s.call(who, 'POST', savePath, change)).status, 200)
  assert.deepEqual(checks, [0, 2])
})
