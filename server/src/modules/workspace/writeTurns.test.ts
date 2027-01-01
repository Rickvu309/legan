import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Db } from '../../platform/index.ts'
import { writers } from './testing/writers.ts'
import { LIMITS } from './limits.ts'
import { inRuns } from './writing.ts'
import type { Mutation } from './index.ts'

function watch(db: Db, between?: () => Promise<unknown>) {
  const turns: string[][] = []
  const original = db.tx.bind(db)
  db.tx = async (fn, limits) => {
    const sql: string[] = []
    const result = await original(tx => fn({ ...tx, query(statement, params) {
      sql.push(statement)
      return tx.query(statement, params)
    } }), limits)
    turns.push(sql)
    if (turns.length === 1) await between?.()
    return result
  }
  return turns
}

function batch(who: string, count = 20, team: string | null = null): Mutation[] {
  return Array.from({ length: count }, (_, n): Mutation[] => [
    { op: 'put', mutationId: 'item' + n, collection: 'issues', id: 'i' + n, data: { team, title: 'Title' } },
    { op: 'put', mutationId: 'line' + n, collection: 'activity', id: 'e' + n, data: { issue: 'i' + n, kind: 'event', who, text: 'Changed' } },
  ]).flat()
}

for (const role of ['owner', 'member'] as const) test(role + ' reads the places once in each turn of 250 items', async t => {
  const s = await writers(t)
  const turns = watch(s.db)
  const answers = await s.records.mutateInParts(s.readerOf(s[role]), batch(s[role], 250))
  assert.equal(answers?.filter(a => a.status === 'applied').length, 500)
  assert.equal(turns.length, 26)
  for (const sql of turns) assert.equal(sql.filter(q => q.includes("collection in ('teams', 'projects')")).length, 1)
})

test('the Owner alone makes the same queries as a single write', async t => {
  const s = await writers(t, { together: false })
  const turns = watch(s.db)
  const reader = s.readerOf(s.owner)
  const changes = batch('mv')
  const first = await s.records.mutateInParts(reader, changes)
  assert.equal(turns.length, 1)
  const next = changes.map(m => ({ ...m, mutationId: m.mutationId + 'b', id: m.id + 'b' }))
  const second = await s.records.mutate(reader, 'browser', next)
  assert.deepEqual(first?.map(a => a.status), second.map(a => a.status))
  assert.deepEqual(turns[0], turns[1])
})

test('the Owner repeats the saved turn after a break and finishes the request', async t => {
  const s = await writers(t)
  const reader = s.readerOf(s.owner)
  const changes = batch('mv')
  watch(s.db, async () => { throw new Error('Break') })
  await assert.rejects(s.records.mutateInParts(reader, changes), /Break/)
  const answers = await s.records.mutateInParts(reader, changes)
  assert.deepEqual(answers?.map(a => a.status), changes.map((_, i) => i < 19 ? 'duplicate' : 'applied'))
  assert.deepEqual(answers?.map(a => a.mutationId), changes.map(m => m.mutationId))
})

test('a person joining between the Owner’s turns leaves each answer intact', async t => {
  const s = await writers(t)
  const turns = watch(s.db, () => s.members.join(s.stranger, 'Member'))
  const checked: number[] = []
  const membership = s.people.membershipIn
  s.people.membershipIn = (tx, reader) => {
    checked.push(turns.length)
    return membership(tx, reader)
  }
  const changes = batch('mv')
  const answers = await s.records.mutateInParts(s.readerOf(s.owner), changes)
  assert.equal(turns.length, 3)
  assert.deepEqual(answers?.map(a => a.status), changes.map(() => 'applied'))
  assert.deepEqual(checked, [0, 1, 2])
})

for (const loss of ['team', 'membership'] as const) test('the next turn sees the loss of ' + loss, async t => {
  const s = await writers(t)
  await s.put('teams', 'a', { name: 'Quiet', members: [s.member, s.admin], access: 'invite' })
  const turns = watch(s.db, () => loss === 'membership' ? s.members.leave(s.member) : s.db.query(
    "update workspace_records set data = data - 'members' || jsonb_build_object('members', jsonb_build_array($2::text)) where account_id = $1 and collection = 'teams'", [s.owner, s.admin]))
  const changes = batch(s.member, 20, 'a')
  const answers = await s.records.mutateInParts(s.readerOf(s.member), changes)
  assert.equal(turns.length, 3)
  assert.deepEqual(answers?.map(a => 'reason' in a ? a.reason : a.status), changes.map((_, i) => i < 19 ? 'applied' : 'not_found'))
})

for (const loss of ['team', 'project', 'member'] as const) test('after losing a ' + loss + ' the writer cannot change or see the item in the same request', async t => {
  const s = await writers(t)
  await s.put('teams', 'a', { name: 'Quiet', access: 'invite', members: [s.member, s.admin], lead: null })
  await s.put('projects', 'p', { name: 'Plan', team: loss === 'project' ? null : 'a', members: [s.member] })
  await s.put('issues', 'i', { title: 'Secret', team: loss === 'team' ? 'a' : null, project: loss === 'team' ? null : 'p' })
  const answers = await s.send(s.member,
    ['patch', 'issues', 'i', { status: 'todo' }],
    loss === 'project' ? ['delete', 'projects', 'p'] : ['patch', 'teams', 'a', { members: [s.admin] }],
    ['patch', 'issues', 'i', { title: 'Changed' }])
  assert.deepEqual(answers.map(a => 'reason' in a ? a.reason : a.status), ['applied', 'applied', 'not_found'])
  assert.doesNotMatch(JSON.stringify(answers), /Secret|Quiet/)
  assert.equal((await s.stored('i', 'issues'))?.data?.['title'], 'Secret')
})

test('only the named parent or item starts a new run and a deleted parent cannot be used', async t => {
  const s = await writers(t)
  const changes = s.mutations([
    ['put', 'issues', 'p', { team: null }],
    ['put', 'issues', 'a', { team: null, parent: 'p' }],
    ['put', 'issues', 'b', { team: null, parent: 'p' }],
    ['put', 'activity', 'e', { issue: 'p', kind: 'event', who: s.member, text: 'Made' }],
    ['patch', 'issues', 'p', { title: 'Updated' }],
    ['put', 'issues', 'c', { team: null, parent: 'p' }],
    ['delete', 'issues', 'p'],
    ['put', 'issues', 'd', { team: null, parent: 'p' }],
  ])
  assert.deepEqual(inRuns(changes).map(run => run.map(m => m.id)), [['p'], ['a', 'b', 'e', 'p'], ['c', 'p'], ['d']])
  const results = await s.records.mutate(s.readerOf(s.member), 'browser', changes)
  assert.deepEqual(results.map(a => 'reason' in a ? a.reason : a.status), changes.map(m => m.id === 'd' ? 'not_found' : 'applied'))
})

test('a comment cannot move away from an item deleted earlier in the request', async t => {
  const s = await writers(t)
  for (const id of ['a', 'b']) await s.put('issues', id, { team: null, title: id })
  await s.put('activity', 'c', { kind: 'comment', issue: 'a', who: s.member, text: 'Mine' })
  const answers = await s.send(s.member, ['delete', 'issues', 'a'], ['patch', 'activity', 'c', { issue: 'b' }])
  assert.deepEqual(answers.map(a => 'reason' in a ? a.reason : a.status), ['applied', 'not_found'])
  assert.equal((await s.stored('c', 'activity'))?.data?.['issue'], 'a')
})

test('the first colleague joins between two parts and the Owner shares the remaining turns', async t => {
  const s = await writers(t, { together: false })
  const changes = batch('mv', 40)
  const usual = LIMITS.partBytes
  t.after(() => { LIMITS.partBytes = usual })
  LIMITS.partBytes = 10000
  changes.unshift(...s.mutations([['put', 'issues', 'large', { team: null, text: 'x'.repeat(9980) }]]))
  const turns = watch(s.db, () => s.members.join(s.member, 'Member'))
  const answers = await s.records.mutateInParts(s.readerOf(s.owner), changes)
  assert.equal(turns.length, 6)
  assert.deepEqual(answers?.map(a => a.status), changes.map(() => 'applied'))
})

test('a team closed while taking an item away is closed for the next run and the answers', async t => {
  const s = await writers(t)
  await s.put('teams', 'a', { name: 'Quiet', members: [s.member, s.admin], access: 'invite' })
  for (const id of ['a', 'b']) await s.put('issues', id, { team: 'a', title: 'Secret' })
  s.records.onIssuesDeleted(async tx => {
    await s.records.mutate(s.owner, 'browser', s.mutations([['patch', 'teams', 'a', { members: [s.admin] }]]), { tx })
  })
  const answers = await s.send(s.member,
    ['patch', 'issues', 'b', { status: 'todo' }],
    ['delete', 'issues', 'a'],
    ['put', 'activity', 'e', { issue: 'a', kind: 'event', who: s.member, text: 'Made' }],
    ['patch', 'issues', 'b', { title: 'Changed' }])
  assert.deepEqual(answers.map(a => 'reason' in a ? a.reason : a.status), ['applied', 'applied', 'not_found', 'not_found'])
  assert.doesNotMatch(JSON.stringify(answers), /Secret/)
})
