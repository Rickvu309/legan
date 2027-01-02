import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asAnOlderServer } from '../runs/testing/saved.ts'
import { FIRST, HAS_ALL, HAS_SOME, LENT, LOST, SECOND, bench, buildIn, given, told } from './testing/answers.ts'

test('a move after the answer takes the code along while the new run is queued', async () => {
  const s = await bench()
  await s.answer(await s.asked({ commit: FIRST }))
  await s.move()
  const spec = await s.there()
  assert.deepEqual([buildIn(spec).attempt, given(spec), buildIn(spec).code?.attempt], [2, FIRST, 1])
  assert.match(told(spec), /already holds the unfinished changes of attempt 1/)
})

test('a move after the answer takes the code along when the new run saved nothing, and its own when it saved some', async () => {
  for (const [facts, commit] of [[{ why: 'nothing' }, FIRST], [{ commit: SECOND }, SECOND]] as const) {
    const s = await bench()
    await s.answer(await s.asked({ commit: FIRST }))
    const spec = await s.run()
    await s.begins(spec)
    await s.move()
    await s.ends(spec, { type: 'stopped' })
    await s.tell(spec, facts)
    assert.equal(given(await s.there()), commit)
  }
})

test('a move while the build still waits for the code waits for it too', async () => {
  const s = await bench()
  const first = await s.asked()
  await s.answer(first)
  await s.move()
  assert.deepEqual(await s.laptop.claim([], LENT), [])
  await s.tell(first, { commit: FIRST })
  assert.equal(given(await s.there()), FIRST)
})

test('a move while the code never comes can start without it', async () => {
  const s = await bench()
  await s.answer(await s.asked())
  await s.move()
  await s.minutes(4)
  assert.equal((await s.attempt(1)).moving?.waits?.why, 'no_word')
  assert.equal((await s.post(`/factory/attempts/${s.id}:1/move/fresh`, { requestId: 'fresh' })).status, 200)
  assert.equal(given(await s.there()), null)
})

test('the run after the answer ended with nothing of its own: the code from the question is offered', async () => {
  const s = await bench()
  await s.answer(await s.asked({ commit: FIRST }))
  const spec = await s.run()
  await s.begins(spec)
  await s.ends(spec)
  const early = await s.press('early', { from: 'unfinished' })
  assert.deepEqual([early.status, (early.body as unknown as { error: { code: string } }).error.code], [409, 'unfinished_saving'])
  await s.tell(spec, { why: 'nothing' })
  const { unfinished } = await s.attempt(1)
  assert.equal(unfinished && 'commit' in unfinished && unfinished.commit, FIRST)
  assert.equal((await s.press('two', { from: 'unfinished' })).status, 200)
  const next = await s.run()
  assert.deepEqual([buildIn(next).attempt, given(next)], [2, FIRST])
})

test('the run after the answer ended and saved its own code: that is offered', async () => {
  const s = await bench()
  await s.answer(await s.asked({ commit: FIRST }))
  const spec = await s.run()
  await s.begins(spec)
  await s.ends(spec)
  await s.tell(spec, { commit: SECOND })
  assert.equal((await s.press('two', { from: 'unfinished' })).status, 200)
  assert.equal(given(await s.run()), SECOND)
})

test('stopped before a computer took it: the code from the question is offered at once', async () => {
  const s = await bench()
  const first = await s.asked({ commit: FIRST })
  await s.answer(first)
  await s.post(`/runs/${first.id}/stop`)
  assert.equal((await s.attempt(1)).state, 'stopped')
  assert.equal((await s.press('two', { from: 'unfinished' })).status, 200)
  assert.equal(given(await s.run()), FIRST)
})

test('two questions: the newest saved code counts, and the first one goes along when nothing came after it', async () => {
  for (const [facts, commit, words] of [[{ commit: SECOND }, SECOND, HAS_ALL], [{ why: 'nothing' }, FIRST, HAS_ALL], [{ why: 'disk_full' }, FIRST, HAS_SOME]] as const) {
    const s = await bench()
    await s.answer(await s.asked({ commit: FIRST }))
    const second = await s.run()
    await s.asks(second, facts)
    await s.answer(second, 'The second.')
    const third = await s.run()
    assert.equal(given(third), commit)
    assert.match(told(third), words)
    assert.match(told(third), /The first\.[^]*The second\./)
    assert.doesNotMatch(told(third), LOST)
    assert.deepEqual((await s.attempt(1)).resumed, 'why' in facts && facts.why === 'disk_full' ? { why: 'disk_full', some: true } : undefined)
  }
})

test('the code before the second question was saved: nobody is told any more that the first was lost', async () => {
  const s = await bench()
  await s.answer(await s.asked({ why: 'disk_full' }))
  const second = await s.run()
  assert.deepEqual((await s.attempt(1)).resumed, { why: 'disk_full' })
  await s.asks(second, { commit: SECOND })
  await s.answer(second, 'The second.')
  assert.equal(given(await s.run()), SECOND)
  assert.equal((await s.attempt(1)).resumed, undefined)
})

for (const late of [true, false]) test(`an older server handed the build out while it waited, and the code ${late ? 'came after that' : 'never came'}: a move takes what that run saved`, async () => {
  const s = await bench()
  const first = await s.asked()
  await s.answer(first)
  const { run: id } = await s.attempt(1)
  const spec = await asAnOlderServer(s.platform.db, id, s.run)
  await s.begins(spec)
  if (late) await s.tell(first, { commit: FIRST })
  await s.move()
  await s.ends(spec, { type: 'stopped' })
  assert.deepEqual(await s.laptop.claim([], LENT), [])
  await s.tell(spec, { commit: SECOND })
  assert.equal(given(await s.there()), SECOND)
})

test('a question of an attempt that went on from an earlier one: with its code gone, it starts where the attempt started', async () => {
  const s = await bench()
  await s.press('one')
  const one = await s.run()
  await s.begins(one)
  await s.ends(one)
  await s.tell(one, { commit: FIRST })
  await s.press('two', { from: 'unfinished' })
  const two = await s.run()
  await s.desk.report(two, [{ seq: 1, type: 'code', how: 'commit', from: 'here' }, { seq: 2, type: 'question', text: 'Which table?' }])
  await s.tell(two, { commit: SECOND })
  await s.answer(two)
  const three = await s.run()
  assert.equal(given(three), SECOND)
  assert.match(told(three), /already holds the unfinished changes of attempt 1[^]*already holds what you had changed by then/)
  await s.desk.report(three, [{ seq: 1, type: 'code', how: 'summary', why: 'commit_gone' }])
  assert.deepEqual((await s.attempt(2)).builtOn, { attempt: 1, how: 'commit', unfinished: true })
  const four = await s.run()
  assert.deepEqual([given(four), buildIn(four).code?.attempt], [FIRST, 1])
  await s.desk.report(four, [{ seq: 1, type: 'code', how: 'summary', why: 'commit_gone' }])
  const { state, reason } = await s.attempt(2)
  assert.deepEqual([state, reason], ['failed', 'unfinished_not_here'])
  assert.deepEqual(await s.claim(), [])
})

test('deleting a project ends a moving build even without GitHub items', async () => {
  const s = await bench()
  await s.press('one')
  const job = await s.run()
  await s.begins(job)
  await s.move()
  await s.sync(s.person, { mutationId: 'delete-project', collection: 'projects', id: 'portal', op: 'delete' })
  const row = await s.runs.get(s.person.accountId, job.id)
  assert.equal(row?.state, 'stopped')
  assert.equal(row.reason, 'project_removed')
  assert.deepEqual(await s.laptop.claim([], LENT), [])
  assert.ok((await s.post(`/factory/attempts/${s.id}:1/move`, { requestId: 'move-again', pick: { source: `${s.laptop.account}/1`, machine: s.laptop.machineId, model: 'haiku' }, machine: s.laptop.machineId, account: s.laptop.account })).status >= 400)
})
