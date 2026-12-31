import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { endRun } from '../../runs/testing/turns.ts'
import { AT, evidence, factoryDesk } from '../testing/factoryDesk.ts'
import { idsOf, itemsOf, readsOf } from '../testing/office.ts'
import { NO_CASES } from './cases.ts'

const STEPS = [{ id: 's1', action: 'Open the saffron door', expected: 'The violet lamp is lit' }]
const TOLD = /saffron|violet|copper/

async function setup(t: TestContext) {
  const s = await factoryDesk(t)
  const wroteCase = (session: string, run: string) =>
    s.save('put', 'factorySuggestions', 'fsg_a', { id: 'fsg_a', project: 'launch', session, run, kind: 'testCase', of: null, why: '', state: 'open', changes: [], record: null, made: null, at: AT, updatedAt: AT, decidedAt: null })
  const sees = async (id: string) => {
    const sent = await s.full.use('read', { ids: [id] })
    assert.doesNotMatch(JSON.stringify(sent), TOLD, id)
    return readsOf(sent)[0]!
  }
  return { ...s, wroteCase, sees }
}

test('an order that was made with the steps of a test case is read without them, and so are its attempt and its run', async t => {
  const { c, plan, page, save, build, finish, chat, upload, sees, full } = await setup(t)
  const { requirement } = await plan('launch')
  const preconditions = 'Bring a copper key'
  const { testCase } = await page('/test-cases', { project: 'launch', title: 'Lamp', steps: STEPS, preconditions, requirement: requirement.id, criterion: 'c1' })
  const { testRun } = await page('/test-runs', { project: 'launch', title: 'Release', cases: [testCase.id] })
  await page('/test-results', { id: 'res1', run: testRun.id, case: testCase.id, status: 'failed', step: 's1', note: 'Dark.', files: [], tested: { title: 'Lamp', preconditions, steps: STEPS }, recordedAt: AT })
  const { workOrder: order } = await page('/test-results/res1/fix', { steps: true, repository: 'github.com/kestrel/client-portal' })
  const said = STEPS.map(({ action, expected }) => `${action}. ${expected}.`).join()
  await save('patch', 'workOrders', order.id, { outOfScope: said })
  const patch = await upload(said)
  const attempt = await build('launch', order, { session: 'ses-build', shown: evidence({ patch }) })
  const run = await chat('ses-build', { message: said })
  await endRun(c.db, run, { state: 'done', text: said, work: { action: 'build', order: order.id, attempt: 1 } })
  await save('patch', 'workAttempts', attempt, { summary: said, error: said, criteria: [{ id: 'c1', text: said }] })
  const { review } = await finish(order, 'launch')
  await save('patch', 'workReviews', review, { note: said, unproved: [{ kind: 'criterion', id: 'c1', text: said, verdict: 'unclear' }] })

  for (const [id, what] of [[order.key, 'the text, the acceptance criteria and what is out of scope'], [`${order.key}:1`, 'the question, the summary, the error, the criteria and the change'], [run, 'the question and the result of this run'], [review, 'the note and the criteria']]) {
    assert.equal((await sees(id!))['note'], `Left out: ${what}. It may tell the steps of a test case. ${NO_CASES}`)
  }
  const built = await sees(`${order.key}:1`)
  assert.deepEqual([built['change'], built.parts.some(({ part }) => part === 'check'), built.parts.some(({ part }) => part === 'files')], ['left out', true, true])
  const page1 = await full.use('read', { ids: [`${order.key}:1`], from: `patch.1.${patch}` })
  assert.equal(page1.isError, true)
  assert.doesNotMatch(JSON.stringify(page1), TOLD)
  assert.deepEqual([idsOf(await full.use('find', { words: 'saffron' })), idsOf(await full.use('find', { words: 'copper' }))], [[], []])
})

test('an order that only keeps which test case it is about shows its own text', async t => {
  const { plan, save, readOne } = await setup(t)
  const { order } = await plan('launch')
  await save('patch', 'workOrders', order.id, { tests: { cases: ['tcs_a'], how: 'asked' } })
  const shown = await readOne('WO-1')
  assert.deepEqual([shown['note'], shown.parts.some(({ part }) => part === 'text')], [undefined, true])
})

test('find tells nothing about the words of a held back run, which its title and its id still find', async t => {
  const { chat, records, place, save, wroteCase, full } = await setup(t)
  const run = await chat('ses-one', { message: 'Open the saffron door' })
  await records.mutate<string>(place, 'browser', [{ mutationId: 'named', collection: 'agentSessions', id: 'ses-one', op: 'patch', data: { title: 'Picnic' } }])
  const found = async (words: string) => idsOf(await full.use('find', { kind: 'run', words }))
  assert.deepEqual([await found('saffron'), await found('picnic saffron')], [[run], [run]])
  await wroteCase('ses-one', run)
  assert.deepEqual([await found('saffron'), await found('picnic saffron'), await found('picnic'), await found(run)], [[], [], [run], [run]])
  await save('patch', 'factorySuggestions', 'fsg_a', { kind: 'requirement' })
  assert.deepEqual(itemsOf(await full.use('find', { kind: 'run', words: 'saffron' })).map(({ title }) => title), ['Picnic'])
})
