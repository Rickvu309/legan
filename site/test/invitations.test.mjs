import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workspaceAddress } from '../../app/src/lib/address.ts'
import { createAuthApi } from '../../app/src/lib/remote/auth.ts'
import { choosePlace, createMembers, naming, placesOf } from '../../app/src/lib/remote/testing/invitations.ts'
import { modules } from '../../server/src/modules.ts'
import { testSignIn } from '../../server/src/modules/identity/index.ts'
import { membersFor } from '../../server/src/modules/identity/testing/members.ts'
import { LATEST_RUNNER_VERSION, setPollHold } from '../../server/src/modules/machines/index.ts'
import { testApp } from '../../server/src/platform/testing/index.ts'

const address = 'member@example.test'
const lifetime = 14 * 86_400_000
const join = { accept: true, name: 'Alex Smith' }
const decline = { accept: false }
const studio = { name: 'Studio', slug: 'studio' }
const own = { name: 'Office desk', slug: 'office-desk' }
const sent = { status: 'sent' }

const post = body => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

function transport(app, who) {
  return (path, init = {}) => app.request(path, {
    ...init, headers: { origin: who.headers.origin, cookie: who.cookie, ...Object.fromEntries(new Headers(init.headers)) },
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
  const issue = id => send('/api/issues/' + id + '/web', post({ requestId: 'web-' + ++n, allowed: false })).then(responseOf)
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
      assert.equal(last.headers['cache-control'], 'no-store', path + ' returned ' + last.status)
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
      const result = await at(workspace)('/api/sync/mutations', post({ mutations: [mutation] }))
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
    ['teams', 'studio', { name: 'Studio', key: 'STU', access: 'open', members: ['mv'] }],
    ['teams', 'quiet', { name: 'Quiet', key: 'QUI', access: 'invite', members: ['mv'] }],
    ['issues', 'QUI-1', { title: 'Private plans', team: 'quiet', project: null }],
    ['issues', 'STU-1', { title: 'Prepare agenda', team: null, project: null }],
    ['documents', 'closed', document('Personal notes', 'Restricted')],
    ['documents', 'agenda', { ...document('Agenda', 'Studio'), team: 'studio' }],
  ]
  for (const [collection, id, data] of records) {
    const mutation = { collection, id, op: 'put', data, mutationId: 'put-' + id }
    const response = await send('/api/sync/mutations', post({ mutations: [mutation] }))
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
  await member.rename(workspace, 'documents', 'agenda', 'Team agenda')
  assert.equal(record(await owner.snapshot(workspace), 'documents', 'agenda').title, 'Team agenda')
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

async function colleagues(t) {
  const { app, platform } = await testApp(modules)
  t.after(() => platform.close())
  const first = await testSignIn(app, platform, 'owner@example.test')
  const second = await testSignIn(app, platform, address)
  const workspace = first.accountId
  const person = second.accountId
  for (const [who, place] of [[first, studio], [second, own]]) {
    const auth = createAuthApi({ fetch: transport(app, who) })
    assert.equal((await auth.workspace(place, who.accountId)).status, 201)
  }
  await membersFor(platform.db, workspace).allowSeveral()
  const asOwner = naming({ person: workspace, workspace }, transport(app, first))
  await seed(asOwner)
  const send = naming({ person, workspace }, transport(app, second))
  const check = privacy(send)
  const owner = page(app, first, check)
  const member = page(app, second, check)
  const manager = owner.members()
  const joined = { ...studio, id: workspace }
  const profile = async () => record(await owner.snapshot(workspace), 'people', person)
  async function invite(role, name) {
    platform.config.invitesOpenFor = new Set([workspace])
    assert.deepEqual(await manager.invite(address, role, 'Taylor'), sent)
    const [entry] = (await member.inbox.list()).invitations
    assert.deepEqual(await member.inbox.answer(entry.id, { accept: true, name }), { status: 'accepted', slug: studio.slug })
    await member.open(joined, role)
    return entry.id
  }
  const before = platform.mail.sent.length
  const original = await invite('Member', join.name)
  assert.equal(platform.mail.sent.length, before)
  async function removed() {
    assert.equal((await send('/api/sync/snapshot')).status, 404)
    await member.open({ ...own, id: person }, 'Owner')
    assert.equal(record(await member.snapshot(person), 'documents', 'agenda'), undefined)
    assert.equal(await profile(), undefined)
    const answer = async id => {
      assert.deepEqual(await member.inbox.answer(id, join), { status: 'ended' })
      assert.equal(member.last().status, 404)
      return member.last()
    }
    assert.deepEqual(await answer(original), await answer('unknown'))
  }
  return { app, asOwner, send, platform, owner, member, person, workspace, joined, manager, asMember: member.members(workspace), profile, invite, removed }
}

test('a colleague connects their own computer to run shared work while Factory actions stay private to the workspace owner', async t => {
  const { app, platform, asOwner, send, manager, person } = await colleagues(t)
  setPollHold(platform, 0)
  const pairing = await send('/api/machines/pairing', post({}))
  assert.equal(pairing.status, 200)
  const { code } = await pairing.json()
  const paired = await app.request('/api/runner/pair', post({ code, name: 'Desk', os: 'Linux' }))
  assert.equal(paired.status, 200)
  const { machineId, token } = await paired.json()
  const machines = async ask => (await (await ask('/api/machines')).json()).computers.map(machine => machine.id)
  assert.deepEqual(await machines(send), [machineId])
  assert.deepEqual(await machines(asOwner), [])
  const disconnect = ask => ask('/api/machines/' + machineId, { ...post({}), method: 'DELETE' })
  assert.equal((await disconnect(asOwner)).status, 404)
  const runnerHeaders = { authorization: 'Bearer ' + token, 'content-type': 'application/json' }
  const report = { version: LATEST_RUNNER_VERSION, running: [], agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }] }
  assert.equal((await app.request('/api/runner/poll', { method: 'POST', headers: runnerHeaders, body: JSON.stringify(report) })).status, 200)
  const started = await send('/api/runs', post({ requestId: 'colleague-run-1', sessionId: 'ses-colleague-1', message: 'Check agenda', agent: 'claude', machineId }))
  assert.equal(started.status, 200)
  const { run } = await started.json()
  const memberSnap = await (await send('/api/sync/snapshot')).json()
  const memberChat = record(memberSnap.records, 'agentSessions', 'ses-colleague-1')
  assert.equal(memberChat?.mine, true)
  assert.ok(record(memberSnap.records, 'agentRuns', run.id))
  const ownerSnap = await (await asOwner('/api/sync/snapshot')).json()
  assert.equal(record(ownerSnap.records, 'agentSessions', 'ses-colleague-1'), undefined)
  assert.equal(record(ownerSnap.records, 'agentRuns', run.id), undefined)
  const claimed = await app.request('/api/runner/poll', { method: 'POST', headers: runnerHeaders, body: JSON.stringify(report) })
  assert.equal(claimed.status, 200)
  const { commands } = await claimed.json()
  assert.equal(commands.some(cmd => cmd.type === 'run' && cmd.run.id === run.id), true)
  const runRes = await asOwner('/api/runs/' + run.id)
  assert.equal(runRes.status, 200)
  assert.deepEqual(Object.keys((await runRes.json()).run).sort(), ['id', 'state'])
  const eventsRes = await asOwner('/api/runs/' + run.id + '/events')
  assert.equal(eventsRes.status, 200)
  assert.deepEqual((await eventsRes.json()).events, [])
  async function requirement(ask, requestId) {
    const response = await ask('/api/factory/requirements', post({ requestId, project: 'studio', title: 'Plan' }))
    return [response.status, (await response.json()).error.code]
  }
  assert.deepEqual(await requirement(asOwner, 'owner'), [403, 'factory_off'])
  assert.deepEqual(await requirement(send, 'member'), [404, 'not_found'])
  await manager.setRole(person, 'Admin')
  assert.deepEqual(await requirement(send, 'admin'), [404, 'not_found'])
  assert.equal((await disconnect(send)).status, 204)
  assert.deepEqual(await machines(send), [])
})

test('an owner’s existing Work chat stays visible after a colleague joins and stays private to the owner', async t => {
  const { app, platform } = await testApp(modules)
  t.after(() => platform.close())
  setPollHold(platform, 0)
  const first = await testSignIn(app, platform, 'owner@example.test')
  const second = await testSignIn(app, platform, address)
  const workspace = first.accountId
  for (const [who, place] of [[first, studio], [second, own]]) {
    const auth = createAuthApi({ fetch: transport(app, who) })
    assert.equal((await auth.workspace(place, who.accountId)).status, 201)
  }
  const asOwner = naming({ person: workspace, workspace }, transport(app, first))
  const pairing = await asOwner('/api/machines/pairing', post({}))
  assert.equal(pairing.status, 200)
  const { code } = await pairing.json()
  const paired = await app.request('/api/runner/pair', post({ code, name: 'Studio Desk', os: 'Linux' }))
  assert.equal(paired.status, 200)
  const { machineId, token } = await paired.json()
  const runnerHeaders = { authorization: 'Bearer ' + token, 'content-type': 'application/json' }
  const report = { version: LATEST_RUNNER_VERSION, running: [], agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }] }
  assert.equal((await app.request('/api/runner/poll', { method: 'POST', headers: runnerHeaders, body: JSON.stringify(report) })).status, 200)
  const started = await asOwner('/api/runs', post({ requestId: 'owner-before-1', sessionId: 'ses-owner-before', message: 'Before anyone joins', agent: 'claude', machineId }))
  assert.equal(started.status, 200)
  const { run } = await started.json()
  await membersFor(platform.db, workspace).allowSeveral()
  platform.config.invitesOpenFor = new Set([workspace])
  const owner = page(app, first, () => {})
  const member = page(app, second, () => {})
  assert.deepEqual(await owner.members().invite(address, 'Member', 'Taylor'), sent)
  const [entry] = (await member.inbox.list()).invitations
  assert.deepEqual(await member.inbox.answer(entry.id, { accept: true, name: 'Legan' }), { status: 'invalid', message: 'Choose a different name.' })
  assert.deepEqual(await member.inbox.answer(entry.id, join), { status: 'accepted', slug: studio.slug })
  const ownerSnap = await (await asOwner('/api/sync/snapshot')).json()
  assert.equal(record(ownerSnap.records, 'agentSessions', 'ses-owner-before')?.mine, true)
  assert.ok(record(ownerSnap.records, 'agentRuns', run.id))
  const asMember = naming({ person: second.accountId, workspace }, transport(app, second))
  const memberSnap = await (await asMember('/api/sync/snapshot')).json()
  assert.equal(record(memberSnap.records, 'agentSessions', 'ses-owner-before'), undefined)
  assert.equal(record(memberSnap.records, 'agentRuns', run.id), undefined)
})

test('shared label, template, and profile name rules match member and admin roles', async t => {
  const { send, manager, person } = await colleagues(t)
  let seq = 0
  const mutate = async (collection, id, op, data) => {
    const res = await send('/api/sync/mutations', post({ mutations: [{ mutationId: 'role-m-' + ++seq, collection, id, op, ...(data && { data }) }] }))
    assert.equal(res.status, 200)
    return (await res.json()).results[0]
  }
  assert.equal((await mutate('labels', 'urgent', 'put', { name: 'Urgent', color: '#ff0000' })).status, 'applied')
  assert.equal((await mutate('labels', 'urgent', 'patch', { name: 'Edited' })).status, 'refused')
  assert.equal((await mutate('labelMeta', 'urgent', 'put', { value: { description: 'Important' } })).status, 'refused')
  for (const bad of ['', 'a@b.test', 'Legan', 'x'.repeat(65)]) {
    assert.equal((await mutate('people', person, 'patch', { name: bad })).status, 'refused', bad)
    assert.equal((await mutate('people', person, 'patch', { first: bad })).status, 'refused', bad)
  }
  for (const bad of ['', 'a@b', 'Legan', 'ABCDE', 123]) {
    assert.equal((await mutate('people', person, 'patch', { initials: bad })).status, 'refused', String(bad))
  }
  assert.equal((await mutate('people', person, 'patch', { name: 'Alex Morgan', first: 'Alex', initials: 'AM' })).status, 'applied')
  await manager.setRole(person, 'Admin')
  assert.equal((await mutate('labels', 'urgent', 'patch', { name: 'Priority' })).status, 'applied')
  assert.equal((await mutate('labelMeta', 'urgent', 'put', { value: { description: 'Important' } })).status, 'applied')
  assert.equal((await mutate('templates', 'private-tpl', 'put', { name: 'Secret', team: 'quiet' })).status, 'refused')
  assert.equal((await mutate('templates', 'open-tpl', 'put', { name: 'Public', team: 'studio' })).status, 'applied')
})

test('the shared workspace mailbox stays private after promotion', async t => {
  const { asOwner, send, manager, person } = await colleagues(t)
  const paths = ['/api/channels', '/api/channels/email/held']
  const check = async () => {
    for (const path of paths) {
      assert.equal((await asOwner(path)).status, 200)
      const denied = await send(path)
      assert.equal(denied.status, 404)
      assert.deepEqual(await denied.json(), { error: { code: 'not_found', message: 'Nothing is here.' } })
    }
  }
  await check()
  await manager.setRole(person, 'Admin')
  await check()
})

test('promotion grants invitation rights and demotion revokes outstanding invitations even after closure', async t => {
  const { platform, member, person, joined, manager, asMember, profile } = await colleagues(t)
  await manager.setRole(person, 'Admin')
  assert.equal((await member.open(joined, 'Admin')).invites, true)
  assert.equal((await profile()).role, 'Admin')
  assert.deepEqual(await asMember.invite('third@example.test', 'Member'), sent)
  assert.equal((await manager.pending()).length, 1)
  platform.config.invitesOpenFor = new Set()
  await manager.setRole(person, 'Member')
  assert.equal((await member.open(joined, 'Member')).invites, undefined)
  assert.equal((await profile()).role, 'Member')
  assert.deepEqual(await manager.pending(), [])
  await assert.rejects(asMember.pending(), { status: 403 })
})

test('a private document and a private team issue look absent to edits before and after promotion and rejoining', async t => {
  const { send, member, owner, manager, person, workspace, removed, invite } = await colleagues(t)
  let sequence = 0
  async function edit(collection, id) {
    const mutation = { collection, id, op: 'patch', data: { title: 'Updated' }, mutationId: 'edit-' + ++sequence }
    return send('/api/sync/mutations', post({ mutations: [mutation] }))
  }
  async function denied(collection, id) {
    const response = await edit(collection, id)
    assert.equal(response.status, 200)
    const { results } = await response.json()
    const [{ mutationId, ...result }] = results
    assert.equal(mutationId, 'edit-' + sequence)
    assert.equal(result.status, 'refused')
    assert.equal(result.reason, 'not_found')
    return result
  }
  async function privateEdits() {
    assert.deepEqual(await denied('documents', 'closed'), await denied('documents', 'absent'))
    assert.deepEqual(await denied('issues', 'QUI-1'), await denied('issues', 'QUI-2'))
    const rows = await owner.snapshot(workspace)
    assert.equal(record(rows, 'documents', 'closed').title, 'Personal notes')
    assert.equal(record(rows, 'issues', 'QUI-1').title, 'Private plans')
  }
  await privateEdits()
  await manager.setRole(person, 'Admin')
  await privateEdits()
  await manager.remove(person)
  assert.equal((await edit('documents', 'agenda')).status, 404)
  await removed()
  assert.equal(record(await owner.snapshot(workspace), 'documents', 'agenda').title, 'Agenda')
  await invite('Member', join.name)
  await privateEdits()
  await member.rename(workspace, 'documents', 'agenda', 'Revised agenda')
  assert.equal(record(await owner.snapshot(workspace), 'documents', 'agenda').title, 'Revised agenda')
})

test('removing a member closes shared work and an old acceptance cannot restore it', async t => {
  const { platform, owner, workspace, manager, person, removed } = await colleagues(t)
  platform.config.invitesOpenFor = new Set()
  await manager.remove(person)
  platform.config.invitesOpenFor = new Set([workspace])
  await removed()
  assert.equal(record(await owner.snapshot(workspace), 'documents', 'agenda').title, 'Agenda')
})

test('a member leaves, keeps their own workspace and rejoins with a new profile', async t => {
  const { platform, member, person, asMember, profile, invite, removed } = await colleagues(t)
  const first = await profile()
  await asMember.remove(person)
  await removed()
  platform.clock.advance(86_400_000)
  assert.equal((await member.auth.session()).status, 200)
  await invite('Admin', 'Sam')
  const next = await profile()
  assert.equal(next.name, 'Sam')
  assert.equal(next.role, 'Admin')
  assert.notEqual(next.joined, first.joined)
  assert.equal(next.joined, platform.clock.now().toISOString().slice(0, 10))
  assert.deepEqual(next.teams, [])
})

test('a stale role change or removal cannot affect a person who left and joined again', async t => {
  const { manager, asMember, asOwner, owner, workspace, person, profile, invite, removed } = await colleagues(t)
  const revision = async () => (await owner.snapshot(workspace)).find(row => row.collection === 'people' && row.id === person).rev
  const first = await revision()
  for (const value of ['*', '1', '"0"', '"1.2"', '"9007199254740992"']) {
    const response = await asOwner('/api/members/' + person, { method: 'DELETE', headers: { 'if-match': value, 'content-type': 'application/json' } })
    assert.equal(response.status, 400)
    assert.equal((await response.json()).error.code, 'invalid_revision')
  }
  await asMember.remove(person, first)
  await removed()
  await invite('Member', join.name)
  const next = await revision()
  assert.ok(next > first)
  await assert.rejects(manager.setRole(person, 'Admin', first), { status: 412 })
  await assert.rejects(manager.remove(person, first), { status: 412 })
  await assert.rejects(asMember.remove(person, first), { status: 412 })
  assert.equal((await profile()).role, 'Member')
  await manager.setRole(person, 'Admin', next)
  assert.equal((await profile()).role, 'Admin')
  await assert.rejects(manager.remove(person, next), { status: 412 })
  await manager.remove(person, await revision())
  await removed()
})
