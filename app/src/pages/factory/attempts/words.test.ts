import assert from 'node:assert/strict'
import { test } from 'node:test'
import { saveDraft } from '../../../lib/drafts.ts'
import { getState, reset, update } from '../../../lib/store.ts'
import { answerKey, dropAnswer } from './answers.ts'
import type { WorkAttempt, WorkCheck, WorkOrder } from '../../../../../shared/index.ts'
import { changedSince } from './changed.ts'
import { createRequests } from './requests.ts'
import { buildNote, gist, stateOf } from './words.ts'

const review = (note: string, unmet: number) => ({ note, criteria: [{ id: 'a', verdict: 'met' as const }, ...Array.from({ length: unmet }, (_, i) => ({ id: `u${i}`, verdict: 'unmet' as const }))] })

test('a finished attempt is never called accepted before a person accepts it', () => {
  assert.deepEqual(stateOf({ state: 'done' }, null), { words: 'Ready for review', stage: 'review' })
  assert.equal(stateOf({ state: 'done' }, { decision: 'changes_requested' }).words, 'Changes requested')
  assert.equal(stateOf({ state: 'done' }, { decision: 'accepted' }).words, 'Accepted')
  assert.deepEqual((['stopped', 'lost', 'failed', 'stopping'] as const).map(state => stateOf({ state }, null).words), ['Stopped', 'Lost contact', 'Build failed', 'Stopping'])
})

test('a folded attempt says its result in one line', () => {
  const check = (name: string, status: WorkCheck['status']) => ({ name, command: name, status, exitCode: status === 'passed' ? 0 : 1 })
  const done = (checks: unknown[]) => ({ state: 'done', target: {}, checks: [], evidence: { files: Array.from({ length: 5 }, () => ({ added: 1, removed: 0 })), checks } }) as unknown as WorkAttempt
  assert.equal(gist(done([check('Types', 'passed'), check('Lint', 'failed')])), '5 files changed, Lint failed.')
  assert.equal(gist(done([check('Types', 'passed'), check('Lint', 'newer_state' as never)])), '5 files changed, Lint has an unknown state.')
  assert.equal(gist(done([check('A', 'failed'), check('B', 'timed_out'), check('C', 'newer_state' as never), check('D', 'passed')])), '5 files changed, 3 of 4 checks didn’t pass.')
  assert.equal(gist(done([check('A', 'failed'), check('B', 'timed_out'), check('C', 'not_run'), check('D', 'passed')])), '5 files changed, 3 of 4 checks didn’t pass.')
  assert.equal(gist({ state: 'stopped', evidence: null } as WorkAttempt), '')
  assert.equal(gist({ state: 'lost' } as WorkAttempt), '')
  const failed = (error: string | null) => ({ state: 'failed', reason: null, error, target: { machine: 'm1' }, repository: 'github.com/kestrel/client-portal' }) as WorkAttempt
  assert.equal(gist(failed('The disk is full. Free some space.')), 'The disk is full.')
  assert.equal(gist(failed(null)), '')
  assert.equal(gist({ state: 'stopped', reason: 'factory_off' } as WorkAttempt), 'The software factory was turned off.')
  assert.equal(gist({ state: 'stopped', reason: 'build_not_open' } as WorkAttempt), 'Building isn’t open for your account yet.')
})

test('the line under Build says what the next attempt starts from', () => {
  assert.equal(buildNote(1, null, 'Studio Mac', null), 'Starts attempt 1 on Studio Mac.')
  assert.equal(buildNote(2, { n: 1 }, 'Studio Mac', null), 'Starts attempt 2. Attempt 1 stays here.')
  assert.equal(buildNote(2, { n: 1 }, 'Studio Mac', review('Fix it', 1)), 'The agent gets your note and the criterion you marked not met.')
  assert.equal(buildNote(2, { n: 1 }, 'Studio Mac', review(' ', 3)), 'The agent gets the 3 criteria you marked not met.')
  assert.equal(buildNote(2, { n: 1 }, 'Studio Mac', null, 7), 'Starts attempt 2. Attempt 1 stays here. The folder holds the files of pull request #7, including changes other people made.')
  assert.equal(buildNote(2, { n: 1 }, 'Studio Mac', review('', 0)), 'Starts attempt 2. Attempt 1 stays here.')
})

test('the line under Build names the criteria marked unclear, which the agent gets too', () => {
  const line = (...marks: ('met' | 'unmet' | 'unclear')[]) => buildNote(2, { n: 1 }, 'Studio Mac', { note: '', criteria: marks.map((verdict, i) => ({ id: `c${i}`, verdict })) })
  assert.equal(line('met', 'unclear'), 'The agent gets the criterion you marked unclear.')
  assert.equal(line('unclear', 'unclear'), 'The agent gets the 2 criteria you marked unclear.')
  assert.equal(line('unclear', 'met', 'unmet'), 'The agent gets the 2 criteria you marked not met or unclear.')
  assert.equal(line('met', 'met'), 'Starts attempt 2. Attempt 1 stays here.')
})

test('one press is one request, and a retry after a lost connection is the same one', async () => {
  let made = 0
  const requests = createRequests(() => `id-${++made}`)
  const asked: string[] = []
  let fail: (error: Error) => void = () => {}
  const first = requests.send('build:1', id => new Promise((_, reject) => { asked.push(id); fail = reject }))
  assert.equal(await requests.send('build:1', async id => { asked.push(id) }), null)
  fail(new Error('offline'))
  await assert.rejects(first, /offline/)
  await requests.send('build:1', async id => { asked.push(id) })
  await requests.send('build:2', async id => { asked.push(id) })
  assert.deepEqual(asked, ['id-1', 'id-1', 'id-2'])
})

test('an attempt was built from an earlier text once the title, scope, criteria or body says something else', () => {
  const text = { title: 'Send it', outOfScope: '', criteria: [{ id: 'c1', text: 'One' }] }
  const body = [{ id: 'b1', type: 'p' as const, text: 'Build it' }]
  const order = { ...text, body } as Pick<WorkOrder, 'title' | 'outOfScope' | 'criteria' | 'body'>
  const attempt = text as WorkAttempt
  assert.equal(changedSince(order, attempt, { body: [{ text: 'Build it', type: 'p', id: 'b1' }] }), false)
  assert.equal(changedSince({ ...order, criteria: [...order.criteria, { id: 'c2', text: ' ' }] }, attempt, null), false)
  assert.equal(changedSince({ ...order, outOfScope: 'Mail' }, attempt, null), true)
  assert.equal(changedSince({ ...order, criteria: [{ id: 'c1', text: 'Two' }] }, attempt, null), true)
  assert.equal(changedSince({ ...order, body: [{ id: 'b1', type: 'p', text: 'Build more' }] }, attempt, { body }), true)
  assert.equal(changedSince({ ...order, body: [{ id: 'b1', type: 'p', text: 'Build more' }] }, attempt, null), false)
})

test('a state or a decision this page does not know says so, and never reads as accepted or ready', () => {
  const unknown = { words: 'Unknown state', stage: 'draft' }
  assert.deepEqual(stateOf({ state: 'paused_there' as never }, null), unknown)
  assert.deepEqual(stateOf({ state: 'done' }, { decision: 'half_accepted' as never }), unknown)
})

test('Undo restores the exact answer to the same build once', () => {
  reset()
  const key = answerKey('first')
  saveDraft(key, '  Skip them\n')
  const undo = dropAnswer('first', 'Skip them', 'discard')
  assert.equal(getState().composerDrafts[key], undefined)
  undo!()
  assert.equal(getState().composerDrafts[key], '  Skip them\n')
  dropAnswer('first', 'Skip them', 'discard')
  undo!()
  assert.equal(getState().composerDrafts[key], undefined)
})

test('Undo leaves a sent answer, a newer draft and another account alone', () => {
  reset()
  const key = answerKey('first')
  const discard = () => {
    saveDraft(key, 'Skip them')
    return dropAnswer('first', 'Skip them', 'discard')!
  }
  const sent = discard()
  dropAnswer('first', 'Skip them')
  sent()
  assert.equal(getState().composerDrafts[key], undefined)
  const edited = discard()
  saveDraft(key, 'Keep them')
  edited()
  assert.equal(getState().composerDrafts[key], 'Keep them')
  const changed = discard()
  update(s => ({ session: { ...s.session, me: 'another' } }))
  changed()
  assert.equal(getState().composerDrafts[key], undefined)
})

test('a move retries one press and gives the next press a new request', async () => {
  let n = 0
  const requests = createRequests(() => String(++n))
  const move = 'move:order:1:laptop:account:model'
  await assert.rejects(requests.send(move, async id => { throw new Error(id) }), /1/)
  assert.equal(await requests.send(move, async id => id), '1')
  assert.equal(await requests.send(move, async id => id), '2')
})
