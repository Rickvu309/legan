import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type Mutation } from './index.ts'

const { app, platform } = await testApp([identity, workspace])
after(() => platform.close())
const people = identity.start(platform, () => { throw new Error('Unexpected module') })
const records = workspace.start(platform, <H extends object>() => people as unknown as H)
const { accountId: owner, headers } = await testSignIn(app, platform)
const { accountId: person } = await testSignIn(app, platform)
assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
const members = membersFor(platform.db, owner)
await members.allowSeveral()
await members.join(person, 'Member')
const reader = { workspace: owner, person }

let n = 0
const change = async (op: Mutation['op'], collection: string, id: string, data?: Record<string, unknown>) => {
  platform.clock.advance(1000)
  const [result] = await records.mutate(owner, 'browser', [{ mutationId: `change-${++n}`, op, collection, id, ...(data && { data }) }])
  assert.equal(result?.status, 'applied')
  platform.clock.advance(1000)
  return platform.clock.now()
}
await change('put', 'teams', 'open', { name: 'Open', access: 'open', members: [owner, person] })
await change('put', 'teams', 'own', { name: 'Own', access: 'invite', members: [owner] })
const page = (visibility: string) => ({ title: 'Notes', owner, body: [], visibility })
const inTeam = (team: string) => ({ title: 'Plan', name: 'Plan', status: 'todo', team, members: [owner], project: null })
const closed = async (id: string, at: Date) => (await records.closedThen(reader, [{ id, at }]))({ id, at })

test('a source read at a time stands for the record that was there then', async () => {
  const early = await change('put', 'documents', 'river', page('Workspace'))
  const late = await change('put', 'issues', 'river', inTeam('own'))
  assert.deepEqual([await closed('river', early), await closed('river', late)], [false, true])
  await change('delete', 'documents', 'river')
  await change('patch', 'issues', 'river', { team: 'open' })
  assert.deepEqual([await closed('river', early), await closed('river', late)], [true, true])
})

test('the id of a project keeps meaning the project after a document gets the same id', async () => {
  const early = await change('put', 'projects', 'orchard', inTeam('own'))
  const late = await change('put', 'documents', 'orchard', page('Workspace'))
  assert.deepEqual([await closed('orchard', early), await closed('orchard', late)], [true, false])
  assert.equal(await closed(records.projectSource('orchard'), late), true)
})

const kinds = async () => {
  const { cedar, ...others } = await records.sourceKinds(owner, ['cedar', 'maple', 'nowhere', records.projectSource('cedar')])
  return { cedar: cedar?.toSorted(), ...others }
}

test('the kinds of a source are its records that are there, else its deleted ones', async () => {
  await change('put', 'documents', 'cedar', page('Workspace'))
  await change('put', 'issues', 'cedar', inTeam('open'))
  await change('put', 'projects', 'maple', inTeam('open'))
  assert.deepEqual(await kinds(), { cedar: ['documents', 'issues'], maple: ['projects'] })
  await change('delete', 'documents', 'cedar')
  assert.deepEqual(await kinds(), { cedar: ['issues'], maple: ['projects'] })
  await change('delete', 'issues', 'cedar')
  assert.deepEqual(await kinds(), { cedar: ['documents', 'issues'], maple: ['projects'] })
})
