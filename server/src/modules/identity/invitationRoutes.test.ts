import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn, type IdentityHandle, type TestSignIn } from './index.ts'
import { lockDeparture } from './memberships.ts'
import { membersFor } from './testing/members.ts'

const address = 'alex@example.test'
const path = '/members/invitations'
const inbox = '/auth/invitations'

async function reply(res: Response) {
  const headers = new Headers(res.headers)
  assert.ok(headers.has('x-request-id'))
  headers.delete('x-request-id')
  return { status: res.status, headers: Object.fromEntries(headers), body: await res.json() }
}

async function setup(t: TestContext, connect = true, alone = false, profile?: { local: string; name: string }) {
  const started = t.mock.method(identity, 'start')
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const service = started.mock.calls[0]!.result!
  const { db, clock, mail, config } = platform
  config.invitesOpenFor = 'all'
  const owner = await testSignIn(app, platform, profile ? profile.local + '@example.test' : 'owner@example.test')
  const admin = await testSignIn(app, platform, 'admin@example.test')
  const member = await testSignIn(app, platform, 'member@example.test')
  const person = await testSignIn(app, platform, address)
  const other = await testSignIn(app, platform, profile ? profile.local + '@other.test' : 'other@example.test')
  const workspace = owner.accountId
  const call = (who: TestSignIn, method: string, route: string, data?: unknown, where?: string) => app.request('/api' + route, {
    method, headers: { ...who.headers, ...(where && { 'x-legan-workspace': where }) }, ...(data !== undefined && { body: JSON.stringify(data) }),
  })
  for (const [who, name] of [[owner, 'Studio'], [other, 'Other']] as const) {
    assert.equal((await call(who, 'POST', '/auth/workspace', { name })).status, 201)
  }
  const members = membersFor(db, workspace)
  if (!alone) {
    await members.allowSeveral()
    await members.join(admin.accountId, 'Admin')
    await members.join(member.accountId, 'Member')
    await membersFor(db, other.accountId).join(admin.accountId, 'Admin')
  }
  const read = t.mock.method(service, 'requireReader', async (c: Parameters<IdentityHandle['requireReader']>[0]) => ({
    workspace: c.req.header('x-legan-workspace') === other.accountId ? other.accountId : workspace, person: await service.requireAccount(c),
  }))
  const wake = t.mock.fn(async () => {})
  if (connect) service.invitations({
    async lockWorkspace(tx, id) { await tx.query("select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))", [id]) },
    membershipWrite(by) { return by.role === 'Owner' || by.role === 'Admin' ? { kind: 'allowed' } : { kind: 'refused', as: 'forbidden' } },
    async joined() {},
    async leaving() {},
    wake,
  }, async (_tx, who) => profile?.name ?? (who.person === workspace ? 'Taylor' : 'Morgan'), async () => {})
  const send = (to = address, who = owner, role = 'Member', where = workspace) => call(who, 'POST', path, { address: to, role }, where)
  const withdraw = (id: string, who = owner) => call(who, 'DELETE', path + '/' + id, undefined, workspace)
  const received = (who = person) => call(who, 'GET', inbox)
  const answer = (id: string, accept: boolean, who = person, name: unknown = 'Alex') => call(who, 'POST', inbox + '/' + id, { accept, name })
  const list = async () => (await (await received()).json() as { invitations: { id: string }[] }).invitations
  const role = async () => (await db.tx(tx => service.membershipIn(tx, { workspace, person: person.accountId })))?.role
  return { app, config, wake, members, call, send, withdraw, received, answer, list, role, read, person, other, member, owner, admin, clock, db, mail }
}

test('invitation addresses stay closed until membership changes and names are connected', async t => {
  const { send, withdraw, received, answer, call, owner } = await setup(t, false)
  const missing = await reply(await call(owner, 'GET', '/absent'))
  missing.headers['cache-control'] = 'no-store'
  for (const response of [await send(), await withdraw('any'), await received(), await answer('any', true)]) assert.deepEqual(await reply(response), missing)
})

test('sending gives the same answer for a new address, an account, another workspace and a repeat', async t => {
  const { send, admin, mail, list } = await setup(t)
  const before = mail.sent.length
  const first = await reply(await send('new@example.test', admin))
  assert.equal(first.status, 200)
  assert.deepEqual(first.body, { status: 'sent' })
  for (const to of [' Alex@EXAMPLE.TEST ', 'other@example.test', address]) assert.deepEqual(await reply(await send(to, admin)), first)
  assert.deepEqual(await (await send('member@example.test')).json(), { status: 'member' })
  assert.equal((await list()).length, 1)
  assert.equal(mail.sent.length, before)
})

test('only Admin and Member are valid invitations and validation precedes the workspace read', async t => {
  const { send, read, member, other } = await setup(t)
  for (const role of ['Owner', 'Guest', 'admin', '']) assert.equal((await send(address, undefined, role)).status, 400)
  assert.equal(read.mock.callCount(), 0)
  assert.equal((await send(address, member)).status, 403)
  assert.equal((await send(address, other)).status, 404)
})

test('the signed-in address alone sees and answers the invitation without selecting a workspace', async t => {
  const { send, received, answer, person, other, role, read, call, owner, clock } = await setup(t)
  assert.equal((await send(address, undefined, 'Admin')).status, 200)
  const reads = read.mock.callCount()
  const res = await received()
  assert.equal(res.headers.get('cache-control'), 'no-store')
  const body = await res.json() as { invitations: { id: string }[] }
  const id = body.invitations[0]!.id
  assert.deepEqual(body, { name: null, invitations: [{ id, workspace: 'Studio', inviter: 'Taylor', role: 'Admin', ends: new Date(clock.now().getTime() + 14 * 86_400_000).toISOString() }] })
  assert.deepEqual(await (await received(other)).json(), { name: 'Morgan', invitations: [] })
  assert.deepEqual(await reply(await answer(id, true, other)), await reply(await answer('absent', true)))
  assert.equal((await call(person, 'POST', inbox + '/' + id, { accept: 'false' })).status, 400)
  assert.equal(await role(), undefined)
  assert.deepEqual(await (await answer(id, true)).json(), { status: 'accepted', workspace: { id: owner.accountId, slug: 'studio', name: 'Studio' } })
  assert.deepEqual(await reply(await answer(id, false)), await reply(await answer('absent', false)))
  assert.equal(await role(), 'Admin')
  assert.equal(read.mock.callCount(), reads)
})

test('an invitation follows the current email and a decline stays final', async t => {
  const { send, answer, list, db, person, role } = await setup(t)
  await send()
  const id = (await list())[0]!.id
  await db.query("update identity_accounts set email = 'changed@example.test' where id = $1", [person.accountId])
  assert.deepEqual(await list(), [])
  assert.equal((await answer(id, true)).status, 404)
  await db.query('update identity_accounts set email = $1 where id = $2', [address, person.accountId])
  assert.deepEqual(await (await answer(id, false)).json(), { status: 'declined' })
  assert.deepEqual(await reply(await answer(id, true)), await reply(await answer('absent', true)))
  assert.equal(await role(), undefined)
})

test('only a manager can withdraw and all unavailable invitations give the same answer', async t => {
  const { send, withdraw, answer, list, member, other, admin, clock } = await setup(t)
  await send()
  const id = (await list())[0]!.id
  assert.equal((await withdraw(id, member)).status, 403)
  assert.deepEqual(await reply(await withdraw(id, other)), await reply(await withdraw('absent')))
  assert.deepEqual(await (await withdraw(id, admin)).json(), { status: 'withdrawn' })
  const missing = await reply(await answer('absent', true))
  assert.equal(missing.status, 404)
  assert.equal(missing.headers['cache-control'], 'no-store')
  assert.deepEqual(await reply(await answer(id, true)), missing)
  assert.deepEqual(await reply(await withdraw(id)), missing)
  await send()
  const next = (await list())[0]!.id
  clock.advance(14 * 86_400_000)
  await answer('absent', true)
  await withdraw('absent')
  assert.deepEqual(await reply(await answer(next, true)), missing)
  assert.deepEqual(await reply(await withdraw(next)), missing)
})

test('thirty stored invitations per sender in an hour count across workspaces even after withdrawal', async t => {
  const { send, admin, other, withdraw, list, clock } = await setup(t)
  assert.equal((await send(address, admin)).status, 200)
  await send(address, admin)
  await send('member@example.test', admin)
  const id = (await list())[0]!.id
  clock.advance(10_000)
  for (let i = 0; i < 28; i++) assert.equal((await send('p' + i + '@example.test', admin)).status, 200)
  const pair = await Promise.all([send('one@example.test', admin), send('two@example.test', admin, 'Member', other.accountId)])
  assert.deepEqual(pair.map(r => r.status).toSorted(), [200, 429])
  assert.equal((await withdraw(id, admin)).status, 200)
  const limited = await reply(await send(address, admin))
  assert.equal(limited.status, 429)
  assert.equal(limited.headers['retry-after'], '3590')
  assert.deepEqual(await reply(await send('member@example.test', admin)), limited)
  assert.equal((await send('owner-send@example.test')).status, 200)
  clock.advance(3_590_000)
  assert.equal((await send(address, admin)).status, 200)
})

test('invitation refusals explain who can see and manage invitations', async t => {
  const { call, member, send, withdraw } = await setup(t)
  const list = await reply(await call(member, 'GET', path))
  assert.equal(list.status, 403)
  assert.deepEqual(list.body, { error: { code: 'forbidden', message: 'Only the owner and admins can see invitations.' } })
  for (const res of [await send(address, member), await withdraw('any', member)]) {
    assert.equal(res.status, 403)
    assert.deepEqual(await res.json(), { error: { code: 'forbidden', message: 'Only the owner and admins can manage invitations.' } })
  }
})

test('the invitation limit rounds up to whole minutes and keeps retry times in seconds', async t => {
  const { send, clock } = await setup(t)
  for (let i = 0; i < 30; i++) assert.equal((await send('person' + i + '@example.test')).status, 200)
  let remaining = 3600
  for (const [seconds, words] of [[3600, '60 minutes'], [61, '2 minutes'], [60, '1 minute'], [59, '59 seconds'], [1, '1 second']] as const) {
    clock.advance((remaining - seconds) * 1000)
    remaining = seconds
    const response = await send()
    assert.equal(response.status, 429)
    assert.equal(response.headers.get('retry-after'), String(seconds))
    assert.deepEqual(await response.json(), { error: { code: 'auth_rate_limited', message: `Too many invitations. Try again in ${words}.`, retryAfter: seconds } })
  }
})

test('only managers in an open workspace get the invitation field in their session', async t => {
  const { call, owner, admin, member, config, other } = await setup(t)
  const session = async (who: TestSignIn) => (await call(who, 'GET', '/auth/session', undefined, owner.accountId)).text()
  for (const who of [owner, admin, member]) {
    config.invitesOpenFor = new Set()
    const closed = await session(who)
    assert.equal('invites' in JSON.parse(closed), false)
    config.invitesOpenFor = new Set([other.accountId])
    assert.equal(await session(who), closed)
    config.invitesOpenFor = new Set([owner.accountId])
    assert.deepEqual(JSON.parse(await session(who)), { ...JSON.parse(closed), ...(who !== member && { invites: true }) })
  }
})

test('a closed workspace keeps pending invitations for managers only', async t => {
  const { send, list, config, other, owner, call, received, answer, withdraw } = await setup(t)
  await send()
  const id = (await list())[0]!.id
  const before = await reply(await call(owner, 'GET', path))
  const missing = await reply(await answer('absent', true))
  config.invitesOpenFor = new Set([other.accountId])
  assert.deepEqual(await list(), [])
  for (const accept of [true, false]) assert.deepEqual(await reply(await answer(id, accept)), missing)
  assert.deepEqual(await reply(await send()), missing)
  config.invitesOpenFor = new Set()
  for (const response of [await send(), await received(), await answer(id, true)]) assert.deepEqual(await reply(response), missing)
  assert.deepEqual(await reply(await call(owner, 'GET', path)), before)
  assert.deepEqual(await (await withdraw(id)).json(), { status: 'withdrawn' })
})

test('a person can join a newly migrated workspace only while that workspace allows invitations', async t => {
  const { call, owner, list, config, role, answer } = await setup(t, true, true)
  const res = await call(owner, 'POST', path, { address, role: 'Member', name: 'Taylor' }, owner.accountId)
  assert.deepEqual([res.status, await res.json()], [200, { status: 'sent' }])
  const id = (await list())[0]!.id
  config.invitesOpenFor = new Set()
  assert.equal((await answer(id, true)).status, 404)
  assert.equal(await role(), undefined)
  config.invitesOpenFor = 'all'
  assert.equal((await answer(id, true)).status, 200)
  assert.equal(await role(), 'Member')
})

test('accepting requires a visible name of up to 64 characters without an address', async t => {
  const { send, call, list, person, role } = await setup(t)
  assert.deepEqual(await (await send('invalid')).json(), { status: 'invalid' })
  await send()
  const id = (await list())[0]!.id
  for (const name of [undefined, null, 42, '', '   ', '\u200b', 'Alex@', address, 'x'.repeat(65)]) {
    const res = await call(person, 'POST', inbox + '/' + id, { accept: true, name })
    assert.equal(res.status, 400)
    assert.equal((await res.json() as { error: { code: string } }).error.code, 'invalid_name')
    assert.equal(await role(), undefined)
  }
  assert.equal((await call(person, 'POST', inbox + '/' + id, { accept: true, name: 'x'.repeat(64) })).status, 200)
})

const refusedName = async (response: Response) => {
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { error: { code: 'invalid_name', message: 'Enter a name of 1 to 64 characters without @ or text direction controls.' } })
}

test('a hidden direction control in a name is refused for the Owner and the person joining', async t => {
  const { members, call, list, person, owner, role } = await setup(t, true, true)
  await members.allowSeveral()
  const invite = (name: string) => call(owner, 'POST', path, { address, role: 'Member', name }, owner.accountId)
  const names = ['\u061c', '\u200e', '\u200f', '\u202a', '\u202c', '\u202e', '\u2066', '\u2069'].flatMap(control => [control + 'Alex', 'Al' + control + 'ex'])
  for (const name of names) await refusedName(await invite(name))
  assert.deepEqual(await list(), [])
  assert.equal((await invite('\u05d8\u05dc \u05dc\u05d5\u05d9')).status, 200)
  const id = (await list())[0]!.id
  for (const name of names) await refusedName(await call(person, 'POST', inbox + '/' + id, { accept: true, name }))
  assert.equal(await role(), undefined)
  assert.equal((await call(person, 'POST', inbox + '/' + id, { accept: true, name: '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645' })).status, 200)
})

test('a former inviter and an unknown invitation give the same answer', async t => {
  const { send, admin, members, list, answer } = await setup(t)
  await send(address, admin)
  const id = (await list())[0]!.id
  await members.setRole(admin.accountId, 'Member')
  assert.deepEqual(await list(), [])
  assert.deepEqual(await reply(await answer(id, true)), await reply(await answer('absent', true)))
})

test('a sole owner with invitations closed gets Factory in their session', async t => {
  const { app, owner, config } = await setup(t, true, true)
  config.invitesOpenFor = new Set()
  const { accountId, headers } = owner
  const expected = `{"account":{"id":"${accountId}","email":"owner@example.test"},"workspace":{"slug":"studio","name":"Studio"},"factory":true}`
  for (const page of [false, true]) {
    const response = await app.request('/api/auth/session', { headers: { ...headers, ...(page && { 'x-legan-page-session': 'open' }) } })
    assert.equal(await response.text(), page ? expected.slice(0, -1) + ',"alone":true}' : expected)
  }
})

test('only the page session signals an invitation the person can open now', async t => {
  const { app, person, owner, other, send, list, answer, withdraw, config, db, members, admin, clock } = await setup(t)
  const session = async (page = true) => {
    const response = await app.request('/api/auth/session', { headers: {
      ...person.headers, 'x-legan-workspace': person.accountId, ...(page && { 'x-legan-page-session': 'open' }),
    } })
    assert.equal(response.status, 200)
    return await response.json() as Record<string, unknown>
  }
  const before = await session()
  assert.ok(!('invited' in before))
  await send()
  const first = (await list())[0]!.id
  config.invitesOpenFor = new Set()
  const queries = t.mock.method(db, 'query')
  const transactions = t.mock.method(db, 'tx')
  assert.deepEqual(await session(), before)
  assert.equal(queries.mock.callCount(), 1)
  assert.equal(transactions.mock.callCount(), 0)
  assert.equal(queries.mock.calls[0]?.arguments[0], `select a.id, a.email, m.role, m.factory, w.slug, w.name, ($2::text is null and exists (
  select 1 from identity_members other where other.person_id = a.id and other.account_id <> a.id
)) as elsewhere, s.expires_at, s.extended_at, coalesce(s.signed_in_at, s.created_at) as signed_in_at, s.signed_in_origin, s.family_mark, (w.account_id is null or (m.role = 'Owner' and m.person_id = m.account_id
  and exists (select 1 from identity_workspaces w where w.account_id = m.account_id and w.shared_at is null)
  and not exists (select 1 from identity_members other where other.account_id = m.account_id and other.person_id <> m.person_id))) as alone
         from identity_sessions s
         join identity_accounts a on a.id = s.account_id
         left join identity_workspaces w on w.account_id = coalesce($2::text, a.id)
  left join identity_members m on m.account_id = w.account_id and m.person_id = a.id
         where s.token_hash = $1 and s.expires_at > $3`)
  const compare = async (expected: boolean) => {
    queries.mock.resetCalls()
    transactions.mock.resetCalls()
    const current = await session()
    assert.equal(queries.mock.callCount(), 1)
    assert.equal(transactions.mock.callCount(), 0)
    const received = await list()
    assert.equal(received.length > 0, expected)
    assert.deepEqual(current, received.length ? { ...before, invited: true } : before)
  }
  config.invitesOpenFor = new Set([other.accountId])
  await compare(false)
  config.invitesOpenFor = new Set([owner.accountId])
  assert.ok(!('invited' in await session(false)))
  await compare(true)
  await withdraw(first)
  await compare(false)
  config.invitesOpenFor = 'all'
  await send(address, admin)
  await compare(true)
  await members.setRole(admin.accountId, 'Member')
  await compare(false)
  clock.advance(14 * 86_400_000)
  await members.setRole(admin.accountId, 'Admin')
  await session()
  await compare(false)
  for (const accept of [false, true]) {
    await send()
    await compare(true)
    assert.equal((await answer((await list())[0]!.id, accept)).status, 200)
    await compare(false)
  }
})

const invitationNames = [
  ['rene.fox', 'Rene.fox', null],
  ['rene.fox', 'Rene Fox', null],
  ['alex2.jo-smith_7', 'Alex2.jo-smith_7', null],
  ['alex2.jo-smith_7', 'ALEX2 Jo Smith 7', null],
  ['alex2.jo-smith_7', 'Alex2.Jones', 'Alex2.Jones'],
  ['alex2.jo-smith_7', 'Alex Jo-Smith', 'Alex Jo-Smith'],
] as const

for (const [local, name, shown] of invitationNames) {
  test(`both invitation lists display the chosen name or null for ${name}`, async t => {
    const { send, received, call, owner, other, answer } = await setup(t, true, false, { local, name })
    assert.equal((await send(local + '@other.test')).status, 200)
    const inboxBody = await (await received(other)).json() as { name: string | null; invitations: { id: string; inviter: string | null }[] }
    assert.equal(inboxBody.name, shown)
    assert.deepEqual(inboxBody.invitations.map(one => one.inviter), [shown])
    const managed = await (await call(owner, 'GET', path, undefined, owner.accountId)).json() as { invitations: { inviter: string | null }[] }
    assert.deepEqual(managed.invitations.map(one => one.inviter), [shown])
    assert.equal((await answer(inboxBody.invitations[0]!.id, true, other, name)).status, 200)
  })
}

test('a busy membership leaves the invitation open for a fresh acceptance', async t => {
  const { db, owner, send, answer, list, role, members } = await setup(t)
  await send()
  const id = (await list())[0]!.id
  const before = await members.revisions()
  await db.tx(async tx => {
    await tx.query('select 1 from identity_members where account_id = $1 for update', [owner.accountId])
    const response = await answer(id, true)
    assert.equal(response.status, 503)
    assert.equal((await response.json() as { error: { code: string } }).error.code, 'membership_busy')
  })
  assert.deepEqual(await members.revisions(), before)
  assert.equal(await role(), undefined)
  assert.equal((await list())[0]?.id, id)
  assert.equal((await answer(id, true)).status, 200)
  assert.equal(await role(), 'Member')
})

test('a departure blocks fresh acceptance until timeout but a retry and repeat use the same invitation', async t => {
  const { db, owner, person, send, answer, list, role, members, wake } = await setup(t)
  await send()
  const id = (await list())[0]!.id
  const before = await members.revisions()
  await db.tx(async tx => {
    await lockDeparture(tx, owner.accountId, person.accountId)
    const response = await answer(id, true)
    assert.equal(response.status, 503)
    assert.equal((await response.json() as { error: { code: string } }).error.code, 'membership_busy')
  })
  assert.deepEqual(await members.revisions(), before)
  assert.equal(await role(), undefined)
  assert.equal((await list())[0]?.id, id)
  const accepted = await reply(await answer(id, true))
  assert.equal(accepted.status, 200)
  assert.equal(await role(), 'Member')
  await db.tx(async tx => {
    await lockDeparture(tx, owner.accountId, person.accountId)
    assert.deepEqual(await reply(await answer(id, true)), accepted)
  })
  assert.equal(wake.mock.callCount(), 1)
})

test('declining an invitation does not wait for the departure lock', async t => {
  const { db, owner, person, send, answer, list, role } = await setup(t)
  await send()
  const id = (await list())[0]!.id
  await db.tx(async tx => {
    await lockDeparture(tx, owner.accountId, person.accountId)
    assert.deepEqual(await (await answer(id, false)).json(), { status: 'declined' })
  })
  assert.deepEqual(await list(), [])
  assert.equal(await role(), undefined)
})

const conflict = async () => { throw Object.assign(new Error('conflict'), { code: '40P01' }) }

test('acceptance retries the whole transaction at most three times on a lock conflict', async t => {
  const { send, answer, list, role, members, wake } = await setup(t)
  await send()
  const id = (await list())[0]!.id
  const before = await members.revisions()
  wake.mock.mockImplementation(conflict)
  assert.equal((await answer(id, true)).status, 503)
  assert.equal(wake.mock.callCount(), 3)
  assert.deepEqual(await members.revisions(), before)
  assert.equal(await role(), undefined)
  assert.equal((await list())[0]?.id, id)
  wake.mock.restore()
  wake.mock.mockImplementationOnce(conflict)
  assert.equal((await answer(id, true)).status, 200)
  assert.equal(wake.mock.callCount(), 5)
  assert.equal(await role(), 'Member')
})
