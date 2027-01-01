import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Blueprint, FilesRead, SpecRestored, SpecRevisionContent, SpecTextPlace, SpecVersionPage } from '../../../../shared/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import { approvalOf } from './approval.ts'
import { markOf } from './revisions.ts'
import { setupAgent } from './testing/agent.ts'
import { REPO, setupBuilds } from './testing/builds.ts'
import { BODY, CRITERIA, setup } from './testing/bench.ts'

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

test('a deleted project closes approval and revision reads', async () => {
  const { t, an, blueprint, requirement, edit, now } = await written()
  await t.approve(an, blueprint.id)
  const { approved } = await now()
  assert.equal((await t.call(an, 'GET', `/factory/revisions/${requirement.id}/1`)).status, 200)
  await t.sync(an, { mutationId: 'gone', collection: 'projects', id: 'portal', op: 'delete' })
  await edit('blueprints', blueprint.id, { title: 'Later' })
  assert.equal((await t.approve(an, blueprint.id, 'a2')).body.error?.code, 'not_found')
  assert.deepEqual((await now()).approved, approved)
  assert.equal((await t.call(an, 'GET', `/factory/revisions/${requirement.id}/1`)).status, 404)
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

const restore = async (t: Pick<Bench, 'call'>, who: TestSignIn, id: string, requestId: string, mark: string, from: SpecTextPlace) => {
  const shown = 'version' in from ? (await t.call<{ version: { mark: string } }>(who, 'GET', `/factory/versions/${id}/${from.version}`)).body.version : undefined
  return t.call<{ restored: SpecRestored }>(who, 'POST', `/factory/specs/${id}/restore`, {
    requestId, mark, ...from, ...('version' in from && { versionMark: shown?.mark ?? 'missing' }),
  })
}

const history = async (t: Pick<Bench, 'call'>, who: TestSignIn, id: string, before?: number) => {
  const answer = await t.call<SpecVersionPage>(who, 'GET', `/factory/versions/${id}${before === undefined ? '' : `?before=${before}`}`)
  assert.equal(answer.status, 200)
  return answer.body
}

test('a restore waits for the workspace, then keeps an edit that arrived first', async () => {
  const { t, an, blueprint, edit, now } = await written()
  await t.approve(an, blueprint.id)
  const seen = markOf(await now())
  const [, answer] = await whileHeld(t, an, [
    () => edit('blueprints', blueprint.id, { title: 'A newer edit' }),
    () => restore(t, an, blueprint.id, 'restore', seen, { revision: 1 }),
  ])
  const { status, body } = answer as Awaited<ReturnType<typeof restore>>
  assert.deepEqual([status, body.error?.code, (await now()).title], [409, 'spec_changed', 'A newer edit'])
  assert.deepEqual((await history(t, an, blueprint.id)).versions.map(({ title, reason }) => [title, reason]), [['A newer edit', 'saved']])
})

test('an unchanged restore keeps the date, an unknown source returns 404, and archived text stays put', async () => {
  const { t, an, blueprint, edit, now } = await written()
  await t.approve(an, blueprint.id)
  const before = await now()
  t.platform.clock.advance(1000)
  const mark = markOf(before)
  assert.deepEqual(await restore(t, an, blueprint.id, 'same', mark, { revision: 1 }), { status: 200, body: { restored: { status: 'unchanged', version: null } } })
  for (const from of [{ version: 90 }, { revision: 90 }]) assert.equal((await restore(t, an, blueprint.id, 'missing', mark, from)).status, 404)
  assert.deepEqual(await now(), before)
  await edit('blueprints', blueprint.id, { archivedAt: t.platform.clock.now().toISOString() })
  const archived = await now()
  const refused = await restore(t, an, blueprint.id, 'archived', markOf(archived), { revision: 1 })
  assert.equal(refused.status, 409)
  assert.match((refused.body.error as unknown as { message: string }).message, /Restore it first/)
  assert.deepEqual(await now(), archived)
  assert.deepEqual(await history(t, an, blueprint.id), { versions: [], before: null })
})

test('an untitled version restores its paragraphs under today’s title and earlier limits are checked', async () => {
  const { t, an, blueprint, edit, now } = await written()
  await t.approve(an, blueprint.id)
  const old = [{ id: 'b2', type: 'p', text: 'My earlier paragraph' }]
  await edit('blueprints', blueprint.id, { title: '', body: old })
  assert.equal((await restore(t, an, blueprint.id, 'approved', markOf(await now()), { revision: 1 })).status, 200)
  await edit('blueprints', blueprint.id, { title: 'Today’s title' })
  assert.equal((await restore(t, an, blueprint.id, 'old', markOf(await now()), { version: 1 })).status, 200)
  assert.deepEqual([(await now()).title, (await now()).body], ['Today’s title', old])
  await edit('blueprints', blueprint.id, { title: '', body: BODY })
  const untitled = await restore(t, an, blueprint.id, 'untitled', markOf(await now()), { version: 1 })
  assert.equal(untitled.status, 200, JSON.stringify(untitled.body))
  assert.deepEqual([(await now()).title, (await now()).body], ['', old])
  await edit('blueprints', blueprint.id, { title: 'Long '.repeat(80) })
  assert.equal((await restore(t, an, blueprint.id, 'from-long', markOf(await now()), { revision: 1 })).status, 200)
  const before = await now()
  const kept = await history(t, an, blueprint.id)
  const tooLong = kept.versions.find(item => item.title.length > 300)
  assert.ok(tooLong)
  const answer = await restore(t, an, blueprint.id, 'long', markOf(before), { version: tooLong.n })
  assert.deepEqual([answer.status, answer.body.error?.code], [422, 'invalid_spec_text'])
  assert.deepEqual(await now(), before)
  assert.deepEqual(await history(t, an, blueprint.id), kept)
})

test('restoring a requirement brings back the criterion ids and leaves the open suggestion to be checked', async () => {
  const t = await setupAgent()
  const { person, requirementId } = t
  const before = await t.readRequirement()
  const made = await t.call<{ testCase: { id: string; criterion: string } }>(person, 'POST', '/factory/test-cases', {
    requestId: 'case', project: 'portal', title: 'Check the reminder', requirement: requirementId, criterion: CRITERIA[0]?.id, steps: [{ id: 's1', action: 'Check a reminder', expected: 'It arrives' }],
  })
  assert.equal(made.status, 200)
  await t.type({ title: 'A different title', criteria: [{ id: 'c2', text: 'My second criterion.' }] })
  const spec = await t.start()
  await t.suggest(spec, { title: 'The agent’s title' })
  const [suggestion] = await t.suggestions()
  assert.ok(suggestion)
  const after = await t.readRequirement()
  assert.equal((await restore(t, person, requirementId, 'restore', markOf(after), { revision: 1 })).status, 200)
  assert.deepEqual([(await t.readRequirement()).title, (await t.readRequirement()).criteria], [before.title, CRITERIA])
  assert.deepEqual((await t.record(person, 'testCases', made.body.testCase.id))?.data?.['criterion'], CRITERIA[0]?.id)
  assert.deepEqual(await t.suggestions(), [suggestion])
  assert.deepEqual((await t.decide('accept', [{ suggestion: suggestion.id }])).body.results.map(item => item.outcome), ['stale'])
})

test('restore goes back and forth, keeps the approved pin, and a running build reads the pinned text', async () => {
  const t = await setupBuilds()
  const { person, blueprint: { id } } = t
  const current = async () => (await t.record(person, 'blueprints', id))?.data as unknown as Blueprint
  const original = await current()
  const pins = (await t.order()).pins
  assert.equal((await t.press('build')).status, 200)
  const [run] = await t.desk.claim()
  assert.ok(run)
  assert.equal(await t.desk.report(run, [{ seq: 1, type: 'started' }]), 200)
  const second = await t.makeRequirement(person, { requestId: 'second', title: 'Second requirement' })
  const read: FilesRead = { repository: REPO, commit: 'a'.repeat(40), files: [{ path: 'job.ts', mark: 'there' }] }
  await t.records.mutate(person.accountId, 'server:factory', [{
    mutationId: 'factory:server-read', collection: 'blueprints', id, op: 'patch', data: { read },
  }])
  assert.equal((await t.sync(person, { mutationId: 'edit', collection: 'blueprints', id, op: 'patch', data: { title: 'My new title', requirements: [second.id] } }))?.status, 'applied')
  const edited = await current()
  const seen = markOf(edited)
  const first = await restore(t, person, id, 'first', seen, { revision: 1 })
  assert.equal(first.status, 200)
  assert.deepEqual([first.body.restored.status, first.body.restored.version?.restoredFrom], ['restored', { revision: 1 }])
  assert.deepEqual(await restore(t, person, id, 'first', seen, { revision: 1 }), first)
  const returned = await current()
  assert.deepEqual([returned.title, returned.requirements, returned.read], [original.title, [second.id], read])
  assert.deepEqual([returned.approved, returned.revision, returned.revisionMark, (await t.order()).pins, (await t.attempt(1)).pins], [original.approved, original.revision, original.revisionMark, pins, pins])
  const pinned = (await t.call<{ revision: SpecRevisionContent }>(person, 'GET', `/factory/revisions/${id}/${pins?.blueprint.revision}`)).body.revision
  assert.deepEqual([pinned.title, pinned.body, pinned.requirements], [original.title, BODY, original.approved?.requirements])
  assert.equal((await restore(t, person, id, 'second', markOf(returned), { version: 1 })).status, 200)
  assert.equal((await current()).title, edited.title)
  assert.deepEqual((await history(t, person, id)).versions.map(({ n }) => n), [3, 2, 1])
  assert.equal((await t.approve(person, id, 'next')).body.blueprint.approved?.revision, 2)
})

test('history pages skip saved copies of approved revisions and restoring approved text brings back its approval', async () => {
  const { t, an, blueprint, edit, now } = await written()
  await t.approve(an, blueprint.id)
  const id = blueprint.id
  const approved = await now()
  const pick = async (requestId: string, from: SpecTextPlace) => {
    const answer = await restore(t, an, id, requestId, markOf(await now()), from)
    assert.equal(answer.status, 200, JSON.stringify(answer.body))
    assert.equal(answer.body.restored.status, 'restored')
  }
  const state = (draft: Blueprint) => approvalOf(draft, {
    text: markOf(draft), keptText: () => approved.revisionMark, requirement: () => 'same', keptRequirement: () => 'same',
  }).state

  const paragraph = [{ id: 'b2', type: 'p', text: 'A new paragraph' }]
  await edit('blueprints', id, { body: paragraph })
  const at = t.platform.clock.now().toISOString()
  const comment = { id: 'thread', project: 'portal', on: { kind: 'blueprint', id }, quote: { block: 'b2', text: 'A new paragraph', start: 0 }, messages: [], resolvedAt: null, resolvedBy: null, createdAt: at }
  assert.equal((await t.sync(an, { mutationId: 'comment', collection: 'factoryComments', id: comment.id, op: 'put', data: comment }))?.status, 'applied')
  await pick('approved', { revision: 1 })
  assert.equal(state(await now()), 'approved')
  assert.deepEqual((await t.record(an, 'factoryComments', comment.id))?.data, comment)
  await pick('edit', { version: 1 })
  assert.equal(state(await now()), 'edited')
  assert.equal((await t.approve(an, id, 'approve-edit')).body.blueprint.approved?.revision, 2)

  for (let i = 0; i < 50; i++) await pick(`page-${i}`, { revision: i % 2 + 1 })
  const first = await history(t, an, id)
  assert.deepEqual(first.versions.map(item => item.n), Array.from({ length: 50 }, (_, i) => 53 - i))
  assert.equal(first.before, 4)
  const last = await history(t, an, id, 4)
  assert.deepEqual(last.versions.map(item => item.n), [3, 2])
  assert.equal(last.before, null)
  assert.equal((await t.call(an, 'GET', `/factory/versions/${id}/1`)).status, 200)
  assert.equal((await t.call(an, 'GET', `/factory/versions/${id}/54`)).status, 404)
})

test('a never-approved requirement can return to its earlier text after the suggestion is settled', async () => {
  const t = await setupAgent()
  const { person } = t
  const draft = await t.newRequirement(person, { requestId: 'draft', title: 'My draft' })
  const spec = await t.start({ factory: { record: draft.id } })
  await t.suggest(spec, { title: 'An agent edit' }, draft.key)
  const [suggestion] = await t.suggestions()
  assert.ok(suggestion)
  assert.equal((await t.decide('accept', [{ suggestion: suggestion.id }])).body.results[0]?.outcome, 'accepted')
  const edited = (await t.record(person, 'requirements', draft.id))?.data ?? {}
  assert.deepEqual([edited['title'], edited['revision']], ['An agent edit', null])
  const answer = await restore(t, person, draft.id, 'restore-draft', markOf(edited), { version: 1 })
  assert.equal(answer.status, 200)
  const pending = await t.sync(person, {
    mutationId: 'pending-tab', collection: 'requirements', id: draft.id, op: 'patch', from: { title: 'An agent edit' }, data: { title: 'A pending tab edit' },
  })
  assert.equal(pending?.status, 'conflict')
  const restored = (await t.record(person, 'requirements', draft.id))?.data
  assert.deepEqual([restored?.['title'], restored?.['revision'], restored?.['revisionMark']], [draft.title, null, null])
  assert.equal((await t.call(person, 'GET', `/factory/revisions/${draft.id}/1`)).status, 404)
})
