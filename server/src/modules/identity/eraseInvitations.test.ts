import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, newId, startModules } from '../../platform/index.ts'
import { countAccount, eraseAccount, NO_MIGRATIONS, rehearseAccount, testApp, testPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'
import { membersFor } from './testing/members.ts'

test('an Owner erase blocks accepting and sending before sign-out, through interruption and on retry', async t => {
  const started = t.mock.method(identity, 'start')
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  platform.config.invitesOpenFor = 'all'
  const service = started.mock.calls[0]?.result
  assert.ok(service)
  const owner = await testSignIn(app, platform)
  const workspace = owner.accountId
  const address = 'late@example.test'
  const { accountId: person } = await testSignIn(app, platform, address)
  const made = await app.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(made.status, 201)
  const members = membersFor(platform.db, workspace)
  await members.allowSeveral()
  const invite = service.invitations({
    async lockWorkspace() {},
    membershipWrite: () => ({ kind: 'allowed' }),
    async joined() {},
    async leaving() {},
    async wake() {},
  }, async () => 'Taylor', async () => {})
  const send = (to: string) => invite.send({ workspace, person: workspace }, to, 'Member', undefined, 'Taylor')
  assert.equal(await send(address), 'sent')
  const [pending] = (await invite.forPerson(person)).invitations
  assert.ok(pending)
  const blocked = async () => {
    assert.equal(await invite.respond(person, pending.id, true, 'Alex'), 'missing')
    assert.equal(await send('another@example.test'), 'missing')
    assert.equal(await members.availableForChange(person), false)
  }

  const interrupted = new Error('Interrupted before sign-out')
  const interrupt = async () => {
    await blocked()
    throw interrupted
  }
  const options = { settleMs: 0, stopMs: 0 }
  await assert.rejects(eraseAccount(platform, [{ erase: { close: interrupt } }, service], workspace, options), interrupted)
  await blocked()
  const retry = await testPlatform({ database: platform.database, start: platform.clock.now() })
  t.after(() => retry.close())
  const handles = startModules([identity], retry)
  const result = await eraseAccount(retry, [{ erase: { close: blocked } }, ...handles], workspace, options)
  assert.equal(result.rows['identity_invitations'], 1)
  assert.equal(result.rows['identity_accounts'], 1)
  assert.deepEqual(await countAccount(platform, [service], workspace), { rows: {}, rawMails: 0 })
})

test('rehearsal allows only the erased person’s rows and changes in another workspace', async t => {
  const copy = await testPlatform({ start: new Date() })
  t.after(() => copy.close())
  const { db } = copy
  await migrate(db, [identity])
  const [owner, gone, stranger] = [newId('acct'), newId('acct'), newId('acct')]
  await db.query(`insert into identity_accounts (id, email, created_at) values
    ($1, 'owner@example.test', now()), ($2, 'gone@example.test', now()), ($3, 'other@example.test', now())`, [owner, gone, stranger])
  await db.query("insert into identity_workspaces (account_id, slug, name, created_at, updated_at) values ($1, 'studio', 'Studio', now(), now())", [owner])
  const members = membersFor(db, owner)
  await members.allowSeveral()
  await members.join(owner, 'Owner')
  await members.join(gone, 'Admin')
  await members.join(stranger, 'Admin')
  await db.query('insert into identity_reader_revisions values ($1, $2, gen_random_uuid()), ($1, $3, gen_random_uuid())', [owner, gone, stranger])
  await db.query(`insert into identity_invitations (id, account_id, inviter, email, role, sent_at, expires_at, state, ended_at) values
    ('sent', $1, $2, 'sent@example.test', 'Member', now(), now() + interval '14 days', 'open', null),
    ('received', $1, $3, 'gone@example.test', 'Member', now(), now() + interval '14 days', 'open', null),
    ('both', $1, $2, 'gone@example.test', 'Member', now(), now(), 'accepted', now()),
    ('ended', $1, $2, 'former@example.test', 'Member', now(), now(), 'declined', now()),
    ('due', $1, $2, 'due@example.test', 'Member', now() - interval '15 days', now() - interval '1 day', 'open', null),
    ('unrelated', $1, $3, 'someone@example.test', 'Member', now(), now(), 'declined', now())`, [owner, gone, stranger])
  const invitations = async () => (await db.query('select * from identity_invitations order by id')).rows
  const before = await invitations()
  const result = await rehearseAccount(copy, [identity], gone)
  assert.equal(result.outcome, 'erased')
  assert.equal(result.rows?.['identity_invitations'], 3)
  assert.deepEqual(result.emptied, { identity_invitations: 2 })
  const due = before.find(row => row['id'] === 'due')
  const ended = before.find(row => row['id'] === 'ended')
  const unrelated = before.find(row => row['id'] === 'unrelated')
  assert.ok(due && ended && unrelated)
  assert.deepEqual(await invitations(), [{ ...due, inviter: null, ended_at: due['expires_at'], state: 'expired' }, { ...ended, inviter: null }, unrelated])
  assert.deepEqual((await db.query('select person_id from identity_reader_revisions')).rows, [{ person_id: stranger }])
  assert.deepEqual(await rehearseAccount(copy, [identity], gone), { outcome: 'no_account' })
  await db.query("update identity_invitations set inviter = $1 where id = 'ended'", [gone])
  assert.deepEqual(await rehearseAccount(copy, [identity], gone), { outcome: 'erased', rows: {}, rawMails: 0, emptied: { identity_invitations: 1 } })
  assert.deepEqual(await rehearseAccount(copy, [identity], gone), { outcome: 'no_account' })
  await db.query(`create function spoil() returns trigger language plpgsql as $$ begin update identity_invitations set role = 'Admin' where id = 'ended'; return null; end $$`)
  await db.query("create trigger spoil after update on identity_invitations for each row when (new.id = 'unrelated') execute function spoil()")
  await assert.rejects(rehearseAccount(copy, [identity], stranger), /changed more than the values to empty in identity_invitations/)
  const planted = { name: 'planted', migrations: NO_MIGRATIONS, start: () => ({ erase: { rows: { identity_invitations: 'true' } } }) }
  await assert.rejects(rehearseAccount(copy, [identity, planted], newId('acct')), /deleted rows .*identity_invitations/)
})

test('a decline after the count is reported as a cleared inviter in retained history', async t => {
  const copy = await testPlatform({ start: new Date() })
  t.after(() => copy.close())
  const { db } = copy
  await migrate(db, [identity])
  const handles = startModules([identity], copy)
  const [owner, gone] = [newId('acct'), newId('acct')]
  await db.query(`insert into identity_accounts (id, email, created_at) values
    ($1, 'owner@example.test', now()), ($2, 'gone@example.test', now())`, [owner, gone])
  await db.query("insert into identity_workspaces (account_id, slug, name, created_at, updated_at) values ($1, 'studio', 'Studio', now(), now())", [owner])
  await db.query(`insert into identity_invitations (id, account_id, inviter, email, role, sent_at, expires_at, state, ended_at) values
    ('sent', $1, $2, 'sent@example.test', 'Member', now(), now() + interval '14 days', 'open', null)`, [owner, gone])
  const found = await countAccount(copy, handles, gone)
  assert.equal(found.rows['identity_invitations'], 1)
  await db.query("update identity_invitations set state = 'declined', ended_at = now() where id = 'sent'")
  const result = await eraseAccount(copy, handles, gone, { found, settleMs: 0, stopMs: 0 })
  assert.deepEqual((await db.query('select state, inviter from identity_invitations')).rows, [{ state: 'declined', inviter: null }])
  assert.equal(result.rows['identity_invitations'], undefined)
  assert.deepEqual(result.emptied, { identity_invitations: 1 })
})
