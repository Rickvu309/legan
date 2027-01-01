import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { invitedWorkspace } from './testing/invited.ts'
import type { Person } from './testing/addresses.ts'

type Session = { factory?: true }
type Places = { workspaces: { id: string; factory?: true }[] }
type Status = { mayUse: boolean; mayEnable: boolean }
type Profile = { id: string; rev: number; data: Record<string, unknown> }

const session = async (who: Person) => (await who.ok<Session>('GET', '/auth/session')).factory === true
const status = (who: Person) => who.ok<Status>('GET', '/factory')
const told = async (who: Person) => (await who.ok<{ factoryMembers?: true }>('GET', '/auth/session')).factoryMembers === true
const profile = async (reader: Person, of: Person) => {
  const found = (await reader.all('people')).find(one => one.id.endsWith(of.accountId)) as Profile | undefined
  assert.ok(found, `${reader.name} finds no profile of ${of.name}`)
  return found
}

const change = (by: Person, who: Person, body: unknown, revision?: number) =>
  by.ask('PATCH', { path: '/members/' + who.accountId, body, headers: revision === undefined ? {} : { 'if-match': `"${revision}"` } })

async function kestrel() {
  const place = await invitedWorkspace()
  after(() => place.platform.close())
  const { owner, admin, member, colleague, named, platform, members } = place
  const workspace = owner.accountId
  for (const who of [admin, member, colleague]) Object.assign(who.headers, named(who))
  const open = () => { platform.config.factoryMembersFor = new Set([workspace]) }
  const listed = async (who: Person) => (await who.ok<Places>('GET', '/auth/workspaces')).workspaces.find(one => one.id === workspace)?.factory === true
  return { ...place, workspace, open, listed, members }
}

test('while a workspace is not listed only its owner has the software factory, the session and the list never say it, and nobody can be given it', async () => {
  const { owner, admin, member, listed, stranger } = await kestrel()
  for (const [who, has] of [[owner, true], [admin, false], [member, false]] as const) {
    assert.equal(await session(who), false, who.name)
    assert.equal(await listed(who), false, who.name)
    assert.equal((await status(who)).mayUse, has, who.name)
  }
  const refused = await change(owner, member, { factory: true })
  assert.equal(refused.status, 403)
  assert.match(refused.text, /factory_closed/)
  const invited = await owner.ask('POST', { path: '/members/invitations', body: { address: stranger.name + '@kestrel.example', role: 'Member', factory: true } })
  assert.equal(invited.status, 403)
  assert.match(invited.text, /factory_closed/)
  assert.equal((await stranger.ok<{ invitations: unknown[] }>('GET', '/auth/invitations')).invitations.length, 0)
})

test('a member given the software factory alone sees it in the session, the workspace list and the status without signing in again', async () => {
  const { owner, member, colleague, open, listed, members } = await kestrel()
  open()
  assert.equal(await session(member), false)
  const before = await members.revisions()
  const given = await change(owner, member, { factory: true })
  assert.equal(given.status, 200, given.text)
  const moved = await members.revisions()
  assert.notEqual(moved.get(member.accountId), before.get(member.accountId))
  assert.equal(await session(member), true)
  assert.equal(await listed(member), true)
  assert.deepEqual(await status(member), { ...(await status(member)), mayUse: true, mayEnable: false })
  assert.equal(await session(colleague), false)
  assert.equal((await change(owner, member, { factory: true })).status, 200)
  assert.deepEqual((await members.revisions()).get(member.accountId), moved.get(member.accountId))
  assert.equal((await change(owner, member, { factory: false })).status, 200)
  assert.equal(await session(member), false)
})

test('a member with the software factory can make a requirement in an open project', async () => {
  const { owner, member, open } = await kestrel()
  open()
  assert.equal((await change(owner, member, { factory: true })).status, 200)
  assert.equal((await member.ask('GET', { path: '/factory/versions/spec_1' })).status, 404)
  await owner.put('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  await owner.put('teams', 'office', { name: 'Office', access: 'open', members: [owner.accountId] })
  await owner.put('projects', 'portal', { name: 'Portal', team: 'office' })
  const { requirement } = await member.ok<{ requirement: { id: string; project: string } }>('POST', '/factory/requirements', { requestId: 'member-plan', project: 'portal', title: 'Write the plan' })
  assert.equal(requirement.project, 'portal')
  assert.ok((await owner.all('requirements')).some(({ id }) => id === requirement.id))
})

test('admins have the software factory in a listed workspace and become members without it unless the same change turns it on', async () => {
  const { owner, admin, open } = await kestrel()
  open()
  assert.equal(await session(admin), true)
  const refused = await change(owner, admin, { factory: false })
  assert.equal(refused.status, 400)
  assert.match(refused.text, /Only a member can be given the software factory/)
  assert.equal((await change(owner, owner, { factory: true })).status, 400)
  assert.equal((await change(owner, admin, { role: 'Member' })).status, 200)
  assert.equal(await session(admin), false)
  assert.equal((await change(owner, admin, { role: 'Admin' })).status, 200)
  assert.equal((await change(owner, admin, { role: 'Member', factory: true })).status, 200)
  assert.equal(await session(admin), true)
  assert.equal((await change(owner, admin, { role: 'Admin' })).status, 200)
  assert.equal((await change(owner, admin, { role: 'Member' })).status, 200)
  assert.equal(await session(admin), false)
})

test('a page that sends only a role keeps working and keeps the member’s software factory', async () => {
  const { owner, member, open } = await kestrel()
  open()
  assert.equal((await change(owner, member, { factory: true })).status, 200)
  assert.equal((await change(owner, member, { role: 'Member' })).status, 200)
  assert.equal(await session(member), true)
  assert.equal((await change(owner, member, {})).status, 400)
  assert.equal((await change(member, member, { factory: true })).status, 403)
})

test('a change of only the software factory answers a stale If-Match as a role change does', async () => {
  const { owner, admin, member, open } = await kestrel()
  open()
  const seen = (await profile(owner, member)).rev
  assert.equal((await change(admin, member, { factory: true }, seen)).status, 200)
  const stale = await change(owner, member, { role: 'Admin' }, seen)
  assert.equal(stale.status, 412)
  assert.equal((await change(owner, member, { factory: false }, seen)).status, 412)
  assert.equal(await session(member), true)
  assert.equal((await change(owner, member, { factory: false }, (await profile(owner, member)).rev)).status, 200)
})

test('only people who manage members and the member see who has the software factory', async () => {
  const { owner, admin, member, colleague, open } = await kestrel()
  open()
  assert.equal((await change(owner, member, { factory: true })).status, 200)
  assert.equal((await profile(owner, member)).data['factory'], true)
  assert.equal((await profile(admin, member)).data['factory'], true)
  assert.equal((await profile(member, member)).data['factory'], true)
  assert.ok(!Object.hasOwn((await profile(colleague, member)).data, 'factory'))
})

test('an invitation carries the software factory, a new choice replaces the open invitation, and a person who comes back starts with the new one', async () => {
  const { owner, stranger, open, workspace } = await kestrel()
  open()
  const address = stranger.name + '@kestrel.example'
  const invite = (factory: boolean) => owner.ok('POST', '/members/invitations', { address, role: 'Member', factory })
  const inbox = async () => (await stranger.ok<{ invitations: { id: string }[] }>('GET', '/auth/invitations')).invitations
  await invite(false)
  const [first] = await inbox()
  await invite(true)
  const pending = await owner.ok<{ invitations: { id: string; factory: boolean }[] }>('GET', '/members/invitations')
  const waiting = pending.invitations.filter(one => one.factory)
  assert.equal(waiting.length, 1)
  assert.notEqual(waiting[0]!.id, first!.id)
  const [second] = await inbox()
  await stranger.ok('POST', '/auth/invitations/' + second!.id, { accept: true, name: 'Sam' })
  Object.assign(stranger.headers, { 'x-legan-workspace': workspace })
  assert.equal(await session(stranger), true)
  assert.equal((await owner.ask('DELETE', { path: '/members/' + stranger.accountId })).status, 200)
  await invite(false)
  const [third] = await inbox()
  await stranger.ok('POST', '/auth/invitations/' + third!.id, { accept: true, name: 'Sam' })
  assert.equal(await session(stranger), false)
  assert.equal((await change(owner, stranger, { factory: true })).status, 200)
})

test('an open page of the member hears the change and its session then shows the software factory', async () => {
  const { owner, member, open, app } = await kestrel()
  open()
  const { cursor } = await member.ok<{ cursor: string }>('GET', '/sync/snapshot')
  const stream = await app.request('/api/sync/stream?after=' + encodeURIComponent(cursor), { headers: member.headers })
  assert.equal(stream.status, 200)
  const reader = stream.body!.getReader()
  const decoder = new TextDecoder()
  let heard = ''
  const until = async (word: RegExp) => {
    const ends = Date.now() + 5000
    while (!word.test(heard) && Date.now() < ends) {
      const { value, done } = await Promise.race([reader.read(), new Promise<{ value: undefined; done: true }>(resolve => setTimeout(() => resolve({ value: undefined, done: true }), 5000))])
      if (done) break
      heard += decoder.decode(value)
    }
    return word.test(heard)
  }
  assert.ok(await until(/: open/), heard)
  heard = ''
  assert.equal((await change(owner, member, { factory: true })).status, 200)
  assert.ok(await until(/event: (change|resync)/), 'the open page heard nothing: ' + heard)
  await reader.cancel()
  assert.equal(await session(member), true)
})

test('the session tells everybody in the workspace whether members can be given the software factory, so a page needs no other request', async () => {
  const { owner, admin, member, open } = await kestrel()
  for (const who of [owner, admin, member]) assert.equal(await told(who), false, who.name)
  open()
  for (const who of [owner, admin, member]) assert.equal(await told(who), true, who.name)
})

test('the invited person reads that the invitation gives the software factory only while the workspace can give it', async () => {
  const { owner, stranger, open, platform } = await kestrel()
  open()
  await owner.ok('POST', '/members/invitations', { address: stranger.name + '@kestrel.example', role: 'Member', factory: true })
  const inbox = async () => (await stranger.ok<{ invitations: { factory?: true }[] }>('GET', '/auth/invitations')).invitations.map(one => one.factory === true)
  assert.deepEqual(await inbox(), [true])
  platform.config.factoryMembersFor = new Set()
  assert.deepEqual(await inbox(), [false])
})
