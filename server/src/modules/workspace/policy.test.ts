import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, newId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from './index.ts'
import { inventory, personCollections, personSql, projectFiles, readsFor } from './policy.ts'

test('every synced key has a read policy and only known kinds can declare broader access', () => {
  const keys = Object.keys(inventory)
  assert.equal(keys.length, 86)
  const counts = new Map<string, number>()
  for (const key of keys) {
    const reads = readsFor(key)
    const kind = typeof reads === 'string' ? reads : reads.by
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  assert.deepEqual(Object.fromEntries(counts), { owner: 35, place: 30, workspace: 3, document: 4, sources: 7, projectFiles: 1, person: 6 })
  for (const key of ['unknown', 'constructor', '__proto__', 'storeOrder', 'settings', 'invites', 'connections', 'reviewsPending', 'checkTries']) assert.equal(readsFor(key), 'owner')
  for (const key of ['people', 'teams', 'teamActivity', 'labels', 'labelGroups', 'labelMeta', 'issues', 'savedViews', 'orgViews', 'templates', 'automations', 'storeValues', 'updates', 'workAttempts', 'workReviews', 'workDeliveries']) assert.equal(readsFor(key), 'place')
  for (const key of ['documentTemplates', 'documentGuidelines', 'deckTemplates']) assert.equal(readsFor(key), 'workspace')
  for (const key of ['documents', 'documentVersions', 'deletedDocuments', 'library']) assert.equal(readsFor(key), 'document')
  for (const key of ['agentSessions', 'agentRuns', 'runs', 'activity', 'inbox', 'channelMessages', 'reviews']) assert.equal(readsFor(key), 'sources')
})

test('projects keep text and excerpts only on readable files', () => {
  assert.equal(readsFor('projects'), 'projectFiles')
  const text = { text: 'Words', excerpt: ['Words'] }
  const open = { id: 'one', fileId: 'file', ...text }
  const closed = { id: 'file', fileId: 'other', ...text }
  const legacy = { id: 'file', ...text }
  const data = { name: 'Plan', files: [open, closed, legacy] }
  assert.deepEqual(projectFiles(data, new Set(['file'])), { name: 'Plan', files: [open, { id: 'file', fileId: 'other' }, { id: 'file' }] })
  assert.equal(closed.text, 'Words')
})

test('the person condition covers six kinds, uses the account when no person is named, and leaves other kinds to the read policy', () => {
  assert.deepEqual([...personCollections].toSorted(), ['agentAccounts', 'aiSources', 'computers', 'hubPlans', 'hubUses', 'hubs'])
  assert.equal(personSql(2, 3), '(collection <> all($2::text[]) or coalesce(person, account_id) = $3)')
  for (const alias of ['r', 'c'] as const) {
    assert.equal(personSql(3, 4, alias), `(${alias}.collection <> all($3::text[]) or coalesce(${alias}.person, ${alias}.account_id) = $4)`)
  }
})

test('registration agrees with the inventory and internal reads name their purpose', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await migrate(platform.db, [identity, workspace])
  const id = identity.start(platform, () => { throw new Error() })
  const records = workspace.start(platform, <H extends object>() => id as unknown as H)
  assert.throws(() => records.policy('other', { owner: 'probe', reads: 'workspace' }), /read policy/)
  assert.throws(() => records.policy('computers', { owner: 'machines', reads: 'owner' }), /read policy/)
  const account = newId('acct')
  assert.throws(() => records.forLegan(account, 'other' as never), /reason/)
  for (const reason of ['outside', 'samples', 'repair'] as const) {
    const internal = records.forLegan(account, reason)
    assert.equal(await internal.get('documents', 'one'), null)
    assert.deepEqual(await internal.list('documents'), [])
  }
})
