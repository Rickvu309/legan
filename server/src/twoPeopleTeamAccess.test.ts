import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Person } from './testing/addresses.ts'
import { oneWorkspace } from './testing/twoPeople.ts'

const { owner, admin, member, guest, fresh } = await oneWorkspace()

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
