import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { setup } from './testing/setup.ts'

type Start = NonNullable<Parameters<Awaited<ReturnType<typeof setup>>['start']>[1]>

async function studio() {
  const s = await setup()
  const [{ accountId: owner, headers }, { accountId: member }, { accountId: guest }] = [await testSignIn(s.app, s.platform), await testSignIn(s.app, s.platform), await testSignIn(s.app, s.platform)]
  assert.equal((await s.request('POST', '/api/auth/workspace', { headers, body: { name: 'Studio' } })).status, 201)
  const members = membersFor(s.platform.db, owner)
  await members.allowSeveral()
  await members.join(member, 'Member')
  await members.join(guest, 'Guest')
  const document = (id: string, visibility: string, more: object = {}) => s.records.mutate(owner, 'browser', [{ mutationId: `put-${id}`, collection: 'documents', id, op: 'put', data: { title: id, body: [], owner, visibility, draft: false, access: [], ...more } }])
  await document('open', 'Workspace')
  await document('shut', 'Only you')
  await document('page', 'Workspace', { copiedFor: ['shut'] })
  const run = async (startedBy: typeof owner, more: Start = {}, set?: string) => {
    const { id } = await s.start(owner, { startedBy, ...more })
    if (set) await s.platform.db.query(`update runs_runs set ${set} where id = $1`, [id])
    return id
  }
  const openTo = (person: typeof owner, ids: readonly RunId[], within?: Parameters<typeof s.runs.openRuns>[3]) => s.platform.db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    return s.runs.openRuns(tx, { workspace: owner, person }, ids, within)
  })
  return { ...s, owner, member, guest, run, openTo, headers }
}

const GIVEN_SHUT = "given = array['shut']"
const CASES: readonly { name: string; by: 'member' | 'owner'; more?: Start; set?: string; isOpen: boolean; isInside?: true; needsFactory?: true }[] = [
  { name: 'their own run', by: 'member', isOpen: true },
  { name: 'their own run with an open source', by: 'member', more: { sources: ['open'] }, isOpen: true, isInside: true },
  { name: 'their own run with a source that closed', by: 'member', set: GIVEN_SHUT, isOpen: false },
  { name: 'their own run for the page that was made from the source that closed', by: 'member', more: { documentId: 'page' }, set: "given = array['page', 'shut'], sources = '[]'", isOpen: true },
  { name: 'their own run for another page than the one made from it', by: 'member', more: { documentId: 'open' }, set: "given = array['open', 'shut'], sources = '[]'", isOpen: false },
  { name: 'their own turn of the Bot', by: 'member', set: `${GIVEN_SHUT}, mode = 'chat', web = false, turn = 'Hello', state = 'running'`, isOpen: true },
  { name: 'their own question to another chat', by: 'member', more: { sources: ['open'] }, set: "mode = 'chat', web = false, turn = 'Hello', ask = '{}'", isOpen: false },
  { name: 'their own build', by: 'member', needsFactory: true, set: `${GIVEN_SHUT}, work = '{}'`, isOpen: true },
  { name: 'their own Factory chat with a closed source', by: 'member', needsFactory: true, set: `${GIVEN_SHUT}, factory = '{}'`, isOpen: false },
  { name: 'their own Factory chat with an open source', by: 'member', needsFactory: true, more: { sources: ['open'] }, set: "factory = '{}'", isOpen: true, isInside: true },
  { name: 'their own build with an open source', by: 'member', needsFactory: true, more: { sources: ['open'] }, set: "work = '{}'", isOpen: true, isInside: true },
  { name: 'a run of another with an open source', by: 'owner', more: { sources: ['open'] }, isOpen: true, isInside: true },
  { name: 'a run of another without a source', by: 'owner', isOpen: false },
  { name: 'a run of another with a closed source', by: 'owner', more: { sources: ['open'] }, set: GIVEN_SHUT, isOpen: false },
  { name: 'a turn of the Bot of another', by: 'owner', more: { sources: ['open'] }, set: "mode = 'chat', web = false, turn = 'Hello', state = 'running'", isOpen: false },
  { name: 'a build of another', by: 'owner', more: { sources: ['open'] }, set: "work = '{}'", isOpen: false },
  { name: 'a Factory chat of another', by: 'owner', more: { sources: ['open'] }, set: "factory = '{}'", isOpen: false },
]

test('one look at many runs opens to a member exactly what a look at each one does, less in a narrower scope, and nothing to a guest', async () => {
  const s = await studio()
  const runs: { name: string; id: RunId; isOpen: boolean }[] = []
  for (const { name, by, more, set, isOpen } of CASES) runs.push({ name, id: await s.run(s[by], more, set), isOpen })
  const ids = runs.map(({ id }) => id)
  const before = await s.openTo(s.member, ids)
  assert.deepEqual(runs.filter(({ id }) => before.has(id)).map(({ name }) => name), CASES.filter(({ isOpen, needsFactory }) => isOpen && !needsFactory).map(({ name }) => name))
  s.platform.config.factoryMembersFor = new Set([s.owner])
  s.platform.config.invitesOpenFor = new Set([s.owner])
  assert.equal((await s.request('PATCH', '/api/members/' + s.member, { headers: s.headers, body: { factory: true } })).status, 200)
  const open = await s.openTo(s.member, ids)
  assert.deepEqual(runs.filter(({ id }) => open.has(id)).map(({ name }) => name), runs.filter(({ isOpen }) => isOpen).map(({ name }) => name))
  for (const { name, id, isOpen } of runs) assert.equal((await s.openTo(s.member, [id])).size, isOpen ? 1 : 0, name)
  const inside = await s.openTo(s.member, ids, async () => id => id === 'open')
  assert.deepEqual(runs.filter(({ id }) => inside.has(id)).map(({ name }) => name), CASES.flatMap(({ name, isInside }) => (isInside ? [name] : [])))
  const own = await s.run(s.member, {}, `started_by = '${s.guest}'`)
  assert.deepEqual(await s.openTo(s.guest, [...ids, own]), new Set())
})

test('in a narrower scope a run is open only when every turn up to it has a place there', async () => {
  const s = await studio()
  for (const id of ['launch', 'later']) await s.records.mutate<string>(s.owner, 'browser', [{ mutationId: `put-${id}`, collection: 'projects', id, op: 'put', data: { name: id, team: null, members: [] } }])
  const talk = async (sessionId: string, ...projects: readonly (string | null)[]) => {
    const turns: RunId[] = []
    for (const [n, project] of projects.entries()) turns.push(await s.run(s.owner, { sessionId, ...(project && { projectId: project }) }, `project_id = ${project ? `'${project}'` : 'null'}${n < projects.length - 1 ? ", state = 'done', ended_at = now()" : ''}`))
    return turns
  }
  const chats = { inside: await talk('inside', 'launch', 'launch'), moved: await talk('moved', 'later', 'launch'), left: await talk('left', 'launch', 'later'), placed: await talk('placed', null, 'launch') }
  const open = await s.openTo(s.owner, Object.values(chats).flat(), async () => id => id === 'launch')
  assert.deepEqual(Object.fromEntries(Object.entries(chats).map(([name, turns]) => [name, turns.map(id => open.has(id))])), { inside: [true, true], moved: [false, false], left: [true, false], placed: [false, false] })
  assert.equal((await s.openTo(s.owner, Object.values(chats).flat())).size, 8)
})

const read = (...ids: string[]) => `saw_chats = true, read_runs = array[${ids.map(id => `'${id}'`).join()}]::text[]`

const quotes = (id: string) => `quote = '[{"run": "${id}", "document": null}]'`

const holds = (id: string, more: object = {}) => `inputs = '${JSON.stringify([{ fileId: id, path: 'inputs/a.txt', ...more }])}'`

test('in a narrower scope a run that holds a file from another run is open only when that one is, unless the file belongs to a document or project of its own', async () => {
  const s = await studio()
  const near = { sources: ['open'] }
  const [inside, outside] = [await s.run(s.owner, near), await s.run(s.owner, { sources: ['shut'] })]
  for (const [file, run] of [['file-in', inside], ['file-out', outside]] as const) await s.platform.db.query("insert into runs_artifacts (run_id, path, sha256, file_id, created_at) values ($1, 'a.txt', 'x', $2, now())", [run, file])
  const runs = {
    'uploaded by a person': await s.run(s.owner, near, holds('file-own')),
    'made inside': await s.run(s.owner, near, holds('file-in')),
    'made outside': await s.run(s.owner, near, holds('file-out')),
    'brought by one inside': await s.run(s.owner, near, holds('file-own', { broughtBy: inside })),
    'brought by one outside': await s.run(s.owner, near, holds('file-own', { broughtBy: outside })),
    'text from one inside': await s.run(s.owner, near, holds('file-own', { textFrom: inside })),
    'text from one outside': await s.run(s.owner, near, holds('file-own', { textFrom: outside })),
    'of an open document': await s.run(s.owner, near, holds('file-out', { document: 'open' })),
    'of its project': await s.run(s.owner, near, holds('file-out', { project: true })),
  }
  const ids = Object.values(runs)
  const look = (within?: Parameters<typeof s.runs.openRuns>[3]) => s.platform.db.tx(tx => s.runs.openRuns(tx, { workspace: s.owner, person: s.owner }, ids, within))
  const narrow = await look(async () => id => id === 'open')
  assert.deepEqual(Object.entries(runs).filter(([, id]) => narrow.has(id)).map(([name]) => name), ['uploaded by a person', 'made inside', 'brought by one inside', 'text from one inside', 'of an open document', 'of its project'])
  assert.deepEqual(await look(), new Set(ids))
})

test('in a narrower scope a run that read or quotes other chats is open only when all of those are, however far back that goes', async () => {
  const s = await studio()
  const near = { sources: ['open'] }
  const [inside, outside, bare] = [await s.run(s.owner, near), await s.run(s.owner, { sources: ['shut'] }), await s.run(s.owner)]
  const passed = await s.run(s.owner, near, read(outside))
  const [one, other] = [await s.run(s.owner, near), await s.run(s.owner, near)]
  await s.platform.db.query('update runs_runs set saw_chats = true, read_runs = array[case when id = $1 then $2 else $1 end] where id = any(array[$1, $2])', [one, other])
  const earlier = await s.run(s.owner, { ...near, sessionId: 'talk' }, `${read(outside)}, state = 'done'`)
  const runs = {
    'that read nothing': inside,
    'that read one inside': await s.run(s.owner, near, read(inside)),
    'that read each other': one,
    'that quotes one inside': await s.run(s.owner, near, quotes(inside)),
    'that quotes one outside': await s.run(s.owner, near, quotes(outside)),
    'that read one which quotes one outside': await s.run(s.owner, near, read(await s.run(s.owner, near, quotes(outside)))),
    'that read one outside': passed,
    'that read one inside and one outside': await s.run(s.owner, near, read(inside, outside)),
    'that read one which had read outside': await s.run(s.owner, near, read(passed)),
    'that read a chat with no place': await s.run(s.owner, near, read(bare)),
    'that read a chat which is gone': await s.run(s.owner, near, read('run_gone')),
    'that saw chats nobody noted': await s.run(s.owner, near, read()),
    'whose earlier turn read outside': await s.run(s.owner, { ...near, sessionId: 'talk' }),
  }
  const ids = [...Object.values(runs), earlier]
  const look = (within?: Parameters<typeof s.runs.openRuns>[3]) => s.platform.db.tx(tx => s.runs.openRuns(tx, { workspace: s.owner, person: s.owner }, ids, within))
  const narrow = await look(async () => id => id === 'open')
  assert.deepEqual(Object.entries(runs).filter(([, id]) => narrow.has(id)).map(([name]) => name), ['that read nothing', 'that read one inside', 'that read each other', 'that quotes one inside'])
  assert.deepEqual(await look(), new Set(ids))
})

test('a source that closed closes the later turns of its chat too, but not one that went on without it, and a run that leaves itself out is not open', async () => {
  const s = await studio()
  await s.records.mutate<string>(s.owner, 'browser', [{ mutationId: 'put-private', collection: 'issues', id: 'SHUT', op: 'put', data: { title: 'Pay', importedPrivate: true } }])
  const turn = (sessionId: string, given: string, without = '{}') => s.run(s.owner, { sessionId }, `given = '${given}', without = '${without}', state = 'done', ended_at = now()`)
  const before = await turn('talk', '{}')
  const first = await turn('talk', '{SHUT}')
  const next = await turn('talk', '{}')
  const fresh = await turn('talk', '{}', `{${before},${first},${next}}`)
  const elsewhere = await turn('another', '{}')
  assert.deepEqual([...await s.runs.closedRuns(s.owner, [before, first, next, fresh, elsewhere])], [first, next])
  await s.platform.db.query('update runs_runs set without = array[id] where id = $1', [elsewhere])
  assert.deepEqual(await s.openTo(s.owner, [before, elsewhere]), new Set([before]))
})
