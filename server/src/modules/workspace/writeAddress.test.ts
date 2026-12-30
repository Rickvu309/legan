import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type Mutation, type MutationResult, type WorkspaceHandle } from './index.ts'
import { LIMITS } from './limits.ts'

type Sent = Partial<Mutation>

async function setup(t: TestContext) {
  const homes = new Map<AccountId, AccountId>()
  const held: { records?: WorkspaceHandle } = {}
  const joined: Module = {
    name: 'joined',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      held.records = use(workspace)
      const handle = use(identity)
      const { requireReader } = handle
      handle.requireReader = async c => {
        const { workspace: own, person } = await requireReader(c)
        return { workspace: homes.get(person) ?? own, person }
      }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, joined])
  t.after(() => platform.close())
  const post = async (headers: Record<string, string>, mutations: unknown) => {
    const response = await app.request('/api/sync/mutations', { method: 'POST', headers, body: JSON.stringify({ mutations }) })
    return { status: response.status, text: await response.text() }
  }
  return { app, platform, records: held.records!, homes, post, signIn: () => testSignIn(app, platform) }
}

const script: readonly (readonly Sent[])[] = [
  [
    { mutationId: 'a', op: 'put', collection: 'issues', id: 'one', data: { title: 'One' } },
    { mutationId: 'a', op: 'put', collection: 'issues', id: 'one', data: { title: 'One' } },
    { mutationId: 'b', op: 'patch', collection: 'issues', id: 'one', data: { title: 'Two' }, baseRev: 9 },
    { mutationId: 'c', op: 'patch', collection: 'issues', id: 'nowhere', data: { title: 'Two' } },
    { mutationId: 'd', op: 'put', collection: 'teams', id: 'studio', data: { name: 'Studio', members: ['mv'], joined: true, access: 'open' } },
    { mutationId: 'e', op: 'put', collection: 'teamActivity', id: 'studio', data: { value: [{ id: 'line', who: 'mv' }] } },
    { mutationId: 'f', op: 'put', collection: 'projects', id: 'p', data: { name: 'Launch', files: [{ id: 'x', fileId: 'x', text: 'ok' }] } },
    { mutationId: 'g', op: 'put', collection: 'storeValues', id: 'settings', data: { value: { preferences: {} } }, baseRev: 0 },
    { mutationId: 'h', op: 'put', collection: 'issues', id: ' ', data: {} },
  ],
  [
    { mutationId: 'a', op: 'put', collection: 'issues', id: 'one', data: { title: 'One' } },
    { mutationId: 'b', op: 'patch', collection: 'issues', id: 'one', data: { title: 'Two' }, baseRev: 9 },
    { mutationId: 'a', op: 'patch', collection: 'projects', id: 'p', data: { name: 'Later' } },
    { mutationId: 'i', op: 'delete', collection: 'issues', id: 'one' },
    { mutationId: 'j', op: 'put', collection: 'computers', id: 'mac', data: {} },
  ],
]

test('one person alone gets the same bytes from the address as the account gets from the module', async t => {
  const [one, other] = [await setup(t), await setup(t)]
  const [{ accountId, headers }, { accountId: account }] = [await one.signIn(), await other.signIn()]
  const long = Array.from({ length: Math.floor(LIMITS.partBytes / LIMITS.recordBytes) + 1 }, (_, n): Sent => ({ mutationId: `long-${n}`, op: 'put', collection: 'issues', id: `long-${n % 3}`, data: { title: `Title ${n}` } }))
  for (const mutations of [...script, long, long]) {
    const { status, text } = await one.post(headers, mutations)
    const results = await other.records.mutateInParts(account, mutations as Mutation[])
    assert.equal(status, 200)
    assert.equal(text.replaceAll(accountId, 'me'), JSON.stringify({ results }).replaceAll(account, 'me'))
  }
  const history = async ({ platform }: typeof one) => (await platform.db.query('select seq, collection, id, op, data, rev, origin, mutation_id, person from workspace_changes order by seq')).rows
  assert.deepEqual(await history(one), await history(other))
})

test('the address refuses a batch as a whole with the codes it had', async t => {
  const { post, signIn } = await setup(t)
  const { headers } = await signIn()
  const change: Sent = { mutationId: 'a', op: 'put', collection: 'issues', id: 'one', data: {} }
  const refusals: [unknown, number, string][] = [
    [[{ ...change, mutationId: '-a' }], 400, 'invalid_mutation_id'],
    [Array.from({ length: LIMITS.mutationsPerBatch + 1 }, () => change), 413, 'too_many_mutations'],
  ]
  for (const [mutations, status, code] of refusals) {
    const answer = await post(headers, mutations)
    assert.deepEqual([answer.status, (JSON.parse(answer.text) as { error: { code: string } }).error.code], [status, code])
  }
  assert.equal((await post({}, [change])).status, 401)
})

test('a person in the workspace of somebody else writes there as themselves', async t => {
  const { app, platform, records, homes, post, signIn } = await setup(t)
  records.policy('documents', { owner: 'documents', reads: 'document', titleField: 'title' })
  const [owner, member] = [await signIn(), await signIn()]
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const members = membersFor(platform.db, owner.accountId)
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  homes.set(member.accountId, owner.accountId)
  await records.mutate(owner.accountId, 'browser', [{ mutationId: 'closed', op: 'put', collection: 'documents', id: 'closed', data: { owner: owner.accountId, visibility: 'Restricted', title: 'Whitby' } }])
  const { text } = await post(member.headers, [
    { mutationId: 'own', op: 'put', collection: 'documents', id: 'mine', data: { visibility: 'Restricted', title: 'Mine' } },
    { mutationId: 'theirs', op: 'patch', collection: 'documents', id: 'closed', data: { title: 'Mine' } },
  ])
  const { results } = JSON.parse(text) as { results: MutationResult[] }
  assert.deepEqual(results.map(result => (result.status === 'refused' ? result.reason : result.status)), ['applied', 'not_found'])
  assert.doesNotMatch(text, /Whitby/)
  assert.equal((await records.get(owner.accountId, 'documents', 'mine'))?.data?.['owner'], member.accountId)
  assert.equal(await records.get(member.accountId, 'documents', 'mine'), null)
})
