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
  for (const id of ['launch', 'later']) await s.records.mutate<string>(owner, 'browser', [{ mutationId: `put-${id}`, collection: 'projects', id, op: 'put', data: { name: id, team: null, members: [] } }])
  const run = async (startedBy: typeof owner, more: Start = {}, set?: string) => {
    const { id } = await s.start(owner, { startedBy, ...more })
    if (set) await s.platform.db.query(`update runs_runs set ${set} where id = $1`, [id])
    return id
  }
  const openTo = (person: typeof owner, ids: readonly RunId[]) => s.platform.db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    return s.runs.openRuns(tx, { workspace: owner, person }, ids)
  })
  return { ...s, owner, member, guest, run, openTo }
}

const GIVEN_SHUT = "given = array['shut']"
const CASES: readonly { name: string; by: 'member' | 'owner'; more?: Start; set?: string; isOpen: boolean }[] = [
  { name: 'their own run', by: 'member', isOpen: true },
  { name: 'their own run with an open source', by: 'member', more: { sources: ['open'] }, isOpen: true },
  { name: 'their own run with a source that closed', by: 'member', set: GIVEN_SHUT, isOpen: false },
  { name: 'their own run for the page that was made from the source that closed', by: 'member', more: { documentId: 'page' }, set: "given = array['page', 'shut'], sources = '[]'", isOpen: true },
  { name: 'their own run for another page than the one made from it', by: 'member', more: { documentId: 'open' }, set: "given = array['open', 'shut'], sources = '[]'", isOpen: false },
  { name: 'their own turn of the Bot', by: 'member', set: `${GIVEN_SHUT}, mode = 'chat', web = false, turn = 'Hello', state = 'running'`, isOpen: true },
  { name: 'their own build', by: 'member', set: `${GIVEN_SHUT}, work = '{}'`, isOpen: true },
  { name: 'their own Factory chat', by: 'member', set: `${GIVEN_SHUT}, factory = '{}'`, isOpen: true },
  { name: 'a run of another with an open source', by: 'owner', more: { sources: ['open'] }, isOpen: true },
  { name: 'a run of another without a source', by: 'owner', isOpen: false },
  { name: 'a run of another with a closed source', by: 'owner', more: { sources: ['open'] }, set: GIVEN_SHUT, isOpen: false },
  { name: 'a turn of the Bot of another', by: 'owner', more: { sources: ['open'] }, set: "mode = 'chat', web = false, turn = 'Hello', state = 'running'", isOpen: false },
  { name: 'a build of another', by: 'owner', more: { sources: ['open'] }, set: "work = '{}'", isOpen: false },
  { name: 'a Factory chat of another', by: 'owner', more: { sources: ['open'] }, set: "factory = '{}'", isOpen: false },
]

test('one look at many runs opens to a member exactly what a look at each one does, and nothing to a guest', async () => {
  const s = await studio()
  const runs: { name: string; id: RunId; isOpen: boolean }[] = []
  for (const { name, by, more, set, isOpen } of CASES) runs.push({ name, id: await s.run(s[by], more, set), isOpen })
  const ids = runs.map(({ id }) => id)
  const open = await s.openTo(s.member, ids)
  assert.deepEqual(runs.filter(({ id }) => open.has(id)).map(({ name }) => name), runs.filter(({ isOpen }) => isOpen).map(({ name }) => name))
  for (const { name, id, isOpen } of runs) assert.equal((await s.openTo(s.member, [id])).size, isOpen ? 1 : 0, name)
  const own = await s.run(s.member, {}, `started_by = '${s.guest}'`)
  assert.deepEqual(await s.openTo(s.guest, [...ids, own]), new Set())
})

test('the sources of a run are those of every turn up to it, with the project of each', async () => {
  const s = await studio()
  const sessionId = 'ses-many'
  const first = await s.run(s.owner, { sessionId, sources: ['open'], projectId: 'launch' }, "state = 'done', ended_at = now()")
  const second = await s.run(s.owner, { sessionId, sources: ['page'], projectId: 'launch' }, "state = 'done', ended_at = now(), project_id = 'later'")
  const third = await s.run(s.owner, { sessionId }, 'project_id = null')
  const other = await s.run(s.owner, { sources: ['shut'] })
  const of = await s.platform.db.tx(tx => s.runs.sourcesOf(tx, s.owner, [first, third, other]))
  assert.deepEqual([...of.keys()].toSorted(), [first, third, other].toSorted())
  assert.deepEqual(of.get(first), { given: ['open'], projects: ['launch'] })
  assert.deepEqual([of.get(third)?.given.toSorted(), of.get(third)?.projects.toSorted()], [['open', 'page', 'shut'], ['later', 'launch'].toSorted()])
  assert.deepEqual(of.get(other), { given: ['shut'], projects: [] })
  assert.equal(of.has(second), false)
})
