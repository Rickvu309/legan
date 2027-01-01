import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { countAccount, eraseAccount, testApp, waitFor } from '../../platform/testing/index.ts'
import { identity, testSignIn, type IdentityHandle } from './index.ts'
import { membersFor } from './testing/members.ts'

const DAY = 86_400_000
const address = 'alex@example.test'

async function studio(t: TestContext) {
  const started = t.mock.method(identity, 'start')
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const { db, clock } = platform
  platform.config.invitesOpenFor = 'all'
  const service = started.mock.calls[0]?.result
  assert.ok(service)
  const owner = await testSignIn(app, platform)
  const { accountId: workspace } = owner
  const { accountId: person } = await testSignIn(app, platform, address)
  const administrator = await testSignIn(app, platform, 'admin@example.test')
  const admin = administrator.accountId
  const { accountId: outsider } = await testSignIn(app, platform, 'else@example.test')
  const made = await app.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(made.status, 201)
  const members = membersFor(db, workspace)
  await members.allowSeveral()
  await members.join(admin, 'Admin')
  const effects: Parameters<IdentityHandle['memberships']>[0] = {
    async lockWorkspace(tx, id) { await tx.query("select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))", [id]) },
    membershipWrite(by) { return by.role === 'Owner' || by.role === 'Admin' ? { kind: 'allowed' } : { kind: 'refused', as: 'forbidden' } },
    async joined() {},
    async leaving() {},
    async wake() {},
  }
  const changes = service.memberships(effects)
  const invite = service.invitations(effects, async (_tx, who) => who.person === workspace ? 'Taylor' : 'Morgan', async () => {})
  const actor = { workspace, person: workspace }
  const reader = (id: AccountId) => ({ workspace, person: id })
  const send = (to = address, by = workspace, role: 'Member' | 'Admin' = 'Member') => invite.send(reader(by), to, role)
  const rows = () => db.query('select * from identity_invitations order by id').then(answer => answer.rows)
  const first = async () => {
    const [one] = (await invite.forPerson(person)).invitations
    assert.ok(one)
    return one.id
  }
  const answer = async (id: string, yes = true, by = person) => {
    const result = await invite.respond(by, id, yes, 'Alex')
    return typeof result === 'string' ? result : result.status
  }
  const erase = async (id: AccountId) => {
    const run = () => eraseAccount(platform, [service], id, { settleMs: 0, stopMs: 0 })
    await run()
    await run()
    assert.deepEqual(await countAccount(platform, [service], id), { rows: {}, rawMails: 0 })
  }
  const list = (asAdmin = false) => app.request('/api/members/invitations', { headers: { ...(asAdmin ? administrator : owner).headers, 'x-legan-workspace': workspace } })
  return { list, db, clock, service, members, actor, reader, changes, invite, send, rows, first, answer, erase, workspace, person, admin, outsider, platform }
}

test('only the invited address sees the names and role and may accept', async t => {
  const { send, invite, answer, person, outsider, first, db, service, reader, platform } = await studio(t)
  const sent = platform.mail.sent.length
  assert.equal(await send('  Alex@EXAMPLE.TEST  '), 'sent')
  assert.equal(platform.mail.sent.length, sent)
  const id = await first()
  assert.deepEqual((await invite.forPerson(person)).invitations, [{ id, workspace: 'Studio', inviter: 'Taylor', role: 'Member', ends: new Date(platform.clock.now().getTime() + 14 * DAY).toISOString() }])
  assert.deepEqual((await invite.forPerson(outsider)).invitations, [])
  assert.equal(await answer(id, true, outsider), 'missing')
  assert.equal(await db.tx(tx => service.membershipIn(tx, reader(person))), null)
  assert.equal(await answer(id), 'accepted')
  assert.equal((await db.tx(tx => service.membershipIn(tx, reader(person))))?.role, 'Member')
  assert.deepEqual((await invite.forPerson(person)).invitations, [])
})

test('sending reveals no account or other membership and only the Owner exports invitations', async t => {
  const { send, invite, actor, reader, admin, person, outsider, db } = await studio(t)
  await db.query("insert into identity_workspaces (account_id, slug, name, created_at, updated_at) values ($1,'other','Other',now(),now())", [outsider])
  await membersFor(db, outsider).join(outsider, 'Owner')
  for (const to of [address, 'else@example.test', 'unknown@example.test']) assert.equal(await send(to, admin), 'sent')
  assert.equal(await send('another@example.test', person), 'forbidden')
  assert.equal((await invite.exportFor(actor)).length, 3)
  for (const id of [admin, person]) assert.deepEqual(await invite.exportFor(reader(id)), [])
})

test('two senders leave one open invitation and cannot exceed fifty', async t => {
  const { send, admin, invite, actor, rows } = await studio(t)
  const open = async () => (await invite.openInvitations(actor)).length
  await Promise.all([send(), send(address.toUpperCase(), admin)])
  assert.deepEqual((await rows()).map(row => row['state']).toSorted(), ['open', 'withdrawn'])
  for (let i = 1; i < 49; i++) assert.equal(await send(`p${i}@example.test`), 'sent')
  assert.equal(await open(), 49)
  assert.deepEqual((await Promise.all([send('x@example.test'), send('y@example.test', admin)])).toSorted(), ['full', 'sent'])
  assert.equal(await open(), 50)
  for (const by of [admin, actor.person]) assert.equal(await send('p1@example.test', by), 'sent')
  assert.equal(await open(), 50)
})

for (const withdraw of [true, false]) {
  test(withdraw ? 'withdrawal and acceptance settle an invitation once' : 'two different answers settle an invitation once', async t => {
    const { send, first, invite, actor, answer, rows, db, service, reader, person } = await studio(t)
    await send()
    const id = await first()
    const [one, two] = await Promise.all([answer(id), withdraw ? invite.withdraw(actor, id) : answer(id, false)])
    assert.deepEqual([one, two], one === 'accepted' ? ['accepted', 'missing'] : ['missing', withdraw ? 'withdrawn' : 'declined'])
    assert.equal(!!await db.tx(tx => service.membershipIn(tx, reader(person))), one === 'accepted')
    assert.ok((await rows())[0]?.['ended_at'])
  })
}

test('an invitation expires after fourteen days and its end is the deadline', async t => {
  const { send, first, answer, rows, clock, invite } = await studio(t)
  await send()
  const id = await first()
  const deadline = clock.now().getTime() + 14 * DAY
  clock.advance(15 * DAY)
  assert.equal(await answer(id), 'missing')
  assert.equal(await invite.expire(), 1)
  assert.deepEqual((await rows())[0]?.['ended_at'], new Date(deadline))
  assert.equal(await send(), 'sent')
})

test('losing the right to invite ends open invitations in the same transaction', async t => {
  for (const leave of [false, true]) {
    const { send, first, answer, changes, admin, db, actor } = await studio(t)
    await send(address, admin, 'Admin')
    const id = await first()
    await db.tx(async tx => {
      const result = leave ? await changes.leave(tx, actor, admin) : await changes.setMembership(tx, actor, admin, { role: 'Member' })
      assert.equal(result.kind, 'allowed')
      assert.equal((await tx.query('select 1 from identity_invitations where ended_at is null')).rowCount, 0)
    })
    assert.equal(await answer(id), 'missing')
  }
})

test('accepting rechecks the inviter even when the invitation is still open', async t => {
  const { send, admin, first, members, answer } = await studio(t)
  await send(address, admin)
  const id = await first()
  await members.setRole(admin, 'Member')
  assert.equal(await answer(id), 'missing')
})

test('an erase lock makes sending and accepting return promptly without a change', async t => {
  const { send, first, answer, admin, workspace, db, rows, person } = await studio(t)
  await send()
  const id = await first()
  const before = await rows()
  for (const held of [workspace, person, admin]) {
    await db.tx(async tx => {
      await tx.query("select pg_advisory_xact_lock(hashtextextended('identity:erasing:' || $1, 0))", [held])
      if (held !== admin) assert.equal(await waitFor('accept', answer(id), { timeoutMs: 1500 }), 'missing')
      if (held !== person) assert.equal(await waitFor('send', send('second@example.test', admin), { timeoutMs: 1500 }), 'missing')
    })
  }
  assert.deepEqual(await rows(), before)
})

test('a withdrawal can finish before erasure takes the membership locks', async t => {
  const { send, admin, first, db, service, actor, invite, rows, platform } = await studio(t)
  await send(address, admin)
  const id = await first()
  service.departures({
    async beforeMembers() {
      const available = await db.query('select 1 from identity_invitations where id = $1 for update skip locked', [id])
      assert.equal(available.rowCount, 1)
      assert.equal(await invite.withdraw(actor, id), 'withdrawn')
    },
  })
  const result = await eraseAccount(platform, [service], admin, { settleMs: 0, stopMs: 0 })
  assert.deepEqual((await rows()).map(row => [row['state'], row['inviter']]), [['withdrawn', null]])
  assert.equal(result.rows['identity_members'], 1)
  assert.equal(result.rows['identity_invitations'], undefined)
  assert.deepEqual(result.emptied, { identity_invitations: 1 })
})

test('erasing the inviter removes open invitations and clears only their id on ended ones', async t => {
  const { send, admin, first, answer, erase, rows } = await studio(t)
  await send(address, admin)
  await answer(await first(), false)
  await send('other@example.test', admin)
  await send('kept@example.test')
  const before = await rows()
  await erase(admin)
  assert.deepEqual(await rows(), before.filter(row => row['email'] !== 'other@example.test').map(row => row['email'] === address ? { ...row, inviter: null } : row))
})

test('at the deadline erasing the inviter preserves expired history even before the expiry job runs', async t => {
  const { send, admin, clock, service, platform, rows, erase } = await studio(t)
  await send(address, admin)
  await send('untouched@example.test')
  const before = await rows()
  clock.advance(14 * DAY)
  const found = await countAccount(platform, [service], admin)
  assert.equal(found.rows['identity_invitations'], undefined)
  assert.deepEqual(found.emptied, { identity_invitations: 1 })
  assert.deepEqual(await rows(), before)
  await erase(admin)
  assert.deepEqual(await rows(), before.map(row => row['inviter'] === admin ? { ...row, state: 'expired', ended_at: row['expires_at'], inviter: null } : row))
})

test('erasing the invited account removes open and ended invitations for its address', async t => {
  const { send, first, answer, person, erase, rows } = await studio(t)
  await send()
  await answer(await first(), false)
  await send()
  await send('other@example.test')
  const before = await rows()
  await erase(person)
  assert.deepEqual(await rows(), before.filter(row => row['email'] !== address))
})

test('erasing a workspace removes all its invitations', async t => {
  const { send, first, answer, workspace, erase, rows, admin, members } = await studio(t)
  await send()
  await answer(await first(), false)
  await send()
  await members.leave(admin)
  await erase(workspace)
  assert.deepEqual(await rows(), [])
})

test('only ended invitations older than thirty days leave in a small batch', async t => {
  const { send, first, answer, clock, rows, invite } = await studio(t)
  await send()
  await answer(await first(), false)
  clock.advance(30 * DAY)
  assert.equal(await invite.prune(), 0)
  await send('open@example.test')
  clock.advance(1)
  assert.equal(await invite.prune(), 1)
  assert.deepEqual((await rows()).map(row => row['email']), ['open@example.test'])
})

test('a Member cannot withdraw and another workspace cannot see the invitation', async t => {
  const { send, first, members, outsider, invite, reader, rows, db, admin } = await studio(t)
  await db.query("insert into identity_workspaces (account_id, slug, name, created_at, updated_at) values ($1,'other','Other',now(),now())", [outsider])
  await membersFor(db, outsider).join(outsider, 'Owner')
  await members.setRole(admin, 'Member')
  await send()
  const id = await first()
  const before = await rows()
  assert.equal(await invite.withdraw(reader(admin), id), 'forbidden')
  assert.equal(await invite.withdraw(reader(outsider), id), 'missing')
  assert.equal(await invite.withdraw({ workspace: outsider, person: outsider }, id), 'missing')
  assert.deepEqual(await rows(), before)
})

test('accepting after joining another way closes the invitation and preserves the current role', async t => {
  const { send, workspace, first, answer, members, person, db, service, reader, rows } = await studio(t)
  await send(address, workspace, 'Admin')
  const id = await first()
  await members.join(person, 'Member')
  assert.equal(await answer(id), 'accepted')
  assert.equal((await db.tx(tx => service.membershipIn(tx, reader(person))))?.role, 'Member')
  assert.ok((await rows())[0]?.['ended_at'])
})

test('sending to a current member reports membership without storing an invitation', async t => {
  const { send, rows } = await studio(t)
  assert.equal(await send('Admin@example.test'), 'member')
  assert.deepEqual(await rows(), [])
})

test('an erased inviter stays unnamed in the export and is never replaced by the Owner', async t => {
  const { send, first, answer, admin, actor, invite, erase, person } = await studio(t)
  await send(address, admin)
  await answer(await first(), false)
  await erase(admin)
  const exported = await invite.exportFor(actor)
  assert.equal(exported.length, 1)
  assert.equal(exported[0]?.inviter, null)
  assert.doesNotMatch(JSON.stringify(exported), /Taylor/)
  assert.deepEqual((await invite.forPerson(person)).invitations, [])
})

test('an untouched invitation expires out of the limit and its address can be invited again', async t => {
  const { send, first, clock, invite, person } = await studio(t)
  await send()
  const id = await first()
  for (let i = 1; i < 50; i++) await send(`p${i}@example.test`)
  clock.advance(14 * DAY)
  assert.deepEqual((await invite.forPerson(person)).invitations, [])
  assert.equal(await send('new@example.test'), 'sent')
  assert.equal(await send(), 'sent')
  assert.notEqual(await first(), id)
})

test('an untouched invitation is removed thirty days after its deadline without an expiry pass', async t => {
  const { send, clock, rows, invite } = await studio(t)
  await send()
  clock.advance(44 * DAY)
  assert.equal(await invite.prune(), 0)
  clock.advance(1)
  assert.equal(await invite.prune(), 1)
  assert.deepEqual(await rows(), [])
})

for (const role of ['Owner', 'Guest'] as const) {
  test(`an invitation cannot give the role ${role} even from an older row`, async t => {
    const { db, invite, actor, send, first, answer, rows, service, reader, person } = await studio(t)
    assert.equal(await invite.send(actor, address, role), 'forbidden')
    assert.deepEqual(await rows(), [])
    await send()
    const id = await first()
    await db.query('alter table identity_invitations drop constraint identity_invitations_role_check')
    await db.query('update identity_invitations set role = $1 where id = $2', [role, id])
    assert.equal(await answer(id), 'missing')
    assert.equal(await db.tx(tx => service.membershipIn(tx, reader(person))), null)
  })
}

test('the Owner and an Admin can list current invitations and a Member cannot', async t => {
  const { list, send, first, answer, clock, admin, members, service, workspace } = await studio(t)
  await send('expired@example.test')
  clock.advance(14 * DAY)
  await send()
  await answer(await first(), false)
  await send(address, admin)
  const id = await first()
  const sent = clock.now()
  const expected = { invitations: [{ id, address, role: 'Member', inviter: 'Morgan', sent: sent.toISOString(), ends: new Date(sent.getTime() + 14 * DAY).toISOString() }] }
  t.mock.method(service, 'requireReader', async (c: Parameters<IdentityHandle['requireReader']>[0]) => ({ workspace, person: await service.requireAccount(c) }))
  for (const asAdmin of [false, true]) {
    const response = await list(asAdmin)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), expected)
  }
  await members.setRole(admin, 'Member')
  assert.equal((await list(true)).status, 403)
})

test('regaining the right to invite never reopens a revoked invitation', async t => {
  const { send, first, changes, db, actor, admin, answer } = await studio(t)
  await send(address, admin)
  const id = await first()
  for (const role of ['Member', 'Admin'] as const) await db.tx(tx => changes.setMembership(tx, actor, admin, { role }))
  assert.equal(await answer(id), 'missing')
})

test('answering requires the address the account has today', async t => {
  const { send, first, answer, db, invite, person } = await studio(t)
  await send()
  const id = await first()
  await db.query("update identity_accounts set email = 'changed@example.test' where id = $1", [person])
  assert.deepEqual((await invite.forPerson(person)).invitations, [])
  assert.equal(await answer(id), 'missing')
})

test('sending uses the same statements for a new address and an existing account', async t => {
  const { send, db } = await studio(t)
  const run = db.tx.bind(db)
  const statements: string[] = []
  db.tx = (work, limits) => run(tx => work({
    ...tx,
    query(sql, parameters) {
      statements.push(sql)
      return tx.query(sql, parameters)
    },
  }), limits)
  assert.equal(await send('new@example.test'), 'sent')
  const first = statements.splice(0)
  assert.ok(first.some(sql => sql.includes('insert into identity_invitations')))
  assert.equal(await send(), 'sent')
  assert.deepEqual(statements, first)
})

test('fifty open invitations fill a workspace independently of members and other workspaces', async t => {
  const { send, first, actor, invite, outsider, db } = await studio(t)
  await db.query("insert into identity_workspaces (account_id, slug, name, created_at, updated_at) values ($1,'other','Other',now(),now())", [outsider])
  await membersFor(db, outsider).join(outsider, 'Owner')
  assert.equal(await send(), 'sent')
  const id = await first()
  for (let i = 1; i < 50; i++) assert.equal(await send('p' + i + '@example.test'), 'sent')
  assert.equal(await send('more@example.test'), 'full')
  assert.equal(await invite.send({ workspace: outsider, person: outsider }, address, 'Member', undefined, 'Taylor'), 'sent')
  assert.equal(await invite.withdraw(actor, id), 'withdrawn')
  assert.equal(await send('more@example.test'), 'sent')
})

for (const [from, to] of [['Admin', 'Member'], ['Member', 'Admin']] as const) {
  test(`only an authorized sender replaces an invitation from ${from} to ${to}`, async t => {
    const { send, first, rows, admin, clock, invite, actor, person, answer, db, service, reader, members, outsider, platform } = await studio(t)
    assert.equal(await send(address, actor.person, from), 'sent')
    const old = await first()
    const before = await rows()
    clock.advance(60_000)
    assert.equal(await send(address, outsider, to), 'forbidden')
    await members.join(outsider, 'Guest')
    assert.equal(await send(address, outsider, to), 'forbidden')
    await members.setRole(outsider, 'Member')
    assert.equal(await send(address, outsider, to), 'forbidden')
    platform.config.invitesOpenFor = new Set()
    assert.equal(await send(address, admin, to), 'missing')
    assert.deepEqual(await rows(), before)
    platform.config.invitesOpenFor = 'all'
    const now = clock.now()
    const ends = new Date(now.getTime() + 14 * DAY)
    assert.equal(await send(address.toUpperCase(), admin, to), 'sent')
    const id = await first()
    assert.notEqual(id, old)
    const after = await rows()
    assert.deepEqual(after.find(row => row['id'] === old), { ...before[0], state: 'withdrawn', ended_at: now })
    assert.deepEqual(after.filter(row => row['id'] !== old), [{ ...before[0], id, inviter: admin, role: to, sent_at: now, expires_at: ends }])
    assert.deepEqual(await invite.openInvitations(actor), [{ id, address, role: to, inviter: 'Morgan', sent: now.toISOString(), ends: ends.toISOString() }])
    assert.deepEqual((await invite.forPerson(person)).invitations, [{ id, workspace: 'Studio', role: to, inviter: 'Morgan', ends: ends.toISOString() }])
    for (const yes of [true, false]) assert.equal(await answer(old, yes), 'missing')
    assert.equal(await invite.withdraw(actor, old), 'missing')
    assert.deepEqual(await rows(), after)
    assert.equal(await answer(id), 'accepted')
    assert.equal((await db.tx(tx => service.membershipIn(tx, reader(person))))?.role, to)
  })
}

test('the same sender and role keep one invitation and its deadline', async t => {
  const { send, rows, clock } = await studio(t)
  await send()
  const before = await rows()
  clock.advance(14 * DAY - 1)
  assert.equal(await send(address.toUpperCase()), 'sent')
  assert.deepEqual(await rows(), before)
})

test('the same role from another sender belongs to that sender', async t => {
  const { send, first, admin, invite, actor, changes, db, answer } = await studio(t)
  await send(address, admin)
  const old = await first()
  await send()
  const id = await first()
  assert.notEqual(id, old)
  assert.deepEqual((await invite.openInvitations(actor)).map(one => one.inviter), ['Taylor'])
  await db.tx(tx => changes.setMembership(tx, actor, admin, { role: 'Member' }))
  assert.equal(await answer(old), 'missing')
  assert.equal(await answer(id), 'accepted')
})

test('an invitation leaves with the sender who chose its role', async t => {
  const { send, first, admin, invite, actor, changes, db, answer, person } = await studio(t)
  await send()
  await send(address, admin, 'Admin')
  const id = await first()
  await db.tx(tx => changes.setMembership(tx, actor, admin, { role: 'Member' }))
  assert.deepEqual((await invite.forPerson(person)).invitations, [])
  assert.deepEqual(await invite.openInvitations(actor), [])
  assert.equal(await answer(id), 'missing')
})

test('replacing and accepting at once give the role of the accepted invitation or none', async t => {
  const { send, first, actor, answer, rows, db, service, reader, person, changes } = await studio(t)
  for (let i = 0; i < 12; i++) {
    await send(address, actor.person, 'Admin')
    const id = await first()
    const works = [() => answer(id), () => send()]
    const results = await Promise.all((i % 2 ? works : works.toReversed()).map(work => work()))
    const [accepted, sent] = i % 2 ? results : results.toReversed()
    assert.deepEqual([accepted, sent], accepted === 'accepted' ? ['accepted', 'member'] : ['missing', 'sent'])
    const role = (await db.tx(tx => service.membershipIn(tx, reader(person))))?.role
    assert.equal(role, accepted === 'accepted' ? 'Admin' : undefined)
    assert.equal((await rows()).find(row => row['id'] === id)?.['state'], accepted === 'accepted' ? 'accepted' : 'withdrawn')
    if (role) await db.tx(tx => changes.leave(tx, actor, person))
    else assert.equal(await answer(await first(), false), 'declined')
  }
})

test('both lists drop an invitation at its deadline before any cleanup', async t => {
  const { send, clock, invite, actor, person, rows } = await studio(t)
  await send()
  const before = await rows()
  clock.advance(14 * DAY - 1)
  for (const count of [1, 0]) {
    assert.equal((await invite.openInvitations(actor)).length, count)
    assert.equal((await invite.forPerson(person)).invitations.length, count)
    clock.advance(1)
  }
  assert.deepEqual(await rows(), before)
})

test('the automatic name check reads only the given account through the supplied transaction', async t => {
  const { db, service, person, admin } = await studio(t)
  await db.tx(async tx => {
    const read = t.mock.method(tx, 'query')
    assert.equal(await service.hasAutomaticName(tx, person, 'A-LEX'), true)
    assert.equal(await service.hasAutomaticName(tx, admin, 'Alex'), false)
    assert.equal(await service.hasAutomaticName(tx, person, 'Alex Lee'), false)
    assert.equal(await service.hasAutomaticName(tx, 'unknown' as AccountId, 'Me'), false)
    assert.equal(read.mock.callCount(), 4)
  })
})
