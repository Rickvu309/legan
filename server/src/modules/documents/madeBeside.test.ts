import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { AccountId, Module, RunId } from '../../platform/index.ts'
import { NO_MIGRATIONS } from '../../platform/testing/index.ts'
import { identity, testSignIn, type TestSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { outsideSetup } from './testing/documents.ts'

type Data = Record<string, unknown>

const page = (words: string) => ({ body: [{ id: 'b1', type: 'p', text: words }] })
const ONLY_THEM = { visibility: 'Only you', team: null, project: null }
const IN_LAUNCH = { visibility: 'Studio', team: 'studio', project: 'launch' }
const IN_TEAM = { visibility: 'Studio', team: 'studio', project: null }

async function beside() {
  const homes = new Map<AccountId, AccountId>()
  const joined: Module = {
    name: 'joined',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      const handle = use(identity)
      const { requireReader } = handle
      handle.requireReader = async c => {
        const { workspace: own, person } = await requireReader(c)
        return { workspace: homes.get(person) ?? own, person }
      }
      return {}
    },
  }
  const s = await outsideSetup(undefined, [joined])
  await s.nameWorkspace()
  const { accountId: owner } = s
  const put = async (collection: string, id: string, data: Data) => assert.equal((await s.sync(s.browser, [{ mutationId: `put-${collection}-${id}`, collection, id, op: 'put', data }]))[0]?.status, 'applied')
  await put('teams', 'studio', { id: 'studio', name: 'Studio', access: 'open', members: ['mv'] })
  await put('projects', 'launch', { id: 'launch', name: 'Launch', team: 'studio', members: ['mv'] })
  const [member, colleague] = [await testSignIn(s.app, s.platform), await testSignIn(s.app, s.platform)]
  const members = membersFor(s.platform.db, owner)
  await members.allowSeveral()
  for (const { accountId } of [member, colleague]) {
    await members.join(accountId, 'Member')
    homes.set(accountId, owner)
  }
  const desk = await s.runnerFor(member.accountId)

  const document = async (id: string, data: Data, who: TestSignIn = member) => {
    await s.newDocument(who, id, { owner: who.accountId, title: `Title ${id}`, ...page(`Text ${id}`), ...data })
    return id
  }
  const begins = async (more: Partial<Parameters<typeof s.runs.start>[1]>) => {
    const run = await s.runs.start(owner, { startedBy: member.accountId, sessionId: `ses-${randomUUID()}`, agent: 'claude', message: 'Write the record', ...more })
    const spec = await desk.claim()
    assert.equal(spec.id, run.id)
    return spec
  }
  const ends = async (spec: Awaited<ReturnType<typeof begins>>, words: string) => {
    await desk.finish(spec, { 'report.md': `# Record\n\n${words}.\n` })
    return `doc-${spec.id}`
  }
  const placeOf = async (id: string) => {
    const { data } = await s.doc(owner, id)
    return Object.fromEntries(['owner', 'visibility', 'team', 'project'].map(field => [field, data[field] ?? null]))
  }
  const saysOn = async (run: string) => (await s.activity(owner)).flatMap(data => (data['run'] === run && data['text'] !== 'Xong.' ? [String(data['text'])] : []))
  const askerOf = async (run: string) => (await s.platform.db.tx(tx => s.runs.askedBy(tx, owner, run as RunId)))?.person
  return { ...s, owner, member, colleague, desk, document, begins, ends, placeOf, saysOn, askerOf }
}

test('a document made for the work item of somebody else belongs to the person who asked', async () => {
  const { issue, colleague, member, begins, ends, placeOf } = await beside()
  await issue('theirs', { team: null, project: null, assignee: colleague.accountId, creator: 'mv' })
  assert.deepEqual(await placeOf(await ends(await begins({ issueId: 'theirs' }), 'Ryde')), { owner: member.accountId, ...ONLY_THEM })
})

test('a made document stays in its project where everybody let in may read what it was made from', async () => {
  const { member, document, begins, ends, placeOf } = await beside()
  const [open, closed] = [await document('open', IN_TEAM), await document('closed', { visibility: 'Restricted' })]
  assert.deepEqual(await placeOf(await ends(await begins({ projectId: 'launch', sources: [open] }), 'Ventnor')), { owner: member.accountId, ...IN_LAUNCH })
  assert.deepEqual(await placeOf(await ends(await begins({ projectId: 'launch', sources: [open, closed] }), 'Shalfleet')), { owner: member.accountId, ...ONLY_THEM })
})

test('a source deleted while Legan works, or a file, leaves the document to the person who asked', async () => {
  const s = await beside()
  const { owner, member, document, begins, ends, placeOf } = s
  const [open, gone] = [await document('open', IN_TEAM), await document('gone', IN_TEAM)]
  const first = await begins({ projectId: 'launch', sources: [gone] })
  assert.equal((await s.sync(member, [{ mutationId: 'deletes', collection: 'documents', id: gone, op: 'delete' }]))[0]?.status, 'applied')
  assert.deepEqual(await placeOf(await ends(first, 'Yaverland')), { owner: member.accountId, ...ONLY_THEM })
  const { id: fileId } = await s.files.put(owner, { name: 'notes.txt', body: Buffer.from('Words of a file'), source: 'upload', uploader: member.accountId })
  const second = await begins({ projectId: 'launch', sources: [open], inputs: [{ fileId, path: 'notes.txt' }] })
  assert.deepEqual(await placeOf(await ends(second, 'Whippingham')), { owner: member.accountId, ...ONLY_THEM })
})

test('a work item names a changed document only where everybody who reads the work item may read it', async () => {
  const { issue, document, begins, ends, saysOn } = await beside()
  await issue('agenda', { team: 'studio', project: null, assignee: null, creator: 'mv' })
  const [open, closed] = [await document('open', { ...IN_TEAM, title: 'Sandown' }), await document('closed', { visibility: 'Restricted', title: 'Cowes' })]
  const [shown, hidden] = [await begins({ issueId: 'agenda', documentId: open }), await begins({ issueId: 'agenda', documentId: closed })]
  await ends(shown, 'New words')
  await ends(hidden, 'New words')
  assert.deepEqual(await saysOn(shown.id), ['Legan updated “Sandown”. The earlier text is kept in the document’s history.'])
  assert.deepEqual(await saysOn(hidden.id), ['Legan updated a document for this work item. Only people who can open it see the change.'])
})

test('a changed document becomes the one of its work item only where everybody who reads the work item may read it', async () => {
  const { issue, records, owner, document, begins, ends } = await beside()
  const documentOf = async (id: string) => (await records.get<string>(owner, 'issues', id))?.data?.['document'] ?? null
  for (const [id, data, linked] of [['open', IN_TEAM, 'open'], ['closed', { visibility: 'Restricted' }, null]] as const) {
    await issue(`work-${id}`, { team: 'studio', project: null, assignee: null, creator: 'mv' })
    await ends(await begins({ issueId: `work-${id}`, documentId: await document(id, data) }), 'Wroxall')
    assert.equal(await documentOf(`work-${id}`), linked, id)
  }
})

test('work belongs to the person who is signed in, whoever the request names', async () => {
  const { ok, member, owner, desk, document, askerOf } = await beside()
  const named = { startedBy: owner, person: owner, accountId: owner, workspace: owner }
  const asks = async (path: string, body: Data) => {
    const { run } = await ok<{ run: { id: string } }>(member, 'POST', path, { requestId: randomUUID(), ...body, ...named })
    assert.equal(await askerOf(run.id), member.accountId, path)
    return { id: run.id, spec: await desk.claim() }
  }
  const first = await asks('/api/runs', { sessionId: randomUUID(), message: 'Write the record', agent: 'claude' })
  await desk.end(first.spec, { type: 'question', text: 'Which year?' })
  const answered = await asks(`/api/runs/${first.id}/answer`, { text: 'This one' })
  await desk.end(answered.spec, { type: 'done', text: 'Ready.', files: [] })
  const again = await asks(`/api/runs/${answered.id}/rerun`, {})
  await desk.end(again.spec, { type: 'done', text: 'Ready.', files: [] })
  await asks(`/api/documents/${await document('page', IN_TEAM)}/ask`, { sessionId: randomUUID(), message: 'Is this complete?', agent: 'claude' })
})
