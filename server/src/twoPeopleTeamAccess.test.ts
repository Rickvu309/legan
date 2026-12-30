import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MutationResult } from './modules/workspace/index.ts'
import type { Person } from './testing/addresses.ts'
import { oneWorkspace } from './testing/twoPeople.ts'

const { owner, admin, member, colleague, guest, fresh } = await oneWorkspace()

async function changeAccess(who: Person, access: 'open' | 'invite', lead: Person | null, allowed: boolean) {
  const id = fresh()
  await owner.put('teams', id, { name: id, access, members: ['mv', who.accountId], lead: lead?.accountId ?? null })
  const stored = async () => (await owner.all('teams')).find(team => team.id === id)
  const before = await stored()
  assert.ok(before)
  const next = access === 'open' ? 'invite' : 'open'
  const mutation = { mutationId: fresh(), collection: 'teams', id, op: 'patch', baseRev: before.rev, data: { access: next } }
  const { results } = await who.ok<{ results: { status: string }[] }>('POST', '/sync/mutations', { mutations: [mutation] })
  assert.deepEqual(results.map(result => result.status), [allowed ? 'applied' : 'refused'])
  const after = await stored()
  if (allowed) assert.equal(after?.data['access'], next)
  else assert.deepEqual(after, before)
}

test('H15 a Member who leads an open team can close it', () => changeAccess(member, 'open', member, true))

test('H15 a Member in a private team without a lead can open it', () => changeAccess(member, 'invite', null, true))

test('H15 membership alone does not let a Member close an open team', () => changeAccess(member, 'open', null, false))

test('H15 a Guest cannot open a private team without a lead even from inside it', () => changeAccess(guest, 'invite', null, false))

test('H15 an Admin can close an open team without leading it', () => changeAccess(admin, 'open', null, true))

test('an outside Owner joins a private team without seeing its roster and the team sees each entry', async () => {
  const id = fresh()
  const members = [member.accountId]
  await member.put('teams', id, { name: id, access: 'invite', members, lead: member.accountId })
  const team = async (who: Person) => (await who.all('teams')).find(row => row.id === id)?.data
  const join = async (who: Person, data: Record<string, unknown> = { joined: true }) => {
    const mutation = { mutationId: fresh(), collection: 'teams', id, op: 'patch', data }
    const { results } = await who.ok<{ results: MutationResult[] }>('POST', '/sync/mutations', { mutations: [mutation] })
    const [result] = results
    assert.ok(result)
    if (result.status === 'refused') return result.reason
    assert.equal(result.status, 'applied')
    assert.equal(result.record.data?.['joined'], true)
    return result.status
  }
  for (const who of [admin, colleague, guest]) {
    assert.equal(await join(who), 'not_found')
    assert.equal(await team(who), undefined)
  }
  members.push(colleague.accountId)
  await member.patch('teams', id, { members })
  assert.equal(await join(owner, { joined: true, name: 'Changed' }), 'forbidden')
  for (const count of [1, 2]) {
    const outside = await team(owner)
    assert.ok(outside)
    assert.equal(outside['members'], undefined)
    assert.equal(await join(owner), 'applied')
    assert.deepEqual((await team(owner))?.['members'], [...members, 'mv'])
    assert.equal((await team(owner))?.['joined'], true)
    const lines = (await member.all('teamActivity')).find(row => row.id === id)?.data['value']
    assert.ok(Array.isArray(lines))
    assert.deepEqual(lines.map(({ who, text }) => [who, text]), Array.from({ length: count }, () => ['mv', 'joined the team']))
    if (count === 1) await owner.patch('teams', id, { members, joined: false })
  }
  await owner.patch('teams', id, { access: 'open' })
  assert.equal((await team(admin))?.['access'], 'open')
  await owner.patch('teams', id, { access: 'invite' })
  assert.equal(await team(admin), undefined)
})
