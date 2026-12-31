import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as settled } from 'node:timers/promises'
import type { AgentSession, Need, NeedReason } from '../../../../../shared/index.ts'
import { REST_MS, createAsking } from './asking.ts'
import { chatsDiffer, issuesDiffer, markChecked, moreLabel, putBack, shownAtFirst, shownNext, stillOpen, todayGroups } from './needs.ts'

const need = (reason: NeedReason, id: string, more: Partial<Need> = {}): Need => ({
  id: `${reason}:${id}`, since: '2026-12-24T01:00:00.000Z', reason, product: 'office', title: id, key: null, project: null, path: `/issue/${id}`, step: 'Do it', count: 1, issue: null, session: null, run: null, ...more,
})
const session = (id: string, more: Partial<AgentSession> = {}): AgentSession => ({ id, issue: null, document: null, project: null, title: id, agent: 'claude', createdAt: '', activities: [], runs: [], plan: null, sessionId: null, ...more })

test('groups come in one order, without work in progress and without an empty group, and add up what each row counts', () => {
  const groups = todayGroups([need('due', 'a'), need('working', 'b'), need('waiting', 'c', { count: 3 }), need('finished', 'd'), need('waiting', 'e')], [])
  assert.deepEqual(groups.map(one => [one.label, one.count, one.rows.map(row => row.title)]), [['Waiting for you', 4, ['c', 'e']], ['To check', 1, ['d']], ['Due', 1, ['a']]])
})

test('an issue that is due and waiting shows once, with its own due day whatever the time zone', () => {
  const due = { issue: 'ADV-1', since: '2026-12-23T17:00:00.000Z' }
  const groups = todayGroups([need('waiting', 'ADV-1', { issue: 'ADV-1' }), need('due', 'ADV-1', due), need('due', 'ADV-2', { ...due, issue: 'ADV-2' })], [{ id: 'ADV-1', dueDate: '2026-12-24' }, { id: 'ADV-2', dueDate: '2026-12-24' }])
  assert.deepEqual(groups.map(one => [one.reason, one.rows.map(row => [row.title, row.due])]), [['waiting', [['ADV-1', '2026-12-24']]], ['due', [['ADV-2', '2026-12-24']]]])
})

test('an issue that is due while its work runs stays in Due, and two facts about one issue stay two rows', () => {
  assert.deepEqual(todayGroups([need('working', 'x', { issue: 'X' }), need('due', 'x', { issue: 'X' })], []).map(one => one.reason), ['due'])
  assert.deepEqual(todayGroups([need('waiting', 'x', { issue: 'X' }), need('failed', 'x', { issue: 'X' })], []).map(one => one.reason), ['waiting', 'failed'])
})

test('a group shows three rows, or four when that is all, and then twenty more at a time', () => {
  assert.deepEqual([1, 4, 5, 57].map(shownAtFirst), [1, 4, 3, 3])
  assert.deepEqual([shownNext(3, 57), shownNext(43, 57)], [23, 57])
  assert.deepEqual([moreLabel(3, 57), moreLabel(43, 57), moreLabel(3, 5), moreLabel(3, 9999)], ['Show 20 more of 54', 'Show 14 more', 'Show 2 more', 'Show 20 more of 9,996'])
})

test('marking results as checked takes their rows away, and putting back restores each chat but not one opened since', () => {
  const rows = [need('finished', 'a', { session: 'a' }), need('finished', 'b', { session: 'b' }), need('finished', 'c', { session: 'c' })]
  const chats = [session('a', { seenAt: '2026-12-01T00:00:00.000Z' }), session('b'), session('c'), session('other')]
  const { sessions, before } = markChecked(chats, rows)
  assert.deepEqual(stillOpen(rows, chats), rows)
  assert.deepEqual(stillOpen(rows, sessions), [])
  assert.equal(sessions[3], chats[3])
  const opened = sessions.map(one => (one.id === 'c' ? { ...one, seenAt: '2026-12-24T05:00:00.000Z' } : one))
  assert.deepEqual(putBack(opened, before).map(one => one.seenAt), ['2026-12-01T00:00:00.000Z', '', '2026-12-24T05:00:00.000Z', undefined])
})

test('a question stays until it is answered, also when its chat was opened', () => {
  const rows = [need('waiting', 'a', { session: 'a' })]
  assert.deepEqual(stillOpen(rows, [session('a', { seenAt: '2027-01-01T00:00:00.000Z' })]), rows)
})

type Answer = PromiseWithResolvers<string>

function asked() {
  const reads: Answer[] = []
  const shown: string[] = []
  const asking = createAsking<string>({
    read: () => {
      const answer = Promise.withResolvers<string>()
      reads.push(answer)
      return answer.promise
    },
    got: value => shown.push(value),
    failed: () => shown.push('failed'),
  })
  return { ...asking, reads, shown }
}

test('changes while the list loads lead to one more read after a rest, and both answers show', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { askNow, askSoon, reads, shown } = asked()
  void askNow()
  for (let i = 0; i < 5; i++) askSoon()
  reads[0]!.resolve('old')
  await settled()
  assert.deepEqual([shown, reads.length], [['old'], 1])
  t.mock.timers.tick(REST_MS - 1)
  assert.equal(reads.length, 1)
  t.mock.timers.tick(1)
  assert.equal(reads.length, 2)
  reads[1]!.resolve('new')
  await settled()
  t.mock.timers.tick(REST_MS * 10)
  assert.deepEqual([shown, reads.length], [['old', 'new'], 2])
  askSoon()
  assert.equal(reads.length, 3)
})

test('changes that never stop still show the first answer, and reads keep their rest', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { askNow, askSoon, reads, shown } = asked()
  void askNow()
  for (let ms = 0; ms < 10_000; ms += 100) {
    askSoon()
    reads.at(-1)!.resolve(`answer ${reads.length}`)
    await settled()
    assert.equal(shown[0], 'answer 1')
    t.mock.timers.tick(100)
  }
  assert.equal(reads.length, 11)
})

test('a failed read says so only when no other read follows, and Try again does not wait', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { askNow, askSoon, reads, shown } = asked()
  void askNow()
  askSoon()
  reads[0]!.reject(new Error('offline'))
  await settled()
  assert.deepEqual(shown, [])
  t.mock.timers.tick(REST_MS)
  reads[1]!.reject(new Error('offline'))
  await settled()
  assert.deepEqual(shown, ['failed'])
  void askNow()
  assert.equal(reads.length, 3)
})

test('nothing is read after the page is left, during a rest or during a read', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { askNow, askSoon, leave, reads } = asked()
  void askNow()
  reads[0]!.resolve('one')
  await settled()
  askSoon()
  leave()
  t.mock.timers.tick(REST_MS * 5)
  assert.equal(reads.length, 1)
  void askNow()
  askSoon()
  leave()
  reads[1]!.resolve('two')
  await settled()
  t.mock.timers.tick(REST_MS * 5)
  assert.equal(reads.length, 2)
})

test('chatsDiffer ignores unrelated fields and detects changes in tracked fields and last run state', () => {
  const base = [session('a', { runs: [{ id: 'r1', state: 'running' } as AgentSession['runs'][number]] }), session('b')]
  const withPlan: AgentSession = { ...base[0]!, plan: [] }
  assert.equal(chatsDiffer(base, base), false)
  assert.equal(chatsDiffer(base, [withPlan, base[1]!]), false)
  assert.equal(chatsDiffer(base, [{ ...base[0]!, title: 'renamed' }, base[1]!]), true)
  assert.equal(chatsDiffer(base, [{ ...base[0]!, seenAt: '2026-12-24T01:00:00.000Z' }, base[1]!]), true)
  assert.equal(chatsDiffer(base, [{ ...base[0]!, runs: [{ id: 'r1', state: 'done' } as AgentSession['runs'][number]] }, base[1]!]), true)
  assert.equal(chatsDiffer(base, [base[0]!]), true)
})

test('issuesDiffer ignores unrelated fields and treats null and undefined the same as JSON serialization', () => {
  const declined = { reason: 'duplicate' }
  const one = { id: 'ADV-1', title: 'Ship', project: null, status: 'todo', dueDate: undefined, draft: undefined, declined: undefined }
  const same = { id: 'ADV-1', title: 'Ship', project: undefined, status: 'todo', dueDate: null, draft: undefined, declined: undefined }
  assert.equal(issuesDiffer([one], [one]), false)
  assert.equal(issuesDiffer([one], [same]), false)
  assert.equal(issuesDiffer([one], [{ ...one, status: 'done' }]), true)
  assert.equal(issuesDiffer([one], [{ ...one, draft: true }]), true)
  assert.equal(issuesDiffer([one], [{ ...one, declined }]), true)
  assert.equal(issuesDiffer([one], []), true)
})

test('a need for a reason this page does not know waits for the person', () => {
  const groups = todayGroups([need('newer_reason' as NeedReason, 'a'), need('waiting', 'b')], [])
  assert.deepEqual(groups.map(one => [one.label, one.count, one.rows.map(row => row.title)]), [['Waiting for you', 2, ['a', 'b']]])
})

test('checking marks only the chats of the reader', () => {
  const chats = [session('a'), session('b')]
  const { sessions, before } = markChecked(chats, [need('finished', 'a', { session: 'a' }), need('finished', 'b', { session: 'b' })], one => one.id === 'a')
  assert.deepEqual([sessions[0] === chats[0], sessions[1] === chats[1], [...before.keys()]], [false, true, ['a']])
})
