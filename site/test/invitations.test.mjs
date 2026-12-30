import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workspaceAddress } from '../../app/src/lib/address.ts'
import { createAuthApi } from '../../app/src/lib/remote/auth.ts'
import { choosePlace, createMembers, naming, placesOf } from '../../app/src/lib/remote/testing/invitations.ts'
import { modules } from '../../server/src/modules.ts'
import { testSignIn } from '../../server/src/modules/identity/index.ts'
import { membersFor } from '../../server/src/modules/identity/testing/members.ts'
import { testApp } from '../../server/src/platform/testing/index.ts'

const address = 'member@example.test'
const lifetime = 14 * 86_400_000
const join = { accept: true, name: 'Alex Smith' }
const decline = { accept: false }
const studio = { name: 'Studio', slug: 'studio' }
const own = { name: 'Office desk', slug: 'office-desk' }
const sent = { status: 'sent' }

function transport(app, who) {
  return (path, init = {}) => app.request(path, {
    ...init, headers: { ...who.headers, ...Object.fromEntries(new Headers(init.headers)) },
  })
}

async function responseOf(response) {
  const headers = new Headers(response.headers)
  headers.delete('x-request-id')
  return { status: response.status, headers: Object.fromEntries(headers), body: await response.json() }
}

function privacy(send) {
  let n = 0
  const document = id => send('/api/documents/' + id + '/versions').then(responseOf)
  const issue = id => send('/api/issues/' + id + '/web', {
    method: 'POST', body: JSON.stringify({ requestId: 'web-' + ++n, allowed: false }),
  }).then(responseOf)
  return async step => {
    for (const [ask, id, missing] of [[document, 'closed', 'absent'], [issue, 'QUI-1', 'QUI-2']]) {
      const none = await ask(missing)
      assert.equal(none.status, 404, step + ' ' + missing)
      assert.deepEqual(await ask(id), none, step + ' ' + id)
    }
  }
}

function page(app, who, check) {
  const send = transport(app, who)
  const person = who.accountId
  let last
  const fetch = async (path, init) => {
    const response = await send(path, init)
    if (path.startsWith('/api/auth/') || path.startsWith('/api/members/')) {
      last = await responseOf(response.clone())
      assert.equal(last.headers['cache-control'], 'no-store', path)
      if (response.status >= 400) {
        assert.equal(typeof last.body.error.code, 'string', path)
        assert.equal(typeof last.body.error.message, 'string', path)
      }
    }
    await check(path)
    return response
  }
  const auth = createAuthApi({ fetch })
  const at = workspace => naming({ person, workspace }, fetch)
  const json = async (send, path) => {
    const reply = await send(path)
    assert.equal(reply.status, 200, path)
    return reply.json()
  }
  return {
    person, auth, inbox: auth.invitations(person), last: () => last,
    members: (workspace = person) => createMembers(at(workspace), () => assert.fail('signed out')),
    async rename(workspace, collection, id, title) {
      const mutation = { collection, id, op: 'patch', data: { title }, mutationId: 'rename-' + id }
      const result = await at(workspace)('/api/sync/mutations', { method: 'POST', body: JSON.stringify({ mutations: [mutation] }) })
      assert.equal(result.status, 200)
      const { results } = await result.json()
      assert.deepEqual(results.map(item => item.status), ['applied'], collection + ' ' + id)
    },
    snapshot: async workspace => (await json(at(workspace), '/api/sync/snapshot')).records,
    async open(place, role) {
      const all = placesOf(await json(at(person), '/api/auth/workspaces'))
      assert.equal(all.person, person)
      const { place: chosen, missed } = choosePlace(all, place.slug, null)
      assert.equal(missed, false)
      assert.deepEqual(chosen, { ...place, role, ...(role === 'Owner' && { own: true, oldSlugs: [] }) })
      const result = await createAuthApi({ fetch, slug: () => place.slug }).session()
      assert.equal(result.status, 200)
      assert.deepEqual(result.data.workspace, { name: place.name, slug: place.slug })
      assert.equal(result.data.account.id, person)
      return result.data
    },
  }
}

async function seed(send) {
  const document = (title, visibility) => ({ title, owner: 'mv', visibility, body: [{ id: 'p', type: 'p', text: title }] })
  const records = [
    ['people', 'mv', { name: 'Taylor' }],
    ['teams', 'quiet', { name: 'Quiet', key: 'QUI', access: 'invite', members: ['mv'] }],
    ['issues', 'QUI-1', { title: 'Private plans', team: 'quiet', project: null }],
    ['issues', 'STU-1', { title: 'Prepare agenda', team: null, project: null }],
    ['documents', 'closed', document('Personal notes', 'Restricted')],
    ['documents', 'agenda', document('Agenda', 'Workspace')],
  ]
  for (const [collection, id, data] of records) {
    const mutation = { collection, id, op: 'put', data, mutationId: 'put-' + id }
    const response = await send('/api/sync/mutations', { method: 'POST', body: JSON.stringify({ mutations: [mutation] }) })
    assert.equal(response.status, 200)
    const { results } = await response.json()
    assert.deepEqual(results.map(item => item.status), ['applied'], collection + ' ' + id)
  }
}

const record = (rows, collection, id) => rows.find(row => row.collection === collection && row.id === id)?.data

test('an invited person joins by name, reads shared work and switches workspaces with private records kept separate', async t => {
  const { app, platform } = await testApp(modules)
  t.after(() => platform.close())
  const { clock, config } = platform
  const first = await testSignIn(app, platform, 'owner@example.test')
  const second = await testSignIn(app, platform, address)
  const library = await testSignIn(app, platform, 'library@example.test')
  const workspace = first.accountId
  const person = second.accountId
  await membersFor(platform.db, workspace).allowSeveral()
  config.invitesOpenFor = new Set([workspace, library.accountId])
  for (const [who, place] of [[first, studio], [library, { name: 'Library', slug: 'library-2' }]]) {
    assert.equal((await createAuthApi({ fetch: transport(app, who) }).workspace(place, who.accountId)).status, 201)
  }
  await seed(naming({ person: workspace, workspace }, transport(app, first)))
  const check = privacy(naming({ person, workspace }, transport(app, second)))
  await check('before an invitation')
  const owner = page(app, first, check)
  const member = page(app, second, check)
  const elsewhere = page(app, library, check).members()
  const manager = owner.members()
  const inbox = member.inbox
  const joined = { ...studio, id: workspace }
  const rows = await owner.snapshot(workspace)
  assert.equal(record(rows, 'documents', 'closed').title, 'Personal notes')
  assert.equal(record(rows, 'issues', 'QUI-1').title, 'Private plans')
  assert.equal((await owner.auth.session()).data.invites, true)
  const mails = platform.mail.sent.length
  assert.deepEqual(await manager.invite(address, 'Member', 'Taylor'), sent)
  assert.deepEqual(await manager.invite(address, 'Member'), sent)
  assert.equal(platform.mail.sent.length, mails)
  const pending = await manager.pending()
  const id = pending[0].id
  const ends = new Date(clock.now().getTime() + lifetime).toISOString()
  assert.deepEqual(pending, [{ id, address, role: 'Member', inviter: 'Taylor', sent: clock.now().toISOString(), ends }])
  const session = await member.auth.session()
  assert.equal(session.data.invited, true)
  assert.equal(session.data.workspace, null)
  assert.deepEqual(await inbox.list(), { name: null, invitations: [{ id, workspace: studio.name, role: 'Member', inviter: 'Taylor', ends }] })
  const invalid = await inbox.answer(id, { accept: true, name: address })
  assert.equal(invalid.status, 'invalid')
  assert.equal(member.last().status, 400)
  assert.equal(member.last().body.error.code, 'invalid_name')
  assert.equal(invalid.message, member.last().body.error.message)
  const day = clock.now().toISOString().slice(0, 10)
  const accepted = await inbox.answer(id, join)
  assert.deepEqual(accepted, { status: 'accepted', slug: studio.slug })
  assert.deepEqual(member.last().body, { status: 'accepted', workspace: joined })
  assert.equal(workspaceAddress(accepted.slug), '/studio')
  const landed = await member.open(joined, 'Member')
  assert.ok(!('invited' in landed) && !('invites' in landed))
  assert.deepEqual(await inbox.answer(id, { accept: true, name: 'Another name' }), accepted)
  assert.deepEqual(await manager.pending(), [])
  assert.deepEqual(await manager.invite(address, 'Admin'), { status: 'member' })
  const profiles = []
  for (const who of [owner, member]) {
    const records = await who.snapshot(workspace)
    assert.equal(record(records, 'issues', 'STU-1').title, 'Prepare agenda')
    assert.equal(record(records, 'documents', 'agenda').title, 'Agenda')
    const profile = record(records, 'people', person)
    assert.equal(profile.name, join.name)
    assert.equal(profile.role, 'Member')
    assert.ok(!('email' in profile))
    profiles.push(profile)
    if (who === member) {
      assert.equal(record(records, 'documents', 'closed'), undefined)
      assert.equal(record(records, 'issues', 'QUI-1'), undefined)
    }
  }
  await member.rename(workspace, 'issues', 'STU-1', 'Send agenda')
  assert.equal(record(await owner.snapshot(workspace), 'issues', 'STU-1').title, 'Send agenda')
  await owner.rename(workspace, 'documents', 'agenda', 'Weekly agenda')
  assert.equal(record(await member.snapshot(workspace), 'documents', 'agenda').title, 'Weekly agenda')
  const asMember = member.members(workspace)
  for (const ask of [() => asMember.invite('new@example.test', 'Member'), () => asMember.pending(), () => asMember.withdraw(id)]) {
    await assert.rejects(ask, { status: 403, code: 'forbidden' })
  }
  assert.equal((await member.auth.workspace(own, person)).status, 201)
  assert.equal((await member.open({ ...own, id: person }, 'Owner')).invites, undefined)
  const home = await member.snapshot(person)
  assert.equal(record(home, 'issues', 'STU-1'), undefined)
  assert.equal(record(home, 'documents', 'agenda'), undefined)
  await member.open(joined, 'Member')
  assert.equal(record(await member.snapshot(workspace), 'documents', 'agenda').title, 'Weekly agenda')

  const another = async () => {
    assert.deepEqual(await elsewhere.invite(address, 'Admin', 'Library'), sent)
    const [open] = await elsewhere.pending()
    assert.equal((await member.open(joined, 'Member')).invited, true)
    const received = await inbox.list()
    assert.deepEqual(received.invitations, [{ id: open.id, workspace: 'Library', role: 'Admin', inviter: null, ends: open.ends }])
    return open.id
  }
  const ended = async (id, choice) => {
    assert.deepEqual(await inbox.answer(id, choice), { status: 'ended' })
    assert.equal(member.last().status, 404)
    return member.last()
  }
  const absent = await ended('absent', join)
  const declined = await another()
  assert.deepEqual(await inbox.answer(declined, decline), { status: 'declined' })
  assert.deepEqual(await ended(declined, join), absent)
  assert.deepEqual(await ended(declined, decline), absent)
  const withdrawn = await another()
  await elsewhere.withdraw(withdrawn)
  await assert.rejects(() => elsewhere.withdraw(withdrawn), { status: 404 })
  assert.deepEqual(await ended(withdrawn, join), absent)
  const expired = await another()
  clock.advance(lifetime)
  await member.open(joined, 'Member')
  assert.deepEqual(await ended(expired, join), absent)
  assert.deepEqual(await elsewhere.pending(), [])
  const closed = await another()
  const before = await elsewhere.pending()
  for (const setting of [new Set([workspace]), new Set()]) {
    config.invitesOpenFor = setting
    assert.ok(!('invited' in await member.open(joined, 'Member')))
    assert.deepEqual((await inbox.list()).invitations, [])
    assert.equal(member.last().status, setting.size ? 200 : 404)
    await assert.rejects(() => elsewhere.invite(address, 'Member'), { status: 404 })
    assert.deepEqual(await ended(closed, join), absent)
    assert.deepEqual(await ended(closed, decline), absent)
    assert.deepEqual(await elsewhere.pending(), before)
  }
  await elsewhere.withdraw(closed)
  assert.deepEqual(await elsewhere.pending(), [])
  for (const profile of profiles) assert.equal(profile.joined, day)
})

test.todo('the Owner changes Member to Admin and back, and the profile and invitation permissions follow each role')
test.todo('the Owner removes a member, shared work closes and repeating the accepted invitation gives the same 404 as an unknown one')
test.todo('a member leaves, keeps their own workspace and rejoins with a fresh profile, new name, role and joining date')
