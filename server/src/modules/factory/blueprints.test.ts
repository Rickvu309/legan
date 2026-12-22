import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Blueprint, SpecRevisionContent } from '../../../../shared/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import { BODY, setup } from './testing/bench.ts'

type Bench = Awaited<ReturnType<typeof setup>>

async function written() {
  const t = await setup()
  const an = await t.person('an@example.com')
  const requirement = await t.requirement(an)
  const blueprint = await t.blueprint(an, [requirement.id])
  let edits = 0
  const edit = async (collection: 'requirements' | 'blueprints', id: string, data: Record<string, unknown>) => {
    const result = await t.sync(an, { mutationId: `edit-${++edits}`, collection, id, op: 'patch', data })
    assert.equal(result?.status, 'applied')
  }
  const now = async () => (await t.record(an, 'blueprints', blueprint.id))?.data as unknown as Blueprint
  return { t, an, requirement, blueprint, edit, now }
}

const waiting = async (t: Bench, n: number) => {
  for (let i = 0; i < 200; i++) {
    const { rows } = await t.platform.db.query<{ n: number }>(`select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`)
    if ((rows[0]?.n ?? 0) >= n) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail(`${n} requests never waited`)
}

async function whileHeld(t: Bench, who: TestSignIn, steps: Array<() => Promise<unknown>>) {
  const asked: Promise<unknown>[] = []
  await t.platform.db.tx(async tx => {
    await tx.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [who.accountId])
    for (const [i, step] of steps.entries()) {
      asked.push(step())
      await waiting(t, i + 1)
    }
  })
  return Promise.all(asked)
}

test('an edit that lands while approve is waiting is refused, never frozen unread', async () => {
  const { t, an, blueprint, edit, now } = await written()
  const seen = await t.marks(an, blueprint.id)
  const [, answer] = await whileHeld(t, an, [
    () => edit('blueprints', blueprint.id, { body: [{ id: 'b1', type: 'p', text: 'Unread.' }] }),
    () => t.approve(an, blueprint.id, 'a1', seen),
  ])
  const { status, body } = answer as Awaited<ReturnType<Bench['approve']>>
  assert.deepEqual([status, body.error?.code, (await now()).approved], [409, 'blueprint_changed', null])
  assert.equal((await t.call(an, 'GET', `/factory/revisions/${blueprint.id}/1`)).status, 404)
})

test('a link added in the same moment is not approved unread', async () => {
  const { t, an, blueprint, requirement, edit, now } = await written()
  const second = await t.requirement(an, { requestId: 'r2', title: 'Second' })
  const seen = await t.marks(an, blueprint.id)
  const [, answer] = await whileHeld(t, an, [
    () => edit('blueprints', blueprint.id, { requirements: [requirement.id, second.id] }),
    () => t.approve(an, blueprint.id, 'a1', seen),
  ])
  assert.equal((answer as Awaited<ReturnType<Bench['approve']>>).body.error?.code, 'blueprint_changed')
  assert.equal((await now()).approved, null)
})

test('a requirement that changed since the page showed it is not approved unread', async () => {
  const { t, an, blueprint, requirement, edit } = await written()
  const seen = await t.marks(an, blueprint.id)
  await edit('requirements', requirement.id, { title: 'Remind nobody' })
  const { status, body } = await t.approve(an, blueprint.id, 'a1', seen)
  assert.deepEqual([status, body.error?.code], [409, 'blueprint_changed'])
  assert.match((body.error as unknown as { message: string }).message, /^REQ-1 changed/)
})

test('two tabs that approve the same text at once get one revision and one approval', async () => {
  const { t, an, blueprint, now } = await written()
  const seen = await t.marks(an, blueprint.id)
  const answers = await Promise.all(['tab-1', 'tab-2', 'tab-1'].map(requestId => t.approve(an, blueprint.id, requestId, seen)))
  const approved = (await now()).approved
  assert.equal(approved?.revision, 1)
  for (const answer of answers) assert.deepEqual([answer.status, answer.body.blueprint.approved], [200, approved])
  assert.equal((await t.call(an, 'GET', `/factory/revisions/${blueprint.id}/2`)).status, 404)
})

test('an archived requirement or blueprint can’t be linked or approved, and an earlier approval stays', async () => {
  const { t, an, blueprint, requirement, edit, now } = await written()
  await t.approve(an, blueprint.id)
  const { approved } = await now()
  await edit('requirements', requirement.id, { archivedAt: '2026-12-22T00:00:00.000Z' })
  assert.equal((await t.approve(an, blueprint.id, 'a2')).body.error?.code, 'requirement_archived')
  assert.equal((await t.call(an, 'POST', '/factory/blueprints', { requestId: 'b2', project: 'portal', title: 'x', requirements: [requirement.id] })).body.error?.code, 'requirement_archived')
  await edit('requirements', requirement.id, { archivedAt: null })
  await edit('blueprints', blueprint.id, { archivedAt: '2026-12-22T00:00:00.000Z' })
  assert.equal((await t.approve(an, blueprint.id, 'a3')).body.error?.code, 'blueprint_archived')
  assert.deepEqual((await now()).approved, approved)
})

test('nothing is approved in a deleted project, and what was approved before still reads', async () => {
  const { t, an, blueprint, requirement, edit, now } = await written()
  await t.approve(an, blueprint.id)
  const { approved } = await now()
  await t.sync(an, { mutationId: 'gone', collection: 'projects', id: 'portal', op: 'delete' })
  await edit('blueprints', blueprint.id, { title: 'Later' })
  assert.equal((await t.approve(an, blueprint.id, 'a2')).body.error?.code, 'project_not_found')
  assert.deepEqual((await now()).approved, approved)
  assert.equal((await t.call(an, 'GET', `/factory/revisions/${requirement.id}/1`)).status, 200)
})

test('links the browser saved are checked before they count', async () => {
  const { t, an, blueprint, requirement, edit, now } = await written()
  await t.sync(an, { mutationId: 'project-two', collection: 'projects', id: 'two', op: 'put', data: { id: 'two', name: 'Two' } })
  const other = await t.requirement(an, { requestId: 'r2', project: 'two' })
  const cases: [unknown, string][] = [
    [[], 'requirement_required'],
    ['everything', 'invalid_links'],
    [[{ id: requirement.id }], 'invalid_links'],
    [Array.from({ length: 51 }, (_, i) => `r${i}`), 'invalid_links'],
    [['made-up'], 'requirement_not_found'],
    [[requirement.id, other.id], 'requirement_not_found'],
  ]
  for (const [i, [requirements, code]] of cases.entries()) {
    await edit('blueprints', blueprint.id, { requirements })
    assert.equal((await t.approve(an, blueprint.id, `case-${i}`)).body.error?.code, code)
  }
  assert.equal((await now()).approved, null)
  await edit('blueprints', blueprint.id, { requirements: [requirement.id, requirement.id] })
  assert.deepEqual((await t.approve(an, blueprint.id, 'twice')).body.blueprint.approved?.requirements, [{ id: requirement.id, revision: 1 }])
})

test('a blueprint with no text and a requirement with no criteria are not approved', async () => {
  const { t, an, blueprint, requirement, edit } = await written()
  await edit('blueprints', blueprint.id, { body: [{ id: 'b1', type: 'p', text: '  ' }] })
  assert.equal((await t.approve(an, blueprint.id, 'a1')).body.error?.code, 'body_required')
  await edit('blueprints', blueprint.id, { body: [{ id: 'b1', type: 'table', rows: [['Job', 'Runs']] }] })
  await edit('requirements', requirement.id, { criteria: [{ id: 'c1', text: ' ' }] })
  assert.equal((await t.approve(an, blueprint.id, 'a2')).body.error?.code, 'criteria_required')
})

test('editing the links leaves the approval and its requirements as they were until it is approved again', async () => {
  const { t, an, blueprint, requirement, edit, now } = await written()
  await t.approve(an, blueprint.id)
  const { approved } = await now()
  const second = await t.requirement(an, { requestId: 'r2', title: 'Second' })
  await edit('blueprints', blueprint.id, { requirements: [second.id] })
  assert.deepEqual((await now()).approved, approved)
  const again = (await t.approve(an, blueprint.id, 'a2')).body.blueprint.approved
  assert.deepEqual([again?.revision, again?.requirements], [2, [{ id: second.id, revision: 1 }]])
  const first = (await t.call<{ revision: SpecRevisionContent }>(an, 'GET', `/factory/revisions/${blueprint.id}/1`)).body.revision
  assert.deepEqual(first.requirements, [{ id: requirement.id, revision: 1 }])
})

test('no route changes or removes an approved revision', async () => {
  const { t, an, blueprint, requirement, now } = await written()
  await t.approve(an, blueprint.id)
  const binh = await t.person('binh@example.com')
  const read = async () => (await t.call<{ revision: SpecRevisionContent }>(an, 'GET', `/factory/revisions/${blueprint.id}/1`)).body.revision
  const before = [await read(), await now(), (await t.record(an, 'factoryRevisions', `${blueprint.id}:1`))?.data]
  let n = 0
  for (const who of [an, binh]) {
    for (const [collection, id, data] of [
      ['factoryRevisions', `${blueprint.id}:1`, { title: 'x', mark: 'x' }],
      ['factoryRevisions', `${requirement.id}:1`, { criteria: [] }],
      ['blueprints', blueprint.id, { approved: null }],
      ['blueprints', blueprint.id, { approved: { revision: 9 }, revision: 9, revisionMark: 'x' }],
    ] as const) {
      for (const op of ['put', 'patch', 'delete'] as const) {
        const result = await t.sync(who, { mutationId: `try-${++n}`, collection, id, op, ...(op !== 'delete' && { data }) })
        assert.equal(result?.status, 'refused', `${op} ${collection}`)
      }
    }
    for (const method of ['PUT', 'PATCH', 'POST', 'DELETE']) assert.equal((await t.call(who, method, `/factory/revisions/${blueprint.id}/1`, method === 'DELETE' ? undefined : { title: 'x' })).status, 404)
  }
  assert.deepEqual([await read(), await now(), (await t.record(an, 'factoryRevisions', `${blueprint.id}:1`))?.data], before)
  assert.deepEqual((await read()).body, BODY)
  assert.equal((await t.call(an, 'GET', '/factory/revisions/%00/1')).status, 404)
})
