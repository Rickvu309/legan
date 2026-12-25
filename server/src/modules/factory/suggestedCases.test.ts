import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Requirement, TestCase, TestRun, WorkOrder } from '../../../../shared/index.ts'
import { alsoOf, linksOf, outdated, proofOf } from './caseLinks.ts'
import { setupAgent, type Said } from './testing/agent.ts'

const REMINDER = 'A client gets one reminder three days before the deadline.'
const PAID = 'A client who has paid gets no reminder.'
const QUIET = 'No reminder goes out between 22:00 and 07:00.'
const STEPS = [{ action: 'Mark the invoice as paid, then run the job.', expected: 'No email goes out for it.' }]
const idIn = (said: Said) => /sug_\w+/.exec(said.text)?.[0] ?? ''

async function bench() {
  const t = await setupAgent()
  await t.type({ criteria: [{ id: 'c1', text: REMINDER }, { id: 'crt_paid', text: PAID }] })
  const night = await t.newRequirement(t.person, { requestId: 'r2', title: 'Quiet hours', criteria: [{ id: 'c1', text: QUIET }] })
  const spec = await t.start()
  const ask = (more: Record<string, unknown> = {}) => t.use(spec, 'suggest_record', {
    kind: 'test_case', title: 'A paid invoice gets no reminder', text: 'Finance reported it twice.', checks: [{ requirement: 'REQ-1', criterion: PAID }], proof: 'command', before: 'One unpaid invoice.', steps: STEPS, why: 'Nothing checks it.', ...more,
  })
  const cases = async () => (await t.all('testCases')) as unknown as TestCase[]
  const accept = async (said: Said, requestId?: string) => (await t.decide('accept', [{ suggestion: idIn(said) }], requestId)).body.results[0]
  const edit = (id: string, data: Record<string, unknown>, collection = 'requirements') => t.sync(t.person, { mutationId: `edit-${id}-${JSON.stringify(data).length}`, collection, id, op: 'patch', data })
  return { ...t, night, spec, ask, cases, accept, edit }
}

const TWO = { title: 'A client who paid at night hears nothing', checks: [{ requirement: 'REQ-1', criterion: PAID }, { requirement: 'REQ-2', criterion: QUIET }] }

test('a suggested test case is made only when the person accepts it, linked to its requirement and criterion, and undo removes it', async () => {
  const t = await bench()
  const said = await t.ask()
  assert.equal(said.refused, false, said.text)
  assert.deepEqual(await t.cases(), [])
  const made = await t.accept(said, 'yes')
  assert.deepEqual([made?.outcome, made?.record?.kind, made?.record?.key], ['accepted', 'testCase', 'TC-1'])
  const [one] = await t.cases()
  assert.ok(one)
  assert.deepEqual([one.title, one.requirement, one.criterion, one.also, one.proof, one.preconditions], ['A paid invoice gets no reminder', t.requirementId, 'crt_paid', undefined, 'command', 'One unpaid invoice.'])
  assert.deepEqual(one.steps.map(({ action, expected }) => ({ action, expected })), STEPS)
  assert.equal((await t.undo('yes')).status, 200)
  assert.deepEqual([(await t.cases()).length, (await t.suggestions())[0]?.state], [0, 'open'])
  await t.decide('reject', [{ suggestion: idIn(said) }])
  assert.deepEqual([(await t.cases()).length, (await t.suggestions())[0]?.state], [0, 'rejected'])
})

test('a test case without steps, an expected result, a proof or a criterion is refused, and so is a proof that is not one of the three', async () => {
  const t = await bench()
  const refusals: [Record<string, unknown>, RegExp][] = [
    [{ steps: undefined }, /needs steps/],
    [{ steps: [] }, /steps/],
    [{ steps: [{ action: 'Run the job.' }] }, /expected/],
    [{ steps: [{ action: 'Run the job.', expected: '  ' }] }, /expected/],
    [{ proof: undefined }, /command, picture or person/],
    [{ proof: 'robot' }, /proof/],
    [{ checks: undefined }, /which acceptance criterion/],
    [{ checks: [] }, /checks/],
    [{ checks: [{ requirement: 'REQ-1', criterion: 'It is fast.' }] }, /not a criterion of REQ-1/],
    [{ checks: [{ requirement: 'BP-1', criterion: PAID }] }, /not a requirement/],
    [{ checks: [{ requirement: 'REQ-1', criterion: PAID }, { requirement: 'REQ-1', criterion: ` ${PAID} ` }] }, /same one/],
  ]
  for (const [more, words] of refusals) {
    const said = await t.ask(more)
    assert.equal(said.refused, true, JSON.stringify(more))
    assert.match(said.text, words)
  }
  assert.match((await t.use(t.spec, 'suggest_record', { kind: 'requirement', title: 'x', text: 'x', proof: 'command', why: 'x' })).text, /Only a test case/)
  assert.deepEqual(await t.suggestions(), [])
})

test('the call that makes a test case takes only the three kinds of proof', async () => {
  const t = await bench()
  const make = (requestId: string, more: object) => t.call<{ testCase: TestCase }>(t.person, 'POST', '/factory/test-cases', { requestId, project: 'portal', title: 'x', ...more })
  assert.equal((await make('one', { proof: 'picture' })).body.testCase.proof, 'picture')
  assert.equal(proofOf((await make('two', {})).body.testCase), 'person')
  assert.ok((await make('three', { proof: 'robot' })).status >= 400)
  assert.equal((await t.cases()).length, 2)
})

test('the agent is told which criteria have a test case, which only a suggestion and which none', async () => {
  const t = await bench()
  assert.match(t.spec.prompt, /Test cases for these criteria: none yet\./)
  const first = await t.ask()
  assert.match(first.text, new RegExp(`Criteria of REQ-1 that still have neither a test case nor a suggestion:\n- ${REMINDER}`))
  assert.doesNotMatch(first.text, new RegExp(`- ${PAID}`))
  const shown = async () => (await t.use(t.spec, 'read_record', { key: 'REQ-1' })).text
  assert.match(await shown(), /1\. none\n2\. “A paid invoice gets no reminder”, which you suggested and the person hasn’t accepted/)
  await t.accept(first)
  assert.match(await shown(), /1\. none\n2\. TC-1/)
  const both = await t.ask({ title: 'One reminder', checks: [{ requirement: 'REQ-1', criterion: REMINDER }, { requirement: 'REQ-2', criterion: QUIET }] })
  assert.match(both.text, /Every criterion of REQ-1 has a test case or an open suggestion for one\./)
  assert.match(both.text, /Every criterion of REQ-2 has/)
  await t.decide('reject', [{ suggestion: idIn(both) }])
  assert.match(await shown(), /1\. none\n2\. TC-1/)
  assert.match((await t.use(t.spec, 'read_record', { key: 'TC-1' })).text, new RegExp(`Checks:\n- REQ-1: ${PAID}\n\nProof: a command`))
})

test('a case that checks two criteria together keeps both, also of two requirements', async () => {
  const t = await bench()
  assert.equal((await t.accept(await t.ask(TWO)))?.outcome, 'accepted')
  assert.deepEqual(linksOf((await t.cases())[0]!), [{ requirement: t.requirementId, criterion: 'crt_paid' }, { requirement: t.night.id, criterion: 'c1' }])
})

test('a suggestion is not made once either of its criteria changed, went away or lost its requirement, and stays for the person to reject', async () => {
  const changes: [(t: Awaited<ReturnType<typeof bench>>) => Promise<unknown>, RegExp][] = [
    [t => t.type({ criteria: [{ id: 'c1', text: REMINDER }, { id: 'crt_paid', text: 'A client who paid today gets no reminder.' }] }), /A criterion of REQ-1 changed after this test case was written/],
    [t => t.type({ criteria: [{ id: 'c1', text: REMINDER }] }), /REQ-1 no longer has the criterion/],
    [t => t.edit(t.night.id, { criteria: [{ id: 'c1', text: 'No reminder on a Sunday.' }] }), /A criterion of REQ-2 changed/],
    [t => t.edit(t.night.id, { criteria: [] }), /REQ-2 no longer has the criterion/],
    [t => t.edit(t.night.id, { archivedAt: '2027-01-10T08:00:00.000Z' }), /REQ-2 is archived/],
  ]
  for (const [change, words] of changes) {
    const t = await bench()
    const said = await t.ask(TWO)
    await change(t)
    const answer = await t.accept(said)
    assert.equal(answer?.outcome, 'blocked')
    assert.match(answer?.message ?? '', words)
    assert.deepEqual([(await t.cases()).length, (await t.suggestions())[0]?.state], [0, 'open'])
    assert.equal((await t.decide('reject', [{ suggestion: idIn(said) }])).body.results[0]?.outcome, 'rejected')
  }
})

test('a proof or a second link that a browser wrote and nobody knows never reads as a command and breaks nothing', async () => {
  const t = await bench()
  await t.accept(await t.ask({ ...TWO, proof: 'picture' }))
  const [one] = await t.cases()
  for (const bad of ['Command', 'robot', 7, { command: true }, ['command'], null]) {
    assert.equal((await t.edit(one!.id, { proof: bad }, 'testCases'))?.status, 'applied')
    assert.equal(proofOf((await t.cases())[0]!), 'person')
    assert.match((await t.use(t.spec, 'read_record', { key: 'TC-1' })).text, /Proof: a person/)
  }
  for (const bad of ['x', 7, [], { requirement: 'x' }, { requirement: 1, criterion: 2 }, { requirement: '', criterion: '' }]) {
    await t.edit(one!.id, { also: bad }, 'testCases')
    const [now] = await t.cases()
    assert.equal(alsoOf(now!), null)
    assert.deepEqual(linksOf(now!), [{ requirement: t.requirementId, criterion: 'crt_paid' }])
    assert.equal((await t.use(t.spec, 'read_record', { key: 'REQ-1' })).refused, false)
  }
})

test('a deleted requirement makes a suggestion outdated', () => {
  const check = { requirement: 'r', criterion: 'c1', text: PAID }
  const found = { key: 'REQ-1', archivedAt: null, criteria: [{ id: 'c1', text: ` ${PAID} ` }] } as Pick<Requirement, 'key' | 'criteria' | 'archivedAt'>
  assert.equal(outdated([check], () => found), null)
  assert.match(outdated([check], () => null) ?? '', /was deleted/)
})

test('a fix for a case that checks two criteria has both of them', async () => {
  const t = await bench()
  await t.accept(await t.ask(TWO))
  const [one] = await t.cases()
  const { body: { testRun } } = await t.call<{ testRun: TestRun }>(t.person, 'POST', '/factory/test-runs', { requestId: 'run', project: 'portal', title: 'Release 1', cases: [one!.id] })
  const tested = { title: one!.title, preconditions: one!.preconditions, steps: one!.steps, also: QUIET }
  await t.sync(t.person, { mutationId: 'result', collection: 'testResults', id: 'result', op: 'put', data: { id: 'result', project: 'portal', run: testRun.id, case: one!.id, status: 'failed', step: null, note: 'It went out.', files: [], tested, recordedAt: '2027-01-10T08:00:00.000Z' } })
  const { body } = await t.call<{ workOrder: WorkOrder }>(t.person, 'POST', '/factory/test-results/result/fix', { requestId: 'fix' })
  assert.deepEqual(body.workOrder.criteria.map(({ text }) => text), [PAID, QUIET, STEPS[0]?.expected])
})
