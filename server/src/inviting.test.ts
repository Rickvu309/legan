import assert from 'node:assert/strict'
import { test } from 'node:test'
import { membersFor } from './modules/identity/testing/members.ts'
import { applyWorkRecordProjects, inventoryKeys, seedWorkspaceRecord } from './modules/workspace/testing/queries.ts'
import { listening, twoAccounts, type Person } from './testing/addresses.ts'

const factory: readonly string[] = [
  'requirements', 'blueprints', 'factoryRevisions', 'workOrders', 'workAttempts', 'workReviews', 'specProposals',
  'guidanceNotes', 'workDeliveries', 'factoryPhases', 'factoryComments', 'factorySuggestions', 'testCases',
  'testRuns', 'testResults', 'feedback', 'feedbackThemes',
]
const together = [
  'people', 'teams', 'labels', 'projects', 'issues', 'documents', 'savedViews', 'orgViews', 'automations',
  'labelGroups', 'templates', 'documentTemplates', 'documentGuidelines', 'deckTemplates', 'updates', 'teamActivity',
  'labelMeta', 'storeValues', 'activity', 'library', 'documentVersions',
] as const
const ownerOnly = [
  ...factory, 'checkTries', 'initiatives', 'invites', 'computers', 'sessions', 'connections', 'invoices', 'auditLog',
  'agentAccounts', 'hubs', 'aiSources', 'hubUses', 'hubPlans', 'workspace', 'agent', 'favorites', 'issuesList',
  'inboxView', 'searchView', 'projectsView', 'initiativesView', 'viewsView', 'recents', 'workView', 'documentView',
  'agentModel', 'agentStarred', 'sidebar', 'computer', 'channels', 'reviewsPending', 'settings', 'importJob', 'pins',
  'factoryViews', 'homeDocumentViews', 'orgPeople', 'accessRequests', 'automationRuns', 'drafts', 'storeOrder',
] as const
const unbound = ['inbox', 'runs', 'agentSessions', 'agentRuns', 'channelMessages', 'reviews'] as const
const deletedByOwner = ['deletedDocuments'] as const
const kinds = [...together, ...ownerOnly, ...unbound, ...deletedByOwner]
const fixture = 'before-inviting'
const ids: Readonly<Record<string, string>> = { storeValues: 'workspace' }
const fixtureData: Readonly<Record<string, Record<string, unknown>>> = {
  teams: { name: 'Open team', access: 'open', members: ['mv'] },
  projects: { name: 'Open project', team: null, health: 'On track' },
  initiatives: { name: 'Owner initiative' },
  issues: { team: null, project: fixture },
  documents: { owner: 'mv', visibility: 'Workspace' },
  documentVersions: { document: fixture, n: 1 },
  deletedDocuments: { doc: { id: fixture, owner: 'mv' }, user: 'mv' },
  library: { doc: fixture },
  savedViews: { owner: 'mv', shared: 'Workspace' },
  orgViews: { owner: 'mv', shared: 'Workspace' },
  activity: { issue: fixture },
  updates: { kind: 'project', target: fixture, summary: 'A first update', who: 'mv' },
  storeValues: { value: { name: 'Kestrel' } },
}

type Snapshot = { seq: string | number; records: { collection: string; id: string; data: Record<string, unknown> }[] }

const read = (who: Person) => who.ok<Snapshot>('GET', '/sync/snapshot')

async function see(who: Person, expected: readonly string[]) {
  const { records } = await read(who)
  const seeded = records.filter(row => kinds.some(kind => row.collection === kind && row.id === (ids[kind] ?? fixture)))
  assert.deepEqual(seeded.map(row => row.collection).toSorted(), expected.toSorted())
  return records
}

test('a real invitation keeps Factory work for the Owner, shares project updates and documents with Members, and keeps a deletion for the person who made it', async () => {
  assert.deepEqual(kinds.toSorted(), inventoryKeys().toSorted())
  const workspaceTest = await twoAccounts()
  const { first: owner, second: member, platform, fresh, person, records } = workspaceTest
  const guest = await person('guest')
  const workspace = owner.accountId
  platform.config.invitesOpenFor = new Set([workspace])
  await owner.ok('POST', '/auth/workspace', { name: 'Kestrel', slug: 'kestrel' })
  owner.headers['x-legan-workspace'] = workspace
  await owner.put('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })

  const seed = (collection: string, id: string, data: Record<string, unknown>) =>
    seedWorkspaceRecord(platform.db, workspace, collection, id, data)
  for (const kind of kinds) {
    const fields = kind === 'workAttempts' ? { project: fixture, error: 'Build stopped', unfinished: { why: 'proxy_cut', there: true } }
      : kind === 'projects' ? { ...fixtureData['projects'], members: [guest.accountId] }
      : fixtureData[kind] ?? (factory.includes(kind) ? { project: fixture, title: 'Before inviting' } : {})
    await seed(kind, ids[kind] ?? fixture, fields)
  }
  await seed('teams', 'closed-team', { access: 'private', members: [] })
  await seed('projects', 'closed-project', { team: 'closed-team' })
  await seed('updates', 'closed-update', { kind: 'project', target: 'closed-project' })
  await seed('updates', 'initiative-update', { kind: 'initiative', target: fixture })
  await seed('requirements', 'closed-requirement', { project: 'closed-project' })
  await seed('workOrders', 'closed-order', { project: 'closed-project' })
  for (const kind of ['workReviews', 'workDeliveries']) {
    await seed(kind, 'legacy', { order: 'missing-order' })
    await seed(kind, 'backfilled', { order: kind === 'workReviews' ? fixture : 'closed-order' })
  }
  await applyWorkRecordProjects(platform.db)

  await see(owner, kinds)

  await owner.ok('POST', '/members/invitations', { name: 'Taylor', address: 'second@kestrel.example', role: 'Member' })
  const { invitations } = await member.ok<{ invitations: { id: string }[] }>('GET', '/auth/invitations')
  assert.equal(invitations.length, 1)
  const joined = await member.ok<{ workspace: { id: string } }>('POST', '/auth/invitations/' + invitations[0]!.id, { accept: true, name: 'Alex' })
  assert.equal(joined.workspace.id, workspace)
  member.headers['x-legan-workspace'] = workspace

  await seed('deletedDocuments', 'member-deletion', { doc: { id: 'member-deletion', owner: member.accountId }, user: member.accountId })
  const kept = [...together, ...ownerOnly, ...deletedByOwner]
  const shared = await see(owner, kept)
  const seen = await see(member, together)
  assert.ok(!shared.some(row => row.id === 'member-deletion'))
  assert.ok(seen.some(row => row.collection === 'deletedDocuments' && row.id === 'member-deletion'))
  assert.ok(shared.some(row => row.id === 'initiative-update'))
  const attempt = shared.find(row => row.collection === 'workAttempts' && row.id === fixture)
  assert.deepEqual(attempt?.data['unfinished'], { why: 'proxy_cut', there: true })
  assert.equal(attempt?.data['error'], 'Build stopped')
  assert.equal(seen.find(row => row.collection === 'workAttempts' && row.id === fixture)?.data['unfinished'], undefined)
  for (const id of ['closed-project', 'closed-update', 'closed-requirement']) assert.ok(!shared.some(row => row.id === id), id)
  for (const id of ['closed-project', 'closed-update', 'closed-requirement', 'initiative-update', 'legacy']) assert.ok(!seen.some(row => row.id === id), id)
  assert.deepEqual(shared.filter(row => row.id === 'legacy').map(row => row.collection).toSorted(), ['workDeliveries', 'workReviews'])
  assert.deepEqual(shared.filter(row => row.id === 'backfilled').map(row => [row.collection, row.data['project']]), [['workReviews', fixture]])

  await owner.patch('requirements', fixture, { title: 'After inviting' })
  await owner.patch('updates', 'initiative-update', { summary: 'An initiative update' })
  const { seq } = await read(owner)
  const streamed = await listening(workspaceTest, owner, '/sync/stream?after=' + encodeURIComponent(seq), async () => {
    await member.put('updates', 'member-update', { kind: 'project', target: fixture, health: 'At risk', summary: 'A Member posted this update' })
    await member.patch('updates', 'member-update', { summary: 'A Member edited their update' })
  }, 'A Member edited their update')
  assert.match(streamed, /A Member posted this update/)
  const projectHealth = async () => (await owner.all('projects')).find(row => row.id === fixture)?.data['health']
  assert.equal(await projectHealth(), 'At risk')

  const send = async (actor: Person, collection: string, id: string, mutation: Record<string, unknown>) => {
    const { results } = await actor.ok<{ results: { status: string; reason?: string }[] }>('POST', '/sync/mutations', {
      mutations: [{ mutationId: fresh(), collection, id, ...mutation }],
    })
    return results[0]
  }
  const denied = async (actor: Person, collection: string, id: string, mutation: Record<string, unknown>, reason = 'not_found') => {
    const result = await send(actor, collection, id, mutation)
    assert.equal(result?.status, 'refused', id)
    assert.equal(result?.reason, reason, id)
  }
  await denied(member, 'requirements', fixture, { op: 'patch', baseRev: 2, data: { title: 'A Member changed Factory' } })
  await denied(member, 'updates', 'closed-update', { op: 'put', data: { kind: 'project', target: fixture } })
  await denied(member, 'updates', 'member-update', { op: 'patch', baseRev: 2, data: { target: 'closed-project' } })
  await denied(member, 'updates', 'initiative-update', { op: 'delete', baseRev: 2 })
  await denied(member, 'updates', 'unknown-project', { op: 'put', data: { kind: 'project', target: 'missing' } })
  await denied(member, 'updates', fixture, { op: 'patch', baseRev: 1, data: { health: 'Off track' } }, 'forbidden')
  await denied(member, 'updates', fixture, { op: 'delete', baseRev: 1 }, 'forbidden')
  const repeated = await send(member, 'updates', 'member-update', {
    op: 'put', baseRev: 0, data: { kind: 'project', target: fixture, health: 'Off track' },
  })
  assert.equal(repeated?.status, 'conflict')
  assert.equal(await projectHealth(), 'At risk')

  await membersFor(platform.db, workspace).join(guest.accountId, 'Guest')
  const asGuest = { workspace, person: guest.accountId }
  assert.ok(await records.get(asGuest, 'updates', 'member-update'))
  const [guestPost] = await records.mutate(asGuest, 'browser', [{
    mutationId: fresh(), op: 'put', collection: 'updates', id: 'guest-update',
    data: {
      id: 'guest-update', kind: 'project', target: fixture, health: 'Off track', who: guest.accountId,
      date: platform.clock.now().toISOString(), style: 'bullets', lines: ['Friday planning'], summary: 'Friday planning', links: [],
    },
  }])
  assert.equal(guestPost?.status, 'refused')
  assert.equal(await projectHealth(), 'At risk')

  assert.equal((await send(member, 'updates', 'member-update', { op: 'delete', baseRev: 2 }))?.status, 'applied')
  await member.put('updates', 'second-update', { kind: 'project', target: fixture, health: 'On track' })
  assert.equal((await send(owner, 'updates', 'second-update', { op: 'delete', baseRev: 1 }))?.status, 'applied')
  await owner.put('updates', 'owner-update', { kind: 'project', target: fixture, who: 'mv', health: 'At risk' })
  await owner.ok('PATCH', '/members/' + member.accountId, { role: 'Admin' })
  await denied(member, 'updates', 'owner-update', { op: 'patch', baseRev: 1, data: { health: 'Off track' } }, 'forbidden')
  assert.equal((await send(member, 'updates', 'owner-update', { op: 'delete', baseRev: 1 }))?.status, 'applied')

  await owner.ok('DELETE', '/members/' + member.accountId)
  await owner.ok('DELETE', '/members/' + guest.accountId)
  await see(owner, kept)
})
