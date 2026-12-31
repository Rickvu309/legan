import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type AccountId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn, type IdentityHandle } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { membershipWrite } from './changeRights.ts'

const roles = ['Owner', 'Admin', 'Member', 'Guest'] as const
type Role = typeof roles[number]
const nothing = async () => {}

async function studio(t: TestContext) {
  let attempts = 0
  let wakes = 0
  let before = nothing
  let membersIn: IdentityHandle['membersIn'] | undefined
  const errors: string[] = []
  const lateErrors: string[] = []
  let changes = 0
  const wire: Module = {
    name: 'wire',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      const people = use(identity)
      membersIn = people.membersIn
      people.departures({ beforeMembers: () => before() })
      people.memberships({
        membershipWrite,
        async lockWorkspace(tx, id) { await tx.query("select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))", [id]) },
        async joined() {},
        async leaving(tx) {
          attempts++
          tx.afterCommit(() => wakes++)
          const code = errors.shift()
          if (code) throw Object.assign(new Error('internal'), { code })
        },
        async wake() {
          changes++
          const code = lateErrors.shift()
          if (code) throw Object.assign(new Error('internal'), { code })
        },
      })
      return {}
    },
  }
  const { app, platform } = await testApp([identity, wire])
  t.after(() => platform.close())
  const login = () => testSignIn(app, platform)
  const owner = await login()
  const workspace = owner.accountId
  platform.config.invitesOpenFor = new Set([workspace])
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const members = membersFor(platform.db, workspace)
  await members.allowSeveral()
  const add = async (role: Role) => {
    if (role === 'Owner') return owner
    const one = await login()
    await members.join(one.accountId, role)
    return one
  }
  const ask = (actor: typeof owner, target: AccountId, role?: string, place: string | null = workspace) =>
    app.request('/api/members/' + target, {
      headers: { ...actor.headers, ...(place && { 'x-legan-workspace': place }) },
      method: role ? 'PATCH' : 'DELETE', ...(role && { body: JSON.stringify({ role }) }),
    })
  const read = async (id: AccountId) => (await platform.db.tx(async tx => membersIn?.(tx, workspace)))?.find(member => member.person === id)?.role
  return { workspace, add, ask, owner, read, errors, lateErrors, members, counts: () => [attempts, wakes], changes: () => changes, intervene(fn: typeof before) { before = fn } }
}

for (const role of roles) {
  test(role + ' changes roles and removes members only within their rights', async t => {
    const { add, ask, read } = await studio(t)
    const actor = await add(role)
    for (const other of roles) {
      const { accountId } = await add(other)
      const expected = role === 'Guest' ? 404 : role === 'Member' || other === 'Owner' ? 403 : 200
      const to = other === 'Admin' ? 'Member' : 'Admin'
      const patch = await ask(actor, accountId, to)
      assert.equal(patch.status, expected)
      if (expected === 200) assert.deepEqual(await patch.json(), { ok: true })
      assert.equal(await read(accountId), expected === 200 ? to : other)
      const original = await add(other)
      const remove = await ask(actor, original.accountId)
      assert.equal(remove.status, expected)
      if (expected === 200) assert.deepEqual(await remove.json(), { ok: true })
      if (expected === 403) assert.equal((await remove.json() as { error: { code: string; message: string } }).error.code, 'forbidden')
      assert.equal(await read(original.accountId), expected === 200 ? undefined : other)
    }
    const left = await ask(actor, actor.accountId)
    assert.equal(left.status, role === 'Owner' ? 403 : role === 'Guest' ? 404 : 200)
    if (left.ok) assert.equal((await ask(actor, actor.accountId)).status, 404)
  })
}

test('an unknown person and a closed membership look the same to a Guest', async t => {
  const { ask, owner, add } = await studio(t)
  const guest = await add('Guest')
  for (const change of [undefined, 'Member']) {
    const visible = await ask(guest, owner.accountId, change)
    const missing = await ask(guest, newId('acct'), change)
    assert.equal(visible.status, 404)
    assert.equal(missing.status, 404)
    assert.deepEqual(await visible.json(), await missing.json())
    assert.equal((await ask(owner, newId('acct'), change)).status, 404)
  }
})

test('the workspace must be chosen and a role cannot be invented or raised to Owner', async t => {
  const { add, ask, read } = await studio(t)
  const admin = await add('Admin')
  const { accountId } = await add('Member')
  for (const role of [undefined, 'Admin']) {
    const needed = await ask(admin, accountId, role, null)
    assert.equal(needed.status, 409)
    assert.equal((await needed.json() as { error: { code: string; message: string } }).error.code, 'workspace_needed')
    assert.equal((await ask(admin, accountId, role, newId('acct'))).status, 404)
  }
  assert.equal((await ask(admin, accountId, 'Owner')).status, 403)
  assert.equal((await ask(admin, accountId, 'Guest')).status, 403)
  assert.equal((await ask(admin, accountId, 'Unknown')).status, 400)
  assert.equal(await read(accountId), 'Member')
})

test('an Admin demoted after the reader check cannot remove a member', async t => {
  const { add, ask, read, members, intervene } = await studio(t)
  const admin = await add('Admin')
  const { accountId } = await add('Member')
  intervene(async () => { await members.setRole(admin.accountId, 'Member') })
  assert.equal((await ask(admin, accountId)).status, 403)
  assert.equal(await read(accountId), 'Member')
  assert.equal(await read(admin.accountId), 'Member')
})

test('two people removing one member commit one departure and a repeat sees nothing', async t => {
  const { add, ask, owner, counts } = await studio(t)
  const admin = await add('Admin')
  const { accountId } = await add('Member')
  const answers = await Promise.all([ask(owner, accountId), ask(admin, accountId)])
  assert.deepEqual(answers.map(answer => answer.status).toSorted(), [200, 404])
  assert.equal((await ask(owner, accountId)).status, 404)
  assert.deepEqual(counts(), [1, 1])
})

test('three deadlocks commit no departure and leave revisions alone', async t => {
  const { add, ask, owner, counts, errors, read, members } = await studio(t)
  const { accountId } = await add('Member')
  const before = await members.revisions()
  errors.push('40P01', '40P01', '40P01')
  const answer = await ask(owner, accountId)
  assert.equal(answer.status, 503)
  assert.equal((await answer.json() as { error: { code: string; message: string } }).error.message, 'This change wasn’t saved, because something else changed at the same time. Check the member’s role, then try again.')
  assert.equal(await read(accountId), 'Member')
  assert.deepEqual(await members.revisions(), before)
  assert.deepEqual(counts(), [3, 0])
  errors.push('40P01', 'RUN_LOCKS_CHANGED')
  assert.equal((await ask(owner, accountId)).status, 200)
  assert.deepEqual(counts(), [6, 1])
})

test('three deadlocks change no role and advance no revision, and one lets the change through', async t => {
  const { add, ask, owner, changes, lateErrors, read, members } = await studio(t)
  const { accountId } = await add('Member')
  const before = await members.revisions()
  lateErrors.push('40P01', '40P01', '40P01')
  const answer = await ask(owner, accountId, 'Admin')
  assert.equal(answer.status, 503)
  assert.deepEqual(((await answer.json()) as { error: { code: string; message: string } }).error, { code: 'membership_busy', message: 'This change wasn’t saved, because something else changed at the same time. Check the member’s role, then try again.' })
  assert.equal(await read(accountId), 'Member')
  assert.deepEqual(await members.revisions(), before)
  assert.equal(changes(), 3)
  lateErrors.push('40P01')
  assert.equal((await ask(owner, accountId, 'Admin')).status, 200)
  assert.equal(await read(accountId), 'Admin')
  assert.notDeepEqual(await members.revisions(), before)
  assert.equal(changes(), 5)
})

test('a different error while a role changes is never retried', async t => {
  const { add, ask, owner, changes, lateErrors, read, members } = await studio(t)
  const { accountId } = await add('Member')
  const before = await members.revisions()
  lateErrors.push('other')
  assert.equal((await ask(owner, accountId, 'Admin')).status, 500)
  assert.equal(await read(accountId), 'Member')
  assert.deepEqual(await members.revisions(), before)
  assert.equal(changes(), 1)
})

test('a different departure error is never retried', async t => {
  const { add, ask, owner, counts, errors, read } = await studio(t)
  const { accountId } = await add('Member')
  errors.push('other')
  assert.equal((await ask(owner, accountId)).status, 500)
  assert.equal(await read(accountId), 'Member')
  assert.deepEqual(counts(), [1, 0])
})
