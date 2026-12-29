import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type WorkspaceHandle } from './index.ts'

type Person = Awaited<ReturnType<typeof testSignIn>>
const path = '/api/sync/project-history?zone=UTC'

async function setup(t: TestContext, alone = false) {
  const homes = new Map<AccountId, AccountId>()
  const held: { records?: WorkspaceHandle } = {}
  const contexts: unknown[] = []
  const joined: Module = {
    name: 'joined',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      held.records = use(workspace)
      const handle = use(identity)
      const { requireAccount, requireReader, membershipIn } = handle
      handle.membershipIn = async (tx, reader) => {
        const { rows } = await tx.query("select current_setting('transaction_isolation') as isolation, current_setting('transaction_read_only') as readonly")
        contexts.push(rows[0])
        return membershipIn(tx, reader)
      }
      handle.requireAccount = async c => {
        const person = await requireAccount(c)
        return homes.get(person) ?? person
      }
      handle.requireReader = async c => {
        const reader = await requireReader(c)
        return { ...reader, workspace: homes.get(reader.person) ?? reader.workspace }
      }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, joined])
  t.after(() => platform.close())
  platform.clock.set(new Date('2027-01-01T00:00:00Z'))
  const [owner, member, guest] = [await testSignIn(app, platform), await testSignIn(app, platform), await testSignIn(app, platform)]
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const members = membersFor(platform.db, owner.accountId)
  if (!alone) {
    await members.allowSeveral()
    for (const [who, role] of [[member, 'Member'], [guest, 'Guest']] as const) {
      await members.join(who.accountId, role)
      homes.set(who.accountId, owner.accountId)
    }
  }
  let n = 0
  const put = async (collection: string, id: string, data: Record<string, unknown> | null, day = 1) => {
    platform.clock.set(new Date(`2027-01-0${day}T12:00:00Z`))
    const target = { mutationId: `m${++n}`, collection, id }
    const [result] = await held.records!.mutate<string>(owner.accountId, 'browser', [data ? { ...target, op: 'put', data } : { ...target, op: 'delete' }])
    assert.equal(result?.status, 'applied')
  }
  const text = async ({ headers }: Person) => {
    const response = await app.request(path, { headers })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response.text()
  }
  const history = async (who: Person) => JSON.parse(await text(who)).projects as Record<string, unknown>
  await put('projects', 'p', { team: null, members: [guest.accountId] })
  return { owner, member, guest, members, put, history, text, contexts }
}

const todo = { day: '2027-01-01', done: 0, active: 0, todo: 1 }
const done = { day: '2027-01-02', done: 1, active: 0, todo: 0 }
const empty = { ...done, done: 0 }
const issue = { project: 'p', team: null, status: 'todo' }

test('project days follow the current team and its members', async t => {
  const { owner, member, history, put } = await setup(t)
  await put('teams', 'studio', { access: 'invite', members: [member.accountId] })
  await put('issues', 'one', issue)
  await put('issues', 'one', { ...issue, status: 'done', team: 'studio' }, 2)
  const days = { p: [todo, done] }
  assert.deepEqual(await history(owner), {})
  assert.deepEqual(await history(member), days)
  await put('teams', 'studio', { access: 'invite', members: [owner.accountId] }, 3)
  assert.deepEqual(await history(member), {})
  assert.deepEqual(await history(owner), days)
  await put('issues', 'one', { ...issue, status: 'done' }, 4)
  assert.deepEqual(await history(member), days)
})

test('the last team of a deleted issue determines its project days', async t => {
  const { owner, member, history, put } = await setup(t)
  await put('teams', 'open', { members: [] })
  await put('teams', 'closed', { access: 'invite', members: [member.accountId] })
  for (const team of ['open', 'closed']) await put('issues', team, { ...issue, team })
  for (const team of ['open', 'closed']) await put('issues', team, null, 2)
  assert.deepEqual(await history(owner), { p: [todo, empty] })
  assert.deepEqual(await history(member), { p: [{ ...todo, todo: 2 }, empty] })
  await put('teams', 'closed', null, 3)
  assert.deepEqual(await history(member), { p: [todo, empty] })
  assert.deepEqual(await history(owner), { p: [{ ...todo, todo: 2 }, empty] })
})

test('an issue moving between projects counts only in projects the reader can open', async t => {
  const { owner, member, guest, history, put } = await setup(t)
  await put('teams', 'studio', { access: 'invite', members: [member.accountId] })
  await put('projects', 'old', { team: 'studio', members: [guest.accountId] })
  await put('issues', 'one', { ...issue, project: 'old' })
  await put('issues', 'one', { ...issue, status: 'done' }, 2)
  assert.deepEqual(await history(owner), { p: [done] })
  assert.deepEqual(await history(member), { old: [todo, empty], p: [done] })
  assert.deepEqual(await history(guest), { p: [done] })
  await put('projects', 'old', null, 3)
  assert.deepEqual(await history(member), { p: [done] })
})

test('a guest sees the days of their projects and a private import follows its current place', async t => {
  const { owner, member, guest, history, put } = await setup(t)
  await put('projects', 'other', { team: null, members: [] })
  await put('issues', 'one', issue)
  await put('issues', 'two', { ...issue, project: 'other' })
  assert.deepEqual(await history(guest), { p: [todo] })
  await put('issues', 'one', { ...issue, project: null, importedPrivate: true }, 2)
  assert.deepEqual(await history(member), { other: [todo] })
  assert.deepEqual(await history(owner), { p: [todo, empty], other: [todo] })
  assert.deepEqual(await history(guest), {})
})

test('each request checks workspace membership again', async t => {
  const { member, members, put, history } = await setup(t)
  await put('issues', 'one', issue)
  assert.deepEqual(await history(member), { p: [todo] })
  await members.leave(member.accountId)
  assert.deepEqual(await history(member), {})
})

test('a person alone receives the original project days for older records', async t => {
  const { owner, put, text } = await setup(t, true)
  await put('issues', 'one', { project: 'missing', status: 'todo' })
  await put('issues', 'two', { project: 17, status: 'done' }, 2)
  assert.equal(await text(owner), JSON.stringify({ projects: { '17': [done], missing: [todo] } }))
})

test('project history checks the reader in a read-only snapshot', async t => {
  const { member, history, contexts } = await setup(t)
  contexts.length = 0
  await history(member)
  assert.deepEqual(contexts, [{ isolation: 'repeatable read', readonly: 'on' }])
})

test('past days only name projects that still exist', async t => {
  const { owner, member, put, history } = await setup(t)
  await put('issues', 'one', { ...issue, project: 'unknown' })
  await put('issues', 'one', { ...issue, status: 'done' }, 2)
  for (const who of [owner, member]) assert.deepEqual(await history(who), { p: [done] })
})
